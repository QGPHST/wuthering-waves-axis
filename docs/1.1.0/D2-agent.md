# WWAxis 1.1.0 · D2 协作任务

请在当前工作区直接完成 D2「批量操作与高级编辑入口」，交付代码、自动化测试和交接记录。先看 `git status -sb -uall`，读 `docs/1.1.0/README.md` 接力记录、B2/C2 和 D1/D2 验收项，再查看最新分轨截图。工作区包含未提交的既有成果。保留其他人的改动，不清理或覆盖工作树，不修改版本号，不提交、推送或发布。请使用临时测试存档和通用样例，勿读取、修改或展示 `examples/axes/` 的个人样例。

## 工作顺序

1. 先在统一工作区复现现有行为，列出可沿用的入口和缺口。重点看 `js/app-axis-editor.js`、`js/app-axis-editor-tools.js`、`js/app-shortcuts.js`、`js/app-recorder.js`、`js/app-step-panel.js` 和 `js/timeline.js`。保留经典布局、扁平与时间轴视图。
2. 核对 Shift 多选、取消、批量删除、复制到另一段、跨段移动和从启动轴拆分到循环轴。一次批量操作只产生一次撤销。容量不足时整批拒绝并提示，禁止只复制前几步。重点复核 `Timeline.copySelected` 当前逐步检查上限的行为，以及同段和跨段混选的目标容量。失败不得切段、丢失多选或指针、改动草稿、产生历史或清空重做。
3. 让搜索可定位虚拟列表以外的末步和另一段的命中项，重名动作按段和原始索引区分。回车定位，Esc 清空，恢复窗口化渲染。搜索、选择、切换布局均不写轴。保留已有菜单与可用快捷键，避免输入框、可编辑文本、中文输入法、按键捕获、弹窗及抽屉误触。
4. 验证录制入口、取消与录制结果载入、步骤批注和悬浮窗提示、F10 手动确认及恢复默认键位。用现有测试桥或可控替身模拟桌面录制，不在真实游戏中发送输入，不新增系统级监听。核对撤销/重做与重载后键位、提示、时长和其他 v4 字段。
5. 一项一项补测试。保留原断言覆盖的行为，不降低性能、覆盖率、结构预算。只做 D2，避免提前展开 E/F 的按键谱、警告定位和跟练预览。

## 和 D1 的接口

- D1 负责分轨下方的单步编辑条、耗时、前后移动、单步删除、同段拖拽与键盘操作。不要再创建另一套单步指针、快捷键、保存逻辑或历史。
- `Timeline.getActive()` 获取当前段，`Timeline.cursorIndex(segment)` 返回明确选择的零基索引或 -1。普通定位用 `Timeline.setActive(segment)`、`AppStepPanel.setSelectedIndex(index)` 和 `AppStepPanel.renderStepPanel()`。不要把详情默认首步当作明确选择。
- 多选使用 `Timeline.getSelection()`、`toggleSelection`、`clearSelection` 和 `ww:selection-changed`。D1 监听多选事件并让出编辑区。多选删除优先。D1 的 Alt + 左右方向键和 Delete 只在单步编辑上下文生效。保留 Ctrl + Z 和 Ctrl + Shift + Z。
- 统一用 Timeline 写轴。步骤索引与拖放间隙从 0 起算，`moveStep(from, gap)` 的 gap 按移动前的列表计算。`Timeline.setStepDuration(segment, index, seconds)` 负责时长写入。保留 C2 的 `AppSkillsPanel.insertAction` 和 `AppStepPanel.selectInsertedStep` 约定。禁止从渲染函数写草稿或直接重复广播。
- 并行期间优先在轴编辑工具、快捷键、录制模块及独立测试里实现。必要时只改 `js/timeline.js` 的批量操作与拆分函数、`js/app-step-panel.js` 的提示和手动确认逻辑。每次写共享文件前重读相关片段。不要整体替换这些文件。保留 D1 的 `js/app-step-edit.js`、`css/step-edit.css`、单步 CRUD 与拖拽实现。若遇重叠接口，写明最小接入点并交由主 Agent 复核。

## 可复现验收

- 使用椿、散华、守岸人，启动轴 4 步，循环轴 10 步，循环第 8 步是椿 E。切段多选重复动作，复制和移动后核对顺序、指针、来源段与目标段，再各撤销一次。检查重新载入后两个段的实际数据。
- 对拆分、复制和移动分别覆盖目标 199、200、201 步。前两者应完整成功，201 应完整拒绝。失败前先构造可重做历史，逐项比较两段序列、编辑段、单选、多选、撤销/重做状态和草稿写入次数。
- 用 200 步测试末步搜索、滚动定位、清空搜索及还原虚拟渲染。确认输入框里 Delete、Backspace、方向键和原生撤销不会修改轴，Esc 不同时关闭两层界面。
- 用 1180 × 760、820 × 560 两种尺寸确认批量工具条、搜索和菜单可点击。保留已有截图，新增截图使用 `d2-` 前缀。

## 交付

新增独立测试，建议 `tests/unit/timeline-batch.test.js` 和 `tests/e2e/editor-advanced.test.js`。自行运行新增测试、相关回归、`npm.cmd run lint`、`npm.cmd run test:unit:contract`、`npm.cmd run test:unit:structure` 和 `git diff --check`。将改动文件、接口、实测命令与通过数量、截图、失败项和未验证范围写入 `docs/1.1.0/D2-handoff.md`。并行期间把 `package.json`、`tests/run-all.mjs`、主窗口公共断言和进度清单留给主 Agent，列出准确的接入方式。主 Agent 负责最终合并、全量 verify 和勾选 D2。
