# CSP-3 · Agent B 交接：Windows 手柄只读服务与热插拔

- 版本：保持 `1.1.0`；本任务**未打包、未提交、未推送、未发布**，未修改任何共享文件、安装器、工作流、HTML、`package.json`/lock、`tests/csp1/*`、`examples/axes/` 或真实用户存档。
- 范围：`desktop/gamepad/` 只读设备服务、原生装载与纯解析模块；`tests/unit/gamepad-service.test.js`；`tests/csp3/` 独立真实 SDL 虚拟设备验证入口；本交接与同名证据目录 `docs/1.1.0/gamepad/CSP-3-handoff/`。
- 结论：虚拟设备验收 63 项全部通过；替身单测 202 项全部通过。**实体手柄未验证**（本机检测到实体手柄 0 台，未做人工实体验收，不宣称全手柄支持），留待 CSP-9。

## 1. 修改清单与结构预算

全部为新增文件（`git status --short` 显示 `??`，未 stage/commit）：

| 文件 | 作用 | 有效代码 / 原始行 |
| --- | --- | --- |
| `desktop/gamepad/parse.js` | 纯逻辑：位置码、family 映射、扳机归一与滞回、基线抑制、边沿派发、阈值校验、名称清洗 | 144 / 162 |
| `desktop/gamepad/native.js` | 可信 SDL3.dll 路径解析、SHA-256 校验、Koffi 3.5.1 版本校验、单例缓存、SDL3 只读适配器与计数 | 381 / 404 |
| `desktop/gamepad/options.js` | 启动参数校验、时钟/轮询间隔归一、共享小工具 | 108 / 121 |
| `desktop/gamepad/session.js` | 单设备句柄、基线采样、边沿跟踪、重采样 | 114 / 135 |
| `desktop/gamepad/catalog.js` | 设备枚举、`GetGamepads` 内存释放、设备目录与事件去重键 | 80 / 95 |
| `desktop/gamepad/service.js` | `createGamepadService(deps)`：轮询状态机、热插拔、事件、降级、幂等生命周期 | 498 / 538 |
| `tests/unit/gamepad-service.test.js` | 替身/假时钟合成单测（不加载真实 SDL、不碰真实存档） | 930 行（测试不计入 500/700 预算） |
| `tests/csp3/validate.js` | 独立 Electron 主进程真实 SDL 虚拟设备验证（仅测试使用虚拟设备 ABI） | 653 行 |
| `tests/csp3/run.js` | 跨 shell Node 启动器（`spawnSync` 运行 Electron，清除 `ELECTRON_RUN_AS_NODE`） | 31 行 |
| `tests/csp3/run.ps1` | PowerShell 启动包装（先检查 `dist/csp1-lab`） | 24 行 |
| `docs/1.1.0/gamepad/CSP-3-handoff.md` | 本交接 | — |
| `docs/1.1.0/gamepad/CSP-3-handoff/virtual.json` | 真实虚拟设备验证证据（聚合指标，无原始输入流/路径/指针/序列号） | — |

`desktop/gamepad/` 6 个 JS 文件均在 500 有效行 / 700 原始行预算内；`tests/csp1/*` 与其他 Agent 文件未改动。

## 2. 模块与接口

### 2.1 公开服务：`createGamepadService(deps)`

```js
const { createGamepadService } = require('./gamepad/service');
const gamepad = createGamepadService(); // 生产：主进程内单例，不传 deps
```

`deps`（全部可省略；仅主进程/测试注入）：

- `sdl`：替换 SDL 适配器（测试用假对象）。
- `loadNative(options)`：替换原生装载器，返回 `{ ok:true, sdl }` 或 `{ ok:false, code, message }`。
- `native`：透传给 `Native.createNativeSdl` 的选项（默认 `{}`，正式加载走 `process.resourcesPath/gamepad/SDL3.dll`）。
- `clock`：`{ now(), setTimeout(fn, ms), clearTimeout(id) }`（测试假时钟）。
- `activePollMs` 默认 `8`；`idlePollMs` 默认 `250`（允许测试注入 1–60000ms）。生产不要改默认值。

返回值 `{ list, start, stop, dispose, status }`：

- **`list()` 同步**：返回 `[{ sessionId, name, family }]`，`family ∈ 'xbox' | 'playstation' | 'unknown'`。运行中直接返回当前目录，不额外 poll；未运行时按需加载原生库并初始化 SDL 做一次枚举，**不创建定时器**。注意：这次初始化会让 SDL 子系统保持到 `stop()`/`dispose()`；只打开列表不启动监听时，主 Agent 用完应调用 `stop()` 释放。
- **`start(options, emit)`**：也兼容 `start(emit)`（options 省略）。返回：
  - 成功：`{ ok:true, available:true, state:'active'|'waiting', device:{sessionId,name,family}|null, devices:[...], selectedId:string|null, code:null, message:null }`。
  - 失败：`{ ok:false, available:boolean, state:'unavailable'|当前状态, device, devices, selectedId, code, message }`，同时（若传了 `emit`）发一条 `unavailable` 事件。
  - `options.device`：默认 `'auto'`；可为非唯一类别偏好 `'xbox' | 'playstation' | 'unknown'`；也可为当前监听会话内 `list()`/`devices` 得到的 `sessionId`（手选仅会话内有效，**不要持久化 sessionId**）。非法字符串/控制字符返回 `invalid_device`；不存在的 sessionId 返回 `device_not_found`。
  - `options.press` 默认 `0.30`，`options.release` 默认 `0.15`，必须满足 `0 ≤ release < press ≤ 1`，否则 `invalid_thresholds`。
  - `options.testMode` 默认 `false`；仅测试模式发 `analog` 事件。
  - `options.analogIntervalMs` 默认 `50`，允许 `16–1000`，否则 `invalid_options`。
  - `emit` 可为省略/`null`/函数；回调抛错会被吞掉，不会中断轮询。
- **`stop()` 幂等**：清定时器、关设备句柄、`SDL_Quit`、清空监听回调与设备目录、配置恢复默认值；返回 `{ ok:true, state:'stopped' }`（已销毁时返回 `state:'disposed'`）。**语义注意**：`stop()` 会退出 SDL 子系统并递增会话代次；下一次 `list()/start()` 重新初始化，旧 `sessionId` 失效（返回 `device_not_found`），物理手柄会重新枚举。
- **`dispose()` 幂等终态**：内部先 `stop()`，再置 `disposed`、释放 SDL 适配器引用与监听；之后 `start()` 固定返回 `code:'disposed'`，`list()` 返回 `[]`。
- **`status()`**：`{ state:'stopped'|'waiting'|'active'|'unavailable'|'disposed', available:boolean|null, selectedId, device, deviceCount, pollMode:'stopped'|'idle'|'active', activePollMs, idlePollMs, testMode, reason, message }`。

### 2.2 事件（服务只发原始位置码边沿，不做动作/组合/重击/播放/设置）

- `devices`：`{ type:'devices', sessionId: selectedId|null, at, devices:[{sessionId,name,family}] }`。启动、设备列表变化、选中变化（含断连/重连/显式切换）时发；无变化不重复发。
- `down` / `up`：`{ type, sessionId, at, code, value }`。
  - 物理码：`south, east, west, north, back, guide, start, ls, rs, lb, rb, up, down, left, right, lt, rt`。
  - 按钮索引顺序（0–14）：`south, east, west, north, back, guide, start, ls, rs, lb, rb, up, down, left, right`；`lt` 读轴 4、`rt` 读轴 5。
  - 按钮 `value` 为 `1`/`0`；扳机 `value` 归一 0–1。同 tick 顺序为按钮索引 0–14，再 `lt`，再 `rt`；同 tick 事件 `at` 相同；按住不重复派发。
  - `guide` 仅保留为诊断位置码；**CSP-5 绑定/推进/录制必须拒绝 guide**。
  - 扳机滞回：未按下时 `value ≥ press` 触发 down；已按下时 `value ≥ release` 保持，`< release` 释放。默认 0.30/0.15。
  - 基线抑制：启动、切设备、重连、恢复都先采基线；基线已按住的键/扳机不发 down，松开也不发 up，必须松开后再按才触发。断连不伪造 up。
- `disconnect`：`{ type:'disconnect', sessionId, at }`。仅选中断开/失联时发；随后发一条 `sessionId:null` 的 `devices` 事件。**不会自动跳到在场的另一台**（即使同型号/同名）。进入 waiting 后轮询降为 250ms。
  - 自动重连条件：等待期间**新出现**的设备中恰好一台与失联设备签名 `type:vendor:product` 相同，才自动打开并先采基线；在场已有同签名设备不算候选；同 tick 出现多台同签名新设备视为歧义，**不自动任选**，保持 `sessionId:null` 等待用户显式 `start({device: sessionId})` 或改传 `auto`/类别偏好。
- `unavailable`：`{ type:'unavailable', sessionId:null, at, reason, message }`。缺库、哈希/版本不符、初始化失败、打开失败、轮询/读取异常时发；服务转为 `unavailable`，清理定时器/句柄并释放监听。未 `dispose()` 时允许再次 `start()` 重试（初始化失败/运行时降级可恢复）。
- `analog`（仅 `testMode:true`）：`{ type:'analog', sessionId, at, code:'lt'|'rt', value }`，按 `analogIntervalMs`（默认 50ms，下限 16ms）成对限频发送，归一 0–1。

隐私：`list()`/`devices` 只输出 `sessionId/name/family`；`sessionId` 为不透明 `gp-<epoch>-<id36>`；名称会清洗控制字符并截断 96 字符；事件/状态不含物理路径、指针、vendor/product、序列号、rawId 或原始按键日志。`native.js` 不包含虚拟设备/注入函数；虚拟设备 ABI 仅在 `tests/csp3/validate.js`。

### 2.3 运行中重复 `start()` / 切设备语义

- 已运行时不传 `device` 再次 `start()` 幂等：保留当前选中与基线（若阈值变化则重新采基线抑制当前按住状态），刷新回调/测试模式/限频，重排一个定时器。
- 传显式 `sessionId`：存在则切换并采基线（不发 `disconnect`，发新 `devices` 事件）；不存在返回 `device_not_found` 并**保留当前运行与定时器**。切换前已按住的键由基线抑制。
- 传 `auto`：保持当前选中，不静默换设备；若当前无选中（waiting）则取消等待并从当前列表选第一台。
- 传类别偏好：当前未选中则从当前列表选第一台匹配；当前已选其他类别且列表有匹配设备时切换并采基线；没有匹配时保持当前设备不丢弃。
- Steam Input 同时出现实体与虚拟设备：服务不做名称去重/猜测，按 SDL 枚举结果原样列出；用户手选或 auto 锁定后只消费选中设备；断开不切换；歧义需显式选择（单测已覆盖同名不同 vendor 的实体+虚拟设备）。

### 2.4 原生装载：`desktop/gamepad/native.js`

```js
const native = require('./gamepad/native');
const created = native.createNativeSdl(); // 生产默认：process.resourcesPath/gamepad/SDL3.dll
// { ok:true, sdl, binding, cached } 或 { ok:false, code, message }
```

- 默认路径：`path.join(process.resourcesPath, 'gamepad', 'SDL3.dll')`；仅支持 `win32` + `x64`（否则 `unsupported_platform`）。
- 显式 `sdlPath` 必须是绝对路径、basename 为 `SDL3.dll`，且位于 `<resourcesPath>/gamepad/` 内；测试注入 `dist/csp1-lab` 时必须显式 `allowDevPath:true`。文件必须是普通文件（拒绝符号链接），逐字节 SHA-256 必须等于锁定值。
- `koffi` 默认 `require('koffi')` 并校验 `koffi.version === '3.5.1'`；显式 `koffiPath` 仅 `allowDevPath:true` 且绝对路径；`options.koffi` 对象注入仅测试/可信调用。
- 加载后校验 `SDL_GetVersion() === 3004022`（3.4.22）与全部符号；失败时卸载库并返回错误码。模块级按 DLL 路径缓存，重复 `createNativeSdl` 不重复加载原生库。
- `createNativeSdl` 返回的 `binding` 仅用于测试/诊断（`tests/csp3` 用 `binding.lib` 绑定测试专用虚拟设备函数）；**主 Agent 不要把 `binding`、`path`、`api` 转发到 preload/渲染进程**。
- `init()`：先 `SDL_SetHint('SDL_JOYSTICK_ALLOW_BACKGROUND_EVENTS','1')`，再仅 `SDL_InitSubSystem(0x2000)`（SDL_INIT_GAMEPAD）；不做全量 `SDL_Init`。`listIds()` 每次 `SDL_GetGamepads` 后 `finally SDL_free`，`getStats()` 可查 `opens/closes/enumerations/frees/polls/initialized`。
- 错误码：`unsupported_platform`、`sdl_missing`、`sdl_permission_denied`、`sdl_unreadable`、`untrusted_sdl_path`、`sdl_hash_mismatch`、`koffi_missing`、`koffi_version_mismatch`、`untrusted_koffi_path`、`sdl_load_failed`、`sdl_symbol_missing`、`sdl_version_mismatch`；服务层还有 `init_failed`、`enumerate_failed`、`open_failed`、`runtime_error`、`device_not_found`、`invalid_device`、`invalid_thresholds`、`invalid_options`、`disposed`、`sdl_unavailable`。所有 `message` 为简短中文可读原因，不含绝对路径。
- 不修改 `SDL_JOYSTICK_ALLOW_BACKGROUND_EVENTS` 之外的系统设置；不注入、不发送输入、不打开驱动。

## 3. 依赖、许可、哈希与打包接入（主 Agent 负责）

### 3.1 锁定依赖

| 组件 | 版本 | 许可 | 来源/锁定 | 完整性 |
| --- | --- | --- | --- | --- |
| SDL3 | 3.4.22 (win32-x64) | zlib（`LICENSE.txt`，© 1997-2026 Sam Lantinga） | 官方 `SDL3-3.4.22-win32-x64.zip`；`tests/csp1/prepare.ps1` 已固定 zip SHA-256 | zip SHA-256 `274a51d063f1e66dc4a529af80e52e5f9de382be3f045b84f0560d76b277f417` |
| `SDL3.dll` | 3.4.22 | 同上 | `dist/csp1-lab/sdl/SDL3.dll`（生产来自 `resources/gamepad/SDL3.dll`） | 2,876,416 字节；SHA-256 `6cffcf8abea2d0368ac7685e1e9bdf02a4f8d02bc33f623801f5898de70c9aa1`（运行时校验） |
| `koffi` | 3.5.1 | MIT（`LICENSE.txt`，Niels Martignène） | npm `koffi@3.5.1`，`tests/csp1/deps-lock.json` 锁定 | package integrity `sha512-pCmXjnf0KQWd0b6mUwQiN0Rgf5DBqKiCDHa/zxNDFuQIOTg42GZPSXNohER/kvwZNFKxLXmFZz4Frv74VsYOkg==`（运行时校验 `koffi.version`） |
| `@koromix/koffi-win32-x64` | 3.5.1 | MIT | npm 可选平台包，`deps-lock.json` 锁定 | integrity `sha512-bQum9wgEKRQKlMSRdbt2AMFO14SJLgOqKiJUdoQLwQXu1Qx9nbj8lAVezayDk68ZbSSI+CyXLQYp0PD2OI06yg==`；`win32_x64/koffi.node` 1,520,640 字节 SHA-256 `196305A93E64ABCDBF4EEC855DF93546903C2DC31C511E076E609C9CEB7856E1` |

运行时只校验 `SDL3.dll` 哈希与 SDL 版本常量、`koffi.version`；不联网下载任何原生组件。

### 3.2 主 Agent 需要做的 package / build 修改（本任务未改）

1. `dependencies` 增加 `"koffi": "3.5.1"`，同步 `package-lock.json`（固定 `@koromix/koffi-win32-x64@3.5.1`）。
2. `build.asarUnpack` 至少包含 `node_modules/koffi/**/*` 与 `node_modules/@koromix/koffi-win32-x64/**/*`（确保 `win32_x64/koffi.node` 在 `app.asar.unpacked` 可被 `require('koffi')` 加载；`koffi` JS 入口可随包/解包）。
3. `build.extraResources` 将 `SDL3.dll` 放到 `gamepad/SDL3.dll`（即安装后 `process.resourcesPath/gamepad/SDL3.dll`），并附带两份许可到如 `licenses/SDL3-LICENSE.txt`、`licenses/Koffi-LICENSE.txt`。示例（路径按仓库实际资产调整）：
   ```json
   "asarUnpack": ["node_modules/koffi/**/*", "node_modules/@koromix/koffi-win32-x64/**/*"],
   "extraResources": [
     { "from": "resources/gamepad/SDL3.dll", "to": "gamepad/SDL3.dll" },
     { "from": "resources/licenses/SDL3-LICENSE.txt", "to": "licenses/SDL3-LICENSE.txt" },
     { "from": "resources/licenses/Koffi-LICENSE.txt", "to": "licenses/Koffi-LICENSE.txt" }
   ]
   ```
   同时确认 `files` 打包 `desktop/gamepad/**`（以及 `desktop/main.js` 的新引用）；不要在 `extraResources` 中放用户数据或开发用 `dist/csp1-lab`。
4. 安装版与便携版都要验证：`resources/gamepad/SDL3.dll` 哈希、`app.asar.unpacked` 的 `koffi.node`、两份 LICENSE、无开发目录依赖；把这项检查加入 CSP-8 验证脚本/清单。
5. **离线安装建议**：在离线构建机预置 SDL zip（校验上述 SHA）、`koffi-3.5.1.tgz`、`@koromix/koffi-win32-x64-3.5.1.tgz` 与锁文件，用 `npm ci --offline --include=optional --ignore-scripts`（CSP-1 实验即用 `--ignore-scripts --include=optional`）或本地 npm cache；不要依赖运行时 `Invoke-WebRequest`/`npm install` 在线下载。electron-builder 打包同样离线使用本机缓存/`--prepackaged` 或已缓存 Electron；CSP-1 的 `prepare.ps1` 仅作开发实验用途，不应作为安装器运行时步骤。

## 4. 主 Agent 接入点与清单（CSP-5 / CSP-8）

### 4.1 主进程接线（必须）

- 在 `desktop/main.js` 可达路径中引入并创建**单例**（同时满足依赖图测试）：
  ```js
  const { createGamepadService } = require('./gamepad/service');
  let gamepadService = null;
  function getGamepadService() {
    if (!gamepadService) gamepadService = createGamepadService();
    return gamepadService;
  }
  ```
- 主进程是唯一调用方；preload/渲染层不得直接 require `desktop/gamepad/*`。
- 在现有 IPC 架构中添加（具体通道名由 CSP-5 按项目约定）：
  - `list` → `getGamepadService().list()`（同步返回数组；校验 IPC 来源）。
  - `start` → 严格白名单校验 options（`device` 仅允许 `auto`/`xbox`/`playstation`/`unknown`/当前 `^gp-\d+-[a-z0-9]+$`、`press`/`release`/`testMode`/`analogIntervalMs`），传入主进程事件回调；把事件转发到现有安全推送通道（勿把内部 `binding`/路径加入载荷；服务载荷本身已仅含接口约定字段）。
  - `stop` → `stop()`；`status` → `status()`；应用 `before-quit`/退出清理调用 `dispose()`。
- 采样控制（CSP-5）：只在待触发、跟练、录制或明确的设置测试期间 `start()`；禁用、停止、录制结束/任务结束与退出时 `stop()`/`dispose()`；不要无条件常驻 8ms 轮询。`list()` 只用于设置/选设备列表；若只列出不启动监听，关闭面板后调用 `stop()` 释放 SDL 初始化。
- 窗口隐藏/失焦不停止：服务已设 `SDL_JOYSTICK_ALLOW_BACKGROUND_EVENTS=1`，真实虚拟设备验证窗口隐藏且失焦期间仍持续派发边沿。不新增任何常驻 Electron 窗口；测试脚本里的透明窗口仅用于测试消息循环。

### 4.2 CSP-5 事件/状态消费（必须）

- `down/up` 经位置码解析为动作/组合/重击/播放状态机，全部在 CSP-5 完成；本服务不做动作解析、不判重击、不写设置、不驱动播放、不录制。
- `guide` 原始诊断码必须被绑定校验器拒绝；摇杆方向不推进；`lb/rb/lt/rt` 修饰键组合与 `chordMs=80` 由 CSP-5 实现。
- 断连、`devices` 选中变化、切输入源时清空 held/pending/recent/延迟任务；断连暂停在原步骤，重连后基线事件到达且用户确认后继续。
- 测试模式 `analog` 仅更新测试面板显示，不推进轴、不写录制；主进程按需只对测试面板推送。
- 区分“用户显式切换”（`start({device})` 只发 `devices`，不发 `disconnect`）与“设备断开”（`disconnect` → waiting）；两者都要清空 CSP-5 held/pending。
- 设备偏好持久化仅存 `auto` 或类别偏好（`xbox/playstation/unknown`），不要持久化 `sessionId`（`stop()` 后失效）；同型号多台不自动静默换手柄；歧义时等待用户在设置/测试面板显式选择（传 `sessionId`）或改回 `auto`/类别偏好。

### 4.3 测试与文档接线（主 Agent）

- 单元测试加入项目测试总入口/脚本（本任务未改 `tests/run-all.mjs`/`package.json`）：`node tests/unit/gamepad-service.test.js`。
- 真实虚拟设备测试加入 CSP-8 串行 Electron 验证队列（**与 CSP-1/CSP-2/CSP-4 等 Electron/GUI 测试错峰串行**）：`node tests/csp3/run.js`（或 `powershell -ExecutionPolicy Bypass -File tests/csp3/run.ps1`）；需要 `dist/csp1-lab` 已存在，仅测试入口显式注入 lab 路径并 `allowDevPath:true`。
- 不把 `tests/csp3` 的虚拟设备 ABI 搬进产品路径；`tests/csp1/*` 保持只读。
- `docs/1.1.0/README.md` 主进度清单、语言包、主清单、两个 HTML、`package.json`/lock 由主 Agent 接入/更新，本任务未改。

## 5. 测试实跑结果（2026-12-27，Windows x64，本地 Electron 45.7.0 / Node 22 启动器，Electron 内置 Node 24.23.0）

### 5.1 通过项

| 检查 | 命令 | 结果 |
| --- | --- | --- |
| CSP-3 替身单测 | `node tests/unit/gamepad-service.test.js` | **202 通过 / 0 失败** |
| CSP-3 真实 SDL 虚拟设备验证 | `node tests/csp3/run.js` | **63 通过 / 0 失败** |
| ESLint | `npm.cmd run lint` | **通过（0 error / 0 warning）** |
| 所改路径 diff 空白检查 | `git diff --check -- desktop/gamepad tests/unit/gamepad-service.test.js tests/csp3 docs/1.1.0/gamepad/CSP-3-handoff.md` | exit 0；新文件均为未跟踪 `??`，另用脚本检查所有新文件尾随空白为 0 |
| 桌面模块结构预算（本任务文件） | `npm.cmd run test:unit:structure` 中 `desktop/` 项 | `desktop/` 全部通过（6 个文件均低于 500/700；见第 1 节） |

替身单测覆盖：位置码顺序/轴索引、阈值边界与非法值、按钮/扳机边沿与滞回精确边界、基线抑制、同事件顺序、名称清洗、family 映射、原生路径/可信根/哈希/权限/版本/平台错误、单例缓存（缺库不重复加载）、列表与增删设备、双设备隔离、`guide` 原始码、LB+west 原始边沿、快速连按、测试模式 analog 限频、切设备基线、类别偏好 waiting→active、旧 sessionId 失效、Steam Input 同名实体+虚拟隔离/不切换、缺库/缺 Koffi/初始化失败/轮询/读取/打开异常降级与恢复、回调抛错隔离、stop/dispose 幂等与监听释放、30 轮替身启停。

真实 SDL 虚拟设备验证覆盖（证据逐项见 `docs/1.1.0/gamepad/CSP-3-handoff/virtual.json` 的 63 条 `checks`）：真实 SDL3 3.4.22 + Koffi 3.5.1 加载与后台提示生效；两台虚拟手柄枚举/描述字段/隔离；显式启动 A、tick 同按 west+north、仅松 north 只发一个 up、LB+west 四个原始边沿；快速按放；RT/LT 滞回与抖动；透明窗口隐藏/失焦仍更新；选中断开不伪造 up、不切在场 B、等待降 250ms；同签名新设备重连基线抑制（含松开不发 up、再按才 down）；运行中切 B 基线抑制与旧设备隔离；两台同签名新设备歧义不任选、显式重选恢复；1 秒 active 采样间隔统计；主场景 stop 清定时器/句柄/枚举内存/SDL；`testMode` analog 成对限频（间隔 ≥50ms、值 0–1）；30 轮真实启停每轮 down/up；dispose 幂等与终止；退出后资源归零。

### 5.2 实测指标（来自 `docs/1.1.0/gamepad/CSP-3-handoff/virtual.json`）

- **采样间隔**：请求 active 8ms；1 秒窗口 117 个采样间隔，实际 **118.3 Hz**，均值 8.45ms，P95 **9.45ms**，最大 10.09ms（与 CSP-1 实验 ~118Hz / P95 9.1ms 一致）。等待重连 idle 请求 250ms；定时器调度直方图：8ms ×456、250ms ×6；任意时刻最多 1 个待触发定时器。
- **30 轮真实启停**：30/30 完成，30/30 每轮采样到 down/up；每轮重新 `SDL_InitSubSystem`+虚拟设备接入/释放，结束后 `opens===closes`、`enumerations===frees`、未初始化。
- **残留句柄/资源**（最终 dispose 后）：`pendingTimers=0`、`openHandles=0`（opens 35 / closes 35）、`unfreedEnumerations=0`（enumerations 464 / frees 464，polls 464）、`sdlInitialized=false`、`activeVirtualControlHandles=0`、`disposed=true`、虚拟设备总接入 36 次（2 主场景 + 1 analog + 30 轮 + 3 重连/歧义等）。
- **私有内存**（`app.getAppMetrics()` 主进程 `privateBytes`/`workingSetSize`，未强 GC、未改工作集）：启动 29.05MB / 68.04MB；30 轮前 43.77MB / 105.35MB；30 轮后 44.43MB / 106.40MB；**30 轮私有内存增量 +0.66MB**；测试开始→结束总增量 +15.38MB 私有 / +38.36MB 工作集（包含测试窗口与真实 SDL/Koffi 加载、整个场景，不只是服务）。
- **CPU**：`process.getCPUUsage()` 采样 **2.08%**，`idleWakeupsPerSecond=0`（Electron 主进程，区间含 30 轮测试脚本/计时器开销，近似值；未在真实悬浮窗/前台游戏场景测量）。
- **analog**：420ms 窗口 16 条（8 对），最小间隔 50.14ms。
- **实体手柄检测**：`controllersDetected: 0`；`physical.verified: false`（未验证）。
- 环境：`win32-x64`；Electron 45.7.0；SDL `3004022`；Koffi `3.5.1`；测试临时 `userData` 位于系统临时目录并在结束时删除。

### 5.3 非本任务导致的失败项（如实记录，未修改他人文件/门槛）

- `npm.cmd run test:unit:structure`：**6/7 通过，1 项失败** —— 仅 `js/ 全部被 index.html 引入` 报其他 Agent 尚未接入的 `js/app-settings-gamepad.js`、`js/gamepad-glyphs.js`、`js/gamepad-settings-model.js`；`desktop/` 预算项（含本任务 6 文件）通过，`js/` 预算项当时通过。
- `npm.cmd run test:unit:contract`：**18/19 通过，1 项失败** —— 同一组未引入的 `js/` 文件；与本任务无关，待主 Agent 统一接线。
- `npm.cmd run test:unit:deps`（CSP-3-B 未列入必跑项，为交接风险验证而跑）：**3/4 通过，1 项失败** —— `所有非预加载模块均可从 desktop/main.js 到达` 列出 `desktop/gamepad/{catalog,native,options,parse,service,session}.js`。符合本任务“不改共享 `desktop/main.js`、由主 Agent 接入”的边界；主 Agent 在 `desktop/main.js` 接入 `require('./gamepad/service')` 后应通过。
- 未运行 `npm.cmd test` / `npm.cmd run verify` 全量（当前其他 Agent 并行改动尚未接线；CSP-3 要求的是独立测试 + lint + structure + contract + diff-check）。无真实打包、无真实安装器/离线安装演练（任务禁止）。

## 6. 未测范围与已知限制

1. **实体手柄未验证**：无 Xbox/PS 实机人工测试；family 对实体设备的识别（SDL_GamepadType 2/3/4/5/6）仅由合成类型单测覆盖；真实手柄的摇杆/扳机原始轴范围、Steam Input、游戏前台行为留待 CSP-9。虚拟设备在 SDL 中为 STANDARD → `family:'unknown'`。
2. **SDL 虚拟设备扳机映射**：实测 SDL 虚拟摇杆轴 `-32768..32767` 会映射为游戏手柄扳机 `0..32767`（默认轴 0 约为半按），因此 `tests/csp3/validate.js` 仅测试侧用比例换算设置虚拟轴；产品代码直接读取 `SDL_GetGamepadAxis(handle, 4/5) / 32767` 并 clamp 0–1（负值归 0），实体手柄读数待 CSP-9 复核。
3. **短按极限**：8ms 轮询只能捕获落在轮询窗口内的按下/释放；短于采样间隔的瞬时按键可能被跳过（验证的快速按放按住 24ms）；重击短按判定由 CSP-5 按真实边沿时长处理。
4. **Steam Input 真实行为**：仅合成“同名实体+虚拟”和“同签名多设备”场景验证不按名称猜测、不静默切换、歧义等待显式选择；真实 Steam Input 的重复/幽灵设备需 CSP-9 实机确认。
5. **平台**：仅 Windows x64（`unsupported_platform` 其他平台）；未验证非 x64、Windows 版本差异或真实权限异常（权限错误码由单测模拟 `EACCES` 验证）。
6. **生命周期语义**：`stop()` 调用 `SDL_Quit`，因此重列后 `sessionId` 会变化；虚拟设备在 `SDL_Quit` 后消失（仅测试现象，测试每轮重新接入）；物理手柄在重新 `SDL_InitSubSystem` 后会重新枚举。主 Agent 不可跨 `stop()` 使用旧 `sessionId`，持久化只存 `auto`/family。
7. **性能测量范围**：CPU/私有内存为测试进程（含透明测试窗口、测试脚本与真实 SDL/Koffi）近似值，未覆盖真实悬浮窗双窗 5 分钟/游戏前台；CSP-8 仍需按既有门槛做整机验证。
8. **打包与离线安装**：按任务禁止未真实打包、未改 package/lock、未做离线安装演练；第 3 节为接入规格与建议，需主 Agent/CSP-8 落实并验证安装版/便携版。

## 7. 复现命令

```powershell
# 仓库根目录执行
node tests/unit/gamepad-service.test.js
node tests/csp3/run.js          # 需要 dist/csp1-lab（CSP-1 隔离实验目录）
npm.cmd run lint
npm.cmd run test:unit:structure
npm.cmd run test:unit:contract
git diff --check -- desktop/gamepad tests/unit/gamepad-service.test.js tests/csp3 docs/1.1.0/gamepad/CSP-3-handoff.md
```

> 本机若通过 PowerShell 包装：`powershell -ExecutionPolicy Bypass -File tests/csp3/run.ps1`；Electron 测试必须与其他 Agent 的 Electron/GUI 测试串行。

## 8. 主 Agent 接入 Checklist

- [ ] `desktop/main.js` 可达地引入 `desktop/gamepad/service.js` 并保持主进程单例（满足 `test:unit:deps`）。
- [ ] 添加主进程 IPC：list/start/stop/status/dispose（校验收到的参数与来源；仅主进程调用；退出时 dispose）。
- [ ] 按 CSP-5 要求控制采样时机（待触发/跟练/录制/设置测试才采样；禁用/停止/退出清理；不常驻高频轮询；不新增常驻窗口）。
- [ ] CSP-5 消费事件：边沿→动作/组合/重击状态机；拒绝绑定 `guide`；断连/切换清空 held/pending；重连基线等待用户确认；测试模式 analog 不推进/录制。
- [ ] `package.json`/lock 加 `koffi@3.5.1`，`asarUnpack` 解包 Koffi `.node`，`extraResources` 放 `gamepad/SDL3.dll` 与 SDL3/Koffi 许可；验证安装版/便携版 DLL 哈希与离线加载。
- [ ] 测试总入口加入 `tests/unit/gamepad-service.test.js`；CSP-8 串行运行 `node tests/csp3/run.js`。
- [ ] 修复/完成其他 Agent 的 `js/app-settings-gamepad.js`、`js/gamepad-glyphs.js`、`js/gamepad-settings-model.js` 在 `index.html` 的引入接线（当前 structure/contract 的唯一失败项与本任务无关）。
- [ ] CSP-8/CSP-9 完成真实实体 Xbox/PS、Steam Input、前台游戏、安装版/便携版离线验证；本交接不宣称实体手柄已验收。
- [ ] 更新主进度清单/docs 1.1.0 README（本任务未改）。