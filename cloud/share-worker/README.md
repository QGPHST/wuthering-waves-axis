# WWAxis 云端分享 Worker

Cloudflare Workers + D1 实现的六位码分享服务。仓库只带本地配置，此 Worker 供本地开发和自部署。项目预设的正式分享服务使用 uniCloud 支付宝云，不会在两个服务之间自动切换。云端新建仅接受分享 v3，旧版链接继续在客户端离线读取。

## 接口

| 方法 | 路径 | 请求 | 成功 | 失败 |
| --- | --- | --- | --- | --- |
| POST | `/v1/shares` | `{"schema":1,"payload":"<Share.encodeAxis 输出>"}` | `201 {"schema":1,"code":"ABC234","expiresAt":"<UTC ISO>"}` | 400 INVALID / 413 TOO_LARGE / 429 RATE_LIMITED / 503 UNAVAILABLE |
| GET | `/v1/shares/:code` | 无需请求体；码去空格、转大写 | `200 {"schema":1,"code","expiresAt","payload"}` | 404 NOT_FOUND（含过期）/ 429 / 503 |

- 所有响应 `Cache-Control: no-store`；错误统一 `{"error":"..."}`。
- 未知路径、错误方法、非 `application/json` 请求、信封多余字段、畸形 Base64/UTF-8/JSON、版本不符、步骤越界、超限数组一律拒绝，不截断。
- POST 实际读取字节上限 128 KiB（不依赖 `Content-Length`）；GET 响应小于 132 KiB。
- 无列表、无管理员接口、无 CORS、无通用代理。浏览器无法跨域调用，桌面端由主进程访问。

## 本地运行

```bash
cd cloud/share-worker
npm install
npx wrangler d1 migrations apply wwaxis-share --local
npx wrangler dev --test-scheduled
```

默认监听 `http://127.0.0.1:8787`。示例：

```bash
curl -s -X POST http://127.0.0.1:8787/v1/shares \
  -H 'content-type: application/json' \
  -d '{"schema":1,"payload":"eyJ2IjozLCJ0IjpbXSwidSI6W10sInMiOltdLCJsIjp0cnVlfQ=="}'
curl -s http://127.0.0.1:8787/v1/shares/ABC234
```

`--test-scheduled` 开启后可用 `/__scheduled?cron=*/15+*+*+*+*` 手动触发清理。

## 测试

```bash
cd cloud/share-worker
npm test              # 单测 + 集成
npm run test:unit     # 仅单测（假 D1，秒级）
```

- 单测：码字母表与随机性、真实 `Share.encodeAxis` 负载、20+ 类畸形负载、信封、路由、碰撞重试、限频、清理。
- 集成：本地 workerd + 本地 D1，执行真实迁移、写读、24 并发、重启后读、到期边界、定时清理、限频与数据库键格式。

## 配置（wrangler.toml `[vars]`，均可覆盖）

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `SHARE_TTL_DAYS` | 30 | 分享有效期（服务端时间） |
| `RETENTION_DAYS` | 90 | 过期后继续保留为占位、防止码复用的天数 |
| `CREATE_LIMIT` | 5 | 每来源每窗口创建次数 |
| `GET_LIMIT` | 30 | 每来源每窗口查询次数（含无效码探测） |
| `WINDOW_SEC` | 60 | 限频窗口秒数（10–3600） |

限频键为 `桶:SHA-256(盐|平台来源 IP) 前 16 字节`，数据库不保存原始 IP。线上请设置 `RATE_SALT` 密钥（`wrangler secret put RATE_SALT`）；未设置时使用本地默认盐。

## 部署前清单（未执行）

1. `npx wrangler login`（需要账号授权，本仓库未做）。
2. `npx wrangler d1 create wwaxis-share`，把返回的 `database_id` 写入 `wrangler.toml`。
3. `npx wrangler d1 migrations apply wwaxis-share --remote`。
4. `npx wrangler secret put RATE_SALT`（随机长字符串）。
5. `npx wrangler deploy`，记录版本号；用临时合成负载做一次 `POST → GET` 冒烟。
6. 如需自定义域名/路由，在 Dashboard 绑定；Worker 本身不写死主机名。

## 成本估算（按 Cloudflare 公开免费额度，粗算）

- Workers 免费 10 万请求/天；D1 免费 500 万行读/天、10 万行写/天、5 GB 存储。
- 每次创建约 2 次计数写 + 1 次分享写 + 1 次计数读；每次查询约 1 次计数写 + 2 次读。
- 分享负载约 1–5 KB；10 万条约占 0.2–0.6 GB，默认有效期和空码保留期合计 120 天，正文在到期后分批清空，正常社区规模在免费额度内。
- 定时清理每 15 分钟一次，单次最多 5 条 DELETE + 1 条限频清理，开销可忽略。
- 超出免费额度时按 Workers Paid（约 $5/月起）与 D1 用量计费；具体以官网价格为准。

## 数据保留与码复用

- 读写都以服务端时间为准；`expires_at <= now` 立即 404。
- 到期立即拒绝读取。定时任务分批清空过期正文，空码保留 `RETENTION_DAYS`（默认 90）天作为占位，避免六位码被短期复用；之后分批删除（每次最多 5 × 500 行）。
- 删除后随机源可能再次生成同一码（单次概率约 1/32⁶ ≈ 9.3×10⁻¹⁰）。若旧码被第三方留存，理论上可能读到未来某条无关轴。需要更强保证时，可延长保留期或把码改为带时间前缀的 HMAC 派生。

## 安全与隐私

- 不记录请求体、分享码、完整轴内容或原始 IP；Worker 代码无 `console.log` 输出。Cloudflare 平台自身仍可能按政策保留连接元数据（IP、UA、时间戳）。
- 只有 `Share.encodeAxis` 允许的字段能入库；自定义素材、角色包文件、本机路径、设备信息不在协议内。
- 数据库访问全部参数绑定；码为主键查询；插入 `ON CONFLICT DO NOTHING`，从不覆盖既有记录。
- 本地开发默认信任 `CF-Connecting-IP` 头，测试可伪造；线上由 Cloudflare 边缘覆盖，客户端无法自定。

## 关闭与回退

- 临时关闭：删除 Worker 路由或把路由指向维护页；客户端应把 5xx/网络错误归类为不可用并回退本地码。
- 彻底下线：先 `npx wrangler d1 export wwaxis-share --remote --output backup.sql` 备份，再删除 Worker 与 D1 数据库。
- 代码回退：未部署时直接改回本地文件；已部署时用 `npx wrangler rollback` 回到上一版本（需已部署版本）。
- 本服务不影响 `server/server.js` 的本机 `/api/shares`，两者互不自动回退或互查。
