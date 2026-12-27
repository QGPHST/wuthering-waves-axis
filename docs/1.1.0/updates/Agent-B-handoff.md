# Agent B 交接 · U2 设置页应用更新

**范围**：WWAxis 1.1.0 设置 →「应用更新」分区（U2）。按 A 的公共快照/操作接口用模拟 `wwDesktop` 开发，实现检查、版本信息、纯文本更新日志、下载进度、取消/重试、稍后、重启更新、确认弹窗、错误反馈、便携版/不支持环境说明，以及中英文、浅深主题、窄窗适配。版本保持 `1.1.0`，未打包、未提交、未推送、未发布，未读取真实存档或用户数据。

## 1. 修改文件

| 文件 | 改动 |
| --- | --- |
| `index.html` | 应用更新分区重写为「应用更新」；移除 `update-url` 输入框与旧按钮/旧提示；新增进度条、错误框、候选卡片、稍后/取消/重试/便携入口等节点；引入 `css/app-update.css` |
| `css/app-update.css` | 新增应用更新分区样式：沿用主题令牌、紧凑信息栏、固定高度可滚动说明、进度条、错误提示、窄窗与英文排版适配 |
| `js/app-update.js` | 重写为快照驱动 UI：状态/模式视图模型、纯文本渲染、检查/下载/取消/安装确认/稍后/官方入口、启动开关、重开读快照防迟到覆盖、中英文重渲染；导出 `__internals` 供单测 |
| `js/app-shell.js` | `cacheEls` 替换为应用更新新节点；移除旧 `onUpdateAvailable` 全局轻提示监听 |
| `js/app-settings.js` | 移除 `noteUpdateAvailable` 导出；`refreshAboutVersion` 优先读取 `getAutoUpdate()` 快照版本，缺失时兼容回退 `getUpdateConfig()`；更新分区注释 |
| `data/i18n-en.js` | 在 `I18N_EN_UI` 追加应用更新静态与动态文案英文翻译（含确认弹窗、错误码文案、备份/保存/录制/安装提示） |
| `tests/unit/update-ui.test.js` | 新增 57 项纯逻辑单测（格式化、快照归一化、状态/按钮矩阵、错误提示、英文覆盖、静态文案翻译） |
| `tests/e2e/update-settings.test.js` | 新增 48 项真实 Electron 交互测试（模拟 `wwDesktop`、临时 userData、13 张代表截图） |
| `docs/1.1.0/updates/ui/*.png` | 新增 13 张 820×560 / 1180×760 中英文浅深主题代表截图 |

未改：`tests/e2e/main-window.test.js`、`desktop/*`、`package.json`、`tests/run-all.mjs`、`data/i18n-en-base.js`、`js/update-data.js`。

## 2. 与 A 的接口对齐及差异处理

严格使用 A 的 12 字段快照与操作结果，未自行下载、执行或接收 URL/可执行路径：

- 快照归一化 `normalizeSnapshot` 兼容旧接口部分字段（例如主窗口测试替身返回的 `{ available:false, enabled:false }`）：缺失 `mode/state/version` 时回退 `unsupported/unavailable`，不抛错。
- `available` 表示更新组件可用；有新版以 `state === 'available'` 判断。
- `getAutoUpdate()` / `onAutoUpdateStatus(cb)`：重开设置先读快照；`loadSeq` 与 `eventSeq` 双重校验，读取期间收到新推送事件则丢弃迟到的读取结果。监听注册由 `bridgeBound` 保证一次（A 的 preload 已保证底层 `ipcRenderer.on` 一次）。
- `setAutoUpdate({ autoEnabled })`：只提交开关；若返回完整快照且期间无更新事件则应用，否则以推送事件为准；失败回滚勾选状态。
- `checkAutoUpdate()` / `downloadAutoUpdate()` / `cancelAutoUpdate()` / `installAutoUpdate()` / `openOfficialRelease(kind)`：只读 `{ ok, errorCode?, error? }`，状态以快照为准。`downloadAutoUpdate()` 开始即返回，进度/完成/失败由快照事件驱动。
- 安装：仅 `mode === 'installed' && state === 'downloaded' && canInstall === true` 显示「重启并更新」；点击后先走 `AppShell.confirmDialog` 确认，确认前 `installAutoUpdate` 调用数为 0；`confirmOpen` / `installBusy` 防双击；弹窗打开期间若快照离开 `downloaded` 则放弃安装。
- 「已保存并备份」只在 `installAutoUpdate()` 返回 `{ ok: true }` 后才显示；`preparing` 与等待结果前仅显示「正在保存… / 正在准备并启动安装…」，不声称已备份。准备失败（`state: downloaded` + `errorCode: save / backup / install / busy`）保留重试按钮并显示可执行提示。
- 取消：`cancelled` 保留候选，按钮变为「重试下载」；`integrity` 错误无候选，仅提供「重试检查」与官方发布页。
- `openOfficialRelease('portable')` 用于便携版「下载便携版」按钮；便携版永不显示应用内下载/安装按钮；`release` 用于「打开 GitHub Releases」及网络异常回退。
- 旧 `getUpdateConfig` 仅在关于页 `getAutoUpdate()` 无 `version` 时兼容回退（保证 `tests/e2e/main-window.test.js` 关于页断言不变）；界面不再有更新清单地址输入，也不调用 `checkUpdate` / `openUpdateUrl` / `setUpdateConfig`。

### 错误码 → 用户提示（B 本地化）

| 错误码 | 提示要点 |
| --- | --- |
| `network` | 网络异常，无法连接更新源；检查网络重试或打开 GitHub Releases；保留候选时可重试下载 |
| `manifest` | 更新信息校验失败，未下载/安装；重新检查或手动下载 |
| `integrity` | 完整性校验失败，已丢弃下载；必须重新检查，禁止直接重试下载 |
| `unsupported` | 当前环境不支持应用内更新，前往 GitHub Releases 手动下载 |
| `busy` | 一般：结束跟练或录制后再试；错误详情含「录制 / record」时提示先结束录制 |
| `save` | 保存草稿和队伍轴失败，未安装；先手动保存并确认磁盘可写后重试 |
| `backup` | 备份校验失败，未安装；检查磁盘空间与目录权限后重试，当前版本可继续使用 |
| `install` | 安装前准备或安装器启动失败，未安装；可重试或前往 GitHub Releases |

## 3. 界面与状态行为

- 分区：`<h3>应用更新</h3>`，紧凑展示当前版本、更新渠道「正式版 · GitHub Releases」、上次成功检查时间、「打开 GitHub Releases」按钮、`#set-auto-update` 启动检查开关（默认关闭，开启后至多每 24 小时成功检查一次）、`#update-check` 手动检查按钮；默认打开设置不触发检查/下载。
- 候选卡片：目标版本、正式版与发布日期、大小、固定高度（≤168px，窄窗 ≤148px）可滚动纯文本说明、进度区、错误框、操作按钮。说明通过 `textContent` 写入，远端 HTML/脚本只显示为文本，不执行链接。
- 状态与按钮：
  - `available`：安装版显示「下载更新」「稍后」；便携版显示「下载便携版」「稍后」。
  - `progress`：进度条（`role="progressbar"`，已知百分比设 `aria-valuenow`，未知时 indeterminate 且不显示伪造百分比）、百分比 / 字节 / 可用时速度；仅显示「取消下载」。
  - `cancelled` / 下载 `error`（保留候选）：「重试下载」「稍后」。
  - `downloaded`：「重启并更新」「稍后」；说明重启前会保存草稿与队伍轴并完成备份（未声称已备份）。
  - `preparing` / `installing`：禁用检查/开关/发布页，隐藏操作按钮；`installing` 仅在收到成功结果后显示「已保存并备份，正在重启并安装新版本…」。
  - `error`（无候选）：显示错误框与「重试检查」；`integrity` 禁止直接下载。
  - `unavailable`：组件缺失 / 开发模式 / 未知安装身份分别给出说明，保留官方发布页；浏览器模式说明不联网检查并隐藏不可用按钮。
- 「稍后」只隐藏当前版本提示，不调用任何 IPC；重新打开设置会再次读取快照并显示候选/待重启操作。
- 可访问性：`#update-status` 为 `role="status" aria-live="polite"`；进度条带 `aria-valuetext`；更新说明 `tabindex="0"`、`role="region"`、`aria-label`；确认弹窗沿用现有 `AppDialogs`（焦点默认落在确认按钮，Esc 取消）。

## 4. 测试命令与真实结果

| 命令 | 结果 |
| --- | --- |
| `node tests/unit/update-ui.test.js` | 通过：`应用更新界面视图单测: 57 项 · 通过 57 · 失败 0` |
| `npx eslint js/app-update.js js/app-settings.js js/app-shell.js tests/unit/update-ui.test.js tests/e2e/update-settings.test.js` | 通过：exit 0 |
| `.\node_modules\.bin\electron.cmd tests/e2e/update-settings.test.js` | 通过：`设置页应用更新集成测试: 48 项 · 通过 48 · 失败 0`（无页面脚本错误） |
| `UPDATE_UI_SCREENSHOT_DIR=docs/1.1.0/updates/ui .\node_modules\.bin\electron.cmd tests/e2e/update-settings.test.js` | 通过 48/48，并生成 13 张 PNG；已核对尺寸：1180×760 / 820×560 |
| `node tests/unit/i18n-packs.test.js` | 通过：49 项 / 0 失败 |
| `node tests/unit/i18n-dom.test.js` | 通过：48 项 / 0 失败 |
| `git diff --check -- index.html js/app-update.js js/app-settings.js js/app-shell.js data/i18n-en.js css/app-update.css` | 通过：exit 0（仅 Git LF/CRLF 提示） |
| `npm.cmd run test:unit:contract` | **部分失败（并行 Agent C）**：19 项通过 15、失败 4，全部为 `js/update-data.js` 未接入 `index.html` / 未装配 / `update-data:*` preload 入口未接；更新相关检查全部通过：`cacheEls 键覆盖所有 els.xxx 访问`、`preload 调用的 IPC 通道都有主进程 handler`、`preload 监听的推送事件都有主进程发送方`、`主进程推送事件都有 preload 监听` |
| `npm.cmd run test:unit:structure` | **部分失败（并行 Agent C）**：7 项通过 6、失败 1，仅 `js/ 全部被 index.html 引入 → js/update-data.js`；单文件规模预算全部通过（`js/app-update.js` 有效 490 / 原始 537，`js/app-settings.js` 476/576，`js/app-shell.js` 457/574） |
| `npm.cmd run test:e2e:main` | **191 / 192 通过，1 项预期失败待主 Agent 改测试**：`设置页模块顺序与标题一致` 期望末尾 `'版本检查'`，实际为 `'应用更新'`（`tests/e2e/main-window.test.js:1250`）。其余 191 项通过（含关于页版本号、自动更新开关存在、旧窗口/设置/角色等回归）。 |

### 失败证据与归属

1. `tests/e2e/main-window.test.js:1250`：
   `["悬浮窗","主题","图形 / 性能","数据","键位","窗口行为","语言 / Language","播放与跟随","版本检查"]` → 实际末尾 `"应用更新"`。按任务书保持该测试不动，请主 Agent 将期望的 `'版本检查'` 改为 `'应用更新'`（单行改动）。
2. `test:unit:contract` / `test:unit:structure` 的失败均来自并行 Agent C 的 `js/update-data.js` 与 `desktop/update-data/*` 尚未由主 Agent 统一接入 `index.html` / preload / `main.js`；B 未修改、未删除他人文件，也未在 `index.html` 中加入 C 的脚本引用（按方案由主 Agent 在 B 交接后协调追加）。

## 5. 代表截图索引（`docs/1.1.0/updates/ui/`）

| 文件 | 尺寸 / 语言 / 主题 | 场景 |
| --- | --- | --- |
| `update-1180x760-zh-light-available.png` | 1180×760 / 中文 / 浅色 | 可更新（版本、说明、大小、下载/稍后） |
| `update-1180x760-en-dark-available.png` | 1180×760 / 英文 / 深色 | 可更新 |
| `update-820x560-zh-light-available.png` | 820×560 / 中文 / 浅色 | 窄窗可更新 |
| `update-820x560-en-dark-available.png` | 820×560 / 英文 / 深色 | 窄窗英文可更新 |
| `update-1180x760-zh-light-progress.png` | 1180×760 / 中文 / 浅色 | 下载中（42%、49.4 MB / 118 MB、5.0 MB/s、取消） |
| `update-820x560-en-light-progress.png` | 820×560 / 英文 / 浅色 | 窄窗下载中 |
| `update-1180x760-zh-light-downloaded.png` | 1180×760 / 中文 / 浅色 | 待重启（重启并更新 / 稍后、备份说明） |
| `update-1180x760-en-dark-downloaded.png` | 1180×760 / 英文 / 深色 | 待重启 |
| `update-1180x760-zh-light-error.png` | 1180×760 / 中文 / 浅色 | 下载断网错误（重试下载 / 稍后、详情） |
| `update-820x560-en-light-error.png` | 820×560 / 英文 / 浅色 | 窄窗英文网络错误 |
| `update-1180x760-zh-dark-backup-failure.png` | 1180×760 / 中文 / 深色 | 备份失败（未安装、可重试） |
| `update-1180x760-zh-light-portable.png` | 1180×760 / 中文 / 浅色 | 便携版仅官方便携下载入口 |
| `update-820x560-zh-light-long-notes.png` | 820×560 / 中文 / 浅色 | 超长说明在固定高度内滚动 |

截图在临时 userData + 模拟 `wwDesktop` 下真实 Electron `capturePage()` 生成；为便于审阅滚动到应用更新分区并清除了焦点环。

## 6. 主 Agent 接线与清理

1. **必须**：`tests/e2e/main-window.test.js:1250` 将 `'版本检查'` 改为 `'应用更新'`。
2. 将 `tests/unit/update-ui.test.js` 与 `tests/e2e/update-settings.test.js` 加入 `tests/run-all.mjs`（以及可选的 `package.json` 脚本，如 `test:unit:update-ui` / `test:e2e:update-settings`）。B 未改共享测试入口。
3. 与 Agent C 协调：在 `index.html` 中按 C 的交接追加 `js/update-data.js` 及桥接脚本引用（B 未加入）；之后统一复跑 `test:unit:contract` 与 `test:unit:structure`。
4. 可选清理：`data/i18n-en-base.js` 中旧更新文案（`版本检查 / 更新清单 / 打开下载页 / 自动更新 / 下载并安装` 等）已不再使用，但该文件不在 B 允许清单内，未删除。
5. U5 接入 `prepareInstall` 后无需改 B 界面：`installAutoUpdate()` 的结果与快照 `preparing / installing / downloaded + errorCode` 已覆盖准备成功、失败、保存/备份/录制中/安装器失败提示。

## 7. 未验证范围与风险

- 未与真实主进程更新引擎/electron-updater 联调，界面测试全部使用模拟 `wwDesktop` 与合成快照/发布说明；真实检查、下载、取消、安装与备份握手需在 U5 集成及 H2 隔离环境验证。
- 录制中提示依赖 A/主进程返回 `errorCode: 'busy'` 且错误详情含「录制 / record」；U5 保存握手若使用其它错误码或文案需同步确认。
- 未运行完整 `npm.cmd run verify`、全量 Electron 套件或混合 DPI 多屏实机测试；本次验证 820×560 / 1180×760、中英文、浅色/深色（薄雾/深夜）。
- 未做真实读屏软件测试；已通过 DOM 检查 `role=status`、`aria-live`、`progressbar`、`aria-valuenow/valuetext`、`aria-label` 与焦点。
- 截图中的发布说明、大小与版本号为合成数据；未访问真实 GitHub Releases。

## 8. 文件级回退办法

1. 删除新增：`css/app-update.css`、`tests/unit/update-ui.test.js`、`tests/e2e/update-settings.test.js`、`docs/1.1.0/updates/ui/`、本交接文件。
2. `js/app-update.js`：任务前与 HEAD 一致，可 `git checkout -- js/app-update.js`（未执行）。
3. `index.html`：仅撤销应用更新分区替换与 `<link rel="stylesheet" href="css/app-update.css">`，恢复旧「版本检查」分区（保留其他并行改动）。
4. `js/app-shell.js`：恢复旧更新缓存键（`updateUrl / updateOpen / updateStatus / updateAutoDownload / updateAutoInstall / updateAutoStatus`）与旧 `onUpdateAvailable` 监听块；保留其他 1.1.0 改动。
5. `js/app-settings.js`：恢复 `noteUpdateAvailable` 导出与旧 `refreshAboutVersion`（使用 `getUpdateConfig`）；保留其他改动。
6. `data/i18n-en.js`：删除本文件 `I18N_EN_UI` 末尾追加的应用更新相关词条；保留原有数据词条。
7. 回退后运行 `node tests/unit/update-ui.test.js`（需删除测试）、`npm.cmd run test:e2e:main` 与 `npm.cmd run test:unit:contract` 复核（并行 Agent C 的失败仍可能存在）。
