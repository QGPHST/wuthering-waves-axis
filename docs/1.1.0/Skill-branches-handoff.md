# WWAxis 1.1.0 · 工作区技能栏多形态技能分支交接

> 2026-12-22 · 版本保持 `1.1.0`；未提交、未推送、未打包、未发布、未改 `package.json` / `tests/run-all.mjs` / 主进度清单 / 性能门槛。
> 仅使用临时 `userData` 与测试合成数据；未读取或修改 `examples/axes/`、真实存档及用户正在维护的技能图标素材。
> 已保留工作区全部既有改动（Agent A 分轨调时修复、Agent B P3 内存优化、MITNC-1.0 许可证、其他 Agent 文档）。

主 Agent 补验见[技能分支验收](README.md#技能分支验收)。以下第 1–3 节和第 6–7 节保留子 Agent 交接时的实现、文件摘要、测试与待办。第 4 节截图已用复核后的版本重新生成。

## 1. 实现概览

数据流（全角色共用，无任何角色专属条件）：

```
CHARACTER_EXTRA_ICONS[charId] = [[素材键, 显示名, 基础动作], ...]
  → getCharacterExtraIcons()            归一化并补 rawAction（旧字段 action / label / src 不变）
  → SkillsPanelModel.groupSkillBranches()  纯分组：基础卡原序、组内基础项在前、合法变体按登记顺序去重、按素材键去重
  → SkillsBranches.createCard()          渲染 9 张主卡；有变体的主卡获得分支入口（可聚焦、aria-haspopup）
  → 悬停 / ↑ 在 body 上的唯一弹层 #skill-branch-menu 展开（上方、13px、尖角对准卡片中心）
  → 选择基础项 / 分支项 → 点击或拖拽写入 Timeline（基础技能或带 variant 的形态）
```

- 主卡固定 9 张：切人 / 共鸣技能 / 声骸技能 / 共鸣解放 / 普攻 / 重击 / 闪避 / 跳跃 / 注释；同一基础动作的多个专属图标合并为主卡上的分支入口，不再作为额外卡平铺。无变体的动作保持原点击/拖拽交互（无 tabindex / aria 菜单属性）。
- 基础技能仍走 `{type:'skill', charId, action}`，分支形态走 `{type:'skill', charId, action, variant}`；按键、时长、冷却、模拟、分享、保存、撤销 / 重做完全沿用现有 `normalizePayload` / `Timeline.insertStep` / `AppStepPanel.selectInsertedStep`，未改数据格式或 v4 逻辑。
- 主卡显示改为预览确认的紧凑设计：72px 高、37px 图标、名称 + 键帽 `<kbd>` + 冷却 / 提示；键位来自 `AppSettingsInput.stepKeyLabel`（E/Q/R/LMB/长按 LMB/Shift / RMB/空格/切人键），冷却来自 `getSkillCdLabel`；窄窗（容器 ≤900px）改为更紧凑的上下图文布局（自动高度），保证 820×560 下时间轴仍 ≥150px 且分轨/按键谱无溢出。
- 分支弹层：`position: fixed` 挂在 `body`（`z-index: 900`，低于抽屉 930 / 弹窗 960/1100），`padding:7px`、圆角 13px、主题变量 `--bg-pop/--border-hi/--shadow/--ink/--accent-line` 自动适配浅色 / 深色 / 自定义主题与中英文；桌面单项 112px、图标 48px，≤900px 视口单项 96px、图标 40px。基础项在前，合法变体按登记顺序排列；选项多时自动换行，上方空间不足时弹层内滚动（`is-scroll`）不漏项。
- 交互细节：
  - 悬停主卡 60ms 展开；已展开时横移到另一分支主卡立即切换并复位旧卡 `aria-expanded`；移出 180ms 后收起；主卡与弹层间 14px 透明桥接区 + 13px 间距，移入弹层不闪烁。
  - 单击主卡始终插入基础技能（即使弹层已展开），单击分支项只插入所选项一次并收起；选择后技能栏会重建，用 `suppressHover` 防止静止指针在新卡上立刻重新展开，任意 `pointermove` / `pointerdown` 后恢复悬停。
  - 主卡与分支项都可拖拽：沿用 `text/plain` 的 `{source:'skill-card', payload}` 载荷；主卡拖拽收起弹层，分支项拖拽期间保持弹层与其拖拽源不被卸载，`dragend` / 落点后清理 `.dragging` 与状态。
  - 键盘：主卡 `tabindex="0"`；`↑` 展开并聚焦基础项（`↓/←/→/Home/End` 几何导航、循环），`Enter`/空格选择，`Esc` 只在弹层层拦截（capture + `stopImmediatePropagation`），关闭后焦点回到触发主卡，不清空时间轴选区、不触发底层快捷键；焦点在弹层内时指针移出不关闭。
  - 收起触发：点击外部、点击另一区域、切角色、换队、切启动/循环段、切布局、切到设置等非编辑页、打开角色抽屉或 `promptDialog` 弹窗（含程序化打开经 focusin）、技能栏重建（`AppSkillsPanel.render()` 开头统一关闭）、窗口失焦、窗口缩放；唯一的 `#skill-branch-menu` 节点懒创建并复用，关闭时清空子节点与定时器，连续开关 30 轮无残留节点 / 重复回调 / 遗留定时器。
- 经典布局未改：仍按原 `createSkillCard` / `extraDefsFor` 显示三行角色技能面板与全部专属卡（赞妮 5 张专属卡仍平铺，合计 29 张）；角色详情「其他图标」与旧轴读取逻辑未改；`getCharacterExtraIcons` 的 `action` 未知回退行为保留，仅新增 `rawAction` 供分支分组校验。

## 2. 修改文件清单

| 文件 | 改动 | SHA-256 前 12 位 | 规模 |
| --- | --- | --- | --- |
| `js/skills-panel-model.js` | 新增 `BRANCH_ACTIONS`、`VARIANT_KEY_RE`、`collectBranchVariants`、`groupSkillBranches`；非法登记（缺字段 / 非法键 / 非可扩展动作 / 未知 rawAction 被旧读取回退成 normal）不会挂到普攻或协奏；同名不同键保留、同键只取首次 | `622294FD21EB` | 146 行 / 有效 118 |
| `js/skills-branches.js`（新增） | 工作区主卡渲染 + 分支弹层（定位 / 尖角 / 换行 / 滚动 / 悬停 / 键盘 / 点击 / 拖拽 / 全局关闭与清理）；唯一弹层节点、一次性全局捕获监听 | `47AF7C365B2F` | 455 行 / 有效 411 |
| `js/app-skills-panel.js` | `render()` 开头关闭弹层；`renderStudio()` 改用单行主卡数据 + `groupSkillBranches` + `SkillsBranches.createCard`，移除工作区专属卡平铺；经典布局路径不动 | `253283420CC0` | 533 行 / 有效 467（≤500） |
| `css/skills-bar.css` | 新主卡视觉（72px / 37px 图标 / 键帽 / 冷却 / 焦点环）；窄容器紧凑上下排布；分支弹层、选项、图标、尖角、动画（仅 opacity，不影响定位测量）与 reduced-motion | `166A416979AC` | 383 行 |
| `data/constants.js` | `getCharacterExtraIcons` 每项新增 `rawAction`（保留原 `action` 回退与全部旧字段） | `DC25626E344C` | 257 行 |
| `data/i18n-en-base.js` | 新增 `'技能分支': 'Skill variants'`（弹层 aria-label） | `CEC04B188E71` | 482 行 |
| `index.html` | 在 `skills-panel-model.js` 之后、`app-skills-panel.js` 之前引入 `js/skills-branches.js` | `12C5DB73F323` | 1192 行 |
| `tests/unit/skills-panel-model.test.js` | 新增 8 项分支分组单测（总 35 项）：原序 / 基础项在前 / 去重 / 同名不同键 / 未知动作回退防护 / 非法键与缺失条目 / 不修改输入 / 动作集合 | `3FAD165EE6E0` | 182 行 |
| `tests/unit/dom-contract.test.js` | 脚本顺序断言补充 `skills-panel-model → skills-branches → app-skills-panel` | `05AB31CFC3ED` | 438 行 |
| `tests/e2e/skills-bar.test.js` | 原 3 项“赞妮 14 张专属卡”断言替换为 26 项技能分支测试（合并分组 / 悬停几何 / 切组 / 无分支 / 外部点击 / 主卡点击 / 分支点击 / 键盘 / Esc 选区 / 拖拽 / 数据驱动与非法数据 / 多选项换行 / 奥古斯塔 / 关闭场景 30 轮 / 主题 / 英文 / 820 窄窗 / 截图钩子）；总项数 80 → 103 | `94710E586B3D` | 1859 行 |

未改动：`js/app-char-detail.js`、经典布局样式、`js/timeline*.js`、`js/step-model.js`、`js/axis-v4.js`、共享层与其他 Agent 文件；未改版本号、`package.json`、`tests/run-all.mjs`、主清单、工作流、性能门槛与用户素材。

## 3. 实际测试结果（清除 `CI` / `ELECTRON_RUN_AS_NODE` 后串行执行）

| 命令 | 结果 | 耗时 | 说明 |
| --- | --- | --- | --- |
| `npm.cmd run lint` | 退出码 0 | — | ESLint 全部通过 |
| `npm.cmd run test:unit:skills` | 35/35 通过 | — | 原 27 项 + 分支分组 8 项 |
| `npm.cmd run test:unit:contract` | 19/19 通过 | — | 含新增脚本顺序契约 |
| `npm.cmd run test:unit:structure` | 7/7 通过 | — | 新模块有效 411 行、`app-skills-panel` 有效 467 行，均 ≤500 |
| `npm.cmd run test:e2e:skills` | **103/103 通过** | 34.1s | 含真实 CDP 鼠标悬停 / 点击、CDP 键盘事件、真实拖拽事件、主题 / 语言 / 820×560 窄窗 |
| `npm.cmd run test:e2e:keys-warnings` | 39/39 通过 | 25.4s | E1/E2 回归 |
| `npm.cmd run test:e2e:main` | 192/192 通过 | 54.3s | 主窗口集成回归 |
| `npm.cmd run test:e2e:compatibility` | 93/93 通过 | 43.4s | G1 54 组矩阵（820/1180/1920 × 100/125/150% × 中/英 × 浅/深/自定义）全部通过 |
| `npm.cmd test`（全量单测 + 9 组 Electron 集成） | **退出码 0** | 291.3s | 全量运行在新增“多选项换行”断言之前完成（当时 skills 102 项，集成合计 819 项全部通过，单元测试与结构 / 依赖图全部通过）；随后单套追加该 1 项后 `test:e2e:skills` 复跑 103/103 通过 |
| `git diff --check -- . ':(exclude)examples/axes/**'` | 退出码 0 | — | 无空白错误 |

- 覆盖的用户场景：赞妮（5 个专属图标 → 3 个分支入口；`重斩·终夜` 按基础动作 `normal` 归入普攻组）、奥古斯塔（`resonance2/3`、`ultimate2/3`、`enhanced-heavy` 分组）、无分支角色（椿 / 散华 / 守岸人）及运行期动态登记的其他角色；悬停 / 横向切换 / 切组 / 无分支卡 / 点击主卡 / 点击与拖拽分支 / 键盘全流程 / Esc 层级 / 外部点击 / 切角色 / 换队 / 切段 / 切布局 / 切页 / 抽屉 / 弹窗 / 失焦 / 缩放 / 30 轮开关 / 主题 / 英文 / 820×560。
- 未运行（留主 Agent 在全量验收中执行）：`npm.cmd run verify`（含 `test:coverage` 覆盖率门槛、`test:perf` 性能预算）、`test:perf:memory*`、其余专项性能脚本。

## 4. 实际运行截图

[截图目录](skill-branches/) 包含 11 张 Electron 窗口截图。使用临时 `userData` 与合成的三人队伍，主位分别为赞妮、奥古斯塔和椿。椿的缺图形态只在测试页临时登记。

| 文件 | 内容 |
| --- | --- |
| `zani-bar-1180.png` | 1180×760 工作区：9 张新主卡（赞妮 3 个分支入口），无弹层 |
| `zani-resonance-1180.png` | 悬停「共鸣技能」：上方两选项「共鸣技能 / 强化共鸣技能」、48px 图标、尖角对准、13px 间距 |
| `zani-normal-1180.png` | 悬停「普攻」：四项「普攻 / 强化普攻1 / 强化普攻2 / 重斩·终夜」按基础动作分组 |
| [晨曦主题](skill-branches/zani-resonance-dawn-1180.png) | 赞妮共鸣技能，指针悬停在强化形态上 |
| [奥古斯塔](skill-branches/augusta-resonance-1180.png) | 共鸣技能基础、二段与三段 |
| [缺图回退](skill-branches/camellya-missing-1180.png) | 临时登记的声骸技能二段，缺图时显示首字「声」 |
| `zani-resonance-mist-1180.png` | 浅色默认主题（mist）下分支弹层 |
| `zani-resonance-midnight-1180.png` | 深色主题（midnight）下分支弹层 |
| `zani-resonance-custom-1180.png` | 自定义主题（bg `#1b2436` / accent `#e8a45c`）下分支弹层 |
| `zani-resonance-en-1180.png` | 英文界面：主卡与弹层选项、标题按单词换行 |
| `zani-normal-zh-820.png` | 820×560 窄窗：紧凑主卡 + 中文四项弹层全部在视口内可点 |

重新生成（可选，不设置环境变量时测试不会写文件）：

```powershell
$env:SKILL_BRANCH_SHOT_DIR = 'docs/1.1.0/skill-branches'
npm.cmd run test:e2e:skills
Remove-Item Env:SKILL_BRANCH_SHOT_DIR
```

## 5. 后续新增技能图标的方法（无需修改 UI 代码）

1. 放置素材：`assets/skills/{charId}/{素材键}.png`（白色描边图标；界面会自动叠加属性色底与深色渐变，SVG 会自动留内边距；缺图时回退为名称首字）。素材键需匹配 `^[a-z0-9-]{1,40}$`。
2. 在 `data/constants.js` 的 `CHARACTER_EXTRA_ICONS` 中登记一行（追加即可，顺序即菜单变体顺序）：
   ```js
   ['{素材键}', '显示名称', '基础动作'],
   ```
   `基础动作` 只能取自 `resonance / echo / ultimate / normal / heavy / dodge / jump` 之一（例如普攻派生写 `normal`，即使显示名是「重斩·终夜」）；切人 / 协奏 / 注释 / 未知动作会被分组逻辑忽略，不会误并入普攻。
3. 新增角色：在 `data/characters.js` 等现有角色数据中加入该角色后，上述登记自动生效；若角色还没有基础技能图标，沿用现有 `assets/skills/{charId}/resonance.png` 等约定。
4. 英文文案：新显示名在 `data/i18n-en.js` 的 UI 词典补一项（如 `"显示名称": "English Name"`）；基础动作名、键位名与现有冷却文案已翻译。
5. 验证：`npm.cmd run test:unit:skills`、`npm.cmd run test:unit:kits` / `test:unit:data`（角色包与素材完整性）、`npm.cmd run test:e2e:skills`、`test:e2e:compatibility`。非法 / 重复登记会被过滤且整栏不消失；同一素材键只取首次登记，同名不同键保留。

## 6. 未验证范围与注意事项

- 未做真人鼠标 / 触控板手感与悬停延迟的主观调校（60ms 展开 / 180ms 收起来自预览原型；自动化用 CDP 真实鼠标事件与 PointerEvent 验证几何与切换）。
- 触屏 / 手写笔：`pointerType === 'touch'` 不触发展开（单击主卡插入基础技能）；未提供触屏长按分支入口。
- 弹层“选项多到上方放不下时在弹层内滚动”的分支已实现并做过 13 项自动换行测试，但极端矮窗口下的内部滚动未单独自动化；未做读屏软件人工验收（已提供 `role=menu/menuitem`、`aria-haspopup/expanded/controls`、`aria-label`、焦点环与完整键盘操作）。
- 经典布局、角色详情其他图标、旧轴兼容读取仅做回归验证（全量 `npm test` 通过），未做独立视觉走查；未做真实游戏内、实体键鼠、混合 DPI 多屏与长时间挂机验证。
- 工作区新主卡比旧卡片高（桌面 72px，820 窄窗紧凑自动高度），会占用略多纵向空间；1180×760 时间轴仍约 381px、820×560 仍 ≥150px 且 G1 矩阵无溢出。若后续继续加高卡片，需同步关注 820×560 分轨 / 按键谱容器溢出。
- 新增约 2 个键帽 / 文本节点/主卡（共 9 张，增量很小），性能 / 内存预算未重测，由主 Agent 的 `verify` 确认。

## 7. 原交接清单（复核结果见第 8 节）

1. 合并本轮 10 个改动文件、`docs/1.1.0/Skill-branches-handoff.md` 与 `docs/1.1.0/skill-branches/` 的 8 张截图；构建 / 打包前确认 `index.html` 新增脚本已随之分发（桌面安装包读取源目录，无需改构建配置）。
2. 更新主清单 / README 测试计数：分轨、技能栏与单步编辑集成 **80 → 103（+23）**；集成测试合计相应 +23（按其他 Agent 最新数字累加）；结构预算与契约项数不变（19 / 7）。
3. 在合并候选上串行执行完整 `npm.cmd run verify`（含 `test:coverage` 与 `test:perf`）及可选 `test:perf:memory*`，确认新增 CSS / DOM 未触碰覆盖率与性能预算；`test:unit:pack-sync` / `test:unit:data` 已随全量 `npm test` 通过，但新增图标时需再跑。
4. 主进度清单的「技能分支」条目与截图归档由主 Agent 统一更新（本轮按要求未改主清单）；若需要把真实截图替换为最终验收环境截图，可直接用第 4 节命令重拍。

## 8. 主 Agent 复核

在本地 1.1.0 工作区接入前述 10 个文件，沿用现有单测与集成入口。`index.html` 按顺序加载模型、分支和技能栏，`package.json` 的 `js/**/*` 和 `css/**/*` 已覆盖新增文件。打包前仍需检查候选提交是否包含这些文件。

- **拖放**　原用例手动派发 `dragstart`，即使按钮没有 `draggable` 也能通过。现由整张按钮发起拖动，内部图片关闭独立拖动。用 CDP 从文字区域按下并移动，验证 Chromium 发出受信任的 `dragstart`、正确携带形态，随后主动取消并检查无写轴。成功落点另用 `DataTransfer` 和实际轨道坐标验证。取消、失焦、重绘都会清理拖动状态。
- **界面与焦点**　恢复预览的上折角和高亮，插入位置提示靠右。弹层优先在名称与提示之间平移，空间不足时上移，悬停通道随之延长。快速划过会取消尚未触发的展开。滚动只发生在列表内，键盘切换会让焦点项保持可见。
- **新增 7 项回归**　快速移出与折角、标题避让与可拖动属性、普通及强化技能文件与分享往返、同绑 F 的两个动作独立、浏览器原生起拖与取消、临时缺图仍可写轴、81 项菜单首尾滚动。保留原有 13 项换行和 30 轮清理测试。分轨、技能栏与单步编辑现为 **110 项**。
- **复测过程**　第一轮 107/109。角色名周围的额外留白令常规间距从 13px 增至约 32px，已修正。晨曦与薄雾共用白底，保留原三种背景色差异检查，另核对四种主题的边框及展开卡片底色。追加同键用例后独立复跑 110/110。分支模块有效代码 416 行。
- **范围**　11 张截图均来自 Electron 合成队伍，未改角色素材。完整门禁与内存结果见[主清单](README.md#技能分支验收)。仍需人工核对实体鼠标、触控板、读屏软件及混合 DPI 多屏。
5. 保留其他 Agent 的改动与 MITNC-1.0 许可证；本轮未改版本号、未提交、未推送、未打包、未发布；运行时 Electron 已全部退出（交接时 `Get-Process electron` 为 0）。
