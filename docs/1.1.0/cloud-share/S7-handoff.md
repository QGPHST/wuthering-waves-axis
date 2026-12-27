# S7 · 支付宝云 uniCloud 免费空间部署与接口验证交接

2026-12-27 · WWAxis 1.1.0 本地工作区。使用用户已创建的支付宝云免费空间 `wwaxis-share`，完成云函数、数据库权限/索引、URL 化、定时触发器配置，并用合成轴完成真实公网 201/200、跨进程往返和 Electron 主进程直连验证。

**结论：在当前中国大陆单出口测试网络上，原版 Electron 主进程可以用支付宝云默认 HTTPS 地址创建六位码，并在发送进程退出后完整取回同一条轴。可以进入 S8，但仍需 S9 的双机、跨网络与发布前验收。**

## 1. 交付清单

| 文件 | 说明 |
| --- | --- |
| `cloud/unicloud-alipay/` | 独立可部署工程：`uniCloud-alipay/cloudfunctions/wwaxis-share/`（index、lib、package.json）、`uniCloud-alipay/database/`（schema/index）、`tests/core.test.cjs`、`README.md`。 |
| `tests/s7-unicloud/direct-probe.cjs` | 直接 HTTPS 探针：201/200、400/404/413/429、响应头、耗时。 |
| `tests/s7-unicloud/public-roundtrip.cjs` | 进程 A 创建后退出、进程 B 查询；使用真实 `createCloudShareService({ baseUrl })` 与默认 HTTPS 传输。 |
| `tests/s7-unicloud/electron-probe.cjs` | Electron 主进程（无窗口）直连默认域名创建/查询。 |
| `docs/1.1.0/cloud-share/S7-evidence.json` | 脱敏证据：不含分享码、完整域名、账户、IP、真实轴。 |
| `docs/1.1.0/cloud-share/S7-handoff.md` | 本交接。 |

未修改 Electron 根工程、`desktop/cloud-share/`、Cloudflare Worker、生产地址、preload、`package.json`、`tests/run-all.mjs`、安装器或发布流程。未提交、未推送、未打包、未发布。

## 2. 环境与部署方式

- 本机未安装 HBuilderX；下载 HBuilderX 5.39 后，在当前 Windows 10 26H2（build 26300）上启动即崩溃（Qt5 兼容问题），未用于部署。
- 使用官方 HBuilder V 5.39（Electron/VS Code 内核）及其 CLI；CLI 明确支持 `--provider alipay`，安装在仓库外 `F:\WWAxisTools\HBuilderV`。
- 用户已在 HBuilder V 中登录 DCloud 账号；未索取密码、验证码、令牌或私钥。
- 空间：`wwaxis-share`，支付宝云，免费版（包月套餐），SpaceID 脱敏为 `env-00jy****`，创建 2026-12-27 20:26:43，到期 2027-01-27 23:59:59，状态正常。未新建、未升级、未充值、未开启超限按量、未绑定域名。
- 上传命令：

```bash
cli project open --path <repo>/cloud/unicloud-alipay
cli cloud functions --list space --prj unicloud-alipay --provider alipay
cli cloud functions --prj unicloud-alipay --provider alipay --assignspace wwaxis-share
cli cloud functions --upload cloudfunction --prj unicloud-alipay --provider alipay --name wwaxis-share --force
cli cloud functions --prj unicloud-alipay --provider alipay --initdatabase
```

- 云函数：nodejs18、512MB、超时 20 秒、并发 1；URL 化 path `/v1/shares`；定时触发器 `shareCleanup` 配置为 `0 17 */6 * * *`（控制台显示 7 段 `0 17 */6 * * * *`，见风险）。每天 4 次、约 120 次/月，调用额度可忽略。
- 数据库：`shares`、`rate_limits` 两张表；`shares.code` 唯一索引、`rate_limits.key` 唯一索引；两表 permission 全部 `false`。索引经 `--initdatabase` 上传成功。
- 环境变量：控制台显示“暂无环境变量”，`RATE_SALT` 未设置；代码回退到公开开发盐。**生产必须配置随机 `RATE_SALT`**。

## 3. 线上实测

全部使用仓库 S5 合成样本，未使用真实用户轴。分享码只在内存/隔离临时文件短暂存在，证据中已掩码。

### 3.1 直接 HTTPS（默认域名）

| 用例 | 状态 | 错误体 | 耗时 | 备注 |
| --- | --- | --- | --- | --- |
| 创建 basic（1,048 B payload / 1,073 B 信封） | 201 | — | 412 ms | 首个请求，含冷启动 |
| 查询 basic | 200 | — | 590 ms | payload 字节一致 |
| 创建 long-200（14,288 B） | 201 | — | 328 ms | 200 步 |
| 查询 long-200 | 200 | — | 339 ms | 字节一致，含中文批注/形态 |
| 创建爱弥斯模态（136 B） | 201 | — | 243 ms | `aemeath=fusion` |
| 查询爱弥斯模态 | 200 | — | 291 ms | 解码模态一致 |
| 非法 payload | 400 | `INVALID` | 388 ms | — |
| 非法 JSON | 400 | `INVALID` | 448 ms | — |
| 324,897 B 信封 | 413 | `TOO_LARGE` | 543 ms | 业务拒绝，非网关 |
| 未知码 | 404 | `NOT_FOUND` | 497 ms | — |
| 含非法字符的码 | 404 | `NOT_FOUND` | 328 ms | 不泄露格式差异 |
| 同窗口连续创建（超出 5 次） | 429 | `RATE_LIMITED` | 331 ms | `Retry-After: 56`，业务 429 |

响应头实测：`content-type: application/json; charset=utf-8`、`cache-control: no-store`、`x-content-type-options: nosniff`、`referrer-policy: no-referrer`。未出现平台网关 429/5xx；413/429 均为业务响应。

### 3.2 真实 S3 服务跨进程

进程 A 使用 `createCloudShareService({ baseUrl })`（默认 HTTPS transport、10 秒超时）创建后退出；进程 B 另起 Node 进程查询。三组均 `sameBytes=true`、`sameDecoded=true`。

| 样本 | payload | create | get | 结果 |
| --- | --- | --- | --- | --- |
| basic | 1,048 B | 201 / 343 ms | 200 / 511 ms | 团队、双段、中文批注、形态、模态、game 图标一致 |
| long-200 | 14,288 B | 201 / 351 ms | 200 / 346 ms | 2 启动步 + 200 循环步一致 |
| 爱弥斯模态 | 136 B | 201 / 349 ms | 200 / 366 ms | `aemeath=fusion` 一致 |

### 3.3 Electron 主进程

`electron tests/s7-unicloud/electron-probe.cjs`（Electron 45.7.0 / Node 24.23.0，无窗口）直连默认域名：创建 201 / 669 ms，查询 200 / 253 ms，payload 完全一致。证明默认 HTTPS 域名可被 Electron 主进程直接访问。

### 3.4 发现的缺陷与修复

- **S7-D1（已修复）**：支付宝云对重复唯一键的 `add` 返回 400 / `FaasError`，没有 `duplicate` 文本；首次实现未识别，导致同窗口第二次创建返回 503。日志为 `/faas/rate_limits?_id=` status 400 + `internal error: FaasError`。
- 修复：`rate_limits` 重复失败后改为原子 `inc` 回退；`shares` 的 400/FaasError 视为未插入并换码重试。
- 重新上传后复测：200 步创建 201，同窗口第 6 次创建 429，跨进程与 Electron 全部通过。修复前共 2 次 503，修复后 0 次。

## 4. 本地测试与回归

| 命令 | 结果 |
| --- | --- |
| `node cloud/unicloud-alipay/tests/core.test.cjs` | **2105 / 2105 通过**（纯 Node + 假数据库） |
| `node tests/unit/cloud-share-desktop.test.js` | **141 / 141 通过** |
| `node tests/unit/cloud-share-contract.test.js` | **80 / 80 通过** |
| `npm.cmd run lint` | 通过，退出码 0 |
| `git diff --check -- . ':(exclude)examples/axes/**'` | 通过，退出码 0 |

本地覆盖：v1/v2 拒绝、201 步拒绝、128 KiB 边界、恶意参数、过期、无效请求计数、业务 429、碰撞耗尽、清理任务、来源哈希不含原始 IP。未并行运行 Electron，未运行完整 `npm test`/全部 E2E。

## 5. 免费额度与续期风险

- 免费版资源周期：2026-12-27 00:00:00 ～ 2027-01-27 23:59:59；测试开始时控制台显示 0/1.5 万次调用、0/1.00 GB 出网、0/62 万 RU、0/31 万 WU、0/1000 次上传、0/2000 次下载、0/1.00 GB CDN、0/0.50 GB 回源、0/1.00 GB 托管流量。
- 本次约 30 次函数调用、9 条合成分享记录，额度消耗可忽略；未开启超限付费。
- **续期风险**：免费空间默认一个月，到期前 15 天可续，需手动续期；测试时剩余约 31 天，分享 TTL 为 30 天。若不续期，空间可能在存量分享到期前停服。验收与后续测试必须关注 2027-01-27 到期日。
- 支付宝云默认域名存在所有空间共享的限流池；本次未主动打满，未观察到平台网关限流。

## 6. 未验证项

- 定时触发器按 cron 实际触发（配置已在控制台显示，未等待 6 小时周期）。
- 132 KiB GET 响应边界公网未单独测（本地边界样本已覆盖）。
- 公网 503 / 数据库故障（仅本地假数据库覆盖；未破坏线上库）。
- 平台网关 429、跨运营商、跨地区、全国可用性（单出口）。
- 真实用户轴、真实 UI 双机、正式发布前验收（S9）。
- `shares.code` 唯一索引未被强制碰撞验证；`rate_limits.key` 唯一性由 429 行为间接证明。
- `RATE_SALT` 未配置，测试空间使用公开开发盐；生产必须设置随机密钥。

## 7. 测试数据、端点与清理

- 用户确认：**测试端点保留到 2026-12-28 23:59**，供主 Agent 验收；完整默认地址只在交接聊天中给出，不写入仓库。
- 用户确认：**测试数据验收后再清理**。当前线上有 9 条合成 `shares` 记录与约 10 条 `rate_limits` 记录，均为合成样本，不含用户数据。
- 清理步骤：控制台云数据库删除 `shares`、`rate_limits` 中本次记录；不要删除 `wwaxis-share` 空间本身。
- 停用 URL 化：删除 `cloudfunction-config.path` 后 `--force` 重传，或在控制台清空 URL 化 path；随后可删除云函数与两个集合。
- 若 2026-12-28 23:59 前未获继续保留确认，应关闭 URL 化并清理测试数据。

## 8. 回退方法

1. 控制台清空 `wwaxis-share` 的 URL 化 path（或删除 `package.json` 的 `path` 后重传）。
2. 删除 `wwaxis-share` 云函数、`shares`、`rate_limits` 集合（先确认无保留测试数据）。
3. 删除 `cloud/unicloud-alipay/`、`tests/s7-unicloud/`、本文件与 `S7-evidence.json`。
4. 无需回滚 Electron 根工程、Cloudflare、生产地址或版本号；未触碰这些内容。

## 9. 待主 Agent 确认

- [ ] S8 是否使用该支付宝云测试端点；若使用，请在 2026-12-28 23:59 前完成验收并明确后续停用/清理时间。
- [ ] 是否在控制台配置随机 `RATE_SALT`（推荐；本次未配置）。
- [ ] 定时触发器实际 cron 触发与 7 段显示差异需在下一个 6 小时周期或 S9 中复核。
- [ ] 验收后清理 9 条合成 shares 与 rate_limits 记录。
