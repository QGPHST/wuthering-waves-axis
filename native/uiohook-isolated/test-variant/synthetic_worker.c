/* ============================================================
 * 隔离测试变体：合成工作线程（仅测试构建，不进生产包）。
 * 与生产实现共用 isolated_core.c 的生命周期、入口屏障、槽位池、逐票结算与 TSFN 分发；
 * 仅替换事件源（不安装任何真实系统钩子、不做输入模拟）。
 * ============================================================ */
#include "isolated_core.h"

static void synth_thread_proc(void* arg) {
  iso_gen* g = (iso_gen*)arg;
  for (;;) {
    int stop;
    uv_mutex_lock(&g->worker.mutex);
    while (g->worker.pending_push <= 0 && !g->worker.stop_requested) {
      uv_cond_wait(&g->worker.cond, &g->worker.mutex);
    }
    stop = g->worker.stop_requested;
    if (stop) {
      g->worker.thread_done = 1;
      g->worker.thread_status = 0;
      uv_cond_broadcast(&g->worker.cond);
      uv_mutex_unlock(&g->worker.mutex);
      break;
    }
    g->worker.pending_push--;
    uv_mutex_unlock(&g->worker.mutex);
    if (g->worker.dispatch_delay_ms > 0) uv_sleep((unsigned int)g->worker.dispatch_delay_ms);
    {
      uiohook_event ev;
      memset(&ev, 0, sizeof(ev));
      ev.type = EVENT_KEY_PRESSED;
      ev.time = (uint64_t)GetTickCount64();
      ev.data.keyboard.keycode = 0x12;
      ev.data.keyboard.rawcode = 0x12;
      iso_dispatch_event(g, &ev);
    }
  }
}

int iso_worker_start(iso_gen* g) {
  if (!g) return 1;
  memset(&g->worker, 0, sizeof(g->worker));
  g->worker.stop_status = -1;
  g->worker.join_status = -1;
  if (uv_mutex_init(&g->worker.mutex) != 0) return 1;
  if (uv_cond_init(&g->worker.cond) != 0) { uv_mutex_destroy(&g->worker.mutex); return 1; }
  if (uv_thread_create(&g->worker.thread, synth_thread_proc, g) != 0) {
    uv_cond_destroy(&g->worker.cond);
    uv_mutex_destroy(&g->worker.mutex);
    return 1;
  }
  g->worker.running = 1;
  g->worker.enabled = 1;
  return 0;
}

int iso_worker_stop(iso_gen* g) {
  int jr;
  if (!g) return 1;
  if (!g->worker.running) return 1;
  uv_mutex_lock(&g->worker.mutex);
  g->worker.stop_requested = 1;
  uv_cond_broadcast(&g->worker.cond);
  uv_mutex_unlock(&g->worker.mutex);
  jr = uv_thread_join(&g->worker.thread);
  g->worker.join_status = jr;
  if (jr != 0) return 2;
  g->worker.running = 0;
  uv_cond_destroy(&g->worker.cond);
  uv_mutex_destroy(&g->worker.mutex);
  return 0;
}

void iso_worker_push(iso_gen* g, LONG64 n) {
  if (!g) return;
  uv_mutex_lock(&g->worker.mutex);
  g->worker.pending_push += n;
  uv_cond_broadcast(&g->worker.cond);
  uv_mutex_unlock(&g->worker.mutex);
}
