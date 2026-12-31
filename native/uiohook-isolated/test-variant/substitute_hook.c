/* ============================================================
 * 隔离测试变体（worker-control）：替代 libuiohook 的 hook_* 符号。
 * 用于在不安装真实系统钩子的前提下，让生产 uiohook_worker_real.c 的完整控制流
 * （start 握手 / ENABLED / DISABLED / hook_stop 失败 / join 超时 / 迟到事件）可被验证。
 * ============================================================ */
#include "isolated_core.h"
#include "subhook.h"

static dispatcher_t g_dispatch = NULL;
static logger_t g_logger = NULL;

static uv_mutex_t g_m;
static uv_cond_t g_c;
static int g_inited = 0;

static int g_run_status = 0;
static int g_stop_status = 0;
static int g_stop_hangs = 0;
static int g_emit_before_exit = 0;
static int g_never_enabled = 0;
static int g_start_delay_ms = 0;
static int g_stop_requested = 0;
static int g_running = 0;
static int g_fail_join = 0;

static void ensure_init(void) {
  if (!g_inited) {
    uv_mutex_init(&g_m);
    uv_cond_init(&g_c);
    g_inited = 1;
  }
}

void hook_set_dispatch_proc(dispatcher_t dispatch_proc) { g_dispatch = dispatch_proc; }
void hook_set_logger_proc(logger_t logger_proc) { g_logger = logger_proc; }

int hook_run(void) {
  int status;
  ensure_init();
  uv_mutex_lock(&g_m);
  status = g_run_status;
  g_run_status = 0;
  uv_mutex_unlock(&g_m);
  if (g_start_delay_ms > 0) uv_sleep((unsigned int)g_start_delay_ms);
  if (status != 0) {
    return status; /* 模拟启动失败：不派发 ENABLED */
  }
  if (!g_never_enabled && g_dispatch) {
    uiohook_event ev;
    memset(&ev, 0, sizeof(ev));
    ev.type = EVENT_HOOK_ENABLED;
    g_dispatch(&ev);
  }
  uv_mutex_lock(&g_m);
  g_running = 1;
  while (!g_stop_requested) uv_cond_wait(&g_c, &g_m);
  g_stop_requested = 0;
  g_running = 0;
  uv_mutex_unlock(&g_m);

  /* 可选：停止期间（entryClosed 已置位、线程尚未退出）继续派发事件，用于屏障交错验证 */
  if (g_emit_before_exit > 0 && g_dispatch) {
    int i;
    int n = g_emit_before_exit;
    for (i = 0; i < n; i++) {
      uiohook_event ev;
      memset(&ev, 0, sizeof(ev));
      ev.type = EVENT_KEY_PRESSED;
      ev.time = (uint64_t)GetTickCount64();
      ev.data.keyboard.keycode = 0x12;
      g_dispatch(&ev);
    }
  }

  /* 可选：join 挂起（hook_stop 已成功但线程不退出） */
  uv_mutex_lock(&g_m);
  while (g_stop_hangs) uv_cond_wait(&g_c, &g_m);
  uv_mutex_unlock(&g_m);

  if (g_dispatch) {
    uiohook_event ev;
    memset(&ev, 0, sizeof(ev));
    ev.type = EVENT_HOOK_DISABLED;
    g_dispatch(&ev);
  }
  /* 仅测试：可选写出线程真实退出标记（用于验证 env cleanup 是否覆盖未确认启动线程） */
  {
    const char* marker = getenv("WWAXIS_SUBHOOK_MARKER");
    if (marker && marker[0]) {
      FILE* fp = fopen(marker, "w");
      if (fp) { fputs("hook-thread-exited\n", fp); fclose(fp); }
    }
  }
  return 0;
}

int hook_stop(void) {
  int status;
  ensure_init();
  uv_mutex_lock(&g_m);
  status = g_stop_status;
  if (status != 0) {
    uv_mutex_unlock(&g_m);
    return status; /* 模拟 hook_stop 失败：线程保持运行 */
  }
  g_stop_requested = 1;
  uv_cond_broadcast(&g_c);
  uv_mutex_unlock(&g_m);
  return 0;
}

/* ---- 测试控制接口 ---- */
void subhook_set_next_run_status(int status) {
  ensure_init();
  uv_mutex_lock(&g_m); g_run_status = status; uv_mutex_unlock(&g_m);
}
void subhook_set_stop_status(int status) {
  ensure_init();
  uv_mutex_lock(&g_m); g_stop_status = status; uv_mutex_unlock(&g_m);
}
void subhook_set_stop_hangs(int flag) {
  ensure_init();
  uv_mutex_lock(&g_m); g_stop_hangs = flag ? 1 : 0; uv_cond_broadcast(&g_c); uv_mutex_unlock(&g_m);
}
void subhook_unhang(void) {
  ensure_init();
  uv_mutex_lock(&g_m); g_stop_hangs = 0; uv_cond_broadcast(&g_c); uv_mutex_unlock(&g_m);
}
void subhook_set_emit_before_exit(int n) {
  ensure_init();
  uv_mutex_lock(&g_m); g_emit_before_exit = n < 0 ? 0 : n; uv_mutex_unlock(&g_m);
}
void subhook_set_never_enabled(int flag) {
  ensure_init();
  uv_mutex_lock(&g_m); g_never_enabled = flag ? 1 : 0; uv_mutex_unlock(&g_m);
}
void subhook_set_start_delay_ms(int ms) {
  ensure_init();
  uv_mutex_lock(&g_m); g_start_delay_ms = ms < 0 ? 0 : ms; uv_mutex_unlock(&g_m);
}
void subhook_set_fail_join(int flag) {
  ensure_init();
  uv_mutex_lock(&g_m); g_fail_join = flag ? 1 : 0; uv_mutex_unlock(&g_m);
}
int subhook_should_fail_join(void) {
  int v;
  ensure_init();
  uv_mutex_lock(&g_m); v = g_fail_join; uv_mutex_unlock(&g_m);
  return v;
}
void subhook_reset(void) {
  ensure_init();
  uv_mutex_lock(&g_m);
  g_run_status = 0; g_stop_status = 0; g_stop_hangs = 0; g_emit_before_exit = 0;
  g_never_enabled = 0; g_start_delay_ms = 0; g_stop_requested = 0; g_fail_join = 0;
  uv_cond_broadcast(&g_c);
  uv_mutex_unlock(&g_m);
}

static void emit_thread_proc(void* arg) {
  int n = (int)(intptr_t)arg;
  int i;
  for (i = 0; i < n; i++) {
    uiohook_event ev;
    memset(&ev, 0, sizeof(ev));
    ev.type = EVENT_KEY_PRESSED;
    ev.time = (uint64_t)GetTickCount64();
    ev.data.keyboard.keycode = 0x12;
    if (g_dispatch) g_dispatch(&ev);
  }
}

int subhook_emit(int n) {
  uv_thread_t t;
  if (n <= 0) return 0;
  if (uv_thread_create(&t, emit_thread_proc, (void*)(intptr_t)n) != 0) return -1;
  uv_thread_join(&t);
  return 0;
}
