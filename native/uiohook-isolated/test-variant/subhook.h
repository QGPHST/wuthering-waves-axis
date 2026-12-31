/* 隔离测试变体（worker-control）：libuiohook 符号替代与故障注入控制接口。
 * 仅测试构建链接；生产构建不包含本文件，也不安装真实系统钩子。 */
#ifndef WWAXIS_ISOLATED_SUBHOOK_H
#define WWAXIS_ISOLATED_SUBHOOK_H

#include <uiohook.h>

void subhook_set_next_run_status(int status);
void subhook_set_stop_status(int status);
void subhook_set_stop_hangs(int flag);
void subhook_unhang(void);
void subhook_set_emit_before_exit(int n);
void subhook_set_never_enabled(int flag);
void subhook_set_start_delay_ms(int ms);
int subhook_emit(int n);
void subhook_reset(void);
void subhook_set_fail_join(int flag);
int subhook_should_fail_join(void);

#endif
