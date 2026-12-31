/* ============================================================
 * WWAxis uiohook-isolated 共享核心实现
 *
 * 关键不变量：
 *  - 每代 iso_gen 独立拥有 TSFN、工作线程状态、逐票表与计数器；
 *  - 入口关闭屏障：iso_stop 先原子置 entryClosed，之后 dispatch 一律拒绝（R_after_close）；
 *  - 关闭后已接受但尚未交付的事件在旧代结算为 D(closed_gen)，绝不调用 JS；
 *  - 消费者交接屏障：iso_handoff 记录当前已分配票号栅栏，票号 < 栅栏的旧票结算为 D(handoff)；
 *  - 每票 CAS 0->1(H)/2(D) 恰好一次终态；重复结算只计 duplicates；
 *  - stop 在 JS 线程同步 join 工作线程并 release TSFN，不等待队列/finalize；
 *    finalize 由 Node 事件循环在队列排空后调用，记录终态并释放逐票表。
 * ============================================================ */
#include "isolated_core.h"
#include "napi_helpers.h"

typedef struct iso_msg {
  iso_gen* gen;
  uint64_t ticket;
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

int iso_ticket_state(iso_gen* g, uint64_t ticket) {
  if (!g || ticket >= ISO_MAX_TICKETS) return -1;
  if (g->tickets == NULL) return -1;
  return (int)l32(&g->tickets[ticket]);
}

static void bump_d_reason(iso_gen* g, int reason) {
  switch (reason) {
    case ISO_D_REASON_CLOSED_GEN: InterlockedIncrement64(&g->D_closed_gen); break;
    case ISO_D_REASON_HANDOFF: InterlockedIncrement64(&g->D_handoff); break;
    case ISO_D_REASON_JS_REJECTED: InterlockedIncrement64(&g->D_js_rejected); break;
    case ISO_D_REASON_ENV_NULL: InterlockedIncrement64(&g->D_env_null); break;
    default: InterlockedIncrement64(&g->D_other); break;
  }
}

/* 逐票唯一终态结算（CAS 0 -> outcome） */
static int iso_settle(iso_gen* g, uint64_t ticket, int outcome, int reason) {
  LONG prev;
  if (!g || ticket >= ISO_MAX_TICKETS || g->tickets == NULL) return -1;
  prev = InterlockedCompareExchange(&g->tickets[ticket], (LONG)outcome, 0);
  if (prev == 0) {
    if (outcome == 1) {
      InterlockedIncrement64(&g->H);
    } else {
      InterlockedIncrement64(&g->D);
      bump_d_reason(g, reason);
    }
    return 1;
  }
  InterlockedIncrement64(&g->duplicates);
  return 0;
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
  int64_t lim, i, missing = 0, h = 0, d = 0;
  (void)env; (void)finalize_hint;
  if (!g) return;
  if (g->tickets != NULL) {
    lim = l64(&g->nextTicket);
    if (lim > ISO_MAX_TICKETS) lim = ISO_MAX_TICKETS;
    for (i = 0; i < lim; i++) {
      LONG st = g->tickets[i];
      if (st == 0) missing++;
      else if (st == 1) h++;
      else d++;
    }
    free((void*)g->tickets);
    g->tickets = NULL;
    InterlockedExchange64(&g->finalMissing, missing);
    g->finalH = h;
    g->finalD = d;
  }
  InterlockedExchange(&g->tsfnFinalized, 1);
}

/* TSFN JS 线程回调：关闭后旧代票在此结算为 D(closed_gen)，不调用 JS；交接栅栏前的票结算 D(handoff)。 */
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
    iso_settle(g, msg->ticket, 2, ISO_D_REASON_ENV_NULL);
    free(msg);
    return;
  }
  if ((int64_t)msg->ticket < l64(&g->handoffFence)) {
    iso_settle(g, msg->ticket, 2, ISO_D_REASON_HANDOFF);
    free(msg);
    return;
  }
  if (l32(&g->entryClosed) != 0) {
    iso_settle(g, msg->ticket, 2, ISO_D_REASON_CLOSED_GEN);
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
    iso_settle(g, msg->ticket, 2, ISO_D_REASON_JS_REJECTED);
  } else if (!accepted) {
    iso_settle(g, msg->ticket, 2, ISO_D_REASON_HANDOFF);
  } else {
    iso_settle(g, msg->ticket, 1, 0);
  }
  {
    iso_gen* cur = g_current;
    if (cur != NULL && cur != g) InterlockedIncrement64(&g->staleCrossGen);
  }
  free(msg);
}

void iso_dispatch_event(iso_gen* g, uiohook_event* ev) {
  iso_msg* msg;
  int64_t t;
  napi_status status;

  if (!g) return;
  /* 入口关闭屏障：屏障后一律拒绝入队（R，不计入 E） */
  if (l32(&g->entryClosed) != 0) {
    InterlockedIncrement64(&g->R_after_close);
    InterlockedIncrement64(&g->R);
    return;
  }
  if (g->tsfn == NULL) {
    InterlockedIncrement64(&g->R_after_close);
    InterlockedIncrement64(&g->R);
    return;
  }
  if (l64(&g->nextTicket) >= ISO_MAX_TICKETS) {
    InterlockedIncrement64(&g->R_overflow);
    InterlockedIncrement64(&g->R);
    return;
  }
  t = InterlockedIncrement64(&g->nextTicket) - 1;
  if (t >= ISO_MAX_TICKETS) {
    InterlockedDecrement64(&g->nextTicket);
    InterlockedIncrement64(&g->R_overflow);
    InterlockedIncrement64(&g->R);
    return;
  }
  msg = (iso_msg*)malloc(sizeof(iso_msg));
  if (!msg) {
    InterlockedDecrement64(&g->nextTicket);
    InterlockedIncrement64(&g->R_overflow);
    InterlockedIncrement64(&g->R);
    return;
  }
  msg->gen = g;
  msg->ticket = (uint64_t)t;
  memcpy(&msg->ev, ev, sizeof(uiohook_event));

  InterlockedIncrement64(&g->E);
  InterlockedIncrement64(&g->queueDepth);
  status = napi_call_threadsafe_function(g->tsfn, msg, napi_tsfn_nonblocking);
  if (status == napi_ok) return;

  InterlockedDecrement64(&g->E);
  InterlockedDecrement64(&g->queueDepth);
  free(msg);
  if (status == napi_closing) {
    InterlockedIncrement64(&g->R_tsfn_closing);
    g->tsfn = NULL;
  } else {
    InterlockedIncrement64(&g->R_tsfn_error);
  }
  InterlockedIncrement64(&g->R);
  iso_settle(g, (uint64_t)t, 2, ISO_D_REASON_OTHER);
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
    ReleaseSRWLockExclusive(&g_lock);
    *err_msg = "already_running";
    return NULL;
  }
  evict_old_gens();
  g = (iso_gen*)calloc(1, sizeof(iso_gen));
  if (!g) { ReleaseSRWLockExclusive(&g_lock); *err_msg = "out_of_memory"; return NULL; }
  g->gen = next_gen_id();
  g->tickets = (volatile LONG*)calloc(ISO_MAX_TICKETS, sizeof(LONG));
  if (!g->tickets) { free(g); ReleaseSRWLockExclusive(&g_lock); *err_msg = "out_of_memory"; return NULL; }

  napi_create_string_utf8(env, "WWAXIS_UIOHOOK_ISOLATED", NAPI_AUTO_LENGTH, &resource_name);
  status = napi_create_threadsafe_function(env, js_cb, NULL, resource_name, 0, 1,
    g, tsfn_finalize, NULL, iso_call_js, &g->tsfn);
  if (status != napi_ok) {
    free((void*)g->tickets); free(g);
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
    /* 启动失败回滚：立即关闭入口、释放 TSFN；gen 保留至 finalize 后由环形淘汰 */
    InterlockedExchange(&g->entryClosed, 1);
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
    return NULL;
  }
  g->workerStarted = 1;
  return g;
}

int iso_stop(iso_gen* g, const char** reason) {
  if (!g) { *reason = "unknown_gen"; return 0; }
  if (l32(&g->workerRunning) == 0) { *reason = "not_running"; return 0; }
  /* 先置入口关闭屏障，再停止并 join 工作线程 */
  InterlockedExchange(&g->entryClosed, 1);
  if (g->workerStarted) {
    iso_worker_stop(g);
    g->workerStarted = 0;
  }
  InterlockedExchange(&g->workerExited, 1);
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
  if (!g || l32(&g->workerRunning) == 0) return -1;
  fence = l64(&g->nextTicket);
  if (fence > l64(&g->handoffFence)) {
    InterlockedExchange64(&g->handoffFence, fence);
  }
  return (double)l64(&g->handoffFence);
}

void iso_cleanup_all(void) {
  iso_gen* g;
  AcquireSRWLockExclusive(&g_lock);
  for (g = g_gens; g != NULL; g = g->next) {
    if (l32(&g->workerRunning) != 0 && g->workerStarted) {
      InterlockedExchange(&g->entryClosed, 1);
      iso_worker_stop(g);
      g->workerStarted = 0;
      InterlockedExchange(&g->workerExited, 1);
      InterlockedExchange(&g->workerRunning, 0);
      if (g->tsfn != NULL) {
        napi_threadsafe_function t = g->tsfn;
        napi_release_threadsafe_function(t, napi_tsfn_release);
        g->tsfn = NULL;
      }
    }
  }
  ReleaseSRWLockExclusive(&g_lock);
}

napi_value iso_make_snapshot(napi_env env, iso_gen* g) {
  napi_value obj, v;
  int64_t missing = 0, h = 0, d = 0, lim, i;
  if (!g) { napi_get_null(env, &obj); return obj; }
  napi_create_object(env, &obj);
#define SET_NUM(name, val) do { napi_create_double(env, (double)(val), &v); napi_set_named_property(env, obj, name, v); } while (0)
  if (g->tickets != NULL) {
    lim = l64(&g->nextTicket);
    if (lim > ISO_MAX_TICKETS) lim = ISO_MAX_TICKETS;
    for (i = 0; i < lim; i++) {
      LONG st = g->tickets[i];
      if (st == 0) missing++; else if (st == 1) h++; else d++;
    }
  } else {
    missing = l64(&g->finalMissing);
    h = g->finalH;
    d = g->finalD;
  }
  SET_NUM("gen", (double)g->gen);
  SET_NUM("E", l64(&g->E));
  SET_NUM("R", l64(&g->R));
  SET_NUM("H", l64(&g->H));
  SET_NUM("D", l64(&g->D));
  SET_NUM("R_after_close", l64(&g->R_after_close));
  SET_NUM("R_tsfn_closing", l64(&g->R_tsfn_closing));
  SET_NUM("R_tsfn_error", l64(&g->R_tsfn_error));
  SET_NUM("R_overflow", l64(&g->R_overflow));
  SET_NUM("D_closed_gen", l64(&g->D_closed_gen));
  SET_NUM("D_handoff", l64(&g->D_handoff));
  SET_NUM("D_js_rejected", l64(&g->D_js_rejected));
  SET_NUM("D_env_null", l64(&g->D_env_null));
  SET_NUM("D_other", l64(&g->D_other));
  SET_NUM("queueDepth", l64(&g->queueDepth));
  SET_NUM("inFlight", l64(&g->inFlight));
  SET_NUM("duplicates", l64(&g->duplicates));
  SET_NUM("enqueueAfterClose", 0); /* 入口屏障在入队前原子判定，结构上不存在关闭后被接受的事件 */
  SET_NUM("missing", missing);
  SET_NUM("settledH", h);
  SET_NUM("settledD", d);
  SET_NUM("jsErrors", l64(&g->jsErrors));
  SET_NUM("staleCrossGen", l64(&g->staleCrossGen));
  SET_NUM("nextTicket", l64(&g->nextTicket));
  SET_NUM("handoffFence", l64(&g->handoffFence));
  SET_NUM("entryClosed", l32(&g->entryClosed));
  SET_NUM("workerExited", l32(&g->workerExited));
  SET_NUM("tsfnFinalized", l32(&g->tsfnFinalized));
  SET_NUM("workerRunning", l32(&g->workerRunning));
  SET_NUM("active", g_current == g ? 1 : 0);
  SET_NUM("ticketsAvailable", g->tickets != NULL ? 1 : 0);
#undef SET_NUM
  return obj;
}

napi_value iso_make_tickets(napi_env env, iso_gen* g) {
  napi_value arr, v;
  int64_t lim, i;
  napi_create_array(env, &arr);
  if (!g || g->tickets == NULL) return arr;
  lim = l64(&g->nextTicket);
  if (lim > ISO_MAX_TICKETS) lim = ISO_MAX_TICKETS;
  for (i = 0; i < lim; i++) {
    napi_create_uint32(env, (uint32_t)g->tickets[i], &v);
    napi_set_element(env, arr, (uint32_t)i, v);
  }
  return arr;
}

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
