/* ============================================================
 * 生产工作线程控制流（W2B.1）：基于 libuiohook 只读钩子，绝不注入/模拟输入。
 *
 * 状态机（每代独立，不使用全局线程/互斥/条件变量）：
 *   start: 初始化 mutex/cond → hook_set_dispatch_proc → 创建线程 → 等待
 *          enabled(EVENT_HOOK_ENABLED) 或 thread_done(hook_run 返回)，带超时；
 *          enabled → 成功；thread_done 且未 enabled / 超时 → 调用 hook_stop、
 *          等待线程退出并 join 确认后清理并返回失败（清理未确认返回 2，由上层保留资源）。
 *   stop:  若尚未收到成功 hook_stop → 调用 hook_stop 并检查返回值；
 *          失败 → 返回 1（不销毁仍可能被线程使用的同步原语、不置 workerExited）；
 *          成功 → 等待 thread_done（带超时）→ uv_thread_join 并检查返回值；
 *          仅当 join 成功才销毁 mutex/cond 并返回 0；超时/join 失败返回 2。
 * 本文件与隔离测试变体共用（测试变体用 substitute_hook.c 替换 hook_* 符号，
 * 不链接 libuiohook、不安装真实系统钩子）。
 * ============================================================ */
#include "isolated_core.h"
#include <stdarg.h>
#include <stdio.h>
#include <uiohook.h>
#ifdef ISO_WORKERCTRL_TEST
#include "subhook.h"
#endif

static iso_gen* volatile g_active_worker_gen = NULL;

bool logger_proc(unsigned int level, const char* format, ...) {
  bool status = false;
  va_list args;
  switch (level) {
  case LOG_LEVEL_WARN:
  case LOG_LEVEL_ERROR:
    va_start(args, format);
    status = vfprintf(stderr, format, args) >= 0;
    va_end(args);
    break;
  default:
    break;
  }
  return status;
}

static void worker_dispatch_proc(uiohook_event* const event) {
  iso_gen* g = g_active_worker_gen;
  if (!g) return;
  switch (event->type) {
  case EVENT_HOOK_ENABLED:
    uv_mutex_lock(&g->worker.mutex);
    g->worker.enabled = 1;
    uv_cond_broadcast(&g->worker.cond);
    uv_mutex_unlock(&g->worker.mutex);
    break;
  case EVENT_HOOK_DISABLED:
    uv_mutex_lock(&g->worker.mutex);
    g->worker.disabled = 1;
    uv_cond_broadcast(&g->worker.cond);
    uv_mutex_unlock(&g->worker.mutex);
    break;
  case EVENT_KEY_PRESSED:
  case EVENT_KEY_RELEASED:
  case EVENT_MOUSE_CLICKED:
  case EVENT_MOUSE_PRESSED:
  case EVENT_MOUSE_RELEASED:
  case EVENT_MOUSE_MOVED:
  case EVENT_MOUSE_DRAGGED:
  case EVENT_MOUSE_WHEEL:
    iso_dispatch_event(g, event);
    break;
  default:
    break;
  }
}

static void hook_thread_proc(void* arg) {
  iso_gen* g = (iso_gen*)arg;
  int st;
#ifdef _WIN32
  {
    HANDLE this_thread = GetCurrentThread();
    if (SetThreadPriority(this_thread, THREAD_PRIORITY_TIME_CRITICAL) == FALSE) {
      logger_proc(LOG_LEVEL_WARN, "uiohook-isolated: SetThreadPriority failed (%lu)\n", (unsigned long)GetLastError());
    }
  }
#endif
  st = hook_run();
  uv_mutex_lock(&g->worker.mutex);
  g->worker.thread_status = st;
  g->worker.thread_done = 1;
  uv_cond_broadcast(&g->worker.cond);
  uv_mutex_unlock(&g->worker.mutex);
}

/* 等待 thread_done（带超时）；返回 0=已完成，-1=超时 */
static int wait_thread_done(iso_gen* g, int timeout_ms) {
  int rc = 0;
  uint64_t ns = (uint64_t)timeout_ms * 1000000ULL;
  uv_mutex_lock(&g->worker.mutex);
  while (!g->worker.thread_done && rc == 0) {
    rc = uv_cond_timedwait(&g->worker.cond, &g->worker.mutex, ns);
  }
  rc = g->worker.thread_done ? 0 : -1;
  uv_mutex_unlock(&g->worker.mutex);
  return rc;
}

int iso_worker_start(iso_gen* g) {
  int enabled = 0;
  int done = 0;
  int rc = 0;
  uint64_t ns = (uint64_t)ISO_WORKER_WAIT_MS * 1000000ULL;
  if (!g) return 1;
  memset(&g->worker, 0, sizeof(g->worker));
  g->worker.thread_status = UIOHOOK_FAILURE;
  g->worker.stop_status = -1;
  g->worker.join_status = -1;
  if (uv_mutex_init(&g->worker.mutex) != 0) return 1;
  if (uv_cond_init(&g->worker.cond) != 0) { uv_mutex_destroy(&g->worker.mutex); return 1; }

  hook_set_logger_proc(logger_proc);
  hook_set_dispatch_proc(worker_dispatch_proc);
  g_active_worker_gen = g;

  uv_mutex_lock(&g->worker.mutex);
  if (uv_thread_create(&g->worker.thread, hook_thread_proc, g) != 0) {
    uv_mutex_unlock(&g->worker.mutex);
    g_active_worker_gen = NULL;
    uv_cond_destroy(&g->worker.cond);
    uv_mutex_destroy(&g->worker.mutex);
    return 1;
  }
  g->worker.running = 1;
  while (!g->worker.enabled && !g->worker.thread_done && rc == 0) {
    rc = uv_cond_timedwait(&g->worker.cond, &g->worker.mutex, ns);
  }
  enabled = g->worker.enabled;
  done = g->worker.thread_done;
  uv_mutex_unlock(&g->worker.mutex);
  if (enabled) return 0;

  /* 启动失败或超时：尝试停止并确认线程退出 */
  {
    int hs = hook_stop();
    g->worker.stop_status = hs;
    (void)done;
    if (wait_thread_done(g, ISO_WORKER_WAIT_MS) == 0) {
      int jr;
#ifdef ISO_WORKERCTRL_TEST
      if (subhook_should_fail_join()) {
        g->worker.join_status = -3;
        return 2; /* 仅测试注入：模拟 join 失败，线程退出未确认 */
      }
#endif
      jr = uv_thread_join(&g->worker.thread);
      g->worker.join_status = jr;
      if (jr == 0) {
        g->worker.running = 0;
        g_active_worker_gen = NULL;
        uv_cond_destroy(&g->worker.cond);
        uv_mutex_destroy(&g->worker.mutex);
        return 1; /* 已清理的启动失败 */
      }
    }
    return 2; /* 线程退出未确认：保留资源，交由上层阻止不安全重开 */
  }
}

int iso_worker_stop(iso_gen* g) {
  int hs;
  int jr;
  if (!g) return 1;
  if (!g->worker.running) return 1;
  if (g->worker.stop_status != UIOHOOK_SUCCESS) {
    hs = hook_stop();
    g->worker.stop_status = hs;
    if (hs != UIOHOOK_SUCCESS) return 1; /* stop_failed：线程可能仍在运行，保留资源 */
  }
  if (wait_thread_done(g, ISO_WORKER_WAIT_MS) != 0) {
    g->worker.join_status = -2;
    return 2; /* 线程未在超时内退出 */
  }
#ifdef ISO_WORKERCTRL_TEST
  if (subhook_should_fail_join()) {
    g->worker.join_status = -3;
    return 2; /* 仅测试注入：模拟 join 失败 */
  }
#endif
  jr = uv_thread_join(&g->worker.thread);
  g->worker.join_status = jr;
  if (jr != 0) return 2; /* join 失败：不得销毁仍被线程使用的资源 */
  g->worker.running = 0;
  g_active_worker_gen = NULL;
  uv_cond_destroy(&g->worker.cond);
  uv_mutex_destroy(&g->worker.mutex);
  return 0;
}

void iso_worker_push(iso_gen* g, LONG64 n) {
  (void)g; (void)n; /* 生产变体不提供合成事件入口 */
}
