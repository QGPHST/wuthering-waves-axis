# WWAxis 1.1.0 · 工作区右键更换技能图标交接

> 2026-12-24 · 版本保持 `1.1.0`；未提交、未推送、未打包、未发布、未改 `package.json` / `tests/run-all.mjs` / 主进度清单 / 性能门槛 / 文件版本协议。
> 仅使用临时 `userData` 与测试合成队伍 / 合成轴；未读取或修改 `examples/axes/`、真实存档、用户正在补充的技能图标素材及角色数值。
> 已保留工作区全部既有改动（Agent A 分轨调时修复、Agent B P3 内存优化、MITNC-1.0 许可证、技能分支与其他 Agent 文档）。

## 1. 实现概览

数据流与复用方式（所有角色通用，无任何角色专属判断）：

```
CHARACTER_EXTRA_ICONS[charId] = [[素材键, 显示名, 基础动作], ...]   （唯一数据源，未新增第二份角色表）
  → getCharacterExtraIcons()            保留 rawAction 过滤非法登记（未知动作不回退普攻）
  → SkillsPanelModel.buildVariantMenu() 按 step.charId + step.action 取候选；
                                         params.variant 优先于顶层 variant；基础项在前，其余沿用 groupSkillBranches 顺序与去重
  → StepVariant.menu() / StepVariant.edit()  纯逻辑：校验候选 + 不可变写入（Node 可直接 require）
  → StepVariantMenu                       唯一子面板 #step-variant-submenu（挂在 body，z-index 1201）
  → app-axis-editor-tools.js              复用 .ae-step-menu，每次打开重算可用项并重新测量尺寸
  → Timeline.setStepVariant(segment,index,variant,{expectedStep,expectedDocumentId})
                                         原地替换：校验文档 / 目标步骤 / 候选仍有效 → 一次 recordHistory + 一次 emitChange
```

- 入口条件：仅 `step.type === 'skill'`、`charId` 有角色数据，且该角色在该基础动作下至少有一个合法附加形态时，才在「从该步拆分」上方插入 `<button data-act="variant">更换图标</button>`（前置 `data-ui="image"` 小图标，右侧 `.ae-sub-arrow` 细折角，`aria-haspopup="menu" aria-controls="step-variant-submenu"`）。
- 普通技能无额外形态、切人、注释、协奏、未知动作、缺角色数据时，主菜单只渲染原四项且顺序不变（`split,duration,hint,delete`），不留下隐藏的第五个 `button[data-act]`。主菜单为复用节点，每次打开重建内容并重新测量宽高；菜单右键目标只取右键命中的 `.tl-step` 的 `segment/index`，与底栏当前角色、左键选区、多选集合、当前编辑段无关，覆盖分轨 / 按键谱 / 扁平 / 时间轴四视图及启动轴 / 循环轴。
- 子面板：基础形态排第一，其余按注册顺序显示真实图标与完整名称（来自 `resolveSkillIcon` / 注册表 `src`）；当前形态用 `--accent` 描边 + `--accent-soft` 底色 + 右上角勾选徽标，悬停 / 键盘焦点使用不同底色与 `outline` 焦点环；缺 PNG 复用 `data-img-fallback="remove"` 与 `.branch-icon:has(> img)` 首字回退，仍可点击。沿用属性底色（`ELEMENT_COLOR` / `ELEMENT_COLOR.neutral`）、圆角与 `--bg-pop/--border-hi/--shadow/--accent*/--on-accent` 主题变量，适配浅色 / 深色 / 自定义主题及中英文。
- 定位：默认紧邻主菜单右侧；右侧不足优先向左翻转；两侧都不足时约束 `max-width` 让选项自动换行；高度超出视口时限制列表高度并在子面板内部滚动。全部选项通过真实 `elementFromPoint` 命中校验，1180×760 与 820×560 均可用。
- 交互：
  - 点击另一形态只调用一次 `Timeline.setStepVariant` 并关闭两层菜单；点击当前形态 / 取消 / 过期目标不写轴、不写历史、不写草稿、不丢重做栈、不改变选区。
  - 主菜单 `Enter` / 空格 / 右方向键展开「更换图标」；子面板方向键 / Home / End 导航、Enter / 空格确认；`Esc` 第一层只关闭子面板并把焦点还给「更换图标」、更新 `aria-expanded=false`，第二层再关闭主菜单；主 Agent 复核后，左右键在选项间移动，Tab 可退回主菜单。保留搜索、多选、输入法与快捷键保护（输入法组字期间不处理，Delete/Backspace 在菜单打开时不删多选）。
  - 打开主菜单时调用 `SkillsBranches.close()`；底栏 `scheduleOpen` / `openMenu` 检测 `.ae-step-menu.on` 后不展开，避免两个菜单互抢焦点。
  - 点击外部、点击主菜单其他操作、滚动底层（文档 capture scroll，忽略子面板内部滚动）、窗口失焦、窗口缩放、切段 / 任何 Timeline 变更、换队、切换语言 / 图标风格、模态框夺焦时清理上下文；唯一节点复用，关闭清空选项与状态。
- 写入语义：
  - 仅变更目标步骤的 `variant`。不带 `params` 的旧版扁平步骤只写顶层 `variant`；带 v4 `params` 对象时浅克隆 `params` 并同步 `params.variant` 与顶层 `variant`；切回基础形态删除顶层与 `params` 中的 `variant`，不写空字符串 / `null` / 伪造素材键。
  - 保留步骤 `id`、角色、基础动作、段、顺序、起点、时长、输入键及容错键、长按、F10、批注、锚点、条件、变量及其他扩展字段；保留另一段、当前指针、多选选区与滚动位置；200 步满段可替换。
  - 不使用删除加插入、`AppSkillsPanel.insertAction`、`Timeline.load` 或整轴归一化；`Timeline.setStepVariant` 只产生一次历史记录与一次非视图 `emitChange`，沿用现有草稿（`Storage.saveDraft`）与队伍轴（`AppTeams.saveActiveAxis`）保存链路；主 `onChange` 同时负责重新渲染四视图、详情 / 编辑条 / 搜索与悬浮窗推送。
- 视图与往返修正：`data/constants.js` 的 `stepActionLabel`、`timeline-lane-view.js`、`timeline-time-view.js`、`app-step-edit.js` 改用 `StepModel.flatten` 读取实际 `variant`，修复仅有 `params.variant` 的步骤在分轨图标 / 标签 / 时间轴 / 编辑条中的识别；按键谱 `timeline-keys.js` 原本已按扁平值投影，其渲染签名与分轨 `contentKey` 都会识别仅 `variant` 变化并重建局部视图。`share.js` 的额外字段编码改读扁平后的 `variant`，保证仅有 `params.variant` 的步骤也参与分享往返；未改分享 / 文件协议。悬浮窗经 `AxisFile.create` 归一化取得顶层 `variant`，既有展示链路无需改动。

## 2. 修改文件清单

| 文件 | 改动 | SHA-256 前 12 位 | 规模（原始 / 有效） |
| --- | --- | --- | --- |
| `js/skills-panel-model.js` | 新增 `stepVariantOf`、`branchTargetOf`、`buildVariantMenu`：仅 `type==='skill'` 且基础动作属于 `BRANCH_ACTIONS`；`params.variant` 优先；未知动作不回退普攻；沿用合法变体过滤与分组 | `F8B25038CF31` | 176 / 143 |
| `js/step-variant.js`（新增） | 纯逻辑 `menu(step, extras)` / `edit(step, variant, extras)`；校验目标与候选、不可变写入 / 同步 / 清理 `variant`，支持 Node `require` | `20AAA55E250E` | 79 / 58 |
| `js/step-variant-menu.js`（新增） | 唯一子面板节点、选项 DOM 渲染（textContent 安全转义 / 缺图回退 / 当前标记 / ARIA）、右侧翻转 / 换行 / 内部滚动 / 视口夹取、键盘导航与 Esc 第一层拦截、外部焦点清理 | `255790BD178F` | 289 / 259 |
| `js/timeline.js` | 新增 `getDocumentId()` 与 `setStepVariant(segment,index,variant,{expectedStep,expectedDocumentId})`；复核文档 / 目标 / 候选；一次历史一次通知；保留选区、指针与步骤身份；对外导出 | `D6E1BD6B42A2` | 625 / 489（≤500） |
| `js/app-axis-editor-tools.js` | 主菜单动态重建（分支时插入 `data-act="variant"`）、`menuCtx` 记录目标步骤与文档标识、显式分发与点击 / 键盘处理、子面板开关回调与失败提示、全局外部清理监听；原四项行为与未知动作不落入批注 | `891C5CC1CDD3` | 457 / 389 |
| `js/skills-branches.js` | `scheduleOpen` / `openMenu` 检测 `.ae-step-menu.on`，右键菜单打开期间不展开底栏悬浮分支 | `73A2ADEAB0E8` | 464 / 418 |
| `js/share.js` | `extraSteps` 读取 `StepModel.flatten(s).variant`，支持仅有 `params.variant` 的步骤分享往返 | `3860A5F1D524` | 219 / 174 |
| `js/app-step-edit.js` | `describe()` 改为读取扁平后的 `variant`，编辑条与跟练预览即时显示新形态名称 | `E86DA9834103` | 148 / 136 |
| `js/timeline-lane-view.js` | 分轨卡片图标按扁平后的 `variant` 调用 `resolveSkillIcon` | `EBAD4F9DA7C0` | 367 / 342 |
| `js/timeline-time-view.js` | 时间轴卡片按扁平后的 `variant` 取形态名称 | `9A5E52E47D7D` | 343 / 300 |
| `data/constants.js` | `stepActionLabel` 先扁平化再取 `variant` / `action`（未改角色数据与注册表） | `D3B633914C94` | 257 / 184 |
| `data/i18n-en-base.js` | 新增 `'更换图标': 'Change icon'`、`'批注': 'Hint'`、`'删除步骤': 'Delete step'`、失败提示两条；未改角色名 / 技能名数据 | — | — |
| `css/style.css` | 主菜单「更换图标」按钮 flex 布局、右侧细折角 `.ae-sub-arrow`、键盘焦点环 | — | — |
| `css/skills-bar.css` | `.step-variant-menu` / `.step-variant-list` / `.is-scroll`、当前项描边与勾选徽标、悬停 / 焦点区分样式与 reduced-motion，复用 `.skill-branch-item` 尺寸与主题变量 | — | — |
| `index.html` | 在 `skills-panel-model.js` 后引入 `js/step-variant.js`、`js/step-variant-menu.js`（均在 `skills-branches.js` / `app-axis-editor-tools.js` 之前） | — | — |
| `tests/unit/skills-panel-model.test.js` | 新增 16 项：`stepVariantOf` / `branchTargetOf` / `buildVariantMenu` 与 `StepVariant.edit` 的 params 优先、同步 / 清理、非法 / 跨角色 / 不可变校验（总 35 → 51） | — | — |
| `tests/unit/timeline-history.test.js` | 加载技能模型与 `StepVariant` 并新增 29 项：`getDocumentId`、原地替换、一次历史 / 通知、选区指针、params 同步 / 清理、撤销重做、过期 / 删除 / 重排 / 换轴 / 注册失效、多选、非当前段、200 步满段（总 65 → 94） | — | — |
| `tests/unit/dom-contract.test.js` | 脚本顺序契约补充 `step-model → step-variant → step-variant-menu → app-axis-editor-tools`（总 19 项） | — | — |
| `tests/e2e/editor-advanced.test.js` | 新增 32 项 Electron 集成测试（总 82 → 114）：真实 CDP 右键图标 + 菜单点击路径、奥古斯塔 / 赞妮 / 同绑 F / 四视图 / 详情 / 编辑条 / 悬停 / 搜索 / 跟练预览 / 互斥 / 键盘 / Esc 分层 / 防误触 / 30 轮 / 主题 / 英文 / 临时缺图与非法登记 / 820 窄窗翻折 / 换行 / 长列表滚动 / 悬浮窗推送 / 分享 / 保存重载 / 200 步虚拟末步；保留原有普通四项断言 | `7D0CB7A3DA0A` | 4776 / 4556 |
| `docs/1.1.0/step-icon-replace/*.png`（新增 11 张） | 真实 Electron 窗口截图（见第 4 节） | — | — |

未改动：主进度清单 `docs/1.1.0/README.md`、`package.json`、`tests/run-all.mjs`、许可证、发布工作流、文件 / 分享版本协议、角色数据与真实技能图标 / 头像 / 存档；除本任务列出的视图扁平读取修正外未重构其他共享模块。

## 3. 历史、保存与测试结果

### 历史与保存次数

- 有效替换：`Timeline.setStepVariant` 仅调用一次 `recordHistory()` 与一次 `emitChange()`（非 `viewOnly`）；主窗口 `Timeline.onChange` 的保存链路由 300ms 防抖触发一次 `Storage.saveDraft` 与一次 `AppTeams.saveActiveAxis`。集成测试在真实右键点击替换后断言：非视图通知 1 次、版本号 +1、`saves.length === 1`、`raw` 含 `wuthering_axis_team_axes_v1`、草稿与队伍轴中 `variant` 均为 `ultimate3`。
- 无操作路径：重复选择当前形态返回 `{ok:true, changed:false}`，点击当前项 / 取消 / 过期目标 / 非法或跨角色形态 / 注册失效均零历史、零通知、零保存、不丢失重做栈。
- 撤销 / 重做：替换后 `undo()` 一次恢复原形态与其余字段，`redo()` 一次恢复新形态；选区与指针在替换当下保留（撤销 / 重做沿用既有 `applySnapshot` 行为清空选区）。

### 实际测试结果（清除 `CI` / `ELECTRON_RUN_AS_NODE` 后串行执行）

| 命令 | 结果 | 说明 |
| --- | --- | --- |
| `npm.cmd run lint` | 退出码 0 | ESLint 全部通过 |
| `node tests/unit/timeline-history.test.js` | 94 / 94 通过 | 原 65 项 + 原地替换 29 项 |
| `npm.cmd run test:unit:skills` | 51 / 51 通过 | 原 35 项 + 形态目标 / StepVariant 16 项 |
| `npm.cmd run test:unit` | 158 / 158 通过 | 轴文件单测回归 |
| `npm.cmd run test:unit:v4` | 68 / 68 通过 | v4 参数 / 字段回归 |
| `npm.cmd run test:unit:share` | 47 / 47 通过 | 分享编解码回归（含扁平 variant 编码） |
| `npm.cmd run test:unit:contract` | 19 / 19 通过 | 含新增脚本顺序契约 |
| `npm.cmd run test:unit:structure` | 7 / 7 通过 | `timeline.js` 有效 489、`step-variant-menu.js` 259、`app-axis-editor-tools.js` 389，均 ≤500 |
| `npm.cmd run test:e2e:advanced` | **114 / 114 通过** | 含真实 CDP 右键与点击、真实键盘事件、截图钩子；原有普通四项菜单断言全部保留 |
| `npm.cmd run test:e2e:skills` | 110 / 110 通过 | 底栏技能分支回归 |
| `npm.cmd run test:e2e:keys-warnings` | 39 / 39 通过 | 按键谱与警告回归 |
| `npm.cmd run test:e2e:main` | 192 / 192 通过 | 主窗口回归 |
| `npm.cmd run test:e2e:compatibility` | 93 / 93 通过 | 兼容矩阵回归（普通步骤四项菜单断言保留） |
| `git diff --check -- . ':(exclude)examples/axes/**'` | 退出码 0 | 无空白错误（仅 Git 的既有 LF/CRLF 提示） |

- 说明：测试前检查未发现其他 Agent 并发 Electron 进程；集成测试全部使用临时 `userData`（`wwaxis-*-e2e-*`）与合成队伍 `['augusta','sanhua','zani']`，未关闭或干扰用户程序，未使用个人样例。
- 最低验收用例覆盖对照：奥古斯塔 R 基础 → 三段 → 二段 → 基础与当前标记、E 3 项 / 重击 2 项 / 普攻不混入强化重击、赞妮普攻 4 项且重斩·终夜仍归 `normal`、赞妮共鸣与解放同绑 F 各只显示 2 项且底栏选中奥古斯塔时按右键目标处理、临时为散华注册共鸣 / 声骸形态（重复与非法登记被过滤、缺图回退首字可选、测试后恢复）、普通与分支步骤交替右键四项 / 五项、双段同索引 / 多选 / 200 步虚拟末步、仅 `params.variant` / 顶层与嵌套 / 旧扁平步骤、取消 / 重复 / 过期 / 跨角色 / 注册失效零副作用、撤销重做 / 保存重载 / 分享编解码 / 四视图 + 详情 / 编辑条 / 悬停 / 搜索 / 跟练预览 / 悬浮窗推送、边缘定位 / Esc 分层 / 30 轮开关。

## 4. 实际运行截图

[截图目录](step-icon-replace/) 共 11 张真实 Electron 窗口截图（`capturePage`，不使用个人轴或修改用户素材）：

| 文件 | 内容 |
| --- | --- |
| [augusta-menu-1180.png](step-icon-replace/augusta-menu-1180.png) | 1180×760：奥古斯塔共鸣解放右键五项菜单，「更换图标」位于「从该步拆分」上方（前置小图标 + 右侧细折角） |
| [augusta-ultimate-options-1180.png](step-icon-replace/augusta-ultimate-options-1180.png) | 奥古斯塔 R 三选一子面板：基础 / 二段 / 三段，基础当前项主题色描边与勾选，真实图标与完整名称 |
| [augusta-before-1180.png](step-icon-replace/augusta-before-1180.png) | 替换前：分轨第 1 步与编辑条显示基础「共鸣解放」 |
| [augusta-after-1180.png](step-icon-replace/augusta-after-1180.png) | 替换后：同一步骤与编辑条显示「共鸣解放三段」，按键 / 时长 / 步骤数 / 总计不变 |
| [zani-normal-4-1180.png](step-icon-replace/zani-normal-4-1180.png) | 赞妮普攻四选一：普攻、强化普攻1、强化普攻2、重斩·终夜，基础当前项标记 |
| [plain-menu-1180.png](step-icon-replace/plain-menu-1180.png) | 无分支步骤右键菜单仅保留原四项（从该步拆分 / 耗时 / 批注 / 删除步骤） |
| [narrow-bottom-right-820.png](step-icon-replace/narrow-bottom-right-820.png) | 820×560 窄窗右下角：主菜单与四选项子面板向左翻折避让，全部选项位于可视区并可点击 |
| [temp-missing-1180.png](step-icon-replace/temp-missing-1180.png) | 临时注册缺图形态：名称首字「测」回退，完整名称与自绘底板保留，仍可选择 |
| [augusta-options-dawn-1180.png](step-icon-replace/augusta-options-dawn-1180.png) | 晨曦主题下子面板与当前项描边 / 勾选 |
| [augusta-options-dark-1180.png](step-icon-replace/augusta-options-dark-1180.png) | 深色主题下子面板与当前项描边 / 勾选 |
| [augusta-options-en-1180.png](step-icon-replace/augusta-options-en-1180.png) | 英文界面：入口 `Change icon`、主菜单与子面板形态名称及当前标记同步翻译 |

重新生成（可选；未设置环境变量时测试不写截图文件）：

```powershell
$env:CI = $null
$env:ELECTRON_RUN_AS_NODE = $null
$env:STEP_ICON_SCREENSHOT_DIR = 'docs/1.1.0/step-icon-replace'
npm.cmd run test:e2e:advanced
```

## 5. 子 Agent 交接时未验证范围与需主 Agent 接入事项

- 未运行完整 `npm.cmd run verify`（含 `test:coverage` 与 `test:perf`）及未列出的其他 Electron 集成套件（悬浮窗窗口、托盘、角色抽屉、跟练、overlay 等）；已按要求完成清单内全部命令并记录结果。
- 悬浮窗链路验证到 `AppOverlay.pushAxisUpdate` 的 `updateAxis` 载荷（含规范化后的各形态 `variant` 与提示），未启动真实悬浮窗窗口做人工目视；文件协议未改，现有悬浮窗渲染直接读取顶层 `variant`。
- 已分别验证中英文、浅色 / 深色 / 自定义主题与 820×560 窄窗；未逐一截图穷举「820×560 + 英文 + 自定义主题」的全部笛卡尔组合（由同一套 CSS 变量与定位 / 换行 / 内部滚动逻辑驱动）。
- 未读取个人轴样例，未修改真实角色数据、技能图标、头像、用户存档或用户正在补充的技能素材。
- 需主 Agent 最终执行：完整 `npm.cmd run verify`、最终人工验收；如需更新 [主清单](README.md#技能分支验收) 的批次统计与验收勾选，由主 Agent 统一维护。
- 维护提示：`js/timeline.js` 当前有效 489 / 500 行，后续继续扩展该共享文件时需留意结构预算；新增技能形态仍只需在 `assets/skills/{charId}/` 补 PNG 并在 `CHARACTER_EXTRA_ICONS[charId]` 追加 `[素材键, 显示名, 基础动作]`，无需修改任何 UI 或分支判断代码。

## 6. 主 Agent 复核 · 2026-12-24

- 修正子菜单左翻时的指示符和左方向键导航。高级编辑 115/115，含窄窗和键盘往返。
- 首轮新增悬浮窗实测 3 项，二段、三段失败，基础形态通过。定位到 `desktop/runtime/keymap.js` 丢弃形态字段。现保留合法素材键，优先采用 v4 参数，不改变基础动作键位与时长。运行时单测 205/205，悬浮窗 247/247。
- 修复后串行运行 `npm.cmd run verify`，退出码 0。37 组单测 1,718 项，9 组 Electron 集成测试 863 项，共 2,581 项通过，0 失败。语句和行覆盖率 88.56%，分支 80.25%，函数 83%。首屏 156 ms，200 步分轨 240 fps、按键谱 238.6 fps。Browser + Tab 反复切换后 243.7 MB，通过本地 <250 MB 门槛。按键谱滚动后曾达 257 MB，最终全部进程工作集 433.3 MB。
- [主清单](README.md#右键更换技能图标验收)已更新。未进行真实游戏与物理多屏人工验收，未打包发布。
