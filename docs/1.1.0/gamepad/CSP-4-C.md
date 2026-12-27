# CSP-4 · Agent C · 设置页手柄绑定与测试面板

你负责 WWAxis 1.1.0 的设置页手柄绑定与测试面板。请直接在现有项目实现、测试并交接。先读 docs/1.1.0/gamepad/README.md 和同目录 CSP-1.md，以共享接口和动作表为准。先看负责文件的现有改动，保留其他人的工作。

## 实现

1. 阅读 js/app-settings-input.js、js/app-settings.js、desktop/settings.js 与现有设置 UI。仅新增 js/app-settings-gamepad.js、js/gamepad-settings-model.js、css/settings-gamepad.css、tests/unit/gamepad-settings.test.js 与 tests/e2e/gamepad-settings.test.js。提供 AppSettingsGamepad.mount(container, adapter) 和卸载函数，使用共享适配器与注入测试页，向主 Agent 提交挂载点及中英词条。不要新增生产 IPC 或第二份设置存储。
2. 在「设置 → 输入跟随」内设计紧凑的手柄区域。支持键鼠、手柄、自动、混合，图例可自动或指定 Xbox / PlayStation；明确区分识别设备和显示图例。提供当前设备、重新检测、连接状态、键位测试、动作绑定、恢复默认。无设备、后端缺失、网页版只显示真实可用能力，不阻碍原键鼠设置。
3. 支持单键、双键、清除绑定、取消捕获和冲突提示。普攻与重击同键为允许情况，LB + X 和 X 共存。切人按当前槽位，手动确认可留空，不能绑定 guide。压下和释放阈值必须有效，重击沿用现有设置。旧配置应安全补默认，保留未知字段，保存只提交本模块增量。切换图例不修改动作映射。
4. 打开测试时明确提示只测试不推进，播放或录制活跃时禁止抢占。展示面键高亮、扳机进度和组合识别结果。关闭、Esc、切页、失焦、拔线、卸载都需结束捕获并解除订阅，处理异步返回晚于关闭的情形。不把原始按键、设备编号写入存档。

## 验收

测试旧设置、非法值、键位冲突、同名设备、断线重连、恢复默认、保存失败回滚、重复挂载、30 轮开关和测试时不推进。用模拟适配器截图 820×560 和 1180×760、中英文、深浅主题、无设备与连接状态。A 未交付时使用文字回退。

## 协作边界与交付

只改上面分配的模块、独立测试和 docs/1.1.0/gamepad/CSP-4-handoff.md 及同名证据目录。共享文件接线用交接文档列明插入点、接口和示例，主 Agent 负责落实。不要改两个正式 HTML、根 package / lock、tests/run-all.mjs、语言包、主清单、版本、工作流或安装器。不要读取或改动 examples/axes/ 和用户存档。不关闭用户窗口，不模拟系统按键、不向游戏写入。禁止 reset、clean、stash、提交、推送、正式打包或发布。

使用临时存档和可注入替身，Electron 测试与其他 Agent 错峰串行。运行独立测试、npm.cmd run lint、npm.cmd run test:unit:structure、npm.cmd run test:unit:contract 及所改路径的 git diff --check。单模块遵守 500 有效行和 700 总行预算。交接列出修改清单、复现命令、实测通过数和失败项、证据路径、未测范围、主 Agent 接入点。替身和实机结果分开，不得改低门槛。
