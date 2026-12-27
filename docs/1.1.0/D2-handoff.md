# WWAxis 1.1.0 · D2 交接记录（批量操作与高级编辑入口）

> **主 Agent 联合验收完成**　新增的两组测试已接入总入口。联调后批量单测 93 项、高级编辑测试 61 项，全量验证 1,982 项通过。已更新四张截图。以下为接入前的交接记录，最新结果和后续任务见 [1.1.0 进度清单](README.md)。

> 状态：D2 代码、独立测试与交接记录已完成，停留在工作区未提交；版本号保持 `1.0.3`，未推送、未发布，未触碰 `examples/axes/` 个人样例。D1 的 `js/app-step-edit.js`、`css/step-edit.css` 与单步 CRUD / 拖拽实现保持原样。

## 改动文件

| 文件 | 改动 |
| --- | --- |
| `js/timeline.js` | `copySelected` / `moveSelected` 改为整批容量校验与稳定的文档顺序（启动轴 → 循环轴，段内原始索引升序）；新增内部 `orderedSelection()`。`copySelected` 按「目标段长度 + 所选全部步数 ≤ 200」校验，`moveSelected` 按「目标段长度 + 跨段步数 ≤ 200」校验；不足时返回 `0`，不切段、不清选区、不动指针、不写草稿/历史、不清重做。`removeSelected` / `splitStartupAt` 保留原行为并补充边界回归。 |
| `js/app-axis-editor-tools.js` | 批量复制 / 移动失败提示改为 `rejectBatch`：容量不足时说明目标段剩余步数、实际所需步数与上限，整批取消；无选区 / 其他失败沿用旧提示。右键批注弹窗默认值先扁平化 v4 `params`，写回提示时同步顶层 `hint` 与 `params.hint`（空串同时删除）。 |
| `js/app-axis-editor.js` | 搜索改为按两段数据计算命中（角色名 / 动作名 / 注释 / 提示 / 键位），命中以 `segment:index` 区分并按文档顺序排列；`Enter` 逐一定位并回绕，跨段时用 `Timeline.setActive` 切段、`AppStepPanel.setSelectedIndex` + `renderStepPanel` 同步指针与详情；`Esc` 清空搜索并恢复窗口化渲染；有值时只清搜索一层，空值时继续交给下一层。`onKey` 补弹窗 / 对话框 / 抽屉 / 按键捕获 / 输入法（`isComposing`、`keyCode 229`）防误触；普通输入框内 `Esc` 保留原生行为。 |
| `js/app-shortcuts.js` | 新增 `isBlocked`：输入框、文本域、下拉、可编辑文本、中文输入法组字、弹窗/对话框、抽屉、步骤/设置按键捕获、右键菜单打开时不触发快捷键；保留无遮挡时的 `Ctrl+Z` / `Ctrl+Shift+Z` / `F8` / `Ctrl+S/O/E/L` 与输入框原生撤销。 |
| `js/app-step-panel.js` | 新增局部 `setStepField(target, key, value)`：写/清顶层字段时同步 v4 `params`（`params` 优先于顶层字段），保留 `duration` / `anchor` / `condition` / `setVar` 等其他字段。提示、F10 手动确认、恢复默认键位、容错键增删都走该入口；`stepEditorCells` 先扁平化 `rawStep` 判断自定义键位，并只把显式 `inputs` 当作容错键，避免默认双键闪避被误当成已加容错键。 |
| `css/style.css` | 新增 `.tl-step.search-current` 样式，区分当前定位命中与其余命中。 |
| `data/i18n-en-base.js` | 新增批量容量提示的英文译文：`目标{segment}仅剩 {free} 步，所选需要 {needed} 步，已整批取消（每段最多 {max} 步）`。 |
| `tests/unit/timeline-batch.test.js` | 新增独立单测 93 项。 |
| `tests/e2e/editor-advanced.test.js` | 新增独立 Electron 集成测试 54 项（使用临时 `userData` 与可控 preload 桌面替身）。 |
| `docs/1.1.0/d2-advanced-1180.png` 等 4 张 | 新增 `d2-` 前缀截图；旧截图未覆盖。 |

## 接口与语义

### 批量操作（`Timeline`）

- `Timeline.copySelected(targetSegment)`：返回复制步数；失败（无选区、非法目标段、容量不足）返回 `0`。
  - 容量：`目标段长度 + 所选有效步骤总数 > MAX_STEPS(200)` 时整批拒绝，**不会**只复制前几步；同段与跨段混选按全部所选计数（因为每步都会新增副本）。
  - 顺序：按 `SEGMENTS` 顺序（`startup` → `loop`）且段内原始索引升序追加到目标段末尾，不依赖 Shift 点击顺序。
  - 内容：深拷贝并生成新 `id`，保留时长、提示、按键、`params`、锚点、条件、`setVar` 等字段；原步骤不变；不改变编辑段与既有指针。
  - 成功：清空选区 → 只记一条撤销 → 广播一次轴变更；失败不广播、不写草稿、不产生历史、不清空重做。
- `Timeline.moveSelected(targetSegment)`：返回移动步数；失败返回 `0`。
  - 容量：`目标段长度 + 跨段所选步数 > 200` 时整批拒绝；同段所选只改变顺序，不占目标容量，但容量不足时同段步骤也不会被移动（整批原子）。
  - 顺序：按文档顺序（`startup` → `loop`、段内升序）追加到目标段末尾；来源段其余步骤保持原顺序。
  - 成功：`active = targetSegment`，清空选区，只记一条撤销，广播一次；`focused` 指针随原步骤对象跟踪（跨段移出的步骤不再在来源段保留指针）。失败时编辑段、单步指针、多选、两段序列、草稿写入、撤销/重做状态全部不变。
- `Timeline.removeSelected()` / `Timeline.splitStartupAt(index)`：未改语义，补充了目标 199 / 200 / 201 步、重做保留、指针与草稿不写入的回归断言。

### 搜索（`AppAxisEditor` 内部，无新公共 API）

- 输入关键字后 `TimelineRender.isSearching()` 继续作为唯一虚拟渲染开关：搜索时暂时全量渲染（分轨 / 扁平 / 时间轴与经典布局均适用），清空后恢复窗口化渲染。
- 命中由两段数据计算，每个命中是 `{ segment, index }`，重名动作按段与原始索引区分；显示 `N 处` 为两段总命中数。当前段只高亮当前段可见卡片，其余命中在 `Enter` 定位到该段时显示。
- DOM 状态：`.tl-step.search-hit`、`.search-dim`、`.search-current`（仅当前定位项）。
- `Enter`：依次循环全部命中，跨段时 `Timeline.setActive(segment)`，用 `AppStepPanel.setSelectedIndex(index)` 与 `AppStepPanel.renderStepPanel()` 同步指针 / 详情，并滚动到命中卡片。
- `Esc`：搜索框有内容（或存在搜索关键字）时只清空搜索并恢复虚拟渲染，不关闭其他层；搜索框为空时 `Esc` 继续交给下一层（先关右键菜单，再清选区 / 关经典面板），一次只关一层。
- 搜索、选择、切换布局、切段定位均不写轴：不增加历史、不触发草稿保存；定位只改视图指针，符合 D1 的 `Timeline.setActive` / `setSelectedIndex` / `renderStepPanel` 约定。

### 键盘与防误触

- `AppShortcuts.isBlocked` 与 `AppAxisEditor.onKey` 统一避开：`INPUT/TEXTAREA/SELECT/[role=textbox]/[contenteditable]`、`isComposing` / `keyCode === 229`、`AppDialogs.isOpen()` / `.modal-overlay.on`、`AppCharacterDrawer.isOpen()`、`AppStepPanel.isCapturing()`、`AppSettings.isCapturing()`、右键菜单打开。`Delete/Backspace` 仍只在非输入框且非上述状态时删除多选。
- 保留 `Ctrl+Z` / `Ctrl+Shift+Z`（输入框内走原生撤销）、`F8`、`Ctrl+S/O/E/L`；D1 的 `Alt + ←/→`、`Delete` 单步上下文逻辑未改动。

### 步骤批注 / 悬浮窗提示 / F10 / 恢复默认

- 批注（右键菜单）与步骤详情提示都会同时写顶层与 v4 `params`，空值同时删除；提示变化时步骤详情仍调用 `ctx.pushAxisUpdate()` 把轴推送到桌面桥（`wwDesktop.updateAxis`，测试用替身验证负载中的 `hint`、`duration`、`input`、`anchor`、`condition`、`setVar`）。
- F10 手动确认写入 `input: 'F10'` 并清除 `inputs`（顶层与 `params` 同步）；恢复默认键位删除 `input/inputs` 覆盖，规范化后回落默认键位（共鸣为 `KeyE` / 显示 `E`）；容错键增删同步 `params`。
- 时长仍由 D1 / `Timeline.setStepDuration(segment, index, seconds)` 写入，`params.duration` 与顶层同步。

### 录制

- `js/app-recorder.js` 未改：入口 / 弹窗 / 取消 / 替换确认 / 启动失败 / 停止 / `onDone` 载入 / 聚焦状态同步均通过可控 preload 替身验证；未在真实游戏发送输入，未新增系统级监听。

## 实测命令与结果

均在工作区顺序执行（**注意：不要让多个 Electron e2e 并行运行**，D1 的输入框聚焦用例会因窗口失焦出现 3 项假失败；单独顺序重跑 `skills-bar.test.js` 为 52/52 通过）。

| 命令 | 结果 |
| --- | --- |
| `node tests/unit/timeline-batch.test.js` | 93 / 93 通过 |
| `node tests/unit/timeline-history.test.js` | 65 / 65 通过 |
| `node tests/unit/timeline-lanes.test.js` | 16 / 16 通过 |
| `node tests/unit/v4.test.js` | 68 / 68 通过 |
| `node tests/unit/axis-file.test.js` | 137 / 137 通过 |
| `node node_modules/electron/cli.js tests/e2e/editor-advanced.test.js`（可加 `$env:D2_SCREENSHOT_DIR='docs/1.1.0'`） | 54 / 54 通过 |
| `node node_modules/electron/cli.js tests/e2e/main-window.test.js` | 152 / 152 通过 |
| `node node_modules/electron/cli.js tests/e2e/skills-bar.test.js` | 52 / 52 通过 |
| `node node_modules/electron/cli.js tests/e2e/character-drawer.test.js` | 19 / 19 通过 |
| `node node_modules/electron/cli.js tests/e2e/overlay.test.js` | 176 / 176 通过 |
| `node tests/run-all.mjs --unit-only`（现有全部单测） | 全部通过 |
| `npm.cmd run lint` | 通过（0 错误） |
| `npm.cmd run test:unit:contract` | 18 / 18 通过 |
| `npm.cmd run test:unit:structure` | 7 / 7 通过 |
| `git diff --check` | 退出码 0（仅 LF/CRLF 提示，无空白错误） |

结构预算：`js/app-axis-editor.js` 493/500 有效行（原始 620/700）、`js/app-axis-editor-tools.js` 274/336、`js/app-shortcuts.js` 44/64、`js/app-step-panel.js` 465/554、`js/timeline.js` 463/596。未新增 `js/` 模块，无需调整 `index.html` 脚本或契约。

## 截图

- [批量工具条与搜索 1180 × 760](d2-advanced-1180.png) / [820 × 560](d2-advanced-820.png)：选中循环第 2、8 步，搜索 `共鸣技能`，显示 2 段合计 4 处命中；批量工具条 5 个按钮与搜索框 / 计数均通过 `elementFromPoint` 点击命中测试，且 820 宽度下无裁切。
- [右键菜单 1180 × 760](d2-menu-1180.png) / [820 × 560](d2-menu-820.png)：右键步骤菜单 4 项（从该步拆分 / 耗时 / 批注 / 删除步骤）均在视口内且可点击，点击「耗时」可打开弹窗并取消，不写轴。
- 旧截图 `a1-*`、`a2-*`、`b2-*`、`c1-*`、`c2-*`、`d1-*` 均保留未改动。

## 失败项与未验证范围

- 最终复跑无失败项。
- 未验证：个人 `examples/axes/` 样例（按要求未读取 / 未使用）；真实桌面进程录制 IPC 与真实游戏输入；实体鼠标拖拽 / 滚轮与多屏高 DPI；英文界面下新容量提示的视觉截图（已加英文词典）；完整 `npm run verify` 的覆盖率与性能预算（性能测试未在本次单独运行，新增代码未引入渲染路径或额外监听）。
- 搜索为大小写不敏感子串匹配，`共鸣` 会同时命中 `共鸣技能` 与 `共鸣解放`（符合现有动作名展示；精确搜索请用 `共鸣技能`）。
- 未修改 `package.json`、`tests/run-all.mjs`、主窗口公共断言、`docs/1.1.0/README.md` 进度清单、版本号与 `examples/axes/`。

## 主 Agent 接入方式

1. **`package.json`（`scripts`）** 增加：
   - `"test:unit:timeline-batch": "node tests/unit/timeline-batch.test.js"`
   - `"test:e2e:advanced": "electron tests/e2e/editor-advanced.test.js"`
2. **`tests/run-all.mjs`**：
   - 在 `timelineCode` 附近增加
     ```js
     const batchCode = await run(process.execPath, ['tests/unit/timeline-batch.test.js'], '纯逻辑单测 · timeline 批量操作（容量 / 顺序 / 失败零副作用）');
     ```
     并把 `batchCode === 0 &&` 加入 `unitCode` 条件（`test:coverage` 走 `--unit-only`，会自动纳入新单测）。
   - 在 `skillsE2e` 之后增加
     ```js
     const advancedE2e = await run(electronPath, ['tests/e2e/editor-advanced.test.js'], 'Electron 集成测试 · 批量操作与高级编辑入口');
     ```
     并把 `advancedE2e === 0 &&` 加入 `e2eCode` 条件。
3. **主窗口公共断言**：无需改动；`tests/e2e/main-window.test.js` 现有 152 项保持通过。
4. **进度清单 `docs/1.1.0/README.md`**：由主 Agent 将进度更新为 8 / 16（勾选 `[x] D2`，下一项 E1），在文首接力记录补充本轮测试数量与性能 / 覆盖率实测，并追加 D2 验收记录（链接本文件与 4 张 `d2-` 截图）。接入新测试后的预期总数为：单测 1,522 项（原 1,429 + 93）、悬浮窗 176、主窗口 152、角色抽屉 19、分轨与技能栏 52、批量与高级编辑 54，合计 1,975 项；最终以主 Agent 全量 `npm.cmd run verify` 为准。
5. **重叠接口复核点**：`js/app-step-panel.js` 的 `setStepField` / `stepEditorCells`（提示、F10、恢复默认键位、容错键与 v4 `params` 同步）、`js/app-axis-editor-tools.js` 的 `rejectBatch` / `writeHint`、`js/app-axis-editor.js` 的搜索与 `onKey` 防误触。D1 的 `js/app-step-edit.js`、`css/step-edit.css`、单步指针与快捷键入口未改；另外 `css/style.css` 仅新增一条 `.search-current` 规则、`data/i18n-en-base.js` 仅新增一条容量提示英文译文，请在合并时保留。
