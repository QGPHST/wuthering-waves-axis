# WWAxis 1.1.0 · P1 性能与内存专项交接报告

> 阶段代号：P1（独立性能优化，不涉及 H1 / H2）。
> 版本号保持 `1.0.3`；未提交、未推送、未打包、未发布。
> 仅使用临时 `userData` 与通用测试样例（椿 / 散华 / 守岸人），未读取或触碰 `examples/axes/` 个人样例。
> 工作区原有未提交改动全部保留；未修改 `package.json`、`package-lock.json`、`tests/run-all.mjs`、`docs/1.1.0/README.md`、`.github/workflows/release.yml`。

## 1. 优化前基线

环境：Windows x64、Electron 45.7.0、Node `v26.13.1`、1180 × 760（画像）/ 1280 × 800（既有性能预算）。
方法：优化前在同一台机器、同一临时存档与同一脚本下执行 3 次；`CI` 环境变量已清除，使用本地严格门槛。完整数据见 [P1-before.json](P1-before.json)。

### 1.1 `memory-profile.js` 优化前中位数（GC 后，除非注明）

| 阶段 | Browser + Tab | 全部进程 | Browser | Tab | GPU | Utility | JS Heap Used/Total | DOM 元素 | CDP 节点 | 监听器 | 已加载图片 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 热启动（空队伍 / 空轴） | 227.3 MB | 397.5 MB | 103.8 | 124.0 | 118.6 | 51.7 | 1.7 / 2.8 MB | 1,837 | 5,108 | 793 | 12 |
| 三人队伍 + 启动 4 / 循环 10 步 | 235.1 MB | 413.9 MB | 103.8 | 131.5 | 127.1 | 51.7 | 1.9 / 2.8 MB | 2,110 | 5,744 | 916 | 36 |
| 跟练预览 30 轮 | 245.5 MB | 427.3 MB | 105.8 | 141.4 | 130.2 | 51.7 | 2.0 / 2.8 MB | 2,109 | 5,754 | 916 | 36 |
| 抽屉 30 轮 | 258.2 MB | 443.5 MB | 105.4 | 152.1 | 134.1 | 51.7 | 2.1 / 2.8 MB | 2,812 | 7,582 | 916 | 67 |
| 编辑 + 撤销重做 40 轮（自然峰值） | 407.8 MB | 602.1 MB | 106 | 300.1 | 143.5 | 51.7 | 5.8 / 12.9 MB | 2,812 | 7,595 | 26,452 | 67 |
| 200 步三人分轨 | 282.5 MB | 479.8 MB | 106.1 | 177.4 | 146.1 | 51.7 | 2.9 / 3.6 MB | — | 7,732 | 980 | 79 |
| 200 步按键谱 | 283.4 MB | 477.7 MB | 105.7 | 177.6 | 142.7 | 51.7 | 3.0 / 3.9 MB | 3,633 | 9,083 | 1,839 | 97 |
| 反复切换 30 轮（自然读数） | 332.5 MB | 542.7 MB | 107.7 | 226.6 | 158.6 | 51.7 | 4.2 / 11.1 MB | 2,891 | 9,444 | 2,567 | 77 |
| 完整交互后空闲 | 293.1 MB | 494.1 MB | 108.2 | 183.3 | 154.2 | 51.7 | 3.2 / 3.9 MB | 2,893 | 9,258 | 1,981 | 75 |

补充：冷启动首屏 632 ms；热启动首屏 56 ms；热启动自然读数 228.9 MB，空闲自然读数 297.7 MB；空闲 CPU 采样中位数 0.4%，热启动 CPU 0.6%。

### 1.2 既有 `npm run test:perf` 优化前中位数（3 次）

| 指标 | 中位数 | 最小 / 最大 |
|---|---:|---:|
| 热首屏 first-paint | 60 ms | 60 / 68 ms |
| 冷首屏 first-paint | 652 ms | — |
| 200 步三人分轨 | 240.0 fps | 234.1 / 240.0 |
| 200 步按键谱 | 240.1 fps | 232.6 / 240.2 |
| 预算内存 Browser + Tab | 242.9 MB | 242.3 / 246.7 MB |
| 全部进程工作集 | 431.2 MB | 427.8 / 443.8 MB |
| 热首屏后 Browser + Tab | 222.1 MB | 220.7 / 223.8 MB |
| 分轨滚动后 | 234.2 MB | 232.5 / 235.5 MB |
| 按键谱滚动后 | 248.4 MB | 246.8 / 250.2 MB |
| 反复切换 4 轮后 | 242.9 MB | 242.3 / 246.7 MB |

## 2. 性能瓶颈排名与测量证据

### 第 1 位：Electron / Chromium 渲染基座与静态页面开销（不可通过业务代码消除）

使用独立探针在同一台机器上测量（不是应用统计口径的替换）：

| 探针 | Browser + Tab | 全部进程 | Tab | GPU | 说明 |
|---|---:|---:|---:|---:|---|
| `about:blank` 空窗口 | 165.2 MB | 312.6 MB | 68.9 MB | 95.4 MB | Electron 固有基座（Browser 96.3 + Utility 51.4 + GPU 95.4 + Tab 68.9） |
| `index.html` 禁用 JavaScript | 209.8 MB | 372.5 MB | 109.0 MB | 110.7 MB | 仅静态 HTML + 8 份 CSS 已达 209.8 MB；目标 ≤210 MB 几乎没有空间给应用 JS |
| 正常加载后清空整个 `<body>` | 224.5 MB | 392.4 MB | 121.6 MB | 116.2 MB | DOM 归零后工作集几乎不下降：Windows 工作集/Chromium 分区内存不随 DOM 释放立即归还 |
| 正常加载后仅移除角色列表 DOM | 223.8 MB | 392.3 MB | 121.2 MB | 116.8 MB | 原有懒加载头像 + 移除 670 个元素，工作集变化在噪声内 |
| 正常加载（含全部脚本与初始化） | 232.9 MB | 405.0 MB | 130.0 MB | 120.1 MB | 脚本解析 / 执行约 +14 MB Tab，`App.init` 运行时约 +7 MB Tab |

JS Heap 实测仅 1.7–3.2 MB（CDP `Runtime.getHeapUsage`），`performance.memory` 在 Electron 中恒定分桶（9.5 MB），不能解释 100+ MB 的渲染进程占用。瓶颈是 Chromium 渲染器基座、静态 DOM/CSS 布局与栅格/合成内存，而不是 JS 对象泄漏。

### 第 2 位：隐藏面板与离屏资源常驻

- 角色抽屉关闭后仍保持 `visibility: hidden` + `translateX(104%)`，第 61 行角色节点与已解码头像长期留在 DOM 中。优化前抽屉打开加载 31 张头像，关闭后仍为 31 张；30 轮后 CDP 节点 7,582（比常规队伍 +1,838），Browser + Tab 比打开前多 12.7 MB。
- 按键谱每组头像使用原生 `loading="lazy"`，但 200 步长轴下滚入视口后 18 个组头像被解码，加上抽屉与详情弹窗残留，按键谱阶段共加载 97 张图片 / 1.60M 解码像素。
- 按键谱 DOM 复用缓存在离开按键谱后一直保留整份 fragment（约 1,300+ 节点），仅在签名变化时才释放。

### 第 3 位：长轴视图切换与编辑重绘的 DOM 分配器高水位

- 反复切换 4 种视图 30 轮（120 次整棵时间轴重建）自然峰值 332.5 MB，GC 后 DOM 元素从 2,891 回到 2,891，但 CDP 节点仍 9,444、GPU 私有内存与 PartitionAlloc 高水位保留，GC 后 Browser + Tab 仍比切换前多 7.4 MB（自然口径）。
- 编辑 + 撤销重做 40 轮触发约 240 次整棵时间轴渲染，瞬时产生 26,452 个事件监听器、自然峰值 407.8 MB；GC 后 JS Heap 仅 2.9 MB、DOM 节点稳定，但分配器/栅格高水位仍比之前高约 20 MB。
- 跟练预览 30 轮、队伍切换、角色详情均表现出类似“先升后平台”的分配器预热特征，未发现随轮次线性增长且 JS 堆持续上涨的泄漏。

### 第 4 位：重复模拟与重复警告分析

每次轴变更时：`TimelineRender.render()` 调用 `StepWarnings.analyze()`（内部 `Simulator.simulate`），`AppStepPanel.renderWarnings()` 在警告页激活时再次调用同一分析；`AppStatusBar.updateStatusBar()` 与其内部 `updateHomeSummary()` 又各自调用一次 `Simulator.simulate`。200 步轴下每次编辑重复执行 3–4 次模拟与警告构建，产生额外临时对象。

### 第 5 位：隐藏元素的合成 / 滤镜与空闲 rAF

- 顶栏帧率 `#topbar-fps` 在工作区布局下 `display: none`，但 `startFpsMeter()` 仍每帧请求 `requestAnimationFrame`，造成空闲唤醒与 JS 调度。
- `#char-tooltip` 在默认隐藏（`opacity: 0`）时也一直带有 `backdrop-filter: blur(8px)`，形成常驻离屏模糊层；角色抽屉全屏根节点在关闭时仍是固定定位 + transform 合成层。
- 弹窗 `backdrop-filter` 与抽屉背景层会推高 GPU 私有内存：探针中打开抽屉使 GPU 进程私有内存从约 118 MB 升至 173 MB（隐藏 `.cd-backdrop` 可降约 19 MB），但移除模糊会改变视觉效果，因此只移除了“隐藏时”的无效模糊层。

### 第 6 位：悬浮窗独立渲染进程

未开启悬浮窗时只创建主窗口渲染进程。`memory-overlay.js` 测得悬浮窗打开后新增一个独立渲染进程（110.0 MB 工作集 / 40.7 MB 私有），全部进程增加约 138 MB。隐藏后默认 30 秒空闲回收销毁窗口（诊断中临时设为 300ms），销毁后渲染进程退出、无残留 PID。反复销毁 / 创建 10 轮后 Browser + Tab 私有内存合计增长 42.7 MB（见第 9 节）。

## 3. 每项优化的原理

| 编号 | 优化 | 原理 | 保留的行为 |
|---|---|---|---|
| O1 | 顶栏帧率可见性感知（`js/app-statusbar.js`，由 `AppShell.init` 调用 `AppStatusBar.init` 启动；移出 `app-shell.js` 以满足 500 行结构预算） | 用 `IntersectionObserver` 监听 `#topbar-fps` 是否真正可见，结合 `visibilitychange`；不可见时 `cancelAnimationFrame`，重新可见时重新计数。隐藏时不执行任何 rAF 回调 | 经典布局顶栏仍每 500ms 刷新真实 FPS（既有主窗口集成测试覆盖）；工作区布局展开导航时元素移入可见区后自动恢复；不显示时不再空转 |
| O2 | 角色抽屉头像按需解码（`app-character-drawer-view.js` + `app-character-drawer.js`） | 列表头像改为 `data-src`，由以列表滚动容器为 `root` 的 `IntersectionObserver` 在接近视口（160px 余量）时赋 `src`；滚动时继续加载 | 保留 61 个 `.cd-char-item`、搜索 / 筛选 / 槽位 / 自定义角色包 / 缺图 `data-img-fallback="hide"` 回退与首字占位；图片仍是原始资源，显示清晰度不变 |
| O3 | 抽屉关闭后释放隐藏 DOM / 图片与合成层（`app-character-drawer.js` + `css/character-drawer.css`） | 关闭后等待 240ms 滑出过渡结束，清空列表 / 槽位 / 筛选并给根节点加 `cd-idle`（`display: none`）；重新打开时移除 `cd-idle`、同步重绘并强制一帧回流，保留滑入动画 | 关闭动画仍完整播放；`open()` 原本每次都会重置状态并重绘，因此清空后重开无行为差异；`isOpen()`、焦点归还、Esc 分层、切队同步均不变 |
| O4 | 按键谱组头像按需解码 + 离屏释放（`js/timeline-keys-view.js`） | 组头像改用 `data-src`，由以 `#timeline-container` 为 `root` 的 `IntersectionObserver` 在 240px 余量内加载；暂存（离开按键谱）时断开观察器并移除已加载的 `src`，恢复时重新观察；保留 `builtSig` DOM 复用 | 200 个 `.keys-step` 节点、40 个 `.keys-group`、原始索引、搜索 / 警告定位 / 多选 / 键盘焦点 / 编辑条 / 跟练预览全部不变；无 `IntersectionObserver` 环境自动退回全部加载 |
| O5 | 按键谱隐藏缓存限时回收（`js/timeline-keys-view.js`） | 按键谱 DOM 移出容器进入 `stashCache` 后设置 4 秒定时器；期间切回立即复用，超过 4 秒仍停留在其它视图则丢弃 fragment 与签名，下次进入按键谱再按现有渲染路径重建 | 保留“按键谱 DOM 复用缓存”；快速来回切换（含既有性能测试 4 轮切换）仍命中缓存；长轴数据、滚动位置定位逻辑不变 |
| O6 | Tooltip 隐藏态去除模糊层（`css/style.css`） | 把 `backdrop-filter: blur(8px)` 移到 `.char-tooltip.on`，隐藏态增加 `visibility: hidden` 并用 `transition` 延迟隐藏 | 显示时完全相同的模糊、位移与淡入过渡；隐藏时不再持有离屏模糊合成层 |
| O7 | 警告分析按状态版本缓存（`js/timeline.js` + `js/character-packs.js` + `js/step-warnings.js` + `js/timeline-render.js` + `js/app-step-panel.js`） | `Timeline` 增加只读 `revision`，仅在非 `viewOnly` 的内容变更时递增；`CharacterPacks` 增加 `revision`，在 `apply` / `applyAll` / `reset`（角色包增删 / 覆盖）时递增；`StepWarnings.analyzeCurrent(team)` 以 `revision + 语言 + 角色包版本 + 队伍` 为键缓存分析结果；渲染层与警告面板共用；纯函数 `analyze()` 保持不变 | 切段 / 单步指针 / 选区等 `viewOnly` 变更不触发重算；语言切换、队伍变化、步骤内容变化（含撤销重做 / 导入 / 清空）与角色包补回 / 冷却数据更新都会使键失效；既有直接调用 `StepWarnings.analyze()` 的单测不受影响 |
| O8 | 状态栏与主页摘要共用一次模拟（`js/app-statusbar.js`） | `updateStatusBar()` 模拟一次总时长后把结果传给 `updateHomeSummary(total)`；外部单独调用 `updateHomeSummary()` 时仍自行模拟一次 | 状态栏文案与主页概览数值来源一致，原有独立入口保持可用 |

## 4. 实际修改文件及模块职责

| 文件 | 修改内容 |
|---|---|
| `js/app-statusbar.js` | 新增可见性感知的顶栏 FPS 仪表（原在 `app-shell.js`，迁移以满足单文件 500 行有效代码预算）；`updateStatusBar` / `updateHomeSummary` 复用同一次模拟结果 |
| `js/app-shell.js` | 移除原有常驻 rAF 的 FPS 实现，改由 `AppStatusBar.init` 启动（净减少约 35 行有效代码，结构预算通过：459/579） |
| `js/app-character-drawer.js` | 头像懒加载观察器、关闭 240ms 清理定时器、空闲态 `cd-idle` 切换与打开回流（先空骨架回流→加 `on`→重绘）、打开时重建全部区域 |
| `js/app-character-drawer-view.js` | 抽屉列表头像由 `src` 改为 `data-src`，保留 `loading="lazy"`、`decoding="async"`、`data-img-fallback="hide"` 与首字占位 |
| `css/character-drawer.css` | 新增 `.cd-root.cd-idle { display: none; }`（不影响关闭过渡） |
| `js/timeline-keys-view.js` | 组头像懒加载观察器、暂存时释放 `src`、4 秒缓存回收定时器、恢复时重建观察器 |
| `css/style.css` | `.char-tooltip` 隐藏态 `visibility: hidden`，`backdrop-filter` 仅在 `.on` 生效 |
| `js/timeline.js` | 新增 `revision` / `getRevision()`，非 `viewOnly` 的 `emitChange` 递增版本号 |
| `js/character-packs.js` | 新增 `revision` / `getRevision()`，角色包 `apply` / `applyAll` / `reset` 时递增，供警告缓存判断缺包补回 / 冷却数据变更后失效 |
| `js/step-warnings.js` | 新增并导出 `analyzeCurrent(team)` 状态缓存（键含步骤版本、语言、角色包版本、队伍）；原有 `analyze` 及全部导出保持不变 |
| `js/timeline-render.js` | 渲染入口改用 `StepWarnings.analyzeCurrent(host.getTeam())` |
| `js/app-step-panel.js` | 警告面板改用 `StepWarnings.analyzeCurrent(ctx.getTeam())` |
| `tests/perf/memory-profile.js`（新增） | 18 个交互阶段内存画像：进程 WS / 私有内存 / CPU、CDP JS Heap、DOM 节点 / 监听器、图片数量与解码像素；自然读数与 GC 辅助读数分开 |
| `tests/perf/memory-stress.js`（新增） | 6 类压力循环（视图切换 30 轮、抽屉 30 轮、角色详情 30 轮、跟练预览 30 轮、队伍切换 20 轮、编辑撤销 40 轮），记录首次 / 预热 / 结束 / 空闲回收四个检查点 |
| `tests/perf/memory-overlay.js`（新增） | 走真实 `desktop/window-manager.js` 路径的悬浮窗打开 / 隐藏回收 / 10 轮重建诊断 |
| `tests/perf/memory-budget.mjs`（新增） | 串行执行画像 3 次并汇总中位数 / 最小 / 最大，输出 P1 目标与现有 250 MB 回归门禁（支持 `--from` 复用已有采集结果） |
| `docs/1.1.0/P1-before.json` / `P1-after.json` / `P1-memory-comparison.md` / `P1-performance-handoff.md`（新增） | 基线、优化后数据与交接文档 |

未修改：`package.json`、`package-lock.json`、`tests/run-all.mjs`、`docs/1.1.0/README.md`、`.github/workflows/release.yml`；未新增任何生产依赖；`js/` 模块结构、v1–v4 文件兼容、分享、队伍轴、草稿、变量、条件、锚点、自定义键位、经典布局均未改动语义。

## 5. 优化前后对比表

完整表见 [P1-memory-comparison.md](P1-memory-comparison.md)；以下为关键行（3 次中位数）：

| 指标 | 优化前 | 优化后 | 变化 |
|---|---:|---:|---:|
| 热启动 Browser + Tab（GC 后） | 227.3 MB | 225.2 MB | −2.1 MB（−0.9%） |
| 热启动全部进程（GC 后） | 397.5 MB | 392.9 MB | −4.6 MB（−1.2%） |
| 完整交互后空闲 Browser + Tab（GC 后） | 293.1 MB | 291.2 MB | −1.9 MB（−0.6%） |
| 完整交互后空闲全部进程（GC 后） | 494.1 MB | 489.2 MB | −4.9 MB（−1.0%） |
| 完整交互后空闲 GPU 进程 | 154.2 MB | 144.9 MB | −9.3 MB（−6.0%） |
| 抽屉 30 轮后 Browser + Tab（GC 后） | 258.2 MB | 252.2 MB | −6.0 MB（−2.3%） |
| 抽屉 30 轮后全部进程（GC 后） | 443.5 MB | 436.7 MB | −6.8 MB（−1.5%） |
| 200 步按键谱后 Browser + Tab（GC 后） | 283.4 MB | 280.5 MB | −2.9 MB（−1.0%） |
| 200 步按键谱后全部进程（GC 后） | 477.7 MB | 472.3 MB | −5.4 MB（−1.1%） |
| 反复切换 30 轮后（GC 后） | 297.6 MB | 294.7 MB | −2.9 MB（−1.0%） |
| 反复切换 30 轮全部进程（GC 后） | 504.4 MB | 497.9 MB | −6.5 MB（−1.3%） |
| 抽屉打开加载头像 | 31 / 64 张 | 11 / 64 张 | −64.5% |
| 抽屉关闭后残留头像 | 31 / 67 张 | 0 张 | 释放 |
| 按键谱阶段已加载图片 / 解码像素 | 97 张 / 1.60M px | 34 张 / 0.57M px | −64.9% / −64.5% |
| 空闲已加载图片 / 解码像素 | 75 张 / 1.24M px | 44 张 / 0.73M px | −41.3% / −41.0% |
| 抽屉 30 轮后 DOM 元素 / CDP 节点 | 2,812 / 7,582 | 2,109 / 5,733 | −25.0% / −24.4% |
| 空闲 DOM 元素 / CDP 节点 | 2,893 / 9,258 | 2,190 / 7,431 | −24.3% / −19.7% |
| `measure.js` 预算内存 Browser + Tab | 242.9 MB | 243.1 MB | +0.2 MB（噪声内持平） |
| 200 步分轨 / 按键谱滚动帧率 | 240.0 / 240.1 fps | 234.6 / 237.6 fps | −2.3% / −1.0%（仍远高于 55） |
| 热首屏 first-paint | 60 ms | 72 ms（68 / 72 / 76） | +12 ms（<700 ms 门槛） |

## 6. 各进程内存变化

`memory-profile.js` 记录的 Browser / Tab / GPU / Utility 工作集（GC 后，中位数，单位 MB；Utility 为自然读数）：

| 阶段 | Browser 前→后 | Tab 前→后 | GPU 前→后 | Utility 前→后 | Browser + Tab 前→后 | 全部进程 前→后 |
|---|---:|---:|---:|---:|---:|---:|
| 热启动 | 103.8 → 102.6 | 124.0 → 121.1 | 118.6 → 117.5 | 51.7 → 51.9 | 227.3 → 225.2 | 397.5 → 392.9 |
| 抽屉 30 轮 | 105.4 → 104.4 | 152.1 → 149.2 | 134.1 → 132.5 | 51.7 → 51.9 | 258.2 → 252.2 | 443.5 → 436.7 |
| 200 步按键谱 | 105.7 → 105.4 | 177.6 → 174.2 | 142.7 → 139.6 | 51.7 → 51.9 | 283.4 → 280.5 | 477.7 → 472.3 |
| 反复切换 30 轮 | 108.0 → 107.0 | 188.4 → 185.8 | 158.5 → 151.3 | 51.7 → 51.9 | 297.6 → 294.7 | 504.4 → 497.9 |
| 完整交互后空闲 | 108.2 → 107.0 | 183.3 → 181.5 | 154.2 → 144.9 | 51.7 → 51.9 | 293.1 → 291.2 | 494.1 → 489.2 |

- `privateBytes`（Browser + Tab，GC 后）：热启动 103.8 → 102.6 MB；抽屉 30 轮 129.1 → 125.6 MB；按键谱 151.2 → 148.0 MB；切换 30 轮 162.6 → 158.9 MB；空闲 158.8 → 156.4 MB。
- 悬浮窗独立渲染进程打开时增加 110.0 MB 工作集和 40.7 MB 私有内存，隐藏回收后进程退出。10 轮强制销毁重建无残留渲染进程，Browser + Tab 私有内存合计从 99.7 增至 142.4 MB。默认 30 秒复用策略可避免快速开关时反复重建。
- 统计口径提醒：Windows 工作集包含共享页，各进程相加可能重复计算共享内存；“全部进程”只是 Chromium 各进程工作集合计，不是系统私有提交总量。私有内存更能反映归属，两者均保留在 JSON 中。

## 7. JS Heap 和 DOM 节点变化

| 指标 | 优化前 | 优化后 | 说明 |
|---|---:|---:|---|
| 热启动 JS Heap Used / Total | 1.7 / 2.8 MB | 1.7 / 2.5 MB | CDP `Runtime.getHeapUsage` |
| 200 步按键谱 JS Heap Used / Total | 3.0 / 3.9 MB | 2.9 / 3.8 MB | 200 步数据与 200 个 `.keys-step` 均保留 |
| 空闲 JS Heap Used / Total | 3.2 / 3.9 MB | 3.0 / 3.8 MB | 业务 JS 对象很小 |
| 抽屉 30 轮 DOM 元素 / CDP 节点 / 监听器 | 2,812 / 7,582 / 916 | 2,109 / 5,733 / 917 | 隐藏抽屉列表与槽位不再常驻 |
| 空闲 DOM 元素 / CDP 节点 / 监听器 | 2,893 / 9,258 / 1,981 | 2,190 / 7,431 / 1,982 | 监听器数量基本不变，按键谱结构未删减 |
| 按键谱 200 个 `.keys-step` 节点 | 200 | 200 | 既有结构断言与滚动证据保持 |
| 反复切换 30 轮 DOM 元素 | 2,891 | 2,188 | 减少隐藏抽屉节点；时间轴自身仍是单视图 |
| `measure.js` 时间轴节点（切换 4 轮） | 932 | 932 | 未累积 |

`performance.memory.usedJSHeapSize` 在本机 Electron 中始终显示 9.5 MB，未用于结论；所有 JS 堆数字来自 CDP。CDP `Memory.getDOMCounters.nodes` 含文本节点与尚未回收的 Detached DOM，因此高于 `querySelectorAll('*')` 的元素数；这些差异在第 9 节说明。

## 8. CPU、GPU、帧率和首屏变化

- **CPU**（2.5s 采样，中位数）：热启动 0.6% → 0.3%；完整空闲 0.4% → 0.3%；按键谱后 0.4% → 0.4%。窗口隐藏时 FPS 仪表不再执行 rAF；CPU 采样在 Windows 上有 ±0.2 个百分点波动，未做夸大。
- **GPU**：GPU 进程工作集在空闲时 154.2 → 144.9 MB（−9.3 MB，−6.0%），反复切换后 158.5 → 151.3 MB（−7.2 MB）；优化前探针发现隐藏 Tooltip 的常驻 `backdrop-filter` 与抽屉隐藏层带来额外合成开销。弹窗打开时的全屏模糊仍保留（视觉验收要求），未通过取消模糊来换成绩。
- **帧率**（`npm run test:perf`，严格本地 55fps 门槛）：200 步三人分轨 240.0 → 234.6 fps（−2.3%），按键谱 240.1 → 237.6 fps（−1.0%）；两种视图都仍远高于门槛，滚动距离 1,172–1,173 px、可见范围变化与 200 步挂载证据均通过。
- **首屏**：`measure.js` 热首屏 60 → 72 ms（68 / 72 / 76，仍远低于 700 ms）；冷首屏 652 → 612 ms；`memory-profile.js` 热首屏 56 → 52 ms、冷首屏 632 → 556 ms。热首屏的小幅波动在噪声范围内。

## 9. 压力测试与内存泄漏检查结果

### 9.1 `memory-stress.js`（优化后单次运行；1180 × 760）

| 压力项 | 轮次 | 前 → 首次(1 轮) | 前 → 预热(5 轮) | 前 → 结束(自然) | 前 → 空闲(GC) | JS Heap 变化 | DOM 元素变化 | 结论 |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| 四视图切换 | 30 | +11.3 | +32.1 | +71.3 | +20.7 | +0.3 MB | −2 | 非 JS/DOM 泄漏；Detached DOM 与栅格/分配器高水位，空闲后仍高于 10 MB 目标 |
| 角色抽屉 | 30 | +2.5 | +6.1 | +52.5 | +8.9 | 0 MB | 0 | 结束自然峰值为分配器高水位；关闭后清理生效，空闲回落，未持续增长 |
| 角色详情 | 30 | +1.3 | +2.1 | +1.7 | −3.0 | +0.1 MB | 0 | 无泄漏 |
| 跟练预览 | 30 | +1.0 | +2.3 | +15.3 | +4.9 | 0 MB | −1 | 预热后平台，空闲回落 |
| 队伍切换 | 20 | +2.1 | +3.4 | +10.7 | +4.9 | +0.1 MB | 0 | 无泄漏 |
| 编辑 + 撤销重做 | 40 | −0.1 | +12.0 | +46.7 | +13.2 | +0.2 MB | 0 | 全量重绘导致分配器高水位；JS 堆稳定，空闲后部分回落 |

> 表中数值为同一次运行各检查点相对“前”的 Browser + Tab 工作集差值（MB），完整原始读数见 [P1-after.json](P1-after.json) 的 `stress` 字段。
> 整体判断：所有压力项的 JS Heap 变化 ≤0.3 MB、DOM 元素回到起点、事件监听器无净增长（抽屉 / 详情 / 跟练 / 队伍 / 编辑均为 0，视图切换多出的监听器来自仍保留的按键谱 200 节点结构）；内存增长来自 Chromium Blink/Oilpan Detached DOM 与分区分配器、GPU 栅格缓存的高水位，而不是应用持有的数组 / Map / 定时器。唯一超过 10 MB 的稳态增长是“四视图切换 30 轮”和“编辑撤销重做 40 轮”，已列入未达标原因与后续方向。

### 9.2 优化前后同类场景（`memory-profile.js` 3 次中位数，GC 后）

| 场景 | 优化前 | 优化后 | 变化 |
|---|---:|---:|---:|
| 跟练预览 30 轮 | 245.5 MB | 246.2 MB | +0.7 MB（噪声内持平） |
| 抽屉 30 轮 | 258.2 MB | 252.2 MB | −6.0 MB |
| 编辑撤销 40 轮 | 293.1 MB | 288.2 MB | −4.9 MB |
| 切换 30 轮 | 297.6 MB | 294.7 MB | −2.9 MB |
| 空闲（全部交互后） | 293.1 MB | 291.2 MB | −1.9 MB |

### 9.3 悬浮窗生命周期（`memory-overlay.js`）

- 打开：新增独立渲染进程（110.0 MB WS / 40.7 MB 私有），共 12 个步骤卡片 / 269 个节点 / 22 张已加载图片；Browser + Tab 218.0 → 342.2 MB，全部进程 379.9 → 518.5 MB。
- 隐藏并回收：回收成功，渲染进程数回到 1，Browser + Tab 232.4 MB（工作集未完全归还），全部进程 408.8 MB。
- 连续打开 / 关闭 10 轮，10/10 回收成功，无残留渲染进程 PID。Browser + Tab 工作集增长 17.9 MB，全部进程工作集增长 40.9 MB。诊断将回收时间改为 300ms 以强制重建，默认 30 秒回收下快速开关复用隐藏窗口。
- 按 `P1-after.json` 中的 `overlay.baseline` 与 `overlay.rounds.processes` 核算，`privateMB` 为 Browser + Tab 合计，增长 42.7 MB。两次采样都只有同一主窗口渲染进程，私有内存从 61.3 增至 61.9 MB。扣除该项后，Browser 约从 38.4 增至 80.5 MB，增长约 42.1 MB。接入后的脚本保留 `growthPrivateMB`，新增 `growthPrivateMainMB` 与 `growthPrivateRendererMB` 分项，原始记录保留不变。

## 10. 完整测试结果

最终代码上执行 `npm.cmd run verify`（已清除 `CI` 环境变量，使用本地严格门槛），结果 **✔ 全部通过**：

- **测试总数：2,201 项通过 / 0 项失败**（与基线一致，未删除或削弱既有断言；P1 新增的诊断脚本为独立入口，未加入默认 `run-all`）。
  - 单元测试 1,567 项（含结构预算 7 项、依赖图 4 项）。
  - Electron 集成测试 634 项：悬浮窗 176 项、主窗口 172 项、角色抽屉 19 项、分轨 / 技能栏 / 单步编辑 52 项、D2 高级编辑 61 项、E1 按键谱 + E2 警告定位 30 项、跟练预览与悬浮窗 31 项、G1 兼容与体验 93 项。
- **覆盖率**：Statements 90.58%（6,573 / 7,256）、Branches 79.67%（1,733 / 2,175）、Functions 84.91%（304 / 358）、Lines 90.58%，均高于 80% / 70% / 80% / 80% 门槛。
- **结构预算**：7 项通过（`js/` 有效代码 ≤500 行且原始 ≤700 行；`app-shell.js` 459 / 579，`app-character-drawer.js` 469 / 542）。
- **性能预算**（在 verify 内执行一次，本地严格阈值）：首屏 64 ms（<700 ms）、三人分轨 233.6 fps、按键谱 238.1 fps（均 ≥55 fps）、预算内存 Browser + Tab 245.4 MB（<250 MB）、切换 4 轮时间轴节点 932 → 932；双视图真实滚动证据完整。
- **专项诊断脚本**：`memory-profile.js` 3 次（优化前 / 后）、`memory-stress.js` 1 次、`memory-overlay.js` 1 次、`memory-budget.mjs --from` 汇总与 `--runs=1` 真实 spawn 路径均执行成功；`memory-budget.mjs` 的现有 250 MB 回归门禁通过，P1 目标按第 11 节如实标注未达标。
- **静态检查**：`npm.cmd run lint` 通过；`git diff --check` 无空白错误（仅仓库既有 LF→CRLF 提示）。
- **回归修复记录**：
  1. 首轮 verify 发现 `app-shell.js` 因 FPS 代码超出 500 行有效代码预算 → 将可见性感知 FPS 仪表迁移到 `app-statusbar.js` 后通过。
  2. 第二轮 verify 发现 E2 缺包补回后警告缓存未失效 → 为 `CharacterPacks` 增加 `revision` 并纳入缓存键后 30/30 通过。
  3. 第三轮 verify 发现 820 宽度下抽屉打开测试在负载下偶发命中失败 → 调整 `open()` 为先对空闲骨架回流、添加 `on` 后再重绘，保持滑入过渡起始时机；连续 2 次单测与最终全量 verify 均 52/52 通过。
  - 上述最后两处修复发生在 `P1-after.json` 采集之后，只涉及缓存失效键与抽屉打开顺序，不改变内存路径；P1-after 画像数据仍代表最终优化集，完整 verify 在最终代码上执行。

## 11. 未达到目标的原因

| 目标 | 实测 | 未达到原因 |
|---|---|---|
| 热启动 Browser + Tab ≤210 MB | 225.2 MB | Electron 空窗口基座已 165.2 MB（Browser 96.3 + Tab 68.9）；同一页禁用全部 JavaScript、仅静态 HTML + 8 份 CSS 时为 209.8 MB。应用脚本解析与 `App.init` 运行时仅再增加约 15–20 MB，已接近静态页面本身的下限；不删除界面、不更换 Electron/Chromium 就无法达到 210 MB |
| 热启动全部进程 ≤380 MB | 392.9 MB | 静态无 JS 页面全部进程 372.5 MB（Browser 100.7 + Tab 109.0 + GPU 110.7 + Utility 51.4）；加入正常业务脚本与初始化后为 392.9 MB。只有约 20 MB 的业务增量，且没有可安全移除的 GPU 启动参数或功能 |
| 空闲内存降低 15%（目标约 249 MB） | 291.2 MB（−0.6%） | 优化前空闲 293.1 MB 中，JS Heap 仅 3.2 MB；HTML/CSS 基座 + Chromium 渲染器/GPU/分配器高水位占绝大部分。已清理的隐藏抽屉节点（约 1,800 CDP 节点）、头像解码（−41%）与 GPU 层（−9.3 MB）只带来约 2 MB Browser + Tab 降幅；剩余增量主要来自 Blink Detached DOM 与 PartitionAlloc 高水位，安全业务代码无法强制回收（禁止强制 GC / 清空工作集） |
| 反复切换增长 ≤10 MB | 画像口径 +8.0 MB（通过）；压力口径 +20.7 MB（未通过） | 30 轮切换创建约 2.8 万个临时 DOM 节点，GC 后 JS 堆与页面 DOM 稳定，但 CDP Detached DOM 与栅格/分配器高水位约 20 MB；进一步下降需要复用各视图 DOM 或虚拟化按键谱，会改变现有结构与交互，未在本轮擅自实施 |
| 保持既有性能门槛 | 首屏 72 ms、分轨 234.6 fps、按键谱 237.6 fps、预算内存 243.1 MB | 全部通过本地严格门槛（首屏 <700 ms、双视图 ≥55 fps、内存 <250 MB） |

未使用任何禁止手段：未在生产代码强制 GC、未调用系统接口清空工作集、未排除高占用进程、未隐藏或最小化窗口测量、未缩短 200 步轴、未提高预算、未设置 CI 环境变量绕过门槛、未删除测试或断言、未关闭功能。

## 12. 未验证范围和潜在风险

- **未测量真实 GPU 利用率百分比**：Electron `app.getAppMetrics()` 只提供进程 CPU 与内存，不提供 GPU 引擎占用；本轮用 GPU 进程工作集/私有内存、合成层变化与帧率综合判断，未把 GPU 开销转移到 CPU 后宣称提升。
- **物理分辨率 / 显示缩放 / 主题 / 英文界面**：内存画像使用 1180 × 760 默认主题中文界面；820 × 560、125% / 150% 缩放、深浅色与英文界面已有 G1 / G2 视觉与交互回归覆盖，但未逐项重跑 3 次内存画像。
- **真实桌面主程序入口**：`memory-profile.js` / `memory-stress.js` 直接加载 `index.html`（无 preload）；`memory-overlay.js` 走真实 `desktop/window-manager.js` 与后端路径。主进程 IPC 数量、preload 对象等对主窗口内存的细微影响未单独画像。
- **长时间（分钟 / 小时级）驻留与系统内存压力**：只做了 30 轮压力与约 8 秒空闲观察；Chromium 在系统内存压力下会主动回收 Detached DOM，未模拟低内存设备。
- **透明悬浮窗视觉效果与真实游戏叠加**：沿用既有实现与 G1/G2 回归，未在真实游戏中验证；未调整透明、鼠标穿透、置顶、真实跟练能力。
- **潜在风险**：
  1. 按键谱头像懒加载依赖 `IntersectionObserver`，不支持时自动退回全部加载；自定义角色包新增头像仍走同一 `data-src` 路径与缺图回退。
  2. 按键谱 DOM 缓存 4 秒后回收：在某视图停留超过 4 秒再切回按键谱会重建 DOM（首次切换略慢，滚动位置按原逻辑重置），快速来回切换仍命中缓存。
  3. 抽屉关闭清理使用 240ms 定时器配合 220ms 滑出过渡；若未来修改动画时长需同步调整。打开时会同步重建列表，不依赖清理完成。
  4. `StepWarnings.analyzeCurrent()` 返回缓存对象，调用方必须只读；当前 `TimelineRender` 与 `AppStepPanel` 均只读。缓存键包含步骤版本、语言、角色包版本与队伍 ID 列表；新增会修改 `CHARACTERS` / 注册表的路径时必须同步推进 `CharacterPacks` 版本或改回 `analyze`。
  5. 切换增长在压力口径仍高于 10 MB，长时间高频切换视图可能令渲染进程稳定在比初始高 10–20 MB 的水平。
  6. 悬浮窗强制销毁 / 重建 10 轮时主进程私有内存上涨约 42.1 MB，默认 30 秒回收策略下快速开关会复用窗口，但长时间反复隐藏超过回收时间再打开仍可能积累。
  7. Windows 工作集读数受其他 Electron 测试、焦点与系统缓存影响，所有性能测试需串行执行并避免并行窗口。

## 13. 回退方法

不使用 `git reset` / `git clean` / 整文件回退；按优化点最小回退：

| 回退目标 | 操作 |
|---|---|
| O1 FPS 可见性感知 | 将 `js/app-statusbar.js` 的 `startFpsMeter` 调用与 FPS 代码移除，恢复 `js/app-shell.js` 原来的常驻 rAF 实现（注意 `app-shell.js` 有效代码会回到约 494 行，仍 ≤500） |
| O2/O3 抽屉懒加载与关闭清理 | `js/app-character-drawer-view.js` 头像改回 `src`；移除 `js/app-character-drawer.js` 的 `avatarObserver` / `closeCleanupTimer` / `cd-idle` 逻辑；删除 `css/character-drawer.css` 的 `.cd-root.cd-idle` 规则 |
| O4/O5 按键谱头像与缓存回收 | `js/timeline-keys-view.js` 恢复 `img.src = getAvatarPath(char.id)`，移除 `observeAvatars` / `releaseFaces` / `STASH_TTL` 定时器与相关调用 |
| O6 Tooltip 模糊 | `css/style.css` 把 `backdrop-filter: blur(8px)` 放回 `.char-tooltip` 基础规则并移除隐藏态 `visibility` |
| O7 警告缓存 | `js/timeline-render.js` 与 `js/app-step-panel.js` 改回 `StepWarnings.analyze(...)`；可保留或移除 `js/timeline.js` 的 `revision`、`js/character-packs.js` 的 `revision` 与 `StepWarnings.analyzeCurrent`（独立函数不影响其它路径） |
| O8 状态栏去重 | `js/app-statusbar.js` 恢复 `updateHomeSummary()` 内部自行调用 `Simulator.simulate`，`updateStatusBar` 不传参数 |
| 诊断脚本 | 新增的 `tests/perf/memory-*.js`、`memory-budget.mjs` 与 `docs/1.1.0/P1-*` 可整体保留为诊断工具，不影响生产运行 |

## 14. 主 Agent 接入记录

主 Agent 已将下列三条命令接入 `package.json`，并在[进度清单](README.md)登记 P1。诊断命令独立运行，默认测试与发布流程保持不变。以下保留原交接清单供核对。

1. **`package.json`（可选脚本，保持版本号 1.0.3）**：
   ```json
   "test:perf:memory": "node tests/perf/memory-budget.mjs --runs=3 --baseline=docs/1.1.0/P1-before.json",
   "test:perf:memory:stress": "electron tests/perf/memory-stress.js",
   "test:perf:memory:overlay": "electron tests/perf/memory-overlay.js"
   ```
   `memory-budget.mjs` 默认只把既有 250 MB 预算作为硬门禁，P1 目标单独列出（`--strict` 才计入退出码）；接入 CI 前请决定是否使用 `--runs=1` 或仅在专项流水线运行，因为它会连续启动 3 个 Electron 进程并额外耗时。
2. **`tests/run-all.mjs`**：新增性能诊断脚本均为独立 Electron 入口，必须与既有 Electron 集成测试串行执行；建议不要加入默认 `npm test`，而是由 `npm run verify` 之后的专项任务或手动执行。若加入，请确保 `ELECTRON_RUN_AS_NODE` 清除、`CI` 环境变量不用于放宽本地门槛。
3. **`tests/perf/report.json`**：本轮运行 `npm run test:perf` 已按原有字段刷新该文件（`scope: local`），格式与字段未改动；`tests/perf/measure.js` 与 `budget.mjs` 未被本阶段修改。
4. **`docs/1.1.0/README.md` 进度清单**：请登记 P1 已完成、引用本交接报告及 `P1-before.json` / `P1-after.json` / `P1-memory-comparison.md`；`更新计划.md` / `更新路线图.md` 未由本轮修改。
5. **复核建议**：如后续考虑按键谱虚拟渲染、时间轴局部更新或抽屉/弹窗隐藏清理扩展，需主 Agent 复核等价行为测试（200 步、原始索引、搜索、警告定位、多选、键盘焦点、编辑条、跟练、滚动位置、第 200 步定位）。
6. **版本与发布**：版本号保持 `1.0.3`；未执行提交、推送、打包、发布、标签或 H1/H2。

## 15. 后续仍值得优化的方向

1. **时间轴局部更新**：`setStepDuration` / 单步移动 / 撤销重做目前重建整棵时间轴 DOM，导致编辑压力下分配器高水位 +13 MB / 自然峰值近 400 MB。若给 `Timeline` 变更附带最小 diff，可只更新受影响卡片与时长徽章；需保留全部现有行为测试。
2. **按键谱虚拟渲染（需主 Agent 复核）**：当前为保留 200 个 `.keys-step` 节点与既有性能断言不采用虚拟化；若允许以等价/更强行为测试替换结构断言，可把 200 张卡片缩到可视区窗口，进一步降低按键谱阶段 DOM / 监听器与首次进入成本。
3. **多视图 DOM 缓存策略**：切换 30 轮仍有约 20 MB Detached DOM / 栅格高水位。可研究复用统一容器外壳（摘要、段标题）或更积极的缓存回收策略，同时保证不长期持有隐藏 DOM。
4. **语言 / 主题切换后的保留内存**：en → 主题 → zh 往返在 GC 后仍比切换前高约 10 MB（GPU 私有 +10 MB、渲染进程 +10 MB）；可进一步排查 `I18n` 翻译缓存、主题重绘与新合成层是否可复用。
5. **弹窗模糊与 GPU**：全屏 `backdrop-filter: blur(4px)` 的弹窗会带来 GPU 私有内存尖峰，可在保持视觉验收的前提下评估更省内存的合成方式（例如限制模糊区域/降采样图层），并用 GPU 私有内存与帧率同时验证。
6. **头像资源尺寸匹配**：原始头像用于 28–38 px 展示，解码后约 128 px 见方；可评估保留原始资源、额外生成 64 / 96 px 缩略图供列表与分轨/按键谱小头像使用（不得影响自定义角色包与缺图回退），并设置缓存上限。
7. **悬浮窗复用策略**：默认 30 秒回收在反复跨回收期开关时会销毁重建原生窗口；可评估更长时间保留隐藏窗口与内存占用的平衡，或记录主进程原生内存上涨的根因。
8. **Electron / Chromium 基座**：在不动安全隔离与硬件加速选择的前提下，核对主程序 preload、IPC 注册与未使用模块是否可在启动后延迟加载；本轮已通过探针确认静态 HTML/CSS 与渲染基座是最大固定成本。
