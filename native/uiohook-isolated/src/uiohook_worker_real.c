/* ============================================================
 * 生产工作线程：基于 libuiohook 真实钩子（只读监听，绝不注入/模拟输入）。
 * 结构沿用 uiohook-napi@1.5.5 的 uiohook_worker.c，但：
 *  - 工作线程状态绑定到当前 iso_gen（不再使用全局线程/互斥/条件变量）；
 *  - 事件经 iso_dispatch_event 进入本代入口（入口关闭屏障 + 票号 + TSFN）；
 *  - stop 先 hook_stop 再 uv_thread_join，确保工作线程真实退出。
 * ============================================================ */
#include "isolated_core.h"
#include <stdarg.h>
#include <stdio.h>
#include <uiohook.h>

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

/* 钩子线程回调：EVENT_HOOK_ENABLED 时持有 running_mutex 直到 EVENT_HOOK_DISABLED/线程结束 */
static void worker_dispatch_proc(uiohook_event* const event) {
  iso_gen* g = g_active_worker_gen;
  if (!g) return;
  switch (event->type) {
  case EVENT_HOOK_ENABLED:
    uv_mutex_lock(&g->worker.running_mutex);
    uv_mutex_lock(&g->worker.mutex);
    uv_cond_signal(&g->worker.cond);
    uv_mutex_unlock(&g->worker.mutex);
    break;
  case EVENT_HOOK_DISABLED:
    uv_mutex_lock(&g->worker.mutex);
    uv_mutex_unlock(&g->worker.running_mutex);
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
#ifdef _WIN32
  {
    HANDLE this_thread = GetCurrentThread();
    if (SetThreadPriority(this_thread, THREAD_PRIORITY_TIME_CRITICAL) == FALSE) {
      logger_proc(LOG_LEVEL_WARN, "uiohook-isolated: SetThreadPriority failed (%lu)\n", (unsigned long)GetLastError());
    }
  }
#endif
  g->worker.thread_status = hook_run();
  /* 若 hook_run 未收到 ENABLED/DISABLED 即返回（启动失败），此处唤醒等待者 */
  uv_mutex_lock(&g->worker.mutex);
  uv_cond_signal(&g->worker.cond);
  uv_mutex_unlock(&g->worker.mutex);
}

int iso_worker_start(iso_gen* g) {
  int status = UIOHOOK_FAILURE;
  if (!g) return -1;
  memset(&g->worker, 0, sizeof(g->worker));
  g->worker.thread_status = UIOHOOK_FAILURE;
  if (uv_mutex_init(&g->worker.mutex) != 0) return -1;
  if (uv_mutex_init(&g->worker.running_mutex) != 0) { uv_mutex_destroy(&g->worker.mutex); return -1; }
  if (uv_cond_init(&g->worker.cond) != 0) {
    uv_mutex_destroy(&g->worker.running_mutex);
    uv_mutex_destroy(&g->worker.mutex);
    return -1;
  }

  hook_set_logger_proc(logger_proc);
  hook_set_dispatch_proc(worker_dispatch_proc);
  g_active_worker_gen = g;

  uv_mutex_lock(&g->worker.mutex);
  if (uv_thread_create(&g->worker.thread, hook_thread_proc, g) != 0) {
    uv_mutex_unlock(&g->worker.mutex);
    g_active_worker_gen = NULL;
    uv_cond_destroy(&g->worker.cond);
    uv_mutex_destroy(&g->worker.running_mutex);
    uv_mutex_destroy(&g->worker.mutex);
    return -1;
  }
  uv_cond_wait(&g->worker.cond, &g->worker.mutex);
  /* running_mutex 可 trylock => 钩子未处于运行态（启动失败） */
  if (uv_mutex_trylock(&g->worker.running_mutex) == 0) {
    uv_thread_join(&g->worker.thread);
    status = g->worker.thread_status;
    uv_mutex_unlock(&g->worker.running_mutex);
    uv_mutex_unlock(&g->worker.mutex);
    g_active_worker_gen = NULL;
    uv_cond_destroy(&g->worker.cond);
    uv_mutex_destroy(&g->worker.running_mutex);
    uv_mutex_destroy(&g->worker.mutex);
    return status == UIOHOOK_SUCCESS ? 0 : -1;
  }
  /* running_mutex 已被钩子线程持有 => 钩子已成功运行 */
  uv_mutex_unlock(&g->worker.mutex);
  return 0;
}

int iso_worker_stop(iso_gen* g) {
  int status;
  if (!g) return -1;
  status = hook_stop();
  if (status == UIOHOOK_SUCCESS) {
    uv_thread_join(&g->worker.thread);
  }
  g_active_worker_gen = NULL;
  uv_cond_destroy(&g->worker.cond);
  uv_mutex_destroy(&g->worker.running_mutex);
  uv_mutex_destroy(&g->worker.mutex);
  return status == UIOHOOK_SUCCESS ? 0 : -1;
}

void iso_worker_push(iso_gen* g, LONG64 n) {
  (void)g; (void)n; /* 生产变体不提供合成事件入口 */
}
