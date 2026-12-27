# WWAxis 1.1.0 · S1–S10 云端分享

**S7–S9 已通过支付宝云公网及宿主机与 Win11-Codex 双向验收。S10 已沿用支付宝云免费空间，保留 URL 化。** [S6 Cloudflare 接入](S6-handoff.md)仍受网络可达性限制。正式构建时注入核准地址，源码默认离线。本专项独立计数，保留原 16 项发布清单。下方勾选表示已经主 Agent 验收，交接报告不自动视为通过。

- [x] S1 主 Agent 梳理本机分享路径，确定协议草案、兼容策略和分工。首次联调前用真实 Share.encodeAxis 输出核对样本。
- [x] S2 [Agent A · Workers 与 D1](S2-worker.md) 实现生成、查询、过期与防滥用。
- [x] S3 [Agent B · 桌面网络桥](S3-desktop.md) 实现受限请求、超时与错误分类。
- [x] S4 [Agent C · 分享与导入界面](S4-ui.md) 完成用户授权、预览、导入和离线回退。
- [x] S5 [Agent D · 独立验收](S5-tests.md) 完成契约、兼容、隐私和故障测试。
- [ ] S6 [主 Agent · 集成与部署验收](S6-integration.md) 完成接线、测试环境部署、跨机双向验证及上线决策。

- [x] S7 [支付宝云测试空间](S7-handoff.md)完成公网接口及跨进程服务验证。
- [x] S8 [桌面客户端接入](S8-handoff.md)完成同机两个独立 Electron 进程的真实公网界面往返。
- [x] S9 [隔离目录包双机验收](S9-handoff.md)通过双向分享、导入及离线链接回退。
- [x] S10 [生产配置与清理](S10-handoff.md)完成本机正式构建接入、随机盐配置、云端定时验证与合成数据清理。

## 开工方式

A、B、C 可同时编写代码，D 可先准备样本和验收矩阵。各 Agent 仅运行自己的单测。实际 Electron 测试按 C、D、主 Agent 顺序独占运行，开跑前由主 Agent 协调。工作区已有大量未提交改动，可能有同名文件，先阅读现状并保留他人工作。发现契约冲突先登记和通知主 Agent，不私自变更接口。

各任务书可单独转发，执行前必须读本文件。保持 1.1.0。禁止读取或修改 examples/axes/、真实存档、用户凭据。仅用合成数据与独立临时目录。未获授权不连接云账户、不建远程资源、不上传轴、不公开部署、不提交推送、不打包发布、不重置工作区。不要将密钥、真实分享码、完整轴内容、原始 IP 写入仓库或日志。禁止并行运行 Electron 测试。不要关闭用户窗口。不要改无关模块或降低测试门槛。

根 package.json、锁文件、tests/run-all.mjs、index.html、desktop/main-preload.js、desktop/ipc/register-all.js、公共语言包、全局 CSS 入口、主清单和发布配置由主 Agent 独占。新增脚本尚未接线导致结构、契约或依赖图检查失败时，记录具体缺口，主 Agent 随后接线复核。遵守项目文件预算，新增模块有效代码不超过 500 行。

## S1 统一约定

1. 桌面版通过主进程访问固定 HTTPS 服务。浏览器及静态版首期保留离线链接、文件、可用的旧本机码。保留 server/server.js 仅监听回环地址及现有 /api/shares。不得放宽 CSP、Host、Origin 或暴露本机端口。应用启动、编辑、播放、弹窗打开均不得发起云请求。
2. 云端码和旧本机码使用独立入口。已配置云服务的桌面版默认选择云端码，点击明确的查询按钮才联网。旧本机码仅由 Api.getShare 查询。严禁自动二次查询另一来源、自动上传旧码或把本机码当作跨设备码。未配置时给出可用的离线方法。
3. 云端只传当前轴的 Share.encodeAxis 输出，字段名 payload，标准 Base64 字符串，无链接前缀。先对照 js/share.js 实际编码和 tests/unit/share.test.js；传输信封版本 schema 为 1，与分享 v3、文件 v4 各自独立。保持原有链接解码和 .wwaxis 兼容。验证团队、双段、两段各最多 200 步、键位、批注、循环、条件、变量、角色模态、形态及图标风格。非协议字段不可随意上传。自定义素材、角色包文件、个人轴库、路径及设备信息不随轴上传。超限或会静默丢失重要字段时提示改用文件。
4. POST /v1/shares 接收 JSON {"schema":1,"payload":"…"}，成功 201 返回 {"schema":1,"code":"ABC234","expiresAt":"<UTC ISO 8601>"}。GET /v1/shares/ABC234 成功 200 返回上述对象及 payload。示例码仅作测试。无枚举列表。错误 JSON {"error":"NOT_FOUND"}。400 INVALID，404 NOT_FOUND（含过期），413 TOO_LARGE，429 RATE_LIMITED（带 Retry-After 秒数），503 UNAVAILABLE。统一 no-store。POST 原始 UTF-8 请求体上限 128 KiB，GET 响应上限 132 KiB。服务端时间决定有效期 30 天。
5. 码为 6 个字符，字母表 ABCDEFGHJKLMNPQRSTUVWXYZ23456789。输入去首尾空格、转大写，拒绝其他值。无需登录，持码可读，不能当作私密存储。上传按钮旁明确告知轴内容含批注、有效期、第三方云服务和不适合敏感信息。首期建议生成每来源每分钟 5 次、查询 30 次，连续无效查询需限速。多用户共用出口可能误限，参数要可调整。
6. 桌面桥 window.wwDesktop.cloudShare 提供 getStatus()、create(payload)、get(code)，均返回 Promise。状态为 {configured:boolean}，仅本地读配置。成功 {ok:true,code,expiresAt}，查询另带 payload；失败 {ok:false,error,retryAfterSec?}。除服务端错误外客户端可返回 NOT_CONFIGURED、NETWORK、TIMEOUT、BAD_RESPONSE。IPC 通道 cloud-share:status、cloud-share:create、cloud-share:get。渲染进程不能指定 URL、请求头或凭据。关闭弹窗后忽略过期响应，不能保证已发出的创建请求被撤回。

## 交接格式

在本目录新增各自的 S编号-handoff.md，列出变更文件、接口、接线补丁、实测命令与通过/失败数、未验证范围、遗留风险及回退方法。报告必须区分模拟、真实本地服务和线上实测。不要把预期结果写成已通过。