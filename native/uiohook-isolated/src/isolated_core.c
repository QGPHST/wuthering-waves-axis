/* ============================================================
 * WWAxis uiohook-isolated 共享核心实现（W2B.1）
 *
 * 不变量：
 *  - 累计票号 nextTicket 单调递增、永不复用；在途槽位池有界（ISO_SLOT_COUNT），
 *    结算即释放槽位可安全复用（身份与容量分离）；
 *  - dispatch 在 gate 排他区内原子完成「入口关闭判定 + 票号/槽位分配 + TSFN 提交」，
 *    stop 在同一 gate 内置位 entryClosed，故关闭生效后不存在被接受入队的事件；
 *    enqueueAfterClose 为真实计数（正常恒 0，负向对照可被触发）；
 *  - 每票通过槽位 ticket 身份核对 + CAS 1->0 恰好结算一次（H 或 D+原因），
 *    重复/错位结算只计 duplicates，不影响计数；
 *  - stop 失败/join 未确认时不置 workerExited、不释放 TSFN/不销毁仍被线程使用的同步原语、
 *    保留 current 阻止不安全新代启动；可重试 stop 完成恢复。
 * ============================================================ */
#include "isolated_core.h"
#include "napi_helpers.h"

typedef struct iso_msg {
  iso_gen* gen;
  uint64_t ticket;
  int slot;
  uiohook_event ev;
} iso_msg;

static volatile LONG64 g_gen_seq = 0;
static iso_gen* volatile g_gens = NULL;
static iso_gen* volatile g_current = NULL;
static SRWLOCK g_lock = SRWLOCK_INIT;
static int g_gen_count = 0;
static volatile LONG g_next_start_failure = 0;

static int64_t l64(volatile LONG64* p) { return (int64_t)InterlockedCompareExchange64(p, 0, 0); }
static int l32(volatile LONG* p) { return (int)InterlockedCompareExchange(p, 0, 0); }

static uint64_t next_gen_id(void) {
  uint64_t seq = (uint64_t)InterlockedIncrement64(&g_gen_seq);
  uint64_t r = ((uint64_t)GetTickCount64() * 2654435761ULL) ^ (seq << 21) ^ ((uint64_t)(uintptr_t)&g_gens);
  r &= ((1ULL << 52) - 1);
  if (r == 0) r = 1;
  return r;
}

iso_gen* iso_find(double gen_id) {
  iso_gen* g;
  AcquireSRWLockShared(&g_lock);
  for (g = g_gens; g != NULL; g = g->next) {
    if ((double)g->gen == gen_id) { ReleaseSRWLockShared(&g_lock); return g; }
  }
  ReleaseSRWLockShared(&g_lock);
  return NULL;
}

iso_gen* iso_current(void) { return g_current; }
int iso_retained_count(void) { return g_gen_count; }
void iso_set_next_start_failure(int flag) { InterlockedExchange(&g_next_start_failure, flag ? 1 : 0); }

static void bump_d_reason(iso_gen* g, int reason) {
  switch (reason) {
    case ISO_D_REASON_CLOSED_GEN: InterlockedIncrement64(&g->D_closed_gen); break;
    case ISO_D_REASON_HANDOFF: InterlockedIncrement64(&g->D_handoff); break;
    case ISO_D_REASON_JS_REJECTED: InterlockedIncrement64(&g->D_js_rejected); break;
    case ISO_D_REASON_ENV_NULL: InterlockedIncrement64(&g->D_env_null); break;
    default: InterlockedIncrement64(&g->D_other); break;
  }
}

/* 分配在途槽位（在 gate 排他区内由工作线程调用）。票号已先分配。 */
static int alloc_slot(iso_gen* g, uint64_t ticket, int* slot_out) {
  int n = ISO_SLOT_COUNT;
  int i;
  for (i = 0; i < n; i++) {
    int idx = g->slotCursor;
    g->slotCursor = (idx + 1) % n;
    if (InterlockedCompareExchange(&g->slots[idx].state, 1, 0) == 0) {
      g->slots[idx].ticket = (LONG64)ticket;
      if (InterlockedCompareExchange(&g->slots[idx].used, 1, 0) == 0) {
        /* 首次使用 */
      } else {
        InterlockedIncrement64(&g->slotReuses);
      }
      InterlockedIncrement64(&g->pendingSlots);
      if (l64(&g->pendingSlots) > l64(&g->highWaterSlots)) {
        InterlockedExchange64(&g->highWaterSlots, l64(&g->pendingSlots));
      }
      *slot_out = idx;
      return 1;
    }
  }
  return 0;
}

/* 逐票唯一终态结算：核对槽位 ticket 身份 + CAS state 1->0。 */
static int iso_settle(iso_gen* g, int slot, uint64_t ticket, int outcome, int reason) {
  if (!g || !g->slots || slot < 0 || slot >= ISO_SLOT_COUNT) return -1;
  if ((uint64_t)l64(&g->slots[slot].ticket) != ticket) {
    InterlockedIncrement64(&g->duplicates);
    return 0;
  }
  if (InterlockedCompareExchange(&g->slots[slot].state, 0, 1) != 1) {
    InterlockedIncrement64(&g->duplicates);
    return 0;
  }
  InterlockedDecrement64(&g->pendingSlots);
  if (outcome == 1) {
    InterlockedIncrement64(&g->H);
  } else {
    InterlockedIncrement64(&g->D);
    bump_d_reason(g, reason);
  }
  return 1;
}

static napi_value make_js_event(napi_env env, uiohook_event* ev) {
  napi_value obj, v;
  napi_status status;
  status = napi_create_object(env, &obj);
  if (status != napi_ok) return NULL;
  napi_create_uint32(env, ev->type, &v); napi_set_named_property(env, obj, "type", v);
  napi_create_double(env, (double)ev->time, &v); napi_set_named_property(env, obj, "time", v);
  napi_get_boolean(env, (ev->mask & MASK_ALT) != 0, &v); napi_set_named_property(env, obj, "altKey", v);
  napi_get_boolean(env, (ev->mask & MASK_CTRL) != 0, &v); napi_set_named_property(env, obj, "ctrlKey", v);
  napi_get_boolean(env, (ev->mask & MASK_META) != 0, &v); napi_set_named_property(env, obj, "metaKey", v);
  napi_get_boolean(env, (ev->mask & MASK_SHIFT) != 0, &v); napi_set_named_property(env, obj, "shiftKey", v);
  if (ev->type == EVENT_KEY_PRESSED || ev->type == EVENT_KEY_RELEASED) {
    napi_create_uint32(env, ev->data.keyboard.keycode, &v); napi_set_named_property(env, obj, "keycode", v);
    napi_create_uint32(env, ev->data.keyboard.rawcode, &v); napi_set_named_property(env, obj, "rawcode", v);
  } else if (ev->type == EVENT_MOUSE_MOVED || ev->type == EVENT_MOUSE_PRESSED ||
             ev->type == EVENT_MOUSE_RELEASED || ev->type == EVENT_MOUSE_CLICKED) {
    napi_create_int32(env, ev->data.mouse.x, &v); napi_set_named_property(env, obj, "x", v);
    napi_create_int32(env, ev->data.mouse.y, &v); napi_set_named_property(env, obj, "y", v);
    napi_create_uint32(env, ev->data.mouse.button, &v); napi_set_named_property(env, obj, "button", v);
    napi_create_uint32(env, ev->data.mouse.clicks, &v); napi_set_named_property(env, obj, "clicks", v);
  } else if (ev->type == EVENT_MOUSE_WHEEL) {
    napi_create_int32(env, ev->data.wheel.x, &v); napi_set_named_property(env, obj, "x", v);
    napi_create_int32(env, ev->data.wheel.y, &v); napi_set_named_property(env, obj, "y", v);
    napi_create_uint32(env, ev->data.wheel.clicks, &v); napi_set_named_property(env, obj, "clicks", v);
    napi_create_uint32(env, ev->data.wheel.amount, &v); napi_set_named_property(env, obj, "amount", v);
    napi_create_uint32(env, ev->data.wheel.direction, &v); napi_set_named_property(env, obj, "direction", v);
    napi_create_int32(env, ev->data.wheel.rotation, &v); napi_set_named_property(env, obj, "rotation", v);
  }
  return obj;
}

static void tsfn_finalize(napi_env env, void* finalize_data, void* finalize_hint) {
  iso_gen* g = (iso_gen*)finalize_data;
  int64_t pending = 0;
  int i;
  (void)env; (void)finalize_hint;
  if (!g) return;
  if (g->slots != NULL) {
    for (i = 0; i < ISO_SLOT_COUNT; i++) {
      if (l32(&g->slots[i].state) == 1) pending++;
    }
    free(g->slots);
    g->slots = NULL;
    InterlockedExchange64(&g->finalMissing, pending);
    g->finalH = l64(&g->H);
    g->finalD = l64(&g->D);
  }
  InterlockedExchange(&g->tsfnFinalized, 1);
}

static void iso_call_js(napi_env env, napi_value js_cb, void* context, void* data) {
  iso_msg* msg = (iso_msg*)data;
  iso_gen* g;
  napi_value ev, gen_v, ticket_v, argv[3], global, ret;
  napi_status status;
  bool pending = false;
  bool accepted = true;
  int failed = 0;
  (void)context;
  if (!msg) return;
  g = msg->gen;
  InterlockedDecrement64(&g->queueDepth);

  if (env == NULL || js_cb == NULL) {
    iso_settle(g, msg->slot, msg->ticket, 2, ISO_D_REASON_ENV_NULL);
    free(msg);
    return;
  }
#ifdef ISO_TEST_VARIANT
  if (l32(&g->test_handoff_disabled) == 0) {
#endif
    if ((int64_t)msg->ticket < l64(&g->handoffFence)) {
      iso_settle(g, msg->slot, msg->ticket, 2, ISO_D_REASON_HANDOFF);
      free(msg);
      return;
    }
#ifdef ISO_TEST_VARIANT
  }
#endif
  if (l32(&g->entryClosed) != 0) {
    iso_settle(g, msg->slot, msg->ticket, 2, ISO_D_REASON_CLOSED_GEN);
    free(msg);
    return;
  }

  InterlockedIncrement64(&g->inFlight);
  ev = make_js_event(env, &msg->ev);
  napi_create_double(env, (double)g->gen, &gen_v);
  napi_create_double(env, (double)msg->ticket, &ticket_v);
  argv[0] = ev; argv[1] = gen_v; argv[2] = ticket_v;
  status = napi_get_global(env, &global);
  if (status == napi_ok) {
    status = napi_call_function(env, global, js_cb, 3, argv, &ret);
  }
  if (status == napi_ok && ret != NULL) {
    bool b = true;
    if (napi_get_value_bool(env, ret, &b) == napi_ok) accepted = b;
  }
  napi_is_exception_pending(env, &pending);
  if (pending) {
    napi_value ex;
    napi_get_and_clear_last_exception(env, &ex);
  }
  failed = (status != napi_ok) || pending;
  InterlockedDecrement64(&g->inFlight);

  if (failed) {
    InterlockedIncrement64(&g->jsErrors);
    iso_settle(g, msg->slot, msg->ticket, 2, ISO_D_REASON_JS_REJECTED);
  } else if (!accepted) {
    iso_settle(g, msg->slot, msg->ticket, 2, ISO_D_REASON_HANDOFF);
  } else {
    iso_settle(g, msg->slot, msg->ticket, 1, 0);
  }
  {
    iso_gen* cur = g_current;
    if (cur != NULL && cur != g) InterlockedIncrement64(&g->staleCrossGen);
  }
  free(msg);
}

/* 事件入口：gate 内原子完成「关闭屏障判定 + 票号/槽位分配 + TSFN 提交」 */
void iso_dispatch_event(iso_gen* g, uiohook_event* ev) {
  iso_msg* msg;
  int64_t t;
  int slot = -1;
  napi_status status;
  int barrierDisabled = 0;

  if (!g) return;
  AcquireSRWLockExclusive(&g->gate);
#ifdef ISO_TEST_VARIANT
  barrierDisabled = l32(&g->test_barrier_disabled) != 0;
#endif
  if (!barrierDisabled && l32(&g->entryClosed) != 0) {
    InterlockedIncrement64(&g->R_after_close);
    InterlockedIncrement64(&g->R);
    ReleaseSRWLockExclusive(&g->gate);
    return;
  }
  if (g->tsfn == NULL) {
    InterlockedIncrement64(&g->R_after_close);
    InterlockedIncrement64(&g->R);
    ReleaseSRWLockExclusive(&g->gate);
    return;
  }
  t = InterlockedIncrement64(&g->nextTicket) - 1;
  if (!alloc_slot(g, (uint64_t)t, &slot)) {
    InterlockedDecrement64(&g->nextTicket);
    InterlockedIncrement64(&g->R_capacity);
    InterlockedIncrement64(&g->capacityRejects);
    InterlockedIncrement64(&g->R);
    ReleaseSRWLockExclusive(&g->gate);
    return;
  }
  msg = (iso_msg*)malloc(sizeof(iso_msg));
#ifdef ISO_TEST_VARIANT
  if (msg && InterlockedCompareExchange(&g->test_fail_next_alloc_active, 0, 1) == 1) {
    free(msg);
    msg = NULL;
  }
#endif
  if (!msg) {
    InterlockedCompareExchange(&g->slots[slot].state, 0, 1);
    InterlockedDecrement64(&g->pendingSlots);
    InterlockedDecrement64(&g->nextTicket);
    InterlockedIncrement64(&g->R_alloc_failed);
    InterlockedIncrement64(&g->R);
    ReleaseSRWLockExclusive(&g->gate);
    return;
  }
  msg->gen = g;
  msg->ticket = (uint64_t)t;
  msg->slot = slot;
  memcpy(&msg->ev, ev, sizeof(uiohook_event));

  InterlockedIncrement64(&g->queueDepth);
#ifdef ISO_TEST_VARIANT
  {
    LONG forced = InterlockedExchange(&g->test_force_submit_status, 0);
    if (forced == 1) status = napi_closing;
    else if (forced == 2) status = napi_invalid_arg;
    else status = napi_call_threadsafe_function(g->tsfn, msg, napi_tsfn_nonblocking);
  }
#else
  status = napi_call_threadsafe_function(g->tsfn, msg, napi_tsfn_nonblocking);
#endif
  if (status == napi_ok) {
    InterlockedIncrement64(&g->E);
    /* 真实计数：若提交时入口已关闭（屏障失效的负向对照）则如实记录 */
    if (l32(&g->entryClosed) != 0) InterlockedIncrement64(&g->enqueueAfterClose);
    ReleaseSRWLockExclusive(&g->gate);
    return;
  }
  InterlockedDecrement64(&g->queueDepth);
  free(msg);
  InterlockedCompareExchange(&g->slots[slot].state, 0, 1);
  InterlockedDecrement64(&g->pendingSlots);
  InterlockedDecrement64(&g->nextTicket);
  if (status == napi_closing) {
    InterlockedIncrement64(&g->R_tsfn_closing);
  } else {
    InterlockedIncrement64(&g->R_tsfn_error);
  }
  InterlockedIncrement64(&g->R);
  ReleaseSRWLockExclusive(&g->gate);
}

static void evict_old_gens(void) {
  while (g_gen_count >= ISO_RING_MAX) {
    iso_gen* prev = NULL;
    iso_gen* cur = g_gens;
    iso_gen* victim = NULL;
    iso_gen* victim_prev = NULL;
    while (cur != NULL) {
      if (l32(&cur->tsfnFinalized) != 0 && l32(&cur->workerRunning) == 0 && cur != g_current) {
        victim = cur; victim_prev = prev; break;
      }
      prev = cur; cur = cur->next;
    }
    if (!victim) break;
    if (victim_prev) victim_prev->next = victim->next; else g_gens = victim->next;
    free(victim);
    g_gen_count--;
  }
}

iso_gen* iso_create_and_start(napi_env env, napi_value js_cb, const char** err_msg) {
  iso_gen* g;
  napi_status status;
  napi_value resource_name;
  int ws;

  AcquireSRWLockExclusive(&g_lock);
  if (g_current != NULL) {
    const char* reason = l32(&g_current->stopFailed) != 0 ? "previous_stop_failed" : "already_running";
    ReleaseSRWLockExclusive(&g_lock);
    *err_msg = reason;
    return NULL;
  }
  if (InterlockedCompareExchange(&g_next_start_failure, 0, 1) == 1) {
    ReleaseSRWLockExclusive(&g_lock);
    *err_msg = "worker_start_failed";
    return NULL;
  }
  evict_old_gens();
  g = (iso_gen*)calloc(1, sizeof(iso_gen));
  if (!g) { ReleaseSRWLockExclusive(&g_lock); *err_msg = "out_of_memory"; return NULL; }
  g->gen = next_gen_id();
  g->slots = (iso_slot_t*)calloc(ISO_SLOT_COUNT, sizeof(iso_slot_t));
  if (!g->slots) { free(g); ReleaseSRWLockExclusive(&g_lock); *err_msg = "out_of_memory"; return NULL; }
  InitializeSRWLock(&g->gate);

  napi_create_string_utf8(env, "WWAXIS_UIOHOOK_ISOLATED", NAPI_AUTO_LENGTH, &resource_name);
  status = napi_create_threadsafe_function(env, js_cb, NULL, resource_name, 0, 1,
    g, tsfn_finalize, NULL, iso_call_js, &g->tsfn);
  if (status != napi_ok) {
    free(g->slots); free(g);
    ReleaseSRWLockExclusive(&g_lock);
    *err_msg = "tsfn_create_failed";
    return NULL;
  }
  g->env = env;
  InterlockedExchange(&g->workerRunning, 1);
  g->next = g_gens;
  g_gens = g;
  g_current = g;
  g_gen_count++;
  ReleaseSRWLockExclusive(&g_lock);

  ws = iso_worker_start(g);
  if (ws != 0) {
    /* 启动失败回滚：入口关闭；若工作线程尚未确认退出则保留资源并标记 stopFailed 阻止不安全重开 */
    AcquireSRWLockExclusive(&g->gate);
    InterlockedExchange(&g->entryClosed, 1);
    ReleaseSRWLockExclusive(&g->gate);
    if (ws == 1) {
      InterlockedExchange(&g->workerRunning, 0);
      AcquireSRWLockExclusive(&g_lock);
      if (g_current == g) g_current = NULL;
      ReleaseSRWLockExclusive(&g_lock);
      if (g->tsfn != NULL) {
        napi_threadsafe_function t = g->tsfn;
        napi_release_threadsafe_function(t, napi_tsfn_release);
        g->tsfn = NULL;
      }
      *err_msg = "worker_start_failed";
    } else {
      InterlockedExchange(&g->stopFailed, 1);
      InterlockedExchange(&g->startUnconfirmed, 1);
      /* 释放 JS 投递通道（TSFN），避免未确认启动的线程句柄阻止事件循环自然退出，
       * 从而保证进程退出时的 env cleanup 能覆盖并清理该线程；线程及同步原语仍保留。 */
      if (g->tsfn != NULL) {
        napi_threadsafe_function t = g->tsfn;
        napi_release_threadsafe_function(t, napi_tsfn_release);
        g->tsfn = NULL;
      }
      *err_msg = "worker_start_unconfirmed";
    }
    return NULL;
  }
  g->workerStarted = 1;
  return g;
}

int iso_stop(iso_gen* g, const char** reason) {
  int wr;
  if (!g) { *reason = "unknown_gen"; return 0; }
  if (l32(&g->workerRunning) == 0) { *reason = "not_running"; return 0; }
  /* 入口关闭屏障与 dispatch 提交在同一 gate 内序列化 */
  AcquireSRWLockExclusive(&g->gate);
  InterlockedExchange(&g->entryClosed, 1);
  ReleaseSRWLockExclusive(&g->gate);

  wr = iso_worker_stop(g);
  if (wr != 0) {
    InterlockedExchange(&g->stopFailed, 1);
    *reason = (wr == 1) ? "stop_failed" : "join_failed";
    return 0;
  }
  g->workerStarted = 0;
  InterlockedExchange(&g->workerExited, 1);
  InterlockedExchange(&g->stopFailed, 0);
  InterlockedExchange(&g->startUnconfirmed, 0);
  if (g->tsfn != NULL) {
    napi_threadsafe_function t = g->tsfn;
    napi_release_threadsafe_function(t, napi_tsfn_release);
    g->tsfn = NULL;
  }
  InterlockedExchange(&g->workerRunning, 0);
  AcquireSRWLockExclusive(&g_lock);
  if (g_current == g) g_current = NULL;
  ReleaseSRWLockExclusive(&g_lock);
  return 1;
}

double iso_handoff(iso_gen* g) {
  int64_t fence;
  if (!g) return -1;
  if (l32(&g->workerRunning) == 0 || l32(&g->entryClosed) != 0) return -1;
  fence = l64(&g->nextTicket);
  if (fence > l64(&g->handoffFence)) {
    InterlockedExchange64(&g->handoffFence, fence);
  }
  return (double)l64(&g->handoffFence);
}

/* 仅当存在未确认启动且尚未清理的活动代时返回其代际号，否则返回 -1。
 * 供 JS 门面取得有代际身份的恢复入口（不允许无身份全局强停）。 */
double iso_pending_unconfirmed(void) {
  iso_gen* g = g_current;
  if (g != NULL && l32(&g->startUnconfirmed) != 0) return (double)g->gen;
  return -1;
}

void iso_cleanup_all(void) {
  iso_gen* g;
  AcquireSRWLockExclusive(&g_lock);
  for (g = g_gens; g != NULL; g = g->next) {
    /* 覆盖未完成启动线程：不依赖 workerStarted，只要线程可能存活或代仍标记运行即尝试清理 */
    if (l32(&g->workerRunning) != 0 || g->worker.running || g->workerStarted) {
      AcquireSRWLockExclusive(&g->gate);
      InterlockedExchange(&g->entryClosed, 1);
      ReleaseSRWLockExclusive(&g->gate);
      if (iso_worker_stop(g) == 0) {
        g->workerStarted = 0;
        InterlockedExchange(&g->workerExited, 1);
        InterlockedExchange(&g->workerRunning, 0);
        InterlockedExchange(&g->stopFailed, 0);
        InterlockedExchange(&g->startUnconfirmed, 0);
        if (g->tsfn != NULL) {
          napi_threadsafe_function t = g->tsfn;
          napi_release_threadsafe_function(t, napi_tsfn_release);
          g->tsfn = NULL;
        }
        if (g_current == g) g_current = NULL;
      }
      /* 清理失败：保留线程与同步资源，不伪造 workerExited */
    }
  }
  ReleaseSRWLockExclusive(&g_lock);
}

napi_value iso_make_snapshot(napi_env env, iso_gen* g) {
  napi_value obj, v;
  int64_t missing = 0, pending = 0;
  if (!g) { napi_get_null(env, &obj); return obj; }
  napi_create_object(env, &obj);
#define SET_NUM(name, val) do { napi_create_double(env, (double)(val), &v); napi_set_named_property(env, obj, name, v); } while (0)
  if (g->slots != NULL) {
    pending = l64(&g->pendingSlots);
  } else {
    missing = l64(&g->finalMissing);
  }
  SET_NUM("gen", (double)g->gen);
  SET_NUM("E", l64(&g->E));
  SET_NUM("R", l64(&g->R));
  SET_NUM("H", l64(&g->H));
  SET_NUM("D", l64(&g->D));
  SET_NUM("R_after_close", l64(&g->R_after_close));
  SET_NUM("R_tsfn_closing", l64(&g->R_tsfn_closing));
  SET_NUM("R_tsfn_error", l64(&g->R_tsfn_error));
  SET_NUM("R_alloc_failed", l64(&g->R_alloc_failed));
  SET_NUM("R_capacity", l64(&g->R_capacity));
  SET_NUM("D_closed_gen", l64(&g->D_closed_gen));
  SET_NUM("D_handoff", l64(&g->D_handoff));
  SET_NUM("D_js_rejected", l64(&g->D_js_rejected));
  SET_NUM("D_env_null", l64(&g->D_env_null));
  SET_NUM("D_other", l64(&g->D_other));
  SET_NUM("queueDepth", l64(&g->queueDepth));
  SET_NUM("inFlight", l64(&g->inFlight));
  SET_NUM("duplicates", l64(&g->duplicates));
  SET_NUM("missing", missing);
  SET_NUM("settledH", l64(&g->H));
  SET_NUM("settledD", l64(&g->D));
  SET_NUM("jsErrors", l64(&g->jsErrors));
  SET_NUM("staleCrossGen", l64(&g->staleCrossGen));
  SET_NUM("nextTicket", l64(&g->nextTicket));
  SET_NUM("handoffFence", l64(&g->handoffFence));
  SET_NUM("entryClosed", l32(&g->entryClosed));
  SET_NUM("workerExited", l32(&g->workerExited));
  SET_NUM("tsfnFinalized", l32(&g->tsfnFinalized));
  SET_NUM("workerRunning", l32(&g->workerRunning));
  SET_NUM("active", g_current == g ? 1 : 0);
  SET_NUM("stopFailed", l32(&g->stopFailed));
  SET_NUM("startUnconfirmed", l32(&g->startUnconfirmed));
  SET_NUM("slotsAvailable", g->slots != NULL ? 1 : 0);
  SET_NUM("capacity", ISO_SLOT_COUNT);
  SET_NUM("pendingSlots", pending);
  SET_NUM("highWaterSlots", l64(&g->highWaterSlots));
  SET_NUM("slotReuses", l64(&g->slotReuses));
  SET_NUM("capacityRejects", l64(&g->capacityRejects));
  SET_NUM("enqueueAfterClose", l64(&g->enqueueAfterClose));
  SET_NUM("workerEnabled", g->worker.enabled);
  SET_NUM("workerDisabled", g->worker.disabled);
  SET_NUM("workerThreadDone", g->worker.thread_done);
  SET_NUM("workerThreadStatus", g->worker.thread_status);
  SET_NUM("workerStopStatus", g->worker.stop_status);
  SET_NUM("workerJoinStatus", g->worker.join_status);
  SET_NUM("retainedGens", g_gen_count);
#undef SET_NUM
  return obj;
}

napi_value iso_make_slots(napi_env env, iso_gen* g) {
  napi_value arr, item, v;
  uint32_t idx = 0;
  int i;
  napi_create_array(env, &arr);
  if (!g || g->slots == NULL) return arr;
  for (i = 0; i < ISO_SLOT_COUNT; i++) {
    if (l32(&g->slots[i].state) != 1) continue;
    napi_create_object(env, &item);
    napi_create_uint32(env, (uint32_t)i, &v); napi_set_named_property(env, item, "slot", v);
    napi_create_double(env, (double)l64(&g->slots[i].ticket), &v); napi_set_named_property(env, item, "ticket", v);
    napi_set_element(env, arr, idx++, item);
    if (idx >= 4096) break; /* 观测上限，避免大积压时构造超大数组 */
  }
  return arr;
}

#ifdef ISO_TEST_VARIANT
int iso_test_force_settle(iso_gen* g, int slot, uint64_t ticket, int outcome, int reason) {
  return iso_settle(g, slot, ticket, outcome, reason);
}

napi_value iso_make_slots_used(napi_env env, iso_gen* g) {
  napi_value arr, item, v;
  uint32_t idx = 0;
  int i;
  napi_create_array(env, &arr);
  if (!g || g->slots == NULL) return arr;
  for (i = 0; i < ISO_SLOT_COUNT; i++) {
    if (l32(&g->slots[i].used) == 0) continue;
    napi_create_object(env, &item);
    napi_create_uint32(env, (uint32_t)i, &v); napi_set_named_property(env, item, "slot", v);
    napi_create_double(env, (double)l64(&g->slots[i].ticket), &v); napi_set_named_property(env, item, "ticket", v);
    napi_create_uint32(env, (uint32_t)l32(&g->slots[i].state), &v); napi_set_named_property(env, item, "state", v);
    napi_set_element(env, arr, idx++, item);
    if (idx >= 4096) break;
  }
  return arr;
}
#endif

napi_value iso_make_all_snapshots(napi_env env) {
  napi_value arr, snap;
  uint32_t idx = 0;
  iso_gen* g;
  napi_create_array(env, &arr);
  AcquireSRWLockShared(&g_lock);
  for (g = g_gens; g != NULL; g = g->next) {
    snap = iso_make_snapshot(env, g);
    napi_set_element(env, arr, idx++, snap);
  }
  ReleaseSRWLockShared(&g_lock);
  return arr;
}
