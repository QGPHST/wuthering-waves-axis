# WWAxis 1.1.0 · G1 兼容与体验验收交接记录

> 主 Agent 已在 `package.json` 增加 `npm.cmd run test:e2e:compatibility`，并在 `tests/run-all.mjs` 将 G1 排在跟练联测之后串行运行。最终全量验证结果见[开发清单](README.md)。下文独立测试读数保留交接时的记录。版本号保持 `1.0.3`，未提交、推送、打包或发布，未触碰个人样例，G2 旧布局核对尚未开始。

主 Agent 复核截图时发现，按键谱的箭头与通用步骤编号共用 `::after`，套用了编号的 16 px 方形背景。现已在 `css/timeline-keys.css` 清除背景并让尺寸适配箭头。英文分组步数改用 `1 step` 和 `{n} steps` 两条完整译文，避免单字“步”被角色数据词典译成“Step”。原有 54 组矩阵同时检查箭头位置、背景和分组步数，测试总数仍为 93 项。

## 完成情况

- **兼容矩阵**：自动化覆盖 **54 / 54 组基础组合**（820×560、1180×760、1920×1080 × 100% / 125% / 150% 显示缩放 × 简体中文 / English × 浅色 `mist` / 深色 `midnight` / 自定义 `#e8a45c + #3b2f9e`），每组分别验证 **三人分轨 + 按键谱**（共 108 个视图状态）。每组实测并记录 `innerWidth`、`innerHeight`、`devicePixelRatio`、`visualViewport.scale`、`document.documentElement.lang`、`I18n.getLang()`、主题模式 / 预设 / CSS 变量、`Timeline.getViewMode()`；全部通过。测试输出保留 54 行实际视口 / DPR / 视图记录。
- **显示缩放与页面缩放区分**：矩阵用 Electron CDP `Emulation.setDeviceMetricsOverride` 固定 CSS 视口、改变 `deviceScaleFactor`（100/125/150%），确认 CSS 视口不变而 `devicePixelRatio` 生效；另测页面缩放 125%（`webContents.setZoomFactor(1.25)`），确认 CSS 视口同时缩小约 20% 且 DPR 叠加至 1.25，证明两类缩放口径不同。**属于 Electron/CDP 设备模拟，不是物理多屏实测。**
- **每组视图检查**：顶栏拖动区域（`-webkit-app-region: drag`）与最小化 / 最大化 / 关闭按钮（命中 + `no-drag`）；编队、队伍菜单（5 项）、文件菜单（9 项，含轴库 / 保存队伍轴）、保存、录制、目标轴长、搜索、启动 / 循环分段、分轨 / 按键谱切换、步骤详情、角色列表、＋切人 / ＋注释、跟练预览、显示悬浮窗 / 悬浮设置；三步头像与 10 步步骤全部位于容器可视范围且真实命中；摘要警告入口；第 8 步点击选中（`8 / 10`、按键 `E`、角色 / 动作随语言）；编辑条 6 个控件；底部技能栏全部卡片位于面板与视口内可点；文本溢出时 title / 父级 title 提供完整内容（含英文切人卡标题）；主题正文 / 次要文字 / 强调色按钮对比度门槛。
- **交互体验**：完成通用样例（椿 E 第 8 步）选区 / 历史 / 草稿 / 悬浮窗检查、插入 E → 冷却警告定位第 9 步 → 撤销；通过设置页语言下拉往返中英文并核对动态提示 / 步号 / 按钮 / 标题 / 警告文案 / 角色详情弹窗 / 编队抽屉；键盘焦点可见、Tab / Shift+Tab、输入法确认、Delete / Backspace / Ctrl+Z 不误改轴、Esc 分层（搜索 → 多选；菜单 → 多选；抽屉搜索 → 抽屉；弹窗 → 抽屉）；时长输入 Enter / Esc；抽屉与弹窗焦点进入 / Tab 循环 / 关闭回焦；右键菜单；跟练预览当前键 + 后续 3 键 / 长按与提示 / 空格暂停继续 / 切换视图 / Esc 恢复选区与控件；缺图占位与缺角色包；经典布局往返与旧全屏编辑面板。
- **200 步长轴**：三人分轨与按键谱分别从首步定位第 200 步（警告、搜索末步标记、跨段同名动作依次 `startup:0 → loop:198 → loop:199`、切换视图后定位、预览跟随回退后 Esc 退出），核对段名 / 原始索引 / 无重复卡片 / 无空白 / 滚动位置恢复；分轨清理搜索后恢复虚拟渲染（挂载 < 200），按键谱保持 200 张唯一卡片。
- **性能**：`tests/perf/measure.js` 分别实测 200 步三人分轨横向滚动与按键谱纵向滚动；`budget.mjs` 保持原预算并分别判定两视图。最近一次本地复测（`$env:CI` 清空、本地严格门槛）：热首屏 **52 ms**，分轨 **240.1 fps**，按键谱 **239.1 fps**，Browser + Tab 工作集合计 **239.7 MB**（门槛分别为 <700 ms、≥55 fps/视图、<250 MB）；报告保留原有字段（`fps` 仍为分轨帧率以兼容旧读数），新增 `views.lanes / views.keys`、滚动距离、可见步骤范围等证据字段与 `memoryStages`。原始预算未放宽。

## 发现并修复的问题

| # | 问题与复现 | 影响 | 修复 |
| --- | --- | --- | --- |
| 1 | **820×560 英文动作栏换行挤压分轨末行**。英文角色名变长后队伍槽位把动作栏挤成两行（高 87px），时间轴容器被压到 158px，守岸人所在第三行 3 个步骤被裁切且点击命中落到编辑条。 | 小窗口英文无法看全 / 点击三人分轨末行。 | `css/style.css` 在 `max-width: 980px` 的 studio 范围固定队伍区 `flex: 0 1 370px; min-width: 0`，队伍栏与槽位 `nowrap`，目标轴长输入宽度 48px，动作栏保持单行（51px）；820×560 英文三行全部可见可点，槽位全名仍在 title 中。 |
| 2 | **英文切人技能卡 title 中英混合**。1180×760 英文 `Switch key 1 · Character switch` 被省略时，卡片 title 为 `Switch to Camellya · 切人键 1 · Character switch`，无法从 title 读到完整的英文副标题。 | 可省略的长文字无法查看完整英文内容。 | `js/i18n-rules.js` 在通用 `切换到 (.+)` 规则前新增 `切换到 (.+) · 切人键 (\d+) · 角色切换` → `Switch to … · Switch key … · Character switch`；矩阵测试核对所有省略元素 title 包含完整文本。 |
| 3 | **按键谱步骤不能用键盘聚焦 / 激活**。Tab 顺序跳不到 `.keys-step`，无 `:focus-visible` 反馈，无法用 Enter / 空格选中步骤。 | 键盘可操作性与焦点可见性缺失。 | `js/timeline-keys-view.js` 为按键谱步骤补 `tabindex=0`、`role=button`、Enter / 空格点击；`css/timeline-keys.css` 增加 `:focus-visible` 2px 强调色轮廓。新增回归断言（焦点轮廓 + Enter 选中第 6 步）。 |
| 4 | **时长输入框 Enter / Esc 后焦点掉到 body**。提交或取消后无法继续键盘操作步骤。 | 编辑焦点中断。 | `js/app-step-edit.js` 在 Enter / Esc 完成并失焦后，把焦点还给当前 `.tl-step` 卡片（重渲染后按段 + 索引重新查询），卡片显示焦点环。 |
| 5 | **弹窗 / 通用输入框焦点管理缺失**。打开角色详情等弹窗后焦点留在背景入口，Tab 在背景与弹窗间乱走；`AppShell.promptDialog` 按 Esc 后焦点落到 `BODY`。 | 弹窗键盘操作与关闭后回焦不符合预期。 | `js/app-dialogs.js` 维护弹窗栈：打开时记录触发入口并自动聚焦（优先 `[autofocus]` / `.modal-close` / 首个可聚焦控件），Tab / Shift+Tab 限制在顶层弹窗内循环，关闭时若焦点在弹窗内或 body 则还给触发入口；`js/app-shell.js` 的 `openModal / closeModal` 统一委托给该实现。回归覆盖抽屉内角色详情弹窗 Esc 只关一层、焦点回抽屉再回编队入口、通用输入弹窗 Tab 循环与 Esc 回原入口。 |
| 6 | **按键谱 200 步与反复切换视图内存超出本地 250 MB 门槛**。旧性能脚本只测分轨；接入按键谱后测得 Browser + Tab 约 253–256 MB（>250），且反复切换视图重建 200 张卡片使渲染进程工作集持续上升。 | 双视图长轴内存不达标 / 切换视图抖动。 | 在不动 E1 语义与测试断言（仍保留 200 个 `.keys-step`）的前提下：① 按键谱卡片复用编辑条，不再生成隐藏 `.step-dur` 按钮（-200 按钮 / 文本）；② 步骤间箭头改由 CSS 相邻兄弟伪元素绘制（-160 元素）；③ 单键不再套 `.keys-keycaps` 包装（仅多键保留）；④ 角色轨改 CSS Grid 并合并初始化 / 头部包装节点，名称保留完整 title；⑤ `TimelineKeysView` 新增视图切换 DOM 复用缓存，按「数据 + 当前段 + 队伍 / 角色包 / 语言 / 搜索词 / 键位版本」签名校验，仅在无变化切换时复用，数据 / 语言 / 键位 / 搜索变化自动重建并刷新选中 / 当前 / 搜索类名；⑥ `js/app-settings-input.js` 暴露 `getKeymapVersion()` 供缓存签名校验；⑦ `tests/perf/measure.js` 各阶段与每轮切换后统一 GC 并等待渲染进程回收临时页，输出分阶段与切换前后 DOM / 节点证据。最终本地 239.7 MB（热首屏后 221.1、分轨后 232.2、按键谱后 243.5、反复切换后 239.7），切换 4 轮后 DOM 2918 → 2918、时间轴节点 931 → 931、容器子节点 2 → 2。 |

> 说明：矩阵还暴露并确认过一处测试口径问题（警告面板在非激活标签时不重建，切到警告页后再读取英文文案）；属于测试读取时机，不是产品回归。`css/timeline-keys.css` 曾尝试 `content-visibility: auto`，因长轴滚动中触发额外布局抖动与内存尖峰已移除，改为上述 DOM 精简 + 复用缓存。

## 改动文件

仅列出 G1 本轮新增 / 修改，未覆盖 A1–F2 既有成果：

| 文件 | 改动 |
| --- | --- |
| `tests/e2e/editor-compatibility.test.js`（新） | 独立 G1 集成测试 93 项：54 组矩阵 × 两视图、页面缩放区分、常用操作、语言往返、键盘 / 输入法 / Esc、跟练预览、缺图与缺包、经典布局、200 步长轴双视图、代表性截图输出（`G1_SCREENSHOT_DIR`）。使用临时 userData / 独立存档 / 通用样例，`preload` 每次加载清空并重置种子数据。 |
| `tests/perf/measure.js` | 双视图独立滚动测量（分轨横向 / 按键谱纵向），校验视图可见、容器溢出、真实滚动、可见步骤范围变化、200 步；输出帧率 / 帧数 / 滚动距离 / 可见范围 / DOM 节点证据；进程内存分阶段快照 + 4 轮视图切换统计；保留旧报告字段。 |
| `tests/perf/budget.mjs` | 保留原有首屏 / 帧率 / 内存预算并分别判定分轨与按键谱；增加两视图真实滚动证据检查与分阶段内存 / 切换节点打印；`fps` 旧字段仍为分轨帧率。 |
| `css/style.css` | 820×560 英文工作区单行动作栏 / 可收缩队伍槽位（`max-width: 980px` 作用域，仅 studio）。 |
| `css/timeline-keys.css` | 按键谱角色轨 Grid、完整角色名、CSS 箭头、多备选键键帽布局、步骤 `:focus-visible`、紧凑媒体查询同步；移除隐藏耗时按钮样式依赖。 |
| `js/timeline-keys-view.js` | 键盘可操作 / 可聚焦、无内容丢失的 DOM 精简、角色名 title、视图切换 DOM 复用缓存（带签名与恢复时选中 / 当前 / 搜索状态同步）。 |
| `js/timeline-render.js` | 按键谱卡片跳过隐藏 `.step-dur` 按钮（分轨 / 扁平 / 时间轴保持原行为）。 |
| `js/app-dialogs.js` | 弹窗栈、打开聚焦、Tab 焦点循环、关闭回焦；导出 `openModal / closeModal`。 |
| `js/app-shell.js` | `openModal / closeModal` 统一委托 `AppDialogs`，保持角色详情关闭清理逻辑。 |
| `js/app-step-edit.js` | Enter / Esc 提交或取消后焦点回到当前步骤卡。 |
| `js/app-settings-input.js` | 新增 `keymapVersion` 与 `getKeymapVersion()`，在读取 / 修改 / 恢复默认键位时递增。 |
| `js/i18n-rules.js` | 英文切换卡标题完整翻译规则。 |
| `docs/1.1.0/g1-*.png`（9 张，新） | G1 代表性截图，见下。 |
| `docs/1.1.0/G1-handoff.md`（新） | 本交接记录。 |

**未改动**：`package.json`、`tests/run-all.mjs`、`docs/1.1.0/README.md` 进度清单、`examples/axes/`、版本号、播放逻辑、轴文件格式与保存语义。`tests/perf/report.json` 被 `.gitignore` 忽略，最新本地结果已写入本机文件供复测对照。

## 矩阵实际通过 / 未测组合

- **实际通过（54 / 54 组，108 视图状态）**：尺寸 820×560、1180×760、1920×1080；显示缩放 100%、125%、150%；语言 zh、en；主题 `mist`（浅色）、`midnight`（深色）、`custom`（`#e8a45c` 底 + `#3b2f9e` 强调色，浅色模式）；视图 lanes、keys。每组内都做中英往返并核对 `html[lang]` 与标签。
- **页面缩放**：1180×760 页面缩放 125% 额外核对（CSS 视口缩小、DPR 变为 1.25 倍），验证与显示缩放口径不同；未遍历页面缩放 × 全矩阵（任务矩阵只要求显示缩放 100/125/150%）。
- **未验证 / 限制**：
  - 物理多显示器、真实系统 125% / 150% DPI 与混合 DPI 拖窗：本题为 Electron CDP 设备模拟，不是物理屏实测；`screen.width/height` 仍为该测试机主屏值。
  - 实体鼠标拖拽 / 滚轮、真实键盘输入法候选窗：焦点、输入法、Esc 分层通过测试桥 / CDP 输入事件验证；实体外设手感与真实中文输入法候选窗未人工验证。
  - 真实游戏 / 桌面录制与悬浮窗实际跟练：G1 只验证页内预览与悬浮窗桥接调用次数，不发送真实键鼠、不复测 F2 真实桌面播放；F2 的双窗口联测在回归中仍为 31 / 31。
  - 极端自定义角色包长名称 / 超长角色名：按键谱角色轨已尽量完整显示并带 title，超长名称的极端换行未专项覆盖。
  - 旧布局全面盘点、分享导入缺包处理与经典布局去留：按任务要求留给 G2。
  - CI runner（软件合成 40fps / 280MB 放宽项）未在本地单独模拟运行；本地测量使用严格门槛（55fps / 250MB）。

## 实测命令与结果

所有 Electron 集成测试均**串行**执行（窗口焦点 / 输入框用例依赖前台模拟）：

| 命令 | 结果 |
| --- | --- |
| `node node_modules/electron/cli.js tests/e2e/editor-compatibility.test.js`（可加 `G1_SCREENSHOT_DIR=docs/1.1.0`，本次生成截图时复跑） | **93 / 93 通过**（含矩阵 54 组 + 108 视图状态 + 页面缩放 1 + 交互 / 长轴 / 截图断言） |
| `npm.cmd run lint` | 通过，0 错误 |
| `npm.cmd run test:unit:contract` | 18 / 18 通过 |
| `npm.cmd run test:unit:structure` | 7 / 7 通过；最高 `js/timeline-render.js` 499 / 601，`js/app-step-panel.js` 494 / 582，`js/app-dialogs.js` 有效行增加后仍远低于 500 / 700 |
| `npm.cmd run test:unit:theme` | 43 / 43 通过 |
| `npm.cmd run test:unit:i18n` | 49 / 49 通过 |
| `npm.cmd run test:unit:i18n-dom` | 46 / 46 通过 |
| `node tests/run-all.mjs --unit-only` | 全部单测通过（输出末尾 `✔ 全部测试通过`；含依赖图 4 / 4、结构预算 7 / 7） |
| `node node_modules/electron/cli.js tests/e2e/main-window.test.js` | 152 / 152 通过 |
| `node node_modules/electron/cli.js tests/e2e/character-drawer.test.js` | 19 / 19 通过 |
| `node node_modules/electron/cli.js tests/e2e/skills-bar.test.js` | 52 / 52 通过（D1 单步编辑回归） |
| `node node_modules/electron/cli.js tests/e2e/editor-advanced.test.js` | 61 / 61 通过（D2 回归） |
| `node node_modules/electron/cli.js tests/e2e/editor-keys-warnings.test.js` | 30 / 30 通过（E1 / E2 回归） |
| `node node_modules/electron/cli.js tests/e2e/practice.test.js` | 31 / 31 通过（F1 回归） |
| `node node_modules/electron/cli.js tests/e2e/overlay.test.js` | 176 / 176 通过 |
| `npm.cmd run test:perf`（`$env:CI` 清空，本地严格门槛） | 通过：热首屏 **52 ms**、分轨 **240.1 fps**、按键谱 **239.1 fps**、Browser + Tab **239.7 MB**；详见下 |
| `git diff --check` | 退出码 0（仅 LF / CRLF 提示，无空白错误） |

> 环境备注：本机系统环境变量曾带有 `CI=true`；上表性能与本地门槛使用 `$env:CI = $null` 复测。保留 `CI` 时按原 `budget.mjs` 规则使用 40fps / 280MB 放宽项。

### 两视图性能实测（最近一次本地严格门槛）

| 指标 | 三人分轨 | 按键谱 | 预算 |
| --- | --- | --- | --- |
| 200 步滚动帧率 | 240.1 fps（481 帧 / 2004 ms） | 239.1 fps（479 帧 / 2003 ms） | 每视图 ≥55 fps（本地）；分别判定，不取平均 |
| 滚动方式 / 证据 | `#timeline-container` 横向 `scrollLeft` 0 → 1172.8（最大 20505 px）；可见 0–9（10 步）→ 9–20（12 步）；`.lane-track.virtual` 挂载 19 张，总步数 200 | `#timeline-container.show-keys` 纵向 `scrollTop` 0 → 1172（最大 2534 px）；可见 0–24（25 步）→ 80–104（25 步）；40 组、200 张 `.keys-step` | 视图可见、真实溢出、实际滚动、可见范围变化、步数 200 |
| 滚动距离 | 1172 px（2 秒内） | 1172 px（2 秒内） | 报告字段 `scrollDistance` |
| 热首屏 | 52 ms（冷首屏仅记录） | 同左 | <700 ms |

**内存分阶段（Browser + Tab 工作集合计）**：热首屏后 **221.1 MB** → 分轨滚动后 **232.2 MB** → 按键谱滚动后 **243.5 MB** → 反复切换 4 轮后 **239.7 MB**（预算 <250 MB）。反复切换 4 轮前后：DOM 2918 → 2918、时间轴节点 931 → 931、容器子节点 2 → 2。参考：主进程 103.5 MB + 渲染进程 136.3 MB + GPU 135.7 MB + Utility 51.6 MB = 全部进程 427.0 MB（仅预算 Browser + Tab）。

## 截图（新增，旧截图未覆盖）

均带 `g1-` 前缀，文件名包含视图 / CSS 尺寸 / 缩放 / 语言 / 主题；在 `docs/1.1.0/`：

- [g1-keys-820x560-150-en-custom.png](g1-keys-820x560-150-en-custom.png)：820×560、150%、English、自定义配色、按键谱三组十步，选中循环第 8 步；角色轨完整名称、CSS 箭头、长键帽、编辑条与底部技能栏无裁切。
- [g1-lanes-820x560-150-en-custom.png](g1-lanes-820x560-150-en-custom.png)：820×560、150%、English、自定义配色、三人分轨；动作栏单行，三人末行全部可见，选中第 8 步编辑条可见。
- [g1-lanes-1920x1080-100-zh-midnight.png](g1-lanes-1920x1080-100-zh-midnight.png)：1920×1080 宽屏、100%、简体中文、深色主题；宽屏排布与三行分轨。
- [g1-lanes-1180x760-125-en-custom.png](g1-lanes-1180x760-125-en-custom.png) / [g1-keys-1180x760-125-en-custom.png](g1-keys-1180x760-125-en-custom.png)：1180×760、125%、English、自定义配色的两种视图。
- [g1-fallback-820x560-100-zh-light.png](g1-fallback-820x560-100-zh-light.png)：820×560、100%、简体中文、浅色；测试进程内模拟头像 / 技能图标加载失败后的首字 / 图标文字 / 键帽占位。
- [g1-focus-820x560-125-en-midnight.png](g1-focus-820x560-125-en-midnight.png)：820×560、125%、English、深色；按键谱第 8 步选中 + 时长输入框键盘焦点环。
- [g1-long-lanes-1180x760-150-en-dark.png](g1-long-lanes-1180x760-150-en-dark.png) / [g1-long-keys-1180x760-150-en-dark.png](g1-long-keys-1180x760-150-en-dark.png)：1180×760、150%、English、深色；200 步长轴警告定位第 200 步，右侧警告面板定位英文提示可见。

> 截图通过 CDP `Page.captureScreenshot` 输出，物理像素为 CSS 尺寸 × 缩放（如 150% 输出 1.5 倍像素），与旧截图脚本的 `capturePage()` 物理像素口径一致。重生成命令：`$env:G1_SCREENSHOT_DIR='docs/1.1.0'; node node_modules/electron/cli.js tests/e2e/editor-compatibility.test.js`。

## 交接时的接入清单（已接入）

1. **`package.json`**：新增脚本（名称可随总入口统一）：
   ```json
   "test:e2e:compatibility": "electron tests/e2e/editor-compatibility.test.js"
   ```
2. **`tests/run-all.mjs`**：在现有串行 Electron 测试序列末尾（`practice` 之后）接入 `tests/e2e/editor-compatibility.test.js`，沿用 `run(electronPath, [...], 'Electron 集成测试 · G1 兼容与体验')`，保持串行；接入后总断言数在各阶段现有基础上新增 **93 项**。`tests/perf/measure.js` / `budget.mjs` 已被现有 `npm run test:perf` 引用，无需额外接线。
3. **进度清单**：主 Agent 完成最终 `npm.cmd run verify` 后，按流程在 `docs/1.1.0/README.md` 更新接力记录并勾选 G1（本记录未勾选、未改进度文件）。建议记录：矩阵 54/54、新增 93 项集成断言、两视图 200 步帧率与内存、截图路径。
4. **全量 verify 注意**：
   - Electron 集成测试与性能脚本必须逐个串行运行；
   - 本地严格性能门槛为每视图 ≥55 fps 与 Browser + Tab <250 MB（本机 `$env:CI` 清空实测 52 ms / 240.1 fps / 239.1 fps / 239.7 MB）；若环境带 `CI`，沿用原 `budget.mjs` 的 40 fps / 280 MB CI 放宽项；
   - `tests/perf/report.json` 为忽略文件，旧字段 `fps / frames / windowMs / memoryMB / firstPaintMs` 均保留，新增 `views.lanes / views.keys / switchedViews / memoryStages` 供后续解析；
   - 未改版本号（仍 `1.0.3`）、未提交 / 推送 / 打包 / 发布；`examples/axes/` 与旧截图保持原样。

## 遗留风险

- 内存读数仍受 Windows 工作集波动影响：修复后最近多次本地复测落在 **239.2–248.8 MB**（加入回收后空闲等待与按键谱 DOM 精简 / 复用后），较修复前 253–256 MB 明显改善，但主 Agent 全量 verify 时仍建议关注 `npm.cmd run test:perf` 的最终读数，避免同时运行其他 Electron 进程。
- `js/timeline-render.js` 有效代码行已到 499 / 500，后续新增渲染逻辑需先拆分或移出部分函数，避免触发结构预算。
- 物理多屏 / 真实高 DPI 显示、实体鼠标、真实游戏与输入法候选窗不在本轮实测范围，建议 H 阶段候选版人工体验时补一轮小窗口英文与宽屏深色走查。
