# S7 · WWAxis 1.1.0 · uniCloud 支付宝云免费空间部署与接口验证

你是负责 S7 的子 Agent。请直接实施、验证并交接。最终要回答一个问题：在当前中国大陆测试网络上，原版 Electron 主进程能否用 uniCloud 支付宝云默认 HTTPS 地址创建六位码，并在发送进程退出后完整取回同一条轴？

## 项目与权限

项目目录为 `<repo>`。先核对仓库、工作区改动、版本和本地指令。阅读以下文件。

- docs/1.1.0/cloud-share/README.md、S6-handoff.md、S5-handoff.md，以 S6 修正后的约定为准。
- cloud/share-worker/src/、desktop/cloud-share/、js/share.js、tests/cloud-share/README.md 和 samples/manifest.json。
- DCloud 官方文档的服务空间价格、云函数 URL 化、集成响应、数据库权限与索引。记录实际控制台显示的免费资格、到期日、续期窗口和资源上限。

本次仅使用用户已创建的支付宝云免费空间 wwaxis-share。2026 年 12 月 27 日截图显示空间正在初始化，当前套餐到期时间为 2027 年 1 月 27 日 23:59:59。执行时以控制台最新状态为准。先核对服务商、名称、套餐和可用状态，初始化期间先完成本地实现与测试。部署前确认用户授权，仅向该空间上传测试函数与合成样本。若空间不可见或仍未就绪，记录阻塞，不重复新购、释放、改绑或覆盖其他项目。无需开通前端网页托管。禁止付费、充值、开启超限按量、购买或绑定域名。不得索取密码、验证码、令牌或私钥。Cloudflare 授权不用于 DCloud。

## 实施范围

1. 在 cloud/unicloud-alipay/ 新建独立可部署工程，含云函数、数据库权限与索引配置、测试及部署说明。测试脚本放在工程内或 tests/s7-unicloud/。不向 Electron 根工程安装云 SDK，不改版本、生产地址、现有 Worker、主窗口、preload、根测试入口、安装器和发布流程。保留其他 Agent 改动。不得读取或修改 examples/axes/、用户存档及个人轴库。不要提交、推送、打包或发布桌面应用。
2. 先验证最小闭环。将单个测试云函数配置为 URL 化，优先把外部路径挂到 /v1/shares。核对网关传入的相对 event.path、根路径尾斜杠及子路径。当前 desktop/cloud-share/protocol.js 仅接受纯 HTTPS origin，service.js 会拼接 /v1/shares。务必验证不加额外前缀、不依赖 301/302 的真实路径。如果平台限制导致无法兼容，记录原始状态与最小改造建议交给 S8，不放宽 URL 白名单。
3. 使用平台集成响应，实测 HTTP 状态、Content-Type、Cache-Control 和响应体。按 isBase64Encoded 处理网关外层编码，保留 payload 的内层标准 Base64。避免重复 JSON 编码。浏览器下载提示不代表接口失败，取证以 HTTPS 客户端和实际 S3 服务为准。禁止关闭 TLS 校验、改 hosts、跟随跳转或使用共享目录转发冒充公网。
4. 实现可安全开放的测试接口，优先复用 S2 校验逻辑或验证等价实现。创建和查询经云函数进行，数据库禁止客户端直读直写。测试数据单独集合，使用唯一键原子插入，碰撞换码最多 8 次，不能覆盖。不得提供列表、调试或任意数据库操作接口。

## 不可变契约

- POST /v1/shares 接收 {"schema":1,"payload":"<Share.encodeAxis 输出>"}，仅允许分享 v3。成功返回 HTTP 201 和 {"schema":1,"code":"ABC234","expiresAt":"<UTC ISO 8601>"}。
- GET /v1/shares/ABC234 成功返回 HTTP 200、同一信封和原始 payload。码用安全随机源从 ABCDEFGHJKLMNPQRSTUVWXYZ23456789 中生成六位，输入去首尾空格并转大写。不得记录真实码、完整查询路径、正文、原始 IP 和凭据。检查平台自动日志，说明无法控制的部分。
- JSON 错误字段为 error。400 INVALID、404 NOT_FOUND（含过期）、413 TOO_LARGE、429 RATE_LIMITED（含 Retry-After 秒数）、503 UNAVAILABLE。全部返回 no-store。POST 原始 UTF-8 信封最大 128 KiB，GET 响应最大 132 KiB。各段最多 200 步，校验队伍引用、形态、模态、条件、变量、键位及批注。旧链接 v1/v2 仍由原客户端离线处理。
- 服务端计时 30 天，到期立即拒读，按测试空间支持的触发周期定时清空正文（建议每 6 小时，并核算调用额度），空码再保留 90 天。按可信来源加盐散列，原子限频每分钟创建 5 次、查询 30 次，无效查询也计数。密钥仅放服务端安全配置。若平台不满足这些条件，仅允许受限的合成样本探针，测试后关闭 URL 化，明确标记未通过。禁止开放无限制写入。
- 保留旧本机码、离线链接、.wwaxis。不可自动回退到另一云端或本机码，不上传用户真实轴。

## 支付宝云专项检查

验证默认域名能否由 Electron 主进程直接访问，分别记录平台网关限流与业务 429。不得将平台异常包装为分享码不存在。核实免费空间的续期与超额策略，若剩余有效期不足 30 天，应在测试报告中说明可用期风险。

## 验证与交付

1. 本地测试成功、畸形输入、v1/v2 拒绝、200/201 步、大小边界、碰撞、并发、过期、清理、429 和数据库异常。使用 S5 已有合成样本。不要通过修改系统时间、压测公网或耗尽免费额度来验证。
2. 在确认的免费空间部署，先以直接 HTTPS 请求检查 201/200、错误响应及响应头。然后用独立测试脚本调用真实 createCloudShareService({ baseUrl })，仅注入测试 origin，使用默认 HTTPS transport 和 10 秒超时。进程 A 创建并退出，进程 B 查询，比较原始 payload 字节和解码结果。分享码仅在内存或隔离临时目录短暂传递，完成后清理。
3. 至少验证基础双段、200 步长轴、爱弥斯模态样本。核对中文批注、技能形态、图标风格与模态。记录首次和后续请求耗时、网络环境、样本量、成功数、超时数及错误分类。区分平台网关和业务拒绝，真实环境未测项不能填写通过。若只有一个出口，不推断全国可用性。
4. 回归运行 node tests/unit/cloud-share-desktop.test.js、node tests/unit/cloud-share-contract.test.js、npm.cmd run lint、git diff --check -- . ':(exclude)examples/axes/**' 及新增测试。确保新增文件单独检查。不要并行运行 Electron。不要修改既有断言或门槛。
5. 交付 docs/1.1.0/cloud-share/S7-handoff.md 与 S7-evidence.json。列明改动、部署方式、免费额度和续期风险、脱敏接口证据、测试结果、未验证项、临时数据清理、当前端点开关、停用与回退步骤。若开放测试地址需要留给主 Agent 验收，单独私下交接并明确停用时间，未获保留确认则测试后关闭 URL 化。禁止把真实账户、云配置、凭据或完整地址写入仓库。
6. 给出明确结论。只有默认 HTTPS 直连和真实 S3 跨进程往返均通过，才可建议进入 S8。若缺登录、授权或网络条件，交付所有本地成果，指出唯一下一步或具体阻塞。S9 仍需主 Agent 执行真实桌面双机、公网及发布前验收。不得自行宣称上线。

官方参考
- https://doc.dcloud.net.cn/uniCloud/price.html
- https://doc.dcloud.net.cn/uniCloud/http
- https://doc.dcloud.net.cn/uniCloud/quickstart
