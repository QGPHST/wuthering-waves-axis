# WWAxis 1.1.0 · P2 深度内存优化执行任务

你负责 WWAxis 的第二阶段内存优化。请直接在当前工作区完成测量、定位、代码优化、回归测试和交接。先建立本轮基线，再逐项实验。优先降低玩家在编辑长轴、反复切换视图和开着悬浮窗跟练时的实际内存。保留现有视觉、操作习惯和数据兼容性。只提交分析或优化建议不足以完成任务。若某项实验没有可靠收益，撤回该项实验，保留证据和结论。

## 一、接手前确认

1. 从仓库根目录开始。先看 `git status --short`、相关文件的差异和适用的仓库说明。当前工作区包含多个 Agent 的未提交成果，也包含未跟踪文件。基线以接手时的工作区为准，不能用 HEAD 代替。记录涉及文件的初始状态，只撤回自己引入的改动。遇到并行修改先核对差异。
2. 阅读 `docs/1.1.0/README.md` 的接力记录、P1 和 O1–O6 专项，接着读同目录的 `P1-performance-handoff.md`、`P1-memory-comparison.md`、`P1-before.json`、`P1-after.json`、`O1-O6-handoff.md`。检查 `package.json`、`tests/run-all.mjs` 和 `tests/perf/` 的真实采样口径。
3. P2 是追加专项。主计划仍为 14/16，H1、H2 暂停，版本保持 1.0.3。不要提交、推送、发版、打包或修改版本、锁文件、发布工作流、主进度清单。无需调整默认 npm 脚本和测试入口。新增独立测试在交接报告中列出接入方式。
4. 不读取、修改、截图或打包 `examples/axes/` 下的个人样例，不接触真实用户配置。使用临时 userData、测试桥与合成轴。保留正在进行的角色图标和角色包工作。不要关闭用户的游戏或其他程序。

## 二、目标与判断标准

过去主 Agent 复测中，热启动 Browser + Tab 为 227.2 MB，全进程为 396.1 MB，交互后空闲为 285.5 MB。30 轮视图切换的压力读数增长 24.1 MB，40 轮编辑撤销增长 10.0 MB，强制重建悬浮窗 10 轮后 Browser + Tab 私有内存增长 42.0 MB。O1–O6 合入后，另一套 `test:perf` 的预算采样为 241.9 MB，全进程工作集 422.7 MB。这些数据仅作历史参考，不能相互计算降幅。

| 指标 | 评价方式 |
| --- | --- |
| 原项目硬门槛 | 本地首屏 <700 ms，200 步分轨和按键谱分别 ≥55 fps，真实滚动证据完整，预算采样 Browser + Tab <250 MB。画像热启动 Browser + Tab 也要通过现有 <250 MB 检查 |
| 延续 P1 的挑战目标 | 热启动 Browser + Tab ≤210 MB，全进程工作集 ≤380 MB，完整交互后空闲 Browser + Tab 比 P1 原基线下降 ≥15%。同时单列相对本次 P2 基线的变化 |
| P2 优先改善 | 30 轮视图切换前后同为 GC 后的增长争取 ≤10 MB，40 轮编辑撤销增长争取 ≤8 MB。分别报告自然峰值、自然空闲值和诊断 GC 后值 |
| 悬浮窗 | 10/10 回收，残留渲染 PID 为 0，强制重建 10 轮后 Browser + Tab 私有内存增长争取 ≤20 MB。单独验证默认 30 秒复用期内快速开关和超期回收 |
| 实际跟练 | 主窗口单开、主窗口与悬浮窗同时可见、主窗口最小化且悬浮窗可见，分别比较稳定工作集、CPU、私有内存和恢复后响应。最小化数据单列，不代替可见状态 |

8 MB 和 20 MB 是本轮建议目标，不写入项目硬门槛。每项分别报告达成情况。以同机场景的前后差异决定是否保留改动。若变化接近采样波动，补到 5 次或标记为收益未证实。优先保留可重复降低常驻、峰值或持续增长且没有明显性能回退的方案。

## 三、执行顺序

### P2.0　先测量，再改业务代码

- 记录 Git 短提交号、工作区差异、Electron/Node 版本、系统缩放、GPU 模式、窗口尺寸、主题语言、采样时长和测试轴规模。所有 Electron 用例串行运行，保持窗口可见且没有全屏遮挡。若被遮挡，记录原因，换到可测条件再跑。不要挑选最好的一轮。
- 对照 `memory-profile.js`、`memory-stress.js`、`memory-overlay.js`，分开记录进程工作集、私有内存、JS 堆、DOM 节点、脱离文档节点、图片、监听器和 GPU。拿不到的指标标记不可用。开启分析器的诊断数据与正常运行数据分开。
- 先跑下方 before 组。画像至少 3 次取中位数，保留每轮数据。压力、悬浮窗和性能基准前后各跑一次作初筛，凡作为主要收益依据的场景均补足前后各 3 次。改代码前保存足够的基线，避免事后只能对比历史版本。
- 现有诊断未覆盖的实际双窗场景，可增设独立探针。使用相同合成轴、窗口布局和推进频率，记录首次打开、连续播放 5 分钟、隐藏、回收、恢复和再次跟练。检查重复操作后的增长曲线是否趋于稳定。固定预热与空闲等待时间。

### P2.1　按收益排序开展实验

先列出最值得处理的两到三个内存来源及证据。一次只改一类因素，先做低风险、可独立回退的改动。优先检查以下方向，不要求全部重写。

1. **时间轴编辑与多视图切换**。检查 `js/timeline.js`、`timeline-render.js`、`timeline-lane-view.js`、`timeline-keys-view.js`、`timeline-virtual.js`。跟踪改时长、修改按键、切换选区、撤销、重做和视图切换造成的整树重建。先尝试复用稳定节点、事件委托、局部刷新、释放旧引用和取消过期渲染任务。切人、段落结构或时长影响后续布局时，正确失效关联步骤。不要同时常驻三套完整视图。接近代码行数预算时先按职责拆分。
2. **悬浮窗与主进程**。检查 `desktop/window-manager.js`、相关 IPC、窗口级监听、定时器、闭包、窗口引用和 `overlay/` 渲染生命周期。分开测默认复用、强制重建和长期双窗跟练。确认增长来自 Browser、Tab 或 GPU 中的哪一项。用多批次斜率、引用链或资源计数区分真实泄漏和分配器高水位。保持默认回收策略、置顶、穿透、快捷键、位置记忆和唤醒速度。
3. **首屏、图片与合成层**。P1 空窗口约 165.2 MB，禁用 JS 的静态页约 209.8 MB，JS 堆仅约 1.7–3.2 MB。复核隐藏页面、角色详情、抽屉、图片解码、主题语言往返、模糊背景和合成层。优先延迟创建不需要的内容、限制缓存、取消失效观察器。保留原图、自定义角色包、缺图回退和高 DPI 清晰度。不要单凭 CSS 行数或 JS 对象数量判断收益。
4. **按键谱虚拟渲染属于条件实验**。先量化 200 步按键谱的 DOM 和内存成本。若收益明确，可在独立改动中按可见分组或行建立窗口，保留滚动锚点、跨组定位与焦点。现有 `tests/perf/measure.js` 用 DOM 统计步数，`budget.mjs` 要求按键谱 `mounted === 200`。若改变挂载策略，必须同时提供等价或更强的验证，区分逻辑总步数、实际挂载数和可见区。用真实滚动遍历全部 200 个原始索引，检查同一帧无重复、无异常空白、首尾均可达、末步可选、回滚定位准确。不得硬编码步数、只改断言或仅检查有节点。无法证明等价时保留原实现，交主 Agent 复核。

### P2.2　防止功能和体验回退

- 覆盖 0、1、79、80、81、199、200 步与 201 步容量拒绝。检查启动轴与循环轴、重复动作、跨段搜索、警告跳转、多选、插入落点、拖拽、键盘焦点、撤销重做、草稿、历史和 v4 字段。检查切换视图后第 200 步和滚动位置。
- 对照 `docs/1.1.0/o16-*.png` 和 `overlay-reference/`。保留完整滑轨的技能图标与实际按键同列左滑、切人头像、重击长按、跨轮预告，聚焦布局和极简单行六步/窄窗五步。验证 F10、透明锁定、调整面板、英文状态、快速推进回退、换轴后同帧快照。长轴保持现有 ≤49 个真实步骤节点和 ≤8 个跨轮副本，动画完成后对齐误差 <1 CSS 像素。
- 涉及视觉或布局变更时，保留优化前后同尺寸截图，至少覆盖 1180×760、820×560 的相关主窗口视图及悬浮窗常规与窄窗。检查中英文、深浅主题、100%/125%/150% 缩放。模拟验证与实体设备验证分开说明。
- 禁止通过生产代码强制 GC、清空工作集、调低分辨率或帧率、禁用 GPU、关闭安全隔离、移除功能、缩短历史、销毁仍在使用的窗口、放宽阈值、改变采样阶段或减少测试覆盖来换取好看的数字。现有诊断脚本的 GC 只用于同口径分析。

## 四、可直接执行的命令

在仓库根目录使用 PowerShell。下面的函数每个阶段只执行一次，输出到本轮独立的临时目录。每条命令都检查退出码与报告字段，失败时保留日志并排查。完成 before 和 after 两组之间的实际代码优化与针对性回归。

```powershell
$env:CI = $null
$env:ELECTRON_RUN_AS_NODE = $null
$p2Dir = Join-Path $env:TEMP ("wwaxis-p2-" + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $p2Dir | Out-Null

function Invoke-WWAxisMemoryRound([ValidateSet('before','after')] [string]$Phase) {
    $dir = Join-Path $p2Dir $Phase
    New-Item -ItemType Directory -Path $dir -ErrorAction Stop | Out-Null
    foreach ($i in 1..3) {
        & .\node_modules\.bin\electron.cmd tests/perf/memory-profile.js "--out=$dir/profile-$i.json"
        if ($LASTEXITCODE -ne 0) { throw "profile $Phase $i" }
        npm.cmd run test:perf:memory:stress -- "--out=$dir/stress-$i.json"
        if ($LASTEXITCODE -ne 0) { throw "stress $Phase $i" }
        npm.cmd run test:perf:memory:overlay -- "--out=$dir/overlay-$i.json"
        if ($LASTEXITCODE -ne 0) { throw "overlay $Phase $i" }
        npm.cmd run test:perf
        $perfExit = $LASTEXITCODE
        Copy-Item -LiteralPath tests/perf/report.json -Destination "$dir/perf-$i.json"
        if ($perfExit -ne 0) { throw "performance $Phase $i" }
    }
    node tests/perf/memory-budget.mjs "--from=$dir" --prefix=profile- --baseline=docs/1.1.0/P1-before.json "--out=$dir/summary.json"
    if ($LASTEXITCODE -ne 0) { throw "memory budget $Phase" }
}

Invoke-WWAxisMemoryRound before
$p2Dir
```

保存以上命令输出的基线目录。优化和分项回归完成后，在同一 PowerShell 会话执行第二组。如果换了终端，重新清除环境变量、将 `$p2Dir` 指向原目录并加载函数定义，跳过已运行的 before 组。

```powershell
Invoke-WWAxisMemoryRound after
node tests/perf/memory-budget.mjs "--from=$p2Dir/after" --prefix=profile- "--baseline=$p2Dir/before/summary.json" "--out=$p2Dir/comparison.json"
if ($LASTEXITCODE -ne 0) { throw "P2 memory comparison" }
npm.cmd run verify
if ($LASTEXITCODE -ne 0) { throw "verify" }
git diff --check
```

如果某次运行遇到环境干扰或基线本身超标，记录失败及原因，修正环境或单独重跑缺失项，不覆盖已完成的采样。确认摘要实际包含 3 次有效画像。脚本默认退出码没有覆盖全部挑战目标，逐项检查 `goals`。压力测试阅读各场景的 `summary.beforeToIdle`。报告应注明视图切换画像与压力脚本的起终点差异。

## 五、交付与续接

1. 在 `docs/1.1.0/P2-before.json`、`P2-after.json` 保留同格式画像摘要。另存 `P2-memory-comparison.md`，逐项写出单位、采样阶段、前后中位数、范围、绝对变化、百分比、是否达标和结论。附上压力、悬浮窗和双窗实验的脱敏分轮数据，标明原始日志位置，避免提交大型堆快照和用户路径。
2. 在 `docs/1.1.0/P2-handoff.md` 记录改动文件、瓶颈证据、保留和撤销的实验、复现命令、测试结果、未解决风险、回退方式及主 Agent 需要复核的内容。保护 P1 原始数据、既有参考图和测试截图。
3. 每完成一个阶段就更新交接文件。若额度将尽，优先保存已验证改动、测量目录、当前失败项和下一条可运行命令。禁止把未测项目写成通过。
4. 最终回复用中文概括实际节省的内存、仍未达标项、是否影响 UI 和跟练、完整验证结果及需主 Agent 处理的事项。保留工作区成果，等待主 Agent 合并验收。
