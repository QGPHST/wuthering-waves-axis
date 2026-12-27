# RC-6 · WWAxis 1.1.0 云端分享生产配置、GitHub 更新源与网络兼容性验收

- 验收分支：`rc1/1.1.0-local`
- 验收日期：2026-12-28（北京时间；北京时间口径）
- 验收方式：只读代码/配置核查 + 复用 S7–S10 证据 + 本地合成数据复验 + **1 次**最小公网只读请求
- 结论：**有条件可用**。云端分享生产配置符合要求，当前单一出口下服务可用；GitHub 正式更新源当前 latest 为 1.0.3，1.1.0 发布前官方清单不存在（不会降级、不会虚构新版本）；跨运营商/跨地区可用性、真实下载安装链路、发布后自动更新链路**未覆盖**。

> 本报告不包含正式服务地址、完整分享码、`RATE_SALT`、账户信息或云数据库真实内容。
> 本轮未清空数据库、未修改任何正式云配置、未创建 Release/标签、未触发发布工作流。

---

## 一、范围与证据来源

| 类型 | 来源 | 用途 |
| --- | --- | --- |
| 云端部署与公网接口 | `docs/1.1.0/cloud-share/S7-handoff.md`、`S7-evidence.json` | 免费空间、函数、数据库权限、首轮公网 201/200 与错误码 |
| 双客户端/双机 | `S8-handoff.md`、`S9-handoff.md`、`S9-evidence.json` | 隐私二次确认、跨进程/跨机往返、离线回退 |
| 生产配置与清理 | `S10-handoff.md` | 随机盐、限频配置、正式构建、清理触发、续期 |
| 客户端配置代码 | `desktop/cloud-share/`、`desktop/ipc/cloud-share-ipc.js`、`js/app-cloud-share.js` | 固定源、HTTPS、重定向、体积、超时、回退、隐私 |
| 构建与发布 | `tools/cloud-share-build.cjs`、`.github/workflows/release.yml`、`docs/1.1.0/updates/release.candidate.yml` | 注入路径、失败路径、变量作用域、凭据边界 |
| 更新引擎 | `desktop/update/`、`desktop/updater.js`、`tests/unit/update-*.test.js` | 官方源、版本比较、预发布过滤、安装形态、校验、进度与错误 |
| 本轮公网探测 | 1 次 `GET` 不存在的合成码 | 可用性、耗时、错误类型、重定向 |

**本轮新增公网写入：0 条。** 唯一公网请求返回 404，未创建分享记录，因此无需登记清理。

---

## 二、云端生产配置验收

### 2.1 固定源与构建注入

| 检查项 | 方法与结果 | 状态 |
| --- | --- | --- |
| 源码默认离线 | `package.json` 无 `wwaxisCloudOrigin` 字段；加载 `desktop/cloud-share/protocol.js` 后 `PRODUCTION_BASE_URL === ''` | 通过 |
| 正式构建注入 | `tools/cloud-share-build.cjs` 仅在构建进程读取 `WWAXIS_CLOUD_ORIGIN`（CI）或本机 `~/.wwaxis-build/cloud-origin.txt`（非 CI），经 `approvedOrigin()` 校验后写入 `extraMetadata` | 通过 |
| 地址摘要匹配核准配置 | 本机核准源 SHA-256 与 `protocol.js` 内置常量一致（摘要 `380e6d06…f326`，S10 记录的 Actions 变量同源） | 通过 |
| 非法地址拒绝 | `approvedOrigin()` 拒绝明文 HTTP、带路径、带查询、带凭据的地址；本地实测均返回空 | 通过 |
| 构建失败即失败 | 恶意环境变量 → 抛错；CI 且缺少变量/本机文件 → 抛错；均不会产出“无源”正式包 | 通过 |
| 注入结果可复验 | 使用核准源调用构建配置，`extraMetadata.wwaxisCloudOrigin` 摘要与核准摘要一致 | 通过 |
| S10 正式包 | S10 记录：目录包 `app.asar` 1666 项、SHA-256 `93E6…6A31`，归档模块直连公网创建 941 ms / 查询 355 ms，内容逐字节一致；本机仅保留 `dist/s10-validation/verify*.log`，正式目录包未保留 | 以 S10 记录为准 |

### 2.2 运行时不可被改写

| 检查项 | 结果 | 状态 |
| --- | --- | --- |
| 运行时环境变量不能改目标 | `desktop/cloud-share/` 无任何 `process.env` 读取；设置环境变量后重新加载，`PRODUCTION_BASE_URL` 仍为空（源码）/固定值（正式包） | 通过 |
| 渲染进程不能指定远端地址 | `cloud-share-ipc.js` 只接受 `payload` / `code`，且仅允许主窗口顶层 frame；无 URL、header、凭据参数 | 通过 |
| 测试注入不进入产品路径 | `service.js` 的 `options.baseUrl` 仅由单测/验收脚本传入；`register-all.js` 的装配参数仅在 `app.isPackaged === false` 生效（S8 记录） | 通过 |
| 明文地址不在仓库 | 以本机核准源全量扫描仓库源码/文档/CI（排除 `node_modules`、`dist`、`.git`、`coverage`）：命中 **0** 个文件 | 通过 |

### 2.3 传输与协议防护

| 检查项 | 实现 / 实测 | 状态 |
| --- | --- | --- |
| HTTPS 限制 | `normalizeBaseUrl()` 仅接受 `https://host[:port]`；`transport.js` 二次校验协议与凭据；非法地址不发请求 | 通过 |
| 禁止重定向 | 传输层不跟随 3xx；`service.js` 只接受明确 201/200，其余一律 `BAD_RESPONSE`；本轮公网探测无 `Location` 头 | 通过 |
| 响应体积上限 | 请求体 128 KiB、响应体 132 KiB；超限立即销毁响应与请求并返回 `BAD_RESPONSE`/`TOO_LARGE` | 通过 |
| 超时 | 单次请求总超时 10 s（覆盖 DNS/连接/读取）；服务层再兜一层 10 s deadline | 通过 |
| 状态码与错误映射 | 400/404/413/429/503 → `INVALID/NOT_FOUND/TOO_LARGE/RATE_LIMITED/UNAVAILABLE`；`Retry-After` 仅接受秒数并封顶 3600 s | 通过 |
| 响应结构校验 | 严格 UTC ISO 时间、6 位码字母表、严格 Base64、v3 双段 payload 校验；不合法一律拒绝 | 通过 |
| 不泄露内部信息 | 未知异常统一映射为 `NETWORK`；不记录轴内容、分享码或请求细节 | 通过 |

### 2.4 回退、隐私与旧本机码

| 检查项 | 结果 | 状态 |
| --- | --- | --- |
| 未配置时回退 | 未配置/状态读取失败时显示“云端不可用”，保留离线链接与 `.wwaxis` 文件入口，云端请求为 0 | 通过 |
| 网络/超时/限流回退 | `NETWORK/TIMEOUT/UNAVAILABLE/BAD_RESPONSE/RATE_LIMITED` 均可重试，并提示离线链接/文件替代；429 显示倒计时且不自动重发 | 通过 |
| 隐私告知 | 上传前提示：整条轴内容（队伍、步骤、键位、批注、条件、变量）、第三方云服务保存 30 天、任何持码者可读、勿上传敏感信息、可改用离线链接/文件 | 通过 |
| 二次确认 | 点击上传先进入“确认上传当前轴？”页，展示队伍与两段步数，确认前不发起请求；取消保持未上传 | 通过 |
| 旧本机码仍可用 | 本机后端 `/api/shares` 创建/查询保留；UI 维持独立“旧本机码（仅原后端）”入口，明确不能跨设备、不能当云端码；离线时明确提示且不回退云端 | 通过 |

---

## 三、公网实测矩阵

> 全部为**同一台宿主机、同一网络出口**。S9 的 Win11 虚拟机与宿主机共享 NAT，**不构成两个独立运营商**。下表不得解读为全国或跨运营商可用性。

| 轮次 | 网络出口 | 操作 | 结果 | 耗时 | 错误类型 / 恢复 |
| --- | --- | --- | --- | --- | --- |
| S7 | 中国大陆单出口（宿主机） | 创建 basic / long-200 / 模态样本 | 201 | 412 / 328 / 243 ms | — |
| S7 | 同上 | 查询上述样本 | 200，payload 字节一致 | 590 / 339 / 291 ms | — |
| S7 | 同上 | 非法 payload / JSON / 324,897 B / 未知码 / 非法字符码 / 超限创建 | 400 / 400 / 413 / 404 / 404 / 429 | 328–543 ms | 业务错误；429 `Retry-After: 56` |
| S7 | 同上 | Electron 主进程直连 | 201 / 200 | 669 / 253 ms | payload 一致 |
| S9 | 同一 NAT（宿主机 ⇄ Win11 VM） | 创建/首次查询/再查 | 201 / 200 / 200 | 933 / 993 / 540 ms | 两次 payload 与样本逐字节一致 |
| S9 | 同上（反向） | 创建/首次查询/再查 | 201 / 200 / 200 | 588 / 488 / 441 ms | 同上；断网模拟另走离线，零云端请求 |
| S10 | 同上（正式目录包归档模块） | 创建/查询 | 201 / 200 | 941 / 355 ms | 内容逐字节一致 |
| RC-6（本轮） | 同上 | `GET` 不存在的合成码 ×1 | 404，`application/json; charset=utf-8`，无 `Location` | 1098 ms | `NOT_FOUND`；未写入、无需清理 |

**运营商覆盖**：电信 / 移动 / 联通 / 手机热点 / 家庭宽带 / 校园网络均**未获得**可用测试网络，未验证。当前只有单一出口结果。

---

## 四、免费空间维护检查

| 项目 | 记录 | 本次复核方式 |
| --- | --- | --- |
| 当前套餐 | 支付宝云免费版（包月套餐），空间 `wwaxis-share` | S7/S10 记录 |
| 创建 / 实际到期 | 创建 2026-12-27 20:26:43；到期 **2027-01-27 23:59:59**（北京时间） | S7/S10 记录；本轮未登录控制台 |
| 免费续期 | 到期前 15 天开放，需**手动**续期；仅选择 0 元免费续期 | S10 记录 + DCloud 计费说明 |
| 定时清理 | `shareCleanup` 每 6 小时第 17 分执行（`0 17 */6 * * *`）；S10 曾临时改 1 分钟验证真实触发（23:43:00.777，清理 12 条过期），随后恢复并核对触发器/入口/限频 | S10 记录 + 云函数 `package.json` |
| 云端权限 | `shares`、`rate_limits` 两表 permission 全 `false`（客户端不可直读直写）；`shares.code`、`rate_limits.key` 唯一索引 | S7/S10 记录 + 仓库 schema/README |
| 生产盐 | 32 字节随机值十六进制，存于受保护 `rate_limits` 配置行；控制台环境变量未设置；缺失时**拒绝服务，不回退开发盐**；轮换需重新部署清缓存 | S10 记录 + `lib/limits.js`（只读代码，未读取盐值） |
| 默认域名风险 | 支付宝云默认域名使用所有空间共享限流池，面向体验测试；存在额外限流风险 | S10 记录 + DCloud 官方说明 |
| 免费额度 | 1.5 万次函数调用/月、1.00 GB 出网、62 万 RU、31 万 WU 等 | S7-evidence 起始值；本轮未读取当前用量 |

### 维护日历（建议）

| 日期 | 动作 | 说明 |
| --- | --- | --- |
| 2027-01-13 起 | 登录 uniCloud 控制台核对空间状态与到期日 | 到期前 15 天开放续期；仅执行 0 元免费续期 |
| 2027-01-13 ~ 2027-01-27 | 完成本月续期并回读新到期日 | 未续期可能在存量分享（30 天 TTL）到期前停服 |
| 每月同一天 | 重复续期并核对到期日顺延 | 免费包月需每月手动操作 |
| 每次发布后 | 抽查 `shareCleanup` 最近执行时间与过期清理量 | 不读取分享正文 |
| 更换域名/轮换盐时 | 同步更新核准摘要、构建变量、测试与客户端；重新部署清实例缓存 | 只改构建变量不会改变已发出客户端 |

**禁止项执行情况**：未充值、未新购空间、未开启超限按量、未修改套餐、未更换域名、未删除生产云函数；未读取或导出盐值。

---

## 五、GitHub 正式更新源验收

### 5.1 线上只读事实（2026-12-28）

| 项目 | 结果 |
| --- | --- |
| Latest Release | `v1.0.3`，`draft=false`，`prerelease=false`，发布于 2026-12-19T15:07:05Z |
| Releases API | 仅 1 条正式 Release；**不存在 v1.1.0 / v1.1.1**，无测试 Release |
| 1.0.3 资产 | `WWAxis-1.0.3-portable.exe`、`WWAxis-1.0.3-setup.exe`、`WWAxis-1.0.3-source.zip` |
| `latest.yml`（1.0.3） | **404，不存在** |
| `setup.exe.blockmap`（1.0.3） | **404，不存在** |

> 1.0.3 是更新引擎接入前的旧发布，未包含 `latest.yml`/blockmap。1.1.0 发布前，官方更新提供器无法从 1.0.3 取得可比较清单，手动检查会落到 `manifest` 类错误；这是**发布前预期状态**，不会产生降级或虚构新版本。1.1.0 起由新工作流生成 `latest.yml`。

### 5.2 代码与合成数据验证

| 检查项 | 结果 | 状态 |
| --- | --- | --- |
| 官方更新提供器 | `engine.applyFeed()` 固定 `provider=github, owner=QGPHST, repo=wuthering-waves-axis, channel=latest`；`autoDownload/autoInstallOnAppQuit=false`，`allowPrerelease/allowDowngrade=false`，关闭 web installer | 通过 |
| 升级版本比较 | 合成：远端 1.0.3（低于当前 1.1.0）→ `none/not-newer`；远端 1.1.0 → `none`；远端 1.1.1 → `available` | 通过 |
| 正式/预发布过滤 | 远端 `1.1.1-beta.1`、`1.1.1+build.5` → `none/prerelease`，不提示 | 通过 |
| 安装版/便携版识别 | 开发环境、非 Windows、`PORTABLE_EXECUTABLE_*`、注册表 `InstallLocation` 不匹配均不进入自安装；便携版只提供官方便携 EXE 下载入口 | 通过 |
| `latest.yml` 命名与字段 | 产物校验器强制 `version/files/path/sha512/releaseDate` 等白名单字段；`files` 必须且只能 1 项，必须是 `WWAxis-<version>-setup.exe`，禁止指向便携版；顶层与 `files[0]` 的 SHA-512 必须一致 | 通过 |
| NSIS 安装器文件名 | `WWAxis-${version}-setup.exe`（`nsis.artifactName`）；便携版 `WWAxis-${version}-portable.exe` | 通过 |
| blockmap | 发布工作流上传并要求 `WWAxis-<version>-setup.exe.blockmap`；产物校验器复核存在性 | 通过（1.1.0 发布后生效） |
| SHA-512 | `candidate.js` 校验 Base64 格式；下载完成后 `verify.js` 对文件重算 SHA-512，失败删除文件并置 `integrity` 错误；候选页只固定官方下载路径 | 通过 |
| 下载进度与错误映射 | 进度归一化 `percent/transferred/total/bytesPerSecond`，缺失显示未知；错误码统一 `network/manifest/integrity/unsupported/busy/save/backup/install` | 通过 |
| 网络失败 / 超时 / 重试 | 检查/下载失败映射为 `network` 或 `manifest`，不自动重试、不自动降级；用户可手动重试，下载可取消；自动检查 24h 节流、手动检查不受限 | 通过（设计如此） |

> 应用层**没有自定义超时/退避/重试**，依赖 `electron-updater` 默认网络行为；长时间无响应时用户可取消或重试。见风险 R-5。

### 5.3 发布后必须单独验证（不计入本轮）

1. GitHub 上出现 `v1.1.0` 正式 Release，`draft=false`、`prerelease=false`、`make_latest=true`。
2. 资产恰为 5 个：`setup.exe`、`setup.exe.blockmap`、`portable.exe`、`source.zip`、`latest.yml`，且 `latest.yml` 指向 setup、SHA-512 与大小匹配。
3. 干净虚拟机：1.0.3 → 1.1.0 手动覆盖安装（首批过渡）；1.1.0 → 后续新版本经应用内检查、下载、校验、重启安装全链路（RC-8 先做本地测试源，正式源在发布后抽查）。
4. 同版本、降级、预发布、便携版、未知构建均不得安装；取消/稍后/托盘关闭不得触发安装。
5. 正式源的网络失败、超时、断网重试与恢复路径。

---

## 六、GitHub Actions 配置检查

| 检查项 | 结果 | 状态 |
| --- | --- | --- |
| `release.yml` 与审核稿一致 | `.github/workflows/release.yml` 与 `docs/1.1.0/updates/release.candidate.yml` SHA-256 完全相同（`64E037A4…142A`） | 通过 |
| 变量只传构建阶段 | `WWAXIS_CLOUD_ORIGIN` 仅出现在 `build` 任务的环境变量；`verify`/`test`/`publish` 均未注入 | 通过 |
| 正式配置失败时构建失败 | 构建配置在缺失/摘要不匹配时抛错；本地实测恶意值、CI 空值均失败 | 通过 |
| 发布凭据不暴露给构建脚本 | 工作流默认 `permissions: contents: read`；`GITHUB_TOKEN` 只在 `publish` 任务使用；`publish` 中 `npm ci --ignore-scripts` | 通过 |
| 正式 URL 不在明文配置 | 仓库源码/文档/CI 扫描命中 0；`package.json` 无该字段 | 通过 |
| 版本/命名/更新提供器一致 | `package.json` 的 `publish` 为 github `QGPHST/wuthering-waves-axis`；`constants.js` 同源；资产命名与 `latest.yml` 校验一致；发布任务复核 5 个资产、草稿可见性与 `make_latest` | 通过 |
| 不触发正式发布 | 本轮只读 API，未推送标签、未运行工作流、未创建 Release | 通过 |

> 说明：本机未安装 `gh` CLI，Actions Variables 需要仓库管理员权限，本轮**未能重新读取** `WWAXIS_CLOUD_ORIGIN` 变量值；沿用 S10 记录（创建 201、回读 200、与本机核准源相等）。该限制已列入未覆盖项。

---

## 七、自动化回归（本轮实际执行）

| 命令 / 测试 | 覆盖点 | 结果 |
| --- | --- | --- |
| `node cloud/unicloud-alipay/tests/core.test.cjs` | 云函数核心：协议、限频、碰撞、清理、过期、权限 | **2108 / 2108** |
| `npm run test:unit:cloud-share-desktop` | 固定源、HTTPS、超时、体积、错误映射 | **144 / 144** |
| `npm run test:unit:cloud-share-wiring` | IPC 接线与来源校验 | **14 / 14** |
| `npm run test:unit:cloud-share-contract` | 响应结构、重定向、边界、错误码 | **80 / 80** |
| `npm run test:unit:cloud-share-s8` | 默认离线、地址/样本约束、请求限额、到期停用 | **通过** |
| `npm run test:e2e:cloud-share` | 假云双客户端：离线回退、超时/429/404、迟到响应 | **34 / 34** |
| `npm run test:unit:api` | 旧本机分享 API | **12 / 12** |
| `npm run test:unit:update` | 版本解析/比较、更新源 | **67 / 67** |
| `npm run test:unit:update-engine` | 状态机、检查/下载/安装、错误码 | **181 / 181** |
| `npm run test:unit:update-engine-ipc` | IPC 来源与参数约束 | **45 / 45** |
| `npm run test:unit:update-engine-adapter` | 适配层 | **17 / 17** |
| `npm run test:unit:update-ui` | 更新卡片与交互 | **57 / 57** |
| `npm run test:unit:update-lifecycle` | 保存/备份握手、失败恢复 | **14 / 14** |
| `npm run test:unit:update-artifacts` | `latest.yml`/资产/工作流正反例 | **210 / 210** |
| `npm run test:e2e:cloud-share-ui`（既有 S4 UI） | 隐私、二次确认、离线、旧本机码、焦点、布局 | **108 / 108**（见说明） |

**说明（测试环境）**：S4 UI 测试在默认 GPU 合成下两次在同一处 `capturePage()` 抛 `UnknownVizError`（窗口被桌面遮挡时的截图链路问题），业务断言此前均通过；改用 `app.disableHardwareAcceleration()` 的临时包装器（不改仓库代码）复跑，**108/108 通过**，15 张布局截图正常生成。该项记为**测试环境限制**，不是产品业务回归。

---

## 八、未解决风险

| 编号 | 风险 | 影响 | 建议 |
| --- | --- | --- | --- |
| R-1 | 仅单一网络出口，未验证电信/移动/联通/热点/校园网 | 不能宣称全国/跨运营商可用 | 发布前由用户提供至少 1 个异网出口复测；发布后继续观察 |
| R-2 | 支付宝云默认域名共享限流池 | 高峰或同池其他空间超限时，本服务可能被限流 | 保留离线链接/文件回退；监控 429；必要时绑定独立域名（需另行授权，本轮禁止） |
| R-3 | 免费空间需每月手动续期，30 天分享 TTL 与计费周期同长 | 忘续费可能在存量分享到期前停服 | 按第四节日历在 2027-01-13 起续期，并每月复核 |
| R-4 | GitHub 1.0.3 无 `latest.yml`/blockmap | 1.1.0 发布前手动检查更新会得到 `manifest` 错误，而不是“已是最新” | 属发布前预期；1.1.0 发布后复核清单与更新链路 |
| R-5 | 应用层未自定义更新超时/退避/重试 | 弱网下检查或下载可能长时间无进展 | 保留取消/重试入口；后续可评估显式超时与退避（需单独任务） |
| R-6 | 安装包未签名 | SHA-512 只能证明文件一致，不能证明发布者身份；SmartScreen 可能提示 | 维持官方下载与哈希校验说明；评估代码签名（另立任务） |
| R-7 | 未在正式服务注入 503/数据库故障 | 服务端故障的线上恢复路径未实测 | 不做破坏性演练；以本地假数据库与错误码测试为准，发布后观察 |
| R-8 | 132 KiB GET 响应边界未单独做公网验证 | 边界行为仅有本地覆盖 | 如需可在发布后用合成大样本单次验证并登记清理 |
| R-9 | Actions 变量本轮未重新读取 | 无法排除变量被误改 | 发布前由有权限者回读变量摘要并与 `380e6d06…f326` 比对（不打印地址） |
| R-10 | S4 UI 截图在遮挡桌面上受 GPU 合成影响 | 仅测试取证受影响，不影响功能 | CI/验收使用软件渲染或保证窗口可见 |

---

## 九、结论

1. **云分享生产配置**：固定源、摘要校验、构建期注入、运行时不可改写、渲染进程不可指定地址、HTTPS/禁重定向/体积/超时/错误映射、隐私与二次确认、离线与文件回退、旧本机码均符合要求。
2. **云分享生产可用性**：在当前单一出口下可用（S7/S9/S10 多次 201/200，字节一致；本轮 404 探测 1098 ms）；**不等于全国或跨运营商可用**。
3. **免费空间**：免费包月，2027-01-27 到期，需 2027-01-13 起手动 0 元续期；清理触发、权限、随机盐已按 S10 生效，本轮未改任何云配置。
4. **GitHub 更新源**：当前 latest 为稳定版 1.0.3，无 1.1.0/1.1.1；发布前无 `latest.yml` 属预期，不会降级或虚构新版本；1.1.0 发布链路的清单、blockmap、SHA-512、命名与提供器配置一致。
5. **Actions 配置**：工作流与审核稿逐字节一致，变量仅进构建阶段，失败即失败，凭据不进构建；未触发发布。
6. **仍需发布后执行**：1.1.0 Release 与 5 个资产核验、1.0.3→1.1.0 手动升级、1.1.0→后续版本自动更新、真实下载安装、跨运营商复测、续期复核。

---

## 十、复现与证据

- 云端配置与公网证据：`docs/1.1.0/cloud-share/S7-evidence.json`、`S9-evidence.json`、`S7/S8/S9/S10-handoff.md`
- 更新工作流审核稿：`docs/1.1.0/updates/release.candidate.yml`（与 `.github/workflows/release.yml` 同哈希）
- 本地复现命令：
  - `node cloud/unicloud-alipay/tests/core.test.cjs`
  - `npm run test:unit:cloud-share-desktop` / `-wiring` / `-contract` / `-s8`
  - `npm run test:e2e:cloud-share` / `test:e2e:cloud-share-ui`
  - `npm run test:unit:update` / `update-engine` / `update-engine-ipc` / `update-engine-adapter` / `update-ui` / `update-lifecycle` / `update-artifacts`
- 本轮临时诊断脚本（仓库外，验收后已清理）：`F:\WWAxisRC5\` 下的只读检查与软件渲染包装器。
