# CSP-8 · Windows x64 手柄集成验收

2026-12-27，WWAxis 1.1.0 本地候选，Electron 45.7.0。测试使用临时存档、模拟输入和进程内 SDL 虚拟设备。未接入实体设备，未运行游戏，未安装或覆盖已有程序。候选保存在 `dist/csp8/packages/`，旧 H2 目录未覆盖。

## 回归和单窗口预算

中断前的 verify 日志停在 G1。重新执行 `npm.cmd run verify` 退出码 0。19 组 Electron 集成共 1,297 项通过，其中手柄 5 组 250 项。手柄单测 6 组共 592 项。覆盖率为语句和行 88.19%、分支 77.37%、函数 85.95%。安装器专项 81/81，中英文预览带 StdUtils、警告视为错误编译通过。

| 本地预算 | 实测 |
| --- | ---: |
| 热首屏 <700 ms | 152 ms |
| 200 步分轨 ≥55 fps | 240.1 fps |
| 200 步按键谱 ≥55 fps | 235.6 fps |
| 反复切换后 Browser + Tab 工作集 <250 MB | 242.1 MB |

按键谱实际遍历 200/200，未出现重复或空白，4 轮切换前后 DOM 2298、时间轴节点 223。热首屏后 222.4 MB，分轨后 232.8 MB，按键谱后 **252.4 MB**。预算采样时全部进程为 431.5 MB。250 MB 门槛只适用于既定采样点，无法保证全程或双窗低于该值。

## 原生设备服务

`npm.cmd run test:gamepad:virtual` 直接使用项目的 SDL3 3.4.22 与 Koffi 3.5.1，取消了对旧实验目录的依赖。63/63 通过。实测 30 轮启停均有按下及松开，轮次间主进程私有增量 +0.50 MB。35 次打开和关闭匹配，460 次枚举与释放匹配，结束后无待执行计时器、虚拟控制句柄及未释放的枚举。活跃轮询间隔平均 8.51 ms、P95 为 9.3 ms。等待设备使用 250 ms 间隔，空闲停止后无轮询。已验证重复启动、隐藏和失焦输入、断连基线、多设备歧义与扳机限频。录制仅保存逻辑动作，检查合成设置未持久化原始事件、按压编号或设备会话标识。

## 包内验证

本地使用现有 Electron 分发目录与已安装依赖，跳过原生模块重建，禁用发布，同时生成 NSIS、portable、blockmap 和 latest.yml。首轮 NSIS 编译发现 electron-builder 的插件目录可能晚于自定义 include 注册。将依赖 UAC 和 StdUtils 的函数推迟至 customHeader 展开，保留预览入口及原有提权流程。修复后在相同顺序下编译成功。未验证全新 CI 下载、实际安装、卸载和覆盖升级。

从两份 EXE 分别提取 resources。7-Zip 提示内嵌归档尾部还有数据，两次解压完整。校验两份 app.asar 相同、项目脚本和资源一致、koffi.node 已解包、SDL3.dll 和两份依赖许可与源文件逐字节相同。安装器 SHA-512 和字节数与 latest.yml 匹配。两份资源均在 Electron 网络离线模拟下加载包内页面、渲染键帽、调用原生库并枚举设备。合成 schema 3 设置迁移到 4 时保留自定义按键、语言和关闭输入跟随的偏好，缺 SDL 时自动模式回退键鼠且停止轮询。测试退出时两份日志各出现 Chromium GPU 命令缓冲区释放告警，功能断言完成，退出码均为 0。此处未执行外层安装程序或便携启动器。

## 双窗对照

同机 240 Hz、125% 缩放，200 步循环轴，每 900 ms 发一次输入。两组分别连续显示主窗口与悬浮窗 5 分钟，设备边界使用进程内替身，复用正式输入控制器、播放状态机和渲染。真实 SDL 原生调用开销由上面的虚拟设备专项单独观察。CPU 是 Electron 实例全部进程的占用之和。剔除第 0 秒边界，之后约每 10 秒采样，以下取 30 个采样点的中位数。每组只测一轮，数值差异无法单独证明因果关系。

| 双窗指标 | 键鼠 | 手柄 |
| --- | ---: | ---: |
| 有效时长 | 300.012 s | 300.016 s |
| CPU 中位数 | 0.9% | 1.2% |
| Browser + 两个 Tab 工作集 MB | 402.1（384.3–472.2） | 453.15（444.0–476.7） |
| 同范围私有内存 MB | 282.1（280.0–294.8） | 276.5（272.3–301.9） |
| 全部进程工作集 MB | 625.85 | 673.45 |
| 双窗可见时悬浮窗 rAF | 239.3 fps | 237.6 fps |
| 主窗最小化时悬浮窗 rAF | 239.2 fps | 232.0 fps |
| 恢复主窗首帧 | 5.7 ms | 6.0 ms |
| 悬浮窗回收用时 | 30.021 s | 30.065 s |

两组各推进 332 步，结束时从预热开始累计输入和推进均为 333。手柄组第 0 秒已发 2 次输入，处理了 1 次，窗口内新增 331 次输入。所有采样点待处理输入为 0 或 1，末次为 0。键鼠组手柄轮询为零。两组的主窗口、双窗、最小化、恢复、回收、重开、输入验证与停止共八项检查均通过。rAF 为分场景短时采样。

手柄组 CPU 中位数高 0.3 个百分点。键鼠组第 130 到 140 秒工作集从 454.2 降至 384.3 MB，同期私有内存从 280.4 变为 281.9 MB。这次跳变影响中位数，不能把约 51 MB 的工作集差值直接归因于手柄。两组私有内存末次均低于第一个非零时刻采样点。更长时间、实体设备和实际游戏负载下的表现仍待复核。

首次双窗探针在写入首条样本前读取空数组，已改为先记录再校验。另一次手柄测量中测试主窗提前最小化，数据作废。正式重测仅在双窗可见阶段临时禁用测试主窗的最小化按钮，仍逐点检查可见性，结束后恢复按钮并真实执行最小化。未强制 GC、裁剪工作集或放宽门槛。

## 复测

在项目根目录运行以下命令，保持两个测试窗口可见。包内检查使用本次 EXE 内提取的 resources 目录。每份 EXE 的 7z 内嵌归档只提取 resources，分别置于 dist/csp8/setup 和 dist/csp8/portable 下。

```powershell
$env:CI = $null
$env:ELECTRON_RUN_AS_NODE = $null
$env:WW_UNIT_ONLY = $null
npm.cmd run verify
npm.cmd run test:installer
npm.cmd run test:gamepad:virtual
$electron = '.\node_modules\.bin\electron.cmd'
& $electron tests/perf/gamepad-package.js dist/csp8/setup/resources
& $electron tests/perf/gamepad-package.js dist/csp8/portable/resources
& $electron tests/perf/memory-dual-window.js --fixture=gamepad --minutes=5 --out=dist/csp8/gamepad.json
& $electron tests/perf/memory-dual-window.js --fixture=keyboard --minutes=5 --out=dist/csp8/keyboard.json
node tests/perf/gamepad-compare.mjs
```

[双窗采样](CSP-8-comparison.json) · [虚拟设备与制品校验记录](CSP-8-checks.json)

CSP-9 需要实机记录 Xbox 和 PlayStation 型号、连接方式、Steam Input 状态、实际键位、游戏前台失焦跟练、切人、长按、组合键、扳机、热插拔与多设备。安装版从 1.0.3 覆盖升级仍属 H2 隔离验证。
