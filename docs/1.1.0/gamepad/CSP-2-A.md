# CSP-2 · Agent A · Xbox 与 PlayStation 公共键帽

你负责 WWAxis 1.1.0 的Xbox 与 PlayStation 公共键帽。请直接在现有项目实现、测试并交接。先读 docs/1.1.0/gamepad/README.md 和同目录 CSP-1.md，以共享接口和动作表为准。先看负责文件的现有改动，保留其他人的工作。

## 实现

1. 阅读 overlay/render.js、overlay/core.js、overlay/overlay.css 与编辑器现有键帽。仅新增 js/gamepad-glyphs.js、css/gamepad-glyphs.css 及 tests/unit/gamepad-glyphs.test.js、tests/e2e/gamepad-glyphs.test.js。提供无依赖、浏览器和 Node 可测的 GamepadGlyphs.render(pad) 与 label(pad)。由主 Agent 在主窗口和悬浮窗中共用同一份脚本与 CSS。
2. 用本地原创内联 SVG 画 Xbox ABXY、PS 四形状、肩键、扳机、摇杆按下、方向键、菜单键及组合键。west 在两套图例为 X 和 □，south 为 A 和 ×。避免依赖系统特殊字形、外链字体和跨卡片重复 SVG id。颜色可辅助识别，灰度下仍须看清。前后步骤降低亮度，当前金色高亮沿用主题变量。不要重画角色和技能图标。
3. 支持普通、紧凑、长按标记和双键。LB + X 清晰区分两个键与步骤间三角。label 输出可读文本，支持现有中英文机制并在交接列出待加词条。限制输入为白名单，异常对象、未知设备、未知码及恶意字符串返回空串，交由调用方回退。无文件读写、设备读取或持久化。

## 验收

覆盖全部有效位置码、guide 拒绝、非法组合、两个图例互换、X 与 × 区别、长按和转义。用独立测试页展示 16/20/24/32px、深浅底、金色键帽、窄窗组合键与高 DPI。交付两套图例截图和 D、E 可复用的完整调用样例。

## 协作边界与交付

只改上面分配的模块、独立测试和 docs/1.1.0/gamepad/CSP-2-handoff.md 及同名证据目录。共享文件接线用交接文档列明插入点、接口和示例，主 Agent 负责落实。不要改两个正式 HTML、根 package / lock、tests/run-all.mjs、语言包、主清单、版本、工作流或安装器。不要读取或改动 examples/axes/ 和用户存档。不关闭用户窗口，不模拟系统按键、不向游戏写入。禁止 reset、clean、stash、提交、推送、正式打包或发布。

使用临时存档和可注入替身，Electron 测试与其他 Agent 错峰串行。运行独立测试、npm.cmd run lint、npm.cmd run test:unit:structure、npm.cmd run test:unit:contract 及所改路径的 git diff --check。单模块遵守 500 有效行和 700 总行预算。交接列出修改清单、复现命令、实测通过数和失败项、证据路径、未测范围、主 Agent 接入点。替身和实机结果分开，不得改低门槛。
