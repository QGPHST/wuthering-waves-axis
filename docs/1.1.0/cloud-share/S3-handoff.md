# S3 · Agent B 交接 · Electron 桌面网络桥

2026-12-27 · WWAxis 1.1.0 本地工作区。按 [README.md](README.md) 的统一约定与 [S3-desktop.md](S3-desktop.md) 完成任务：固定 HTTPS 请求、三通道 IPC、主窗口顶层 frame 来源校验、10 秒总超时、响应校验、错误分类与未配置离线降级。

**未接入正式共享入口**：`desktop/main-preload.js`、`desktop/ipc/register-all.js`、`tests/run-all.mjs`、`package.json` 均未编辑，接线补丁见第 3 节。未提交、未推送、未打包、未发布；版本保持 1.1.0；未读取或修改 `examples/axes/`、真实存档与用户凭据。

## 1. 交付清单

| 文件 | 状态 | 有效 / 总行 | SHA-256 前 12 位 | 说明 |
| --- | --- | --- | --- | --- |
| `desktop/cloud-share/protocol.js` | 新增 | 170 / 218 | `796a4089c421` | 协议常量、固定源规范化、分享码、Base64 / 分享 v3 payload、UTC 日期、Retry-After 与响应对象校验；无网络 I/O。 |
| `desktop/cloud-share/transport.js` | 新增 | 90 / 116 | `98d27b20673d` | 默认 HTTPS 传输：固定协议、无 Cookie、不跟随跳转、不重试、响应字节上限、总超时销毁请求。 |
| `desktop/cloud-share/service.js` | 新增 | 120 / 160 | `601e81ba7ae8` | `getStatus / create / get` 业务服务：固定路径、请求/响应校验、错误分类、服务层超时兜底、可注入传输替身。 |
| `desktop/ipc/cloud-share-ipc.js` | 新增 | 22 / 38 | `cc8893b6bc0d` | 三通道注册 + 仅主窗口顶层 frame 校验；渲染层只能传 payload / code。 |
| `tests/unit/cloud-share-desktop.test.js` | 新增 | 630 / 719 | `70e537b14001` | 139→141 项独立单测（含假 https 模块）；全程注入替身，无真实网络。 |
| `docs/1.1.0/cloud-share/S3-handoff.md` | 新增 | — | — | 本交接。 |

单模块有效代码均 ≤ 500 行、原始 ≤ 700 行；未新增依赖、未改公共语言包与全局 CSS。

## 2. 实现与接口

### 2.1 渲染层桥（由主 Agent 在 preload 暴露）

```ts
window.wwDesktop.cloudShare = {
  getStatus(): Promise<{ configured: boolean }>,
  create(payload: string): Promise<
    { ok: true, code: string, expiresAt: string } |
    { ok: false, error: ErrorCode, retryAfterSec?: number }
  >,
  get(code: string): Promise<
    { ok: true, code: string, expiresAt: string, payload: string } |
    { ok: false, error: ErrorCode, retryAfterSec?: number }
  >
}
```

- `ErrorCode` 仅：`NOT_CONFIGURED` / `NETWORK` / `TIMEOUT` / `BAD_RESPONSE` / `INVALID` / `NOT_FOUND` / `TOO_LARGE` / `RATE_LIMITED` / `UNAVAILABLE`。
- `getStatus()` 只读本地配置，永不联网；未配置时 `create / get` 直接 `NOT_CONFIGURED`，不发起请求。
- `payload` 必须是 `Share.encodeAxis` 的裸 Base64（无 `wuthering-axis:` 前缀），服务端字段名 `payload`。
- 渲染层传入的 URL、请求头、Cookie、凭据、额外参数全部忽略；服务只取第一个 `payload` / `code` 参数。

### 2.2 IPC 通道与来源校验

| 通道 | 参数 | 返回 |
| --- | --- | --- |
| `cloud-share:status` | 无 | `{ configured }` |
| `cloud-share:create` | `payload: string` | 成功 / 失败对象 |
| `cloud-share:get` | `code: string` | 成功 / 失败对象 |

- 沿用 `register-all.js` 的 `trustedSender`（仅 `http://127.0.0.1:<port>/` 前缀）；本模块再校验 `event.sender === 主窗口 webContents` 且 `event.senderFrame === webContents.mainFrame`。
- 悬浮窗（同一回环前缀）、使用文档窗（`file://`）、子 frame、主窗口不存在或已销毁、无来源调用：直接抛 `仅允许主窗口调用云端分享`，不进入服务层。
- 无推送事件、无常驻轮询、无定时任务；仅用户点击时发起一次请求。

### 2.3 请求约束

| 项目 | 规则 |
| --- | --- |
| 源 | `https://host[:port]`，拒绝 http、凭据、查询串、片段、非根路径；生产源为 `protocol.js` 的 `PRODUCTION_BASE_URL` 常量 |
| 路径 | 仅 `POST /v1/shares`、`GET /v1/shares/{CODE}` |
| 分享码 | 去首尾空格、转大写、`ABCDEFGHJKLMNPQRSTUVWXYZ23456789` 六位；其他值 `INVALID`，不拼接进 URL |
| 上传体 | `{"schema":1,"payload":"…"}`，原始 UTF-8 ≤ 128 KiB；payload 需 Base64 可解码、JSON 合法、`v === 3`、`t` / `s` 为数组 |
| 请求头 | `Accept: application/json`、固定 `User-Agent`、POST 加 `Content-Type: application/json; charset=utf-8`；`Content-Length` 明确声明；无 Cookie / Authorization / Origin |
| 连接 | `agent: false`，不跟随 3xx，不自动重试（POST / GET 均只发一次） |
| 超时 | 单次总超时 10 秒（DNS + 连接 + TLS + 响应读取）；服务层再做一次 `Promise.race` 兜底 |
| 资源 | 超时 / 超限调用 `req.destroy()`、`res.destroy()`；结束时清定时器；无同步 I/O，不阻塞主进程 |

### 2.4 响应校验与错误分类

| 场景 | 返回 |
| --- | --- |
| 未配置 / 非法生产源 | `NOT_CONFIGURED` |
| payload 非 Base64 / 非 JSON / 非分享 v3 / 缺 `t`、`s` | `INVALID`（客户端预检，零请求） |
| 信封 > 128 KiB | `TOO_LARGE`（客户端预检，零请求） |
| DNS / TCP / TLS / 连接重置 / 响应中断 | `NETWORK` |
| 超过 10 秒 | `TIMEOUT` |
| HTTP 400 / 404 / 413 / 429 / 503 | `INVALID` / `NOT_FOUND` / `TOO_LARGE` / `RATE_LIMITED` / `UNAVAILABLE` |
| 429 的 `Retry-After` | 取整数秒并限制 1–3600；缺失或非法则省略 `retryAfterSec` |
| 其他状态（含 3xx、401/403、500、204） | `BAD_RESPONSE` |
| 成功状态不符（POST 非 201、GET 非 200） | `BAD_RESPONSE` |
| 媒体类型非 `application/json` | `BAD_RESPONSE` |
| 响应体为空 / > 132 KiB / JSON 非法 / 根节点非对象 | `BAD_RESPONSE` |
| `schema !== 1` | `BAD_RESPONSE` |
| 分享码非法或 GET 返回码与请求不一致 | `BAD_RESPONSE` |
| `expiresAt` 非严格 UTC ISO 8601 / 不存在日期 / 早于当前时间 5 分钟以上 | `BAD_RESPONSE` |
| GET 的 `payload` 缺失 / 非 Base64 / 非分享 v3 / > 128 KiB | `BAD_RESPONSE` |

- 错误对象不携带内部异常消息、URL、分享码或轴内容；日志中也不记录 payload。
- `retryAfterSec` 只在 `RATE_LIMITED` 且头合法时出现。

### 2.5 固定源与测试注入边界

- 生产源：`desktop/cloud-share/protocol.js:57` 的 `PRODUCTION_BASE_URL = ''`。部署前保持空串，客户端即 `{configured:false}` 并保留离线链接 / 文件路径。**S6 部署时只能在此填固定 HTTPS 源，或由主 Agent 在注册处传入固定常量。**
- 不读取 `process.env`、命令行、settings 文件、渲染层参数作为源；`normalizeBaseUrl` 拒绝一切非 https / 带凭据 / 带路径的地址。
- 仅测试通过内部构造参数注入：`createCloudShareService({ baseUrl, transport, now, limits })`、`registerCloudShareIpc(ctx, { service | transport, baseUrl })`。产品注册不得传这些参数。

## 3. 主 Agent 接线补丁

### 3.1 preload（`desktop/main-preload.js`）

在 `contextBridge.exposeInMainWorld('wwDesktop', { ... })` 内、`packs` 附近加入：

```js
  // 云端分享（S3）：只能传 payload / code，不能指定 URL / 请求头
  cloudShare: {
    getStatus: () => ipcRenderer.invoke('cloud-share:status'),
    create: (payload) => ipcRenderer.invoke('cloud-share:create', payload),
    get: (code) => ipcRenderer.invoke('cloud-share:get', code)
  },
```

未接线时 `window.wwDesktop.cloudShare` 为 `undefined`，旧页面与本地分享完全不受影响；S4 UI 需先做存在性判断。

### 3.2 注册（`desktop/ipc/register-all.js`）

```js
const registerCloudShareIpc = require('./cloud-share-ipc');
```

在 `registerPacksIpc(ctx);`（当前第 95 行）之后加入：

```js
  registerCloudShareIpc(ctx);
```

`registerAllIpc` 返回值无需变化（该模块返回 `{ service }`，可忽略）。`register-all.js` 已从 `desktop/main.js` 可达，接线后依赖图四项自动恢复。

### 3.3 单测入口（`tests/run-all.mjs`）

```js
const cloudShareCode = await run(
  process.execPath,
  ['tests/unit/cloud-share-desktop.test.js'],
  '纯逻辑单测 · 云端分享桌面桥（S3）'
);
```

并把 `cloudShareCode === 0` 加入 `unitCode` 的条件链。可选在 `package.json` 增加：

```json
"test:unit:cloud-share-desktop": "node tests/unit/cloud-share-desktop.test.js",
```

### 3.4 接线后应自动转绿的结构检查

- `node tests/unit/dependency-graph.test.js`：当前仅因新增 4 个文件不可达失败；`register-all.js → cloud-share-ipc.js → service.js → protocol.js / transport.js` 后恢复。
- `node tests/unit/dom-contract.test.js`：当前仅因 preload 无三个通道入口失败；3.1 后恢复。
- 无需修改 CSP、`server/server.js`、`index.html` 或任何全局样式；渲染层仍然不能直接 fetch 云地址。

### 3.5 测试注入示例（不得用于产品注册）

```js
const { createCloudShareService } = require('./desktop/cloud-share/service');

const service = createCloudShareService({
  baseUrl: 'https://share.example.test',   // 仅测试
  transport: {
    async request(options) {
      return {
        status: 201,
        headers: { 'content-type': 'application/json; charset=utf-8' },
        body: Buffer.from(JSON.stringify({
          schema: 1, code: 'ABC234', expiresAt: '2027-01-26T10:00:00Z'
        }))
      };
    }
  },
  now: () => Date.parse('2026-12-27T10:00:00Z')
});
```

## 4. 实测命令与结果

| 命令 | 结果 | 说明 |
| --- | --- | --- |
| `node tests/unit/cloud-share-desktop.test.js` | **141 / 141 通过，0 失败** | 纯 Node；传输替身 + 假 https 模块；退出码 0。 |
| `npx eslint desktop/cloud-share desktop/ipc/cloud-share-ipc.js tests/unit/cloud-share-desktop.test.js` | **0 错误** | 无警告输出。 |
| `node tests/unit/structure-budget.test.js` | **7 / 7 通过** | 新增模块均在 500 有效行 / 700 原始行内。 |
| `node tests/unit/dependency-graph.test.js` | **3 / 4**，预期失败 | 失败项仅：`desktop/cloud-share/protocol.js`、`service.js`、`transport.js`、`desktop/ipc/cloud-share-ipc.js` 不可从 `desktop/main.js` 到达；接线后恢复。 |
| `node tests/unit/dom-contract.test.js` | **18 / 19**，预期失败 | 失败项仅：`cloud-share:status / create / get` 无 preload 入口；3.1 后恢复。 |

**未运行**：完整 `npm test` / Electron 集成测试 / 真实 Worker 联调。按 README，Electron 测试由主 Agent 协调串行执行。

### 覆盖矩阵（全部为模拟，不是线上实测）

| 要求 | 用例 |
| --- | --- |
| 未配置零联网 | 默认空源、非法源、IPC 未配置；断言传输调用数 0 |
| 合法请求 | POST / GET 的方法、固定 URL、JSON 头、`Content-Length`、schema 1 信封、无 Cookie |
| 错误来源 | 非主窗口 webContents、子 frame、无 event、主窗口缺失 / 销毁均抛错 |
| 恶意参数 | 非字符串 / 非 Base64 / 旧版 v2 / 路径穿越 / 小写与空格规范化 / 超 128 KiB |
| 异常响应 | 状态不符、非 JSON、schema 2、码不一致、非法 / 过期 / 非 UTC 日期、空体、非法 JSON、数组根、>132 KiB、缺 payload |
| 跨域跳转 | 302 / 301 均 `BAD_RESPONSE`，请求次数保持 1 |
| 超限分块 | 假 https 分两块超过上限：`BAD_RESPONSE`，`res.destroy` + `req.destroy` 均调用 |
| 超时 | 传输层 30ms 销毁请求；服务层 never-resolve 30ms 兜底 |
| 429 | `Retry-After: 17`、上限 3600、缺失 / 非数字 / 负数 / 小数均正确处理 |
| 断网 | 连接错误、响应中断均 `NETWORK`；未知异常不泄露内部信息 |
| 资源释放 | 超时 / 超限销毁请求与响应；成功路径清除定时器；GET 无 `Content-Length` |

## 5. 未验证范围

- 未连接真实 Cloudflare Worker / D1，未验证 TLS 证书链、真实 DNS、代理或企业网络。
- 未在真实 Electron 渲染层调用 `window.wwDesktop.cloudShare`（preload 未接线）；IPC 使用假 `ipcMain` / 假窗口对象验证。
- 未测试 S2 服务端对 200 步上限、团队、形态、图标风格等深层结构的接受度；客户端只按 S1 校验信封与分享 v3 外形。
- 未测试 S4 的 UI 流程（授权提示、预览、取消、过期响应忽略），也未做跨机双向验证。
- 未做真实 30 天过期边界；日期逻辑用固定 `now` 模拟。

## 6. 遗留风险

1. **生产源为空**：S6 未填 `PRODUCTION_BASE_URL` 前，桌面版始终 `NOT_CONFIGURED`，这是预期的离线状态，不是缺陷。
2. **客户端预检错误码解释**：payload / 分享码非法时客户端直接返回 `INVALID`、信封超限返回 `TOO_LARGE`（与 S1 服务端枚举一致，便于 UI 区分“数据问题”和“网络问题”）。若主 Agent 希望客户端严格只返回 `NOT_CONFIGURED / NETWORK / TIMEOUT / BAD_RESPONSE`，需在 S4 前统一口径。
3. **日期容忍**：`expiresAt` 允许比本地时间早 5 分钟，用于抵消客户端时钟偏差；严格 30 天有效期仍由服务端判定。
4. **响应超限优先于状态分类**：默认传输在读取阶段即截断，若服务端 413 / 429 响应体本身也超过 132 KiB，会得到 `BAD_RESPONSE` 而不是 `TOO_LARGE` / `RATE_LIMITED`。按 S1 的正常响应不会触发。
5. **来源拒绝方式**：非主窗口调用抛错而不是返回错误枚举，沿用 `register-all.js` 的统一 IPC 校验风格；S4 不应把该异常展示为云端错误。
6. **固定 UA 与无代理**：`WWAxis-CloudShare/1.1.0` 为硬编码；不走系统代理，符合“固定源、不可换源”的约束，但部分企业网络可能需改用系统代理（当前不支持）。
7. **结构检查暂时为红**：依赖图与模块契约在接线前各有一项预期失败，已在第 4 节列明具体缺口；其余检查全绿。

## 7. 回退方法

1. 删除 `desktop/main-preload.js` 中的 `cloudShare` 块（若已接线）。
2. 删除 `desktop/ipc/register-all.js` 中的 `require('./cloud-share-ipc')` 与 `registerCloudShareIpc(ctx);`。
3. 从 `tests/run-all.mjs` 移除该测试调用与条件项。
4. 删除 `desktop/cloud-share/`、`desktop/ipc/cloud-share-ipc.js`、`tests/unit/cloud-share-desktop.test.js` 与本交接文件。
5. 无需回滚设置、存档、CSP、服务端或版本号；云端分享为纯新增模块，旧本机分享与文件导入不受影响。

## 8. 阻塞项 / 待主 Agent 确认

- [ ] 在 `desktop/main-preload.js` 暴露 `wwDesktop.cloudShare`（3.1）。
- [ ] 在 `desktop/ipc/register-all.js` 注册 `registerCloudShareIpc(ctx)`（3.2）。
- [ ] 在 `tests/run-all.mjs` 接入独立单测（3.3）。
- [ ] S6 部署后填入固定 `PRODUCTION_BASE_URL`，并确认客户端错误码口径（第 6 节第 2 条）。
- [ ] S4 UI 必须对 `window.wwDesktop.cloudShare` 做存在性判断，缺桥时仅保留离线链接 / 文件。
