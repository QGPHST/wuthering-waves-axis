# C2 交接 · 底部技能栏与技能插入（2026-12-20）

> **主 Agent 复核完成**　B2 已接入真实选区、头像和分轨拖放，原测试替身已移除，测试入口与 A2 断言已更新。以下是接入前的交接记录，最新接口、截图和验收结果见 [1.1.0 清单](README.md)。

C2 功能已完成并通过独立单测、Electron 集成测试、ESLint、模块契约与结构预算。本条记录仅交付 C2 范围，未改版本号、未提交、未推送、未发布，未读取或修改 `examples/axes/` 个人样例；进度清单由主 Agent 联调 B2 后统一更新。

## 一、修改文件

**新增**

- `js/skills-panel-model.js`：纯逻辑（当前角色选择、载荷校验、选区 / 落点 / 满段计算），Node 可直接 require。
- `css/skills-bar.css`：仅作用于 `.page-editor[data-layout="studio"] .skills-panel.c2-bar` 的单行当前角色技能栏样式，保留经典布局样式。
- `tests/unit/skills-panel-model.test.js`：27 项单测。
- `tests/e2e/skills-bar.test.js`：24 项 Electron 集成测试（含截图输出开关 `C2_SCREENSHOT_DIR`）。
- `docs/1.1.0/c2-skills-1180.png`（1180×760）、`docs/1.1.0/c2-skills-820.png`（820×560）：实际界面截图。

**修改（最小接入）**

- `js/app-skills-panel.js`：统一工作区改为「当前角色一行 10 个动作」；新增并导出 `selectCharacter`、`insertAction`、`getSelectedCharacter`；注释卡与 `+ 注释` 走弹窗流程；布局切换后按经典 / 工作区形态重绘；`insertAction` 复用 `Timeline.setActive` + `Timeline.insertStep`（每次成功仅一次插入与一条撤销记录）。
- `index.html`：引入 `css/skills-bar.css` 与 `js/skills-panel-model.js`（位于 `app-skills-panel.js` 前）。
- `data/i18n-en-base.js`：新增 C2 文案（`添加说明`、`插入第 {n} 步后`、`追加到段尾`、`当前段已达上限 {n} 步`、空队提示、注释复核提示）。

**未修改（按文件边界）**

- 未改 `js/timeline*.js`、`js/app-step-panel.js`、`js/main.js`、C1 角色抽屉文件、存储与悬浮窗模块。
- 未改 `tests/run-all.mjs`、`package.json`、`tests/e2e/main-window.test.js`（由主 Agent 统一维护测试入口与主窗口断言）。

## 二、接口签名（C2 ↔ B2）

```text
AppSkillsPanel.selectCharacter(charId): boolean
  仅当 charId 为字符串且在队伍内时切换当前角色并重绘技能栏；
  不写入任何步骤、不打开角色抽屉；非法 ID 返回 false。

AppSkillsPanel.insertAction(payload, { segment, index } = {}): boolean
  payload:
    { type: 'skill',  charId, action }   技能动作（可带 duration 等附加字段）
    { type: 'switch', to }               显式切人
    { type: 'note',   text }             注释（text 去首尾空白，空白拒绝）
  segment: 'startup' | 'loop'；缺省为 Timeline.getActive()
  index: 显式目标间隙，0 = 段首，段长 = 段尾；缺省时读取 B2 选区：
         AppStepPanel.getInsertAfterIndex(segment)，-1 / 不存在 → 追加段尾。
  成功返回 true；非法载荷 / 段 / 落点 / 满段返回 false。
  清除及写入顺序：先校验目标段、落点、容量 → 需要时切段 → Timeline.insertStep 一次
  → 若存在 AppStepPanel.selectInsertedStep(segment, index) 则调用一次 → 重绘工作区技能栏。

AppSkillsPanel.getSelectedCharacter(): string
  返回当前技能栏角色 ID（无队伍为空字符串）。
```

- 拖拽沿用既有 `text/plain` 数据 `{"source":"skill-card","payload":...}`，由 B2 落点接收后调用 `insertAction(payload, { segment, index })`；C2 未绑定任何全局 drop 监听。注释卡不参与拖拽（点击打开弹窗），其余 9 个动作卡可拖拽。
- **B2 接口读取方式**：C2 以动态属性名读取 `AppStepPanel['getInsertAfterIndex']` / `['selectInsertedStep']`；B2 尚未导出时按无选区处理（追加段尾），因此当前共享工作区 `dom-contract` 可通过，B2 落地后无需改 C2 代码。请 B2 在 `js/app-step-panel.js` 导出这两个方法并按约定维护显式选区（不要用详情面板默认显示的第一步）。
- 工作区布局切换（`data-layout`）由 `AppSkillsPanel.bindEvents` 中的 `MutationObserver` 触发重绘，`main.js` 无需新增调用。

## 三、实现要点

- **单行技能栏**：工作区渲染 `.skills-panel.c2-bar` + `.skills-grid.c2-grid`，10 个动作顺序固定为 切人、E、Q、R、普攻、重击、闪避、跳跃、协奏、注释；复用原图标、键位、CD 标签与主题变量；顶部提示 `插入第 N 步后`（B2 返回有效选中索引时）或 `追加到段尾 · 段名`。
- **角色选择**：首次进入默认第一个有效槽位；选中角色仍在队内时按 ID 保留（队伍交换顺序不变）；移除后回落第一个有效槽位；空队渲染选人入口按钮（点击打开 C1 抽屉）；缺包角色显示占位文本并保留 ID，不崩溃、不误选其他角色。
- **点击 / 连续点击**：有明确选中时插到选中步骤之后；无选中或选区越界时追加段尾（不把 -1 + 1 当段首）。插入成功后依赖 B2 `selectInsertedStep` 更新选区，连续点击自然保持点击顺序。
- **满段与非法输入**：`Timeline.MAX_STEPS` 满段时仅 toast 提示，不调用 `setActive` / `insertStep`，不截断或覆盖；非法段 / 索引 / 载荷同样在写入前拒绝。
- **注释**：点击先校验目标段、落点、容量再打开现有 `promptDialog`；取消 / 空白不写入；提交时重新核对当前段、当前角色仍在队内且技能栏选中未变，状态变化则放弃并提示；成功通过 `insertAction` 写入并只记一次撤销。
- **经典布局**：完整保留三行角色技能面板、卡片顺序、点击追加与拖拽载荷；`+ 切人` / `+ 注释` 保留原行为；布局切换时重绘为对应形态。

## 四、测试结果

| 命令 | 结果 |
| --- | --- |
| `node tests/unit/skills-panel-model.test.js` | 27 / 27 通过 |
| `$env:C2_SCREENSHOT_DIR=docs/1.1.0; electron tests/e2e/skills-bar.test.js` | 24 / 24 通过，生成 `c2-skills-1180.png` / `c2-skills-820.png`（实际尺寸 1180×760 / 820×560） |
| `npm run lint` | 通过 |
| `npm run test:unit:contract` | 18 / 18 通过 |
| `npm run test:unit:structure` | 7 / 7 通过（`js/app-skills-panel.js` 有效 477 行 / 原始 543 行） |
| `electron tests/e2e/character-drawer.test.js`（C1 回归） | 19 / 19 通过 |
| `electron tests/e2e/main-window.test.js` | 150 / 152 通过，2 项为 A2 旧断言，需主 Agent 更新（见下） |

**验收覆盖**：清单通用样例（椿 / 散华 / 守岸人，启动 4 步、循环 10 步）循环第 8 步椿 E；选中索引 7 后依次点击 E、Q 成为第 9、10 步；撤销两次逐项恢复原 10 步、启动轴不变；空队入口打开 C1 抽屉；头像切换不写轴、不触发草稿保存；点「切换」才写切人；显式切人；空段添加；拖拽载荷与段首 / 中间 / 段尾间隙；启动轴跨段插入并切段；199→200 成功、满段再次点击与拖入失败且轴 / 历史 / 草稿不变；注释取消、提交与队伍 / 目标段变化复核；经典布局三行回退。

**B2 未落地时的联合验证方式**：`tests/e2e/skills-bar.test.js` 以测试替身覆盖 `getInsertAfterIndex` / `selectInsertedStep`（记录调用次数、更新选区并重绘技能栏），并在安装替身前先验证「无接口时点击追加段尾」。真实 B2 实现接入后需要重跑联合验收与真实拖放接收。

## 五、A2 主窗口测试的预期改动（请主 Agent 更新，不要删用例）

运行 `electron tests/e2e/main-window.test.js` 当前 150/152，仅以下 2 项失败，均因工作区技能面板从三行改为当前角色单行：

1. **`双段轴往返切换保留原节点和第 8 步详情，不重绘或写入轴`**
   - 复现：`tests/e2e/main-window.test.js` 的 `checkEditorLayout` 先在经典布局取 `skillCard = document.querySelector('#skills-panel .skill-card:nth-child(2)')`，随后往返切换布局；进入工作区时技能面板按新形态重绘，旧经典 `skillCard` 节点断开，`skillCard.isConnected` 为 false。
   - 等价检查建议：保留 `step.isConnected`、`details.textContent.includes('第 8 步')`、`!writes.length && !renders`；技能栏改查当前布局稳定选择器存在且可点击（经典 `.skills-grid .skill-card` 三行 / 工作区 `.skills-grid.c2-grid .skill-card` 单行）。后续点击不要依赖旧断开节点，改为在点击前按当前布局重新查询（如 `#skills-panel .skill-card[data-c2-action="resonance"]`）。
2. **`默认尺寸容纳三行技能与底栏，主区预留三行轨道高度`**
   - 复现：`tests/e2e/main-window.test.js` 的 `checkStudio` 断言 `rows.length === 3 && rows.every(row => row.children.length === 9)`；工作区现为单行 10 动作。
   - 等价检查建议：
     ```js
     const panel = find('#skills-panel');
     const cards = [...panel.querySelectorAll('.skill-card[data-c2-action]')];
     const fit = panel.classList.contains('c2-bar') && cards.length === 10 &&
       cards.every(card => card.getBoundingClientRect().width > 0) &&
       panel.scrollHeight <= panel.clientHeight + 1 &&
       find('#timeline-container').clientHeight >= 246;
     ```
     已在 C2 集成测试验证：1180 宽度单行不溢出且时间轴高度 ≥246；820 宽度 10 张卡仍在单行内完整显示。
   - 原 `find('#skills-panel .studio-attack').click()` 仍可工作（普攻卡保留 `studio-attack` 类），但建议改为 `[data-c2-action="normal"]` 更稳定。

**新增稳定选择器**

- 工作区技能栏容器：`#skills-panel.c2-bar`
- 单行列表：`.skills-grid.c2-grid`
- 动作卡：`.skill-card[data-c2-action="switch|resonance|echo|ultimate|normal|heavy|dodge|jump|assist|note"]`（同时写 `data-action`、`data-char-id`）
- 插入提示：`.c2-insert-hint[data-c2-hint="after|append"]`（写入 `data-insert-index` 为 1 起始步号）
- 空队入口：`[data-c2-action="pick-team"]`；缺包占位：`.c2-missing-placeholder`

## 六、待主 Agent 接入 / 未验证

1. 将 `tests/unit/skills-panel-model.test.js` 加入 `tests/run-all.mjs` 单测清单（及可选 `package.json` 脚本）；将 `tests/e2e/skills-bar.test.js` 加入 `run-all` 或主窗口集成入口。
2. B2 落地 `AppStepPanel.getInsertAfterIndex` / `selectInsertedStep` 后，联合验证：真实分轨头像点击 → `selectCharacter`；真实拖放落点 → `insertAction(payload, { segment, index })`；选中步骤后连续点击与撤销；重跑 `npm run verify` 与两种尺寸截图。
3. 主 Agent 更新 `docs/1.1.0/README.md` 的接力记录、C2 复选框与上述 A2 断言。
4. 未验证：真实鼠标拖拽接收（由 B2 负责）、高 DPI 多屏人工体验、个人长轴样例；个人样例按要求未读取、未修改、未截图。
