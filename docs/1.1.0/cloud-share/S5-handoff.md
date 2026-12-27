# S5 交接 · 云端分享独立验收

**状态：测试体系已完成并在本地执行通过；真实云服务、真实跨机与接线后的正式窗口复跑仍待主 Agent。** 未提交、未推送、未打包、未部署，未改动任何被测实现。

## 1. 新增文件（仅任务允许范围）

| 文件 | 说明 |
| --- | --- |
| `tests/cloud-share/fixtures.cjs` | 合成轴构造器 + 真实 `Share` / `AxisFile` 装载 |
| `tests/cloud-share/build-samples.cjs` | 生成可复用样本（A/B/C 可直接取用） |
| `tests/cloud-share/samples/` | 25 个样本加 1 份清单（S6 按实际文件数修正）：轴 JSON、Base64 负载、`.wwaxis`、六角色模态、旧协议、128 KiB 边界、`manifest.json` |
| `tests/cloud-share/fake-d1.cjs` | 契约测试用的最小 D1 替身 |
| `tests/cloud-share/worker-joint.test.mjs` | 真实本地 workerd + 本地 D1 + 两个独立本机后端联调 |
| `tests/cloud-share/README.md` | 样本表、运行方式与接线状态说明 |
| `tests/unit/cloud-share-contract.test.js` | 假桥 + 假 D1 契约单测（S3 ↔ S2 Worker 处理函数） |
| `tests/e2e/cloud-share.test.js` | 两个独立 Electron 窗口 / 分区 / 本机后端 + 主进程假云服务 |

未修改 `js/app-cloud-share.js`、`desktop/cloud-share/*`、`cloud/share-worker/*`、他人测试、`tests/run-all.mjs`、根 `package.json`。样本全部为合成数据，未复制真实用户轴。

## 2. 覆盖矩阵（对照任务书六项）

| 任务要求 | 覆盖用例 |
| --- | --- |
| 1. 两个独立客户端、双存储、同一临时云服务；旧码另一机找不到、新码双向读、同码不同内容不串库 | E2E：两个窗口分别加载独立本机后端（不同端口 / 数据目录）与独立分区，共享主进程假云；契约：两客户端实例；联调：两个 S3 服务 + 两个真实本机后端进程；旧码跨机 404、云端码双向读、不同内容得到不同码且同码内容不可变 |
| 2. 双段、形态、角色模态、图标风格往返 | 契约：0/1/200/201 步、`enhanced-*` 形态、六角色模态、`game/action` 图标、双键数组、`Ctrl+` 组合、`Mouse2`；E2E：200 步导入后形态与图标风格恢复 |
| 3. 200 步长轴、中文批注、自定义键位、128 KiB 边界 | 契约：200 步双向、边界样本 129,697 字节可上传/回读、324,897 字节被拒；E2E：超限提示改用 `.wwaxis`、零创建请求、无部分写入；文件层：201 步被拒、200 步 `.wwaxis` 往返 |
| 4. 过期、无效、冲突、限流、断网 | 契约：过期、格式非法码、未知码、429、503、超时、跳转/HTML/坏 JSON/超大响应；E2E：404 / 429 倒计时 / 超时 / 重复确认只发一次 / 查询中禁用输入 / 关闭后迟到响应不渲染；联调：真实 D1 过期 404、限频 429、服务关闭 NETWORK、慢响应 TIMEOUT |
| 5. 隐私、异常数据、草稿保护 | E2E：上传仅 `schema+payload`、负载键白名单、无本机路径/轴名、未配置零请求、预览取消不改草稿、脚本样式文本原样、超限无部分写入；契约：缺包 ID 保留、特殊字符逐字一致 |
| 6. 离线分享 / 文件 / 本机码回归 | 契约：v1/v2 旧链接解码、离线链接往返、`.wwaxis` 解析与缺包提示；E2E：未配置云端时离线链接仍可导入；本机码同机可读、跨机 404、不会被当作云端码 |

## 3. 实测证据

环境：Windows，Node 26.13.1，Electron 桌面运行时，wrangler 4.177.0 / workerd 1.20261217.1（仅 `cloud/share-worker` 内依赖）。

```bash
node tests/unit/cloud-share-contract.test.js   # 假桥 + 假 D1
node tests/cloud-share/worker-joint.test.mjs   # 真实本地 Worker + 本地 D1
electron tests/e2e/cloud-share.test.js         # 双客户端 UI
```

| 层 | 结果 | 性质 |
| --- | --- | --- |
| 契约单测 | **80 / 80 通过** | 模拟：假传输 + 假 D1，不启动进程 |
| Worker 联调 | **21 / 21 通过** | 真实本地：workerd + 本地 SQLite 形式的 D1 + 两个本机后端进程 |
| 双客户端 UI | **34 / 34 通过** | 真实 Electron 页面 + 假云桥（主进程内存），两个独立窗口与后端 |
| 合计 | **135 / 135** | 线上云服务：**0 项验证** |

说明：E2E 输出 `接线状态: injected`，表示 `index.html` 尚未引入 `js/app-cloud-share.js`，测试现场注入并手工初始化；注入路径与产品初始化使用同一 `AppCloudShare.init` 参数形状。联调测试通过注入传输把固定 HTTPS 源指到本地 workerd，产品路径未被改写。

## 4. 发现的缺陷 / 契约差异（未改产品，交主 Agent 决策）

1. **S4/S3 尚未接线（阻塞正式窗口）**：`index.html` 无 `js/app-cloud-share.js`，`desktop/main-preload.js` 无 `cloudShare`，`register-all.js` 未注册 `cloud-share-ipc`。当前点分享仍走旧弹窗。复现：主窗口 → 分享 → 只有「生成哈希链接 / 生成本机码」。E2E 以注入方式先行验证 S4 逻辑，接线后需复跑。
2. **S2 接受 v1/v2 负载，S3/S4 只接受 v3**：直接 `POST /v1/shares` 一个 v1 负载会 201，但生成的码在导入端会报「无法解析或版本不受支持」，形成不可用码。复现：用 `samples/payload-old-v1.txt` 直接 POST → 201；再在 UI 查询该码 → DECODE 错误。建议 S2 把版本收紧为仅 3（产品改动由主 Agent 决定）。
3. **S3 超大负载返回 INVALID 而非 TOO_LARGE**：解码字节上限先于信封体积检查，300+KB 负载返回 `INVALID`；界面在调用桥之前已用 `TOO_LARGE` 文案拦截，用户可见行为正确。仅记录，不建议为此改 S3。
4. 未登记的形态键（如给未配置该招式的角色写 `enhanced-normal1`）会在导入规范化时被丢弃，这是既有产品口径；样本改用已登记的 `jiyan/enhanced-ultimate` 验证真实恢复路径。

## 5. 接线补丁建议（主 Agent 执行）

根 `package.json`（本 Agent 未改）：

```json
"test:cloud-contract": "node tests/unit/cloud-share-contract.test.js",
"test:cloud-worker": "node tests/cloud-share/worker-joint.test.mjs",
"test:e2e:cloud-share": "electron tests/e2e/cloud-share.test.js"
```

`tests/run-all.mjs`：

- 单测段追加 `cloud-share-contract`（纯 Node，秒级）。
- `cloud-share-worker` 联调放在单测之后、Electron 之前；前置 `npm ci --prefix cloud/share-worker`（约 40 秒一次）。
- E2E 加入串行清单，**不得与其他 Electron 测试并行**；脚本自建临时 userData、端口与后端进程，结束后自动清理。

接线后复跑 E2E：应输出 `接线状态: product`。若主 Agent 的 preload 通过 `contextBridge` 暴露只读 `wwDesktop`，页面内覆盖假桥会失效，需要在测试 preload 中额外暴露 `__testCloud` 并改用产品桥——届时按实际接线调整 E2E 的 bridge 注入段即可，其余断言不变。

## 6. 未验证范围

- 真实 Cloudflare 线上服务、远程 D1、国内网络线路、VMware 双机跨设备（主 Agent 负责）。
- 操作系统级断网（已用服务关闭 / 超时模拟）；真实 TLS 传输端到端（S3 单测覆盖协议分类，联调用注入传输绕过了 HTTPS）。
- 剪贴板写入结果、拖拽文件选择器 UI（文件格式与 200/201 步在数据层已验证）。
- 浏览器版、移动端、代理环境。
- 真实 D1 下强制同码碰撞（随机源不可控；S2 单测覆盖重试与耗尽）。

## 7. 遗留风险

1. E2E 依赖现场注入，接线改动可能影响初始化顺序；已用 `typeof AppCloudShare` 分支兼容，仍需接线后复跑确认。
2. 假云桥在内存中共享，不经过真实 HTTP、TLS、平台限速；真实链路仍以 S2/S3 单测与联调为准。
3. 联调与 E2E 会启动 workerd / 本机后端子进程；异常中断时依赖 `taskkill /T` 清理，建议 CI 加超时。
4. 样本含 324KB 超限 JSON，仓库体积增加约 1 MB；如不需要可只保留生成脚本。
5. 两个客户端同码不同内容场景由「不同内容生成不同码 + 同码内容不可变」间接证明；真实服务端无更新接口，无法覆盖同码改写。

## 8. 回退方法

- 删除 `tests/cloud-share/`、`tests/unit/cloud-share-contract.test.js`、`tests/e2e/cloud-share.test.js` 与本文件即可完全回退；无产品代码、无根配置改动。
- 测试产生的临时目录位于系统临时目录（`wwaxis-cloud-e2e-*`、`wwaxis-s5-*`），可直接删除。

## 9. 阻塞项

- 待主 Agent 完成 `index.html` / preload / IPC 接线后才能做正式窗口串行复跑。
- 待 S6 提供真实服务地址与账号后，才能执行线上与跨机验收；本 Agent 未连接任何云账号。
