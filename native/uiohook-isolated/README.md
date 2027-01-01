# uiohook-isolated（生产原生输入依赖，`uiohook-napi@1.5.5-wwaxis.4`）

本目录是 WWAxis 1.1.0 生产使用的只读键鼠监听原生依赖：以 `uiohook-napi@1.5.5`
的投递架构（`reference-addon.c` / `reference-worker.c` / `reference-binding.gyp` /
`reference-index.js` 为原始参考副本）为基线，加入**原生周期（gen）隔离、入口关闭屏障、
逐票终态结算与消费者交接栅栏**。通过本地 tarball `vendor/uiohook-napi-1.5.5-wwaxis.4.tgz`
安装为 `node_modules/uiohook-napi`，替代原官方预编译包。

## 来源与许可

- `uiohook-napi@1.5.5`（MIT，Copyright (c) 2020 Alexander Drozdov）— `LICENSE`，投递架构基线；
- `libuiohook`（LGPL-3.0-or-later，Copyright (C) 2006-2023 Alexander Barker）— `libuiohook/`
  为 uiohook-napi 包内附带的原始源码副本，未做修改；许可与源码可得性声明见 `LICENSE-libuiohook.txt`；
- 新增的隔离核心与门面（`src/isolated_core.c`、`src/addon.c`、`lib/facade.js` 等）沿用 MIT。

## 与官方 uiohook-napi@1.5.5 的差异

| 维度 | 官方 1.5.5 | 本包 1.5.5-wwaxis.4 |
| --- | --- | --- |
| 运行标志/TSFN/线程状态 | 全局静态变量（`threadsafe_fn`、`is_worker_running`） | 每代 `iso_gen` 独立持有 TSFN、工作线程状态、逐票表与计数 |
| 事件身份 | 无 | 每票 `ticket`（单调、入队前分配）+ 代 `gen`（52 位随机） |
| 关闭语义 | `hook_stop` + join 后 release TSFN，不等待队列排空；`is_worker_running=false` 时静默丢弃 | `stop(gen)` 先原子置 `entryClosed`（屏障后 dispatch 一律拒绝并计 `R_after_close`）→ join 工作线程（`workerExited`）→ release TSFN；关闭后队列中旧票在原生结算 `D(closed_gen)`，**绝不调用 JS** |
| 逐票结算 | 无 | CAS 0→H/D 恰好一次；`duplicates`/`missing` 可观测（测试变体）；finalize 时核对并释放逐票表 |
| 消费者交接 | 无（JS 侧直接换 `consume`） | `handoff(gen)` 记录已分配票号栅栏；旧票结算 `D(handoff)`，新消费者只收栅栏后新票 |
| JS 回调异常 | `napi_fatal_error` 中止进程 | 捕获并清除异常，计 `jsErrors` 并结算 `D(js_rejected)` |
| 合成/注入接口 | 导出 `keyTap` | **不导出** `keyTap` 等任何注入接口；生产原生导出为 `start/stop/handoff/pendingUnconfirmed/buildInfo` |
| 预编译 | `prebuilds/win32-x64` | **不含 prebuilds**；安装期由 `install-native.cjs` 调用 `node-gyp rebuild` 从源码构建 `build/Release/uiohook_isolated.node` |
| JS 入口 | `dist/index.js` | `index.js` + `lib/facade.js`（保留 `uIOhook` EventEmitter 兼容接口、`EventType`、`UiohookKey`），附加 `__wwaxisIsolated: true` 标记与 `buildInfo()` |

## 构建与接入

- 安装：`package.json` 的 `optionalDependencies` 指向 `file:vendor/uiohook-napi-1.5.5-wwaxis.4.tgz`；
  `npm ci` 解包后执行 `install-native.cjs`（仅 win32 调用 `node-gyp rebuild --release`；优先使用
  项目锁定的 node-gyp 12.4.0；只有项目入口不可用才考虑版本 ≥12 的 `npm_config_node_gyp`，不依赖全局工具）。打包由
  electron-builder 的原生依赖流程处理；最终以同一提交的 Windows 验证构建检查实际打包模块身份。
- 打包：`package.json build.asarUnpack` 保持 `**/node_modules/uiohook-napi/**`，且 `files` 不再排除
  `node_modules/uiohook-napi/build/**`，使 `build/Release/uiohook_isolated.node` 进入 `app.asar.unpacked`。
- 门禁：`node tools/verify-native-input.cjs --root . [--unpacked dist/win-unpacked]` 校验依赖指向、
  tarball 完整性/无预编译、实际加载路径与构建身份（`sourceHash`/PE x64/内嵌哈希）、`input-monitor` 守卫与
  加载、`asarUnpack`/`files` 规则，以及解包区二进制与旧文件缺失；`release.yml` 的 test 与 build 作业均调用。
- 构建身份：`tools/update-native-build-id.cjs` 由生产源文件生成 `src/build_id.h` 与
  `expected-build.json`（`sourceHash` 编译进二进制并由 `buildInfo()` 报告）。修改生产源文件后必须重新生成并重建。

## 隔离测试变体（不进生产包）

`test-variant/` 与生产共用 `src/isolated_core.c` 与 `lib/facade.js`，仅把事件源替换为合成工作线程并暴露
匿名观测（`push/snapshot/all/tickets/setNextStartFailure/setDispatchDelay`）。不在 `package.json files` 白名单，
不进入 tarball 与正式包。构建：`node node_modules/node-gyp/bin/node-gyp.js rebuild`（在 `test-variant/` 下）；
测试：`node tests/diag/w2b/run-tests.cjs`（仅合成事件，不安装真实钩子）。

## 不得事项

- 不得在测试之外调用真实钩子（真实输入验证仅在授权的隔离 Win11 现场阶段进行）；
- 不得把 `test-variant/`、观测接口、合成事件入口或逐票明细加入生产构建/发行包；
- 不得依赖手动修改 `node_modules` 或覆盖预编译二进制；必须经 tarball + 安装脚本从源码重建。

## 相对 1.5.5-wwaxis.1 的生命周期加固

- **累计票号与在途槽位分离**：`nextTicket` 单调累计永不复用（身份）；在途槽位池固定 `ISO_SLOT_COUNT=65536`，结算即释放并可安全复用（`slotReuses`/`highWaterSlots`/`pendingSlots` 可观测）；单代可累计处理百万级事件，仅真实槽位耗尽时拒收 `R_capacity` 并在释放后恢复。
- **关闭屏障与提交原子化**：`iso_dispatch_event` 在每代 `gate` 排他区内完成「入口关闭判定 + 票号/槽位分配 + TSFN 提交」，`stop` 在同一 gate 内置位 `entryClosed`；`enqueueAfterClose` 为真实计数（正常恒 0，负向对照可触发）。
- **结算一致性**：`E=H+D`，拒绝独立计 `R = R_after_close + R_tsfn_closing + R_tsfn_error + R_alloc_failed + R_capacity`；提交/分配失败回滚票号与槽位；逐票以槽位 ticket 身份核对 + CAS 结算，重复/错位只计 `duplicates`；`missing` 在 finalize 时按仍占用槽位计算。
- **worker 控制流安全**：`uiohook_worker_real.c` 检查 `hook_stop` 与 `uv_thread_join` 结果与超时；停止失败/join 未确认时不置 `workerExited`、不释放 TSFN/不销毁仍被线程使用的同步原语、保留 current 阻止新代启动；`stop` 可重试并在确认退出后完成恢复。`test-variant/substitute_hook.c` 以 libuiohook 符号替代方式验证同一份生产 worker 源码（不安装真实钩子）。
- **消费者交接**：`handoff` 返回 -1（无活动代/已关闭/停止失败）、函数缺失、抛错均视为失败；`desktop/input-monitor.js` 交接失败时保留原消费者并报告 `handoff-failed`；`stop()` 无现役会话时也会调用后端幂等 stop 以支持停止失败后的重试恢复。
- 生产导出与隔离要求不变：仅 `start/stop/handoff/pendingUnconfirmed/buildInfo`；测试变体（`test-variant/` 合成线程 + `workerctrl-index.js` 替代 hook）不进入 tarball/正式包。

## 启动未确认时的恢复

- `worker_start_unconfirmed`：启动失败且线程退出未确认时保留 current 并标记 `startUnconfirmed`，新增原生导出 `pendingUnconfirmed()` 返回待清理代际号；JS 门面据此设置 `pendingStopGen`，`stop()` 以代际号重试清理，未确认期间阻止新启动；旧代清理请求（`stop(oldGen)`）不影响新代。
- `iso_cleanup_all` 不再依赖 `workerStarted`，对未完成启动但仍可能存活的线程尝试 `hook_stop`/等待/join 清理；失败时保留资源不伪造 `workerExited`。

## 与应用权限、现场观测的关系

这是随依赖安装的只读键鼠模块，不是[独立录制 helper](../recording-helper/README.md)，也不会单独申请 UAC。Windows 启动授权属于整个编辑器；监听仍受录制或按键跟练会话控制。原生绑定的清理查询 `pendingUnconfirmed` 供 JS 门面在启动失败后保留待停代际，并非输入采集或注入 API。

同源观测变体可核对关闭入口、队列结算和跨代投递；生产 JS 入口不暴露逐票观测或故障注入，不能把变体的终态计数当作正式成品的实测结果。持续解绑故障下的物理回收、百轮稳定性和异常恢复仍不足以作普遍保证。
