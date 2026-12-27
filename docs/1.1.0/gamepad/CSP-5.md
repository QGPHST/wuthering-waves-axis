# 1.1.0 手柄输入跟随 · 主 Agent 接入记录

设置 → 播放与跟随 → 手柄。旧设置默认 keyboard，图例可独立指定。Windows x64 开发环境从 build/gamepad 加载校验过的 SDL3.dll，正式包配置使用 resources/gamepad，Koffi 3.5.1 的 .node 解包。未构建或测试安装包。

## 验收记录

| 测试 | 本机结果 |
| --- | --- |
| 键帽单测 / 独立窗口 | 66 / 40 全过 |
| 手柄服务单测 / 独立 SDL 虚拟设备 | 202 / 63 全过 |
| 设置单测 / 独立窗口 | 122 / 87 全过 |
| 新增运行时单测 / 主窗口 IPC 集成 | 36 / 27 全过 |
| 主窗口 / 托盘回归 | 193 / 18 全过 |
| 契约 / 结构 / 依赖图 | 19 / 7 / 4 全过 |

lint 和覆盖率通过。26 项接入用例连续三轮通过，随后补 RT 进度检查，27 项通过一次。完整 verify、性能预算、真实游戏、有线蓝牙及 Steam Input 留在 CSP-8/9。集成测试使用临时用户目录、真实 Electron 与 SDL 适配器替身，另检查 Windows x64 实际 DLL 加载。截图中的 Fixture 为测试设备。

[正式设置页](CSP-5/settings.png) · [PS 图例与扳机测试](CSP-5/panel.png)

## 接口与注意事项

- 主窗口通过 wwDesktop.gamepad 调用受主框架校验的 IPC。只有用户打开测试或绑定捕获时才推送按压与扳机数据。退出测试关句柄停轮询，保留当前设备目录供选择。离开设置页释放非手选会话，手选编号不落盘。重新插拔后如原编号失效，请重新检测并选择。
- 自动模式在起播时确定输入源。混合模式按动作和 90 ms 时间窗去重。手柄专用模式缺设备时暂停。倒计时与播放由主进程控制，重击沿用全局或步骤阈值。暂停、断线和切换清空延时与按压。组合优先，歧义单键可等待 chordMs 或提前松开。正式游戏键位仍需人工核对。
- D 使用 desktop/display-axis.js 提供的双段步骤 pad 和 AxisRuntime 当前步骤快照。动作变化时按 family、binding、hold 刷新缓存。公共脚本和样式已装配，按 CSP-6-D.md 适配三布局。现有悬浮窗还未切换到手柄键帽。
- E 使用 desktop/gamepad/actions.js 的 createActions(profile, emit) 测试动作流。按 pressId 关联 down/up/cancel，切人带 slot，重击同键时由录制器用时间差判定。请勿启动第二个 SDL 服务。录制阶段由主 Agent 在 E 交付后把现有单例接入录制消费者。编辑器由 E 按 CSP-7-E.md 接入。
- 已接入 tests/run-all.mjs。可单跑 npm.cmd run test:unit:gamepad-runtime 和 npm.cmd run test:e2e:gamepad-runtime。独立 npm.cmd run test:gamepad:virtual 依赖 tests/csp1/prepare.ps1 准备的隔离目录。Electron 测试串行。
