/* ============================================================
 * WWAxis uiohook-isolated 共享核心（生产与隔离测试变体共用）
 * 原生周期（gen）身份 + 入口关闭屏障 + 逐票终态结算 + 每代独立资源。
 * ============================================================ */
#ifndef WWAXIS_ISOLATED_CORE_H
#define WWAXIS_ISOLATED_CORE_H

#include <node_api.h>
#include <uv.h>
#include <windows.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <stdio.h>
#include <uiohook.h>

#define ISO_MAX_TICKETS 65536
#define ISO_RING_MAX 128

#define ISO_D_REASON_CLOSED_GEN 1
#define ISO_D_REASON_HANDOFF 2
#define ISO_D_REASON_JS_REJECTED 3
#define ISO_D_REASON_ENV_NULL 4
#define ISO_D_REASON_OTHER 5

typedef struct iso_gen iso_gen;

/* 每代工作线程状态（真实钩子线程 / 合成线程共用布局） */
typedef struct iso_worker_state {
  uv_thread_t thread;
  uv_mutex_t mutex;
  uv_mutex_t running_mutex;
  uv_cond_t cond;
  int thread_status;
  int running;
  int stop_requested;
  int dispatch_delay_ms;
  volatile LONG64 pending_push;
} iso_worker_state_t;

struct iso_gen {
  uint64_t gen;
  volatile LONG64 E, R, H, D;
  volatile LONG64 R_after_close, R_tsfn_closing, R_tsfn_error, R_overflow;
  volatile LONG64 D_closed_gen, D_handoff, D_js_rejected, D_env_null, D_other;
  volatile LONG64 queueDepth, inFlight, duplicates, jsErrors, staleCrossGen;
  volatile LONG64 nextTicket, handoffFence;
  volatile LONG entryClosed, workerExited, tsfnFinalized, workerRunning;
  volatile LONG64 finalMissing;
  volatile LONG64 finalH, finalD;
  volatile LONG* tickets;
  napi_threadsafe_function tsfn;
  napi_env env;
  iso_worker_state_t worker;
  int workerStarted;
  int registered;
  struct iso_gen* next;
};

/* 工作线程实现（生产：真实 libuiohook；测试变体：合成线程） */
int iso_worker_start(iso_gen* g);
int iso_worker_stop(iso_gen* g);
void iso_worker_push(iso_gen* g, LONG64 n); /* 仅合成变体使用 */

/* 核心生命周期（JS 线程调用） */
iso_gen* iso_create_and_start(napi_env env, napi_value js_cb, const char** err_msg);
int iso_stop(iso_gen* g, const char** reason);
double iso_handoff(iso_gen* g);
void iso_cleanup_all(void);

/* 工作线程调用：事件入口（含入口关闭屏障与原子票号分配） */
void iso_dispatch_event(iso_gen* g, uiohook_event* ev);

/* 观测与查找（仅测试变体与内部使用） */
iso_gen* iso_find(double gen_id);
iso_gen* iso_current(void);
int iso_ticket_state(iso_gen* g, uint64_t ticket);
int iso_retained_count(void);
void iso_set_next_start_failure(int flag);

/* 快照（JS 线程） */
napi_value iso_make_snapshot(napi_env env, iso_gen* g);
napi_value iso_make_tickets(napi_env env, iso_gen* g);
napi_value iso_make_all_snapshots(napi_env env);

#endif /* WWAXIS_ISOLATED_CORE_H */
