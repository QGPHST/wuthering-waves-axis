# WWAxis S7 · uniCloud 支付宝云部署工程

本目录为 WWAxis 1.1.0 支付宝云服务工程，沿用免费空间 `wwaxis-share`。构建与续期见 [S10 交接](../../docs/1.1.0/cloud-share/S10-handoff.md)。

## 目录结构

```text
cloud/unicloud-alipay/
  manifest.json / pages.json                  HBuilder V 可导入的最小工程描述
  uniCloud-alipay/
    cloudfunctions/wwaxis-share/
      index.js                                云函数入口（URL 化 + 定时清理）
      package.json                            runtime / 内存 / 超时 / URL 化 path / 定时触发器
      lib/
        app.js                                路由、限频、创建/查询、错误映射
        http.js                               集成响应、请求体上限、严格 JSON
        validate.js                           Share v3 紧凑结构校验（S2 等价实现）
        codes.js                              六位分享码（crypto.randomBytes）
        store.js                              shares / rate_limits 存取与清理
        limits.js                             来源加盐散列与固定窗口计数
    database/
      shares.schema.json / shares.index.json
      rate_limits.schema.json / rate_limits.index.json
  tests/core.test.cjs                         本地纯 Node 单测（假数据库）
```

## 接口

- `POST /v1/shares`：`{"schema":1,"payload":"<Share.encodeAxis>"}` → `201 {"schema":1,"code":"ABC234","expiresAt":"..."}`
- `GET /v1/shares/ABC234` → `200` 同信封 + 原始 `payload`
- 错误：`400 INVALID` / `404 NOT_FOUND` / `413 TOO_LARGE` / `429 RATE_LIMITED`（带 `Retry-After`）/ `503 UNAVAILABLE`
- 所有响应 `cache-control: no-store`；分享码 6 位，字母表 `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`；有效期 30 天。

## 本地测试

```bash
node cloud/unicloud-alipay/tests/core.test.cjs
```

覆盖：v3 校验、旧协议拒绝、128 KiB 边界、201 步拒绝、路径解析、201/200、过期、限频（含无效请求计数）、碰撞耗尽、清理任务。全程假数据库，不连接云端。

## 部署（HBuilder V 5.39 CLI）

本机 HBuilderX 5.39 在 Windows 10 26H2（build 26300）启动即崩溃，改用官方新版 HBuilder V 5.39；其 CLI 支持 `--provider alipay`。

```bash
# 1. 打开并导入工程（路径按本机实际情况）
cli project open --path <repo>/cloud/unicloud-alipay

# 2. 在 HBuilder V 窗口内登录 DCloud 账号；CLI 会同步登录状态
cli user info

# 3. 确认空间（只使用已有的 wwaxis-share，不新建、不升级）
cli cloud functions --list space --prj unicloud-alipay --provider alipay
cli cloud functions --prj unicloud-alipay --provider alipay --assignspace wwaxis-share

# 4. 上传云函数（URL 化 path 与定时触发器在 package.json 内）
cli cloud functions --upload cloudfunction --prj unicloud-alipay --provider alipay --name wwaxis-share --force

# 5. 上传集合 Schema 与索引
cli cloud functions --prj unicloud-alipay --provider alipay --initdatabase
```

- URL 化：`package.json` 的 `cloudfunction-config.path` 为 `/v1/shares`。上传后可在 uniCloud 控制台「云函数 → 详情 → URL 化」看到该路径；默认域名只在控制台查看，不写入仓库。
- `shareCleanup` 每六小时的第 17 分钟执行。package.json 写入 `0 17 */6 * * * *`，末位为年份占位符。S10 已用临时一分钟周期验证平台触发。
- 数据库：`shares.code` 唯一索引；`rate_limits.key` 唯一索引；两张表 `permission` 全部 `false`，客户端不能直读直写。

## 运行配置

云函数环境变量（未设置时使用代码默认值）：

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `RATE_SALT` | 优先云端环境变量，缺省读取受保护配置行 | 当前使用 32 字节随机值的十六进制表示。缺失时拒绝服务，不回退开发盐。 |
| `SHARE_TTL_DAYS` | 30 | 分享有效期 |
| `RETENTION_DAYS` | 90 | 过期空码保留天数 |
| `WINDOW_SEC` | 60 | 限频窗口 |
| `CREATE_LIMIT` | 5 | 每窗口创建上限 |
| `GET_LIMIT` | 30 | 每窗口查询上限 |

## 清理、停用与回退

- **停用 URL 化**：删除 `package.json` 中的 `"path": "/v1/shares"` 后重新上传 `--force`；或在控制台清空 URL 化 path。S10 已获准继续使用，无需按原测试期限停用。
- 仅清理已核实的合成数据。保留 `rate_limits` 内无 window_start 的 `config:RATE_SALT` 行，其 value 为服务端随机盐。不得将该行导出到日志或仓库。只通过云函数服务端管理，客户端权限维持全部关闭。新空间上线前先配置随机盐。
- **回退部署**：控制台删除 `wwaxis-share` 云函数与两个集合；本目录可直接删除，不影响 Electron 根工程。
- 不执行重复购买、充值、超限按量、Cloudflare 修改或正式发布。

## 证据

线上验证结果见 `docs/1.1.0/cloud-share/S7-handoff.md` 与 `S7-evidence.json`。真实分享码、完整默认域名、账户信息不写入仓库。
