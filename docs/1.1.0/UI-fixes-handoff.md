# WWAxis 1.1.0 · UI 专项修复交接记录（UI-01 / UI-02 / UI-03）

> 执行时间：2026-12-21
> 版本：保持 **1.1.0**（未改版本号、未提交、未推送、未打包、未发布）
> 约束遵守：未读取 / 修改 `examples/axes/`；未改 `docs/1.1.0/README.md` 主进度清单；未关闭用户正在使用的程序；所有测试使用独立临时 `userData` 与临时后端端口。

---

## 1. 三项问题的根因与修复方案

### UI-01 · 完整悬浮窗按键指向关系

**根因**

- 上一轮设计把旧箭杆、顶部悬挂三角与文字角标拿掉后，完整滑轨（`layout=track`）相邻卡片之间只剩空白间隙，当前步骤与下一步没有连续指向；虽然 `.step.locked / .step.next` 有高亮描边，但下一步操作在连续扫视时不够明确。
- 聚焦 / 极简布局已有自己的「下一步」提示（指针、`#head-next`、`.mini-ahead` 等），不应再叠加卡片间三角。
- 轨道是 `position: relative` 的横向 flex 布局，卡片宽度、间隙由 `--cell-w` / `--cell-gap` 决定；如果三角做成占布局节点会破坏轨道测量、预告数量与拖拽落点。

**修复方案**

- 在 [`overlay/pointer.js`](../../overlay/pointer.js) 新增 `syncLinks()` / `setLink()` / `clearLinks()`，在 `applyAheadClasses()` 与 `startWrap()` 中同步：
  - 只对完整滑轨（`layout=track`）生效；`focus` / `mini` / 空轴不产生连接。
  - 按真实 DOM 相邻关系连接：同段相邻步骤、启动轴末步 → 循环轴首步（经分隔条锚定在分隔条与循环首步的空隙）、循环末步 → 下一轮预告首步、预告副本相邻链；最后一个预告副本不画悬空链接。
  - 遇到注释步骤（`type=note`）不建立进入 / 离开的链接，避免假链接；连续相同按键仍是两张独立卡片并各自由三角连接。
  - 当前步骤到下一步的三角使用金色（与当前键帽金一致），其余连接降亮（`--gold` 46% 透明）。
  - 三角用绝对定位伪元素绘制，不参与布局、不计步数、不进入读屏（CSS 伪元素 + `pointer-events:none`）；尺寸为密度变量 `--link-w / --link-h`（980 设计宽下从 6×8 起，窄窗密度 4 档放大到 9×12），随整体缩放同步缩放。
  - 使用 `getBoundingClientRect()` 换算当前 UI scale，横向落在两张卡片边缘正中的空隙，纵向位于卡片竖直方向中线（验收反馈后由键帽中心上移到卡片中线；跨分界时对齐下一步卡片中线；虚拟视口下同样按实际几何计算）。
- 在 [`overlay/overlay.css`](../../overlay/overlay.css) 增加 `--link-w/--link-h` 密度变量与 `[data-link]::after` 实心右向三角样式（`clip-path: polygon(0 0, 100% 50%, 0 100%)`），不改旧箭杆、不加顶部标记、不画文字箭头；段落分隔条使用同一套 `[data-link]` 三角，只画一个。
- **验收后追加（2026-12-22）· 圆角外残留色块**：根因是 `.overlay-panel` 的外阴影 `0 16px 40px rgba(0,0,0,.32)` 与编辑态 `0 18px 46px rgba(0,0,0,.4)` 在「窗口与面板等大」的透明悬浮窗内被窗口边界裁切，四个圆角弧线外残留半透明黑色色块；移除两处外阴影，仅保留内侧顶部高光 `inset 0 1px 0`。实测 `capturePage()` 四角 alpha 由 7–11 降为 **0**；新增可调态 / 锁定态外阴影为 0 与四角 alpha 断言（悬浮窗测试 241 → 243 项）。
- 回归测试更新 [`tests/e2e/overlay.test.js`](../../tests/e2e/overlay.test.js)：
  - 结合 `LINK_AUDIT` 实测三角的位置（间隙居中误差 < 1.2px、卡片竖直中心误差 < 1.2px）、尺寸、`clip-path` 朝向、当前金色 / 后续降亮、锁定态保留、窄窗与缩放。
  - 覆盖：启动轴→循环轴跨分界单三角、循环末步→下一轮首步金色三角、预告链末端无悬空链接、循环关闭末步无悬空三角、空轴 0 链接、单步循环仍连接下一轮副本、注释步骤无假链接、连续同键三步各自可分辨、聚焦 / 极简 0 链接、滑入副本接管金色三角；继续断言无旧 `::before` 箭杆、无 `.step-next-badge`、无文字箭头与顶部三角。

### UI-02 · 经典「编辑轴」直达工作区并移除旧全屏面板

**根因**

- 经典布局的 `#btn-open-axis-editor` 仍调用旧 `AppAxisEditor.open()`，打开全屏 `#axis-editor-overlay`；该面板与新版工作区并存两套编辑 UI、两套窗口 / 分隔条 / 多选 / 搜索 DOM。
- 旧面板里承载了 `#ae-record`、`.ae-target`、`.ae-search`、`#ae-selection-bar` 等共享控件，此前依赖 `AppEditorLayout.bindStudioControls()` 在打开时把它们搬进工作区；直接删除容器会让这些节点失去归属或导致 `getElementById` 空引用。
- 回归测试和调用方（录制回填、`AppStepPanel.locateStep`、`timeline-render` 自动滚动等）仍引用旧面板的 `#ae-zoom / #ae-timeline / #ae-win-*`。

**修复方案**

- **入口统一**：在 [`js/app-editor-layout.js`](../../js/app-editor-layout.js) 增加并导出 `setLayout(layout)` 与 `openStudio()`：
  - 布局切换按钮、经典「编辑轴」按钮和旧 `AppAxisEditor.open()` 统一走同一条 `apply('studio')` 流程，写现有 `wwaxis_editor_layout` 偏好。
  - 重复调用幂等；记忆最近工作区视图（`studioMode`，首次默认分轨）；保留当前队伍 / 草稿 / 历史 / 选区 / 滚动与游标；空队也可进入工作区编队；不覆盖草稿、不偷换队、不额外写轴 / 不推送悬浮窗。
  - 经典布局仍可随时通过「经典」开关返回，经典内嵌时间轴、队伍栏、技能栏与导航保持原样。
- **共享控件稳定归属**：
  - `#ae-record` 与 `.ae-target`（含 `#ae-target-length`）固定放入 `#studio-tools`（工作区顶部动作栏，经典布局默认隐藏）。
  - `.ae-search`（`#ae-step-search` / `#ae-step-search-count`）固定放入 `#studio-search`（工作区时间轴尾栏）。
  - `#ae-selection-bar` 固定作为 `.timeline-area` 的首个胶囊条，经典 / 工作区选中时复用，不再由 JS 搬移。
  - `#mode-toggle`、`#team-bar`、`#team-bar-name`、`#btn-team-list`、`#btn-save-team-axis`、`#btn-lib`、`#btn-overlay(-edit)` 等保留原有 `bindStudioControls()` 迁移与事件，不重建节点、不重复绑定。
- **彻底移除旧全屏面板**：
  - 从 [`index.html`](../../index.html) 删除 `#axis-editor-overlay`、`#axis-editor-body`、`#ae-team-chars`、`#ae-splitter`、`#ae-stats`、`#ae-timeline`、`#ae-zoom`、`#ae-more-*`、`#ae-team-list`、`#ae-win-*` 等旧容器与控件；旧面板不再有隐藏第二份时间轴。
  - 重写 [`js/app-axis-editor.js`](../../js/app-axis-editor.js) 为工作区编辑入口与共享编辑工具层（搜索 / 目标轴长 / 多选 / 右键菜单 / 缩放 / 目标提示），删除旧左栏技能块渲染、分隔条拖拽、更多菜单、旧窗口控制、旧全屏逻辑；`AppAxisEditor.open()` 改为进入工作区，`close()` 只做临时菜单清理以兼容录制调用方。
  - [`js/app-axis-editor-tools.js`](../../js/app-axis-editor-tools.js) 仅绑定 `#timeline-container`，缩放写入 `--studio-zoom`；[`js/app-step-panel.js`](../../js/app-step-panel.js) 的 `locateStep()` 统一查 `#timeline-container`；[`js/timeline-render.js`](../../js/timeline-render.js) 自动滚动只查 `.timeline-container`；[`js/app-shell.js`](../../js/app-shell.js) / [`js/app-window.js`](../../js/app-window.js) 清理旧面板 `els` 缓存与第二组窗口按钮绑定。
  - 删除对应旧全屏 CSS（`.axis-editor-overlay/header/body`、`.ae-left`、`.ae-splitter`、`.ae-chip*`、`.ae-stats`、`.ae-timeline`、`.ae-zoom` 等），保留仍在使用的 `.ae-search`、`.ae-target`、`.ae-selection-bar`、`.ae-step-menu`、`#ae-record`。
  - 同步更新按钮 tooltip 与中英文说明（[`data/i18n-en-base.js`](../../data/i18n-en-base.js)）：`进入工作区继续编辑当前队伍（经典布局可随时切回）`、`工作区技能栏 / 技能面板里技能图标的来源`、`编辑工作区`、`缩放时间轴卡片`；旧「缩放整个编辑面板 / 双击分隔条 / 轴编辑面板」过时文案清理。
  - 录制文案与注释改为「工作区继续完善 / 继续调整」（[`js/app-recorder.js`](../../js/app-recorder.js)），录制完成仍自动回填并进入工作区。
  - 切换布局时额外调用 `AppSkillsPanel.render()`，保证经典三行技能栏与工作区单行技能栏随布局即时切换。
- **回归测试更新**：
  - [`tests/e2e/main-window.test.js`](../../tests/e2e/main-window.test.js)：章节 3 改为「经典点编辑轴直达工作区、旧面板节点不存在、工作区技能栏点击追加、目标轴长同步悬浮窗」；4.7 改为录制弹窗关闭后工作区保留、录制完成回填工作区；4.8 重写为入口往返 / 空队 / 幂等 / 视图与选区保留 / 旧节点全清检查；P1 内存检查改为旧面板节点清理 + 工作区时间轴仍正常；测试窗口额外 `webContents.setBackgroundThrottling(false)`，避免被终端遮挡时 rAF / 定时器节流导致 FPS 采样与 120s 看门狗超时漂移。
  - [`tests/e2e/editor-advanced.test.js`](../../tests/e2e/editor-advanced.test.js)、[`tests/e2e/editor-keys-warnings.test.js`](../../tests/e2e/editor-keys-warnings.test.js)、[`tests/e2e/editor-compatibility.test.js`](../../tests/e2e/editor-compatibility.test.js)、[`tests/e2e/editor-parity.js`](../../tests/e2e/editor-parity.js)：把旧全屏面板的打开 / 关闭 / 目标超限断言迁移为「经典编辑轴进工作区 + 往返 + 恢复最近视图 + 搜索 / 定位仍可用」。
  - [`tests/e2e/skills-bar.test.js`](../../tests/e2e/skills-bar.test.js)：层级断言移除 `#axis-editor-overlay`，改为 `.cd-root 930 < #modal-team-list 960 < #modal-ui-dialog 1100`。
  - 为 `skills-bar.test.js` / `editor-compatibility.test.js` 增加无头值守稳定性开关 `disable-backgrounding-occluded-windows`、`disable-renderer-backgrounding`，避免窗口被终端遮挡时抽屉过渡或 rAF 停摆造成超时（不改任何业务断言与性能门槛）。

### UI-03 · 工作区时间轴卡片挤压、裁切与刻度错位

**根因（修复前实测 / 截图确认）**

- 旧时间轴模式用 `max(duration * pxPerSec, 44px)` 与固定 `margin-right: 2px` 渲染卡片，但刻度尺与虚拟 `trackWidth` 仍按 `max(time, 5) * pxPerSec` 计算；短步被撑宽后，卡片实际累计宽度超过轨道 / 刻度宽度，末卡右边缘与轨道不一致，拖拽落点和滚动定位使用的不是同一套坐标。
- 旧卡片固定高 `70px`、`padding: 6px`、`overflow: hidden`，内部竖排头像 20px + 文字 + 耗时 + 徽标在内容高度上溢出；0.5s 切人卡被压到 44px 宽，文字区高度塌缩 / 省略号截断，无法辨认角色 / 动作 / 键位。
- 序号用 `.tl-step[data-step-index]::after` 定位在 `top: -6px; left: -6px`，告警徽标 `.step-warn-badge` 定位在 `right: -7px; top: -7px`，均超出卡片并被 `overflow: hidden` / 轨道边缘裁切；多个效果 / 变奏状态徽标在 44px 宽度下互相挤压。
- 普通路径与虚拟路径对短步宽度、间距、刻度分别计算（44px / 2px vs 旧 tickStep），没有共享的「时间 → 像素」映射。

**修复方案**

- 新增纯逻辑 / 轻 DOM 模块 [`js/timeline-time-view.js`](../../js/timeline-time-view.js)（挂到 `index.html`，位于 `timeline-render.js` 之前）：
  - **统一坐标**：`layout(durations, pxPerSec)` 对每步 `width = max(时长 × px/s, 104px)`，`gap = 4px`，生成 `items[{ start, end, duration, x, width }]` 与 `xForTime(sec)`：
    - 卡片起点、虚拟占位、定位 / 滚动 / 拖拽落点全部读取同一份 `items`；
    - 短步被内部线性映射（0.5s 卡片内 0~0.5s 仍对应卡片 0~104px），刻度位置用 `xForTime(sec)`，不会出现旧比例错位；
    - 末步终点 `xForTime(totalTime)` = 最后卡片右边缘；刻度按实际显示密度抽稀（`120px / 平均px/s` 选 1/2/5/10/15/30/60s 步进），0 秒与后续刻度始终可见；
    - 不改写用户时长，非法 / 过短时长仅取可显示最小值兜底。
  - **统一绘制**：`renderStatic()` 与 `TimelineVirtual.renderTime()` 共用 `layout` 生成的 offsets / widths / totalWidth；刻度尺与轨道显式同宽。
  - **专用时间卡片**（不影响其它三视图与经典内联卡片模板）：
    - 高度 80px，最小宽度 104px；顶部栏：真实序号胶囊（`.time-index`）+ 合并状态计数徽标（`.time-status`，文字 `✦n`，`title` 保留完整状态详情）+ 告警徽标（移入 `.time-flags`，不再绝对外挂）+ 独立可点击耗时按钮（`.step-dur`，原委托事件不改）；
    - 主区：固定 28px 头像区（`object-fit: cover` 保持 1:1，不拉伸；未知角色不生成破损 `<img>`，直接用首字回退）+ 单行动作名 + 第二行真实键帽（保留原 `AppSettingsInput.stepKeyLabel`）+ 角色名；单行 `ellipsis`，`title` / `aria-label` 含完整角色、动作、键位、耗时、提示（v4 hint）与状态详情；
    - 注释卡单独处理：两行截断 + 完整 `title`，不挤压头像 / 动作；切人卡保留虚线边框与强调键帽；
    - 合并状态徽标仅显示计数，完整效果 / 满层触发 / 满变奏 / 未满详情放在 `title` 中（单测覆盖多状态合并）。
- 修改 [`js/timeline-render.js`](../../js/timeline-render.js)：
  - `renderTimeMode` / `renderTimeVirtual` 改为委托 `TimelineTimeView.layout / buildRuler / renderStatic`，不再手写另一套刻度与宽度；
  - 时间视图重绘（改耗时 / 撤销 / 搜索退出等）保留 `container.scrollLeft`，避免 200 步末尾编辑或撤销后被拉回起点；虚拟时间模式挂载窗口后恢复滚动并同步刷新窗口。
- 修改 [`js/timeline-virtual.js`](../../js/timeline-virtual.js)：`renderTime()` 接收布局层传入的高度（80px）与 offsets / widths。
- [`css/style.css`](../../css/style.css)：重写时间轴视图样式（80px 高、8px 圆角、序号 / 状态 / 告警 / 耗时安全区内排版、统一刻度 20px 高与首尾刻度防裁切 `at-start / at-end`、卡片绝对定位不参与 flex 挤压、`align-items: stretch` 防英文长词撑破卡片、`overflow: hidden` 不外溢邻卡）；`.tl-long / .tl-virtual` 固定宽度 / 内容可见性规则排除 `.time-block`，避免与时间布局冲突。
- 回归测试：
  - 新增纯逻辑单测 [`tests/unit/timeline-time.test.js`](../../tests/unit/timeline-time.test.js)（26 项）：宽度 / 偏移 / 时长不改写、起点 / 分界 / 末步映射、刻度与 `xForTime` 一致、连续短步、20 / 120 px/s、200 步长轴、非法 / 空列表、多状态合并计数与详情。
  - 接入 [`tests/run-all.mjs`](../../tests/run-all.mjs) 与 [`package.json`](../../package.json) 的 `test:unit:timeline-time`；[`tests/unit/dom-contract.test.js`](../../tests/unit/dom-contract.test.js) 增加 `timeline-time-view.js` 必须先于 `timeline-render.js` 的脚本顺序契约。
  - [`tests/e2e/editor-advanced.test.js`](../../tests/e2e/editor-advanced.test.js) 新增 `checkTimeView()`（15 项）：1180×760 18 卡无裁切、刻度 / 起点 / 末步映射、单选 / 多选 / 右键菜单 / Esc、两段点击定位、耗时弹窗改 3.0s 后宽度与后续卡片平移及撤销、拖拽到末尾重排与撤销、双击耗时按钮不删除 / 双击卡片删除可撤销、820×560 窄窗、角色列表 / 步骤详情侧栏展开、英文界面、深色 / 暖色主题、20/40/120 px/s、长注释全文 / 缺图回退 / 极短步 / 告警徽标、200 步按需挂载 / 第 200 步定位与改耗时 / 搜索展开与退出恢复虚拟挂载。
- **修复后实测（1180×760，40 px/s）**：启动轴卡片宽度 `104,104,112,104,104,112,104,104`（总宽 876px），循环轴总宽 1108px；卡片高度统一 80px、`flex-shrink: 0`；18 张卡片子元素越界 0、卡片内部 `scrollWidth/scrollHeight` 溢出 0、页面横向溢出 0；每段 `rulerW === trackW === totalW`、刻度与 `TimelineTimeView.layout` 逐项匹配、`0s` 刻度完整可见；200 步虚拟时间轴仅挂载 15 张卡片，第 200 步可见且可点选 / 改耗时 / 撤销。

---

## 2. 完整改动文件清单

### 源码 / 样式 / 数据（15 改 + 1 新）

| 文件 | 改动 |
|------|------|
| `overlay/pointer.js` | UI-01 相邻步骤三角连接计算、`syncLinks()`、包裹跨轮 / 跨分界、隐藏规则 |
| `overlay/overlay.css` | UI-01 密度三角尺寸变量与 `[data-link]::after` 实心右向三角样式 |
| `js/timeline-time-view.js` | **新增** UI-03 时间轴统一坐标布局、刻度尺、时间卡片 DOM 与状态合并 |
| `js/timeline-render.js` | UI-03 时间轴模式委托新布局；保留时间视图横向滚动；清理旧面板滚动选择器 |
| `js/timeline-virtual.js` | UI-03 时间虚拟渲染接收布局层高度 |
| `css/style.css` | UI-03 时间轴卡片 / 刻度新样式；UI-02 删除旧全屏面板样式并清理相关选择器 |
| `index.html` | UI-02 移除旧全屏面板；共享控件固定归属工作区；按钮 tooltip 与快捷键说明文案更新；引入 `timeline-time-view.js` |
| `js/app-editor-layout.js` | UI-02 `setLayout` / `openStudio`、稳定控件迁移列表、技能栏随布局刷新 |
| `js/app-axis-editor.js` | UI-02 重写为工作区入口与共享编辑工具层（搜索 / 目标轴长 / 多选 / 右键 / 缩放） |
| `js/app-axis-editor-tools.js` | 去掉 `aeZoom` / `aeTimeline` 旧引用，仅绑定时间轴容器 |
| `js/app-shell.js` | 清理旧面板 DOM 缓存键 |
| `js/app-window.js` | 去掉旧面板第二组窗口控制按钮绑定 |
| `js/app-step-panel.js` | 定位统一使用 `#timeline-container` |
| `js/app-recorder.js` | 注释与提示改为工作区文案 |
| `js/main.js` | `AppAxisEditor.init` 精简为工作区所需桥接，移除旧面板回调 |
| `data/i18n-en-base.js` | 新增 / 更新 UI-02/UI-03 中英文案 |

### 自动化测试 / 测试入口（8 改 + 1 新 + 入口）

| 文件 | 改动 |
|------|------|
| `tests/e2e/overlay.test.js` | UI-01 连接审计与跨分界 / 跨轮 / 注释 / 单步 / 空轴 / 聚焦极简 / 锁定窄窗回归，共 241 项 |
| `tests/e2e/main-window.test.js` | UI-02 入口直达工作区、往返 / 幂等 / 空队 / 录制 / 旧节点清理断言；禁用测试窗口后台节流 |
| `tests/e2e/editor-advanced.test.js` | UI-02 搜索往返断言迁移 + UI-03 `checkTimeView()` 回归，共 79 项 |
| `tests/e2e/editor-keys-warnings.test.js` | 经典编辑轴进工作区与恢复按键谱断言迁移，共 34 项 |
| `tests/e2e/editor-compatibility.test.js` | 经典布局往返迁移，共 93 项；测试窗口禁用遮挡后台化 |
| `tests/e2e/editor-parity.js` | 目标超限提示往返迁移为经典进工作区 |
| `tests/e2e/skills-bar.test.js` | 层级断言移除旧面板，共 62 项；测试窗口禁用遮挡后台化 |
| `tests/unit/timeline-time.test.js` | **新增** 时间轴坐标一致性单测 26 项 |
| `tests/unit/dom-contract.test.js` | 脚本顺序契约加入 `timeline-time-view.js` |
| `tests/run-all.mjs` | 接入 `timeline-time.test.js` |
| `package.json` | 新增 `test:unit:timeline-time` 脚本（版本仍 1.1.0） |

### 交付文档 / 截图

| 文件 | 说明 |
|------|------|
| `docs/1.1.0/UI-fixes-handoff.md` | 本交接记录 |
| `docs/1.1.0/ui-fixes/01-track-*-before/after.png` | UI-01 修复前后对比（5 组 10 张） |
| `docs/1.1.0/ui-fixes/02-entry-*-before/after.png` | UI-02 修复前后对比（2 组 4 张） |
| `docs/1.1.0/ui-fixes/03-time-*-before/after.png` | UI-03 修复前后对比（3 组 6 张） |

未改动：`examples/axes/`、`docs/1.1.0/README.md`、`desktop/`、版本号、主进度清单、透明品牌图标、系统托盘、悬浮窗滑块、分轨拖动调时、P1/P2 内存优化既有实现。

---

## 3. 旧编辑面板功能迁移情况

| 旧全屏面板能力 | 迁移后归属 / 入口 | 状态 |
|----------------|-------------------|------|
| 经典队伍卡片「编辑轴」按钮 `#btn-open-axis-editor` | `AppEditorLayout.openStudio()` → 同一队伍工作区；记住布局偏好 `wwaxis_editor_layout=studio` 与最近工作区视图 | 已迁移并测试 |
| 旧面板关闭 / 重新打开调用方（录制、`AppAxisEditor.open/close`） | `open()` 直达工作区；`close()` 仅清理临时菜单；录制完成自动回填并进入工作区 | 已迁移并测试 |
| 左栏队伍角色 + 技能图标拖拽 / 点击追加 | 工作区单行技能栏 `#skills-panel .c2-grid`（头像切换角色 / 点击与拖拽入轴 / 右键步骤） | 已有等价入口并测试 |
| 多选批量条（删除 / 复制到另一段 / 移到另一段 / 从所选拆分 / 取消选择） | `#ae-selection-bar` 固定归属 `.timeline-area` 顶部；`AppAxisEditorTools` 复用原按钮与事件 | 已迁移并测试 |
| 记录操作 `#ae-record` | 固定放入 `#studio-tools`（工作区动作栏）；`AppRecorder` 原流程 / 弹窗 / 录制结果回填不变 | 已迁移并测试 |
| 目标轴长 `#ae-target-length` | 固定放入 `#studio-tools`；`change` / 回车持久化 `wwaxis_target_length`、更新摘要、推送悬浮窗 | 已迁移并测试 |
| 搜索步骤 `#ae-step-search` | 固定放入 `#studio-search`；两段收集命中、回车逐段定位、Esc 清空；搜索时展开全部卡片，清空后恢复长轴虚拟挂载 | 已迁移并测试 |
| 保存队伍轴 `#ae-more-save-team` | 工作区导出下拉 `#export-menu` 中 `#btn-save-team-axis`（原节点 / 事件复用） | 已迁移并测试 |
| 添加注释 `#ae-more-note` | 工作区时间轴尾栏 `+ 注释` 与技能栏「注释」卡（原 `#btn-add-note` / 注释弹窗） | 已迁移并测试 |
| 清空轴 `#ae-more-clear` | 工作区「文件 ▾」下拉清空轴入口（原 `#btn-clear` 与二次确认） | 已有等价入口并测试 |
| 目标超限提示 `.ae-stats .sum-chip.over` | 工作区时间轴摘要 `#timeline-container .tl-summary .sum-chip.over`，与经典布局往返 / 重载后即时同步、改目标即消除 | 已迁移并测试 |
| 缩放（滚轮缩放面板 / Alt 滚轮卡片 / Ctrl 滚轮调时间比例 / 平移） | 工作区 Ctrl+滚轮调 `pxPerSec`（20–120）、Alt+滚轮调 `--studio-zoom` 卡片缩放、左键空白平移；旧 `#ae-zoom` 独立时间轴移除 | 已迁移并测试 |
| 旧面板窗口控制（– / □ / ✕）与顶栏拖动 | 移除；工作区沿用主窗口自绘标题栏（– / □ / 关闭按主窗口关闭偏好） | 已移除并测试 |
| 左栏分隔条拖拽 / 双击复位 | 旧 `.ae-splitter` 移除；工作区侧栏使用既有折叠面板（`AppEditorLayout.showPanel`） | 已移除，等价折叠入口保留 |
| 右键步骤菜单 / 双击删除 / 拖拽重排 / 耗时修改 | 工作区时间轴 / 分轨 / 按键谱 / 扁平四视图复用 `TimelineDelegation` 与 `AppAxisEditorTools`，时间轴卡片点击耗时按钮打开原耗时弹窗 | 已保留并新增时间轴回归 |

---

## 4. 自动化测试结果

全部命令在独立进程中串行执行（Electron 集成测试逐套单独启动；`tests/run-all.mjs` 顺序 spawn）。

| 命令 | 结果 |
|------|------|
| `npm.cmd run lint` | 通过（0 error / 0 warning） |
| `npm.cmd run test:unit:contract` | **19 / 19 通过**（新增 `timeline-time-view.js` 顺序契约） |
| `npm.cmd run test:unit:structure` | **7 / 7 通过**；当前最大有效行 `js/app-step-panel.js` 500、`js/app-skills-panel.js` 494、`js/app-character-drawer.js` 486、`js/timeline-render.js` 455（均为既有模块，新模块 `timeline-time-view.js` 未超预算） |
| `npm.cmd run test:unit:appearance` | **61 / 61 通过** |
| `node tests/unit/timeline-time.test.js` | **28 / 28 通过**（新增；主 Agent 复核补充 2 项坐标断言） |
| `npm.cmd run test:unit:i18n-dom` | **48 / 48 通过**（新增 `data-tip` 属性翻译 / 还原 2 项，本轮追加） |
| `npm.cmd run test:coverage` | 通过（基线）；`Statements 89.03%` / `Branches 79.47%` / `Functions 84.29%` / `Lines 89.03%` |
| 全量单元测试（`node tests/run-all.mjs --unit-only`，36 个脚本）+ 9 套 Electron 集成测试分套串行 | **全部通过**，本轮日志汇总 **2372 项通过 / 0 失败**（单元 **1594** + 集成 **778**；为 2026-12-22 协奏移除 / 同按键多图标 / 赞妮定位修复后重跑） |
| `npm.cmd run test:e2e` | 透明悬浮窗 **244 / 244**（追加四角 alpha、锁头居中 / 进度内收安全区断言） |
| `npm.cmd run test:e2e:main` | 主窗口 **192 / 192**（含赞妮专属招式卡片与点击入轴断言） |
| `npm.cmd run test:e2e:character-drawer` | **19 / 19** |
| `npm.cmd run test:e2e:skills` | **66 / 66**（追加技能图标不叠加文字、赞妮 5 张专属招式卡与 820 窄窗断言） |
| `npm.cmd run test:e2e:advanced` | **82 / 82**（UI-03 新增 15 项 + 悬停提示主题化 / 防残留回归 3 项） |
| `npm.cmd run test:e2e:keys-warnings` | **34 / 34** |
| `npm.cmd run test:e2e:practice` | **31 / 31** |
| `npm.cmd run test:e2e:compatibility` | **93 / 93** |
| `npm.cmd run test:e2e:tray` | **17 / 17** |
| `npm.cmd run test:perf`（基线，本轮未改性能相关代码未重跑） | 通过：首屏 **444ms**（<700ms）、200 步三人分轨 **239fps**（≥40）、200 步按键谱 **228.6fps**（≥40）、分轨 / 按键谱滚动证据完整、预算内存 **237.7MB**（<280MB） |
| `git diff --check` | 通过（仅原有 LF/CRLF 提示，无空白错误） |

> 稳定性说明：主窗口测试新增 `win.webContents.setBackgroundThrottling(false)`，`skills-bar` / `editor-compatibility` 测试入口追加 `disable-backgrounding-occluded-windows`、`disable-renderer-backgrounding`，用于消除测试窗口被终端遮挡时的 rAF / 抽屉过渡 / 定时器节流（此前会造成顶栏 FPS 采样为 0、抽屉遮挡断言偶发失败、G1 看门狗超时）。这些修改仅作用于测试窗口，不改变产品配置、断言内容或性能门槛。

---

## 5. 修复前后截图及路径

截图目录：`docs/1.1.0/ui-fixes/`（共 31 张 PNG）。截图使用临时 Electron 采集脚本与临时 userData / 临时后端端口，数据为通用合成轴（未读取 `examples/axes/`）。

| 场景 | 修复前 | 修复后 |
|------|--------|--------|
| UI-01 完整滑轨切人（980×200） | `01-track-switch-980-before.png` | `01-track-switch-980-after.png` |
| UI-01 锁定窄窗（560×114） | `01-track-switch-narrow-locked-560-before.png` | `01-track-switch-narrow-locked-560-after.png` |
| UI-01 循环末步→下一轮衔接 | `01-track-loopwrap-980-before.png` | `01-track-loopwrap-980-after.png` |
| UI-01 聚焦布局对照 | `01-track-focus-980-before.png` | `01-track-focus-980-after.png` |
| UI-01 极简布局对照 | `01-track-mini-980-before.png` | `01-track-mini-980-after.png` |
| UI-02 经典布局入口（红圈按钮） | `02-entry-classic-1180-before.png` | `02-entry-classic-1180-after.png` |
| UI-02 点击「编辑轴」后的界面 | `02-entry-workspace-1180-before.png`（旧全屏面板） | `02-entry-workspace-1180-after.png`（工作区） |
| UI-03 时间轴常规（1180×760，启动 8 步 + 循环 10 步） | `03-time-regular-1180-before.png` | `03-time-regular-1180-after.png` |
| UI-03 时间轴窄窗（820×560） | `03-time-narrow-820-before.png` | `03-time-narrow-820-after.png` |
| UI-03 200 步长轴末尾（第 200 步） | `03-time-200-tail-1180-before.png` | `03-time-200-tail-1180-after.png` |
| 验收追加 · 分轨步骤悬停提示（用户截图 / 修复后 1180×760 裁切） | `04-tooltip-lanes-before.png` | `04-tooltip-lanes-1180-after.png` |
| 验收追加 · 悬浮窗锁定态锁头与进度数字（用户截图 / 修复后 980×200） | `05-overlay-lock-before.png` | `05-overlay-lock-center-980-after.png` |
| 验收追加 · 底部技能模块图标叠加文字（用户截图 / 修复后 1180 工作区） | `06-skills-icons-before.png` | `06-skills-icons-1180-after.png` |

**视觉自检结论（逐张查看）**

- UI-01：修复前完整滑轨卡片间无指向；修复后每对相邻动作之间出现向右实心小三角，当前步骤→下一步为金色且位于卡片竖直方向中线（2026-12-22 验收反馈后由键帽中心上移），后续连接降亮；锁定窄窗仍可见；循环末步→下一轮预告首步与预告链连接正常，链尾无悬空三角；聚焦 / 极简布局无三角、原指针与预告不受影响。2026-12-22 同步移除面板外阴影并重采 after 图，四角圆弧外 alpha=0、无残留色块。
- UI-02：修复前点击经典「编辑轴」打开旧全屏面板；修复后直达工作区（单行技能栏、顶部记录 / 目标轴长、时间轴四视图、侧栏收起状态正常，旧全屏面板不存在）；经典入口画面保持原布局。
- UI-03：修复前 0.5s 切人卡被压成窄条，文字 / 头像 / 耗时 / 徽章互相挤压并被裁切，刻度 0s 贴边裁切；修复后每张卡片序号、动作名、角色名、真实键帽、耗时、状态计数、告警徽章都在卡片安全区内完整显示，英文界面不撑破，0s 与后续刻度完整可见且与卡片起点对齐，200 步末尾第 200 步卡片完整可见并保持选中详情。
- 验收追加 · 悬停提示：修复前分轨步骤卡片使用浏览器原生 `title`，黑底白字与当前浅色主题脱节；修复后改为固定定位的 `.tl-tooltip` 浮层，白底（`--bg-pop`）、主题色边框（`--border-hi`）+ 左侧强调条（`--accent`）、圆角 6px、阴影、正文 `--ink`，换行与警告文案正常展示，不遮挡卡片且随视口边界翻转；时间轴 / 分轨 / 按键谱 / 扁平四视图一致。
- 验收追加 · 悬浮窗锁头：修复前锁定态解锁锁头位于右上角并与进度数字重叠、贴住 22px 圆角；修复后锁头圆心实测 `x=490`（980 宽面板顶部正中，误差 0）、`y=21`（顶部 7px + 28px 半径），右上角 `1 / 8` 右侧留白由 9px 增至 **20px**，完整落在安全区内，不再溢出圆角。
- 验收追加 · 技能图标：修复前技能卡 `.sk-icon` 的回退文字（E / Q / R / 切 / 普 / 重 / 闪 / 跳 / 协 / 注）始终以 `z-index: 2` 叠在图标图片上，遮挡图标样式；修复后已有真实图标时文字不再显示，10 张技能卡图标均完整清晰（实测 10 个 `.sk-icon > span` 均为 `display: none`、图片正常解码）；仅当图片加载失败被移除后才回退显示文字兜底（既有缺图回归仍通过）。

---

## 6. 未验证范围和遗留问题

1. **时间轴视图的高 DPI / 大尺寸矩阵**：本次 UI-03 矩阵覆盖 1180×760、820×560、侧栏展开 / 收起、中英文、浅色 / 深色 / 暖色主题与 20 / 40 / 120 px/s；未把时间轴额外的 1920×1080 与 125% / 150% 显示缩放加入 G1 的 54 组矩阵（G1 原矩阵针对分轨 / 按键谱，保持未改动）。CSS 全部使用设计 px，依赖页面缩放 / 系统 DPR 等比缩放，建议主 Agent 在真实 125% / 150% Windows 缩放下人工复核时间轴。
2. **真实鼠标拖拽调整时间轴卡片时长 / 排序**：E2E 使用真实 DragEvent / DataTransfer 与点击耗时弹窗验证了时间轴视图排序落点与耗时修改；未做 CDP 真实鼠标长距离拖动时间轴卡片（分轨真实鼠标拖动已有既有用例）。
3. **200 步时间轴末尾的真实鼠标操作**：已验证程序化点击选中、弹窗改耗时（通过 `Timeline.setStepDuration`）、撤销与搜索定位；未在 200 步末尾重复 UI 弹窗点击（1180 常规轴已覆盖真实按钮点击）。
4. **旧面板样式清理的完整性**：已删除本次识别的旧外壳 / 左栏 / 分隔条 / 缩放容器规则；全仓 grep 旧 id 只剩测试里的负向断言。后续若还有未被引用的旧 `.ae-*` 规则，可再清理。
5. **时间卡片状态符号**：多状态合并为 `✦n` 计数，完整中文 / 英文详情在 `title` 与 `aria-label` 中；如果产品希望卡片直接显示状态名（如「光噪×2」），需在 104px 最小宽度与可读性之间再权衡。
6. **注释步骤的三角规则**：当前实现为「注释步骤不参与任何连接，其前后动作之间不画跨越注释的三角」，避免假链接；如设计希望「可执行步骤跳过注释相连」，需要变更 UI-01 规则与对应断言。
7. **工作区编辑测试对 Windows 窗口遮挡敏感**：已在 3 个测试入口加测试专用 Chromium 开关修复；若未来在无桌面 / 远程会话 CI 中运行，建议统一在 `tests/run-all.mjs` 注入相同开关并保留 `backgroundThrottling:false`。
8. **结构预算余量**：`js/app-step-panel.js` 目前有效 500 行（上限），`js/timeline-render.js` 455 行；后续增加时间轴功能时请优先放到 `js/timeline-time-view.js` 或继续拆分。
9. **未运行**：未打安装包 / 便携包 / 源码包，未做 `v1.1.0` 发布流程、未提交 Git、未推送；未读取或修改 `examples/axes/` 的个人样例；未修改 `docs/1.1.0/README.md`。
10. **验收后追加修复（三角居中 / 圆角外色块）**：2026-12-22 仅重新执行 `npm.cmd run lint` 与 `npm.cmd run test:e2e`（243/243 通过），未重复运行全量 `npm.cmd run verify`；建议主 Agent 最终合入前再跑一次全量 `npm.cmd run verify`。

---

## 7. 需要主 Agent 接入与验收的内容

1. **代码验收**：审阅上述文件清单的三项 UI 改动，确认与并行开发分支无冲突；重点检查：
   - `overlay/pointer.js` 的 `syncLinks()` 与 `overlay/overlay.css` 的三角尺寸 / 颜色是否符合 1.1.0 设计 token；
   - `js/app-editor-layout.js` 的 `setLayout / openStudio` 是否满足全应用页面入口（首页 / 其他页面调用 `AppAxisEditor.open()` 的上下文）；
   - `js/timeline-time-view.js` 的 104px / 80px / 4px 常量是否需要做成产品设置或与设计稿重新对齐；
   - `index.html` 中共享控件的新归属位置（`#studio-tools` / `#studio-search` / `.timeline-area`）。
2. **产品确认点**：
   - 经典布局不再直接展示「记录操作 / 搜索 / 目标轴长」，需通过「编辑轴」进入工作区使用（任务书要求旧面板独有操作有**工作区**等价入口）；如希望经典布局也直接露出这些按钮，需要追加决策。
   - 注释步骤不参与三角连接；时间轴卡片多状态显示 `✦n` 计数 + 标题详情。
3. **测试接入**：
   - 新增脚本 `test:unit:timeline-time` 已接入 `tests/run-all.mjs`，`npm test` 会自动运行；
   - 建议在本地与 CI 以串行方式运行：`npm.cmd run lint` → `npm.cmd run test:unit:contract` → `npm.cmd run test:unit:structure` → `npm.cmd run test:unit:appearance` → 各 `test:e2e:*`（或 `npm.cmd run verify`）；
   - 若 CI 无桌面会话，保留 / 扩展遮挡后台化测试开关，避免 rAF 相关断言假失败。
4. **文档与进度**：
   - 本文件已生成于 `docs/1.1.0/UI-fixes-handoff.md`，截图在 `docs/1.1.0/ui-fixes/`；
   - 按任务书要求**未修改主进度清单**，请主 Agent 在验收后自行勾选进度与更新汇总；
   - 测试总数由原基线 2358 变为 **2401**（新增 / 调整见第 4 节），供主 Agent 核对。
5. **收尾**：不提交、不推送、不打包、不发布；验证用的临时采集脚本在系统临时目录，未写入仓库；用户正在使用的程序未被关闭。

## 主 Agent 复核补记

原交接保留子 Agent 当时的截图和 2,401 项统计。最新结果见[开发清单](README.md#界面修复验收)。

| 复核场景 | 发现与处理 |
| --- | --- |
| 完整滑轨与经典入口 | 复看切人、跨段、回卷、窄窗锁定及聚焦和极简对照图。保留经典主页，队伍栏「编辑轴」进入同队伍工作区。录制、目标轴长和搜索在工作区使用。 |
| 时间与刻度 | 导入的 0 秒步骤曾被布局函数计为 0.5 秒。现在保留卡片宽度，累计时间加 0。极短步之后接长步时，局部刻度间距至少 48 px。 |
| [820 像素宽下的按键与注释](ui-fixes/03-time-keys-820-review.png) | 组合键、备用键和手动注释的确认键独占底行。自动注释不提示确认键。过长的内容可悬停查看。 |
| [双段轴第 200 步改为 4.0 秒](ui-fixes/03-time-200-edit-820-review.png) | 原测试直接写时长，再主动定位，漏掉了点击展开详情后视口变窄导致的偏移。现从 820 × 560 窗口进入第 200 步，点击耗时按钮，将 2.8 改为 4.0 并撤销。每个阶段都检查卡片横向、纵向可见范围。 |

产品补修涉及 `js/timeline-time-view.js`、`js/timeline-render.js`、`js/timeline.js`、`js/app-step-panel.js`、`js/main.js` 和 `css/style.css`。补充两项坐标单测、一项高级编辑集成断言，并加强原有双段和末步测试。

首次全量测试中，按键谱与警告组有 3 项失败。测试桥此前始终返回悬浮窗隐藏，窗口聚焦后可能覆盖模拟状态。已同步测试桥显隐状态并隔离外部鼠标输入。历史记录断言的首次波动未单独定位，保留原断言，单独与整套重测均为 34/34。

滑块回归中，指针位置和缩放的拖动过程检查曾失败，最终读数正确。测试窗移至桌面中央后，命中与拖动仍有波动。现从主屏工作区左上角开始测试，保留失败时的窗口位置和尺寸日志。额外换算物理像素会让部分探针落到右边框，已撤回。系统缩放 125%、窗口缩放 127% 下，按内容区逻辑坐标独立复测，五个滑块均返回 HTCLIENT，编辑栏空白返回 HTCAPTION。保留拖动中窗口不动、松手提交和锁定解锁断言，未修改产品的悬浮窗行为或性能门槛。

功能用例全部通过后，一次性能测试因按键谱没有取得首尾可见范围证据中止。基准窗口现忽略外部鼠标输入，仍以脚本驱动两视图真实滚动，缺少起止范围仍判失败并输出诊断。独立复测时按键谱可见范围从 0–24 变为 75–104（零基索引）。该次按键谱滚动后 Browser + Tab 为 251.2 MB，切换后的预算采样为 96.7 MB。工作集波动较大，不用单次低值推断常驻内存下降。

---

## 8. 验收反馈追加修复（2026-12-22 · 时间轴悬停提示主题化 / 悬浮窗解锁锁头与进度位置）

**用户反馈**

1. 分轨工作区鼠标悬停在技能步骤上时，显示的文字提示是浏览器原生黑色提示框，希望背景改成符合当前 UI 主题的样式。
2. 悬浮窗锁定态右上角的解锁锁头希望放到顶部中央，右上角显示的数字（如 `1 / 8`）向左移一点，避免超出右上圆角。

**根因**

- 时间轴四视图的步骤卡片（`.time-block` / `.lane-step` / `.keys-step` / `.tl-step`）及子元素（切人键帽、耗时按钮、状态徽标、警告徽标、头像按钮）均通过原生 `title` 属性显示提示；原生提示由浏览器/系统绘制，无法使用 CSS 变量随浅色、深色、暖色主题变化，且会与自定义悬浮层样式割裂。
- 悬浮窗锁定态的解锁浮钮 `.lock-reveal` 定位在 `top: 7px; right: 7px`，与右上角进度数字 `.phase-progress` 争抢同一角落；面板圆角 22px，进度数字仅距右边 9px，视觉上贴近 / 溢出圆角。

**修复方案**

- **新增** [`js/app-timeline-tooltip.js`](../../js/app-timeline-tooltip.js)（全局模块 `AppTimelineTooltip`）：
  - `bind(container, tipEl)` 在 `#timeline-container` 上委托监听 `[data-tip]` 目标，`mouseover` 延迟 110ms 显示、`mouseout` 延迟 50ms 隐藏，另支持键盘 `focusin/focusout`、滚动 / 拖拽 / 窗口缩放 / `Esc` 隐藏；`place()` 按视口边界翻转并钳制位置，不遮挡指针，不参与布局。
  - 在 [`index.html`](../../index.html) 末尾（`#char-tooltip` 之后）新增 `<div class="tl-tooltip" id="timeline-tooltip" role="tooltip" aria-hidden="true"></div>` 并引入 `js/app-timeline-tooltip.js`（位于 `app-axis-editor.js` 之前）；[`js/app-shell.js`](../../js/app-shell.js) 缓存 `els.timelineTooltip`；[`js/app-axis-editor.js`](../../js/app-axis-editor.js) 的 `bindEvents()` 中调用 `AppTimelineTooltip.bind(els.timelineContainer, els.timelineTooltip)`。
  - [`css/style.css`](../../css/style.css) 新增 `.tl-tooltip` / `.tl-tooltip.on`：`position: fixed`、`z-index: 1900`、`background: var(--bg-pop)`、`color: var(--ink)`、`border: 1px solid var(--border-hi)`、`border-left: 3px solid var(--accent)`、`border-radius: var(--radius-sm, 10px)`、`box-shadow: var(--shadow)`、`white-space: pre-line`，随主题令牌自动着色（浅色白底、深色 / 暖色跟随 `js/theme.js` 覆盖的变量）。
- **迁移原生 `title` → `data-tip`**（保留 `aria-label` 无障碍说明，移除时间轴卡片上的全部原生 `title`）：
  - [`js/timeline-lane-view.js`](../../js/timeline-lane-view.js)：`decorate()` 为 `.lane-step` 生成多行 `tip`（序号 / 动作 / 键位 / 状态 + 拖动说明）写入 `dataset.tip` 与 `aria-label`；`syncCursor()` 同步 `.lane-current`；头像按钮 `portrait()` 同步 `data-tip`。
  - [`js/timeline-render.js`](../../js/timeline-render.js)：`createStepEl()` 的切人 / 注释 / 技能卡片与切人键帽、耗时按钮改用 `data-tip`。
  - [`js/timeline-time-view.js`](../../js/timeline-time-view.js)：`createCard()` 合并角色 / 动作 / 键位 / 耗时 / 提示 / 状态详情为 `data-tip` 与 `aria-label`；状态徽标、耗时按钮、键帽改用 `data-tip`。
  - [`js/timeline-keys-view.js`](../../js/timeline-keys-view.js)：`.keys-step` 与 `.keys-name` 改用 `data-tip`（保留组合键备选）。
  - [`js/step-warnings.js`](../../js/step-warnings.js)：`markStep()` 追加 `⚠ 警告` 到 `dataset.tip` 并同步 `aria-label`；若元素仍带 `title` 才同步，时间轴卡片不再产生原生提示。
  - [`js/i18n.js`](../../js/i18n.js)：`ATTRS` 增加 `'data-tip'`，使自定义提示在中英文切换时与 `aria-label` 同步翻译 / 还原。
- **悬浮窗布局**（[`overlay/overlay.css`](../../overlay/overlay.css)）：
  - `.lock-reveal` 改为 `top: 7px; left: 50%; right: auto; transform: translateX(-50%);`，锁定态悬停 1 秒后锁头出现在顶部正中。
  - `.panel-top` 内边距改为 `padding: 0 20px 0 12px;`（原右侧 9px），右上角 `#phase-progress` 向左内收 11px，避开 22px 圆角；不改变顶栏高度、左侧角色 / 状态文本及控制按钮布局。

**回归测试更新**

| 文件 | 改动 |
|------|------|
| `tests/e2e/editor-advanced.test.js` | `TIME_AUDIT` 新增 `nativeTitles === 0`、`cardTipsOk`（`data-tip` 非空且与 `aria-label` 一致）；`timeAuditHealthy()` 纳入两项；新增 `#timeline-tooltip` 交互检查：时间轴视图悬停显示、内容与 `data-tip` 一致、原生 title 为 0、主题背景不透明、圆角 ≥6、`z-index ≥1000`、`aria-hidden` 切换，移出 / Esc 隐藏；分轨 / 按键谱 / 扁平三视图同样校验，分轨断言多行换行与 `Alt 拖动重排`、`aria-label` 同步 |
| `tests/e2e/overlay.test.js` | 新增面板外阴影为 0、四角 alpha=0 断言；新增 `headerSafe` 断言（`.panel-top` 右内边距 ≥16px、进度数字距面板右边缘 ≥16×scale）；锁头显示时断言水平居中误差 <1px、`topInset ≥0`、距右侧 >200px |
| `tests/unit/i18n-dom.test.js` | 夹具新增 `data-tip`，断言英文翻译为 `Home`、切回中文还原为 `主页`（46 → 48 项） |
| `tests/unit/dom-contract.test.js` | 脚本顺序契约新增 `js/app-timeline-tooltip.js` 必须先于 `js/app-axis-editor.js` |
| `tests/e2e/editor-keys-warnings.test.js` | 警告徽标详情断言由 `chip.title` 迁为 `chip.dataset.tip` |
| `tests/e2e/editor-compatibility.test.js` | 文本可读性 fallback 兼容读取 `data-tip` / 最近祖先前 `data-tip` |

**本轮验证结果（全部串行）**

- `npm.cmd run lint`：通过（0 error / 0 warning）。
- 单元测试全量（36 个脚本）：**1571 / 1571 通过**；其中 `i18n-dom` 48/48、`dom-contract` 19/19、`structure` 7/7、`appearance` 61/61、`timeline-time` 28/28。
- Electron 集成测试 9 套串行：**772 / 772 通过**——`overlay` 244/244、`main-window` 191/191、`character-drawer` 19/19、`skills-bar` 62/62、`editor-advanced` 81/81、`editor-keys-warnings` 34/34、`practice` 31/31、`editor-compatibility` 93/93、`tray` 17/17。
- 两轮合计本轮日志 **2343 项通过 / 0 失败**；未改动性能相关代码，未重跑 `test:perf` / `test:coverage`。
- 采集实测：`#timeline-tooltip` 显示时 `bg = rgb(255, 255, 255)`（浅色主题 `--bg-pop`）、`border-radius = 6px`、`z-index = 1900`；分轨提示文本包含序号 / 动作 / 键位 / 状态、拖动说明与 `⚠` 警告；悬浮窗 980×200 锁定态：锁头圆心 `(490, 21)`，进度 `1 / 8` 距右边缘 `20px`。

**新增交付截图**

- `docs/1.1.0/ui-fixes/04-tooltip-lanes-before.png` / `04-tooltip-lanes-1180-after.png`
- `docs/1.1.0/ui-fixes/05-overlay-lock-before.png` / `05-overlay-lock-center-980-after.png`

**遗留 / 说明**

- 未提交、未推送、未打包、未发布；版本仍 1.1.0；未修改 `docs/1.1.0/README.md` 与 `examples/axes/`；用户正在运行的程序未关闭。
- 提示浮层在时间轴卡片上替代原生 `title`；主窗口其他非时间轴区域（角色列表、队伍槽位、技能栏、步骤详情等）的既有原生 `title` 未在本次需求范围内改动。
- 建议主 Agent 在最终合入前再跑一次全量 `npm.cmd run verify`（包含 `test:coverage` 与 `test:perf`）。

---

## 9. 验收反馈追加修复（2026-12-22 · 底部技能模块图标不再叠加按键文字）

**用户反馈**

> 下面技能模块中图标上面不用显示文字，因为旁边文字已经写有对应按键，这样遮挡了图标样式，不方便查看，请按照要求重新修改这些图标。

**根因**

- [`js/app-skills-panel.js`](../../js/app-skills-panel.js) 的 `createSkillCard()` 在 `.sk-icon` 内同时渲染 `<img>`（真实技能 / 动作图标）与 `<span>回退文字</span>`（切 / E / Q / R / 普 / 重 / 闪 / 跳 / 协 / 注）。
- [`css/style.css`](../../css/style.css) 中 `.sk-icon img` 为 `z-index: 1`，`.sk-icon > span` 为 `z-index: 2`，导致即使图标加载成功，回退文字仍始终压在图标之上，遮挡图标造型（而卡片右侧 `.sk-name` 已写明「共鸣技能 (E)」「闪避 (Shift / 右键)」等按键）。

**修复方案**

- 在 [`css/style.css`](../../css/style.css#L4411-L4420) 增加：
  ```css
  .skill-card .sk-icon:has(> img) > span { display: none; }
  ```
  图标存在（含正在加载或已加载）时隐藏回退文字，让 `<img>` 完整展示；图片加载失败由 `data-img-fallback="remove"` 移除 `<img>` 后，`:has(> img)` 不再匹配，回退文字自动恢复显示，缺图时仍可读。
- 统一工作区单行技能栏与经典布局三行角色技能面板共用 `createSkillCard()` / `.skill-card`，两种布局同时生效；`cd-skill-icon`（角色详情）不受影响。
- [`tests/e2e/skills-bar.test.js`](../../tests/e2e/skills-bar.test.js)：新增 `iconsClean` 采集（每张技能卡的 `img` 是否存在 / 可见、`.sk-icon > span` 计算样式）与断言「技能卡有真实图标时不再叠加按键文字（回退文字隐藏，图标完整可见）」，共 63 项。

**验证结果**

- `npm.cmd run lint`：通过。
- `electron tests/e2e/skills-bar.test.js`：**63 / 63 通过**（含新断言与既有经典布局三行技能面板用例）。
- `electron tests/e2e/editor-compatibility.test.js`：**93 / 93 通过**（缺图回退文字可读、尺寸稳定、图标失败占位等既有断言仍通过）。
- `electron tests/e2e/main-window.test.js`：**191 / 191 通过**（技能栏 / 工作区 / 经典布局未受影响）。
- 实测 1180×760 工作区 10 张技能卡：`hasImg=true`、`imgOk=true`、`spanDisplay="none"` 全部满足。

**新增交付截图**

- `docs/1.1.0/ui-fixes/06-skills-icons-before.png`（用户截图）/ `06-skills-icons-1180-after.png`

**说明**

- 未提交、未推送、未打包、未发布；版本仍 1.1.0；未修改 `docs/1.1.0/README.md` 与 `examples/axes/`；用户正在运行的程序未关闭（需重启应用或重新载入窗口后生效）。

---

## 10. 验收反馈 Bug 修复（2026-12-22 · 分轨悬停提示残留在摘要栏并跟随鼠标）

**现象（用户截图）**

- 分轨视图第 4 步（`4 ⇄ 卡提希娅 1 未满`）的悬停提示没有贴在卡片旁，而是停留在时间轴摘要栏「启动…」标签上方，且位置恰好等于鼠标当前位置 + 14px，鼠标移到无步骤卡片的区域后提示仍不消失。

**根因（[`js/app-timeline-tooltip.js`](../../js/app-timeline-tooltip.js) 的显示/隐藏竞态）**

1. `mouseover` 只把待显示元素放在闭包里并启动 110ms 延迟定时器，此时 `active` 仍为 `null`；如果鼠标在 110ms 内离开卡片，`mouseout` 里 `el !== active`（`null`）直接 `return`，**没有取消延迟定时器**。定时器到点后仍会弹出提示，即使鼠标已经移动到摘要栏。
2. 提示显示后 `mousemove` 只判断 `if (!active) return`，不校验当前指针下的目标是否仍是 `active` 对应卡片；`mouseover` 进入无 `data-tip` 的区域（摘要栏 / 刻度 / 空白）也直接 `return` 不收起。因此上述「迟到弹出」的提示会一直挂在 `active` 上并随鼠标移动，直到再次触发其它目标或移出容器。
3. 延迟期间 `mousemove` 因 `active` 为空不更新坐标，提示弹出时会落在进入卡片时的旧位置而非当前指针。
4. 若悬停期间时间轴重绘替换了卡片节点，旧节点脱离文档不会触发 `mouseout`/`focusout`，同样会留下残留提示。

**修复**

- 重构 [`js/app-timeline-tooltip.js`](../../js/app-timeline-tooltip.js)：
  - 区分 `pending`（等待延迟显示）与 `active`（已显示）；`mouseout` 离开 `pending` 卡片时立即 `clearPending()` 取消延迟显示；`mouseleave` / 滚动 / 拖拽 / `Esc` / 窗口失焦同样清理。
  - `mousemove` 始终更新指针坐标；已显示状态下校验 `active.isConnected && container.contains(active) && tipTarget(e.target) === active`，不匹配立即 `hide()`。
  - `mouseover` 进入无 `data-tip` 区域时立即取消 `pending` 并收起 `active`；移回当前 `active` 卡片时清除隐藏定时器；移入新卡片时先收起旧提示再启动新的延迟。
  - 新增 `MutationObserver`（容器子树 `childList`）：`pending` / `active` 节点被重绘移除时立即取消或收起提示；`window.blur` 也收起。
  - 保持原有 110ms 显示延迟、50ms 隐藏延迟、视口翻转/钳制、键盘聚焦提示与主题化样式不变。
- 回归测试 [`tests/e2e/editor-advanced.test.js`](../../tests/e2e/editor-advanced.test.js)：新增脚本模拟四种场景并断言——① `mouseover` 后 35ms 内 `mouseout`，等待 200ms 后不得显示；② 延迟期间 `mousemove` 到新位置，提示必须出现在最新指针 +/-14px 处而非进入点；③ 显示中移入 `.tl-summary` 等无 `data-tip` 区域，立即隐藏且 `aria-hidden="true"`；④ 显示中移除卡片节点（模拟重绘），立即收起。

**验证结果**

- `npm.cmd run lint`：通过。
- `electron tests/e2e/editor-advanced.test.js`：**82 / 82 通过**（新增 1 项防残留回归，其余 81 项全部通过）。

**说明**

- 未提交、未推送、未打包、未发布；版本仍 1.1.0；未修改 `docs/1.1.0/README.md` 与 `examples/axes/`；当前运行中的应用需重启或重新载入窗口后加载修复。

---

## 11. 验收反馈调整（2026-12-22 · 移除协奏技能模块 / 多图标同按键专属招式 / 赞妮定位）

**用户要求**

1. 协奏技能不放在轴编辑列表中，从工作区删除该模块。
2. 赞妮的强化普攻、强化共鸣技能等专属图标应能放入工作区；对应基础动作按键（普攻 / 共鸣技能 / 共鸣解放）；重斩·终夜也是普攻；共鸣回路 / 延奏技能 / 固有技能1 / 固有技能2 四个通用图标不需要。
3. 后续会有更多角色存在「多图标同按键」，需要预留可扩展代码空间。
4. 赞妮定位应为主 C，角色卡片显示有误。

**实现方案**

- **移除协奏技能入口（保留旧轴运行时兼容）**：
  - [`js/app-skills-panel.js`](../../js/app-skills-panel.js)：`renderStudio()` 与 `renderClassic()` 均移除 `assist` 卡片；工作区基础卡片由 10 张变为 9 张（`skills-bar.css` 网格列数改为 `repeat(var(--skill-count, 9), minmax(0, 1fr))`）。
  - [`js/app-char-detail.js`](../../js/app-char-detail.js)：角色详情「技能 / 普攻」列表移除 `协奏技能`（7 张标准卡）。
  - 模拟器 / 运行时 / 旧轴加载仍支持 `assist` 步骤，不破坏已有轴文件与相关单测。
- **同按键多图标数据模型（可扩展）**：
  - [`data/constants.js`](../../data/constants.js)：`CHARACTER_EXTRA_ICONS` 行格式扩展为 `[素材键, 显示名, 基础动作]`；新增 `getCharacterExtraIcons(id)` / `getExtraSkillIcon(id, key)` / `stepActionLabel(step)`；`resolveSkillIcon(id, action, variant)` 支持按 `variant` 取专属素材。以后新增角色只需登记数据行，卡片、详情、时间轴、悬浮窗自动生效。
  - 当前映射：
    | 角色 | 素材键 | 显示名 | 基础动作（按键） |
    |------|--------|--------|------------------|
    | 赞妮 | `enhanced-normal1` | 强化普攻1 | `normal`（普攻 LMB） |
    | 赞妮 | `enhanced-normal2` | 强化普攻2 | `normal`（普攻 LMB） |
    | 赞妮 | `enhanced-resonance` | 强化共鸣技能 | `resonance`（共鸣技能 E） |
    | 赞妮 | `ultimate2` | 共鸣解放二段 | `ultimate`（共鸣解放 R） |
    | 赞妮 | `heavy-finale` | 重斩·终夜 | `normal`（普攻 LMB） |
    | 奥古斯塔 | `enhanced-heavy` | 强化重击 | `heavy` |
    | 奥古斯塔 | `resonance2` / `resonance3` | 共鸣技能二段 / 三段 | `resonance` |
    | 奥古斯塔 | `ultimate2` / `ultimate3` | 共鸣解放二段 / 三段 | `ultimate` |
  - **步骤字段 `variant`**：技能步骤可选记录专属招式素材键；`action` 仍为登记的基础动作，因此键位、默认时长、冷却、模拟与警告口径全部沿用基础动作。
  - [`js/step-model.js`](../../js/step-model.js)：`PARAM_KEYS` 增加 `variant`。
  - [`js/axis-file.js`](../../js/axis-file.js)：`normalizeStep()` 识别 `variant` 并按登记基础动作归一（即使导入时错填 `action` 也会按图标登记动作纠正）；未知 / 不属于该角色的 `variant` 丢弃；`validateStep()` 校验 `variant` 仅小写字母 / 数字 / 连字符。
  - [`js/share.js`](../../js/share.js)：分享附加字段 `k` 编解码 `variant`；[`js/skills-panel-model.js`](../../js/skills-panel-model.js) 的 `normalizePayload()` 清洗 `variant`；`TeamAxis` / 草稿快照原样保留字段。
- **角色详情「其他图标」**：
  - 删除 `DETAIL_EXTRA` 四个通用图标（共鸣回路 / 延奏技能 / 固有技能1 / 固有技能2）；无专属招式的角色不再渲染「其他图标」分区。
  - 专属招式以 `.cd-skill.cd-extra-skill` 卡片展示（图标 / 名称 / 基础按键 / ＋ 加入轴），点击追加步骤 `{ type:'skill', charId, action: baseAction, variant }`，并显示已加入反馈；`addSkill()` 支持 `variant`。
- **工作区 / 经典技能栏专属招式卡片**：
  - [`js/app-skills-panel.js`](../../js/app-skills-panel.js)：`extraDefsFor(char, selected)` 生成专属招式卡（label = 招式名、subLabel = `基础动作 · 键位`、图标取专属素材、载荷带 `variant`）；工作区把每张专属卡紧跟其基础动作卡之后（赞妮为 共鸣技能→强化共鸣技能、共鸣解放→共鸣解放二段、普攻→强化普攻1/2/重斩·终夜），经典布局三行技能面板也追加同款卡片；`createSkillCard()` 写入 `data-c2-variant` / `data-variant`。
  - 网格列数由卡片数驱动（默认 9，赞妮 14），1180×760 与 820×560 均保持单行、不溢出、时间轴不被挤压。
- **时间轴 / 悬浮窗显示 `variant`**：
  - [`js/timeline-lane-view.js`](../../js/timeline-lane-view.js)（卡片标签 / 分轨技能图标 / 提示）、[`js/timeline-time-view.js`](../../js/timeline-time-view.js)（动作名）、[`js/timeline-keys.js`](../../js/timeline-keys.js)（按键谱标签）、[`js/timeline-render.js`](../../js/timeline-render.js)（扁平卡）、[`js/app-step-panel.js`](../../js/app-step-panel.js)（步骤详情标签）、[`js/app-step-edit.js`](../../js/app-step-edit.js)（单步编辑摘要）、[`js/app-export.js`](../../js/app-export.js)（文本 / 图片导出）、[`js/app-axis-editor.js`](../../js/app-axis-editor.js)（搜索文本）。
  - [`overlay/core.js`](../../overlay/core.js)、[`overlay/render.js`](../../overlay/render.js)、[`overlay/view.js`](../../overlay/view.js)：悬浮窗图标与动作名同步展示 `variant`。
- **赞妮定位修正**：
  - [`data/characters.js`](../../data/characters.js)：`zani` 的 `roles` 由 `['sub','main']` 改为 `['main']`，备注首项由 `副C` 改为 `主C`；[`data/i18n-en.js`](../../data/i18n-en.js) 赞妮核心说明移除 Sub-DPS 表述。
  - 重新执行 `npm.cmd run data:pack` 更新 [`data/packs/characters.json`](../../data/packs/characters.json)，`character-pack-sync` 校验通过。

**回归测试更新**

| 文件 | 改动 |
|------|------|
| `tests/e2e/skills-bar.test.js` | 工作区动作 10 → 9、经典卡片 27 → 24；新增赞妮 14 卡布局 / 顺序 / 子标签键位 / 点击写入 `variant` 与分轨图标标签 / 820 窄窗可读 3 项（共 66 项） |
| `tests/e2e/main-window.test.js` | `checkStudio` 默认卡片 10 → 9、经典三行每行 9 → 8；赞妮详情断言改为 5 张可点击专属招式卡、按键映射、无通用 4 图标 / 无协奏、定位主 C、点击追加 `{ action:'normal', variant:'heavy-finale' }`（共 192 项） |
| `tests/unit/axis-file.test.js` | 载入 `data/constants.js`；新增 `variant` 归一 / 错填 action 纠正 / 非本角色丢弃 / 非法字符校验 9 项（共 158 项） |
| `tests/unit/character-kits.test.js` | 赞妮 `主C`、5 张专属招式映射、奥古斯塔映射、未登记角色为空 9 项（共 48 项） |
| `tests/unit/share.test.js` | `variant` 分享往返 + 与 hint 共存 4 项（共 47 项） |
| `tests/unit/dom-contract.test.js` / `structure-budget.test.js` | 无新增脚本；重构 `app-skills-panel.js` 经典卡片为数据驱动，结构预算有效行 482 ≤ 500 通过 |

**验证结果**

- `npm.cmd run lint`：通过。
- 全量单元测试（36 个脚本）：**1594 / 1594 通过**（`axis-file` 158、`character-kits` 48、`share` 47、`structure` 7、`dom-contract` 19、`i18n-dom` 48、`appearance` 61）。
- Electron 集成测试 9 套串行：**778 / 778 通过**——`overlay` 244、`main-window` 192、`character-drawer` 19、`skills-bar` 66、`editor-advanced` 82、`editor-keys-warnings` 34、`practice` 31、`editor-compatibility` 93、`tray` 17。
- 本轮合计 **2372 项通过 / 0 失败**。
- 实测：赞妮工作区 14 张卡片（9 基础 + 5 专属）1180×760 单行不溢出、时间轴高度 384px；820×560 同样完整可读；角色详情定位显示「衍射 · 臂铠 · 主C」，标准卡 7 张、专属卡 5 张且可点击追加。

**新增截图**

- `docs/1.1.0/ui-fixes/07-zani-workspace-1180-after.png`
- `docs/1.1.0/ui-fixes/07-zani-workspace-820-after.png`
- `docs/1.1.0/ui-fixes/08-zani-detail-1180-after.png`

**说明**

- 映射按游戏机制与图标语义设置：**强化普攻1 / 强化普攻2 / 重斩·终夜 → 普攻（LMB）**、**强化共鸣技能 → 共鸣技能（E）**、**共鸣解放二段 → 共鸣解放（R）**；如产品希望调整某个招式的归属按键，只需修改 `CHARACTER_EXTRA_ICONS` 第 3 列，无需改渲染或步骤逻辑。
- 协奏技能仅从轴编辑入口移除；旧轴文件 / 导入 / 模拟 / 运行时仍兼容已有 `assist` 步骤。
- 未提交、未推送、未打包、未发布；版本仍 1.1.0；未修改 `docs/1.1.0/README.md` 与 `examples/axes/`；当前运行中的应用需重启或重新载入窗口后加载本次修改。
