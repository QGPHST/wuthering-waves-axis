# CSP-6 · Agent D · 悬浮窗三布局手柄提示

你负责 WWAxis 1.1.0 的悬浮窗三布局手柄提示。请直接在现有项目实现、测试并交接。先读 docs/1.1.0/gamepad/README.md 和同目录 CSP-1.md，以共享接口和动作表为准。先看负责文件的现有改动，保留其他人的工作。

## 实现

1. 先看 overlay/core.js 的 keyLabel、overlay/render.js 的 keycapHTML 和 keycapIcon，再核对 overlay/pointer.js、view.js、record.js 与 overlay.css。仅改这几处必要的渲染代码和样式，可新增 overlay/gamepad-keycap.js、tests/unit/gamepad-overlay.test.js、tests/e2e/gamepad-overlay.test.js。与主 Agent 约定加载顺序。无需改键鼠识别、主进程、按键数据或播放器状态机。
2. 对有 step.pad 的显示快照调用 A 的 GamepadGlyphs.render(pad) 和 label(pad)，完整、聚焦、极简三种布局统一适配。A 未完成时用独立测试替身验证结构，实际交接前用 A 的真组件复核。无 pad、组件缺失、无效绑定或加载失败都要完整回退原键鼠键帽。保留键鼠 F10 与手动提示。不要自行推断游戏键位或新建设备监听。
3. 完整模式保留角色和技能图标、当前金色键帽、步骤之间的小三角、左滑与跨轮预告。LB + X 或 L1 + □ 在同一张卡片中，组合加号与下一步小三角清晰分离。聚焦模式突出当步与下一步。极简模式按现有可用宽度尽量显示 5–6 步，先压缩间距再减少预告数，禁止截断组合键或遮挡长按标记。切人显示十字键方向，同时保留目标角色。不能让重击同时出现鼠标和手柄两种图标。
4. 切换图例和绑定后刷新可见步骤、预告与复用卡片，缓存键包括 family、binding、hold。不得重启播放、改变索引、打断滑动或触发重复播报。断线只展示主进程给出的暂停原因与恢复指引，不在渲染层推进步骤。保证全透明背景、锁定穿透、调整面板滑杆和录制状态正常。

## 验收

用注入快照覆盖 Xbox / PS、单键 / 组合 / 长按、连续同键、切人、注释、缺图、键鼠回退、启动到循环、末步到首步、断线与恢复。对三个布局分别在逻辑尺寸约 982×200 和 562×115 截图，含 125% 和 150% 缩放、透明与亮色底。检查遮挡、裁切和重叠。串行补跑 npm.cmd run test:e2e 与 test:e2e:practice。若正式入口尚未接线，写清哪些结果来自注入测试页。

## 协作边界与交付

只改上面分配的模块、独立测试和 docs/1.1.0/gamepad/CSP-6-handoff.md 及同名证据目录。共享文件接线用交接文档列明插入点、接口和示例，主 Agent 负责落实。不要改两个正式 HTML、根 package / lock、tests/run-all.mjs、语言包、主清单、版本、工作流或安装器。不要读取或改动 examples/axes/ 和用户存档。不关闭用户窗口，不模拟系统按键、不向游戏写入。禁止 reset、clean、stash、提交、推送、正式打包或发布。

使用临时存档和可注入替身，Electron 测试与其他 Agent 错峰串行。运行独立测试、npm.cmd run lint、npm.cmd run test:unit:structure、npm.cmd run test:unit:contract 及所改路径的 git diff --check。单模块遵守 500 有效行和 700 总行预算。交接列出修改清单、复现命令、实测通过数和失败项、证据路径、未测范围、主 Agent 接入点。替身和实机结果分开，不得改低门槛。
