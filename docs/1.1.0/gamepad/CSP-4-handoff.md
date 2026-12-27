# CSP-4 · Agent C 交接 · 设置页手柄绑定与测试面板

2026-12-27 · WWAxis 1.1.0 本地工作区。按 [CSP-4-C.md](CSP-4-C.md) 与 [README.md](README.md) 完成设置页「手柄」模块：输入源、图例、设备管理、动作绑定、实时测试面板与高级阈值；通过可注入适配器独立开发，**未接入正式入口**，接线与 CSP-5 主进程/IPC 由主 Agent 落实（见第 3 节）。

## 1. 交付清单

| 文件 | 状态 | 有效 / 总行 | SHA-256 前 12 位 | 说明 |
| --- | --- | --- | --- | --- |
| `js/gamepad-settings-model.js` | 新增 | 468 / 528 | `dd959b58d7bd` | 纯逻辑：默认值与旧配置归一化、绑定解析/校验、冲突检测、保存增量、捕获状态机、测试面板状态归约、适配器状态归一化、设备摘要。无 DOM / 存储 / IPC。 |
| `js/app-settings-gamepad.js` | 新增 | 498 / 512 | `0e4dcb606ecc` | UI 模块：`AppSettingsGamepad.mount(container, adapter)` / `unmount()`；仅通过适配器读写。 |
| `css/settings-gamepad.css` | 新增 | — / 407 | `70f085296909` | `.gp-settings` 作用域；只用项目主题变量；深浅/自定义主题、820×560 与 1180×760。 |
| `tests/unit/gamepad-settings.test.js` | 新增 | — / 296 | `55573da2c1e6` | Node 纯逻辑 + UI 静态契约，122 项。 |
| `tests/e2e/gamepad-settings.test.js` | 新增 | — / 987 | `b99813dd5624` | Electron 独立测试页 + 模拟适配器，87 项 + 10 张截图。 |
| `docs/1.1.0/gamepad/CSP-4-evidence/*.png` | 新增 | — | — | 10 张截图，见第 5 节。 |
| `docs/1.1.0/gamepad/CSP-4-handoff.md` | 新增 | — | — | 本交接。 |

**未改任何共享文件**：`index.html`、`overlay/overlay.html`、主进程、preload、`desktop/settings.js`、播放引擎、公共语言包、`package.json`、`package-lock.json`、`tests/run-all.mjs`、主清单、版本、工作流、安装器均未改动；未读取或修改 `examples/axes/` 与用户存档；保留其他 Agent 的工作区改动。单模块预算：`js/gamepad-settings-model.js` 468/528、`js/app-settings-gamepad.js` 498/512（均 ≤500 有效 / ≤700 原始）。

## 2. 实现与共享接口

### 2.1 挂载 / 卸载 API

```js
const handle = AppSettingsGamepad.mount(container, adapter);
// handle = { unmount(), refresh(), root }
AppSettingsGamepad.unmount();          // 卸载当前实例（幂等）
AppSettingsGamepad.text;               // 中英词条表（= GamepadSettingsModel.TEXT）
```

- `container` 需为可 `appendChild` 的 DOM 元素（建议 `<div id="settings-gamepad-mount"></div>`）；`adapter` 为 `null` / `undefined` 时进入浏览器降级（只保留键鼠输入源与说明，不禁用现有键鼠设置）。
- `mount` 会先卸载旧实例，重复挂载安全；返回的 `unmount` 与全局 `AppSettingsGamepad.unmount()` 等价；`refresh()` 重新 `getState()`。
- 不导出 `init` / `bindEvents`，不访问 `wwDesktop`、`localStorage`、`getElementById`、`ipcRenderer`；不调用轴、录制或系统按键 API。
- 事件：`ww:language-changed`（与 `js/i18n.js` 成对）、`window` 的 `blur` / `focus`、`document` 的 `visibilitychange` 与捕获阶段 `keydown`（仅处理 Esc）、`IntersectionObserver`（设置页隐藏/切页时结束捕获与测试并解除订阅；重新可见时重订并刷新）。

### 2.2 适配器契约（主 Agent CSP-5 注入）

| 方法 | 约定 |
| --- | --- |
| `getState()` | 必填，返回 `Promise<State>`；挂载、`refresh()`、重新检测后调用。 |
| `save(patch)` | 必填，`patch` 只含 `inputFollow.gamepad` 的增量字段（如 `{source:'auto'}`、`{legend:'playstation'}`、`{device:'xbox'}`、`{press:0.45}`、`{bindings:{...完整 bindings...}}`）；成功可返回更新后的 `State` 或 `{ok:true}`；失败必须 reject，UI 回滚本地值并显示「保存失败，已恢复原设置」。 |
| `selectDevice(sessionId)` | 必填，选择会话内设备；`sessionId === ''` 表示自动。可返回 `State`；随后 UI 另存 `device` 类别偏好（`auto` / `xbox` / `playstation` / `unknown`）。`sessionId` 只在会话内使用，不写入设置文件。 |
| `rescan()` | 可选；若存在 UI 会调用后再 `getState()`；不存在也能工作（仅 `getState()`）。 |
| `startTest()` | 必填；打开测试面板或开始捕获时调用。可返回 `State` / `{ok:true}`，也可 reject 或返回 `{ok:false,error}`。播放/录制中主进程也应拒绝，避免与 UI 检查竞争。迟到 resolve 由 UI token 忽略。 |
| `stopTest()` | 必填；关闭测试、结束捕获、失焦/切页、拔线、卸载时调用；应幂等并停止模拟量推送。 |
| `subscribe(fn)` | 必填，同步返回取消订阅函数 `off()`；推送 `State` 或增量 patch（见下）。 |

**State（`getState()` 返回；也接受 `{ state: State }` 包装）**

```ts
{
  settings: { gamepad?: GamepadSettings } | GamepadSettings, // 嵌套 settings.gamepad 或直接 gamepad 字段均可
  gamepad?: GamepadSettings,
  devices: Array<{ sessionId: string, name: string, family: 'xbox' | 'playstation' | 'unknown' }>,
  selectedId: string,          // 会话内选中设备；空串 = 自动
  available: boolean,          // false = 原生手柄服务不可用
  reason?: string,             // 不可用原因 / 'browser' / 'disconnected' 等，最长 120 字
  browser?: boolean,           // true 或 reason === 'browser' 时显示浏览器降级
  testing?: boolean,
  pressed?: string[],          // 仅测试/捕获期间有意义；只接受 16 个位置码
  triggers?: { lt?: number, rt?: number }, // 0–1
  playing?: boolean, recording?: boolean, busy?: boolean, // busy 也可由 playing/recording 推导
  disconnected?: boolean       // 拔线状态；或 selectedId 不在 devices 中也会判定为断开
}
```

- `devices` 清洗：`sessionId` 去重必需、`name` 兜底 `Gamepad`、`family` 仅 `xbox/playstation/unknown`；同名设备 UI 自动加 ` #1` / ` #2` 后缀，按 `sessionId` 精确选择，不会静默换手柄。
- `pressed` 只允许 `south/east/west/north/back/start/ls/rs/lb/rb/up/right/down/left/lt/rt`；`guide` 及未知码被过滤。
- 状态摘要优先级：浏览器模式 → 原生服务不可用（含 `reason`）→ 断开 / 选中设备消失 → 无设备 → 已选设备名称 → 多设备数量。

**推送 patch（`subscribe(fn)` 回调）**

```ts
{
  settings?: ..., gamepad?: ..., devices?: ..., selectedId?: ...,
  available?: boolean, reason?: string, browser?: boolean,
  testing?: boolean, playing?: boolean, recording?: boolean, busy?: boolean,
  disconnected?: boolean,
  pressed?: string[],          // 权威按下集合；UI 同时用它与上次的差集推导 down/up
  triggers?: { lt?: number, rt?: number }, // 0–1；UI 按 press/release 阈值做滞回
  events?: Array<{ type: 'down' | 'up' | 'analog', code: string, value?: number }>
}
```

- 捕获优先消费 `events`；没有 `events` 时由 `pressed` 差集推导 `down` / `up`，所以适配器二选一即可。
- `events` / `pressed` 中的 `down`/`up` 用于绑定捕获与测试高亮；`analog`（或 `triggers` 变化）用于 LT/RT 进度与滞回。**仅测试面板/捕获期间推送 `pressed` / `triggers` / `analog`**；不要在正常跟练或非测试时向前端推高频模拟量。
- 断开时推送 `disconnected:true`（并可清空 `devices` / `pressed` / `triggers`）；UI 结束测试与捕获并提示「手柄已断开，测试已停止。」；重连后推送 `devices` 与 `disconnected:false`，用户再选择/重新检测。
- 播放/录制中推送 `playing:true` / `recording:true`（或 `busy:true`）；UI 禁止打开测试与捕获并显示对应提示。主进程的 `startTest` 也应拒绝，形成双保险。
- 适配器不得把设备路径、序列号、原始输入写入设置或前端状态。

### 2.3 设置字段、默认值与校验（`inputFollow.gamepad`）

```json
{
  "source": "keyboard",
  "legend": "auto",
  "device": "auto",
  "press": 0.30,
  "release": 0.15,
  "chordMs": 80,
  "bindings": {
    "normal": "west", "heavy": "west", "resonance": "north",
    "ultimate": "rt", "echo": "lb+west", "dodge": "rb", "jump": "south",
    "switch": ["up", "right", "down"], "assist": "", "note": ""
  }
}
```

| 字段 | 取值 / 校验 | 默认 | 说明 |
| --- | --- | --- | --- |
| `source` | `keyboard` / `gamepad` / `auto` / `mixed` | `keyboard` | 旧用户升级后保持键鼠；`auto` 开始时选源并锁定本轮；`mixed` 才同时消费两路并按动作/时间去重。 |
| `legend` | `auto` / `xbox` / `playstation` | `auto` | 只影响键帽显示，**不修改动作映射**；设备读取与图例独立，可手动指定图例。 |
| `device` | `auto` / `xbox` / `playstation` / `unknown` | `auto` | 仅设备类别偏好，不存 `sessionId`；`auto` 或按所选设备 family 写入。 |
| `press` | 0.10–0.95（步进 0.05） | 0.30 | 扳机按下阈值；越界/非法拒绝保存并提示。 |
| `release` | 0.05–0.90（步进 0.05），必须 `release < press` | 0.15 | 释放阈值；不满足时拒绝保存。 |
| `chordMs` | 20–300 的整数（步进 10） | 80 | 组合键识别时间。 |
| `bindings.normal/heavy/resonance/ultimate/echo/dodge/jump/note` | 单键、`修饰键+按键`（修饰键 `lb/rb/lt/rt` 在前）或空串 | 见上 | `normal` 与 `heavy` 允许共用同键；其他动作同键报冲突。 |
| `bindings.switch` | 长度 3 的数组，对应槽位 1/2/3 | `["up","right","down"]` | 切人按当前槽位。 |
| `bindings.assist` | 合法绑定或空串 | `""` | 协奏/辅助（保留字段，UI 不单独编辑，保存时保留）。 |

- 允许位置码：`south/east/west/north/back/start/ls/rs/lb/rb/up/right/down/left/lt/rt`；`guide` 禁止绑定（捕获时提示「Guide 键仅用于识别，不能绑定。」）。拒绝三键、未知码、修饰键不在前、修饰键+修饰键、`lb+lb` 等。
- 冲突：同一规范化绑定被 ≥2 动作使用即冲突并高亮提示，**仍允许保存**（提示「已绑定：…（存在重复键位）」）；例外仅 `normal` + `heavy` 两者同键；`lb+west` 与 `west` 字符串不同，天然共存。默认键位无冲突。
- 旧配置：缺 `gamepad` 字段时使用默认值；缺失的动作键补默认，显式空串保留清空；非法值回落默认/裁剪；未知顶层字段与未知动作字段在归一化对象中保留，但 `buildPatch` 只提交已变化的本模块字段。
- 保存只提交增量：`source/legend/device/press/release/chordMs` 中变化的字段，或完整的 `bindings` 对象；无变化不调用 `save`。保存失败自动回滚到操作前的值。
- 沿用现有总开关 `inputFollow.enabled` 与现有「播放行为 → 重击长按」阈值；本模块**不重复定义**重击长按字段，界面仅提示沿用现有设置。

### 2.4 交互与生命周期

- **捕获**：点击动作绑定按钮 → 若测试面板未打开则临时 `startTest()`；修饰键先挂起并显示「LB + …」；再按普通键得到组合；单独松开修饰键得到单键；`guide`/未知键拒绝并提示；Esc、点击其他区域、窗口失焦、切页、拔线、卸载均取消捕获；捕获结束停止临时测试流并重新订阅设备状态；捕获完成后按冲突情况提示并保存。
- **测试面板**：打开调用 `startTest()`；面板固定提示「仅用于检测按键，不会推进当前轴，也不会写入录制内容。」；显示 16 个键帽（高亮 `is-down`）、当前按键、组合键结果（组合优先：`LB+X` 命中声骸时不误触普攻/重击）、LT/RT 实时进度条与 press/release 阈值标记；松开恢复 `—` / `0%`。播放或录制活跃、原生服务不可用、无设备、无适配器时禁止打开并给出原因。
- **关闭 / 清理**：关闭按钮、Esc、窗口失焦、页面隐藏/切页、拔线、卸载都会结束捕获与测试，调用 `stopTest()` 并处理迟到异步（`testSeq` / `opSeq` 令牌）；关闭测试与捕获结束后重新订阅设备状态，以便接收忙碌/设备/重连推送；失焦、切页、卸载则完全解除订阅，重新聚焦/可见时重订并 `refresh()`。
- **键帽**：测试面板优先调用 Agent A 的 `GamepadGlyphs.render({family, binding})` 并高亮 `is-current`；若未加载 `js/gamepad-glyphs.js`（或返回空串）则自动回退文字键帽（`A/B/X/Y/LB/RB/LT/RT/↑←↓→/LS/RS/Back/Start` 或 PS 对应文案）。未实现第二套 SVG 图标系统。绑定按钮与设备/动作名仍用文字标签，保证紧凑与可读。
- **不写入**：测试/捕获只调用适配器约定方法，不推进轴、不写入录制、不模拟系统按键；不把原始按键或设备编号写入存档。

## 3. 主 Agent 接入点（未落实，待接线）

### 3.1 `index.html`

1. **样式**（`<head>` 中现有样式之后，建议 `css/style.css` / `css/app-update.css` 之后）：
   ```html
   <link rel="stylesheet" href="css/gamepad-glyphs.css">
   <link rel="stylesheet" href="css/settings-gamepad.css">
   ```
   `gamepad-glyphs.css` 为 Agent A 的共享键帽样式；若暂不接 Agent A，仅加载 `settings-gamepad.css` 也能以文字键帽运行。
2. **脚本**（`js/i18n.js`、`js/theme.js` 之后，`js/app-settings.js` / `js/main.js` 之前）：
   ```html
   <script src="js/gamepad-glyphs.js"></script>
   <script src="js/gamepad-settings-model.js"></script>
   <script src="js/app-settings-gamepad.js"></script>
   ```
   必须保证 `js/gamepad-settings-model.js` 在 `js/app-settings-gamepad.js` 之前；`js/gamepad-glyphs.js` 建议在 `app-settings-gamepad.js` 之前（也可之后，渲染时特性检测）。
3. **DOM 挂载点**：在「设置 → 播放与跟随」`<section class="settings-section">`（当前 `index.html` 第 621–727 行）内，建议在鼠标切人说明之后、`<h4 class="settings-subtitle">当前轴覆盖</h4>` 之前（第 650 行后）插入：
   ```html
   <div id="settings-gamepad-mount"></div>
   ```
   **不要再加 `<h4 class="settings-subtitle">手柄</h4>`**：模块自身已渲染 `.gp-head-title`（「手柄」/「Gamepad」）与状态胶囊；重复标题会出现两行「手柄」。若设计上需要沿用页面 subtitle 样式，可改为隐藏 `.gp-head-title`，但推荐直接使用模块标题。

### 3.2 设置页 / 主窗口装配示例

在 `js/app-settings.js` 的 `init()` 末尾或 `js/main.js` 初始化设置后调用：

```js
function createGamepadAdapter() {
  const bridge = window.wwDesktop && window.wwDesktop.gamepad;
  if (!bridge) return null; // 浏览器版：只保留键鼠设置
  return {
    getState: () => bridge.getState(),
    save: patch => bridge.save(patch),
    selectDevice: id => bridge.selectDevice(id),
    rescan: () => bridge.rescan(),
    startTest: () => bridge.startTest(),
    stopTest: () => bridge.stopTest(),
    subscribe: fn => bridge.onState(fn)
  };
}

const gpMount = document.getElementById('settings-gamepad-mount');
if (gpMount) AppSettingsGamepad.mount(gpMount, createGamepadAdapter());
// 页面销毁 / 热重载时：AppSettingsGamepad.unmount();
```

- 浏览器版没有 `window.wwDesktop.gamepad` 时传 `null`，模块显示「浏览器版」并保留键鼠设置，不影响现有输入跟随开关。
- 重复调用 `mount` 会自动卸载旧实例；测试覆盖 30 轮连续开关。
- 现有设置页的键位捕获与全局 Esc 互不干扰：本模块只在自身捕获/测试激活时于捕获阶段处理 Esc，并 `preventDefault` / `stopPropagation`。

### 3.3 `desktop/settings.js` 默认值与迁移

在 `DEFAULTS.inputFollow` 增加 `gamepad` 默认对象（深拷贝，勿共享 `switch` 数组引用）：

```js
gamepad: {
  source: 'keyboard', legend: 'auto', device: 'auto',
  press: 0.30, release: 0.15, chordMs: 80,
  bindings: {
    normal: 'west', heavy: 'west', resonance: 'north', ultimate: 'rt',
    echo: 'lb+west', dodge: 'rb', jump: 'south',
    switch: ['up', 'right', 'down'], assist: '', note: ''
  }
}
```

- 读取旧配置时：若 `raw.inputFollow.gamepad` 缺失，补上述默认；若存在，合并默认并保留未知字段（可复用 `require('../js/gamepad-settings-model.js').normalize`，该模型为无 DOM 的 CommonJS/浏览器双用；或在主进程实现等价归一化）。
- 保存局部 `inputFollow` 时：`partial.inputFollow.gamepad` 与当前值浅合并后归一化；不要丢弃未知字段；**不要写入 `sessionId`**，设备类别偏好只存 `device`。
- 不要改动既有 `inputFollow.enabled`、`mouseSwitch`、`schema` 迁移逻辑；旧用户升级后 `source` 保持 `keyboard`，原有键鼠行为不变。
- 实际采样/播放由 CSP-5 控制：`inputFollow.enabled` 为总开关；按 `source`、`legend`、`device`、`press`、`release`、`chordMs`、`bindings` 解析动作；重击长按继续使用现有 `play.heavyHoldMs`；混合模式按动作 + 时间 + 来源去重；测试模式与播放/录制互斥。

### 3.4 建议 IPC / preload 桥接（CSP-5）

本模块不直接依赖 IPC，以下为实现适配器的建议通道（通道名可调整，只要 renderer 适配器映射到 2.2 的方法即可）：

| 方向 | 通道 | 载荷 → 返回 |
| --- | --- | --- |
| invoke | `gamepad:get-state` | `()` → `State` |
| invoke | `gamepad:save-settings` | `(patch)` → `State` 或 `{ok:true}`；失败 reject |
| invoke | `gamepad:select-device` | `(sessionId)` → `State` |
| invoke | `gamepad:rescan` | `()` → `State` |
| invoke | `gamepad:start-test` | `()` → `State` / `{ok:true}`；忙碌/播放/录制/不可用/无设备时 `{ok:false,error}` |
| invoke | `gamepad:stop-test` | `()` → `{ok:true}` |
| main → renderer | `gamepad:state` | `State` 或增量 patch；preload 暴露 `onState(cb)` 并返回取消函数 |

- 主进程校验 IPC 来源与 payload，只转发白名单字段；不把设备路径、序列号、原始输入暴露给前端或写入设置。
- 仅在测试面板/捕获期间推送 `pressed` / `triggers` / `analog`；正常跟练与录制按需采样，停止/禁用/退出时清理。
- 播放/录制/测试互斥在主进程同样校验；拔线/换设备/切输入源清空 held/pending；重连后采基线并等用户确认。
- `available:false` 时携带简短 `reason`（如缺少原生库/服务未启动），UI 会禁用游戏源并展示原因，同时保留键鼠设置与高级阈值编辑。

### 3.5 待接入的中英词条

本模块自带完整双语 `TEXT` 表（`GamepadSettingsModel.TEXT` / `AppSettingsGamepad.text`），通过 `I18n.getLang()` 与 `ww:language-changed` 切换，**不依赖公共语言包也能正常工作**。若主 Agent 要统一并入公共语言包，请按下列 65 条添加（键名 → 中文 / 英文）：

| 键 | 中文 | English |
| --- | --- | --- |
| `title` | 手柄 | Gamepad |
| `sourceLabel` | 输入设备 | Input Source |
| `sourceKeyboard` | 键盘与鼠标 | Keyboard & Mouse |
| `sourceGamepad` | 手柄 | Gamepad |
| `sourceAuto` | 自动识别 | Auto Detect |
| `sourceMixed` | 键鼠与手柄混合 | Mixed |
| `sourceKeyboardNote` | 只读取键鼠，保持旧版行为。 | Reads keyboard and mouse only (existing behavior). |
| `sourceGamepadNote` | 只读取手柄按键，键鼠不参与跟练。 | Reads gamepad buttons only. |
| `sourceAutoNote` | 开始时自动选择可用输入源，并在本轮锁定。 | Picks an available source at start and locks it for the session. |
| `sourceMixedNote` | 同时读取键鼠与手柄，按动作与时间自动去重。 | Reads both sources and deduplicates by action and time. |
| `legendLabel` | 手柄图例 | Button Legend |
| `legendAuto` | 自动识别 | Auto |
| `legendNote` | 图例只影响键帽显示，不改变设备识别或动作绑定。 | Legend only changes button labels; it does not change detection or bindings. |
| `deviceLabel` | 已连接设备 | Connected Device |
| `deviceAuto` | 自动选择手柄 | Automatic |
| `rescan` | 重新检测 | Rescan |
| `rescanning` | 检测中… | Scanning… |
| `rescanned` | 已重新检测手柄 | Gamepads rescanned |
| `rescanFail` | 重新检测失败：{msg} | Rescan failed: {msg} |
| `bindTitle` | 动作绑定 | Action Bindings |
| `resetBindings` | 恢复默认 | Restore Defaults |
| `resetDone` | 已恢复默认手柄键位 | Default gamepad bindings restored |
| `clear` | 清除绑定 | Clear binding |
| `clearDone` | 已清除绑定 | Binding cleared |
| `capturing` | 按下手柄按键… | Press a gamepad button… |
| `captureHint` | 正在捕获：按单键，或先按住 LB / RB / LT / RT 再按另一键；Esc 或点击其他区域取消。 | Capturing: press one button, or hold LB / RB / LT / RT then press another. Esc or click elsewhere cancels. |
| `bindHint` | 支持单键与「修饰键 + 按键」组合；普攻与重击可共用按键，LB + X 与 X 可共存。 | Single buttons and modifier + button chords are supported. Normal and Heavy may share a button; LB + X can coexist with X. |
| `captureCancelled` | 已取消捕获 | Capture cancelled |
| `captureFail` | 无法开始按键捕获：{msg} | Cannot start capture: {msg} |
| `bound` | 已绑定：{label} | Bound: {label} |
| `boundConflict` | 已绑定：{label}（存在重复键位） | Bound: {label} (duplicate binding) |
| `conflictShort` | 冲突 | Conflict |
| `testTitle` | 手柄测试 | Gamepad Test |
| `testOpen` | 打开测试 | Open Test |
| `testClose` | 关闭测试 | Close Test |
| `testStarting` | 启动中… | Starting… |
| `testNotice` | 仅用于检测按键，不会推进当前轴，也不会写入录制内容。 | For button testing only. It will not advance the axis or write any recording. |
| `testPressed` | 当前按键 | Pressed |
| `testResult` | 组合键结果 | Chord Result |
| `testNone` | — | — |
| `testClosed` | 测试已结束 | Test closed |
| `testHint` | 按下手柄按键可查看高亮、组合键与扳机进度。 | Press gamepad buttons to see highlights, chords and trigger levels. |
| `noDeviceTest` | 未检测到手柄，连接后再开始测试。 | No gamepad detected. Connect one before testing. |
| `noDeviceCapture` | 未检测到手柄，连接后才能捕获键位。 | No gamepad detected. Connect one before capturing. |
| `busyPlay` | 正在播放，结束后再测试或捕获。 | Playback is active. Try again after it stops. |
| `busyRecord` | 正在录制，结束后再测试或捕获。 | Recording is active. Try again after it stops. |
| `startFail` | 无法开始测试：{msg} | Cannot start test: {msg} |
| `pausedOnBlur` | 窗口失焦或切页，已暂停手柄测试。 | Paused gamepad test (window blurred or page hidden). |
| `advTitle` | 高级设置 | Advanced |
| `advPress` | 扳机按下阈值 | Trigger press threshold |
| `advRelease` | 扳机释放阈值 | Trigger release threshold |
| `advChord` | 组合键识别时间 | Chord window |
| `advHeavy` | 重击长按沿用「播放行为」中的重击长按设置。 | Heavy-attack hold time follows the existing Playback behavior setting. |
| `saveFail` | 保存失败，已恢复原设置：{msg} | Save failed, reverted: {msg} |
| `loadFail` | 读取手柄设置失败：{msg} | Failed to load gamepad settings: {msg} |
| `noAdapter` | 当前环境不支持手柄设置（仅桌面程序可用）。 | Gamepad settings are unavailable here (desktop app only). |
| `unavailable` | 原生手柄服务不可用，仅保留键鼠设置。 | Native gamepad service unavailable; keyboard and mouse settings remain. |
| `statusOk` | 已连接 | Connected |
| `statusWarn` | 未连接 | Offline |
| `statusError` | 不可用 | Unavailable |
| `statusMuted` | 浏览器版 | Browser |
| `familyXbox` | Xbox | Xbox |
| `familyPlaystation` | PlayStation | PlayStation |
| `familyUnknown` | 通用手柄 | Generic |
| `deviceLost` | 手柄已断开，测试已停止。 | Gamepad disconnected; test stopped. |

动作名（`GamepadSettingsModel.ACTIONS`，若并入公共语言包）：`普攻` → `Normal Attack`、`重击` → `Heavy Attack`、`共鸣技能` → `Resonance Skill`、`共鸣解放` → `Resonance Liberation`、`声骸` → `Echo Skill`、`闪避` → `Dodge`、`跳跃` → `Jump`、`切换角色 1/2/3` → `Switch Character 1/2/3`、`手动确认（可选）` → `Manual Confirm (optional)`。

**Agent A 键帽词条**：`js/gamepad-glyphs.js` 的 `label()` 会读取 `I18n.t`，请在 `data/i18n-en-base.js` 加入 CSP-2 交接列出的 8 条：
`十字键 ↑/→/↓/←` → `D-pad ↑/→/↓/←`、`视图键` → `View`、`创建键` → `Create`、`菜单键` → `Menu`、`选项键` → `Options`。

### 3.6 测试入口（建议，未修改）

- `package.json`：`"test:unit:gamepad-settings": "node tests/unit/gamepad-settings.test.js"`、`"test:e2e:gamepad-settings": "electron tests/e2e/gamepad-settings.test.js"`。
- `tests/run-all.mjs`：加入 `tests/unit/gamepad-settings.test.js` 与 Electron 串行队列的 `tests/e2e/gamepad-settings.test.js`。
- 接线后 `npm.cmd run test:unit:structure` 与 `npm.cmd run test:unit:contract` 的「未引入」失败项应随 `index.html` 引入 `js/gamepad-settings-model.js`、`js/app-settings-gamepad.js`、`js/gamepad-glyphs.js` 消除。

## 4. 复现命令与实测结果

> 本专项测试均为**替身/模拟适配器**验证；未连接实体手柄、未启动真实原生服务、未接正式 IPC / 主进程 / 正式设置页。替身结果与实机范围分开记录，未改低任何门槛。

| 命令 | 退出码 | 结果 |
| --- | --- | --- |
| `node tests/unit/gamepad-settings.test.js` | 0 | **122 / 122 通过**：默认值与旧配置迁移、非法值裁剪/回落、未知字段保留、绑定解析与中英标签、冲突规则、增量保存、高级校验、捕获状态机、滞回/组合优先/testView、适配器归一化、设备摘要、UI 静态契约与词条完整性。 |
| `CSP4_SCREENSHOT_DIR="docs/1.1.0/gamepad/CSP-4-evidence" ./node_modules/.bin/electron tests/e2e/gamepad-settings.test.js`（先 `unset ELECTRON_RUN_AS_NODE`） | 0 | **87 / 87 通过**：真实 Electron 渲染 + 真实 `css/style.css`、`css/settings-gamepad.css`、`css/gamepad-glyphs.css`、`js/i18n.js`、`js/theme.js`、`js/gamepad-glyphs.js`、`js/gamepad-settings-model.js`、`js/app-settings-gamepad.js`，注入可控模拟适配器；覆盖旧配置、输入源/图例独立、设备/同名设备/重检/失败、单键/组合/修饰键/guide 拒绝/Esc/点外/失焦取消、清除/恢复默认/冲突、无设备/拔线重连/不可用/浏览器降级、测试面板高亮与组合结果/扳机滞回/阈值即时生效/忙碌禁止/迟到 startTest/保存失败回滚/只调用约定适配器方法、高级校验与回滚、重复挂载/卸载/30 轮开关/切页与失焦、GamepadGlyphs 模式与无 Glyphs 文字回退、820×560 无横向溢出、1180×760 双列、无脚本错误、10 张截图写入。 |
| `unset ELECTRON_RUN_AS_NODE && ./node_modules/.bin/electron tests/e2e/gamepad-settings.test.js`（不设截图目录） | 0 | **87 / 87 通过**（同上，跳过 PNG 写入；截图场景仍校验布局与溢出）。 |
| `npx eslint js/gamepad-settings-model.js js/app-settings-gamepad.js tests/unit/gamepad-settings.test.js tests/e2e/gamepad-settings.test.js` | 0 | 本专项文件 0 错误 / 0 警告。 |
| `npm.cmd run lint` | 1 | 本专项文件 0 问题；全仓失败项均来自其他 Agent 文件：`tests/csp3/validate.js:445`（`devE` 未使用）、`tests/unit/gamepad-service.test.js:238/393`（`publicDevice`、`idB` 未使用）；另有 `desktop/gamepad/native.js:118/125` 两条 unused eslint-disable warning。未改这些文件。 |
| `npm.cmd run test:unit:structure` | 1 | **6 / 7 通过**；唯一失败：`js/ 全部被 index.html 引入 → js/app-settings-gamepad.js, js/gamepad-glyphs.js, js/gamepad-settings-model.js`（本专项与 Agent A 尚未接线，禁止改 `index.html`）。单文件规模检查通过；本专项 `js/app-settings-gamepad.js` 498 / 512，`js/gamepad-settings-model.js` 468 / 528。 |
| `npm.cmd run test:unit:contract` | 1 | **18 / 19 通过**；唯一失败同上「未引入」；跨模块导出（含 `GamepadGlyphs.render`）、全局模块唯一、事件成对、装配与 CSP 等均通过。 |
| 行尾空白 / `git diff --check` | 0 | 本专项 5 个新文件无行尾空白、无 CR、无 diff 检查问题（新文件为未跟踪，另以 Node 逐行校验）。 |

### 替身 vs 实机

- **已测（替身/模拟）**：全部逻辑、UI 交互、保存回滚、断开/重连、无设备、原生服务不可用、浏览器降级、30 轮开关、测试不推进/不录制（适配器仅暴露约定方法，无 advance/record）、文字回退与 GamepadGlyphs 集成、10 张主题/语言/尺寸截图。
- **未测（实机/主 Agent 范围）**：实体 Xbox/PlayStation 手柄与 SDL3 原生服务、Steam Input、游戏前台、真实 IPC/preload/主进程接线、真实 `desktop/settings.js` 落盘与旧存档迁移、真实设置页滚动/切页、播放/录制互斥联调、真实悬浮窗与编辑器键帽、高 DPI/多屏、读屏软件、浏览器（Chrome/Edge/Firefox）实际运行。以上需 CSP-5 集成后由 CSP-8 / CSP-9 验证。

## 5. 截图与证据路径

证据目录：`docs/1.1.0/gamepad/CSP-4-evidence/`（由 `CSP4_SCREENSHOT_DIR` 触发 e2e 输出，10 张；均已在本地查看核对）。

| 文件 | 内容 |
| --- | --- |
| [zh-light-1180x760.png](CSP-4-evidence/zh-light-1180x760.png) | 中文 / 浅色（mist）/ 1180×760：已连接 Xbox，四模式、图例、设备、双列动作绑定、提示。 |
| [zh-dark-1180x760.png](CSP-4-evidence/zh-dark-1180x760.png) | 中文 / 深色（midnight）/ 1180×760：DualSense、PlayStation 图例（□ △ × L1/R1/R2）、混合模式。 |
| [zh-light-820x560.png](CSP-4-evidence/zh-light-820x560.png) | 中文 / 浅色 / 820×560 窄窗口：单列绑定、分段按钮换行、无横向溢出。 |
| [en-light-1180x760.png](CSP-4-evidence/en-light-1180x760.png) | 英文 / 浅色 / 1180×760：完整英文界面与 Xbox 键位标签。 |
| [en-dark-820x560.png](CSP-4-evidence/en-dark-820x560.png) | 英文 / 深色 / 820×560：窄窗英文 + DualSense 混合模式。 |
| [zh-custom-1180x760.png](CSP-4-evidence/zh-custom-1180x760.png) | 中文 / 自定义主题（底色 `#10203a` + 强调色 `#7c5cff`）/ 1180×760。 |
| [zh-device-test-1180x760.png](CSP-4-evidence/zh-device-test-1180x760.png) | 设备测试面板（Xbox GamepadGlyphs）：LB+X+LT 按下高亮、当前按键 `LB + X + LT`、组合结果 `声骸 (LB + X)`、LT 62% / RT 20% 扳机进度与阈值标记、高级设置。 |
| [en-device-test-820x560.png](CSP-4-evidence/en-device-test-820x560.png) | 英文 / 820×560 窄窗测试面板（PlayStation GamepadGlyphs）：L1+□+L2、组合结果 `Echo Skill (L1 + □)`、L2/R2 进度、两列高级设置。 |
| [zh-no-device-1180x760.png](CSP-4-evidence/zh-no-device-1180x760.png) | 无设备：状态「未连接」、提示重新检测、手柄源/捕获/测试禁用，键盘与鼠标设置保留。 |
| [zh-disconnected-1180x760.png](CSP-4-evidence/zh-disconnected-1180x760.png) | 断开状态（深色）：状态「未连接」、提示「手柄已断开，请重新连接或点击“重新检测”。」 |

## 6. 未测范围与风险

- **正式入口未接入**：`index.html`、主进程、preload、`desktop/settings.js`、公共语言包均未改动；截图来自独立测试页（加载真实样式/主题/脚本与模拟适配器），不是正式设置页真实滚动位置；接线后需复核与现有「输入跟随」「当前轴覆盖」「播放行为」的垂直间距与页面滚动。
- **真实设备与原生服务**：所有设备状态、按键、扳机模拟值、拔插与不可用均为适配器替身；未验证真实 Xbox / PlayStation 手柄、蓝牙/有线、Steam Input、多设备同型号、驱动缺失与真实 SDL 事件频率。
- **真实 IPC / 持久化**：未验证主进程设置落盘、旧用户存档迁移、保存失败（磁盘只读/权限）、IPC 迟到/乱序/断连；适配器返回约定已在 e2e 覆盖，但真实桥接需 CSP-5 落实。
- **播放 / 录制联调**：UI 在 `playing` / `recording` / `busy` 时禁止测试与捕获，并确保测试只调用适配器；主进程侧的真实互斥、测试不推进轴、不写录制需 CSP-5 / CSP-8 验证。
- **真实失焦 / 切页**：通过 `window` blur/focus 事件、页面 `display:none` 与 IntersectionObserver 模拟；真实 Electron 窗口失焦、多显示器/切页、后台节流下的行为需集成后复核。
- **GamepadGlyphs 依赖**：若主 Agent 只接本模块而不接 Agent A 的 `js/gamepad-glyphs.js` / `css/gamepad-glyphs.css`，测试面板自动回退文字键帽；若接 Agent A，需按 3.1 的加载顺序引入两份文件并补 8 条英文词条。
- **可访问性与高 DPI**：未做 NVDA 等真实读屏验证；截图为 DPR 1，未验证 125% / 150% 系统缩放与高 DPI 屏。
- **浏览器模式**：仅通过无适配器替身验证降级展示；未在真实浏览器中运行完整页面。

## 7. 协作声明与回退方案

- 仅新增本文件、`js/gamepad-settings-model.js`、`js/app-settings-gamepad.js`、`css/settings-gamepad.css`、`tests/unit/gamepad-settings.test.js`、`tests/e2e/gamepad-settings.test.js` 与 `docs/1.1.0/gamepad/CSP-4-evidence/`；未改任何共享文件，保留工作区其他 Agent 的改动。
- 未执行 `git reset` / `git clean` / `git stash`；未提交、推送、正式打包或发布；未关闭用户正在运行的窗口；未模拟系统按键、未向游戏写入；未读取或修改 `examples/axes/` 与用户存档。
- **回退方案**：本专项全部为新增文件，无 schema 迁移或已有文件改动。回退时删除上述 5 个代码/测试文件、`CSP-4-evidence/` 与本交接，并移除主 Agent 已加的 `index.html` 挂载点/样式/脚本引用与 `AppSettingsGamepad.mount(...)` 调用即可；若主 Agent 已在 `desktop/settings.js` 增加 `inputFollow.gamepad` 默认值，保留或按需清理均不影响旧配置读取。
- 待主 Agent 落实：第 3.1 节 DOM/样式/脚本、3.2 节装配、3.3 节设置默认与迁移、3.4 节 IPC/preload、3.5 节公共词条（含 Agent A 的 8 条）、3.6 节测试入口；随后复跑 `npm.cmd run lint`、`test:unit:structure`、`test:unit:contract` 与 `verify`。
