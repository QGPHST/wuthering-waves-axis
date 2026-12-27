# Agent A 交接 · U1 官方更新检查与 U3 下载

**范围**：WWAxis 1.1.0 应用内更新引擎（官方 GitHub 源、安装身份识别、状态快照、下载进度、取消重试、SHA-512 完整性校验、安装准备握手）。版本保持 `1.1.0`，未打包、未提交、未推送、未发布，未读取真实存档或用户数据。

## 1. 修改文件

### 新增（`desktop/update/`，均可从 `desktop/main.js` 到达）

| 文件 | 职责 |
| --- | --- |
| `desktop/update/constants.js` | 固定官方仓库 `QGPHST/wuthering-waves-axis`、`latest` 频道、安装包名、官方链接校验、安装身份注册表键 |
| `desktop/update/candidate.js` | 候选校验：稳定版 `x.y.z`、标签一致、单一 `WWAxis-<version>-setup.exe`、大小、SHA-512、说明纯文本化、官方 URL 生成 |
| `desktop/update/identity.js` | 安装形态识别：开发 / 非 Windows / 便携标记 / NSIS `InstallLocation`（HKCU + HKLM，规范化路径），可替换注册表读取器 |
| `desktop/update/errors.js` | 统一错误归类（`network / manifest / integrity / unsupported / busy / save / backup / install`） |
| `desktop/update/verify.js` | 文件 SHA-512 流式校验、失败清理 |
| `desktop/update/engine.js` | 状态机编排：初始化、启动检查节流、手动检查、快照、官方链接、事件接线 |
| `desktop/update/downloader.js` | 下载任务、进度归一化、取消令牌、旧任务隔离、完整性校验结果处理 |
| `desktop/update/installer.js` | `prepareInstall({ version })` 握手与超时、候选锁定、安装入口、失败解锁与 `abortInstall` |

### 修改（本人清单内）

| 文件 | 改动 |
| --- | --- |
| `desktop/auto-update.js` | 重写为真实依赖适配层：懒加载 `electron-updater`，注入 `app` / `Settings` / `Identity` / `shell.openExternal`，导出新接口与兼容别名 |
| `desktop/ipc/update-ipc.js` | 新通道、统一官方启动检查、`prepareInstall` 注入、旧 IPC 兼容外壳与官方源限制 |
| `desktop/main-preload.js` | 新增 `cancelAutoUpdate`、`openOfficialRelease`；`onAutoUpdateStatus` 底层只注册一次 `ipcRenderer.on` 并按回调去重 |
| `tests/unit/update-engine.test.js` | 新增 178 项引擎/校验/身份/取消/重试/完整性/安装测试 |
| `tests/unit/update-engine-ipc.test.js` | 新增 45 项 IPC 接线与旧接口约束测试 |
| `tests/unit/update-engine-adapter.test.js` | 新增 17 项适配层测试（真实 SHA-512 校验 + 假 electron-updater） |

未改：`desktop/updater.js`、`tests/unit/updater.test.js`、`desktop/main.js`、`desktop/ipc/register-all.js`、`package.json`、`tests/run-all.mjs`、`desktop/settings.js`、安装器与工作流。

## 2. 公共接口

### 2.1 主窗口桥（`desktop/main-preload.js`）

| 调用 | 返回/行为 |
| --- | --- |
| `getAutoUpdate()` | 返回完整快照（见 2.2） |
| `onAutoUpdateStatus(cb)` | 推送完整快照；`ipcRenderer.on('update:auto-status')` 仅注册一次，重复同一回调自动去重 |
| `setAutoUpdate({ autoEnabled })` | 只保存启动检查开关；返回 `{ ok: true, ...snapshot }`（保留旧返回形态）；非法值不修改设置 |
| `checkAutoUpdate()` | 手动检查，忽略启动开关与 24 小时间隔；不接受 URL；返回 `{ ok, errorCode?, error? }` |
| `downloadAutoUpdate()` | 下载当前已验证候选；不接受 URL；开始下载即返回 `{ ok, errorCode?, error? }`，进度与结果看快照 |
| `cancelAutoUpdate()` | 取消当前下载（新通道 `update:auto-cancel`）；可重新下载；重复取消幂等；返回 `{ ok, errorCode?, error? }` |
| `installAutoUpdate()` | 仅安装版 `downloaded` 接受；等待注入的 `prepareInstall`，仅 `{ ok: true }` 才调用 `quitAndInstall(true, true)` |
| `openOfficialRelease(kind)` | 新通道 `update:open-official`；仅接受 `'release'` / `'portable'`，主进程解析可信链接后 `shell.openExternal` |

### 2.2 状态快照（B 可直接使用）

固定 12 个字段，每次变化推送完整快照，`getAutoUpdate()` 与事件内容一致：

```json
{
  "available": true,
  "enabled": false,
  "packaged": true,
  "version": "1.1.0",
  "mode": "installed",
  "state": "idle",
  "lastCheckAt": 0,
  "info": null,
  "progress": null,
  "error": null,
  "errorCode": null,
  "canInstall": false
}
```

- `available`：更新组件（`electron-updater`）是否可用，不代表有新版；有新版看 `state === 'available'`。
- `mode`：`installed` / `portable` / `unsupported`（开发、非 Windows、未知构建或注册表身份不一致）。
- `state`：`idle → checking → none / available → progress → downloaded → preparing → installing`，另有 `cancelled`、`error`、`unavailable`。
- `info`：仅候选存在时非空，`{ version, releaseDate, notes, size }`。`releaseDate` 缺失为 `null`；`notes` 为纯文本（已去 HTML 标签 / 脚本 / 样式并解码实体，空为 `''`）；`size` 为字节整数。
- `progress`：仅 `state === 'progress'` 非空，`{ percent, transferred, total, bytesPerSecond }`；未知数字为 `null`（`percent` 为 0–100 四舍五入整数，可由 `transferred / total` 推算）。
- `lastCheckAt`：最近一次**成功**检查的时间戳（ms），`0` 表示从未成功检查；检查失败不更新。
- `error` / `errorCode`：失败时设置；取消、重新检查、重新下载成功时清空。
- `canInstall`：仅 `mode === 'installed' && state === 'downloaded' && 候选已校验` 时为 `true`。

状态样例（其余字段沿用基础样例）：

```json
// 有新版
{ "state": "available", "info": { "version": "1.1.1", "releaseDate": "2026-12-26T00:00:00.000Z", "notes": "修复若干问题", "size": 123456789 } }

// 已是最新正式版
{ "state": "none", "info": null, "lastCheckAt": 1766700000000 }

// 下载中
{
  "state": "progress",
  "info": { "version": "1.1.1", "releaseDate": "2026-12-26T00:00:00.000Z", "notes": "修复若干问题", "size": 123456789 },
  "progress": { "percent": 42, "transferred": 51840000, "total": 123456789, "bytesPerSecond": 5242880 }
}

// 下载完成
{ "state": "downloaded", "progress": null, "canInstall": true }

// 取消（保留候选，可直接重试下载）
{ "state": "cancelled", "info": { "version": "1.1.1", "releaseDate": "2026-12-26T00:00:00.000Z", "notes": "修复若干问题", "size": 123456789 }, "progress": null, "canInstall": false }

// 安装准备 / 安装中
{ "state": "preparing", "progress": null, "canInstall": false }
{ "state": "installing", "progress": null, "canInstall": false }

// 准备失败（保留已验证下载，可重试；errorCode 可为 save / backup / install）
{ "state": "downloaded", "canInstall": true, "errorCode": "backup", "error": "备份失败" }

// 下载网络失败（保留候选，可直接重试下载）
{ "state": "error", "errorCode": "network", "error": "read ECONNRESET", "info": { "version": "1.1.1", "releaseDate": "2026-12-26T00:00:00.000Z", "notes": "修复若干问题", "size": 123456789 }, "progress": null, "canInstall": false }

// 校验失败（候选作废，必须重新检查；info 清空）
{ "state": "error", "errorCode": "integrity", "error": "更新文件完整性校验失败，请重新检查更新", "info": null, "progress": null, "canInstall": false }

// 组件缺失 / 不支持环境
{ "available": false, "state": "unavailable", "errorCode": "unsupported", "error": "更新组件不可用" }
{ "available": true, "mode": "unsupported", "state": "unavailable", "errorCode": "unsupported", "error": "当前环境不支持应用内更新" }

// 便携版（可检查；不可下载 / 安装；用 openOfficialRelease('portable')）
{ "mode": "portable", "state": "available", "info": { "version": "1.1.1", "releaseDate": "2026-12-26T00:00:00.000Z", "notes": "修复若干问题", "size": 123456789 }, "canInstall": false }
```

### 2.3 错误码

统一集合：`network / manifest / integrity / unsupported / busy / save / backup / install`。

| 错误码 | 触发 |
| --- | --- |
| `network` | 断网、超时、连接失败、HTTP 403/429/5xx、打开官方页面失败 |
| `manifest` | 清单/发布信息校验失败：版本非稳定版、标签不符、包名不符、大小缺失、SHA-512 非法、404、缺少 `latest.yml`、解析失败、无已验证候选却请求下载 |
| `integrity` | 下载文件 SHA-512 与清单不一致或签名校验失败；候选作废，必须重新检查 |
| `unsupported` | 组件缺失、开发/非 Windows/未知安装身份、便携版尝试应用内下载或安装、非法 `openOfficialRelease` 类型 |
| `busy` | 当前状态不允许该操作（检查/下载/准备/安装中重复操作、无下载可取消、非 `downloaded` 状态安装等） |
| `save` / `backup` | 仅原样转发 `prepareInstall` 返回的 `errorCode` |
| `install` | 缺少 `prepareInstall`、准备超时/异常、准备未返回 `{ ok: true }`、安装器启动报错、安装已中止 |

## 3. 关键行为

- 更新源固定：`setFeedURL({ provider: 'github', owner: 'QGPHST', repo: 'wuthering-waves-axis', channel: 'latest' })`；强制 `autoDownload=false`、`autoInstallOnAppQuit=false`、`allowPrerelease=false`、`allowDowngrade=false`、`disableWebInstaller=true`、`forceDevUpdateConfig=false`。
- 不读取 `Settings.update.manifestUrl`、`WWAXIS_UPDATE_URL` 或任何外部 URL 作为更新源；旧设置字段保留但不参与检查/下载/安装。
- 启动检查默认关闭；开启后启动延迟 4000 ms 触发，成功检查后 24 小时内不重复；手动检查始终可用且不受开关/间隔限制；启动与手动检查共用同一去重 Promise。
- 检查只做检查不下载；下载后正常退出不会安装（`autoInstallOnAppQuit=false`）。
- 候选校验要求 `files` 只有一个条目且文件名为 `WWAxis-<version>-setup.exe`；任何外部 URL、路径跳转、便携包、其他 exe、多个条目、`path`/`sha512` 与 `files` 不一致均拒绝。
- 下载完成由引擎再次对返回文件做 SHA-512 校验；不一致进入 `integrity` 并清空候选、清理坏文件，必须重新检查。electron-updater 缓存复用前自身也会校验清单 SHA-512 与文件哈希。
- 取消：任务持有独立取消令牌与任务编号；取消后进度/取消/完成/失败事件均不会覆盖新任务；旧任务未收尾时新下载等待其收尾再启动；取消后保留候选可直接重试。
- 安装：`prepareInstall({ version })` 默认超时 30000 ms；仅返回 `{ ok: true }` 才进入 `installing` 并调用 `updater.quitAndInstall(true, true)`（NSIS `--updated /S --force-run`，静默升级后由安装器重启一次）。失败回到 `downloaded` 并保留候选与 `canInstall: true`。
- 安装器启动报错（同步抛出、返回 `false` 或 updater 异步 `error` 事件）会回到 `downloaded`、`errorCode: 'install'`、解除候选锁定，并调用注入的 `onInstallError({ errorCode, error, version })`；主 Agent 可用它解除保存/编辑冻结，也可主动调用 `AutoUpdate.abortInstall({ errorCode, error })`。

## 4. 需要主 Agent 接线

### 4.1 `desktop/ipc/register-all.js` 注入准备回调

当前 `registerUpdateIpc(ctx)` 会读取 `ctx.prepareInstall` 与 `ctx.onUpdateInstallError` 并传入 `AutoUpdate.init`。在 `registerAllIpc` 的 `ctx` 中补充（U5 实现后）：

```js
prepareInstall: async ({ version }) => {
  // 1. 对主窗口发起带一次性请求标识的保存握手（核对窗口、版本、超时）
  // 2. 等待 saveDraftNow() 与稳定存储落盘；备份并重读校验
  // 3. 成功返回 { ok: true }；失败返回 { ok: false, errorCode: 'save'|'backup'|'install', error }
  return { ok: true };
},
onUpdateInstallError: ({ errorCode, error, version }) => {
  // 安装器启动报错 / abortInstall 时解除编辑冻结，恢复原版本可编辑状态
}
```

也可在装配后调用 `AutoUpdate.setPrepareInstall(fn)` / `AutoUpdate.setInstallErrorHandler(fn)` 后注入。未注入时安装返回 `{ ok: false, errorCode: 'install', error: '缺少安装前准备回调，无法安装更新' }`，不会调用安装器。

若主 Agent 自己的退出流程在 `prepareInstall` 返回 `{ ok: true }` 后失败，可调用 `require('./auto-update').abortInstall({ errorCode: 'install', error: '原因' })` 解除冻结并通知渲染层。

### 4.2 `desktop/main.js`

现有调用 `services.ensureAutoUpdate()` 与 `services.autoCheck()` 已安全：`update-ipc.js` 的 `autoCheck()` 现在委托 `AutoUpdate.startupCheck()`（官方源 + 24 小时节流 + 默认关闭），不再读取旧 JSON 清单。主 Agent 可保留两行调用，或合并为 `ensureAutoUpdate()` 内的启动调度；建议更新 `desktop/main.js` 第 76 行旧注释。若 `prepareInstall` 在 `registerAllIpc` 时已注入，`ensureAutoUpdate()` 会随 `init` 一并传入。

### 4.3 测试入口（主 Agent 修改 `tests/run-all.mjs` / `package.json`）

新增独立测试（当前可单独运行）：

- `tests/unit/update-engine.test.js`
- `tests/unit/update-engine-ipc.test.js`
- `tests/unit/update-engine-adapter.test.js`

建议在 `package.json` 增加对应 `test:unit:update-engine*` 脚本并加入 `tests/run-all.mjs` 的 `unitCode` 汇总。本次未修改这两个共享文件。

### 4.4 设置保存失败报告（U1）

`desktop/update/engine.js` 在 `markChecked()` / `configure()` 中调用 `Settings.patch` 并捕获异常，但当前 `desktop/settings.js` 的 `persist()` 内部吞掉写入失败且不返回结果；若需“桌面设置保存失败能被报告”，需主 Agent 在 `settings.js` 增加可区分的落盘结果并由 `configure()` 使用（本 Agent 未改 `settings.js`）。

## 5. 旧 IPC 保留范围

| 旧接口 | 保留行为 |
| --- | --- |
| `getUpdateConfig()` / `update:get-config` | 保留旧字段 `version / manifestUrl / envUrl / effectiveUrl / lastCheckAt / autoEnabled / auto`；`effectiveUrl` 固定为官方 Releases 页；`auto` 为完整快照 |
| `setUpdateConfig({ manifestUrl, autoEnabled })` / `update:set-config` | 仅应用 `autoEnabled`；`manifestUrl` 不写入、不用于联网或安装；返回 `{ ok: true, ...旧字段 }` |
| `checkUpdate(manifestUrl)` / `update:check` | 忽略传入 URL，调用官方 `AutoUpdate.check()`，返回旧结果形态（`url` 为官方 Releases 页）；发现新版时仍推送旧 `update:available` 事件 |
| `openUpdateUrl(url)` / `update:open` | 仅允许 `https://github.com/QGPHST/wuthering-waves-axis/releases...`（拒绝 http、其他仓库、凭据、`..`、javascript 等） |
| `onUpdateAvailable` | 仅为旧接口兼容保留；新界面应使用 `onAutoUpdateStatus` |

B 完成 U2 后可请主 Agent 评估删除旧通道；删除时需同步移除 `desktop/main-preload.js` 旧桥与 `update-ipc.js` 旧 handler，保持 `dom-contract` 通道成对。

## 6. 给 D / 主 Agent 的发布与身份约定

- 更新源：`build.publish` 指向 GitHub `owner: QGPHST`、`repo: wuthering-waves-axis`，正式标签 `vX.Y.Z`；正式包内需存在 electron-builder 生成的 `resources/app-update.yml`（含 `updaterCacheDirName`；下载时 electron-updater 读取它），并确认运行时包含 `electron-updater` 与 `builder-util-runtime`。
- `latest.yml` 必须包含：`version: X.Y.Z`、`path: WWAxis-X.Y.Z-setup.exe`、`sha512`（base64，88 字符以 `==` 结尾）、`releaseDate`、`files` 且只有一项 `{ url: WWAxis-X.Y.Z-setup.exe, sha512, size }`。禁止指向便携版。若未来增加多架构导致 `files` 多条目，需同步调整 `candidate.js` 的单一条目校验。
- 便携包名：`WWAxis-X.Y.Z-portable.exe`；安装包名：`WWAxis-X.Y.Z-setup.exe`。便携入口由 `openOfficialRelease('portable')` 在已验证候选时直接打开同标签 portable 下载地址，否则回退官方 Releases 页。
- 安装身份：NSIS 模板（`app-builder-lib` 26.x `multiUser.nsh` / `include/installer.nsh`）将 `InstallLocation` 写入 `SHELL_CONTEXT\Software\<APP_GUID>`，`APP_GUID = UUID.v5(appId, 50e065bc-3134-11e6-9bab-38c9862bdaf3)`；当前 `appId = com.wutheringwavestool.axis` 得到 `48aefec2-6db2-5bef-a9c0-e8adb5f955b7`，对应键：
  - `HKCU\Software\48aefec2-6db2-5bef-a9c0-e8adb5f955b7`
  - `HKLM\Software\48aefec2-6db2-5bef-a9c0-e8adb5f955b7`
  `desktop/update/identity.js` 比对 `InstallLocation` 规范化路径与 `path.dirname(process.execPath)`；若 D 在主 Agent 接入时改为自定义 `build.nsis.guid`，需同步修改 `desktop/update/constants.js` 的 `APP_GUID`。不使用 `Uninstall` 键或 `app-update.yml` 判断安装身份。
- 便携启动标记：electron-builder portable 注入 `PORTABLE_EXECUTABLE_DIR` / `PORTABLE_EXECUTABLE_FILE` / `PORTABLE_EXECUTABLE_APP_FILENAME`；存在任一即判定 `portable`。
- 安全提示：SHA-512 只能发现文件损坏/与清单不一致，不能独立证明发布者身份。当前未签名策略下仍依赖 HTTPS GitHub 与官方仓库控制；系统 SmartScreen 可能拦截，界面不要引导绕过系统保护。

## 7. 测试命令与真实结果

| 命令 | 结果 |
| --- | --- |
| `npm.cmd run test:unit:update` | 通过：`updater 单测: 67 通过 / 0 失败` |
| `node tests/unit/update-engine.test.js` | 通过：`应用内更新引擎单测: 178 项 · 通过 178 · 失败 0` |
| `node tests/unit/update-engine-ipc.test.js` | 通过：`更新 IPC 接线单测: 45 项 · 通过 45 · 失败 0` |
| `node tests/unit/update-engine-adapter.test.js` | 通过：`更新适配层单测: 17 项 · 通过 17 · 失败 0` |
| `npx eslint desktop/auto-update.js desktop/update desktop/ipc/update-ipc.js desktop/main-preload.js tests/unit/update-engine*.test.js` | 通过：exit 0，无告警 |
| `git diff --check -- desktop/auto-update.js desktop/ipc/update-ipc.js desktop/main-preload.js` | 通过：exit 0（仅 Git 的 LF/CRLF 提示） |
| `npm.cmd run test:unit:contract` | **部分失败（并行 Agent C）**：19 项通过 15、失败 4，全部为 `js/update-data.js` 未接入 `index.html` / 未装配 / `update-data:*` preload 入口未接；与更新相关的 `preload 调用的 IPC 通道都有主进程 handler`、`preload 监听的推送事件都有主进程发送方`、`主进程推送事件都有 preload 监听` 均通过 |
| `npm.cmd run test:unit:structure` | **部分失败（并行 Agent C）**：7 项通过 4、失败 3，分别为 `js/update-data.js 551/609`、`desktop/update-data/backup.js 591/629`、`js/update-data.js` 未被 `index.html` 引入；`desktop/update/*` 与本人修改文件均未出现在超限列表中 |
| `node tests/unit/dependency-graph.test.js` | **部分失败（并行 Agent C）**：4 项通过 3，失败项为 `desktop/update-data/*` 尚未从 `desktop/main.js` 到达（主 Agent 待接线）；相对 require 全部可解析、无循环依赖、IPC 不反向依赖 main |

失败证据说明：以上 contract / structure / dependency-graph 失败均来自并行 Agent C 的 `desktop/update-data/*` 与 `js/update-data.js`，按任务书“受并行改动影响的失败单独记录，不得冒充通过”，未修改、未删除他人文件。

## 8. 未验证范围与风险

- 未访问真实 GitHub Releases，未对真实仓库执行检查、下载、限流/404 实测；测试全部使用模拟 updater / 临时文件。
- 未使用真实 electron-updater 下载器跑完整网络下载、差分下载、取消流；仅按已安装的 `electron-updater 6.8.11` 源码核对 API（`setFeedURL` GitHub provider、`downloadUpdate(cancellationToken)`、`update-cancelled`、`error`、`quitAndInstall(isSilent, isForceRunAfter)`）。
- 未打包、未安装、未运行真实 NSIS / portable / 静默 `--updated /S --force-run` 升级与注册表身份实测；H2 需在隔离环境验证 `InstallLocation` 键、真实安装目录匹配与静默重启一次。
- 未验证真实便携版 stub 的环境变量标记；便携版判定基于 electron-builder portable 约定。
- 未接入真实 `prepareInstall`（U5 主 Agent），当前安装入口在缺少回调时按设计拒绝。
- SHA-512 仅证明内容与清单一致，不证明发布者身份；未签名构建仍存在 SmartScreen 提示与中间人/仓库被篡改的信任边界风险。
- 未跑 Electron 端到端界面测试（B 负责 U2）；未改 `index.html` 与 B 的界面。

## 9. 文件级回退办法

1. 删除新增：`desktop/update/` 整个目录、`tests/unit/update-engine.test.js`、`tests/unit/update-engine-ipc.test.js`、`tests/unit/update-engine-adapter.test.js`、本交接文件。
2. `desktop/auto-update.js`：本文件任务前与 HEAD 一致，可 `git checkout -- desktop/auto-update.js`（仅回退该文件；未执行）。
3. `desktop/ipc/update-ipc.js` 与 `desktop/main-preload.js`：两者任务前已有其他 1.1.0 改动，**不要整文件 checkout**；按以下内容手工撤销：
   - `update-ipc.js`：恢复原 `AutoUpdate.init({ send })` 与旧 `update:auto-*` 返回，移除 `Constants` 引用、`update:auto-cancel`、`update:open-official`、旧接口官方源 shim。
   - `main-preload.js`：移除 `subscribeAutoUpdate` 及 `autoUpdateListeners` / `autoUpdateBound`，恢复 `onAutoUpdateStatus` 直接 `ipcRenderer.on`，移除 `cancelAutoUpdate` / `openOfficialRelease`，保留原有其他桥接（`onOverlayScale`、窗口控制等）。
4. 回退后运行 `npm.cmd run test:unit:update`、`node tests/unit/updater.test.js` 与 `npm.cmd run test:unit:contract` 确认恢复到任务前状态（注意并行 Agent C 的失败仍可能存在）。
