# WWAxis 1.1.0 · P2 深度内存优化交接

> 版本保持 `1.0.3`；H1 / H2 保持暂停；未提交、未推送、未打包、未发布。
> 仅使用临时 `userData` 与通用合成样例（1 椿 / 2 散华 / 3 守岸人），未读取、修改、截图或复制 `examples/axes/` 个人样例；未触碰其他 Agent 的角色图标/角色包工作。
> 未修改 `package.json`、`package-lock.json`、`tests/run-all.mjs`、`docs/1.1.0/README.md`、`.github/workflows/release.yml`。

## 0. 状态

- [x] P2.0 优化前 3 轮基线（画像 / 压力 / 悬浮窗 / 性能预算）与增补探针（默认 30 秒回收、5 分钟实际双窗）完成。
- [x] P2.1 业务代码优化与专项 e2e 回归完成。
- [x] P2.2 优化后 3 轮采集、默认回收 / 双窗复测、对比数据生成。
- [x] 最终全量 `npm.cmd run verify` 通过（见第 7 节），`git diff --check` 通过。
- 交付文件：`P2-before.json`、`P2-after.json`、`P2-memory-comparison.md`、本文件。

## 1. 优化前基线

环境：Windows x64（Windows 11 26300）、2560×1440 @125%（工作区 2048×1104 DIP）、NVIDIA GeForce RTX 4060 Laptop GPU、Node `v26.13.1`、Electron `45.7.0`、GPU 自动/硬件加速。采样前清除 `CI` 与 `ELECTRON_RUN_AS_NODE`，Electron 用例严格串行，窗口可见且无全屏遮挡。画像窗口 1180×760，`measure.js` 1280×800。

完整数据：[P2-before.json](P2-before.json)、[P2-after.json](P2-after.json)、[P2-memory-comparison.md](P2-memory-comparison.md)。优化前 3 轮中位数要点：

| 阶段 | Browser + Tab（GC/自然） | 全部进程（GC） | 私有内存 | JS Heap |
|---|---:|---:|---:|---:|
| 热启动（空队伍 / 空轴） | 224.0 MB | 394.4 MB | 101.5 MB | 1.7 MB |
| 三人队伍 + 启动 4 / 循环 10 | 232.2 MB | 412.3 MB | 106.4 MB | 1.9 MB |
| 抽屉 30 轮 | 250.9 MB | 440.2 MB | 123.6 MB | 2.1 MB |
| 编辑 + 撤销重做 40 轮 | 283.3 MB | 482.0 MB | 150.0 MB | 2.7 MB |
| 200 步三人分轨 | 273.1 MB | 472.1 MB | 138.2 MB | 2.8 MB |
| 200 步按键谱 | 276.4 MB | 471.8 MB | 146.1 MB | 2.9 MB |
| 反复切换 30 轮 | 289.4 MB | 496.6 MB | 156.1 MB | 3.0 MB |
| 完整交互后空闲 | 285.7 MB | 485.9 MB | 153.2 MB | 3.0 MB |

优化前压力测试（`memory-stress.js`，GC 后 before→idle 中位数）：四视图切换 30 轮 **+22.1 MB**（自然峰值 340.5 MB、warm→end +61.5 MB、监听器残留 +1,028）、抽屉 30 轮 **+11.3 MB**（自然峰值 315.0 MB）、角色详情 30 轮 −2.1 MB、跟练 30 轮 +6.6 MB、换队 20 轮 +2.4 MB、编辑撤销 40 轮 **+7.7 MB**（自然峰值 316.5 MB、warm→end +36.2 MB）。优化前性能预算：热首屏 56 ms、分轨 240.0 fps、按键谱 235.6 fps、Browser + Tab 249.1 MB（门槛 <250，余量仅 0.9 MB）、全部进程 444.5 MB、DOM 2,919、时间轴节点 932。

## 2. 性能瓶颈排名与测量证据

1. **长轴步骤卡逐卡监听器（P0）**：优化前 200 步按键谱 1,840 个监听器（较分轨 +859），30 轮切换后监听器残留 +1,028、空闲仍 1,982；每张卡绑定 click / dblclick / keydown / dragstart / dragend / 耗时按钮共 4–7 个闭包。证据：`profile` 按键谱 / 切换 / 空闲监听器、`stress` 切换 `beforeToIdle.listeners`、热启动静态阶段无此增量。
2. **时间轴整树重建（P0）**：每次步骤时长变更 / 撤销重做重建整块分轨（板、轨道、SVG、全部列与卡片）、摘要 DOM、技能栏 10 张卡、步骤详情 HTML 与主页概览；编辑压力自然峰值 316.5 MB、warm→end +36.2 MB；画像编辑阶段单次自然峰值最高 398.9 MB。证据：优化前压力 warm→end、画像编辑自然峰值、监听器瞬时创建。
3. **200 步按键谱全量常驻（P1）**：200 张 `.keys-step` 全部挂载，按键谱阶段 DOM 元素 2,930、时间轴节点 944、CDP 节点 7,255；压力切换终点残留大量可回收节点（7,655 → 空闲 7,431）。证据：画像 `keys200` DOM/CDP、`measure.js` 切换后 DOM 2,919/时间轴 932、预算余量仅 0.9 MB。
4. **抽屉快速重复开关反复重建 61 卡与头像解码（P1）**：30 轮抽屉压力 GC 后 +11.3 MB、warm→end +58.4 MB，但结束后 DOM/监听器/图片均回 0；说明是高频分配与解码缓存高水位而非节点泄漏。证据：优化前 `stress drawItems` 径向曲线与 profile 抽屉阶段。
5. **悬浮窗 Browser 主进程私有增长（P2，非逐轮泄漏）**：强制重建 10 轮相对首开前增长 Browser 私有 +39.3 MB、Tab 私有 +0.7 MB；逐轮系列显示首开一次性 Browser 私有 40.1→82.0 MB（主进程 JS Heap 4.5→6.1 MB），首关后 82.2 MB，随后 10 轮在 79.7–88.7 MB 间波动、无逐轮线性增长（第 1→10 轮净变化 −1.5 MB）。证据：`overlay.roundSeriesRuns`、`probes.overlayExtended`、默认 30 秒复用探针。
6. **多视图切换的 Chromium 分配器高水位（P2）**：切换 30 轮后 GC 节点回到与起始相同（profile 2,188），但 Tab 渲染进程 PartitionAlloc 高水位使 GC 后仍保留；压力终点为 `time` 视图、起点为 `lanes`，与画像口径（均为 `lanes`）不同。优化后自然峰值 340.5→288.3 MB、warm→end 61.5→24.8 MB，但 GC 后相对增长未降至 ≤10 MB，详见第 5、8 节。

## 3. 优化原理与实际修改文件

| 文件 | 模块职责与优化原理 |
|---|---|
| `js/timeline-delegation.js`（新增，已接入 `index.html`） | 时间轴容器统一委托 click / dblclick / keydown / dragstart / dragend / 插槽 drag。保留原有冒泡顺序：Shift 多选与耗时按钮在捕获阶段拦截，双击删除，拖拽源在 dragstart 时给源节点补一次 `dragend` 监听以兼容落点重排后节点脱离 DOM。每轮长轴不再创建约 1,000 个逐卡监听器。 |
| `js/timeline-render.js` | 移除逐卡 click / dblclick / dragstart / dragend / 耗时按钮监听与插槽监听；增加 `ensureDelegation`；分轨分支在清空容器前尝试局部更新；保留三人分轨虚拟渲染、按键谱缓存、CSS 箭头、共用摘要模块。 |
| `js/timeline-lane-view.js` | 非虚拟分轨（<80 步、非搜索）新增同结构局部更新路径 `patch`：文档 ID、段、队伍、语言、键位版本、图标风格/角色包、列结构（type/charId/row/index）与步骤内容键（忽略 duration 与 params.duration）均不变时复用整个 lane-board、轨道、SVG、列节点；仅更新 `.lane-time`、耗时徽章、当前/选中态；警告键变化的卡片单独重建；暴露 `reset` 清理缓存。 |
| `js/timeline-summary.js` | 新增结构键 `summaryKey` 与 `refresh()`：总时长/分段用时/警告标题/计数原地更新，不重建整块摘要 DOM 与警告按钮；`build` 输出 `data-seg` / `data-sum-key`。 |
| `js/timeline-keys-view.js` | 长轴按键谱（≥80 步、单组 ≤40 步、非搜索）启用分组内可见窗口：保留全部逻辑组壳（滚动高度与分组索引稳定）、只挂载视口 ±180px 组内步骤卡；滚动事件内同步刷新窗口（不依赖 rAF，窗口被遮挡/后台节流时也不出现空白组）；卸载组写入实测 `minHeight` 避免高度塌陷；提供 `data-total` / `data-groups` / `data-mounted` 统计；搜索时临时全量挂载并恢复；`syncCursor` 按需挂载目标组并二次校准滚动；保留缓存复用滚动位置；单组超长（如 198 条连续注释）回退完整挂载以免破坏换行布局。 |
| `js/app-skills-panel.js` | 渲染签名缓存：队伍前 3 人、选中角色、段、插入位置、语言、键位版本、图标风格、角色包版本未变时直接跳过重建技能卡。 |
| `js/app-step-panel.js` | 步骤详情签名缓存：段、选中步骤内容、队伍、语言、键位版本、角色包版本未变时跳过整块 HTML 与控件监听器重建；输入捕获结束 / 提交强制重绘。 |
| `js/app-character-drawer.js` | 抽屉渲染签名缓存：240ms 延迟清理尚未执行且状态（关键词、筛选、目标槽、替换/交换、队伍、队名、语言、角色包版本）未变时复用列表 DOM，避免快速重复开关反复创建 61 卡与重复解码头像；空闲清理清空签名。 |
| `js/app-statusbar.js` | 状态栏总时长复用 `StepWarnings.analyzeCurrent` 的同一次模拟缓存，消除每次编辑重复 `Simulator.simulate`；主页概览首次构建后仅更新 4 个 `.hs-value` 文本节点。 |
| `index.html` | 在 `timeline-render.js` 前引入 `timeline-delegation.js`。 |
| `tests/perf/memory-overlay.js` | 保留原字段，新增主进程 JS Heap 与逐轮 `roundSeries`（Browser/Tab/GPU 工作集与私有）。 |
| `tests/perf/memory-overlay-default.js`（新增） | 真实 `window-manager` 路径验证默认 30 秒复用与超期回收（10 轮快速复用、窗口/PID 一致性、超期销毁、残留 PID）。 |
| `tests/perf/memory-dual-window.js`（新增） | 真实 `window-manager` + IPC + 主窗口 preload/后端 + 悬浮窗 + `AxisRuntime` 计时循环 5 分钟探针：主窗单开、主窗+悬浮窗可见、主窗最小化单列、恢复响应、默认回收、再次跟练。 |
| `tests/perf/measure.js` / `budget.mjs` | 按键谱预算改为验证逻辑 200 步 + 虚拟挂载（0<mounted<200、逻辑组 40）+ 真实滚动遍历（覆盖 200/200 索引、同帧无重复、无空窗、首末步可达可聚焦）；输出 `traversal` 与挂载组统计；仍保持 `<250 MB`、`≥55 fps` 门槛不变。 |
| `tests/perf/memory-profile.js` / `memory-stress.js` | 页面采样补充 `keysLogical` / `keysVirtual`；既有字段保持不变。 |
| `tests/perf/memory-budget.mjs` | 画像汇总补充 Browser/Tab/GPU/Utility、私有内存、CDP 节点、图片/解码像素字段；原有字段与计算保持兼容。 |
| `tests/e2e/editor-keys-warnings.test.js` / `editor-compatibility.test.js` | 长轴按键谱样例改为 40 组×5 步典型长轴；断言改为逻辑 200 步 + 实际挂载 <200 + 全轴遍历 200/200 索引 + 末步可点击 + 首步可达 + 预览退出滚动位置精确还原。需主 Agent 复核（见第 13 节）；E1/E2 测试窗口补充 `backgroundThrottling:false` 与置顶显示以防自动化窗口被遮挡时节流渲染帧。 |

### 3.1 保留与撤销的实验

- **保留**：事件委托、分轨局部更新、摘要/技能栏/步骤详情/主页缓存、抽屉签名复用、状态栏模拟复用、按键谱分组窗口、悬浮窗/双窗独立探针。
- **未采用 / 主动撤回的内部方案**：
  - 不缓存 flat/time/keys 三套完整视图 DOM（会同时常驻三套完整视图，违背 P2 约束；按键谱仅保留既有单份缓存，且长轴已窗口化）。
  - 未对单一超长组做行级虚拟化（flex-wrap 可变行高难以保证滚动锚点），改为单组 >40 步回退完整挂载，保持旧行为与正确性。
  - 未尝试强制生产 GC、清空工作集、降低图片清晰度、缩短测试轴或放宽阈值；悬浮窗首开一次性 Browser 私有增长未通过关闭透明/安全/置顶/跟练功能规避。
  - 在编辑优化前曾评估“在 `Timeline.onChange` 用微任务合并整树重建”，因会破坏现有同步 DOM 断言且改变实时编辑行为而放弃，改用同帧同步局部更新。

## 4. 优化前后核心对比

完整表格、各进程分项、JS Heap/DOM/监听器/图片、逐轮数据与口径说明见 [P2-memory-comparison.md](P2-memory-comparison.md)。摘要（3 轮中位数）：

| 指标 | 优化前 | 优化后 | 变化 | 目标结论 |
|---|---:|---:|---:|---|
| 热启动 Browser + Tab | 224.0 MB | 224.5 MB | +0.5 MB（+0.2%） | 未达 ≤210（通过 <250 硬检查） |
| 热启动全部进程 | 394.4 MB | 393.1 MB | −1.3 MB（−0.3%） | 未达 ≤380 |
| 完整交互后空闲 Browser + Tab | 285.7 MB | 275.2 MB | −10.5 MB（−3.7%） | 较 P1 293.1 降 6.1%，未达 ≥15% |
| 完整交互后空闲私有内存 | 153.2 MB | 141.5 MB | −11.7 MB（−7.6%） | 参考（Tab 私有 −11.1，GPU 私有 −2.6，Browser +0.0） |
| 200 步按键谱 Browser + Tab | 276.4 MB | 261.4 MB | −15.0 MB（−5.4%） | 参考（私有 146.1 → 130.6 MB） |
| 200 步按键谱已挂载步骤 / 时间轴节点 | 200 / 944 | 中位 35（profile）/ 40（perf） / 405 | −80%+ / −57% | 逻辑步数仍为 200 |
| 预算内存 Browser + Tab | 249.1 MB（248.5–249.4） | 235.8 MB（235.7–242.0） | −13.3 MB（−5.3%） | 通过 <250 |
| 预算全部进程 | 444.5 MB | 424.4 MB | −20.1 MB（−4.5%） | 参考 |
| 热首屏 / 分轨 / 按键谱 | 56 ms / 240.0 / 235.6 fps | 56 ms / 240.1 / 236.6 fps | 0 / +0.1 / +1.0 fps | 全部通过 700ms / 55fps |
| 反复切换后 DOM / 时间轴节点 | 2,919 / 932 | 2,408 / 420 | −511 / −512 | 通过等价虚拟验证 |

### 4.1 各进程变化（GC 后中位数，单位 MB）

| 阶段 | Browser WS | Tab WS | GPU WS | Utility WS | Browser 私有 | Tab 私有 | GPU 私有 |
|---|---|---|---|---|---|---|---|
| 热启动 | 101.9 → 102.7 | 122.1 → 121.6 | 119.5 → 116.7 | 51.8 → 52.1 | 36.6 → 37.5 | 64.9 → 64.3 | 152.2 → 150.6 |
| 抽屉 30 轮 | 103.0 → 103.1 | 148.0 → 137.9 | 136.5 → 130.0 | 51.9 → 52.1 | 37.4 → 37.4 | 86.2 → 77.1 | 179.2 → 173.3 |
| 编辑撤销 40 轮 | 103.4 → 103.4 | 179.9 → 165.3 | 144.5 → 141.5 | 51.9 → 52.1 | 37.5 → 37.5 | 112.5 → 96.0 | 195.7 → 191.2 |
| 200 步按键谱 | 103.5 → 103.5 | 173.1 → 157.9 | 142.4 → 137.3 | 51.9 → 52.1 | 37.7 → 37.6 | 108.7 → 93.3 | 167.9 → 168.1 |
| 切换视图 30 轮 | 105.2 → 105.4 | 183.9 → 173.7 | 155.1 → 148.7 | 51.9 → 52.1 | 39.1 → 39.0 | 117.0 → 106.6 | 205.9 → 204.4 |
| 完整交互后空闲 | 104.9 → 104.8 | 181.0 → 169.9 | 147.7 → 142.3 | 52.0 → 52.1 | 38.5 → 38.5 | 114.7 → 103.6 | 200.0 → 197.4 |

主进程与 GPU 工作集在空闲阶段变化有限；Tab 渲染进程私有内存下降是本次主要真实收益之一。Windows 工作集在跨运行中受系统裁剪影响出现 20–30 MB 级波动（`drawer30` 优化后三次为 241.4 / 243.5 / 239.5 MB，均低于优化前中位 250.9 MB；其私有内存从 123.6 降至 114.5 MB），因此不以单一工作集读数夸大收益，同时报告私有内存、JS Heap、DOM/监听器与压力自然峰值。

### 4.2 JS Heap / DOM / 监听器 / 图片

- JS Heap（GC 后中位数）：热启动 1.7→1.7 MB、按键谱 2.9→2.8 MB、编辑 2.7→2.7 MB、空闲 3.0→2.9 MB；JS 堆不是主要占用，泄漏排查重点是监听器、DOM 与原生分配器。
- 监听器：按键谱 1,840→849、切换后 2,009→858、空闲 1,982→857（压力脚本 30 轮残留 +1,028→+2）。
- DOM / CDP 节点：按键谱 DOM 2,930→2,392、时间轴 944→405、CDP 节点 7,255→6,212；切换后 CDP 节点 7,655→6,744；空闲 CDP 节点 7,431→6,520。
- 图片 / 解码像素：长轴按键谱已加载图片 34→34、解码像素 569,032→569,032；抽屉/空闲/主题语言阶段已加载图片 36→36、空闲解码像素 732,616→732,616（未降低可见图片清晰度或数量）。

### 4.3 CPU / GPU / 帧率 / 首屏

- Profile 热启动与空闲 CPU 均约 0.3–0.4%，优化后无持续空闲帧循环；按键谱 0.3%；双窗可见 CPU 1.1%（优化前后相同），主窗最小化 0.9→0.8%。
- GPU 私有内存空闲 200.0→197.4 MB、切换 205.9→204.4 MB；未关闭硬件加速、未修改 GPU 启动参数。
- `test:perf`：热首屏 56 ms（范围 56–56，门槛 <700 ms）；分轨 240.1 fps（门槛 ≥55）、按键谱 236.6 fps（优化前 235.6，+1.0 fps，远高于 55 fps）；双窗跟练主窗/悬浮窗 rAF 均约 240 fps（优化前后一致）。
- `measure.js` 按键谱全轴遍历：11 帧采样位置、覆盖 200/200 原始索引、同帧重复 0、空窗 0、空白可见 0、挂载 40–60、首步可达/末步可达/末步可聚焦选择均为 true；3/3 次通过。

## 5. 压力测试与内存泄漏检查结果

| 场景 | 前 before→idle 增长（3 轮中位数/范围） | 后 before→idle 增长（中位数/范围） | 自然峰值 end 前→后 | 监听器残留前→后 | 结论 |
|---|---:|---:|---:|---:|---|
| 四视图切换 30 轮（起点 lanes → 终点 time） | +22.1 MB（19.1–25.9） | +22.2 MB（21.3–22.8） | 340.5 → 288.3 MB | +1,028 → +2 | 自然峰值 −52.2 MB；GC 后相对增长基本持平，未达 ≤10 |
| 角色抽屉 30 轮 | +11.3 MB（9.5–13.6） | +6.5 MB（5.2–7.9） | 315.0 → 256.1 MB | 0 → 0 | 下降 42.5%，warm→end 58.4 → 6.4 MB |
| 角色详情 30 轮 | −2.1 MB（−2.2–−1.1） | +2.9 MB（2.7–3.8） | 265.8 → 258.3 MB | 0 → 0 | 小幅噪声，开关后 DOM/监听器归零 |
| 跟练预览 30 轮 | +6.6 MB（6.3–8.7） | +7.7 MB（6.8–8.2） | 284.5 → 280.9 MB | 0 → 0 | 稳定，无持续增长 |
| 队伍切换 20 轮 | +2.4 MB（−0.1–4.7） | +0.3 MB（0–1.5） | 282.1 → 268.8 MB | 0 → 0 | 下降 87.5%，无持续增长 |
| 编辑 + 撤销重做 40 轮 | +7.7 MB（7.5–10.7） | +8.4 MB（7.6–8.5） | 316.5 → 296.1 MB | 0 → 0 | 自然峰值 −20.4 MB、warm→end 36.2 → 32.0 MB；GC 后增长略高于 8 MB 建议值 |

- 视图切换口径：profile 口径（切换前/后均 lanes）GC 后增长中位数 6.4→10.1 MB（范围 9.5–10.3，属采样波动/略超 10 MB），标记未证实收益；pressure 口径含终点 `time` 视图 DOM 差异。30 轮后 JS Heap 仅 3.0 MB、监听器已回到基线，DOM 元素数与起始一致（2,188→2,189 噪声），没有节点/监听器/定时器持续累积；剩余增长来自 Tab 渲染进程 PartitionAlloc 高水位，无法在不强制 GC/清工作集/重启渲染进程的前提下进一步消除。
- 角色详情/倍率/主题/语言：开关后 DOM、监听器、图片加载均回到关闭后基线（2,109/917→2,110/855，图片 36）；主题/语言往返后 JS Heap 2.5 MB 与 DOM 2,110 未增长。
- 定时器/观察器：抽屉清理定时器在重复打开时取消、空闲时释放 DOM；按键谱缓存 TTL 到期清空 `viewCtx` 与 fragment；`TimelineVirtual.teardown`/`TimelineDelegation` 每容器仅绑定一次，重复切换无新增全局监听；按键谱滚动窗口在 scroll 事件内同步刷新，不依赖 rAF，窗口被遮挡或后台节流时也不会出现空白组。

## 6. 悬浮窗与双窗校验

- 强制重建（3 轮中位数）：首次打开新增独立渲染进程 113.7 MB WS / 43.8 MB 私有；关闭后 3/3 轮各 10/10 回收、残留渲染 PID 0；10 轮 growth 私有 +38.8 MB（Browser 主进程 +40.3、Tab −1.5），10 轮后主进程 JS Heap 6.0 MB。逐轮扩展诊断（优化后）Browser 私有 78.1→85.0→79.4→86.0→79.6→80.0→79.8→77.5→76.5→77.1 MB，首开后无逐轮增长；优化前首次打开 40.1→82.0 MB、首关 82.2 MB、10 轮后 80.3 MB，同样是一次性高水位。因此 ≤20 MB 口径未达标，但不是逐轮泄漏；为维持口径公平保留原始相对首开前增长字段，未伪造达标。
- 默认 30 秒复用探针（优化后）：隐藏 500 ms 后窗口仍存在且不可见；10/10 轮复用同一窗口与同一渲染 PID（耗时 4,482 ms，无新渲染 PID）；最后一次隐藏后 29,920 ms 回收、残留 PID 0。
- 5 分钟实际双窗（优化后）：主窗单开 281.0 MB / 私有 183.6 MB / CPU 1.5% / 240.7 fps；双窗可见 349.5 MB / 私有 216.2 MB / CPU 1.1% / 主窗与悬浮窗均约 240 fps（优化前 402.4 MB / 219.1 / 1.1% / 240.2）；主窗最小化单列 349.8 MB / 216.5 MB / CPU 0.8% / 悬浮窗 241 fps（不代替可见状态）；恢复主窗首帧 0.1 ms（优化前 2.1 ms）、主窗 rAF 240.7 fps；隐藏后 30,011 ms 回收无残留；再次打开跟练 351.9 MB / CPU 0.9% / 悬浮窗 240.7 fps。5 分钟曲线 30 个采样点：优化后工作集 339.4–417.4 MB、私有 208.7–243.6 MB，渲染进程数稳定 2；120 s 后工作集下降而私有基本不变，判为系统工作集裁剪。

## 7. 测试与构建结果

- 最终全量 `npm.cmd run verify`（清除 `CI` / `ELECTRON_RUN_AS_NODE`）：**全部通过**，退出码 0；包含 ESLint、结构预算（js 模块有效行 ≤500、原始行 ≤700）、覆盖率、单元测试 1,600 项、悬浮窗 223 项、主窗口 172 项、抽屉 19 项、分轨/技能栏/单步编辑 52 项、D2 高级编辑 61 项、E1/E2 按键谱与警告 30 项、跟练联测 31 项、G1 兼容 93 项，共 **2,281 项通过 / 0 失败**（与接入前测试总数一致；覆盖率阶段的单测不重复计）。
- 既有硬门槛：首屏 56 ms（<700）、分轨 240.1 fps / 按键谱 236.6 fps（≥55）、预算内存 235.8 MB（<250）、双视图真实滚动与遍历证据完整；`git diff --check` 通过。
- 专项 e2e 已单独串行运行并通过：`skills-bar.test.js`（含 step-edit）、`editor-keys-warnings.test.js`、`editor-compatibility.test.js`、完整的 `verify` 两轮（预检与最终）。`editor-keys-warnings.test.js` 测试窗口补充 `backgroundThrottling:false` 与置顶显示，避免自动化窗口被其他窗口遮挡时节流渲染帧导致真实滚动用例抖动。
- 新增诊断脚本未加入默认 `npm` 脚本 / `tests/run-all.mjs`；是否纳入由主 Agent 决定，接入命令见第 13 节。

## 8. 未达到目标的原因

1. **热启动 ≤210 MB / 全部进程 ≤380 MB**：Electron 基础进程开销占主导（Browser 约 102 MB、GPU 约 117–148 MB、Utility 约 52 MB，空页面静态下限约 210 MB）。本次没有通过关闭功能、降低画质、修改 Chromium 开关或强制清工作集来压低读数；预算采样内存从 249.1 降到 235.8 MB（−5.3%），但热启动中位数 224.0 → 224.5 MB（+0.5 MB），全部进程 394.4 → 393.1 MB（−1.3 MB），基本为 Electron 固定开销 + 运行波动。
2. **空闲较 P1 基线下降 ≥15%**：实测较 P1 293.1 MB 下降 6.1%（285.7 → 275.2 MB，相对 P2 基线 −3.7%），私有内存从 153.2 → 141.5 MB（−7.6%）；距 15% 仍有约 26 MB，受 Electron Browser/GPU 固定私人占用与空闲 Tab 基线限制。Windows 工作集裁剪造成的 20–30 MB 波动不能当作代码收益。
3. **视图切换增长 ≤10 MB**：profile 口径 10.1 MB 略超建议目标且接近波动；stress 口径 22.2 MB 受终点视图差异及 Chromium PartitionAlloc 高水位影响。DOM 元素回到基线、监听器回到基线、节点/定时器无累积，已确认不是应用级引用泄漏；自然峰值 −52.2 MB、warm→end 61.5 → 24.8 MB 为可归因改善。
4. **编辑压力增长 ≤8 MB**：profile 编辑阶段私有内存 150.0 → 133.0 MB（−11.3%）且自然峰值明显下降，但压力脚本 GC 后增长 7.7 → 8.4 MB（range 7.6–8.5），略高于 8 MB 建议值；warm→end 36.2 → 32.0 MB、自然峰值 −20.4 MB，说明分配高水位下降但仍有波动。
5. **悬浮窗强制重建 Browser 私有增长 ≤20 MB**：30 轮中 30/30 回收、残留 0，增长只在首次创建透明窗口/渲染进程时发生（Browser 私有 +~42 MB，一次性原生/合成高水位），首开后逐轮斜率接近 0；未发现应用监听器/定时器/窗口引用泄漏。按首次打开前基线的原始口径仍为 +38.8 MB（Browser +40.3、Tab −1.5），故标记未达标并保留分轮证据。
6. **双窗工作集下降幅度**：优化后双窗工作集比优化前低约 53 MB，但私有仅低 2.9 MB，其中包含系统工作集裁剪；因此仅作为“无退化、响应稳定、回收正常”证据，不宣称 53 MB 均为代码释放。

## 9. 未验证范围与潜在风险

- 仅在当前单机环境（Windows 11、RTX 4060 Laptop、2560×1440、125%、约 240 Hz 渲染、单个主显示器）实测；未重新覆盖多显示器不同 DPI、核显/独显切换、Linux/macOS Electron 表现、长时间（小时级）挂机与极端内存压力。
- 按键谱虚拟窗口只对长轴（≥80 步）且单组 ≤40 步、非搜索状态启用；单一超长组（例如 198 条连续注释）回退完整挂载，保持旧行为但无虚拟化收益；搜索状态临时全量挂载 200 卡，搜索完成后恢复窗口并定位当前步。
- 虚拟窗口卸载组用实测整数 `minHeight` 保持滚动高度；极窄窗口或动态字体导致组内换行高度显著变化时，未挂载组的估算高度可能有小幅偏差，重新挂载后会以真实内容高度展开并重新缓存。`syncCursor` 已做二次滚动校准，scroll 事件内同步刷新窗口（不依赖 rAF，避免窗口被遮挡/后台节流时出现空白组）。
- 分轨局部更新仅覆盖 <80 步、非搜索的同结构时长变化；长轴 200 步分轨编辑或结构/文本/键位/语言变化仍走完整虚拟重绘。
- 双窗探针为测量可见性对测试窗口设置了置顶与固定窗口位置；主窗页内跟练使用合成轴；真实游戏/输入法/热键抢占场景未包含在本轮内存探针中（沿用 G1/跟练既有 e2e 覆盖）。
- `P2-before/after.json` 中的工作集数据受 Windows 工作集裁剪影响；报告以中位数 + 范围、私有内存、JS Heap、DOM/监听器计数交叉呈现。

## 10. 回退方法

工作区含多个 Agent 未提交改动，**禁止 `git reset --hard` / `git clean` / 整文件回退**；按以下文件级方式回退本轮改动即可：

1. 删除新增文件：`js/timeline-delegation.js`、`tests/perf/memory-overlay-default.js`、`tests/perf/memory-dual-window.js`、`docs/1.1.0/P2-before.json`、`P2-after.json`、`P2-memory-comparison.md`、`P2-handoff.md`。
2. `index.html`：移除 `<script src="js/timeline-delegation.js"></script>`。
3. `js/timeline-render.js`：移除 `ensureDelegation(container)` 与分轨 `TimelineLaneView.patch` 分支，并在 `createStepEl` / `createSlot` 中恢复原有逐卡 click / dblclick / dragstart / dragend / 耗时按钮监听与插槽监听；删除 `ensureDelegation` / `onStepDragStart` 委托包装。
4. `js/timeline-lane-view.js`：移除 `patch` / `reset` / `viewCache` / `envKey` / `contentKey` / `warningKey` 与 `TimelineRender` 传入的 `warningIndex` 缓存逻辑；恢复每卡 keydown 监听。
5. `js/timeline-keys-view.js`：将 `VIRTUAL_MIN` 设为 `Number.MAX_SAFE_INTEGER` 可立即关闭长轴虚拟窗口并回退完整挂载（如需完全恢复旧结构，同时恢复逐卡 keydown 与简化 `render/prepare/stash`）；`measure.js` / `budget.mjs` 恢复 `mounted === 200` 断言；e2e 长轴测试恢复旧样例/断言。
6. `js/timeline-summary.js`：移除 `refresh` / `summaryKey` 与 `data-seg` / `data-sum-key` 属性，`timeline-lane-view.patch` 同时回退后恢复整块 `build`。
7. `js/app-skills-panel.js` / `js/app-step-panel.js` / `js/app-character-drawer.js`：移除各自的签名跳过分支，恢复每次整块渲染；`js/app-statusbar.js` 恢复直接 `Simulator.simulate(steps, team)` 与 `homeSummary.innerHTML` 重建。
8. `tests/perf/memory-overlay.js`、`memory-profile.js`、`memory-stress.js`、`memory-budget.mjs`：移除新增的辅助字段即可，原字段与脚本入口保持兼容（本轮仅新增字段，未改统计口径）。

## 11. 后续仍值得优化的方向

- 在不强制 GC/清工作集前提下，评估视口虚拟化在 flat/time 视图间共享卡片节点池（或更细粒度 DOM 复用），进一步压低 30 轮切换的 Tab PartitionAlloc 高水位；避免同时常驻多套完整视图。
- 对长轴 200 步分轨编辑增加虚拟轨道局部更新（只更新视口内列/时间标签），将编辑局部更新从 <80 步扩展到长轴。
- 研究悬浮窗首开一次性 Browser 私有 +42 MB 的 Electron/Chromium 来源（透明窗口/合成器资源、session 初始化）；当前不通过关闭透明/置顶/鼠标穿透规避。
- 若主 Agent 需要把 `memory-overlay-default.js`、`memory-dual-window.js` 纳入常规验收，可增加独立 npm 脚本（本轮按边界未改 `package.json`）；将长时 5 分钟双窗探针设为发布前手动/夜间检查项，避免拉长日常 `verify`。
- 将按键谱虚拟窗口的行级/单组超长组窗口化作为后续独立课题（需先证明视觉布局与滚动锚点等价），当前已保留单组 ≤40 步的典型长轴窗口与完整组回退。

## 12. 原始数据与复现命令

原始日志保存在独立临时目录 `%TEMP%\wwaxis-p2-20261221-r1\before` 与 `%TEMP%\wwaxis-p2-20261221-r1\after`（profile-1..3 / stress-1..3 / overlay-1..3 / perf-1..3、overlay-default、overlay-extended、dual 与运行日志），不包含个人样例或堆快照。

```powershell
# 清环境，避免 CI 模式绕过本地严格门槛
$env:CI = $null
$env:ELECTRON_RUN_AS_NODE = $null

# 画像 / 压力 / 悬浮窗 / 性能预算（before 与 after 各 3 轮，独立目录）
& .\node_modules\.bin\electron.cmd tests/perf/memory-profile.js "--out=$dir/profile-$i.json"
& npm.cmd run test:perf:memory:stress -- "--out=$dir/stress-$i.json"
& npm.cmd run test:perf:memory:overlay -- "--out=$dir/overlay-$i.json"
& npm.cmd run test:perf
Copy-Item tests/perf/report.json "$dir/perf-$i.json"

# 增补探针
& .\node_modules\.bin\electron.cmd tests/perf/memory-overlay-default.js "--out=$dir/overlay-default-after.json"
& .\node_modules\.bin\electron.cmd tests/perf/memory-overlay.js "--out=$dir/overlay-extended-after.json"
& .\node_modules\.bin\electron.cmd tests/perf/memory-dual-window.js "--out=$dir/dual-after.json" --minutes=5

# 画像汇总（优化前目标对照）与前后对比
node tests/perf/memory-budget.mjs "--from=$p2Dir/after" --prefix=profile- --baseline=docs/1.1.0/P1-before.json "--out=$p2Dir/after/summary.json"
node tests/perf/memory-budget.mjs "--from=$p2Dir/after" --prefix=profile- "--baseline=$p2Dir/before/summary.json" "--out=$p2Dir/comparison.json"

# 全量回归与差异检查
npm.cmd run verify
git diff --check
```

## 13. 初次交接清单（主 Agent 复核结果见第 14 节）

1. **复核按键谱虚拟挂载测试调整**：`tests/e2e/editor-keys-warnings.test.js` 与 `tests/e2e/editor-compatibility.test.js` 的 200 步长轴样例由“198 注释 + 2 技能”调整为代表 40 组×5 步的典型长轴；`tests/perf/measure.js` / `budget.mjs` 不再要求 `.keys-step === 200`，改为校验逻辑总步数 200、虚拟挂载 0<mounted<200、逻辑分组 >1、全轴真实滚动覆盖 200/200 索引、同帧无重复、无空白帧、首末步可达、末步可聚焦选择。保留并加强了点击/搜索/警告/多选/滚动定位行为测试；E1/E2 测试窗口另补充 `backgroundThrottling:false` 与置顶显示，防止自动化窗口被遮挡时节流渲染帧造成滚动用例抖动。请复核是否接受该等价替换（单组 >40 步的旧行为已保留完整挂载，不会破坏注释型长轴）。
2. **文档接入**：`docs/1.1.0/README.md` 进度/验收记录可补记 P2 结果与本文件链接（本轮未改 README，遵守边界）。`P2-handoff.md`、`P2-memory-comparison.md`、`P2-before.json`、`P2-after.json` 可直接归档。
3. **可选 npm 脚本接入**：本轮未改 `package.json` / `tests/run-all.mjs`；如需接入新增诊断：
   - `"test:perf:memory:overlay-default": "electron tests/perf/memory-overlay-default.js"`
   - `"test:perf:memory:dual": "electron tests/perf/memory-dual-window.js --minutes=5"`
   现有 `test:perf:memory:stress` / `overlay` / `test:perf` 接口不变，`tests/perf/report.json` 字段保持兼容并新增遍历字段。
4. **结构预算与依赖**：新增 `js/timeline-delegation.js` 已加入 `index.html` 并通过结构预算（`js` 模块有效行 ≤500、原始行 ≤700）；未引入任何生产依赖或框架，版本号保持 1.0.3。
5. **未完成挑战目标确认**：热启动/全部进程、空闲 ≥15%、视图切换 ≤10 MB、悬浮窗相对首开前 ≤20 MB 均按原始口径标记未达标并附实测解释；请主 Agent 决定是否在发布说明中按“硬门槛通过 + 收益项/未达标项”口径记录，不将这些建议目标改写成硬门槛。

## 14. 主 Agent 接入与复核

- **测试与实现**　接受按键谱分组虚拟渲染。在重挂载时清除旧的占位高度，向上定位时为吸顶摘要预留空间。40 组 × 5 步基准只统计真实进入可用视口的原始索引，校验末步实际获得焦点。集成测试另验点击、键盘选择、搜索退出和跨段定位。新增 4 项边界检查，涵盖 79/80/81 步、40/41 步分组、同一角色连续 200 步及 198 条注释接两步技能。
- **全量验证**　清除测试进程的 `CI` 和 `ELECTRON_RUN_AS_NODE` 后串行执行 `npm.cmd run verify`。单测 1,600 项和集成测试 685 项全部通过，其中按键谱与警告 34 项。行覆盖率 90.81%，分支覆盖率 79.38%。本地首屏 48 ms，200 步分轨 240.1 fps、按键谱 239.1 fps。按键谱滚动后 253.2 MB，反复切换后预算读数 236.4 MB。11 个滚动位置覆盖 200/200 个可见索引，挂载 40–60 步，重复、空窗和可见空白均为零。
- **数据复核**　从优化前后两份 JSON 的分轮记录各复算 120 个中位数，与汇总一致。内存画像与滚动基准的初始挂载量分别为 35 和 40。两者没有固定的挂载上限含义。保留原始挑战目标，未达标项见[进度清单](README.md)。
- **诊断修正**　初次主 Agent 双窗采样在约 180 秒时已显示 idle，约 190 秒时只剩一个渲染进程。原脚本在窗口销毁后仍返回成功，该次数据作废，未确定中断原因。独立诊断现检查窗口可见性、进程数、播放状态、实际推进、正常回收和再次跟练，异常返回非零退出码。测试使用计时模式及临时配置，不注册桌面全局快捷键。默认回收探针从最后一次隐藏的实际时刻开始计时。两个测试入口已接入 `package.json`，均在默认套件之外单独运行。
- **独立复测**　两项诊断修正后重新运行 ESLint 和两个独立入口。5 分钟双窗测试持续 300.009 秒，计时推进 327 次，31 个采样点均为双窗可见、渲染进程数 2、状态 running。主窗最小化、恢复、隐藏回收与再次跟练均通过。隐藏 30.083 秒后渲染进程回收。默认复用测试在 4.402 秒内快速开关 10 次，窗口和渲染 PID 均复用 10 次，最后隐藏 30.081 秒后回收。两次均无残留渲染 PID。另在临时副本中主动隐藏悬浮窗，脚本保存中断证据并以退出码 1 结束。
- **读数限制**　[复测记录](P2-review.json)中双窗 Browser + Tab 工作集为 161.6–345.4 MB，私有内存为 216.9–247.7 MB。两者变化幅度不同，不用单次终点值估算节省量。合成轴计时跟练未覆盖真实游戏、全局热键、实体键鼠或混合 DPI 多屏环境。
