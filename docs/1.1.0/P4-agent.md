# WWAxis 1.1.0 · P4 内存优化任务书

你是负责 Electron 内存与渲染性能的子 Agent。请在当前工作区完成测量、定位、代码优化、回归和交接。目标是降低用户实际编辑长轴时的内存占用，优先处理按键谱滚动与反复编辑，保留现有界面与操作。请直接执行，不要停在建议阶段。

## 一、先建立可比较的基线

先读同目录的 `README.md`、`P1-performance-handoff.md`、`P2-handoff.md`、`P3-handoff.md` 第 7–9 节、`P3-memory-comparison.md` 和 `Lane-marquee-handoff.md`。核对 `tests/perf/measure.js`、`budget.mjs`、`memory-budget.mjs`、`p3-probe.js` 及当前源码，以实际实现为准。

上次严格验证的单次读数仅供定位。Browser + Tab 工作集在热首屏后为 228.9 MB，分轨滚动后 238.7 MB，按键谱滚动后 260.8 MB，反复切换后 244 MB。末次所有进程合计 435.3 MB，含 GPU 139.1 MB、Utility 52.2 MB。首屏 212 ms，200 步分轨 240.1 fps、按键谱 221.6 fps。按键谱阶段主要增长来自 Tab，JS 堆采样均约 9.5 MB。四个阶段的最大值不能代表连续采样峰值，也不足以证明泄漏。

1. 保存当前工作区状态和准备修改文件的哈希或本地副本。当前未提交改动属于用户及其他 Agent，不能用 HEAD 代替优化前版本。仅使用合成轴和临时 userData，不读取或修改个人存档或 `examples/axes/`。
2. 所有 Electron 套件和性能脚本串行运行。清除当前命令环境的 CI、ELECTRON_RUN_AS_NODE、WW_UNIT_ONLY。保持相同电源模式、DPI、分辨率、窗口可见性、主题、GPU 配置、数据与操作顺序。遇到用户正在使用的程序不得自行关闭。受遮挡、进程退出或系统裁剪干扰的轮次保留日志并说明原因。
3. 修改产品代码前、最终候选后，各运行至少 3 轮 `npm.cmd run test:perf`，每轮立即复制 `tests/perf/report.json` 到独立临时目录，避免被下轮覆盖。另各跑一次下方三轮画像和热点探针。优化前后报告中位数、范围及每轮值。差异接近波动时，用当前基线副本和候选交替复测。不能稳定归因的项目明确标为未证实。

```powershell
$env:CI=$null
$env:ELECTRON_RUN_AS_NODE=$null
$env:WW_UNIT_ONLY=$null
$p4=Join-Path $env:TEMP ("wwaxis-p4-" + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $p4 | Out-Null
node tests/perf/memory-budget.mjs --runs=3 "--out=$p4/before.json"
.\node_modules\.bin\electron.cmd tests/perf/p3-probe.js "--out=$p4/probe-before.json"
# 优化后使用同一目录
node tests/perf/memory-budget.mjs --runs=3 "--baseline=$p4/before.json" "--out=$p4/after.json"
.\node_modules\.bin\electron.cmd tests/perf/p3-probe.js "--out=$p4/probe-after.json"
```

## 二、按证据选择改动

每次只验证一项假设。先测量成本，保留有明确收益且行为等价的改动。无收益或有回归时只撤回自己对应的实验。以下按优先级执行，避免同时大改多个模块。

### A. 按键谱滚动与切换

- 对照 `js/timeline-keys-view.js`、`js/timeline-virtual.js`、`js/timeline-render.js` 和相应 CSS。分开测量首次挂载、快速滚动、静止恢复、离开视图再返回。检查重复创建节点、图片解码、合成层、监听器与观察器解绑、悬停菜单引用、缓存淘汰。记录各项是否有证据。
- 覆盖 40 组 × 5 步、单角色连续 200 步、198 条注释加 2 个技能、79/80 步和 40/41 步组边界。保留已有按键谱耗时局部更新。只有在证实超长组是主要成本且能验证等价行为时才做组内虚拟化。
- 记录 Browser、Tab、GPU、Utility 工作集和可得的私有内存，结合 JS 堆、DOM、监听器、挂载数量和创建次数。必要时新增独立诊断脚本，在同一时间间隔采样自然峰值，和原门禁分开运行。强制 GC 只限独立归因，单列结果。

### B. 消除重复绘制和编辑开销

- 核实 P3 留下的候选点。检查扁平和时间轴的 `refreshStage(meta)` 与随后 `bind → refreshAll(true)` 是否在一次更新重复创建卡片。分别测量首次打开、滚动恢复、改耗时和撤销时的创建次数。分轨的 `renderLanes` 只注册阶段，避免跳过首次有效绘制。
- 如果时间轴 200 步连续编辑仍有明显分配压力，可在 `timeline-time-view.js` 等模块实现仅耗时变化的局部刷新。同步起点、刻度、宽度、虚拟区间、摘要、告警、提示和滚动位置。文档、队伍、语言、主题、模态、形态、搜索或结构变化时使用正确的重建路径。优先用已有版本号和稳定标识限制缓存。
- 分轨 200 步局部更新放在上述优化之后。验证调时、撤销重做、Alt 重排、跨屏框选及拖动中的虚拟节点回收。不要通过保留整份旧 DOM 减少重绘计数。

### C. 新交互与双窗生命周期

- 30 轮四视图切换、40 轮编辑与撤销、50 轮框选和取消、反复切换模态、拖动头像和打开批量菜单。检查首轮与预热后的增长是否持续，关注选框、幽灵节点、指针捕获、定时器、动画帧、观察器和全局事件。确认无误删、重复回调和草稿额外写入。
- 各运行一次 `npm.cmd run test:perf:memory:stress`、`test:perf:memory:overlay-default`、`test:perf:memory:overlay`、`test:perf:memory:dual`。双窗完成 5 分钟，确认推进正常。区分首次打开、默认 30 秒复用和强制重建的代价。检查残留窗口和 PID。若修改双窗逻辑，补同口径前后对照。

## 三、验收标准

**现有硬门槛保持不变。** 本地首屏 <700 ms，分轨与按键谱各 ≥55 fps，Browser + Tab 终点 <250 MB。保留 200 步真实滚动遍历、末步可达和虚拟挂载检查。不能改 CI 条件、放宽阈值、减少测试负载、隐藏窗口、延迟到采样后加载、强制清工作集、默认关 GPU、降低图片质量或删减用户功能。

**以下是 P4 建议挑战目标，单项报告达成情况，不写入默认门禁。**

| 指标 | 目标 |
| --- | --- |
| 按键谱滚动后 Browser + Tab 工作集中位数 | ≤245 MB，若基线已低于此值则保持并提供其他可重复收益 |
| 反复切换后 Browser + Tab 工作集中位数 | ≤230 MB |
| 终点全部进程工作集中位数 | ≤410 MB，不把开销转移至 GPU 或其他进程 |
| 时间轴 200 步编辑 40 轮 | 同口径私有内存增长降低 ≥30%，同时报告卡片创建次数 |
| 交互流畅性 | 两视图帧率中位数与首屏耗时相对基线恶化不超过 10%，新交互结束后临时节点和监听器无持续增长 |

独立列出工作集、私有内存、阶段最大值、自然峰值和空闲值。若达不到挑战目标，说明实际差距和可归因限制。只减少卡片创建次数时如实称为减少分配，不能宣称已降低常驻内存。

## 四、回归与交付

- 增补针对实际改动的单测和 Electron 回归。重点验证 200 步跨屏框选首步已卸载时仍完整选中 0–199，未归行 7 步删除与一次撤销，四视图 Ctrl / Shift 多选及右键批量耗时、批注和换图标，头像换位、满员替换、六名角色模态、技能弹层与抽屉互斥、搜索定位及长轴末步调时。保留 820×560、1180×760、中英文和主题覆盖。
- 修改共享渲染模块后，至少串行运行 `test:e2e:lane-marquee`、`test:e2e:lane-avatar-replace`、`test:e2e:timeline-ctrl-batch`、`test:e2e:keys-warnings`、`test:e2e:advanced`、`test:e2e:skills`、`test:e2e:compatibility`。最后执行 `npm.cmd run verify` 和 `git diff --check -- . ':(exclude)examples/axes/**'`。同一轮完整 verify 已覆盖的套件无需重复跑。保留失败记录及复测结果。
- 业务模块保持有效代码 ≤500 行，接近上限先拆分。保留现有测试入口与报告字段，新诊断工具独立运行。若新增文件需要脚本加载顺序或测试接线，同步最小改动和契约断言。不要改版本、工作流、安装器、许可、更新系统、主进度清单或用户素材。不得执行 git reset、clean、stash，不提交、推送、打包或发布。
- 交付 `docs/1.1.0/P4-before.json`、`P4-after.json`、`P4-memory-comparison.md`、`P4-handoff.md`。JSON 使用精简的实测汇总，移除个人路径。完整日志、各轮原始报告和大体积快照留在临时目录。记录环境、复现命令、逐项差值、保留与撤回的实验、测试结果、未验证范围、文件级回退办法及主 Agent 复核事项。
- 最后简要回复实际节省了多少 MB、在哪些场景、有没有性能或功能代价、哪些指标仍未达到、推荐哪些改动纳入 1.1.0。结束时仅清理本人启动的测试进程。
