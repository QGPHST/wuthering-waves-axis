# S4 交接 · 分享与导入界面（Agent C）

**状态：** 独立模块、样式、接线代码、独立假桥测试页与真实 Electron 证据已完成；正式 `index.html` / preload 按分工未改，待主 Agent 接入后复验。版本保持 **1.1.0**；未提交、未打包、未推送、未发布。未读取或修改真实用户存档、`examples/axes/` 或个人样例；所有数据均为合成数据和独立测试页。

## 1. 交付结论

- 重新设计原 `#modal-share` 与 `#modal-import`：复用原弹窗、`AppDialogs` 焦点栈、主题变量与键盘交互；打开时替换 `.modal-body` 并加 `cs-enhanced` / `cs-modal`，旧 DOM 与旧逻辑保留为未接线回退。
- 分享：六位云端码独立字符格突出展示；队伍信息与启动轴 / 循环轴步数摘要；有效期、剩余天数；复制分享码、复制完整分享文案；重新生成；离线链接与 `.wwaxis` 导出始终可用；旧本机码收在 `<details>` 中明示仅原后端可读。
- 导入：默认云端码标签，与旧本机码独立切换；显式按钮才查询；查询前展示数据校验与队伍/两段步数预览；缺角色包提示并保持槽位和全部步骤；确认后才调用既有 `applyImportedData`；支持离线链接 / JSON / Base64 / 文件选择 / 拖放，统一先预览不直导。
- 安全与降级：不直连网络、不直接 `fetch`；只使用 `window.wwDesktop.cloudShare.getStatus/create/get` 桥；禁止以 `Api.check` 判断云端可用性；缺桥、未配置、断网、超时、限流（429 倒计时且不自动重发）、过期、坏 payload、v2 旧协议、响应码不匹配均有明确状态且不修改草稿、队伍、图标风格。
- 写入保护：S4 不写入任何持久化存储，不修改 localStorage / 轴库 / 角色包 / 快捷键 / 悬浮窗设置；上传前只读取当前轴并做 `Share.encodeAxis` round-trip 与 128 KiB UTF-8 信封上限检查，超限或会丢字段时提示改用 `.wwaxis` 文件。
- 交互：Esc 关闭并清理会话、焦点回到触发入口；Tab / Shift+Tab 在弹窗内循环（依赖 `AppDialogs`）；中英文切换重渲染保留标签与输入；浅色 `mist` 与深色 `midnight` 均使用主题变量；适配 1180×760 与 820×560，长轴名省略不横向溢出。

## 2. 变更文件

| 文件 | 类型 | 说明 |
| --- | --- | --- |
| `js/app-cloud-share.js` | 新增 | 全局 `const AppCloudShare`（并支持 CommonJS 导出），500 有效行 / 508 原始行；完整分享/导入 UI 状态机、校验、错误映射与 110 条中英词条 |
| `css/cloud-share.css` | 新增 | 712 行；全部复用 `style.css` 主题变量，含深浅色、英文、窄/矮窗口响应式与 `.cs-legacy:not([open])` 隐藏折叠内容 |
| `js/app-axis-io.js` | 修改 | 仅 S4 接线（见第 4 节），保留其他 Agent 全部改动；448 有效行 / 542 原始行（预算内） |
| `tests/s4-cloud-share/ui.html` | 新增 | 338 行独立测试页：加载真实 `style.css` / `cloud-share.css` / 数据与分享模块，提供假桥 `S4Harness`，不改正式 HTML |
| `tests/s4-cloud-share/run.test.js` | 新增 | 1199 行 Electron E2E（真实窗口 + 假桥，108 项断言、15 张截图、页面错误检查） |
| `tests/s4-cloud-share/wiring.test.js` | 新增 | 54 行 Node 静态接线与模块导出检查（9 项） |
| `docs/1.1.0/cloud-share/S4-handoff/*.png` | 新增 | 15 张真实 Electron `capturePage` 截图（scale=1） |
| `docs/1.1.0/cloud-share/S4-handoff/screenshots.json` | 新增 | 截图尺寸、字节、视口清单（由测试末尾写出） |
| `docs/1.1.0/cloud-share/S4-handoff.md` | 新增 | 本交接文档 |

**未改动：** `index.html`、`desktop/main-preload.js`、`desktop/ipc/register-all.js`、`desktop/**`、公共语言包、`package.json` / 锁文件、工作流与发布配置、其他 Agent 文件。

## 3. 模块接口

### 3.1 `AppCloudShare` 导出

`init(ctx)`、`bindEvents()`、`openShare(axis)`、`openImport()`、`t(key, params)`、`EN`、`normCode(code)`、`validCode(code)`、`errorText(err)`、`formatExpiry(iso)`、`buildShareText(info)`、`_debug()`。

- `init(ctx)` 要求：`els`（含 `modalShare` / `modalImport` 及原 DOM 节点）、`openModal`、`closeModal`、`toast`、`getIconStyle()`、`exportAxisFile(axis)`、`applyImportedData(data, options)`、`updateBackendStatus(online)`。`init` 内自动 `bindEvents()`（内部 `bound` 去重），并在全局 `I18n.EN` 存在时合并 `EN` 词条；模块也导出词条供主 Agent 核对。
- 桌面桥契约（复用 S1/S3，不新增通道）：`window.wwDesktop.cloudShare.getStatus() -> {configured:boolean}`、`create(payload) -> {ok:true,code,expiresAt}`、`get(code) -> {ok:true,code,payload,expiresAt}`；失败 `{ok:false,error,retryAfterSec?}`；客户端错误含 `NOT_CONFIGURED`、`NETWORK`、`TIMEOUT`、`BAD_RESPONSE`。所有调用均 `Promise.resolve` 包裹，兼容同步返回值与异常。
- 文件选择优先使用 `window.wwDesktop.importAxisFile()`（可选），不可用或不存在时回退隐藏 `<input type=file>`。

### 3.2 分享实现约定

- 打开分享只调用 `getStatus()` 读本地配置，不调用 `create/get`、不调用 `Api.check`、不发起云端请求；`loading → idle / offline`。
- 用户点击「上传当前轴并生成云端码」后进入**二次确认**，确认页再展示队伍、两段步数与隐私提示；未确认前零上传；`uploading` 期间禁用重复点击。
- 调用 `create(payload)` 前用真实 `Share.encodeAxis(axis)` 生成标准 Base64（v3，无链接前缀），并做 `decodeAxis` round-trip 核对队伍与两段步数；再计算 `{"schema":1,"payload":"..."}` 的 UTF-8 字节数，超过 128 KiB 报 `TOO_LARGE`，round-trip 不一致报 `LOSSY`（均提示改用 `.wwaxis` 文件，不发请求）。
- 响应校验：`ok===true`、`code` 规范且为 6 位合法码、`expiresAt` 为可解析 ISO 时间且未过期；否则不展示伪分享码，显示 `BAD_RESPONSE`。
- 完成态：6 个独立 `.cs-code-char` 字符格、到期时间与剩余天数、复制分享码、复制完整分享文案、重新生成；到期后禁用复制并显示已过期；重新生成回到二次确认。
- 复制：优先 `navigator.clipboard.writeText`，失败回退临时 textarea + `document.execCommand('copy')`，均记录提示；完整分享文案包含码、队伍、启动/循环步数、有效期与导入入口说明。
- 429：按 `retryAfterSec` 每秒更新倒计时文案与按钮禁用；结束后仅恢复手动「重新上传」，绝不自动发送，重试仍进入二次确认。
- 隐私：上传按钮旁常驻提示批注、30 天有效期、第三方云服务与敏感信息；确认页再次展示隐私提示。
- 离线区：始终可生成离线哈希链接（只读 `#share-output` / `[data-cs=link-output]`）并可复制、可导出 `.wwaxis`；不依赖桥状态。
- 旧本机码：独立 `<details data-cs=legacy-share>`，明示「旧本机码仅由原本机后端生成和读取，不能跨设备，也不能作为云端分享码」；仅用户展开并点击后才 `Api.check` + `Api.createShare({...axis, iconStyle})`，旧后端离线只提示，不回退云端。

### 3.3 导入实现约定

- 打开时只调用 `getStatus()` 读本地配置；未就绪前云端输入与查询按钮禁用并显示说明（不自动改用旧本机码或 `Api.check`）；加载阶段禁用输入，不自动查询。
- 标签：`cloud`（默认，云端分享码）与 `local`（旧本机码，仅 `Api.getShare`）；切换标签清理预览、使在途查询过期且不串入口。
- 云端查询：规范化去空格转大写；本地校验 6 位字母表 `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`，非法不发请求；点击查询后进入 `busy` + spinner + 禁用输入/按钮阻止重复点击。
- 响应严格校验：`ok===true`、`code` 与请求码一致、`payload` 非空、`expiresAt` 合法且未过期（否则 `NOT_FOUND`）；`Share.decodeAxis` 后要求 `shareVersion===3`（拒绝 v2/未知）；每段 ≤200 步；调用 `AxisFile.validate({...data, format, version, name}, {allowMissing:true, legacyKeys:data.shareVersion<3})`。预览阶段只读，不调用 `applyImportedData`，不触碰草稿、队伍、图标风格。
- 旧本机码：`Api.check` 离线只提示原后端离线，不回退云端；在线才 `Api.getShare(code)`，同样走预览与校验；404 映射 `NOT_FOUND`，超时等映射 `TIMEOUT`。
- 预览：展示来源胶囊（云端码 / 旧本机码 / 离线链接 / 轴文件 / JSON 文本）、轴名、队伍头像与槽位、启动轴与循环轴步数；缺角色包以 `.cs-char--missing` 标注并说明确认后保留原槽位与全部步骤；预览卡片只含「确认导入」「取消预览」。
- 确认：按钮进入 `applying` 并禁用；重复点击只调用一次 `applyImportedData(data, { confirmedMissing: hasMissing })`；返回 `false` 保留预览并恢复按钮；抛错显示 `IMPORT_FAILED` 并保留预览可重试；均不提前修改当前轴；成功后由 `applyImportedData` 关闭弹窗，关闭后 `MutationObserver` 清理会话、计时器并使迟到响应失效。
- 取消 / 关闭 / 切标签 / 重新打开：清空预览与错误，忽略在途查询的迟到响应；取消预览把焦点还给输入框；关闭后不修改编辑器状态。
- 离线文本入口：支持 `wuthering-axis:` 链接、纯 Base64、`.wwaxis` JSON、Ctrl+Enter；纯 6 位文本仅提示走上方独立入口，不自动猜来源；空输入、坏格式、解析失败分别提示。
- 文件/拖放：支持 `.wwaxis` / `.json`，上限 512KB；扩展名非法、超限、JSON 损坏、读取失败、取消选择分别处理；弹窗打开时在 window 捕获阶段拦截 `drop` 并 `stopImmediatePropagation`，防止旧全局拖放直导；弹窗关闭时不拦截原全局拖放。非可信轴名、批注等全部 `textContent` 渲染，不拼 HTML。
- 中英文：响应 `ww:language-changed` 重渲染并更新标题、关闭按钮 `aria-label`、页面 `lang`，保留标签与输入内容；`html[lang="en"]` 调整布局宽度。

### 3.4 错误码与文案

错误码到文案的映射集中在 `errorText(err)`，覆盖：`MISSING_BRIDGE`、`NOT_CONFIGURED`、`STATUS_ERROR`、`NETWORK`、`FETCH_FAILED`、`TIMEOUT`、`UNAVAILABLE`、`BAD_RESPONSE`、`NOT_FOUND`、`RATE_LIMITED`、`TOO_LARGE`、`LOSSY`、`VALIDATION`、`BAD_CODE`、`TEXT_EMPTY`、`TEXT_CODE_HINT`、`TEXT_DECODE`、`FILE_TYPE`、`FILE_TOO_LARGE`、`FILE_READ`、`OFFLINE_BACKEND`、`IMPORT_FAILED`。全部中文原文与英文词条见第 8 节。

## 4. `js/app-axis-io.js` 精确接线（已写入工作区）

1. `init()` 在 `AppAxisFile.init(...)` 之后：

```js
if (typeof AppCloudShare !== 'undefined') {
  AppCloudShare.init({
    els: ctx.els,
    openModal: ctx.openModal,
    closeModal: ctx.closeModal,
    toast: ctx.toast,
    getIconStyle: () => (typeof getIconStyle === 'function' ? getIconStyle() : ''),
    exportAxisFile: axis => exportAxisData(axis),
    applyImportedData,
    updateBackendStatus: ctx.updateBackendStatus
  });
}
```

2. `openShareModal()` 校验 `sharePayload` 之后、旧逻辑之前：

```js
if (typeof AppCloudShare !== 'undefined' && AppCloudShare.openShare(sharePayload)) return;
```

保留下方旧 `#modal-share` 逻辑作为模块未加载时的回退。

3. `openImportDialog()` 开头：

```js
if (typeof AppCloudShare !== 'undefined' && AppCloudShare.openImport()) return;
```

保留旧 `#modal-import` 逻辑作为回退。

4. `bindEvents()` 开头：

```js
if (typeof AppCloudShare !== 'undefined') AppCloudShare.bindEvents();
```

5. `doImport()` 读取实时 DOM，兼容增强预览后直接设置 `#import-input.value` 的既有测试：

```js
const liveInput = document.getElementById('import-input');
const raw = String((liveInput ? liveInput.value : ctx.els.modalImportInput.value) || '').trim();
```

6. `applyImportedData(data, options)` 增加可选第二参；缺角色确认改为：

```js
if (check.missing.length && !(options && options.confirmedMissing)) { ... }
```

旧调用不传 `options` 时行为不变；S4 预览已展示缺包警告并传入 `confirmedMissing:true`，避免二次弹窗。

## 5. 主 Agent 接线补丁（公共入口，尚未执行）

按 `docs/1.1.0/cloud-share/README.md`，`index.html` 与 preload 由主 Agent 独占，本次未改。建议仅需两行资源接入：

1. 在 `index.html` 第 21 行 `css/gamepad-editor.css` 之后插入：

```html
<link rel="stylesheet" href="css/cloud-share.css">
```

2. 在 `index.html` 第 1214 行 `js/share.js` 之后、第 1259 行 `js/app-axis-io.js` 之前插入（保证 `i18n.js` / `share.js` / `axis-file.js` 已加载）：

```html
<script src="js/app-cloud-share.js"></script>
```

3. 桌面桥：S3 需在 preload 暴露 `window.wwDesktop.cloudShare`（通道 `cloud-share:status` / `cloud-share:create` / `cloud-share:get`），并让 `dom-contract.test.js` 的「主进程 IPC handler 都有 preload 入口」一项通过；随后 `structure-budget.test.js` 与 `dom-contract.test.js` 中「未引入 `js/app-cloud-share.js`」两项会自然消失。
4. 接入后建议复验：`node tests/s4-cloud-share/wiring.test.js`、`npx electron tests/s4-cloud-share/run.test.js`、`node tests/unit/structure-budget.test.js`、`node tests/unit/dom-contract.test.js`、`npx electron tests/e2e/main-window.test.js`，并在真实桌面窗口做一次分享/导入联调。

## 6. DOM 绑定、选择器与动作

### 分享弹窗（`#modal-share`）

- 根：`[data-cs=share-root]`、`[data-cs=summary]`、`[data-cs=share-privacy]`、`[data-cs=cloud-panel][data-state=loading|ready|idle|confirm|uploading|done|error]`/`offline`、`[data-cs=offline-panel]`、`[data-cs=legacy-share]`。
- 云端：`[data-cs=cloud-code]`（内含 6 个 `.cs-code-char`）、`[data-cs=cloud-expiry]`、`[data-cs=share-error-text]`、`[data-cs=share-loading]`。
- 离线：`[data-cs=link-output]`（同时 `#share-output`）、`[data-cs=local-share-error]`。
- 动作 `data-cs-action`：`share-cloud-start`、`share-cloud-confirm`、`share-cloud-cancel`、`share-cloud-reset`、`share-cloud-retry`、`share-copy-code`、`share-copy-text`、`share-link`、`share-copy-link`、`share-export`、`share-legacy`、`share-copy-local`。
- 原 `#modal-share-close` 由 `AppDialogs` 处理；`setModalTitle` 仅更新 `.modal-header h2` 文本并保留图标，同步关闭按钮 `aria-label`。

### 导入弹窗（`#modal-import`）

- 根：`[data-cs=import-root]`、拖放区 `[data-cs=import-drop]`、隐藏回退 `[data-cs=file-input]`、隐私 `.cs-privacy--soft`、错误 `[data-cs=file-error]` / `[data-cs=file-error-text]`。
- 标签与代码面板：`[data-cs-tab=cloud|local]`、`[data-cs-panel=cloud|local]`、`[data-cs=cloud-input]`、`[data-cs=local-input]`、`[data-cs=cloud-error]` / `[data-cs=cloud-error-text]`、`[data-cs=local-error]` / `[data-cs=local-error-text]`。
- 预览：`[data-cs=import-preview]` 内 `.cs-source-pill`、`.cs-axis-name`、`.cs-stat-val`、`.cs-char--missing`、`[data-cs=preview-error]`。
- 文本入口：`textarea#import-input[data-cs=text-input]`（保持 `#import-input` 兼容）、`[data-cs=text-error]`、`[data-cs=text-error-text]`。
- 动作 `data-cs-action`：`cloud-query`、`local-query`、`text-preview`、`import-pick-file`、`import-confirm`、`import-cancel`。
- 拖放：window 捕获阶段监听 `dragenter/dragover/drop`，仅在导入弹窗 `.on` 时拦截并高亮 `dragover`；关闭或未打开时不拦截。

### 样式

- `.modal.cs-modal` 宽 620px、上限 92vh；内联 width 被移除；`.modal-body` 由组件根替换并滚动。
- 全部颜色、边框、阴影、字体引用 `style.css` 变量（`--bg-panel`、`--bg-card`、`--border`、`--border-hi`、`--ink`、`--muted`、`--accent`、`--accent-soft`、`--accent-hi`、`--warning`、`--danger`、`--radius` 等），深浅主题自动派生。
- 响应式断点：`@media (max-width: 720px)`、`@media (max-height: 640px)`、`@media (max-width: 480px)`，以及 `html[lang="en"]` 字体/宽度适配；长轴名使用省略截断。

## 7. 测试与实测证据

### 7.1 实测命令与结果

| 命令 | 结果 | 说明 |
| --- | --- | --- |
| `npx.cmd electron tests/s4-cloud-share/run.test.js` | **108 项通过 / 0 失败**，页面 console.error 0 | 独立测试页假桥；真实 Electron 窗口；生成 15 张截图与 `screenshots.json` |
| `node tests/s4-cloud-share/wiring.test.js` | **9 项通过 / 0 失败** | 模块导出、词条、`app-axis-io` 接线、样式与条件式 `index.html` 顺序检查 |
| `npx.cmd eslint js/app-cloud-share.js js/app-axis-io.js tests/s4-cloud-share/run.test.js tests/s4-cloud-share/wiring.test.js` | **0 error / 0 warning** | 定向 lint 通过 |
| `node tests/unit/share.test.js` | **52 / 52 通过** | 既有分享编解码回归 |
| `node tests/unit/axis-files.test.js` | **43 / 43 通过** | 既有轴文件回归 |
| `node tests/unit/i18n-packs.test.js` | **49 / 49 通过** | 公共语言包与角色包回归 |
| `npx.cmd electron tests/e2e/guide-share.test.js` | **12 / 12 通过** | 既有指引与分享图标风格回归 |
| `npx.cmd electron tests/e2e/main-window.test.js` | **197 / 197 通过** | 含 G2 旧导入/导出/分享/缺包回归；使用临时 userData |
| `node tests/unit/structure-budget.test.js` | 6 / 7 通过，**1 项预期失败** | 唯一失败：`js/ 全部被 index.html 引入 → js/app-cloud-share.js`；模块有效 500 / 原始 508，单文件预算通过 |
| `node tests/unit/dom-contract.test.js` | 17 / 19 通过，**2 项预期失败** | ① `js/app-cloud-share.js` 未被 index 引入；② preload 未接 `cloud-share:status/create/get`（S3/主 Agent 接线范围） |

### 7.2 证据边界（只区分以下三类）

- **已实测（模拟桥 + 真实 Electron 渲染）：** `tests/s4-cloud-share/run.test.js` 在真实 Electron 窗口（`useContentSize:true`、`frame:false`、scale=1）加载 `ui.html`，使用假 `window.wwDesktop.cloudShare`、假旧 `Api`、合成轴数据与临时合成文件；`capturePage` 输出真实渲染像素。覆盖：分享零上传/隐私/二次确认/六位码/复制（含 clipboard 失败回退）/离线链接/导出/关闭重开丢弃迟到响应/429 倒计时不自动重发/超限与编码降级/非法响应/缺桥与未配置、旧本机码隔离、云端导入加载/预览/缺包/取消/确认 applying/失败保留/过期/坏 payload/v2 拒绝/错码/超时/429/关闭与切标签忽略过期响应、旧本机码导入、文本/链接/JSON/Base64/Ctrl+Enter/XSS/原生与隐藏文件选择/扩展名/超限/损坏/取消/拖放拦截、中英文、深色、820×560 与 1180×760、长轴名省略、Tab / Shift+Tab、Esc 焦点返回。
- **已实测（真实本地静态/模块代码，无网络）：** 第 7.1 节 Node 单测、`wiring` 测试、`main-window` / `guide-share` 既有回归（均使用临时 userData，不触碰真实存档）。
- **未实测（未连接）：** 真实云端 Worker/D1、真实桌面桥 IPC/preload、真实 HTTP 请求与线上服务、真实系统剪贴板权限、真实系统文件选择/Explorer 拖放、100% 以外显示缩放。未在正式 `index.html` 中运行增强弹窗（因公共入口由主 Agent 持有）；待接入后需真实桌面联调复核。

### 7.3 截图清单（真实 Electron，合成数据）

截图目录：`docs/1.1.0/cloud-share/S4-handoff/`；清单文件：`screenshots.json`（`generatedAt: 2026-12-27T11:12:02.345Z`，`viewportScale: 1`）。所有名字、队伍、轴均为合成数据（`ABC234`、`LMN789`、`XYZ789`、`ZZZ234`、`ghosthero` 等示例码/占位 ID）。

| 文件 | 尺寸 | 字节 | 场景 |
| --- | --- | --- | --- |
| `01-share-idle-zh-light-1180x760.png` | 1180×760 | 184283 | 分享就绪态（中文浅色，零上传入口与隐私提示） |
| `02-share-confirm-zh-light-1180x760.png` | 1180×760 | 186502 | 上传二次确认（中文浅色） |
| `03-share-code-zh-light-1180x760.png` | 1180×760 | 206890 | 分享完成六位码（中文浅色） |
| `04-share-link-zh-light-1180x760.png` | 1180×760 | 211954 | 离线链接已生成（中文浅色） |
| `05-share-offline-zh-light-820x560.png` | 820×560 | 127848 | 缺桥离线态（中文浅色，窄窗口） |
| `06-share-legacy-zh-light-1180x760.png` | 1180×760 | 195973 | 旧本机码展开与独立生成结果（中文浅色） |
| `07-import-ready-zh-light-820x560.png` | 820×560 | 117092 | 导入就绪态（中文浅色，窄窗口） |
| `08-import-preview-cloud-zh-light-1180x760.png` | 1180×760 | 220949 | 云端码导入预览含缺角色包（中文浅色） |
| `09-import-preview-local-zh-light-1180x760.png` | 1180×760 | 219160 | 旧本机码导入预览（中文浅色） |
| `10-share-code-en-dark-1180x760.png` | 1180×760 | 172037 | 分享完成态（英文深色） |
| `11-share-code-en-dark-820x560.png` | 820×560 | 135269 | 分享完成态（英文深色，窄窗口） |
| `12-share-idle-zh-light-820x560.png` | 820×560 | 144604 | 分享就绪态（中文浅色，窄窗口） |
| `13-import-preview-en-dark-1180x760.png` | 1180×760 | 165699 | 导入预览（英文深色） |
| `14-share-rate-limit-zh-light-1180x760.png` | 1180×760 | 176395 | 分享 429 限流倒计时（中文浅色） |
| `15-import-error-zh-light-1180x760.png` | 1180×760 | 161285 | 导入网络错误态（中文浅色） |

## 8. 全部中英词条（110 条）

英文词典以中文原文为 key，`AppCloudShare` 加载时与 `init()` 时合并进 `I18n.EN`；`t(key, params)` 按 `I18n.getLang()` 实时选择。下表为 `AppCloudShare.EN` 全量导出（换行以 `\n` 显示，竖线已转义）。

| # | 中文 key | English |
| --- | --- | --- |
| 1 | `分享当前轴` | `Share current axis` |
| 2 | `导入轴` | `Import axis` |
| 3 | `分享轴` | `Shared axis` |
| 4 | `未选择角色` | `No characters selected` |
| 5 | `缺少角色包` | `Character pack missing` |
| 6 | `{slot} 号位` | `Slot {slot}` |
| 7 | `启动轴` | `Startup` |
| 8 | `只打一遍` | `Played once` |
| 9 | `循环轴` | `Loop` |
| 10 | `循环播放` | `Loops` |
| 11 | `不循环` | `No loop` |
| 12 | `循环 {n} 轮` | `{n} loop(s)` |
| 13 | `{n} 步` | `{n} steps` |
| 14 | `缺少角色包：{ids}。确认后会保留原槽位和全部步骤。` | `Missing character packs: {ids}. Slots and all steps will be kept after confirming.` |
| 15 | `云端分享` | `Cloud sharing` |
| 16 | `6 位 · 30 天` | `6 chars · 30 days` |
| 17 | `不可用` | `Unavailable` |
| 18 | `正在检查云端分享服务…` | `Checking cloud sharing…` |
| 19 | `当前版本未提供云端分享功能。你仍可使用离线链接或 .wwaxis 文件。` | `Cloud sharing is not available in this version. Offline links and .wwaxis files still work.` |
| 20 | `云端分享服务尚未配置。你仍可使用离线链接或 .wwaxis 文件。` | `Cloud sharing is not configured. Offline links and .wwaxis files still work.` |
| 21 | `无法读取云端分享配置。你仍可使用离线链接或 .wwaxis 文件。` | `Could not read cloud sharing configuration. Offline links and .wwaxis files still work.` |
| 22 | `把整条轴上传到云端并生成 6 位分享码，对方在 30 天内凭码导入。` | `Upload the whole axis to create a 6-character code others can import within 30 days.` |
| 23 | `云端分享码 · 30 天内有效 · 无需登录` | `Cloud code · valid 30 days · no sign-in required` |
| 24 | `上传当前轴并生成云端码` | `Upload this axis and create a cloud code` |
| 25 | `确认上传` | `Confirm upload` |
| 26 | `取消` | `Cancel` |
| 27 | `确认上传当前轴？` | `Upload the current axis?` |
| 28 | `将上传：{team} · 启动轴 {startup} 步 / 循环轴 {loop} 步（含批注、条件、键位与图标风格）。` | `Will upload: {team} · startup {startup} steps / loop {loop} steps (including notes, conditions, key bindings and icon style).` |
| 29 | `隐私提示：上传内容包含整条轴（队伍、步骤、键位、批注、条件与变量等），由第三方云服务保存 30 天。任何持码者都可读取，请勿上传敏感信息；可改用离线链接或 .wwaxis 文件。` | `Privacy: the upload contains the whole axis (team, steps, key bindings, notes, conditions, variables and more) and is stored by a third-party cloud service for 30 days. Anyone with the code can read it, so do not upload sensitive information. Use an offline link or .wwaxis file instead when needed.` |
| 30 | `正在上传并生成分享码…` | `Uploading and creating a code…` |
| 31 | `云端分享码` | `Cloud share code` |
| 32 | `有效期至 {time}` | `Valid until {time}` |
| 33 | `剩余约 {n} 天` | `About {n} day(s) left` |
| 34 | `已过期，请重新生成` | `Expired — create a new code` |
| 35 | `复制分享码` | `Copy code` |
| 36 | `复制完整分享文案` | `Copy full share text` |
| 37 | `重新生成` | `Create new code` |
| 38 | `已复制分享码` | `Share code copied` |
| 39 | `已复制分享文案` | `Share text copied` |
| 40 | `已复制旧本机码` | `Legacy local code copied` |
| 41 | `复制失败，请手动选择文本复制` | `Copy failed. Please select and copy the text manually.` |
| 42 | `【WWAxis 云端分享码】{code}\n{team} · 启动轴 {startup} 步 · 循环轴 {loop} 步\n有效期至 {time}\n在 WWAxis 打开「导入轴 → 云端分享码」输入此码。` | `[WWAxis cloud share code] {code}\n{team} · Startup {startup} steps · Loop {loop} steps\nValid until {time}\nOpen "Import axis → Cloud share code" in WWAxis and enter this code.` |
| 43 | `网络异常，无法连接云端分享服务。请检查网络，或改用离线链接 / .wwaxis 文件。` | `Network error: could not reach the cloud sharing service. Check your connection, or use an offline link / .wwaxis file.` |
| 44 | `云端分享服务响应超时。请稍后重试，或改用离线链接 / .wwaxis 文件。` | `The cloud sharing service timed out. Try again later, or use an offline link / .wwaxis file.` |
| 45 | `云端分享服务暂时不可用。请稍后重试，或改用离线链接 / .wwaxis 文件。` | `The cloud sharing service is temporarily unavailable. Try again later, or use an offline link / .wwaxis file.` |
| 46 | `云端返回了异常结果，请稍后重试或改用离线链接 / .wwaxis 文件。` | `The cloud returned an unexpected response. Try again later, or use an offline link / .wwaxis file.` |
| 47 | `分享码不存在或已过期（有效期 30 天）。` | `The code does not exist or has expired (valid for 30 days).` |
| 48 | `分享码格式无效。请输入 6 位字母和数字（不含 0、O、1、I）。` | `Invalid code. Enter 6 letters/digits (no 0, O, 1 or I).` |
| 49 | `轴数据超过云端分享上限，请改用 .wwaxis 文件。` | `This axis exceeds the cloud sharing limit. Please use a .wwaxis file instead.` |
| 50 | `轴内容可能无法完整通过云端分享，请改用 .wwaxis 文件。` | `Some axis data might not survive cloud sharing. Please use a .wwaxis file instead.` |
| 51 | `轴数据校验失败：{msg}` | `Axis validation failed: {msg}` |
| 52 | `云端分享数据无法解析或版本不受支持，请让分享者改用 .wwaxis 文件。` | `The shared cloud data cannot be decoded or its version is unsupported. Ask the sender to use a .wwaxis file.` |
| 53 | `请求过于频繁，请在 {n} 秒后重试。` | `Too many requests. Try again in {n} s.` |
| 54 | `请求过于频繁，请稍后重试。` | `Too many requests. Try again later.` |
| 55 | `{n} 秒后可重试` | `Retry in {n} s` |
| 56 | `重新上传` | `Upload again` |
| 57 | `云端分享服务未配置。请使用离线链接或 .wwaxis 文件。` | `Cloud sharing is not configured. Use an offline link or a .wwaxis file.` |
| 58 | `离线分享` | `Offline sharing` |
| 59 | `无需联网` | `No network needed` |
| 60 | `无需联网，始终可用；哈希链接包含启动轴与循环轴。` | `No network needed and always available. The hash link includes both startup and loop axes.` |
| 61 | `生成离线链接` | `Create offline link` |
| 62 | `导出 .wwaxis 文件` | `Export .wwaxis file` |
| 63 | `复制离线链接` | `Copy offline link` |
| 64 | `离线链接已生成（包含启动轴与循环轴）` | `Offline link created (includes startup and loop axes).` |
| 65 | `离线链接` | `Offline link` |
| 66 | `旧本机码（仅原后端）` | `Legacy local code (old backend only)` |
| 67 | `旧本机码仅由原本机后端生成和读取，不能跨设备，也不能作为云端分享码。` | `Legacy local codes are created and read only by the old local backend. They do not work across devices and are not cloud share codes.` |
| 68 | `生成旧本机码` | `Create legacy code` |
| 69 | `正在连接旧本机后端…` | `Connecting to legacy local backend…` |
| 70 | `旧本机后端未连接。请在同一后端环境重试，或改用离线链接 / .wwaxis 文件。` | `The legacy local backend is offline. Retry in the same backend environment, or use an offline link / .wwaxis file.` |
| 71 | `旧本机码生成失败：{msg}` | `Could not create legacy code: {msg}` |
| 72 | `旧本机码` | `Legacy local code` |
| 73 | `复制旧本机码` | `Copy legacy code` |
| 74 | `把 .wwaxis 文件拖到这里` | `Drop a .wwaxis file here` |
| 75 | `也可以选择文件；导入前会先预览` | `Or choose a file; you will preview it before importing` |
| 76 | `选择轴文件` | `Choose axis file` |
| 77 | `或通过分享码 / 链接导入` | `Or import with a share code / link` |
| 78 | `仅原后端` | `Old backend only` |
| 79 | `输入 6 位云端分享码（字母 + 数字，不含 0 / O / 1 / I）。` | `Enter the 6-character cloud code (letters + digits, no 0 / O / 1 / I).` |
| 80 | `例如 ABC234` | `e.g. ABC234` |
| 81 | `查询并预览` | `Fetch & preview` |
| 82 | `查询中…` | `Fetching…` |
| 83 | `旧本机码由原本机后端生成，只能在同一后端环境读取，不能跨设备。` | `Legacy local codes are created by the old local backend and can only be read in the same backend environment.` |
| 84 | `查询旧本机码` | `Fetch local code` |
| 85 | `此环境未启用云端分享桥接，无法查询云端码。请使用 .wwaxis 文件、离线链接或旧本机码。` | `Cloud sharing bridge is unavailable here. Use a .wwaxis file, an offline link or a legacy local code.` |
| 86 | `云端分享服务尚未配置，暂时无法查询云端码。请使用 .wwaxis 文件、离线链接或旧本机码。` | `Cloud sharing is not configured. Use a .wwaxis file, an offline link or a legacy local code.` |
| 87 | `正在检查云端分享配置…` | `Checking cloud sharing configuration…` |
| 88 | `导入前只会先解析并预览，不会修改当前轴；点击「确认导入」后才会替换当前编辑器内容。云端码由第三方云服务保存 30 天且任何持码者可读，请勿分享敏感信息；离线链接与 .wwaxis 文件不经过云端。` | `Importing only parses and previews first; the current axis is untouched until you click "Confirm import". Cloud codes are stored by a third-party cloud service for 30 days and readable by anyone with the code, so do not share sensitive information; offline links and .wwaxis files stay local.` |
| 89 | `离线链接 / JSON / Base64` | `Offline link / JSON / Base64` |
| 90 | `wuthering-axis:... / .wwaxis JSON / Base64` | `wuthering-axis:... / .wwaxis JSON / Base64` |
| 91 | `解析并预览` | `Parse & preview` |
| 92 | `导入预览` | `Import preview` |
| 93 | `来源：云端码 {code}` | `Source: cloud code {code}` |
| 94 | `来源：旧本机码 {code}` | `Source: legacy local code {code}` |
| 95 | `来源：离线链接` | `Source: offline link` |
| 96 | `来源：轴文件` | `Source: axis file` |
| 97 | `来源：JSON 文本` | `Source: JSON text` |
| 98 | `确认后将替换当前编辑器中的轴；取消预览不会修改任何内容。` | `Confirming replaces the axis in the editor; cancelling the preview changes nothing.` |
| 99 | `确认导入` | `Confirm import` |
| 100 | `正在导入…` | `Importing…` |
| 101 | `取消预览` | `Cancel preview` |
| 102 | `6 位分享码请使用上方「云端分享码」或「旧本机码」入口。` | `Use the "Cloud share code" or "Legacy local code" tab above for 6-character codes.` |
| 103 | `分享数据解析失败，请检查链接或 JSON 格式。` | `Could not parse the shared data. Check the link or JSON format.` |
| 104 | `请输入要导入的链接、JSON 或 Base64。` | `Enter a link, JSON or Base64 to import.` |
| 105 | `导入失败：{msg}` | `Import failed: {msg}` |
| 106 | `仅支持 .wwaxis 或 .json 轴文件。` | `Only .wwaxis or .json axis files are supported.` |
| 107 | `文件超过 {n}KB 上限。` | `The file exceeds the {n}KB limit.` |
| 108 | `读取失败：{msg}` | `Read failed: {msg}` |
| 109 | `导入失败` | `Import failed` |
| 110 | `关闭` | `Close` |

## 9. 未验证范围与遗留风险

1. **真实云端与桌面桥未联调：** S4 只对接假桥契约；真实 S2 Worker / D1 与 S3 preload/IPC 需主 Agent 完成接线后做跨机双向验证与错误码一致性核对。
2. **正式入口未运行增强 UI：** 未修改 `index.html`；接入前 `structure-budget.test.js` 与 `dom-contract.test.js` 的上述预期失败保留；`main-window` 既有回归已在旧回退路径通过。
3. **真实系统能力未实测：** 剪贴板（测试桩 + `execCommand` 回退）、原生文件对话框、Explorer 拖放、系统缩放 >100% 需真实桌面手测；拖放测试使用合成 `DataTransfer` / `File`。
4. **旧本机后端未联调：** 旧本机码分支仅用假 `Api`；真实回环后端 `/api/shares` 上线下线、超时与 404 仍需联调。
5. **无障碍细节：** 焦点循环依赖既有 `AppDialogs` 的 `focusable()` 选择器（不含 `<summary>`）；已将 `.cs-legacy` 折叠内容以 CSS 隐藏避免不可聚焦元素参与循环；如需将 `<summary>` 纳入统一焦点循环，可在公共弹窗层后续增强。
6. **行数预算：** `js/app-cloud-share.js` 已到 500 有效行上限；后续新增功能应先拆分模块，不要继续堆叠。
7. **版本/发布：** 未改版本、未打包、未提交、未推送、未发布；工作区其他 Agent 改动完整保留。

## 10. 回退方法

- 首选：在 `index.html` 移除 `<script src="js/app-cloud-share.js"></script>` 与 `<link href="css/cloud-share.css">` 即可恢复原分享/导入弹窗；`js/app-axis-io.js` 的调用均有 `typeof AppCloudShare !== 'undefined'` 守卫，且旧 DOM 逻辑仍在。
- 彻底回退：删除 `js/app-cloud-share.js`、`css/cloud-share.css`、`tests/s4-cloud-share/`、`docs/1.1.0/cloud-share/S4-handoff/` 与 `S4-handoff.md`，并还原 `js/app-axis-io.js` 第 4 节 6 处改动（其中 `doImport` 实时读取与 `applyImportedData` 可选参数为向后兼容增强，可单独保留）。
- S4 不涉及存储结构、localStorage 键、角色包或版本迁移，无持久化数据需要回滚。