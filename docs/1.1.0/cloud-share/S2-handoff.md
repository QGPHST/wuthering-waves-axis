# S2 交接 · 云端分享 Worker（Cloudflare Workers + D1）

**状态：代码与本地测试完成，未部署、未提交、未推送。** 结论仅覆盖本地 workerd 运行时与本地 D1；线上行为未验证。

## 1. 变更文件（均在允许范围内新增）

| 文件 | 说明 | wc -l 行数 |
| --- | --- | --- |
| `cloud/share-worker/wrangler.toml` | Worker 配置、D1 绑定占位、限频/保留期变量、15 分钟 cron | 26 行 |
| `cloud/share-worker/migrations/0001_init.sql` | `shares` / `rate_limits` 表与过期索引 | 21 行 |
| `cloud/share-worker/src/index.js` | 路由、创建/查询、错误映射、`scheduled` 清理 | 98 行 |
| `cloud/share-worker/src/validate.js` | 信封 / Base64 / UTF-8 / JSON / v1–v3 紧凑结构严格校验 | 251 行 |
| `cloud/share-worker/src/http.js` | 统一响应头、受限读体、错误类型 | 85 行 |
| `cloud/share-worker/src/limits.js` | 来源哈希与固定窗口计数 | 40 行 |
| `cloud/share-worker/src/store.js` | 参数绑定存取、分批清理 | 35 行 |
| `cloud/share-worker/src/codes.js` / `config.js` | 六位码与配置解析 | 23 / 17 行 |
| `cloud/share-worker/test/*` | 单测、本地 workerd + D1 集成、真实 `Share.encodeAxis` 夹具、入口 | 406 / 286 / 47 / 25 行 || `cloud/share-worker/package.json` / `package-lock.json` | 独立工程，`wrangler` 仅为 devDependency | — |
| `cloud/share-worker/README.md` | 本地运行、配置、部署清单、成本、安全、回退 | — |
| `cloud/share-worker/.gitignore` | 忽略 `node_modules/`、`.wrangler/` | — |

未改动根 `package.json`、锁文件、`tests/run-all.mjs`、`index.html`、`desktop/*`、`server/*`、语言包、主清单与其他 Agent 文件。根 `package.json` 的既有未提交改动为其他工作，与本专项无关。

## 2. 接口实现

- `POST /v1/shares`：严格信封 `{"schema":1,"payload":"<Base64>"}`；`201 {"schema":1,"code","expiresAt"}`。
- `GET /v1/shares/:code`：码去首尾空格并转大写；`200 {"schema":1,"code","expiresAt","payload"}`。
- 错误统一 `{"error":...}`：400 `INVALID`、404 `NOT_FOUND`（含过期、未知码、错误方法与未知路径）、413 `TOO_LARGE`、429 `RATE_LIMITED`（`Retry-After` 秒）、503 `UNAVAILABLE`（D1/内部故障）。
- 全部响应 `Cache-Control: no-store`、`Content-Type: application/json; charset=utf-8`、`X-Content-Type-Options: nosniff`。
- 请求体按实际读取字节限制 128 KiB（不信任 `Content-Length`，流式与声明长度两条路径均已测）；GET 响应小于 132 KiB。
- 服务端时间决定 `expires_at = now + SHARE_TTL_DAYS(30)`，读时 `expires_at <= now` 立即 404。
- 无列表、无 CORS、无代理、无管理接口；浏览器无法跨域调用。

## 3. 校验矩阵（全部 400，不截断）

- 信封：未知字段、`schema != 1`、payload 非字符串/空串。
- 编码：非 Base64、长度非 4 倍数、非法 UTF-8、非 JSON、JSON 非对象、嵌套超过 8 层。
- 版本：仅 `v` 1/2/3；v1 只允许 `v,t,s`；v2 不允许 `i,V,C,L,l`；v3 才允许变量/条件/轮数/循环开关与图标风格。
- 团队：≤3 个 ID（`[A-Za-z0-9_-]{1,40}`，不校验是否为已安装角色，保留合法未安装 ID）。
- 步骤：每段 ≤200；`S/N/K` 三种类型；切人与技能下标必须在队伍内；`K` 下标可为 `null`，但必须由同位附加字段 `c` 提供队外角色 ID；动作仅 `n h d j E A q Q`；形态键 `^[a-z0-9-]{1,40}$`；键位白名单（含 `Ctrl/Shift/Alt+` 组合与 1–3 键数组）。
- 附加字段：仅 `c h k m a d p q v`；批注 ≤60 字、注释 ≤200 字、`holdMs` 0–2000、耗时 0–60、锚点/变量名按 v4 命名规则。
- 条件：具名或内联 `{var, op, value}`，操作符白名单，条件名不重复、≤32；变量 ≤32；`setVar` ≤8；循环轮数 0–99；图标风格仅 `game|action`。
- 轴级设置：`to 0–60`、`sc 0.5–1.5`、`pr 0.2–0.4`、`cm` ≤3 条且键值合法。

## 4. 码与限频

- 字母表 `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`（32 位，256 可整除，无取模偏差），`crypto.getRandomValues`。
- 主键唯一 + `INSERT ... ON CONFLICT DO NOTHING`，从不覆盖；最多 8 次换码重试，耗尽返回 503。并发 24 个创建全部唯一（实测）。
- 固定窗口限频：默认创建 5 次/分、查询 30 次/分（含无效码探测），窗口与阈值均可通过 `[vars]` 调整。
- 计数键 `桶:SHA-256(RATE_SALT|CF-Connecting-IP) 前 16 字节`，数据库与日志都不保存原始 IP；实测库内键格式 `^(create|get):[0-9a-f]{32}$`。
- 多实例精度：计数落在 D1 单主库的 UPSERT 上，同批语句内回读；并发请求串行化良好，但固定窗口在边界处允许最多约 2 倍突发，且每次请求多 2 条 D1 语句。
- 清理：cron 每 15 分钟；一次最多 5 批 × 500 行过期分享 + 1 条旧限频窗口清理（2 小时前），成本与延迟均有界。

## 5. 保留策略与复用风险

- 过期后记录保留 `RETENTION_DAYS(90)` 天作为占位，期间同码不会被重新签发；到期后分批物理删除，总生命周期 ≤120 天，存储有界。
- 删除后随机重发同码的理论概率约 1/32⁶ ≈ 9.3×10⁻¹⁰。若第三方长期留存旧码，未来可能读到无关轴；需要更强保证时可延长占位期或改为带时间因子的 HMAC 派生码（未实现）。

## 6. 实测证据

环境：Windows，Node 26.13.1，wrangler 4.177.0，workerd 1.20261217.1；依赖仅装在 `cloud/share-worker/node_modules`，未进根工程。npm 11 默认跳过 `esbuild` / `workerd` 的 postinstall，但平台二进制由 optionalDependency 提供，`wrangler --version` 与本地运行时均正常。

```bash
cd cloud/share-worker
npm install                 # 44 个包（含传递依赖），只有 wrangler 在 devDependencies
npm test                    # 单测 + 集成
```

- **真实本地服务**（workerd + 本地 SQLite 形式的 D1，`--persist-to` 临时目录）：集成 **32/32 通过**。覆盖：迁移与重复迁移、真实 `Share.encodeAxis` 负载写读逐字节一致、大小写码、no-store、30 天有效期、24 并发唯一、重启后仍可读、过期即 404、90 天前旧码被 cron 删除而近期过期码保留占位、创建/查询限频与 `Retry-After`、其他来源不受影响、库里无原始 IP、130 KiB 声明长度与流式请求均 413、未知路径/方法 404。
- **模拟**（假 D1 单测，不经过 workerd）：**91/91 通过**。覆盖：码字母表/随机性/归一化、20+ 类畸形负载、信封、碰撞重试与耗尽、限频 429、过期、清理、存储故障 503、配置回退、响应体积。
- 测试全程未连接远程 D1、未部署、未使用真实用户轴或凭据；夹具为合成轴，经仓库 `js/share.js` 实际编码。

## 7. 接线补丁（建议，主 Agent 执行）

1. 根测试未接线（按 README 约定记录缺口）：如需纳入，可在根 `package.json` 增加
   `"test:cloud-share": "npm --prefix cloud/share-worker test"`，CI 先 `npm ci --prefix cloud/share-worker`。本 Agent 未改根文件。
2. 部署阶段（S6）需：`wrangler d1 create wwaxis-share` 后把真实 `database_id` 写入 `wrangler.toml`；`wrangler secret put RATE_SALT`；执行远程迁移；`wrangler deploy`；用临时合成负载做 POST→GET 冒烟。
3. S3 桌面桥按 S1 契约接 `{ok,error,retryAfterSec}` 时，`Retry-After` 为 HTTP 头，错误体只有 `{"error":"RATE_LIMITED"}`；503 不应自动重试。
4. 本服务与 `server/server.js` 的本机 `/api/shares` 完全独立，客户端不得自动互相回退或互查。

## 8. 未验证范围

- 真实 Cloudflare 线上：路由、TLS、远程 D1 延迟与配额、跨区域一致性、平台日志元数据保留。
- 与 S3 桌面网络桥、S4 界面、S5 验收的实际联调（契约按 S1 实现，未跑真实客户端）。
- 大规模压测（仅 24 并发）与慢速请求/超大并发下的平台行为。
- 未在真实 D1 强制制造同码碰撞（随机源不可控）；碰撞重试与耗尽由假 D1 单测覆盖，真实库只验证了并发创建的唯一性。
- D1 真实故障注入（503 仅有假 D1 单测证据）。
- 浏览器/移动端访问（设计上无 CORS，不提供）。

## 9. 遗留风险

1. 固定窗口边界最多约 2 倍突发；D1 单主库写入是吞吐上限。
2. `RATE_SALT` 未配置时使用公开默认盐，IPv4 空间可被离线枚举；线上必须配置 secret。
3. 码删除后的复用风险见第 5 节；当前无“永久墓碑”。
4. 依赖平台吸收慢速攻击与超大请求；Worker 侧未加超时。
5. 不校验角色是否已安装（按 S1 刻意保留），导入端必须处理缺包。
6. 本地 `wrangler dev` 与线上在 IP 头、限速、日志、D1 行为上存在差异，线上需重新验证。

## 10. 回退方法

- 未部署：删除 `cloud/share-worker/` 即完全回退，不影响主程序与本地分享服务。
- 已部署：先删除 Worker 路由/自定义域（客户端收到网络错误后按 S3 分类回退本地码），再 `wrangler d1 export` 备份后删库；代码用 `wrangler rollback` 回上一版本。
- 本地测试产物：集成测试的 D1 持久化目录位于系统临时目录，可随时删除；仓库内无 `.wrangler/` 残留。

## 11. 阻塞项

- 无 Cloudflare 账号授权，无远程 D1，无真实 `database_id`；部署与线上验收留给 S6。
- 根测试列表未接线（本任务书允许，已在第 7 节给出补丁）。
