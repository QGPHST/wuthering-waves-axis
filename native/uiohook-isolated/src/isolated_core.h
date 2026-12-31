/* ============================================================
 * WWAxis uiohook-isolated 共享核心（W2B.1）
 *  - 单调累计票号（identity）与有界在途槽位池分离：票号永不复用，槽位结算后安全复用；
 *  - 入口关闭屏障与提交在同一 gate 临界区内原子判定（关闭后不可能再接受入队）；
 *  - 逐票唯一终态结算（槽位 ticket 身份核对 + CAS）；
 *  - 停止失败/join 失败不伪装成功、不提前释放仍被使用的资源、阻止不安全新代启动；
 *  - 生产与隔离测试变体共用本核心。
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

#define ISO_SLOT_COUNT 65536
#define ISO_RING_MAX 128
#define ISO_WORKER_WAIT_MS 3000

#define ISO_D_REASON_CLOSED_GEN 1
#define ISO_D_REASON_HANDOFF 2
#define ISO_D_REASON_JS_REJECTED 3
#define ISO_D_REASON_ENV_NULL 4
#define ISO_D_REASON_OTHER 5

typedef struct iso_gen iso_gen;

/* 每代工作线程状态（真实 libuiohook 控制流 / 合成线程共用布局） */
typedef struct iso_worker_state {
  uv_thread_t thread;
  uv_mutex_t mutex;
  uv_cond_t cond;
  int enabled;        /* 收到 EVENT_HOOK_ENABLED */
  int disabled;       /* 收到 EVENT_HOOK_DISABLED */
  int thread_done;    /* hook_run 已返回 */
  int thread_status;  /* hook_run 返回值 */
  int stop_status;    /* 最近一次 hook_stop 返回值 */
  int join_status;    /* 最近一次 uv_thread_join 返回值 */
  int running;        /* 线程已创建且尚未确认 join */
  int stop_requested; /* 合成线程停止请求 */
  int dispatch_delay_ms;
  volatile LONG64 pending_push;
} iso_worker_state_t;

typedef struct iso_slot {
  volatile LONG64 ticket;
  volatile LONG state;   /* 0=free, 1=pending（结算后回 free，可安全复用） */
  volatile LONG used;    /* 是否曾被使用（用于统计槽位复用次数） */
} iso_slot_t;

struct iso_gen {
  uint64_t gen;
  /* 结算与拒收计数（真实可审计） */
  volatile LONG64 E, R, H, D;
  volatile LONG64 R_after_close, R_tsfn_closing, R_tsfn_error, R_alloc_failed, R_capacity;
  volatile LONG64 D_closed_gen, D_handoff, D_js_rejected, D_env_null, D_other;
  volatile LONG64 queueDepth, inFlight, duplicates, jsErrors, staleCrossGen;
  volatile LONG64 nextTicket;       /* 单调累计票号（永不复用） */
  volatile LONG64 handoffFence;
  volatile LONG64 pendingSlots, highWaterSlots, slotReuses, capacityRejects;
  volatile LONG64 enqueueAfterClose; /* 关闭屏障生效后仍被提交入队的真实计数（应恒为 0） */
  volatile LONG entryClosed, workerExited, tsfnFinalized, workerRunning, stopFailed, startUnconfirmed;
  volatile LONG64 finalMissing;
  volatile LONG64 finalH, finalD;
  iso_slot_t* slots;
  SRWLOCK gate;                      /* 序列化 dispatch{检查屏障+分配槽位+提交} 与 stop 置屏障 */
  int slotCursor;
  napi_threadsafe_function tsfn;
  napi_env env;
  iso_worker_state_t worker;
  int workerStarted;
  int registered;
  struct iso_gen* next;
#ifdef ISO_TEST_VARIANT
  /* 仅隔离测试变体的故障注入（生产构建不存在） */
  volatile LONG test_barrier_disabled;
  volatile LONG test_handoff_disabled;
  volatile LONG test_force_submit_status; /* 0 none, 1 closing, 2 error */
  volatile LONG test_fail_next_alloc_active;
#endif
};

/* 工作线程实现（生产：真实 libuiohook 控制流；测试变体：合成线程或 hook 替代实现） */
int iso_worker_start(iso_gen* g);
int iso_worker_stop(iso_gen* g); /* 0=ok(线程已确认退出) 1=stop_failed(hook_stop 失败) 2=join_failed(超时/join 错误) */
void iso_worker_push(iso_gen* g, LONG64 n);

/* 核心生命周期（JS 线程调用） */
iso_gen* iso_create_and_start(napi_env env, napi_value js_cb, const char** err_msg);
int iso_stop(iso_gen* g, const char** reason);
double iso_handoff(iso_gen* g);
double iso_pending_unconfirmed(void);
void iso_cleanup_all(void);

/* 工作线程调用：事件入口（gate 内原子完成屏障判定 + 票号/槽位分配 + TSFN 提交） */
void iso_dispatch_event(iso_gen* g, uiohook_event* ev);

/* 观测与查找 */
iso_gen* iso_find(double gen_id);
iso_gen* iso_current(void);
int iso_retained_count(void);
void iso_set_next_start_failure(int flag);

/* 快照（JS 线程） */
napi_value iso_make_snapshot(napi_env env, iso_gen* g);
napi_value iso_make_slots(napi_env env, iso_gen* g);
napi_value iso_make_all_snapshots(napi_env env);

#ifdef ISO_TEST_VARIANT
/* 仅隔离测试变体：负向对照注入（生产构建不存在） */
int iso_test_force_settle(iso_gen* g, int slot, uint64_t ticket, int outcome, int reason);
napi_value iso_make_slots_used(napi_env env, iso_gen* g);
#endif

#endif /* WWAXIS_ISOLATED_CORE_H */
