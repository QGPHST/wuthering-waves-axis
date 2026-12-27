# Agent A · U1 官方更新检查与 U3 下载

你负责 WWAxis 1.1.0 的 U1、U3。请在当前仓库实际实现并测试。先读 [执行方案](README.md) 全文，遵守其中的接口、文件归属与交接要求。当前只做本地开发，不打包、不发布、不使用真实用户数据。

## 允许修改

`desktop/auto-update.js`、`desktop/updater.js`、`desktop/ipc/update-ipc.js`、`desktop/main-preload.js` 中的更新接口，按需新增 `desktop/update/` 模块，`tests/unit/updater.test.js`、`tests/unit/update-engine*.test.js` 及 `docs/1.1.0/updates/Agent-A-handoff.md`。只读启动流程、设置、托盘及本地安装的 electron-updater 6.8.11 实现。不要改 B 的界面、C 的存档、构建配置或启动入口。

## 要做的事

1. 正式更新源固定为 GitHub 的 QGPHST/wuthering-waves-axis，使用 electron-updater 的 GitHub provider 和稳定频道。统一手动检查与启动检查，去重并避免旧 JSON 清单触发第二次联网。启动检查默认关闭，手动检查和用户主动下载不受该开关限制。不得把用户输入、环境变量、外部 URL 或旧 manifestUrl 直接用于正式安装。兼容旧设置，不破坏原版本比较单测。
2. 识别正式 NSIS 安装、便携、开发和未知构建。`app.isPackaged` 不能单独证明已安装。识别便携环境，和 D 约定安装身份依据，缺证据时只允许手动访问官方发布页。便携版定位同一版本 portable.exe，禁止触发 NSIS。组件缺失、离线、限流或解析失败要能继续使用应用。
3. 按方案实现完整快照、取消及官方链接接口。只接受可信主窗口的更新操作，沿用现有 IPC 来源校验。主进程内部保存候选，校验稳定版版本号、标签、仓库、安装包名、清单大小和 SHA-512。校验失败禁止执行。检查更新时不下载，下载后退出不安装。取消、重试、重复点击、旧任务迟到回调与窗口重开都可预测。
4. 为 `AutoUpdate.init` 增加由主进程注入的 `prepareInstall({ version })`。只有当前候选已校验、用户明确要求安装且准备结果为 `{ ok: true }` 时才能走安装入口。缺失、超时、异常、失败一律停止。准备期间锁定本次候选，安装器启动报错须让主 Agent 能解除冻结。交接写明回调接线和恢复方式。禁止把真实安装器用于单测。
5. 与 B 对齐界面字段，与 D 对齐发布文件和安装身份。记录旧 `checkUpdate`、`openUpdateUrl` 的保留范围，杜绝旧 IPC 绕过官方源约束。

## 验收与交付

使用可注入的模拟 provider、下载器、时钟及安装替身。覆盖启动开关、24 小时去重、手动检查、预发布过滤、同版本、降级、异常来源、404、断网、取消、重试、哈希不符、便携版、无准备回调、准备失败和重复安装。断言失败路径安装调用为零，成功路径只调用一次。

执行 `npm.cmd run test:unit:update`、新增单测、`npm.cmd run test:unit:contract`、`npm.cmd run test:unit:structure` 以及改动范围 ESLint。交接给主 Agent，列出 B 可使用的快照样例、D 需要的构建配置，以及主程序启动入口需要替换的调用。未验证的实际升级明确标注。
