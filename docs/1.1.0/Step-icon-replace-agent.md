# WWAxis 1.1.0 · 工作区右键更换技能图标

你是负责此功能的子 Agent。请在现有工作区直接实施、测试、截图并交接。只改本任务需要的代码和文档，保留其他 Agent 和用户的已有改动。主 Agent 负责最终联合验收。

## 1. 用户要解决的问题

玩家把某个技能形态放错了，希望直接在原步骤上改正。以奥古斯塔为例，右键循环轴第 10 步的共鸣解放 R，菜单第一项为「更换图标」，紧接着是原有的「从该步拆分」「耗时」「批注」「删除步骤」。点击「更换图标」后，能选择基础共鸣解放、共鸣解放二段或共鸣解放三段。选中三段后，第 10 步立即变为三段，仍是 R，原有起点 11.4 秒、耗时 2.8 秒和总计 11 步均不变。数字仅为用户截图示例，测试请用合成队伍和轴，禁止写死。

此功能适用于**所有已登记及以后新增多形态技能的角色**。仅在当前步骤所属角色的同一基础动作内换形态。底部技能栏负责新增步骤，右键菜单负责替换已有步骤。两处共享图标与分组规则，写轴操作必须分开。

视觉参照见 [奥古斯塔三种共鸣技能](skill-branches/augusta-resonance-1180.png)、[晨曦主题高亮](skill-branches/zani-resonance-dawn-1180.png)、[窄窗四选一](skill-branches/zani-normal-zh-820.png)和[缺图回退](skill-branches/camellya-missing-1180.png)。右键弹层锚定在步骤菜单附近，勿要求玩家移到底栏。用户截图中底部与右键同时展开仅用于说明对应关系，实现时避免两个菜单互抢焦点。

## 2. 先读这些实现

- [主清单](README.md#技能分支验收)和[技能分支交接](Skill-branches-handoff.md)记录了上次验收和注册方式。先检查当前工作区差异，不要还原、覆盖或暂存原有改动。
- `js/app-axis-editor-tools.js` 的 `bindSurface` 从 `.tl-step` 取得 `segment/index`，经 `menuCtx` 打开 `.ae-step-menu`。检查 `ensureStepMenu`、`showStepMenu`、`onStepMenuClick`、`hideStepMenu`。现有点击处理会先关闭菜单并清空上下文，未识别的操作还可能落入批注分支。显式处理新动作并及时返回。
- `js/app-axis-editor.js`、`js/app-shortcuts.js` 管理 Esc 和快捷键。样式在 `css/style.css`、`css/skills-bar.css`，翻译参考 `data/i18n-en-base.js`。
- `data/constants.js` 的 `CHARACTER_EXTRA_ICONS`、`getCharacterExtraIcons`、`getExtraSkillIcon`、`resolveSkillIcon`、`stepActionLabel` 提供现有数据。用 `js/skills-panel-model.js` 的合法变体过滤与分组逻辑。参照 `js/skills-branches.js` 和 `js/app-skills-panel.js`，按需提取小型共用选项构造或渲染函数，勿复制第二份角色表，也勿直接调用底栏插入回调。
- 检查 `js/timeline.js`、`js/step-model.js`、`js/axis-file.js`、`js/share.js` 的字段优先级与历史机制。留意 `js/timeline-lane-view.js` 的局部更新和 `js/timeline-keys-view.js` 的渲染签名能否识别仅变更 `variant` 的步骤。

## 3. 菜单交互

1. 覆盖工作区分轨、按键谱、扁平、时间轴四种视图，启动轴和循环轴都可用。右键图标、键帽或同一步的卡片，都以右键命中的步骤为准。底栏当前角色、左键选中的步骤、多选集合、当前编辑段均不能替代这个目标。
2. 只有 `type === 'skill'` 且该角色该基础动作至少有一个合法附加形态时才出现「更换图标」。建议用 `data-act="variant"`，前置与现有风格一致的小图标，右侧用细折角提示有子菜单。普通技能无额外形态、切人、注释、协奏、未知动作、缺角色数据时保留原四项和原顺序。菜单为复用节点，每次打开重新计算可用项并重新测量尺寸。无分支时不要留下隐藏的第五个 `button[data-act]` 影响现有契约。
3. 推荐点击「更换图标」展开紧邻主菜单的轻量子面板。默认向右，靠右边缘向左翻转，必要时上下避让或原位切换到有返回入口的二级菜单。以可视区约束位置和高度，长列表换行或内部滚动，不能被轨道、滚动容器裁切。1180×760 和 820×560 均要可点。不要再打开确认框。
4. 基础形态排第一，其余按注册顺序显示真实图标与完整名称。当前形态用主题色描边和勾选标记，悬停和键盘焦点需与当前项可区分。缺 PNG 时用名称首字回退，形态仍可选。沿用属性底色、圆角与主题变量，适配浅色、深色、自定义主题及中英文。英文入口建议用 `Change icon`。动态名称安全转义。
5. 点击另一形态只替换一次并关闭菜单。点击当前形态或取消时不写轴，不改变选区、草稿、历史与重做栈。替换菜单无拖拽新增行为。打开时关闭底栏悬停分支，防止鼠标经过底栏误展开。
6. 支持键盘操作，Enter 或右方向键展开，方向键移动焦点，Enter 或空格确认，Esc 先退回主菜单并将焦点还给「更换图标」，再按 Esc 关闭主菜单。保留已有搜索、多选、输入法和快捷键保护。正确提供展开状态、当前形态和可访问名称。点击外部、改视图、切段、切队、滚动底层、失焦或打开更高层弹窗时清理上下文。子菜单内部滚动不应关闭自身。

## 4. 数据与写入约束

- 以 `StepModel.flatten(step)` 读取实际值，用 `charId + action` 取候选。不要按按键字符串、标题、图片前缀或当前底栏角色判断。普攻与重击同为 LMB 也须分开。两个动作自定义为相同键时仍分组独立。
- 支持现有 `resonance / echo / ultimate / normal / heavy / dodge / jump`。使用现有 `rawAction` 过滤非法注册，防止未知动作错误回退到普攻。按素材键去重，同名不同键保留。后续仅需在 `assets/skills/{charId}/` 补齐 PNG 并在注册表加入 `[素材键, 显示名, 基础动作]`，无需新增角色判断。已注册的形态补图刷新即可。
- 建议增加可单测的原地更新方法，如 `Timeline.setStepVariant(segment, index, ...)`。打开时记录目标段、索引、原步骤引用或可靠身份，提交前复核当前文档、目标及候选仍有效。菜单打开后若步骤已被删除、重排、换轴或数据已失效，安全取消，不能改到同索引的新步骤。
- 采用不可变更新，仅变更目标步骤的 `variant`。当前数据含 v4 `params` 时克隆并同步 `params.variant`，注意读取时 `params` 优先。恢复基础形态时同时删除顶层和 `params` 中的 `variant`，不写空字符串、`null` 或伪造的基础素材键。不要在原对象上先改再记历史。
- 不调用删除后再插入、`AppSkillsPanel.insertAction`、`Timeline.load` 或整轴重新归一化。保留步骤 ID、角色、基础动作、段、顺序、起点、时长、键位及容错键、长按、F10、批注、锚点、条件、变量和其他扩展字段。保留另一段、当前指针、选区与滚动位置。多选时只改右键这一项，200 步满段也允许替换。
- 每次有效替换只产生一次历史操作和一次正常变更通知，沿用现有草稿及队伍轴保存链路。注意 `Timeline.setSegmentSteps` 当前会执行 `selection.clear()`，即便传 `preserveCursor` 也不保留多选。请用局部更新或显式保留选区的窄接口，勿改变其他调用方默认行为。撤销一次恢复原形态，重做一次恢复新形态。
- 更新后立即核对分轨、按键谱、扁平、时间轴、步骤详情、编辑条、悬停提示、搜索和后续跟练预览。仅图标和形态名称变化，基础按键、CD、模拟结果和总时长保持不变。检查保存重载、分享往返及悬浮窗已有展示链路，不改文件版本和协议。

## 5. 最低验收用例

| 合成场景 | 预期 |
| --- | --- |
| 奥古斯塔共鸣解放 R | 基础 → 二段 → 三段 → 基础，菜单当前标记正确，步骤数量和所有时间不变 |
| 奥古斯塔共鸣技能 E、重击 | 分别有 3 项和 2 项。右键普攻不混入强化重击 |
| 赞妮普攻 | 普攻、强化普攻1、强化普攻2、重斩·终夜共 4 项。重斩·终夜仍归 `normal` |
| 赞妮共鸣技能和解放同绑 F | 分别只显示自己的 2 项。底栏选中其他角色时仍按右键目标处理 |
| 临时为无分支角色注册声骸或跳跃形态 | 即时生成入口，缺图可选，重复或非法登记不误入。测试后恢复临时数据 |
| 无分支步骤与有分支步骤交替右键 | 原四项与新增五项正确切换，拆分、耗时、批注、删除功能不变 |
| 双段同索引、多选、200 步虚拟末步 | 只改目标，选区、滚动和指针稳定，不触发容量拒绝 |
| 仅有 `params.variant`、顶层和嵌套同时存在、旧版扁平步骤 | 正确识别当前形态，切回基础无残留。对比前后对象，除形态字段外其余数据不变 |
| 取消、重复选择、过期目标、非法或跨角色形态 | 零历史、零保存、不丢重做，不写其他步骤 |
| 撤销重做、保存重载、分享编解码 | 基础与变体正确往返，各视图立即同步，无旧图缓存 |
| 边缘定位、Esc 分层、连续开关 30 轮 | 无越界、穿透、残留菜单、重复回调或快捷键误触 |

## 6. 测试与交付

优先补充现有 `tests/unit/timeline-history.test.js`、`tests/unit/skills-panel-model.test.js` 和 `tests/e2e/editor-advanced.test.js`。可拆出独立测试辅助模块。注意 `editor-advanced.test.js` 和 `editor-compatibility.test.js` 都有普通菜单四项断言，保留这些检查，另测有分支时五项顺序和实际命中。至少一条使用 Electron 真实右键输入与菜单点击路径，不要只调用内部函数。

使用临时 userData 和合成样例，确认没有其他 Agent 并发跑 Electron。不要关闭用户打开的程序。清除本次测试进程的 CI 与 ELECTRON_RUN_AS_NODE 后，按顺序运行并记录每项结果。

```powershell
$env:CI = $null
$env:ELECTRON_RUN_AS_NODE = $null
npm.cmd run lint
node tests/unit/timeline-history.test.js
npm.cmd run test:unit:skills
npm.cmd run test:unit
npm.cmd run test:unit:v4
npm.cmd run test:unit:share
npm.cmd run test:unit:contract
npm.cmd run test:unit:structure
npm.cmd run test:e2e:advanced
npm.cmd run test:e2e:skills
npm.cmd run test:e2e:keys-warnings
npm.cmd run test:e2e:main
npm.cmd run test:e2e:compatibility
git diff --check -- . ':(exclude)examples/axes/**'
```

- 业务模块有效代码不超过 500 行。新增模块时核对脚本顺序、契约和依赖，避免扩大共享文件改动。不得放宽既有阈值或删减断言。完整 `npm.cmd run verify` 由主 Agent 最终执行。
- 截图放至 `docs/1.1.0/step-icon-replace/`，至少包含奥古斯塔右键五项、R 三选一与当前标记、替换前后对照、赞妮四选一、窄窗右下角避让、无分支四项、临时缺图回退。用真实 Electron 截图，勿修改用户素材或使用个人轴。
- 在 `docs/1.1.0/Step-icon-replace-handoff.md` 记录改动文件、数据复用方式、历史与保存次数、测试新增项与结果、截图链接、未验证范围及需主 Agent 接入的内容。完成后直接回复交接摘要。
- 保持 1.1.0 版本、许可证、发布工作流、主清单与包配置不变。不要读取或修改 `examples/axes/`，不要修改真实角色数值、技能图标、头像或用户存档。禁止清理、重置、提交、推送、打包或发布。
