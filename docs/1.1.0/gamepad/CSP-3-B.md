# CSP-3 · Agent B · Windows 手柄只读服务与热插拔

你负责 WWAxis 1.1.0 的Windows 手柄只读服务与热插拔。请直接在现有项目实现、测试并交接。先读 docs/1.1.0/gamepad/README.md 和同目录 CSP-1.md，以共享接口和动作表为准。先看负责文件的现有改动，保留其他人的工作。

## 实现

1. 阅读 tests/csp1/probe.js、stage.mjs、prepare.ps1、desktop/input-monitor.js、desktop/runtime-controller.js。仅新增 desktop/gamepad/ 下服务、原生装载与纯解析模块、tests/unit/gamepad-service.test.js 和 tests/csp3/ 下独立验证入口。使用 CSP-1 锁定的 SDL3 及 Koffi，开发测试可从隔离目录显式注入依赖。勿复制虚拟设备注入函数到产品，不改 CSP-1。
2. 交付 createGamepadService(deps)，实现共享文档的 list、start、stop、dispose。同步 list 返回设备数组，start 返回可用状态或可读失败原因。可替换 SDL 和时钟。仅由主进程调用，初始化前设置后台输入选项，仅启用游戏手柄子系统，主线程处理事件。处理空列表、热插拔、相同型号、Steam Input 同时出现实体和虚拟设备、指定设备失联。只消费选定设备，不能依赖名字猜测同一物理设备，也不能自动跳到另一台。
3. 首次连接、切设备、重连和恢复均先采样基线，已按住的键须松开后再按才触发。仅发边沿，LT/RT 使用 0.30/0.15 滞回。处理同轮多个按键、短按、guide 保留和拔线期间未松开的键。设备列表变更时刷新。活动采样目标 8ms，等待设备低频探测，停止后无轮询。只测试模式可限频发送扳机数值。不得在此层解析轴动作、判重击、写设置、驱动播放或多次加载原生库。
4. 正式加载限定可信绝对路径，打包后从 process.resourcesPath 的约定目录加载 DLL。缺库、架构或版本不符、无权限、初始化失败应可诊断、可降级。释放 SDL_GetGamepads 返回内存、设备句柄、计时器和监听，start/stop/dispose 幂等。不要泄露物理路径、序列号、设备指针或原始按键日志。交接提供依赖、许可、哈希、asarUnpack、extraResources 及离线安装建议。

## 验收

用替身验证缺库和断连错误路径，再用真实 SDL 虚拟设备验证双设备隔离、按住重连、快速按放、扳机抖动、透明窗口隐藏、30 轮启停及退出。报告 CPU、私有内存、采样间隔和残留句柄。没有实体手柄时明确写待验证。

## 协作边界与交付

只改上面分配的模块、独立测试和 docs/1.1.0/gamepad/CSP-3-handoff.md 及同名证据目录。共享文件接线用交接文档列明插入点、接口和示例，主 Agent 负责落实。不要改两个正式 HTML、根 package / lock、tests/run-all.mjs、语言包、主清单、版本、工作流或安装器。不要读取或改动 examples/axes/ 和用户存档。不关闭用户窗口，不模拟系统按键、不向游戏写入。禁止 reset、clean、stash、提交、推送、正式打包或发布。

使用临时存档和可注入替身，Electron 测试与其他 Agent 错峰串行。运行独立测试、npm.cmd run lint、npm.cmd run test:unit:structure、npm.cmd run test:unit:contract 及所改路径的 git diff --check。单模块遵守 500 有效行和 700 总行预算。交接列出修改清单、复现命令、实测通过数和失败项、证据路径、未测范围、主 Agent 接入点。替身和实机结果分开，不得改低门槛。
