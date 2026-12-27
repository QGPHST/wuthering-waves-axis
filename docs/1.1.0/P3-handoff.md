# WWAxis 1.1.0 · P3 内存优化交接

> 2026-12-22 · 源码版本保持 `1.1.0`；未提交、未推送、未打包、未发布、未新增依赖。
> 仅使用临时 `userData` 与合成样例（1 椿 / 2 散华 / 3 守岸人），未读取、修改、截图或复制 `examples/axes/`、真实存档与用户配置；未触碰其他 Agent 的改动。
> 未修改 `package.json`、`package-lock.json`、`tests/run-all.mjs`、`docs/1.1.0/README.md`、`.github/workflows/release.yml`、图标、角色数据与性能门槛。

## 0. 状态

- [x] 确认 Agent A 已释放 Electron 并停止分轨改动（`Agent-A-lane-timing-handoff.md`，0 个 Electron 进程），记录 HEAD 与基线文件校验值。
- [x] 优化前采集：画像 3 轮 → `P3-before.json`；`test:perf` 3 轮（逐轮副本）；压力 / 悬浮窗强制重建 / 默认回收 / 5 分钟双窗各 1 轮；新增热点探针 `tests/perf/p3-probe.js` 基线。
- [x] 热点定位、单因素实验与产品优化：仅保留按键谱耗时编辑原地刷新；其余实验（按键谱滚动读写批处理、时间轴卡片 DOM 复用原型、超长组虚拟化）无可验证收益或越界，已撤回 / 未实施。
- [x] 优化后采集：画像 3 轮 → `P3-after.json`；`test:perf` 3 轮 + 补充 3 轮；四项专项按原时长执行（双窗 5 分钟成功 1 次，另 2 次环境中断保留）。
- [x] 等价行为测试与串行回归全部通过（见第 5 节）。
- 交付文件：`docs/1.1.0/P3-before.json`、`P3-after.json`、`P3-memory-comparison.md`、本文件；新增 `tests/perf/p3-probe.js`；修改 `js/timeline-keys-view.js`、`tests/e2e/editor-keys-warnings.test.js`、`tests/perf/memory-stress.js`（1 行防遮挡保护）。

## 1. 测量环境

| 项目 | 记录 |
| --- | --- |
| 时间 | 2026-12-22 14:02–15:05（Asia/Shanghai） |
| HEAD | `df534de180bb1c2e14c29711da8861f66b1cbebc`（工作区含未提交的 1.1.0 开发成果 + 其他 Agent 改动） |
| OS / 屏幕 | Windows 11（NT 10.0.26300）×64；主屏 2048×1152；AppliedDPI 120（125%） |
| GPU | NVIDIA GeForce RTX 4060 Laptop（另有 MuMu / ToDesk / GameViewer 虚拟显示适配器）；GPU 默认硬件加速 |
| 运行时 | Node v26.13.1 · Electron 45.7.0 · PowerShell 5.1 |
| 采样环境 | 测试进程未设置 `CI`、`ELECTRON_RUN_AS_NODE`；每个脚本独立临时 userData；所有 Electron 用例严格串行；采样期间同机存在 IDE/其他 Agent 进程（可用物理内存 1.4–2.3 GB / 16 GB） |
| 窗口 | 画像 1180×760；`measure.js` 1280×800；`p3-probe` 1180×760；专项脚本使用各自既有窗口（均未改窗口大小或功能） |
| 素材状态 | 工作区当前素材（61 角色头像 / 技能图标等），前后使用同一工作区未更换资源 |

开工时记录的相关文件 SHA-256 前 12 位：`timeline-keys-view.js 055D5C35486A(418)`、`timeline-keys.js 587CF0E0C238`、`timeline-time-view.js 23D443542E98`、`timeline-render.js C0946C924085`、`timeline-virtual.js B5543847B6D4`、`measure.js 98CD25565184`、`budget.mjs F39A96AE25BC`、`memory-profile.js 8B934384CA24`、`memory-stress.js 72A1D89D122A(454)`、`memory-overlay.js DAC3EB3187A8`、`memory-overlay-default.js F4B4C4BD2D19`、`memory-dual-window.js 9247E17DBA85`、`memory-budget.mjs 8824399528B2`。

## 2. 基线与优化前后核心数据

完整表格、各阶段范围、分进程拆分与口径说明见 [P3-memory-comparison.md](P3-memory-comparison.md)。摘要：

| 指标 | 优化前（3 轮中位/范围） | 优化后（3 轮中位/范围） | 绝对变化 / 百分比 | 说明 |
| --- | --- | --- | --- | --- |
| **按键谱耗时编辑 私有峰值（微基准 3 次）** | **182.1 MB（180.8–185.5）** | **145.1 MB（144.0–147.8）** | **−37.0 MB / −20.3%** | 唯一可归因于本次代码的真实收益 |
| **按键谱耗时编辑 GC 后私有增长（微基准 3 次）** | **10.9 MB（3.5–11.7）** | **4.0 MB（3.3–4.1）** | **−6.9 MB（中位）** | 同上 |
| **按键谱耗时编辑 工作集峰值（微基准 3 次）** | **310.1 MB（247.4–314.1）** | **272.3 MB（271.1–277.6）** | **−37.8 MB** | 同上 |
| 按键谱耗时编辑 DOM / 监听器 / CDP 节点变化 | 2384 / 846–855 / +0 | 2384 / 846–855 / +0 | 0 | 无泄漏；节点持续复用 |
| 预算内存 Browser + Tab（`test:perf`，硬门槛 <250） | 176.0 MB（175.0–219.6） | 222.4 MB（221.9–241.2） | +46.4 MB（工作集漂移，**私有 114.1 → 114.1 不变**） | 3/3 通过硬门槛；after 补充 3 轮 171.2 / 222.7 / 170.1 |
| 预算 Browser + Tab 私有内存 | 114.1 MB（114.0–115.1） | 114.1 MB（113.3–114.9） | 0.0 MB | 稳定口径，说明工作集漂移非代码 |
| 预算全部进程工作集 | 288.3 MB（277.8–401.9） | 409.1 MB（407.9–430.7） | +120.8 MB（GPU/渲染 WS 漂移） | 未触及的 GPU 进程 68.7→134.3 |
| 热首屏 / 分轨 fps / 按键谱 fps | 276 ms / 235.0 / 180.2 | 116 ms / 239.5 / 226.6 | 均远优于 700 ms / 55 fps | after 按键谱 fps 波动减小（无滚动路径改动，环境更少遮挡） |
| 按键谱挂载 / 全轴遍历 | 40 / 40 组 / 200-200 | 40 / 40 组 / 200-200 | 不变 | 3/3 通过 |
| 切换后 DOM / 时间轴节点 / Heap | 2399 / 420 / 9.5 MB | 2399 / 420 / 9.5 MB | 不变 | `test:perf` |
| 画像热启动 Browser+Tab / 全进程（GC） | 205.3 / 340.2 MB（私有 101.4） | 224.4 / 396.6 MB（私有 101.6） | WS 漂移；私有 +0.2 | 未改启动路径 |
| 画像完整交互后空闲 Browser+Tab / 全进程 | 237.0 / 376.3 MB（私有 145.2） | 237.8 / 379.5 MB（私有 146.2） | +0.8 / +3.2 MB（+0.3% / +0.9%）；私有 +1.0 | 噪声内 |
| 画像 200 步按键谱 / 时间轴 DOM·节点·监听器 | 2383/405/846 · 2326/348/— | 2383/405/846 · 2326/348/— | 不变 | 12 个阶段前后全部一致 |
| 压力：编辑+撤销 40 轮 GC 后增长 | 内存 +2.4 / 私有 +2.4 MB | +2.9 / +3.5 MB | 达标（≤8 MB） | 10 步分轨路径，未改 |
| 压力：四视图切换 30 轮 GC 后增长 | 内存 +14.0 / 私有 +18.7 MB | +31.4 / +27.3 MB | 单轮噪声，未改该路径 | 自然峰值 305.6→304.4 |
| 悬浮窗强制重建 10 轮私有增长 | 40.7 MB（Browser +40.6 / Tab 0.0） | 43.1 MB（Browser +39.6 / Tab +3.5） | 未达 ≤20 MB，量级同 P2（38.8） | 10/10 回收、残留 0 |
| 默认 30 秒复用 / 超期回收 | 10/10 同窗同 PID，30088 ms 回收 | 10/10，30064 ms 回收 | 正常 | 残留 PID 0 |
| 5 分钟双窗跟练 | 300,007 ms / 推进 327 / 检查全 true | 300,017 ms / 推进 327 / 检查全 true | 正常 | 工作集/私有受裁剪波动，不据此宣称收益 |

**前后工作集读数的环境漂移**：before 阶段（14:02–14:12）整机内存压力更大、Windows 工作集裁剪更明显（如 `test:perf` 渲染进程 WS 72.0–116.6 MB、GPU WS 51.2–130.6 MB）；after 阶段（14:38–15:05）裁剪较少（渲染 119.1–138.1 MB、GPU 134.1–137.5 MB）。同一漂移也出现在未改动路径（热启动、团队 10 步、分轨 200 步等画像阶段全部 +20–40 MB），而 Browser 主进程 WS（103.0–103.1）、Utility（51.6–52.1）、Browser+Tab 私有（114.1）、DOM/节点/堆完全不变。after 补充轮 4、6 又出现被裁剪读数（171.2 / 170.1 MB）。因此本轮不把工作集前后差值记为优化收益或回归，优化结论以上表微基准、私有内存与行为回归为准。

## 3. 热点证据与已撤回实验

1. **保留：按键谱耗时编辑整板重建（真实热点）**
   - 证据：`p3-probe` 基线（200 步 40 组 × 5 步，40 轮 `setStepDuration`×2 + `undo`×2 + `redo`×2）Browser+Tab 私有峰值 180.8–185.5 MB（编辑前 125–131 MB，+约 55–60 MB 瞬时分配），GC 后仍残留 +3.5–11.7 MB；而按键谱卡片本身不显示耗时，编辑耗时只需刷新摘要、警告与选区。对比：10 步分轨局部更新路径压力增长仅约 +2.4 MB。
   - 修改：`js/timeline-keys-view.js` 的 `prepare()` 在“按键谱视图 + 看板存在 + 同 documentId + 去除 `duration` / `params.duration` 后的签名一致”时进入 `refreshDurationOnly()`：刷新 `.tl-summary`（`TimelineSummary.refresh`）、原地更新已挂载卡片的警告标记 / `data-tip` / `aria-label`、同步选中态与游标；`mountGroup` 在快速路径下按最新 `byStep` 警告映射标记新挂载卡片；结构、搜索、语言、队伍、键位、角色包或文档变化仍走原完整重建（`stash` / `render`）。`signature(state, ignoreDuration)` 新增可选参数，原签名输出不变。
   - 代价与边界：每次完整渲染/恢复多一次签名序列化（约 15 KB 字符串，可忽略）；快速路径保留当前看板 DOM 与已挂载卡片，`builtSig` 同步更新以便离开按键谱后 stash 复用；重新进入后 `documentId` / `baseSig` 在恢复分支同步。仅覆盖当前视图的耗时变化；插入/删除/重排、切段、切视图、搜索变化均回退原路径（新增测试验证 `removeStep` 结构变化触发重建）。
2. **撤回：按键谱滚动窗口读写批处理**（`refreshWindow` 先批量测量再挂载/卸载，拟定减少同步布局）
   - 实测：`scrollKeysTypical` 前后 3 轮 fps 224.6（222.7–230.1）vs 224.1 / 207.8 / 222.6，无稳定收益（另一次 230.1 高于基线中位）；已完全回退，`timeline-keys-view.js` 恢复基线后再实施保留项（保留项哈希 `02B7F34ED5B6`；实验数据在 `after\experiment-reverted`）。
3. **撤回：时间轴卡片 DOM 复用原型**（`TimelineTimeView.createCard` 按 `segment:index` 复用节点）
   - 实测编辑私有峰值 188.5 → 207.0 MB、GC 后增长 28.3 → 24.1 MB（无改善，仍受重新挂载布局/绘制影响），未写入产品代码；实验数据在 `before\experiment-reverted\p3-proto-*.json`。
4. **未实施：按键谱单一超长组行级虚拟化**
   - 实测单组 200 步完整挂载 200 卡仅比典型 40 组虚拟窗口多约 278 个时间轴节点、GC 后私有 114.6 vs 114.9 MB（噪声内），滚动 240 fps；198 注释 + 2 技能同样 240 fps、114.7 MB。收益不可验证且会改变 flex-wrap 换行高度语义，未改动（P2 的“最大组 >40 回退完整挂载”保持不变）。
5. **未改动：时间轴视图 200 步编辑（真实热点，但越界共享模块）**
   - 证据：`p3-probe` 40 轮编辑/撤销在时间轴 200 步视图：私有峰值 184–195 MB（编辑前 102–108 MB），GC 后私有增长 **26.7–30.0 MB**（工作集峰值 311–323 MB）；198 注释 + 2 技能峰值 179 MB、增长 13.0 MB；对照 10 步静态时间轴峰值 155.9 MB、增长 2.7 MB（前 137.2）。计数显示 1 次 `setStepDuration`：`TimelineRender.render` 1 次，但 `TimelineTimeView.createCard` 被调用 **31 次**（约 15 张首次绘制 + 约 16 张在 `TimelineVirtual.bind → refreshAll(true)` 时清空重绘），`analyzeCurrent` 2 次；10 步静态只创建 10 次。分轨 200 步编辑同样有高分配（峰值 186–241 MB、增长 9.1–11.5 MB），扁平均 198–205 MB / 3.7 MB。
   - 未修改原因：修复点在共享模块 `js/timeline-render.js`、`js/timeline-virtual.js`，按任务边界交主 Agent 协调（方案见第 9 节）。
6. **未改动：图片解码 / 缓存与悬浮窗生命周期**：画像 `decodedPixels` 前后稳定（按键谱 569,032 px、空闲约 732,616 px）；未发现随换队 / 视图 / 角色包无界增长的 JS 图片缓存；悬浮窗强制重建 / 默认回收 / 双窗与 P2 同量级，无新增可归因热点，未改。

## 4. 修改清单（可单独回退）

| 文件 | 状态 | SHA-256 前 12 位 / 行数 | 说明与回退 |
| --- | --- | --- | --- |
| `js/timeline-keys-view.js` | 修改 | `02B7F34ED5B6` / 482 行（有效 467 / 500） | 新增 `stepSigPart`、`signature(state, ignoreDuration)`、`stripCardWarnings`/`applyCardWarnings`、`refreshDurationOnly`；`mountGroup` 在快速路径按当前警告映射刷新；`render` 的 `ctx` 增 `documentId`/`baseSig`/`warnByStep`；`prepare` 先尝试原地刷新并在 stash 恢复分支同步 `documentId`/`baseSig`。**回退**：删除上述新增函数与字段，恢复 `signature(state)` 单参数、`mountGroup` 原循环、`prepare` 原三行判定即可（或对照 `docs/1.1.0/P3-handoff.md` 的改动清单手工撤销；不要 reset 整个工作区）。 |
| `tests/e2e/editor-keys-warnings.test.js` | 修改 | `21E18E705D20` / 1736 行（新增约 100 行） | 第 1369–1465 行附近新增“按键谱时长编辑原地更新”4 项检查：原地刷新摘要/警告与全新渲染等价、节点复用、撤销重做一致、结构变化回退重建。原断言未删改。**回退**：删除新增块（`console.log('\n按键谱时长编辑原地更新')` 至对应 4 个 `check`）即可；该项通过后 E1/E2 为 38 项（原 34 项）。 |
| `tests/perf/memory-stress.js` | 修改（1 行 + 注释） | `C748F8EFFD15` / 456 行 | 在窗口创建后补 `win.setIgnoreMouseEvents(true)`（与 `measure.js` 第 357 行一致），防止长跑时窗口被其他窗口遮挡触发 Chromium 渲染节流。不改变采样阶段、轮次、字段或门槛。**回退**：删除该行与注释即可；after 第一次压力运行（节流 107 s、异常 -95 MB）已作为无效数据保留在 `stress-after-1.json`，重跑有效数据为 `stress-after-2.json`（25.5 s）。 |
| `tests/perf/p3-probe.js` | 新增（诊断工具，未加入 npm 脚本 / 默认测试） | `F5DDE658ACA4` / 511 行 | 场景：`keysTypical` / `keysSingle` / `keysNotes`、`keysBoundary`（79/80/81、40/41、典型 200）、`ramp` 滚动帧率、`timeEdit` / `keysEdit200` / `timeEditNotes` / `timeEdit10` / `lanesEdit200` / `flatEdit200`（40 轮编辑撤销）与单次 `renderCount`。支持 `--out=`、`P3_PROBE_ONLY=edit|scroll`。**回退**：直接删除文件；不参与运行时代码。 |
| `docs/1.1.0/P3-before.json` / `P3-after.json` | 新增交付 | `4F93FC1607C7` / `0C806380120B` | 3 轮画像汇总（`memory-budget.mjs` 生成）。 |
| `docs/1.1.0/P3-memory-comparison.md` / `P3-handoff.md` | 新增交付 | — | 本报告与本文件。 |

未改动的文件（与开工哈希一致）：`js/timeline-keys.js`、`js/timeline-time-view.js`、`js/timeline-render.js`、`js/timeline-virtual.js`、`tests/perf/measure.js`、`budget.mjs`、`memory-profile.js`、`memory-overlay.js`、`memory-overlay-default.js`、`memory-dual-window.js`、`memory-budget.mjs`，以及分轨专属文件（归 Agent A）与其他 Agent 的文档 / 配置改动。

## 5. 功能回归（串行，清除 CI 与 ELECTRON_RUN_AS_NODE，逐条核对退出码）

| 命令 | 退出码 | 结果 |
| --- | --- | --- |
| `npm.cmd run lint` | 0 | 通过 |
| `npm.cmd run test:unit:timeline-keys` | 0 | 按键谱分组单测 12/12 |
| `npm.cmd run test:unit:timeline-time` | 0 | 时间轴坐标单测 28/28 |
| `npm.cmd run test:unit:contract` | 0 | 模块契约 19/19 |
| `npm.cmd run test:unit:structure` | 0 | 结构预算 7/7（`timeline-keys-view.js` 有效 467 ≤ 500，原始 482 ≤ 700） |
| `npm.cmd run test:e2e:main` | 0 | 主窗口集成 192/192 |
| `npm.cmd run test:e2e:keys-warnings` | 0 | E1 按键谱与 E2 警告定位 38/38（原 34 + 新增 4） |
| `npm.cmd run test:e2e:compatibility` | 0 | G1 兼容与体验 93/93 |
| `git diff --check -- . ':(exclude)examples/axes/**'` | 0 | 无输出 |

- 专项性能结果：before `test:perf` 3/3 通过；after 主 3 轮 3/3 通过、补充 3 轮 3/3 通过；`test:perf:memory:stress` 有效 1 次通过；`overlay` / `overlay-default` 通过且 `checks` 全 true；`dual --minutes=5` 有效 1 次通过（`checks` 全 true）。
- 新增等价断言验证：原地刷新后每张已挂载卡片的 `has-warning` / 徽标文本 / `data-tip` / `aria-label` 与 `Timeline.load` 强制全新渲染逐项一致；摘要总时长、分段时长、警告计数一致；撤销/重做节点持续复用；`removeStep` 结构变化触发重建且步数 199。按键谱原有搜索、多选、警告定位、边界挂载、滚动遍历断言全部保持并通过。

## 6. 未达目标

1. **常规预算采样稳定 ≤230 MB**：before 3/3 轮 ≤230（175.0 / 176.0 / 219.6，中位 176.0）；after 主 3 轮 2/3 ≤230（221.9 / 222.4 / 241.2，中位 222.4），补充 3 轮 3/3 ≤230（171.2 / 222.7 / 170.1）。after 6 轮中 1 轮 241.2 超 230 但低于 250 硬门槛；私有内存中位 114.1 MB 前后不变，工作集差异来自 OS 裁剪状态（同阶段未触及的 GPU/渲染 WS 也整体偏高）。未通过改门槛或强制 GC 处理。
2. **热启动 ≤210 MB / 全部进程 ≤380 MB**：before 205.3 / 340.2 达标；after 224.4 / 396.6 未达（私有 101.4 → 101.6 不变，工作集漂移；非本轮路径）。
3. **空闲较 P1 基线降 ≥15%**：按当前环境读数为 237.0 / 237.8 MB vs P1-before 293.1 MB（−19.1% / −18.9%），但 P1 基线采集时主屏为 2560×1440，与当前 2048×1152 不完全可比；相对本轮 P3 基线为 +0.3%，未降；本轮优化目标是编辑瞬时分配而非空闲稳态。
4. **视图切换增长 ≤10 MB**：画像口径 10.8 → 13.2 MB（噪声带内），未达；未改该路径。
5. **悬浮窗强制重建相对首开前 ≤20 MB**：40.7 → 43.1 MB，未达；为透明窗口首次创建的一次性 Chromium 高水位，10/10 回收且无残留 PID。
6. **时间轴视图 200 步编辑增长 ≤ 8 MB 级**：GC 后私有增长 14.8–30.0 MB（峰值 182–195 MB），问题真实存在但修复需改共享模块，本轮未处理（见第 9 节）。

## 7. 未测项与遗留风险

- 未跑全量 `npm.cmd run verify`、其余 Electron 套件（overlay / character-drawer / skills / editor-advanced / practice / tray）与全量单测（按任务书留给主 Agent 在合并候选上串行执行）；未测真实游戏、实体键鼠、混合 DPI 多屏、输入法、小时级长时间挂机与极端内存压力。
- 单机单屏环境（含虚拟显示适配器）；同机后台进程与 Windows 工作集裁剪导致前后工作集读数不可严格横比，已用私有内存 / DOM / 堆 / 微基准交叉归因；未使用强制 GC 或清空工作集来"修正"读数。
- 压力 / 悬浮窗 / 双窗各仅 1 轮有效数据（非本轮改动目标，按最低要求执行）；after 双窗前 2 次因环境中断（提前最小化 / 渲染进程消失）作废并保留，第 3 次完整通过；若主 Agent 要求 3 轮匹配复测需另行安排。
- 按键谱快速路径依赖 `baseSig`（去除 `duration` / `params.duration` 的签名）与 `documentId`、`TimelineSummary.refresh`（`sumKey` 含警告总数 / 层数 / 触发数）判定：若耗时变化改变了警告总数或层数 / 触发数，会回退完整重建（行为正确，仅少一次快速路径收益）；同名队伍 / 搜索 / 语言 / 键位 / 角色包变化均按原路径处理。
- `refreshDurationOnly` 通过 `stripCardWarnings` 从 `data-tip` 去除 `  ⚠ …` 后缀还原基础提示；若后续 `markStep` 修改提示格式需同步此逻辑（已有 4 项 e2e 守护）。
- `p3-probe.js` 为诊断脚本，未加入 `package.json` / `tests/run-all.mjs`；`memory-stress.js` 新增的 `setIgnoreMouseEvents(true)` 使压力窗口不接收鼠标事件（仅测试窗口，不影响产品）。

## 8. 可单独回退的改动与建议版本

- **回退顺序（文件级，禁止 reset/clean/stash 工作区）**：① 恢复 `js/timeline-keys-view.js` 到基线实现（原文件哈希 `055D5C35486A`；按第 4 节清单删除新增函数/字段、恢复 `signature(state)` 单参数与 `mountGroup`/`prepare` 原逻辑）；② 删除 `tests/e2e/editor-keys-warnings.test.js` 新增的 4 项检查块；③ 删除 `tests/perf/p3-probe.js`；④ 如不需要滚动稳定性保护，移除 `tests/perf/memory-stress.js` 的 `setIgnoreMouseEvents(true)` 一行；⑤ 删除 `P3-*.json` / `P3-*.md`。四处改动互不依赖，可单独保留或回退。
- **建议纳入 1.1.0**：`js/timeline-keys-view.js` 快速路径 + `editor-keys-warnings.test.js` 4 项等价测试 + `tests/perf/p3-probe.js`（诊断资料，可按主 Agent 归档规范保留或移出）；`memory-stress.js` 防遮挡保护建议保留以避免长跑被环境节流（不影响口径）。
- **建议延后 1.1.1（需先协调共享模块）**：时间轴视图虚拟渲染双绘制与编辑快速路径（见第 9 节），以及分轨 200 步编辑局部更新（归 Agent A 边界之外，P2 §11 已列）。

## 9. 需主 Agent 接入 / 协调事项

1. **合并本轮改动**：复核 `js/timeline-keys-view.js`（快速路径）与 `tests/e2e/editor-keys-warnings.test.js`（+4 项，E1/E2 34 → 38 项；相对 Agent A 交接后的集成总数 791 → 795，若其他 Agent 未另行增减）；`docs/1.1.0/README.md` 主清单与测试计数请由主 Agent 更新（本轮未改主清单）。
2. **共享模块最小改动方案（未实施，需主 Agent 协调）**
   - **`js/timeline-virtual.js`（去重复绘制）**：`render()` 与 `renderTime()` 在 `stages.push(meta)` 后各自立即调用了一次 `refreshStage(meta)`；而 `TimelineRender.render()` 每次末尾都会 `if (TimelineVirtual.hasStages()) TimelineVirtual.bind(container)` → `refreshAll(true)` 再绘制一次。可移除 `render` / `renderTime` 内首次 `refreshStage(meta)`（或让 `bind` 首次绑定不强制重绘已绘制阶段）。实测单次 `setStepDuration` 的 `TimelineTimeView.createCard` 调用从 31 次降至约 16 次（时间轴 200 步）；需回归 lanes / flat / time 三视图、搜索、滚动定位与 200 步遍历。
   - **`js/timeline-render.js` + `js/timeline-time-view.js`（时间轴编辑快速路径）**：仿照 `TimelineKeysView.prepare`，在 `container.innerHTML = ''` 之前提供 `TimelineTimeView.prepare(container, s)`：当时间轴视图已渲染、同 `documentId`、去除 `duration` / `params.duration` 的签名一致时，复用现有容器与 ruler / track，调用 `TimelineTimeView.layout` 重算 `items` / `ticks` / `totalWidth`，更新已挂载 `.time-block` 的 `left` / `width` / 耗时文本 / `data-tip`、摘要（`TimelineSummary.refresh`）、刻度（可只重建 ruler 子节点）与 `TimelineVirtual` 的 `offsets` / `widths` / `totalWidth`，并处理可见窗口变化时的挂载 / 卸载；结构、搜索、视图或文档变化回退完整重建。预期把时间轴 200 步编辑的 GC 后私有增长（现 26.7–30.0 MB）与峰值（184–195 MB）向按键谱快速路径后的水平（约 4 MB / 145 MB）收敛；验证需覆盖时间轴四视图等价、零秒注释、200 步末步、跨段选择、撤销重做与滚动锚点。
   - **分轨 200 步编辑**（`js/timeline-lane-view.js`，归 Agent A 边界）：当前 `patch` 仅 <80 步；长轴 200 步每次编辑仍整板虚拟重绘（本次测得峰值 186–241 MB、增长 9.1–11.5 MB）。若 1.1.1 排期，可复用快速路径思路仅更新可见列与时间标签。
3. **诊断工具与文档**：`tests/perf/p3-probe.js` 可运行 `.\node_modules\.bin\electron.cmd tests/perf/p3-probe.js --out=<path>`（约 50 s）；如希望保留为正式诊断，可另加 npm 脚本（本轮未改 `package.json`）。原始各轮日志/JSON 在工作区外 `%TEMP%\wwaxis-p3-20261222-r1\{before,after}`（`experiment-reverted` 子目录为撤回实验，不计入结论）。
4. **后续验收**：主 Agent 在合并候选上串行执行 `npm.cmd run verify`（清除 `CI` / `ELECTRON_RUN_AS_NODE`）与 `git diff --check`，并在独占环境补做可选 3 轮压力 / 双窗复测；若把共享模块方案纳入 1.1.0，需在改动后重跑本轮微基准与 `test:e2e:editor-keys-warnings` / `test:e2e:editor-compatibility` / `test:perf`。

## 10. Electron 释放与停止改动声明

- **Electron 已全部退出**：交接时 `Get-Process electron` 为 0，所有测试进程已结束，无残留渲染进程；临时调试脚本（`%TEMP%\wwaxis-raf-test*.js`、`wwaxis-raf-test.js`）已不影响工作区。**Electron 测试时段已释放**，可供其他 Agent / 主 Agent 使用。
- **本轮停止改动**：`js/timeline-keys-view.js`（`02B7F34ED5B6`）、`tests/e2e/editor-keys-warnings.test.js`（`21E18E705D20`）、`tests/perf/p3-probe.js`（`F5DDE658ACA4`）、`tests/perf/memory-stress.js`（`C748F8EFFD15`）为最终基线，后续不再修改；其余列出未改动文件保持开工哈希。
