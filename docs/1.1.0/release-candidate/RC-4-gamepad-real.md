# RC-4 · CSP-9 实体手柄与真实游戏前台验收

2026-12-28 · WWAxis 1.1.0 · Windows 11 x64 · Xbox Wireless Controller（蓝牙）。本轮使用临时 `userData`、临时后端数据目录和合成 24 步轴，未读取或修改真实用户存档、`examples/axes/`、游戏进程或 Steam Input 配置。

## 1. 结论

**部分完成。** 实体手柄已被 WWAxis/SDL3 识别，基础按键、方向键、肩键、扳机阈值、摇杆按下、长按与快速连按均有实机输入；应用内手柄测试面板用户确认“全部有反应”。顶栏新增输入设备快捷切换，解决“选项藏得太深”的反馈。

**未完成：** 悬浮窗三布局实机跟练、真实游戏前台跟练、View / Menu 与 LB+X 的原始码逐项确认、扳机全量程、热插拔/重连、20 轮启停、真实蓝牙断开后的资源释放。录制测试按用户要求跳过。性能与退出已完成 30 秒活跃/空闲采样、停止/销毁和残留进程检查，但端到端物理延迟与真实断连仍未测。因此本轮不勾选 CSP-9，也不宣称所有手柄场景通过。

## 2. 设备兼容矩阵

| 类别 | 项目 | 结果 |
| --- | --- | --- |
| 实体设备通过 | Xbox Wireless Controller（蓝牙，Windows 显示已连接） | SDL3 识别为 `Xbox 360 Controller` / `family: xbox`；应用显示“已连接：1 个手柄” |
| 实体设备通过 | A / B / X / Y、十字键四方向、LB / RB、LT / RT 阈值、LS / RS、长按 X、快速 A×5 | 原始边沿日志与应用测试面板均有响应 |
| 自动化模拟通过 | CSP-3 真实 SDL 虚拟设备 63/63；CSP-8 手柄单测 6 组 592 项、Electron 手柄 5 组 250 项 | 既有记录，不替代实体验收 |
| 部分支持 | View / Menu | 测试面板用户报告有反应；原始日志未出现 `back` / `start`，未逐键命名 |
| 部分支持 | LB + X 组合 | 测试面板有响应；原始日志未捕获 `lb`+`west` 组合，只出现 X + 十字键左 |
| 部分支持 | LT / RT 全量程 | 阈值触发正常；多数按下值 0.30–0.43，仅一次 LT 到 1.0，需确认按压/校准/轴范围 |
| 部分支持 | Y 伴随 RB | 118.9 秒处 Y 按下伴随约 32 ms 的 RB 边沿，需复测是否误触 |
| 实体设备未获得 | PlayStation 手柄 | 本机没有 PS 实体设备，未验证 △○×□ / L1 / R1 / L2 / R2 |
| 已知问题 | 顶栏缺少输入设备快捷切换 | 本轮已修复，见第 5 节 |
| 已知问题 | 开发环境 SDL 资源路径 | 以脚本方式启动 Electron 时 `app.isPackaged` 为 true，应用去 Electron resources 找 SDL；本轮把 SDL3.dll 临时复制到 `node_modules/electron/dist/resources/gamepad` 才完成实机测试。正式安装包由 `extraResources` 提供，不受影响；开发启动方式需后续统一 |

## 3. 实体输入记录

来源：`physical-input-first-round.log`（仅本地留存）、[input-summary.md](RC-4-evidence/input-summary.md)。

- 已捕获位置码：`south` / `east` / `west` / `north`、`up` / `right` / `down` / `left`、`lb` / `rb`、`lt` / `rt`（带 0–1 值）、`ls` / `rs`、`guide`。
- 长按 X：`west` 按住 1521 ms，按下/释放边沿完整。
- 快速 A×5：约 90–140 ms 间隔的 5 组 `south`。
- 扳机：按下阈值 0.30、释放阈值 0.15 生效；多数按下值未到 1.0，需复测。
- 未捕获 `back` / `start` 与 `lb`+`west`；应用测试面板中用户确认所有按键有反应，但未逐项记录原始码。

## 4. 应用内测试面板

- 设置页显示“已连接 / 已连接：1 个手柄”，输入设备、图例、设备下拉、动作绑定与“打开测试”均可用。
- 用户打开“手柄测试”并逐个按键，确认“全部有反应”。
- 测试面板在窗口失焦或切页后显示“窗口失焦或切页，已暂停手柄测试”，符合只读测试的安全预期。
- 未取得逐键高亮截图；用户口头确认与设置页状态作为本轮证据，原始边沿日志作为补充。

## 5. 性能与退出采样

2026-12-28，实体手柄 30 秒活跃 / 30 秒空闲，未强制 GC、未裁剪工作集。详见 [performance.md](RC-4-evidence/performance.md)。

| 指标 | 活跃 8 ms 轮询 | 空闲 250 ms 轮询 |
| --- | --- | --- |
| 采样调度 | 3,539 次，约 118 Hz | — |
| 调度抖动均值 / P95 / 最大 | 0.378 / 1.060 / 2.035 ms | 0.459 / 1.352 / 2.876 ms |
| 主进程 CPU | 约 0.05–0.08% | 约 0.004%（首秒初始化 0.81%） |
| 主进程私有内存 | 37.1–39.3 MB，后段 37.1 MB | 约 36.7 MB |
| 主进程工作集 | 81.8–83.8 MB | 79.4–79.8 MB |
| 输入边沿 | 119 down / 117 up，2 个 up 未配对 | 无设备 |

- `service.stop()` 后 `pollMode: stopped`、设备数 0、选中设备清空，停止后不再采样。
- `service.dispose()` 后 `state: disposed`、`available: false`。
- 探针退出后 `electron` / `WWAxis` 残留进程均为 0。
- 端到端物理延迟没有硬件时间戳，只记录轮询调度抖动；真实蓝牙断开/重连与应用级停止跟练后的采样仍未测。
- 119/117 的 2 个未配对 up 不能证明零丢失，需受控连按复测；第一轮 A×5 为完整 5 对。

## 6. 本轮修复：顶栏输入设备快捷切换

用户反馈输入设备选项藏在设置里，顶栏应可直接切换。

- 顶栏“识别手柄 / 安全计时”左侧新增紧凑下拉：**键鼠 / 手柄 / 自动 / 混合**。
- 切换输入来源时保留原来的输入跟随开关。
- 仅在桌面端且手柄服务可用时显示；浏览器版隐藏。
- 改动文件：`index.html`、`css/style.css`、`js/app-overlay-bridge.js`、`desktop/gamepad/controller.js`、`data/i18n-en-base.js`。
- **卡顿修复**：空闲切换不再触发 `pad.sync(false)` 停止 SDL，只保存设置并刷新显示；顶栏切换不再额外调用 `setInputFollow(true)`。
- 验证：`lint` 通过、模块契约 19/19、i18n 49/49 与 48/48、结构预算 7/7、手柄运行时 61/61、手柄设置 Electron 87/87；实机顶栏显示“手柄 ▾ / 识别手柄 / 安全计时”，当前值“手柄”。
- 细节与证据：[topbar-switch.md](RC-4-evidence/topbar-switch.md)。

## 7. 未完成项

1. **悬浮窗三布局**：完整滑轨、聚焦、极简的当前步高亮、组合键宽度、长按徽标、切人、快速连续输入、透明与锁定、动画速度匹配。
2. **真实游戏前台**：窗口化 / 无边框、游戏前台且 WWAxis 失焦、锁定与鼠标穿透、手柄控制游戏、WWAxis 跟随、不一次推进两步、不抢焦点、游戏退出后应用可用。
3. **设备生命周期**：播放中拔线 / 蓝牙断开与重连、设置页测试中断开、录制中断开、设备切换、按住状态重启、重复启停 20 轮。`stop()`/`dispose()` 的服务级释放已完成，真实蓝牙断开仍未测。
4. **录制**：按用户要求跳过，未验证单键/组合键/长按/时间戳/断连后结果/转轴文件兼容。
5. **性能剩余**：端到端物理输入延迟、受控连按的漏判/重复统计、应用级停止跟练后的采样、真实游戏前台长时间负载。30 秒活跃/空闲 CPU、内存、调度抖动、停止/销毁和残留进程已完成。
6. **View / Menu、LB+X、扳机全量程、Y 伴随 RB**：需要用户按已知键位复测，或在应用测试面板逐项记录。

## 8. 证据与复现

- [environment.md](RC-4-evidence/environment.md)：系统、设备类别、SDL 名称、连接方式（无序列号）。
- [input-summary.md](RC-4-evidence/input-summary.md)：实体输入逐项结果。
- `physical-input-first-round.log`（仅本地留存）：180 秒只读边沿日志。
- [topbar-switch.md](RC-4-evidence/topbar-switch.md)：顶栏切换改动与测试。
- [performance.md](RC-4-evidence/performance.md)：30 秒活跃/空闲 CPU、内存、调度抖动、停止/销毁与残留进程。

复现命令（仅测试，不进入产品）：

```powershell
node tests\unit\gamepad-service.test.js
npm.cmd run test:gamepad:virtual
npm.cmd run test:e2e:gamepad-overlay
npm.cmd run test:e2e:gamepad-glyphs
```

实机复现使用临时 `userData` 与临时 `WW_AXIS_DATA_DIR`；开发启动时需确保 `resources/gamepad/SDL3.dll` 可被找到，正式安装包由 `extraResources` 提供。

## 9. 风险与声明

- 不把 CSP-3/CSP-8 的虚拟设备结果当作实体设备通过；本机 PlayStation 实体未获得。
- 不宣称“全部按键、全部游戏、全部手柄型号”通过；View / Menu、LB+X、扳机全量程、Y 伴随 RB 仍是部分支持。
- 未操作游戏、未修改游戏文件、未修改 Steam Input 全局配置、未注入或模拟输入；所有游戏内操作由用户本人完成。
- 本轮未提交、未打包、未发布；顶栏切换是本地工作区改动，需随 RC 合并与全量回归。
