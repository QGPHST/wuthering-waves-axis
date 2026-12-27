# WWAxis 1.1.0 · E1 / E2 交接记录（按键谱、警告定位与修正反馈）

> **主 Agent 联合验收完成**　三组测试已接入总入口。补测不完整的角色包冷却来源和中英文警告切换，按键谱单测 12 项、警告单测 14 项、联合测试 30 项。最终 `npm.cmd run verify` 共 2,038 项通过。200 步分轨滚动 229.3 fps，Browser 与 Tab 工作集合计 249.8 MB，距本地上限仅 0.2 MB。以下保留接入前的原始交接记录，最新结果与 F1 接力说明见 [进度清单](README.md)。

> 状态：E1、E2 代码、独立单测、独立集成测试、四张截图与本记录已完成，停留在工作区未提交。版本号保持 `1.0.3`，未提交 / 推送 / 发布，未触碰 `examples/axes/` 个人样例；未提前开发 F1 / F2。共享入口（`package.json`、`tests/run-all.mjs`）、主窗口公共断言与 `docs/1.1.0/README.md` 进度清单留给主 Agent 接入。

## 改动文件

| 文件 | 改动 |
| --- | --- |
| `index.html` | 视图切换区新增「按键谱」按钮（`data-mode="keys"`，复用 `keyboard` 图标）；引入 `css/timeline-keys.css`、`css/step-warnings.css`；按依赖顺序引入 `js/step-warnings.js`、`js/timeline-keys.js`、`js/timeline-keys-view.js`。 |
| `js/timeline-keys.js`（新） | 按键谱纯逻辑 `TimelineKeys.project(segment, steps, team, options)`：按原始步序切分连续出场组、归属切人键、解析键位与注释 / 缺包 / 无效目标回退，不修改原步骤。 |
| `js/timeline-keys-view.js`（新） | 按键谱 DOM 渲染与 `syncCursor`：复用 `TimelineRender.createCard`（`createStepEl`）生成 `.tl-step.keys-step[data-segment][data-index]`，复用点击 / Shift 多选 / 搜索高亮 / 删除 / 警告标记，组内只按原始索引读取。 |
| `css/timeline-keys.css`（新） | 按键谱作用域样式（`.show-keys` / `.keys-*`）：组行、角色头像 / 槽位 / 缺数据标签、彩色键帽、多备选键 `或` 分隔、连续普攻紧凑样式、选中 / 当前指针 / 搜索 / 警告徽标、820 / 短窗口紧凑排版；经典布局隐藏按键谱按钮。复用全部主题变量。 |
| `js/step-warnings.js`（新） | E2 纯逻辑 + 步骤标记：`analyze(startup, loop, team)` 复用 `Simulator.simulate` 并映射全局索引到 `segment + 段内零基 index`，补充可信冷却冲突、角色包缺失、无效目标；`refAt / cooldownOf / warningsAt / markStep` 等。 |
| `css/step-warnings.css`（新） | `.tl-step.has-warning`、`.step-warn-badge`（分轨 / 按键谱位置微调）与警告面板可点击项（位置标签、跳转提示、冷却警告配色）。 |
| `js/timeline-render.js` | 汇总与步骤标记改用 `StepWarnings.analyze`（同一口径）；新增 `keys` 渲染分支与 `show-keys`；模块级 `warningIndex` 在 `createStepEl` 内统一加警告标记（含窗口化虚拟重绘）；摘要 tooltip 带段内位置；时间轴 stage 加 `tl-time-stage` 类使刻度尺与轨道正确上下排列。 |
| `js/timeline-virtual.js` | 新增 `TimelineVirtual.reveal(segment, index)` 将扁平 / 时间轴窗口化渲染中的目标步骤滚入视野并立即重绘附近卡片；`bind` 时夹紧跨视图遗留的越界 `scrollLeft` 并重绘，避免切到时间轴时窗口为空。 |
| `js/timeline-lane-view.js` | 渲染分轨时重置容器 `scrollTop = 0`，避免从纵向滚动的按键谱切回分轨后停留在空白处。 |
| `js/timeline.js` | `setViewMode` 白名单加入 `keys`（非法值仍回退 `flat`）。 |
| `js/app-editor-layout.js` | 经典布局下将 `lanes` / `keys` 回退为 `flat`；返回统一布局时恢复此前保存的 `studioMode`（可为 `keys`）。 |
| `js/app-step-panel.js` | `renderWarnings()` 改用 `StepWarnings.analyze`，渲染可点击步骤级警告（非步骤的队伍级警告保留说明且不生成跳转）；新增 `locateStep(segment, index, { details })` 统一定位入口；`setSelectedIndex` 同步按键谱游标；警告页未激活时延迟生成隐藏列表（长轴降内存），切到警告页 / 打开面板时再同步。 |
| `js/app-axis-editor.js` | 搜索 `locateHit` 改为调用 `AppStepPanel.locateStep`，与按键谱、警告共用定位逻辑（切段 → 指针 → 详情 / 编辑条 → 滚动 / 虚拟揭示）。 |
| `js/main.js` | 时间轴点击：`keys-step` 与 `lane-step` 一致，仅在详情面板已打开时切换标签，不再因点键帽强制弹出详情面板（保持按键谱宽度与原型一致）。 |
| `css/style.css` | 新增 `.tl-segment-stage.tl-time-stage { flex-direction: column; align-items: stretch; }`，修正时间轴刻度尺与轨道并排导致虚拟偏移错位的问题。 |
| `data/character-index.js` | 区分冷却数据来源：`cdKind()` 优先显式来源，其次按字段存在与结构化标签（`未标注 / 状态触发 / 充能 / 刷新`）归类；未提供字段才回落默认值并标 `default`。角色与 `skills.resonance/ultimate` 暴露 `cdKnown / cdSource`；不依据数值 10 / 180 猜测。 |
| `data/i18n-en-base.js` | 补齐按键谱与警告面板英文文案（按键谱、第 {n} 步、长按、或、各动作短名、缺数据、队外、未指定、跳到该步等）。 |
| `tests/unit/timeline-keys.test.js`（新） | 按键谱纯逻辑单测 12 项。 |
| `tests/unit/step-warnings.test.js`（新） | 警告分析与冷却数据来源单测 13 项。 |
| `tests/e2e/editor-keys-warnings.test.js`（新） | E1 / E2 集成测试 29 项，含 `tests/e2e/with-page-focus.js` 复用的聚焦输入框搜索检查与四张截图输出。 |

## 接口与语义

### E1 按键谱

- **纯逻辑** `TimelineKeys.project(segment, steps, team, options?)`：
  - 返回 `{ segment, groups, totalSteps, charOrder }`；每组 `{ index, charId, isNote, name, slot, known, missing, inTeam, steps }`；每步 `{ segment, index, type, charId, action, label, fullLabel, keyLabel, keys, duration, holdMs, isSwitch, isNote, normal, heavy, missing, compact }`。
  - 分组：`switch` 归入目标角色组并保留为独立步骤；`skill` 按释放角色归组；在场角色变化（含直接跨角色技能）即新起一组，同一角色离场后再登场不合并；注释不改变在场角色（段首 / 纯注释段有独立注释组）；首步无切人、连续切人、空段、缺包、空目标都保留原始 `index`。
  - 键位解析：优先 `options.keyLabel(step, team)`（视图可注入），否则复用 `AppSettingsInput.stepKeyLabel`；Node 单测环境回退 `AxisFile.normalizeStep + formatInputLabel` 并仍走 `StepModel.flatten`。`keyLabel` 以 ` / ` 拆分到 `keys` 数组，双键闪避 / 容错键逐个展示为备选键。
  - 连续普攻：同组连续 `normal` 的后续步骤标记 `compact: true`，仍各自保留一条步骤记录与独立索引，重击 / 其他动作打断紧凑段。
  - 重击：`heavy: true`，保留 `holdMs`；闪避默认 `keys: ['Shift','RMB']`；F10 / 自定义键 / v4 `params.input` 走同一解析。
  - 只读投影，不修改原步骤对象、数组或 v4 字段。
- **视图** `TimelineKeysView.render(container, state, tools)` / `syncCursor(container, index)`：
  - 仅渲染 `state.active` 当前段；每步使用 `createStepEl` 生成 `.tl-step.keys-step` 保留 `data-segment / data-index / data-step-index / data-step-id`；`dataset.charId / key / label / hold` 与 `aria-label / title` 附加，组号与视觉位置从不替代原始索引。
  - 复用现有交互：普通点击走上层定位、Shift 点击多选、双击删除、右键菜单、拖拽源、搜索 `.search-hit/.search-dim/.search-current`、批量操作与撤销重做、D1 编辑条（`se-index` 从 1 显示段内步号）。
  - 未显式选择时 `Timeline.cursorIndex(segment) === -1`，不默认点亮首步；`syncCursor` 只移动 `.current` / `.keys-group.current` 并手动调整容器 `scrollTop/scrollLeft`（不影响外层页面），由 `AppStepPanel.setSelectedIndex` 统一调用。
  - 缺包 / 未知角色组显示 `?` 头像与「缺数据」标签；有角色但图片失败走既有 `data-img-fallback="remove"` 露出姓氏首字；空段显示 `.keys-empty` 提示。
  - 视图切换不新增任何 `Timeline.onChange` / 保存 / 悬浮窗推送；每次 `TimelineRender.render` 先 `teardown` 并整体替换容器，不保留隐藏视图 DOM 或滚动容器监听。

### E2 警告分析与定位

- **统一引擎** `StepWarnings.analyze(startupSteps, loopSteps, team)`：
  - 内部调用一次 `Simulator.simulate(startup.concat(loop), team)`，返回原模拟字段（`snapshots / totalTime / stacks / triggeredCount` 等）并覆盖 `warnings` 与新增 `byStep`（`segment:index → 警告数组`）。
  - 原有变奏 / 同奏 / 偏谐互斥全部保留：变奏仍最多 5 条；步骤级警告把全局 `step` 映射为 `segment / index / label`（`启动轴 第 N 步` / `循环轴 第 N 步`，N 从 1 开始），消息去掉原全局步号前缀；无步骤的队伍级警告（如偏谐互斥）原样保留且无 `segment/index/label`，不进入 `byStep`，也不生成跳转按钮。
  - 新增警告顺序：先保留原模拟警告，再按步骤顺序追加目标 / 冷却警告；摘要计数（`.sum-warn`）、右侧 `#panel-warnings .warning-item`、步骤卡片 `.has-warning` 全部由同一份 `StepWarnings` 结果生成，不重复计数。
  - 冷却：仅对 `type === 'skill'` 且 `action ∈ {resonance, ultimate}` 的比较相邻两次同 `charId:action` 使用；时间取 `sim.snapshots[global].start`；仅当角色 `cdKnown === true` 且 `cdSource === 'data'` 且 `cd > 0` 时判断；`elapsed + 1e-6 < cd` 才告警，刚好完成不告警；跨切人、跨启动 / 循环段、空启动轴、不同角色同键都由同一时间轴与键区分自然覆盖。
  - 未知冷却：`character-index` 中 `cdKind()` 只在字段存在且非特殊标签时标记 `data`；缺省字段回落默认 10 / 180 时标记 `default` 且 `cdKnown=false`；`状态触发` / `充能 12s` / `未标注` 等结构化标签标记 `special`；显式 `0` 标记 `none`；这些情况 `cooldownOf` 返回 `null`，不生成任何确定秒数。`echo / assist / normal / heavy` 等没有可信冷却表数据的动作不生成冷却警告。不从技能描述抽取秒数。
  - 缺包与无效目标：步骤目标 `charId / to` 为空或非字符串 → `type:'target'`「缺少有效目标角色」；非空 ID 且 `getChar(id)` 不存在 → `type:'missing'`「角色包缺失：… 暂未加载，已保留原步骤与槽位」；角色存在但不在当前队伍 → `type:'target'`「无效目标：… 指向队外角色 …」。所有分支只读步骤，不改 ID / 槽位 / 数据；角色包恢复或队伍变化后下一次 `analyze` 重新判定。
- **UI 与定位**：
  - `AppStepPanel.renderWarnings()` 仅在 `#panel-warnings.active` 时生成列表 DOM，未激活时标记 `data-dirty="1"` 并在 `setInspectorTab('warnings')` 时重算（200 步场景常驻内存更低）。
  - 步骤级警告渲染为 `<button class="warning-item warning-link" data-segment data-index>`，展示位置标签 + 文案 + 「跳到该步」；点击调用 `AppStepPanel.locateStep(segment, index, { details: true })`：切段（`Timeline.setActive`）→ `setSelectedIndex`（`Timeline.setCursor` + 分轨 / 按键谱游标同步）→ `renderStepPanel`（详情 + D1 编辑条）→ 切到「当前步骤」标签 → 滚动 / 虚拟揭示目标。
  - 队伍级警告保留 `.warning-item` 非按钮样式，无 `data-segment/index`，点击不改变段 / 指针 / 选区。
  - `locateStep` 同时服务搜索 `locateHit`：未挂载目标时先让 `TimelineVirtual.reveal` 滚到目标并立即重绘，再对目标 `scrollIntoView({ block:'nearest', inline:'center' })`；支持 200 步分轨 / 扁平 / 时间轴 / 按键谱的末步定位。
  - 定位仅做视图切换 / 指针 / 滚动，不写草稿、不加历史、不调用悬浮窗推送、不重播；步骤修改后主窗口 `renderAll / Timeline.onChange` 重新执行分析并重绘摘要、面板与标记。
  - 时间轴视图修正：`.tl-segment-stage.tl-time-stage` 改为纵向排列刻度尺与轨道，虚拟偏移与 `reveal` 坐标一致；`TimelineVirtual.bind` 夹紧越界 `scrollLeft` 后重绘，切换视图不会出现空白窗口。

### 冷却数据来源（`data/character-index.js`）

- `buildCharacter` 内新增 `cdKind(value, label, source)`：
  - 显式 `*CdSource` 优先（如未来角色包提供来源标记）；
  - 未提供字段 → `default`（回落 10s / 180s，`cdKnown=false`）；
  - 字段存在但标签匹配 `未标注|状态触发|充能|刷新` → `special`（`cdKnown=false`）；
  - 数值 `<= 0` → `none`（`cdKnown=false`）；
  - 其余有值 → `data`（`cdKnown=true`）。
- 角色对象暴露 `resonanceCdSource / ultimateCdSource / resonanceCdKnown / ultimateCdKnown`，`skills.resonance / skills.ultimate` 同步 `cdSource / cdKnown`；未收录角色仍不写顶层 `resonanceCd`，保持既有数据契约与角色包同步校验通过。

## 实测命令与结果

所有 Electron 测试均**串行**执行（并行会因窗口失焦干扰输入框聚焦用例）。最终代码复跑结果：

| 命令 | 结果 |
| --- | --- |
| `node tests/unit/timeline-keys.test.js` | 12 / 12 通过 |
| `node tests/unit/step-warnings.test.js` | 13 / 13 通过 |
| `node tests/unit/character-pack-sync.test.js` | 4 / 4 通过（冷却来源只在构建期派生，未改角色包字段内容） |
| `node tests/run-all.mjs --unit-only`（现有全部单测） | 全部通过（含结构约束、依赖图、数据校验、i18n、v4、D1 / D2 回归） |
| `node node_modules/electron/cli.js tests/e2e/editor-keys-warnings.test.js`（可带 `E1E2_SCREENSHOT_DIR=docs/1.1.0`） | 29 / 29 通过 |
| `node node_modules/electron/cli.js tests/e2e/main-window.test.js` | 152 / 152 通过 |
| `node node_modules/electron/cli.js tests/e2e/skills-bar.test.js` | 52 / 52 通过（D1 单步编辑回归） |
| `node node_modules/electron/cli.js tests/e2e/character-drawer.test.js` | 19 / 19 通过 |
| `node node_modules/electron/cli.js tests/e2e/overlay.test.js` | 176 / 176 通过 |
| `node node_modules/electron/cli.js tests/e2e/editor-advanced.test.js` | 61 / 61 通过（D2 回归） |
| `npm.cmd run lint` | 通过（0 错误） |
| `npm.cmd run test:unit:contract` | 18 / 18 通过 |
| `npm.cmd run test:unit:structure` | 7 / 7 通过（`timeline-render` 496/599、`app-step-panel` 494/582 为最高两项，均 ≤500 / ≤700） |
| `npm.cmd run test:perf` | 通过：首屏 56ms（<700ms）、200 步滚动 229.6fps（≥55）、Browser+Tab 内存 **248.7MB**（本地预算 <250MB）；主进程 103.4MB + 渲染 145.3MB |
| `git diff --check` | 退出码 0（仅 LF/CRLF 提示，无空白错误） |

> 内存备注：首次接入后在警告列表始终渲染隐藏 DOM 时测得 249.7MB；改为警告页未激活时延迟生成列表后复测 248.7MB，较接手时 249.1MB 略低。读数存在运行波动，余量仍只有 1–2MB，主 Agent 全量 verify 时请继续关注 `npm run test:perf`。

## 截图（新增，旧截图未覆盖）

- [按键谱 1180 × 760](e1-keys-1180.png) / [按键谱 820 × 560](e1-keys-820.png)：循环轴守岸人 / 散华 / 椿三组、选中循环第 8 步椿 E（`8 / 10`、当前指针 + 编辑条）、警告徽标与搜索 / 模式入口完整可见，820 短窗口使用紧凑排版无裁切。
- [警告定位 1180 × 760](e2-warning-1180.png) / [警告定位 820 × 560](e2-warning-820.png)：在第 8 步后插入椿 E 形成循环 11 步，右侧警告页「共 5 条」含「循环轴 第 9 步 椿·共鸣技能还需冷却 2.4 秒」，摘要计数 5 与步骤 `!` 标记一致；选中第 9 步高亮并可编辑，820 宽度下警告面板与所选步骤均可见可点。
- 既有的 `a1-*`、`a2-*`、`b2-*`、`c1-*`、`c2-*`、`d1-*`、`d2-*` 截图保持原样。

## 失败项与未验证范围

- 最终复跑无失败项。实现过程中发现并修复一个原有隐患：时间轴视图 `.tl-segment-stage` 为 `display:flex` 横向排列，导致刻度尺与轨道并排、虚拟偏移错位；新增仅作用于时间轴的 `tl-time-stage` 纵向排列规则后，时间轴警告定位与末步揭示正常。另为按键谱组短窗口补充紧凑样式，解决 820×560 下第三组落到折叠区的问题。
- 未验证 / 范围说明：
  - 个人 `examples/axes/` 样例未读取、未修改；未在真实游戏或真实桌面录制中验证（E 阶段不涉及录制改动）。
  - 按键谱内未新增拖拽重排落点（单步重排仍通过 D1 编辑条前后移 / 快捷键 / 分轨拖拽完成）；点击 / 多选 / 搜索 / 删除 / 右键菜单 / 撤销重做均已接入并验证。
  - 英文界面仅补齐词典与逻辑校验，未单独截图；多显示器 / 非 100% 缩放未测。
  - 冷却警告仅基于结构化 CD 表覆盖 `resonance / ultimate`；`echo / assist / 普攻 / 重击` 及未知 / 状态触发 / 充能 / 刷新标签不生成确定性秒数，属有意设计。
  - 完整 `npm run verify`（覆盖率 + 全量 verify 报告、最终进度勾选）由主 Agent 执行；本次未修改 `package.json`、`tests/run-all.mjs`、主窗口公共断言与进度清单。

## 主 Agent 接入方式

1. **`package.json`（`scripts`）** 增加（或按现有命名风格合并）：
   - `"test:unit:timeline-keys": "node tests/unit/timeline-keys.test.js"`
   - `"test:unit:step-warnings": "node tests/unit/step-warnings.test.js"`
   - `"test:e2e:keys-warnings": "electron tests/e2e/editor-keys-warnings.test.js"`
2. **`tests/run-all.mjs`**：
   - 单测清单增加
     ```js
     const keysCode = await run(process.execPath, ['tests/unit/timeline-keys.test.js'], '纯逻辑单测 · 按键谱分组（出场顺序 / 键位 / 注释 / 缺包）');
     const warningCode = await run(process.execPath, ['tests/unit/step-warnings.test.js'], '纯逻辑单测 · 步骤级警告（冷却来源 / 缺包 / 无效目标）');
     ```
     并把 `keysCode === 0 && warningCode === 0 &&` 并入 `unitCode`（`test:coverage` 走 `--unit-only`，会自动纳入这两项）。
   - 集成测试清单（保持串行，放在 `advancedE2e` 之后）增加
     ```js
     const keysWarningsE2e = await run(electronPath, ['tests/e2e/editor-keys-warnings.test.js'], 'Electron 集成测试 · 按键谱与警告定位');
     ```
     并把 `keysWarningsE2e === 0 &&` 并入 `e2eCode`。截图默认不写入；需要更新时设置环境变量 `E1E2_SCREENSHOT_DIR=docs/1.1.0` 运行该测试。
3. **主窗口公共断言**：无需改动；`tests/e2e/main-window.test.js` 现有 152 项保持通过。`tests/e2e/with-page-focus.js` 被新增 e2e 复用于聚焦搜索输入检查，请保留。
4. **进度清单 `docs/1.1.0/README.md`**：由主 Agent 将进度更新为 10 / 16（勾选 E1、E2，下一项 F1），补充本轮哪些文件 / 测试 / 截图 / 性能数据，并链接本文件。接入新测试后的预期数量：单测 1,547 项（D2 后 1,522 + 12 + 13），悬浮窗 176、主窗口 152、角色抽屉 19、分轨与技能栏 52、D2 高级编辑 61、E1/E2 按键谱与警告 29，合计 **2,036** 项；最终以主 Agent 全量 `npm run verify` 为准。
5. **重叠接口复核点**：
   - `js/timeline-render.js`（`StepWarnings.analyze`、`warningIndex`、`keys` 分支、`tl-time-stage`）、`js/timeline-virtual.js`（`reveal` / `bind` 滚动夹紧）、`js/app-step-panel.js`（`renderWarnings` 懒渲染、`locateStep`、`setSelectedIndex` 按键谱同步）、`js/app-axis-editor.js`（`locateHit` 改走 `locateStep`）、`js/main.js`（`keys-step` 点击不强制展开详情）、`css/style.css`（仅时间轴 stage 规则）。
   - 未修改 D1 的 `js/app-step-edit.js`、`css/step-edit.css`、单步 CRUD / 拖拽代码，也未改动 D2 的批量函数（`copySelected / moveSelected / removeSelected / splitStartupAt`）与 `tests/e2e/editor-advanced.test.js`；`data/characters.js` 内容已恢复原状（来源判定只在 `data/character-index.js` 构建期派生），角色包同步校验保持 4 / 4。
