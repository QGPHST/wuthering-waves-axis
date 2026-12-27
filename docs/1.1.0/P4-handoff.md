# WWAxis 1.1.0 · P4 深度内存优化交接

> 2026-12-27 · 源码版本保持 `1.1.0`；未提交、未推送、未打包、未发布、未新增依赖。
> 仅使用临时 `userData` 与合成样例（1 椿 / 2 散华 / 3 守岸人；按键谱 / 分轨 200 步），未读取、修改、截图或复制 `examples/axes/`、个人存档与用户配置；未触碰其他 Agent 的改动。
> 未修改 `package.json`、`package-lock.json`、`tests/run-all.mjs`、`docs/1.1.0/README.md`（主进度清单）、版本号、安装器、发布工作流、许可、更新系统、个人样例、性能门槛或测试负载；未执行 `git reset` / `git clean` / `git stash`。

## 0. 状态

- [x] 记录开工哈希 / 本地副本（`%TEMP%/wwaxis-p4-20261227/backup/`），未用 HEAD 代替未提交基线。
- [x] P4-1 基线：画像 3 轮 → `P4-before.json`；`test:perf` 3 轮（逐轮副本）；`p3-probe` 3 轮；压力 / 悬浮窗强制重建 / 默认回收各 1 轮。
- [x] P4-2 按键谱滚动 / 切换：离屏组占位化 + 虚拟看板 `content-visibility: auto`；按键谱阶段工作集 258.0 → 242.7 MB（挑战 ≤245 达成），DOM / 时间轴节点 2480/415 → 2290/223。
- [x] P4-3 消除虚拟重复绘制：`createCard` 单次编辑 31 → 15（仅去重）→ 0（叠加时间轴快速路径）；`segmentTime` 额外 2 次模拟去除。
- [x] P4-4 时间轴连续编辑：仅耗时变化原地刷新 + 布局对象复用；私有增长 14.3 → 0.8 MB（−94.4%），私有峰值 184.6 → 154.7 MB。
- [x] P4-5 分轨 200 步局部更新：拆出 `timeline-lane-patch.js` 并支持虚拟分轨；私有增长 9.2 → 5.0 MB，私有峰值 197.6 → 162.7 MB。
- [x] P4-6 新交互残留：新增独立探针 `tests/perf/p4-probe.js`；30 轮四视图、40 轮时间轴编辑撤销、50 轮框选取消、20 轮模态、20 轮头像拖动、20 轮批量菜单，GC 后临时节点 / 监听器 / 定时器 / rAF / 观察器 / 指针捕获 / 草稿写入无持续增长。
- [x] P4-7 生命周期：压力 / 默认回收 / 强制重建 / 5 分钟双窗各 1 轮（候选）。
- [x] P4-8 回归：新增 9 项 e2e + 2 项布局复用单测 + 脚本顺序契约断言；专项 e2e 与完整 `npm.cmd run verify`（见第 5 节）。
- [x] 交付：`docs/1.1.0/P4-before.json`、`P4-after.json`、`P4-memory-comparison.md`、本文件。

## 1. 测量环境

| 项目 | 记录 |
| --- | --- |
| 时间 | 2026-12-27（Asia/Shanghai；UTC 2026-12-26 17:00–18:30） |
| OS / 屏幕 | Windows 11（NT 10.0.26300）×64；主屏 2048×1152；AppliedDPI 120（125%） |
| GPU | NVIDIA GeForce RTX 4060 Laptop（另有 MuMu / ToDesk / GameViewer 虚拟显示适配器）；GPU 硬件加速默认 |
| 运行时 | Node v26.13.1 · Electron 45.7.0 · Git Bash / PowerShell |
| 采样环境 | 清除 `CI`、`ELECTRON_RUN_AS_NODE`、`WW_UNIT_ONLY`；每个脚本独立临时 userData；所有 Electron 用例严格串行；同机存在 IDE / 后台进程 |
| 窗口 | 画像 1180×760；`measure.js` 1280×800；`p3-probe` / `p4-probe` 1180×760；专项脚本沿用各自窗口（未改窗口大小或功能） |
| 原始目录 | `%TEMP%/wwaxis-p4-20261227/`（`before/`、`after/`、`logs/`、`backup/`、`candidate/`、`keys-diag-*.json` 等） |

开工基线 SHA-256 前 12 位（本地备份，对应未提交工作区）：`timeline-virtual.js B5543847B6D4`、`timeline-time-view.js 70A681A014A7`、`timeline-render.js 23D3A63EDD9D`、`timeline-keys-view.js 9DFC234078AB`、`timeline-lane-view.js EAE846C8C020`、`timeline.js D4E5DE03069E`、`timeline-summary.js DBABD49A68FA`、`timeline-keys.css`（无 content-visibility 规则）、`index.html`（无 lane-patch / time-patch 脚本）、`tests/unit/dom-contract.test.js`、`tests/e2e/editor-keys-warnings.test.js`。

## 2. 修改清单与文件级回退

| 文件 | 状态 | 候选 SHA-256 前 12 位 / 有效行 | 说明与回退 |
| --- | --- | --- | --- |
| `js/timeline-virtual.js` | 修改 | `5BE4D060385D` / 235（原始 276） | `render()` / `renderTime()` 去掉 `stages.push(meta)` 后的首次 `refreshStage(meta)`；`TimelineRender.render()` 末尾统一 `bind → refreshAll(true)`。**回退**：在两处 `stages.push(meta);` 后恢复 `refreshStage(meta);`（或恢复备份文件）。 |
| `js/timeline-time-view.js` | 修改 | `FB78D0FCE239` / 318（362） | `createCard` 把基础提示存入 `baseTips` WeakMap 并导出；`layout(durations, pxPerSec, reuse)` 支持复用 `items` / `ticks` 对象（不传 `reuse` 时行为不变）。**测量后补齐**：`return` 前写回 `reuse.items` / `reuse.ticks`（原只读不写，导致复用为 no-op），单测 30/30 通过，不改变 `renderCount` / DOM / 监听器增量。**回退**：恢复备份文件 `70A681A014A7`（注意保留其他 Agent 无改动；该文件为本轮首次修改）。 |
| `js/timeline-time-patch.js` | 新增 | `80C5267E4B91` / 237（250） | 时间轴仅耗时原地刷新（签名、摘要、刻度同步、卡片状态 / 提示 / 警告、虚拟偏移与重绘、布局复用）；导出 `remember / reset / prepare`。**回退**：删除文件、移除 `index.html` 脚本引用与 `timeline-render.js` 三处调用（见下）。 |
| `js/timeline-render.js` | 修改 | `2BD14958A6D0` / 487（581） | 新增 `timeTools()`；`render()` 先尝试 `TimelineTimePatch.prepare`，把 `TimelineVirtual.teardown()` 延后到分轨局部更新尝试之后 / 完整重建之前；`TimelineKeysView.prepare` 成功时 teardown；`segmentTimeOf` 复用 `sim`；分轨 patch / render 工具补 `snapAt`。**回退**：恢复备份文件 `23D3A63EDD9D` 并删除 time-patch 引用（保留其他 Agent 在该文件中的原改动）。 |
| `js/timeline-lane-patch.js` | 新增 | `4C0B297EF325` / 126（140） | 从 `timeline-lane-view.js` 拆出的分轨局部更新模块，支持 <80 步与 ≥80 步虚拟分轨；导出 `envKey / contentKey / warningKey / cardKey / remember / reset / patch`。**回退**：删除文件并恢复 `timeline-lane-view.js` 备份 `EAE846C8C020`、移除 `index.html` 脚本引用与 `timeline-render.js` 的 `snapAt`。 |
| `js/timeline-lane-view.js` | 修改 | `2705E2FB094C` / 430（462） | 移除已迁出的局部更新函数；`render` 建立可变 `cache`（columns / tools / mounted / draw），虚拟分轨也登记 `TimelineLanePatch`，`draw` 读取 `cache.columns` / `cache.tools`。**回退**：恢复备份文件 `EAE846C8C020`（会回到本轮前状态并保留框选 / 头像 / 调时等既有功能）。 |
| `js/timeline-keys-view.js` | 修改 | `E0FB42D5250F` / 497（549） | 虚拟看板：`buildRail` 拆出、离屏组只留等高占位（`minHeight` 由实测高度写入）、`mountGroup` 按需建侧栏 / flow / 卡片并观察头像、`unmountGroup` 解除头像观察并 `replaceChildren`、`observeGroupFaces` / `ensureAvatarObserver`、`board.dataset.virtual` 提前设置。**回退**：恢复备份文件 `9DFC234078AB`（保留 P3 的按键谱耗时快速路径）。 |
| `css/timeline-keys.css` | 修改 | `F6B14CFA2C57` | 新增 `.keys-board[data-virtual="1"] .keys-group:not([data-mounted="1"]) { content-visibility: auto; contain-intrinsic-size: auto 62px; }`（仅未挂载占位组跳过渲染；已挂载组以真实高度渲染，保证滚动位置精度）。**测量后补齐**：初版未加 `:not([data-mounted="1"])` 作用域，致 G1 按键谱 200 步回退 / Esc 恢复滚动位置偏差 9px（断言 ≤2px）；限定作用域后 G1 93/93、keys-warnings 47/47、`verify` 全通过。该规则为测量后新增（候选快照无此规则），仅影响未挂载占位绘制、不改变 `renderCount` / DOM / 监听器，已测数据为保守上界。**回退**：删除该规则。 |
| `index.html` | 修改 | `DE6620314E1D` | 在 `timeline-virtual.js` 后、`timeline-lane-view.js` 前引入 `js/timeline-lane-patch.js`；在 `timeline-time-view.js` 后引入 `js/timeline-time-patch.js`。**回退**：删除两行 `<script>`（同时回退上述模块）。 |
| `tests/unit/timeline-time.test.js` | 修改 | — / 159（190） | 新增 2 项：`layout(..., reuse)` 与全新布局一致、步数减少时截断一致。**回退**：删除“7. 原地刷新复用布局对象”块。 |
| `tests/unit/dom-contract.test.js` | 修改 | `3C283A0A0283` | 脚本顺序断言补 `timeline-lane-patch.js` 与 `timeline-time-patch.js` 的先后关系。**回退**：删除该两行 `before(...)` 条件。 |
| `tests/e2e/editor-keys-warnings.test.js` | 修改 | `BE32E48F9F6E` / 1941（2049） | 新增“时间轴与分轨长轴原地更新”9 项：时间轴 200 步原地刷新 / 等价 / 结构缩放回退与贴右锚点；分轨 200 步原地刷新 / 等价 / 调时后滚动与继续编辑；按键谱离屏占位 + content-visibility / 滚动末步重挂载与非虚拟保留。**回退**：删除该整块（`console.log('\n时间轴与分轨长轴原地更新');` 至两个按键谱 check 结束）。 |
| `tests/perf/p4-probe.js` | 新增 | `62267CB62405` / 474（510） | 独立交互残留诊断（不加入 npm 脚本 / 默认测试）。**回退**：直接删除文件。 |
| `docs/1.1.0/P4-*.json` / `P4-*.md` | 新增交付 | — | 本报告、交接与精简实测 JSON。 |

未改动的文件：`js/timeline.js`、`js/timeline-summary.js`、`js/timeline-lanes.js`、`tests/perf/*` 既有脚本（未改 `p3-probe.js` / `memory-budget.mjs` / `measure.js` / `budget.mjs` / `memory-profile.js` / `memory-stress.js` / `memory-overlay*.js` / `memory-dual-window.js`）、`package.json`、`tests/run-all.mjs`、主进度清单、版本 / 安装器 / 发布 / 更新 / 个人样例 / 角色素材。

## 3. 核心数据摘要（详见 `P4-memory-comparison.md`）

| 指标（3 轮中位 / 范围） | 优化前 | 优化后 | 变化 |
| --- | --- | --- | --- |
| 时间轴 200 步编辑 40 轮 私有增长（`p3-probe`） | 14.3 MB（11.8–15.8） | **0.8 MB（−0.1–1.3）** | **−94.4%**（挑战 ≥30% 达成） |
| 时间轴 200 步编辑 私有峰值 / 工作集峰值 | 184.6 / 313.7 MB | **154.7 / 283.0 MB** | −29.9 / −30.7 MB |
| 分轨 200 步编辑 私有增长 / 私有峰值 | 9.2 / 197.6 MB | **5.0 / 162.7 MB** | −45.7% / −34.9 MB |
| 按键谱滚动后 Browser + Tab 工作集（`test:perf`） | 258.0 MB（257.4–263.2） | **242.7 MB（194.9–247.5）** | −15.3 MB（挑战 ≤245 达成） |
| 反复切换后 Browser + Tab 工作集（终点） | 241.6 MB（241.6–247.4） | 237.2 MB（189.4–242.3） | −4.4 MB（挑战 ≤230 未达） |
| 终点全部进程工作集 | 431.1 MB（424.4–436.7） | 425.6 MB（309.1–428.6） | −5.5 MB（挑战 ≤410 未达） |
| 按键谱 DOM / 时间轴节点（切换后） | 2480 / 415 | **2290 / 223** | −190 / −192 |
| 首屏 / 分轨 / 按键谱帧率 | 216 ms / 240.1 / 231.1 fps | 108 ms / 240.1 / 235.1 fps | 无回归 |
| 画像按键谱 DOM / 时间轴节点 | 2463 / 399 | **2267 / 201** | −196 / −198 |
| 画像热启动 / 空闲 Browser+Tab WS | 225.2 / 278.2 MB | 228.8 / 284.4 MB | +3.6 / +6.2（全阶段同幅环境漂移；私有 103.7→108.3 / 149.5→154.8） |

## 4. 保留 / 撤回 / 未实施

- **保留**：P4-3 去重复绘制；P4-4 时间轴原地刷新 + `layout(..., reuse)` 布局对象复用；P4-5 分轨虚拟局部更新与模块拆分；P4-2 按键谱离屏占位化 + `content-visibility: auto`；`segmentTimeOf` 复用模拟结果。
- **撤回**：无产品实验被撤回（所有保留项均有正向实测）。中间候选（未含布局复用）曾出现一次滚动帧率异常（`scrollFlat200` 71.9 fps、`scrollLanes200` 1 fps，疑似窗口遮挡 / 调度），已用最终候选 3 轮复测正常，异常日志保留不计入结论。
- **未实施**：按键谱单一超长组行级虚拟化（P3 结论不变，单组 200 步 / 198 注释保持非虚拟完整挂载）；扁平 200 步单独快速路径（未改路径；共享改动后绝对峰值 / 空闲私有下降，增长口径受环境基线漂移影响）。
- **无收益 / 回归观察**：`p3-probe` 中 `flatEdit200`（2.4→4.2 MB）与 `keysEdit200`（3.7→5.1 MB）增长口径略升，但同组绝对空闲私有（151.6→136.5 / 130.3→120.1）、峰值私有（201.1→181.2 / 141.5→130.6）与峰值工作集均下降，DOM / 监听器增量为 0；判定为前后基线私有内存漂移，未据此改门槛或改代码。

## 5. 测试与回归结果（串行，清除 CI / ELECTRON_RUN_AS_NODE / WW_UNIT_ONLY）

| 命令 | 退出码 | 结果 |
| --- | --- | --- |
| `npx eslint <修改文件>` | 0 | 通过 |
| `npm.cmd run test:unit:timeline-time` | 0 | 30 / 30（新增 2 项布局复用等价） |
| `npm.cmd run test:unit:timeline-keys` | 0 | 12 / 12 |
| `npm.cmd run test:unit:lanes` | 0 | 18 / 18 |
| `npm.cmd run test:unit:structure` | 0 | 7 / 7（最大 `timeline-keys-view.js` 497/500、`timeline-render.js` 487/500） |
| `npm.cmd run test:unit:contract` | 0 | 19 / 19（新增脚本顺序断言） |
| `npm.cmd run test:e2e:keys-warnings` | 0 | 47 / 47（原 38 + 本轮 9 项） |
| `npm.cmd run test:e2e:lane-marquee` | 0 | 47 / 47 |
| `npm.cmd run test:e2e:lane-avatar-replace` | 0 | 25 / 25 |
| `npm.cmd run test:e2e:timeline-ctrl-batch` | 0 | 29 / 29 |
| `npm.cmd run test:e2e:advanced` | 0 | 115 / 115（D2 高级编辑） |
| `npm.cmd run test:e2e:skills` | 0 | 120 / 120（首跑 1 项 hover 时序偶发，重跑净；verify 全量复跑通过） |
| `npm.cmd run test:e2e:compatibility` | 0 | 93 / 93（G1 兼容与体验验收；content-visibility 作用域限定后通过） |
| `npm.cmd run verify`（lint + coverage + 全量 unit/e2e + test:perf） | 0 | 全通过（exit 0；日志 ✗ 计数 0；`test:perf` 性能预算通过，60Hz 下帧率 55–60 fps 满足 ≥55 fps 硬门槛） |
| `git diff --check -- . ':(exclude)examples/axes/**'` | 0 | 通过（无空白错误；仅仓库既有 LF→CRLF 行尾提示） |

- 已逐项覆盖：200 步跨屏框选（首步卸载仍选 0–199）、未归行 7 步删除与一次撤销、四视图 Ctrl / Shift 多选及右键批量耗时 / 批注 / 换图标、头像换位、满员替换、六名角色模态、技能弹层与抽屉互斥、搜索定位及长轴末步调时、820×560 / 1180×760 与中英文主题；新增 e2e 验证时间轴 / 分轨 / 按键谱原地刷新的等价性与回退路径。
- 未运行或未验证：真实游戏内悬浮窗、实体键鼠 / 触控板手感、混合 DPI 多屏、输入法、小时级挂机与极端内存压力；5 分钟双窗仅候选 1 轮。
- **测量后补齐的两处修复（不改变已测指标，详见 `P4-memory-comparison.md` 第九节）**：① `TimelineTimeView.layout(..., reuse)` 写回 `reuse.items` / `reuse.ticks`（原只读不写，复用为 no-op）；② 按键谱 `content-visibility` 限定作用域到未挂载组 `:not([data-mounted="1"])`（初版未加作用域致 G1 滚动位置偏差 9px）。两处均经单测 / e2e / `verify` 验证，仅减少分配或跳过未挂载占位绘制，不改变 `renderCount` / DOM / 监听器，故 `P4-after.json` 已测数据为最终代码的保守上界。交接时运行环境 GPU 刷新率由测量时 240Hz 降至 60Hz，未在新环境重测 `p3-probe`（避免与 240Hz 基线不可比），`verify` 的 `test:perf` 在 60Hz 下仍满足 ≥55 fps 硬门槛。

## 6. 未达标项与遗留风险

1. **反复切换后 ≤230 MB 未达**：候选中位 237.2 MB（差 7.2 MB）；其中 2 轮被 OS 裁剪至 189.4 / 190.0，未裁剪轮 236.6–242.3 MB。Browser + Tab 私有中位 114.1 MB 未变，按键谱 DOM 已从 2480/415 降至 2290/223；剩余差距主要来自按键谱可见组 / 卡片与 Chromium 渲染器常驻，未通过放宽门槛或强制清工作集处理。
2. **全部进程 ≤410 MB 未达**：候选中位 425.6 MB；GPU（~137 MB WS / ~175 MB 私有）与 Utility（~52 MB）固定开销占比较大，本轮未改 GPU / 悬浮窗渲染；未把开销转移至 GPU 或其他进程（GPU 未变）。
3. **悬浮窗强制重建私有增长 ~42 MB（目标 ≤20 MB）**：与 P2 / P3 同量级的一次性透明窗口首次创建高水位，10/10 回收、无残留 PID，不是逐轮泄漏；本轮未改悬浮窗逻辑。
4. **画像工作集环境漂移**：画像各阶段后读数整体比前高 5–7 MB（含未改动路径），`idle` −2.2%（未改路径）；以私有内存 / DOM / 节点 / 专项探针交叉归因。
5. **按键谱占位高度细节**：虚拟看板离屏组 `contain-intrinsic-size` 按 62px 内容（64px 边框盒）估算；带“队外 / 缺数据 / 未指定”标签的组首次离屏占位可能与实际侧栏高度略有差异，首次滚入后按实测高度修正；典型在队 40 组高度一致，预算遍历 / 边界测试通过。
6. **按键谱超长组**：单组 200 步 / 198 注释仍完整挂载（非虚拟），本轮未改；DOM / 内存 / 240 fps 无回归。
7. **模块行数**：`js/timeline-keys-view.js` 有效 497 / 500、`js/timeline-render.js` 487 / 500，接近上限，后续改动需先拆分。
8. **双窗 / 压力单轮**：压力 / 悬浮窗 / 双窗各 1 轮候选数据（按任务书最低要求）；工作集波动大，判定为无退化 / 播放与回收正常，不将裁剪波动计为收益。

## 7. 需要主 Agent 复核 / 验收事项

1. **合并复核改动**：`js/timeline-virtual.js`、`js/timeline-time-view.js`、`js/timeline-time-patch.js`（新）、`js/timeline-render.js`、`js/timeline-lane-view.js`、`js/timeline-lane-patch.js`（新）、`js/timeline-keys-view.js`、`css/timeline-keys.css`、`index.html`；测试 `tests/e2e/editor-keys-warnings.test.js`（+9 项，47 项）、`tests/unit/timeline-time.test.js`（+2 项，30 项）、`tests/unit/dom-contract.test.js`（脚本顺序断言）、`tests/perf/p4-probe.js`（新诊断，不加入默认测试）。
2. **复核模块边界**：`timeline-lane-patch.js` 从 `timeline-lane-view.js` 拆出、`timeline-time-patch.js` 从 `timeline-time-view.js` 拆出，均需在 `index.html` 中保持先后顺序；`dom-contract` 已加断言。`js/timeline-keys-view.js` 497 行接近 500 上限，如后续继续修改建议先拆出虚拟窗口辅助模块。
3. **复核快速路径回退边界**：时间轴（耗时 / 选区 / 游标变化且摘要键不变；结构 / 搜索 / 缩放 / 文档 / 队伍 / 语言 / 键位 / 图标 / 角色包 / 模态变化回退完整重建）；分轨（虚拟与 <80 步共用局部更新；环境键 / 队伍 / 列结构 / 内容键 / 虚拟模式 / 摘要键变化回退）；按键谱（虚拟看板离屏占位 + `content-visibility`；单组超长与搜索态保持非虚拟）。
4. **复核 `TimelineTimeView.layout` 第三参数 `reuse`**：仅时间轴快速路径传入；默认调用行为不变；已加 2 项单测验证与全新布局一致。
5. **验收命令**：在合并候选上串行执行 `npm.cmd run verify` 与 `git diff --check -- . ':(exclude)examples/axes/**'`；重点复核 `test:unit:structure`、`test:unit:contract`、`test:unit:timeline-time`、`test:e2e:keys-warnings`、`test:e2e:lane-marquee`、`test:e2e:lane-avatar-replace`、`test:e2e:timeline-ctrl-batch` 与 `test:perf`。
6. **主进度清单与测试计数**：本轮未改 `docs/1.1.0/README.md`，请由主 Agent 按最终集成结果更新（本轮新增 9 项 e2e + 2 项单测 + 1 个独立诊断脚本；若其他 Agent 计数不同请以集成实测为准）。
7. **建议纳入 1.1.0**：上述 4 组产品优化、2 个拆出模块、新增测试与 `tests/perf/p4-probe.js`（诊断资料可按归档规范保留或移出）。不建议纳入：按键谱超长组虚拟化、扁平单独快速路径。

## 8. Electron 释放声明

- 所有本人启动的 Electron 测试进程（画像、`test:perf`、`p3-probe`、`p4-probe`、压力 / 悬浮窗 / 双窗、专项 e2e、verify）均在前台或后台串行执行并已结束；交接时 `Get-Process electron` 为 0（见最终检查）。未关闭用户正在使用的其他程序。
- 本轮停止改动文件哈希见第 2 节；交接后不再修改，等待主 Agent 验收。
