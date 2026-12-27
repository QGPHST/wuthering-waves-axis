# CSP-7 · Agent E 交接 · 编辑器手柄提示与录制适配

> 版本：1.1.0（保持，不打包 / 不提交 / 不推送 / 不发布）
> 日期：2026-12-27
> 范围：在已接入的 CSP-5 公共键帽、原生设备服务、设置页、IPC、动作解析与播放引擎之上，完成编辑器四视图手柄提示与桌面端手柄录制适配。
> 数据边界：全部测试只使用合成队伍 / 合成轴 / 临时 `userData` 与桌面桥替身；未读取或修改任何真实用户存档、个人样例、角色包原始数据、`examples/axes/`。

---

## 1. 交付结论

- **编辑器提示模块与样式**、**四视图接入**、**录制适配器**、**Recorder 扩展**、**录制入口提示**、**独立单测**、**Electron E2E**、**截图证据**均已完成并通过。
- 未改两个正式 HTML、根 `package.json` / `package-lock.json`、`tests/run-all.mjs`、语言包、主清单、版本、工作流、安装器、`desktop/gamepad/**`、主进程 IPC（`record-ipc.js` 等）、轴文件 / 分享协议、`examples/axes/`。共享入口的接线全部以第 4 节补丁建议交接，由主 Agent 统一落实与验收。
- **工作区最新变化**：主 Agent 已在本交接完成前完成 `index.html` 资源接入（当前第 20 行 `css/gamepad-editor.css`、第 1242 行 `js/gamepad-editor.js`）；`test:unit:structure` 与 `test:unit:contract` 现已全绿，CSP-7 E2E 已用页面真实预装脚本路径复测 45/45 通过。
- 当前仅剩一项**既有回归失败**，明细见第 5.2 节：`test:e2e:keys-warnings` 中 `批量调时保持警告总数时，原地移除旧冷却标记、提示并支持撤销` 失败（`after:false`）；该测试的预加载替身未提供 `wwDesktop.gamepad`，`GamepadEditor` 始终 inactive、`decorateStep` 直接返回原节点，且接入 `index.html` 前后重复运行结果一致，判定与本模块引入无关，请主 Agent 合并后复核 `timeline-time-patch` / 警告迁移逻辑。

---

## 2. 新增 / 修改文件与规模

“有效/原始”口径与 `tests/unit/structure-budget.test.js` 一致；JS 模块预算为有效 ≤ 500 行、原始 ≤ 700 行。

| 文件 | 状态 | 有效/原始 | 说明 |
|---|---|---:|---|
| `js/gamepad-editor.js` | 新增 | 307 / 365 | 编辑器四视图键帽提示只读显示层 + 步骤详情 / 技能栏独立渲染 API |
| `css/gamepad-editor.css` | 新增 | 74 / 95 | 四视图提示尺寸、分轨右下角定位、原键位隐藏、自定义原键位徽标 |
| `desktop/gamepad-recording.js` | 新增 | 154 / 191 | CSP-5 已解析动作 → Recorder 的独立门控适配器与默认单例 |
| `desktop/recorder.js` | 修改 | 379 / 485 | 扩展 `feedAction` / `getSessionId` / `now` / `gamepadHeavyShared` / 取消与断连修复；保留原键鼠录制行为 |
| `js/app-recorder.js` | 修改 | 174 / 221 | 仅更新录制按钮 title 与开始 toast 文案，保留 F9 / 悬浮窗停止 / `onDone` 路径 |
| `js/timeline-render.js` | 修改 | 490 / 584 | `createStepEl` 末尾 3 行接入 `GamepadEditor.decorateStep(el, step, host.getTeam())`（覆盖扁平 / 分轨 / 按键谱 / 虚拟卡片 / 警告重建） |
| `js/timeline-time-view.js` | 修改 | 325 / 369 | `createCard` 末尾 3 行接入 `GamepadEditor.decorateStep(el, step, team)`（覆盖时间轴 / 局部 patch / 虚拟卡片） |
| `tests/unit/gamepad-recording.test.js` | 新增 | 668 / 804 | 独立单测 114 项 |
| `tests/e2e/gamepad-editor.test.js` | 新增 | 1262 / 1385 | Electron 集成测试 45 项（合成数据 + 临时 userData） |
| `docs/1.1.0/gamepad/CSP-7-handoff.md` | 新增 | — | 本交接文档 |
| `docs/1.1.0/gamepad/CSP-7-handoff/gamepad-editor-820x560.png` | 新增 | 122977 B | 820×560 组合键 `LB + X` + 长按 `X` 截图 |
| `docs/1.1.0/gamepad/CSP-7-handoff/gamepad-editor-1180x760.png` | 新增 | 156585 B | 1180×760 组合键 + 长按截图 |

未改 `js/timeline-keys-view.js`（按键谱卡片由 `createStepEl` 覆盖）。`index.html` 的资源引入由主 Agent 在本交接完成前落实（当前行 20 / 1242），不在 Agent E 的改动内。

---

## 3. 模块接口与语义

### 3.1 `js/gamepad-editor.js`（全局 `GamepadEditor`）

**初始化与只读约束**

- 依赖 CSP-5 已有的 `GamepadGlyphs`、`GamepadSettingsModel`、`AppSettingsInput`、`AxisFile`、`Timeline`、`App` 等全局；其中 `GamepadSettingsModel` **按调用时懒解析**，脚本放在 `gamepad-settings-model.js` 之后最稳妥（见第 4 节）。
- 公开 API：`setModel(input)`、`setState(state)`、`refresh()`、`getModel()`、`actionId(step, team)`、`hintFor(step, team)`、`customRawLabel(step, team)`、`decorateStep(el, step, team)`、`applyAll(root?)`、`renderDetailHint(step, team?, host?)`、`renderSkillHint(def, team?, host?)`、`viewOf(el)`。
- 模型输入同时支持：
  1. 主进程 `window.wwDesktop.gamepad.getState()` 的完整状态（`settings` / `available` / `browser` / `devices` / `selectedId` 等）；
  2. 直接显示模型 `{ active, family|legend, bindings }`（便于设置页或测试直接注入）。
- **激活条件**：`available !== false` 且 `browser !== true` 且 `settings.source !== 'keyboard'`；`source` 为 `gamepad` / `auto` / `mixed` 均激活。`family` 由 `resolveLegend(settings.legend, device/selected/默认 fallback)` 解析。
- **不激活时**：`decorateStep` 直接返回原 `el`；初始无提示时不改 DOM。若之后转为不激活，`applyAll()` 会移除已有 `.gp-step-hint` 与 `.gp-step-decorated`，不会新增其它 DOM 改动。`window.wwDesktop.gamepad` 不存在时 `refresh()` 置为 inactive。
- 全模块**不写 localStorage / Storage / IPC**，不改 `Timeline` 步骤、选区、游标、历史、滚动，不主动触发布局重建。

**动作映射（与 `desktop/gamepad/actions.js` 同口径）**

- `step.advance === 'auto'`（自动推进注释）→ 永远无提示。
- `type: 'switch'` → 按**当前最新队伍** `team.indexOf(step.to) + 1` 映射为 `switch1..3`；目标不在队伍 → 无提示。
- `type: 'note'`（手动确认注释）→ `note`（默认空绑定无提示；设置 `note` 绑定后显示）。
- `type: 'skill'` → 基础动作 `step.action`；技能变体（如 `variant: 'heavy-finale'`）按基础动作解析；`assist` 永不显示手柄提示；未知动作 / 绑定为空 → 无提示。
- `heavy` → `pad.hold = true`；组合键如 `lb+west` → `GamepadGlyphs.render(pad)` 自带 chord 样式；时间轴 / 分轨传入 `{ compact: true }`。
- **自定义键鼠原键位**：仅当步骤通过 `AxisFile.normalizeStep` 归一化后的 `inputs`/`input` 与 `AxisFile.defaultInput` 不同时，用 `AppSettingsInput.stepKeyLabel(step, team)`（兜底 `AxisFile.formatInputLabel`）取原文字；在 hint 内追加 `<span class="gp-editor-raw" title="自定义键鼠原键位：…">…</span>`，完整文字写入 hint 的 `title` / `aria-label` / `data-tip`（格式：`<手柄键位> · 键鼠原键位：<原文字>`）。默认键位不显示 raw；无提示（绑定清空 / 自动注释）不显示 raw。

**DOM 结构与四视图插入点**

- 容器：`<span class="gp-step-hint gp-step-hint--flat|time|keys|lane|detail|skill">`，带 `data-gp-family` / `data-gp-binding` / `data-gp-hold` / `data-gp-sig`；内部为 `GamepadGlyphs.render` 返回的 SVG（+ 可选 `.gp-editor-raw`）；`pointer-events` 由 CSS 保持可点击穿透到卡片。
- 插入位置：
  - `flat`：`.step-dur` 前（卡片末尾耗时徽章旁）；
  - `time`：`.time-sub` 内部、首个 `.time-keycap` 或 `.time-char` 前；宽键布局由 CSS `grid-area: 3 / 1 / 4 / 3` 适配；
  - `keys`：`.keys-action` 或 `.keys-note-tag` 前；
  - `lane`：追加到卡片末尾，绝对定位右下角（沿用原 `.lane-key` 位置，带轻底板）；
  - `detail` / `skill`：追加到 host 容器内。
- 只有 `.gp-step-decorated` 卡片通过 CSS 隐藏原键鼠键帽（`.step-keycap` / `.keys-keycap(s)` / `.keys-or` / `.lane-key` / `.lane-number` / `.time-keycap`）；无提示步骤不装饰且保留原键帽。
- `data-gp-sig` 签名包含 family / action / binding / hold / raw / view / compact；`applyAll()` 发现签名未变直接返回，**不重建 hint 节点、不触碰原卡片**；签名变化（例如图例切 PS）只原地替换 hint 内部 SVG。`decorateStep` 用于新建卡片，`applyAll` 扫描 `.tl-step[data-segment][data-index]` 并用 `Timeline.getStartupSteps()/getLoopSteps()` 取步骤。
- 自动更新：`boot()` 订阅 `window.wwDesktop.gamepad.subscribe(state => setState(state))`，监听 `.mode-btn, .seg-btn` 点击后 `setTimeout(0)` 调 `applyAll`，监听 `ww:team-changed` 同样调度 `applyAll`；脚本加载 / `DOMContentLoaded` 调用 `refresh()`。主 Agent 也可在步骤动作原地编辑后主动调用 `GamepadEditor.applyAll()`（若卡片没有重建），或对特定步骤调用 `decorateStep`。
- 独立面板默认挂载点（用 `document.querySelector` 查询，未在 HTML 中存在时返回 null 且不创建 DOM）：
  - `renderDetailHint(step, team, host)` → 未传 `host` 时查 `#step-gamepad-detail, #step-gamepad-hint`；
  - `renderSkillHint(def, team, host)` → 未传 `host` 时查 `#skills-gamepad-hint`。
  - 无提示或 inactive 时清空并设 `host.hidden = true`；有提示时设 `host.hidden = false` 并渲染 `.gp-step-hint--detail` / `--skill`（含组合键、长按、自定义 raw）。
  - `renderSkillHint` 支持字符串 action、技能定义对象（`{type:'skill',charId,action,variant?}`）、`{type:'switch', to}`、`{type:'note', text, advance}`，以及 `{payload: ...}` 包装；未知类型 / `assist` / 空绑定隐藏 host。

**CSS 要点**

- 四视图键帽尺寸：flat 20px、keys 21px、time 15px、lane 14px、detail/skill 20px（均乘 `--fs-scale`）；≤900px 窄窗 flat 18px、keys 19px、lane 偏移收紧。
- `.gp-step-decorated` 隐藏原键帽的规则全部带 `!important`；`lane` hint `right:-10px; bottom:-8px`（≤900px `right:-8px; bottom:-7px`），位于容器内但会略微超出 `.lane-step` 卡片 rect，这是按原分轨徽章位置设计，E2E 分轨检查以容器可见性 + 文字不重叠为准。
- `.gp-editor-raw` 小徽标最大宽度截断，完整文字仍在 `title` / `aria-label` / `data-tip`。

### 3.2 `desktop/recorder.js`（扩展，保持旧行为）

- 新导出：`feedAction(event)`、`getSessionId()`；`STOP_KEY` / `MAX_STEPS` / `start` / `feed` / `stop` / `cancel` / `status` 保持原签名，`start` 返回值增加 `sessionId`（`status()` 结构未改）。
- `start(options)` 新增选项：
  - `now`：单调时钟函数（默认 `Date.now`）。**主 Agent 调用时必须传与 CSP-5 动作 `at` 同一时钟**，推荐 `now: () => performance.now()`；否则 `Date.now` 与 `performance.now` 混用会让手柄步骤时长异常。
  - `gamepadHeavyShared`：默认 `true`。主 Agent 按当前手柄绑定计算 `GamepadSettingsModel.getBinding(bindings, 'normal') === GamepadSettingsModel.getBinding(bindings, 'heavy')` 传入；同键共用时 CSP-5 只发 `normal`，由 Recorder 按按住时长改判 `heavy`；普攻 / 重击独立绑定时传 `false`，避免按住普攻被误改判，同时显式 `heavy` 动作保持 `heavy`。
  - `session.padPresses` / `padSerial` / `id`；步骤内部 `_at` 仅用于时长计算，`finish` 的 `publicStep` 白名单过滤为 `{type:'switch',to,duration}` 或 `{type:'skill',charId,action,duration}`，不泄漏 `_at` / pressId / pad / binding / 原生码 / 设备 ID。
- `feedAction({type:'down'|'up'|'cancel', action, slot?, at, pressId?})`：
  - 接受的 `action`：`normal` / `heavy` / `resonance` / `ultimate` / `echo` / `dodge` / `jump` / `switch`；`note` / `assist` / 未知动作不写步骤（`note` 仍可由键鼠录制入口处理，编辑器显示 `note` 绑定）。
  - `switch` 或 `switch1..3` 归一化；1–3 槽合法；第一次切人只选起始角色、不记步；同槽忽略；切人步骤 `type:'switch', to, duration` 与既有键鼠录制一致：`duration` 先为 `null`，由下一次有效输入（或停止 / finish）按到下一次输入的间隔闭合，不在切人时写死固定值。缺角色槽位不记步并设置提示。
  - 重复 `pressId` 的 `down` 忽略；无 `pressId` 时按自增 `anon:` 关联 `up`（按 action / 顺序匹配）。
  - `normal` 共用键：`gamepadHeavyShared && action==='normal'` 时进入待定表；`up` 时 `at - downAt >= heavyHoldMs` → 改判 `heavy`；显式 `heavy` 立即为 `heavy` 且不降级。
  - `cancel`：带 `pressId` 只清理该按压，无 `pressId` 清理全部。仅处理仍为 `holdPending` 的待定 `normal`：
    - 若它仍是**最后一步**：弹出该步，并把前一步 `duration = null`、`lastAt` 恢复到前一步 `_at`（若没有前一步则 `lastAt = at`），保证下一次输入 / 停止时重新计算前一步时长；
    - 若它已被后续步骤关闭：按 `cancel` 时刻的按住时长定格 `normal` / `heavy`；
    - 固定动作与显式 `heavy` 按住遇 `cancel` 保留步骤；已确认步骤全部保留；`cancel` 不停止录制会话，不改轴。
  - `finish`（manual stop / F9 / limit）：先 `closeStep(now)`，再把仍按住且超过阈值的键鼠 pending 与所有 pad pending 改判 `heavy`；清空按压；末步时长仍封顶 5s；`onDone` 仅触发一次；达到第 200 步立即 `finish('limit')`，第 201 步事件被忽略；`cancel()` 不触发 `onDone`、不触碰原轴。
- `getSessionId()`：录制中返回当前会话自增 ID，无会话返回 0。

### 3.3 `desktop/gamepad-recording.js`（适配器，默认导出绑定 Recorder 单例）

- 导出：`createAdapter({recorder?, clock?})`（别名 `createRecordingAdapter`）与默认单例方法 `arm` / `disarm` / `feed` / `disconnect` / `isArmed` / `token` / `sessionId`。不采样 SDL、不重复组合键识别、不模拟系统键鼠、不写存档。
- 适配器实例返回 `{ arm, disarm, feed, disconnect, isArmed, token, sessionId }`。
- `arm({ sessionId? })`：仅 Recorder 正在录制时可成功，返回 `{ok:true, token, sessionId}`；不传 `sessionId` 时取 `Recorder.getSessionId()`；之后每个事件校验会话匹配。
- `feed(event)`：门控 `armed + Recorder 录制中 + 会话匹配`；只透传白名单 `{ type, at, action?, slot?, pressId? }`，丢弃 `binding` / `elapsed` / 设备字段 / 原生码等；`type` 仅 `down` / `up` / `cancel`（`cancel` 可无 `action`）；`switchN` 归一化；非法 slot / type / action / 缺少有限 `at` 拒绝；`at` 缺失时回退适配器时钟；返回 `{accepted, reason, event?, status?}`，`reason` 包括 `not-armed`、`recorder-unavailable`、`recorder-idle`、`stale-session`、`invalid`、`recorder-error`；录制结束 / 空闲 / 会话过期时自动 `disarm`。
- `disconnect(at)`：仅 armed + 录制中 + 会话匹配时向 Recorder 发送整体 `{type:'cancel', at}`，返回 `{accepted:true, reason:'disconnect', status}`；不停止录制会话，不覆盖队伍轴。
- 单测特别覆盖：Xbox 与 PS 同一动作序列录出等价逻辑轴（真实 `desktop/gamepad/actions.js`）、短/长按与独立重击键、`gamepadHeavyShared`、组合键只提交一次与释放、白名单透传、重复 `pressId`、切人、混合源去重后的事件、断连/取消与时长修复、F9/manual stop/cancel/onDone 次数、199/200/201 边界、旧 v2 轴 / v4 / Share 往返且无内部字段泄漏。

### 3.4 `js/app-recorder.js` 改动

- 仅补充提示文案：录制按钮 title 说明支持键鼠与手柄、录制中提示 F9 / 悬浮窗停止；开始 toast 提示手柄切人键与 F9 / 悬浮窗停止。
- 原 `#record-stop` / `record:stop` / 悬浮窗点击停止 / `onDone` / 步骤生成逻辑未改；F9 仍为 Recorder 内键盘停止热键。

### 3.5 时间轴显示模块改动

- `js/timeline-render.js` `createStepEl` 末尾：
  ```js
  if (typeof GamepadEditor !== 'undefined' && GamepadEditor && typeof GamepadEditor.decorateStep === 'function') {
    GamepadEditor.decorateStep(el, step, host.getTeam());
  }
  ```
- `js/timeline-time-view.js` `createCard` 末尾：
  ```js
  if (typeof GamepadEditor !== 'undefined' && GamepadEditor && typeof GamepadEditor.decorateStep === 'function') {
    GamepadEditor.decorateStep(el, step, team);
  }
  ```
- 未改 `timeline-keys-view.js`、`timeline-lane-view.js`、`timeline-time-patch.js`、`timeline-lane-patch.js`（与警告 / 时长 patch 兼容）；仅时长 patch 不重写 `.time-sub`，hint 可保留。若主 Agent 后续增加“步骤动作 / 变体原地 patch 而不重建卡片”的路径，可在 patch 后调用 `GamepadEditor.applyAll()` 或 `decorateStep(card, step, team)` 保持同步。

---

## 4. 主 Agent 接入清单（必须落实；Agent E 未改共享文件）

> 截至本交接完成：`index.html` 已由主 Agent 加入 CSP-7 CSS / JS（4.1 已生效）；设置页状态同步（4.2）、录制生命周期与控制器接线（4.3）、步骤详情 / 技能栏 host（4.4）在当前工作区尚未发现相关引用，仍需主 Agent 按以下说明接入并验收。

### 4.1 `index.html` 资源接入（已由主 Agent 接入，保留位置说明）

当前工作区已接入（主 Agent 于 2026-12-27 13:53 写入，Agent E 未改该文件）：
1. 第 20 行：`<link rel="stylesheet" href="css/gamepad-editor.css">`（紧跟 `css/gamepad-glyphs.css`）。
2. 第 1242 行：`<script src="js/gamepad-editor.js"></script>`（紧跟 `js/gamepad-settings-model.js`，位于 `main.js` 之前）。
   `gamepad-glyphs.js` 与 `gamepad-settings-model.js` 均已先加载；`GamepadSettingsModel` 也已做调用时懒解析。若后续变基 / 合并回退，请保持以上两个引入位置。接入后 `test:unit:structure`（7/7）与 `test:unit:contract`（19/19）全绿；E2E 已走检测到页面预装 `GamepadEditor` 时跳过脚本注入的真实加载路径并通过 45/45。

### 4.2 设置页状态同步（让图例 / 绑定修改立即生效）

当前主进程 `controller.save` 返回状态但不主动 `push('gamepad:state')`，`GamepadEditor` 虽然订阅了 `gamepad:state`，仍需在设置页本地操作后同步。建议在 `js/app-settings-gamepad.js` 中：

- `commit(next, okKey)`（约 281 行 `const res = await adapterRef.save(patch);` 合并并 `render()` 后）：调用
  ```js
  if (typeof GamepadEditor !== 'undefined') GamepadEditor.refresh();
  ```
  （或 `GamepadEditor.setState(res && res.state ? res.state : res)`；`refresh()` 会重新 `getState()`，最稳妥）。
- `rescan()`（约 386 行 `applyPayload(raw, ...)` 后）与 `selectDevice(sessionId)`（约 400 行拿到 `res` 及约 406 行 `commit` 后）同样调用 `GamepadEditor.refresh()`（或 `setState`）。
- 或者主进程在 `controller.save` / `selectDevice` / `rescan` 后 `push({ settings, devices, selectedId, ...state() })` 到 `gamepad:state`；两条路径选其一即可（推荐设置页调用 `refresh()`，少改主进程推送）。
- 无需修改 `app-settings-gamepad.js` 的订阅逻辑；`GamepadEditor` 启动时已独立订阅 `window.wwDesktop.gamepad.subscribe`（preload 已有 `getState/save/selectDevice/startTest/stopTest/closePanel/subscribe`，见 `desktop/main-preload.js` 第 71–83 行）。

### 4.3 录制接线（`record-ipc.js` / `desktop/gamepad/controller.js` / `runtime-controller.js`）

> 目标：CSP-5 负责 SDL 采样、组合键识别、切人槽位、native 事件 → `createActions` 解析与混合源去重；CSP-7 适配器只做门控与白名单透传；Recorder 负责录成现有逻辑步骤。禁止在适配器重复底层逻辑。

**A. `desktop/ipc/record-ipc.js`（主进程录制生命周期）**

1. 顶部引入：
   ```js
   const GamepadRecording = require('../gamepad-recording');
   const GamepadModel = require('../../js/gamepad-settings-model');
   ```
2. `cleanup()` 中调用 `GamepadRecording.disarm();`（`onDone` / `record:cancel` / `abortSession` / InputMonitor 启动失败 / 窗口异常清理都会走这里；如另有独立失败分支也补 `disarm()`）。
3. `Recorder.start({...})` 增加（在 `onState` / `onDone` 之前或之后均可，建议与其它选项放一起）：
   ```js
   const gp = GamepadModel.normalize((saved.inputFollow || {}).gamepad);
   const gamepadHeavyShared = GamepadModel.getBinding(gp.bindings, 'normal') ===
     GamepadModel.getBinding(gp.bindings, 'heavy');
   const started = Recorder.start({
     team: data.team,
     keymap: saved.keymap,
     startSlot: data.startSlot,
     heavyHoldMs: (saved.play || {}).heavyHoldMs,
     now: () => performance.now(),
     gamepadHeavyShared,
     onState: sendState,
     onDone: result => { cleanup(); focusMain(); sendDone(result); }
   });
   ```
4. `started.ok` 后**立即同步 arm**（不要 await，避免事件循环竞态）：
   ```js
   if (!started.ok) { cleanup(); return started; }
   const armed = GamepadRecording.arm({ sessionId: started.sessionId || Recorder.getSessionId() });
   if (!armed || !armed.ok) { Recorder.cancel(); cleanup(); return { ok: false, error: (armed && armed.error) || '手柄录制适配器初始化失败' }; }
   ```
5. 让手柄服务在录制中保持打开并把录制 busy 推给控制器：将 `sendState(snapshot)` 第 28 行
   ```js
   ctx.pad?.sync(false);
   ```
   改为按录制态同步（`ctx.pad` 来自 `controller.getPad()`，`register-all.js` 第 68 行）：
   ```js
   if (ctx.pad) ctx.pad.sync(!!(snapshot && snapshot.recording));
   ```
   并在 `armed.ok` 后确保 `ctx.pad?.sync(true)` 已执行（`Recorder.start` 内部同步 `emit()` 会先调用 `sendState`，通常已经触发；若为保险可在 arm 后再调一次 `ctx.pad?.sync(true)`）。这样 `controller.sync(true)` 会打开设备并 `createActions(profile, onAction)`，同时 `lastBusy` 变化会推送 `{recording:true}` 到 `gamepad:state`；录制结束 `sendState(recording:false)` 会调用 `sync(false)` → `release()` 重置 actions 并停止手柄服务。
   - 注意：`runtime-controller.js` 的 `syncMonitor()` 已有 `if (Recorder.status().recording) return;`，所以录制期间必须由 `record-ipc` 的 `ctx.pad.sync(true)` 驱动手柄；不要删掉该守卫（避免 runtime 停止记录钩子）。
   - 建议在 `handleRuntimeControl` 的 `'start'` / `restart` 或 `applyInputFollow` 入口增加录制中拒绝逻辑（或确认 UI 已禁用播放按钮），避免录制期间启动播放把 `runtime.state` 置为 running。
6. 混合源去重：当前 `InputMonitor.start(event => ... Recorder.feed(event))` 是直写 `Recorder.feed`；`source === 'mixed'` 时若键鼠与手柄同时触发同一动作，需复用 CSP-5 `controller.js` 的 `duplicate()` 去重口径（输出到 `Recorder.feed` / `GamepadRecording.feed` 的已去重事件流），不要在 `desktop/gamepad-recording.js` 里重学组合键或去重。若 CSP-5 后续提供统一录制事件入口，优先接那个入口。
7. 可选：目前 `record:start` 在 `InputMonitor.available()` 为 false 时直接失败；若未来希望“纯手柄录制无需键鼠钩子”，可在 gamepad 服务可用且 `source` 为 `gamepad` 时放宽该前置检查。当前保持原键鼠错误提示，未改。

**B. `desktop/gamepad/controller.js`（CSP-5 底层动作路由；需主 Agent 审核修改）**

1. 顶部引入 `const GamepadRecording = require('../gamepad-recording');`
2. `onAction(e)`（约 102 行）：在原有 `if (!active || e.type === 'cancel' || runtime.state !== 'running') return;` **之前**加录制分支，保证 `down` / `up` / `cancel` 都能送到适配器：
   ```js
   function onAction(e) {
     if (recording()) { GamepadRecording.feed(e); return; }
     if (!active || e.type === 'cancel' || runtime.state !== 'running') return;
     ...
   }
   ```
   原有播放路径不动。
3. `onEvent(e)`（约 110–128 行）：
   - `disconnect` / `unavailable` 分支：在 `if (active) { ... }` 附近增加
     ```js
     if (recording()) GamepadRecording.disconnect(Number.isFinite(e.at) ? e.at : performance.now());
     ```
     （`GamepadRecording.disconnect` 发送整体 cancel，只清未完按压，已确认步骤保留，不停止录制会话）；若希望同时清理 `actions` 内 held 按压，可保留 `release()` / `stopTest()` 路径，让 `actions.reset()` 发出的 cancel 也通过 `onAction` 到达适配器（幂等）。断连后录制继续；重连后新 `pressId` 可继续录入。
   - 末尾 `else if (active && runtime.state === 'running') actions.feed(e);` 改为
     ```js
     } else if (active && (runtime.state === 'running' || recording())) {
       actions.feed(e);
     }
     ```
     让录制期间 SDL 原始事件进入 `createActions` 解析（组合键 / 切人 / 去重仍由 CSP-5 完成）。
4. `sync(run)` 已能在 recording 时由 `record-ipc` 调用 `sync(true)` 打开设备（`wanted = source || profile.source`；`profile.source === 'keyboard'` 时不打开；`auto` 打开后转 `gamepad`）；`busy()` 已包含 `recording()`，录制期间 `startTest` / `selectDevice` / `save` 会拒绝，符合保护设置的要求。确认 `sync(false)` 在录制结束释放时 `release()` 调 `actions.reset()` 产生的 cancel 不会误写步骤（此时 `recording()` 已为 false，`onAction` 走原播放守卫直接返回；Recorder 会话已关闭，适配器已 disarm）。
5. 若主 Agent 希望驱动层更解耦，也可将 `GamepadRecording.feed` 挂在 `runtime-controller` 传给 `createPadController` 的 `onRecordAction` 回调，而不要在 `controller.js` 顶层直接 require；两种方式语义相同，本交接推荐上述最小改动。

**C. `record:start` / 停止路径不变**：`record:stop` → `Recorder.stop('manual')`；`record:cancel` → `Recorder.cancel()` + `cleanup()`（含 disarm）；F9 仍由 Recorder `onDown` 识别并 `finish('hotkey')`；悬浮窗点击停止仍走 `record:stop`；`onDone` 仍只由 `finish` 触发一次。

### 4.4 步骤详情 / 技能栏挂载点

- `js/app-step-panel.js`：在注释 / 切人 / 技能三种详情模板的 `.step-detail-head`（约 286、328、359 行）中加入挂载节点，例如：
  ```html
  <span id="step-gamepad-detail" class="gp-step-hint-host" hidden></span>
  ```
  模板写入 DOM 后调用：
  ```js
  if (typeof GamepadEditor !== 'undefined') {
    GamepadEditor.renderDetailHint(step, team, detailBox.querySelector('#step-gamepad-detail'));
  }
  ```
  不传 host 时也可用 `GamepadEditor.renderDetailHint(step, team)`（自动查 `#step-gamepad-detail, #step-gamepad-hint`）。无提示 / inactive 时函数自动设置 `host.hidden = true`；有提示时显示键帽（组合键 / 长按 / 自定义 raw）。
- `js/app-skills-panel.js`：在 `.c2-skills-head`（约 230 行）中加入：
  ```html
  <span id="skills-gamepad-hint" class="gp-skill-hint-host" hidden></span>
  ```
  渲染/选中技能卡时调用 `GamepadEditor.renderSkillHint(def, team)`（或 `renderSkillHint(def, team, host)`）；支持技能定义、字符串动作、`switch`、`note`、`payload` 包装，`assist` / 空绑定 / inactive 自动隐藏。
- 如不想改现有面板，可先不挂这两个 host；`GamepadEditor` 核心四视图提示不依赖它们。`dom-contract` 已通过，因为默认挂载点使用 `querySelector` 而非 `getElementById`，找不到时不报错、不创建节点。

### 4.5 不需要的改动

- `overlay/*` 未改且无需改（F9 / 悬浮窗停止入口保留）。
- `desktop/main-preload.js` 已有 CSP-5 gamepad API；`desktop/gamepad/actions.js` / `service.js` 等底层未改；`js/axis-file.js` / `js/share.js` / `examples/axes/` 未改。
- 版本号保持 `1.1.0`；未执行 electron-builder、tag、push、release。

---

## 5. 测试与检查结果（实测）

### 5.1 通过项

| 命令 | 结果 |
|---|---|
| `node tests/unit/gamepad-recording.test.js` | **114/114 通过**（退出码 0；10 组：门控/默认单例/过期会话、Xbox vs PS 等价轴、短长按与独立重击键、组合键与 release、白名单透传/重复 pressId/切人、混合源去重后事件、断连/取消/时长修复、F9/manual stop/cancel/onDone、199/200/201 边界、旧 v2/v4/Share 往返无字段泄漏） |
| `npm.cmd run test:unit:recorder` | **95/95 通过** |
| `npm.cmd run test:unit` | **165/165 通过** |
| `npm.cmd run test:unit:share` | **47/47 通过** |
| `npx.cmd electron tests/e2e/gamepad-editor.test.js`（带 `CSP7_SCREENSHOT_DIR`） | **45/45 通过**（退出码 0；临时 `userData`，合成队伍 / 合成轴 / 预加载替身，未读取真实存档） |
| `npm.cmd run test:e2e:skills` | **120/120 通过** |
| `npm.cmd run test:e2e:lane-marquee` | **47/47 通过** |
| `npm.cmd run test:e2e:compatibility` | **93/93 通过** |
| `npm.cmd run lint` | **通过（0 errors / 0 warnings）** |
| `npm.cmd run test:unit:structure` | **7/7 通过**（主 Agent 接入 `index.html` 后复测；单文件预算全部通过） |
| `npm.cmd run test:unit:contract` | **19/19 通过**（主 Agent 接入 `index.html` 后复测） |
| 所改路径 `git diff --check` | **退出码 0**（仅 Git 提示 LF 将转 CRLF，无空白错误） |

CSP-7 E2E（45 项）覆盖（最终复测为页面真实预装 `GamepadEditor` 路径，而非测试脚本注入）：
- 无手柄配置 / `available=false` / 浏览器模式：注入或预装脚本后 DOM 完全不变、无 hint / decorated；
- Xbox 四视图 10 个有绑定步骤逐一核对 family / binding / hold / chord / title / aria / data-tip / 原键帽隐藏 / 无提示步骤保留原键帽；组合键 `LB+X`、长按 `X`、变体按基础动作、自定义原键位 `T`（`.gp-editor-raw` + title/aria）、手动注释默认无提示、协奏无提示、自动推进注释无提示；
- 图例切 PlayStation / 设备 family=playstation / 订阅推送 Xbox：卡片节点复用、滚动 / 选区 / 步骤快照 / 撤销栈 / 草稿保存计数 0 / 原始 `localStorage.setItem` 0 / `updateAxis` / `gamepad.save` 调用 0；
- 自定义绑定与清空绑定（normal→south、heavy→east、resonance 清空、echo→rb 单键、note→back 等），时间轴清空绑定步骤恢复原键帽、自动注释仍无提示；
- `renderDetailHint` / `renderSkillHint` 显式 host 与默认挂载点（`step-gamepad-detail` / `skills-gamepad-hint`）均验证；
- 200 步长轴（分组 ≤40 步启用按键谱虚拟挂载）：四视图末三步验证（197 切人、198 重击长按、199 声骸组合键），挂载卡片数均 `< 200`；刷新 / 切 PS / 切回 Xbox 后节点复用、挂载集合、滚动位置、选区、历史 revision、草稿写入、IPC 调用均不变；
- 长轴交互：`AppTeamBar.swapSlots(0,2)` 换位后 197 切人提示随最新槽位 `down→up`、步骤与历史不变；Ctrl 多选 197/198、多选栏「已选 2 步」；右键批量菜单含耗时 / 删除，批量调时 197/198→1.2s 并保留提示，撤销恢复 0.5/0.8；分轨框选拖动预览命中卡片且提示保留，提交后选区包含 199；拖动末步 +24px 延长前一步时长，撤销恢复，提示保留；
- 820×560 与 1180×760 截图均覆盖组合键与长按，PNG IHDR 尺寸与 `capturePage` 尺寸一致；
- 页面无未处理 console error。

`test:e2e:gamepad-editor` 截图环境变量：`CSP7_SCREENSHOT_DIR`（未设置时仍跑断言但不写文件；本次已设为 `docs/1.1.0/gamepad/CSP-7-handoff`）。

### 5.2 未通过 / 预期失败项（如实记录）

1. **`npm.cmd run test:e2e:keys-warnings`：47/48 通过，失败 1 项（既有 / 非 CSP-7 引入）**
   - 失败断言：`批量调时保持警告总数时，原地移除旧冷却标记、提示并支持撤销`（`tests/e2e/editor-keys-warnings.test.js:1507`）
   - 返回数据：`{"before":true,"after":false,"reused":true,"undo":true}`
   - 现场：该测试的预加载替身只暴露 `updateAxis` / `showOverlay` / 等旧桌面桥方法，没有 `wwDesktop.gamepad`，`GamepadEditor.refresh()` 将其置为 inactive；`timeline-render.js` / `timeline-time-view.js` 的钩子虽会被调用，但 `decorateStep` 在 `!model.active` 时直接返回原 `el`，不产生 DOM 改动。该失败在 `index.html` 接入 CSP-7 脚本前、后各重复运行均复现同一断言；相关逻辑位于 `js/timeline-time-patch.js` 与 `StepWarnings`（不在 CSP-7 允许修改的模块范围），请主 Agent 合并后排查修复，CSP-7 未改该文件。
2. 之前交接中提到的 `test:unit:structure` / `test:unit:contract` “缺少 `js/gamepad-editor.js` 引入”预期失败已因主 Agent 接入 `index.html` 消除，复测均为全通过（7/7、19/19）。
3. 未运行的额外测试：未跑 `npm test` 全量聚合（要求的是上述串行清单），未做真实硬件 / 真实游戏验证（见第 6 节）。

---

## 6. 证据与未测范围

### 6.1 截图证据

- `docs/1.1.0/gamepad/CSP-7-handoff/gamepad-editor-820x560.png`（820×560，122977 字节）
- `docs/1.1.0/gamepad/CSP-7-handoff/gamepad-editor-1180x760.png`（1180×760，156585 字节）

两张截图均为合成轴（声骸 `echo` → 重击 `heavy` → 普攻 `normal` → 切人 `sanhua` → 共鸣 `resonance`），扁平视图、Xbox 图例，画面可见 `LB + X` 组合键与 `X` 长按重击键帽（原键鼠键帽已隐藏），由 `tests/e2e/gamepad-editor.test.js` 在运行时断言 chord / hold 类、提示可见、PNG 尺寸后保存。

### 6.2 未测范围（替身 vs 实机严格区分）

- **仅使用合成数据与替身**：所有单元测试 / E2E 使用合成队伍、合成轴、合成 `pressId`、注入事件与预加载 `window.wwDesktop.gamepad` 替身；未使用真实用户存档或角色包样例。
- **未做实机手柄 / 真实 SDL 服务 / 真实游戏验证**：未连接物理 Xbox / PS 手柄，未在游戏中实测按压时长、断连、混合源；CSP-3 / CSP-5 的实机验证由对应负责人负责，CSP-7 只验证已解析动作流到 Recorder 的逻辑与编辑器提示 UI。
- **主进程录制接线尚未在本分支 E2E 联通**：`record-ipc.js` / `desktop/gamepad/controller.js` / `runtime-controller.js` 的接线需主 Agent 按第 4.3 节落实后，另行做桌面主进程录制联调；当前单测用手动 `Recorder.start` + `adapter.arm/feed` 替身，E2E 只覆盖编辑器 UI 与预加载替身。
- **混合源实时去重**：CSP-7 单测覆盖“已去重后的事件”进入适配器 / Recorder 的等价性；实时键鼠 + 手柄混合源的去重仍由 CSP-5 控制器负责，主 Agent 接入录制路径时需确认。
- **未做真实打包 / 版本变更 / 提交 / 推送 / 发布**：版本保持 1.1.0，无生成安装包 / tag / GitHub Release 操作。

---

## 7. 复现命令

在项目根目录 `<repo>`（PowerShell）：

```powershell
# 独立单测
node tests/unit/gamepad-recording.test.js
npm.cmd run test:unit:recorder
npm.cmd run test:unit
npm.cmd run test:unit:share

# CSP-7 Electron E2E（保存截图证据）
$env:CSP7_SCREENSHOT_DIR = "<repo>\docs\1.1.0\gamepad\CSP-7-handoff"
npx.cmd electron tests/e2e/gamepad-editor.test.js

# 串行回归
npm.cmd run test:e2e:skills
npm.cmd run test:e2e:keys-warnings
npm.cmd run test:e2e:lane-marquee
npm.cmd run test:e2e:compatibility

# 静态检查与结构 / 契约
npm.cmd run lint
npm.cmd run test:unit:structure
npm.cmd run test:unit:contract

# 所改路径空白检查
git diff --check -- desktop/recorder.js js/app-recorder.js js/timeline-render.js js/timeline-time-view.js js/gamepad-editor.js css/gamepad-editor.css desktop/gamepad-recording.js tests/unit/gamepad-recording.test.js tests/e2e/gamepad-editor.test.js
```

预期：当前工作区 `test:unit:structure`、`test:unit:contract` 已全绿；`test:e2e:keys-warnings` 的既有失败需单独处理。若主 Agent 重新合并 / 变基导致 `index.html` 引入丢失，按第 4.1 节补回。