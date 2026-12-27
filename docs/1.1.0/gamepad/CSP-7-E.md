# CSP-7 · Agent E · 编辑器手柄提示与录制适配

你负责 WWAxis 1.1.0 的编辑器手柄提示与录制适配。请直接在现有项目实现、测试并交接。先读 docs/1.1.0/gamepad/README.md 和同目录 CSP-1.md，以共享接口和动作表为准。先看负责文件的现有改动，保留其他人的工作。

## 实现

1. 先读 desktop/recorder.js、desktop/ipc/record-ipc.js、js/app-recorder.js、js/axis-file.js、js/timeline-render.js 与分轨、按键谱、时间轴及局部更新模块。仅在 js/gamepad-editor.js、css/gamepad-editor.css、desktop/gamepad-recording.js、desktop/recorder.js、js/app-recorder.js 和上述时间轴显示模块做必要改动。新增 tests/unit/gamepad-recording.test.js、tests/e2e/gamepad-editor.test.js。其他入口需改动的部分以补丁建议交接，尤其不要改 B 的 desktop/gamepad/、主进程 IPC、轴文件或分享协议。
2. 用 A 的 GamepadGlyphs 渲染主 Agent 提供的显示模型。在分轨、按键谱、扁平、时间轴四视图显示与悬浮窗一致的手柄键帽。技能栏和步骤详情如需修改，提供独立渲染函数和挂载点。切人按最新队伍槽位，技能变体按基础动作解释。涉及自定义键鼠输入时保留原始文字供查阅。刷新手柄提示不能修改真实步骤、产生撤销记录、改变选区、触发保存、重置滚动或展开全部虚拟卡片。没有手柄配置必须保持原样。
3. 与主 Agent 约定 CSP-5 的动作事件为 {type, action, slot?, at, pressId}，type 为 down、up 或 cancel，at 为单调毫秒，pressId 关联同一次按下和松开。使用独立适配器接收已解析的动作，录制开始前和结束后忽略事件。录制逻辑复用 Recorder 的起始角色、切人、时长、容量限制、停止、取消和预览确认。若无真实动作流，独立测试注入事件。禁止直接采样 SDL、重复识别组合或向系统模拟键鼠。
4. 组合键只记录一次声骸。普攻与重击同键按实际按住时长及现有 heavyHoldMs 判定，单独绑定重击时按明确动作处理。切人使用 1–3 号槽，初始等待切人遵守现有规则。断连或取消丢弃未完按压，保留已经确认的步骤，不擅自覆盖队伍轴。保留 F9 停止与可点击停止入口。保存时只写现有逻辑动作，禁止写 pad、pressId、设备 ID、原生码或虚构键盘覆盖。旧轴与分享链接继续兼容。

## 验收

覆盖 Xbox 与 PS 同一动作录出等价轴、短按与长按、组合释放、切人、拔线、停止与取消、混合源去重后的事件、199/200/201 步边界、旧轴与 v4 往返。200 步长轴检查四视图末步、换位、Ctrl 多选、框选、右键批量编辑、拖动调时与撤销。截图 820×560 及 1180×760 的组合键与长按。串行补跑 test:unit:recorder、test:unit、test:unit:share、test:e2e:skills、test:e2e:keys-warnings、test:e2e:lane-marquee 与 test:e2e:compatibility。

## 协作边界与交付

只改上面分配的模块、独立测试和 docs/1.1.0/gamepad/CSP-7-handoff.md 及同名证据目录。共享文件接线用交接文档列明插入点、接口和示例，主 Agent 负责落实。不要改两个正式 HTML、根 package / lock、tests/run-all.mjs、语言包、主清单、版本、工作流或安装器。不要读取或改动 examples/axes/ 和用户存档。不关闭用户窗口，不模拟系统按键、不向游戏写入。禁止 reset、clean、stash、提交、推送、正式打包或发布。

使用临时存档和可注入替身，Electron 测试与其他 Agent 错峰串行。运行独立测试、npm.cmd run lint、npm.cmd run test:unit:structure、npm.cmd run test:unit:contract 及所改路径的 git diff --check。单模块遵守 500 有效行和 700 总行预算。交接列出修改清单、复现命令、实测通过数和失败项、证据路径、未测范围、主 Agent 接入点。替身和实机结果分开，不得改低门槛。
