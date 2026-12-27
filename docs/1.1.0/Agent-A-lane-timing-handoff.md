# 协助 Agent A 交接 · 分轨末步调时稳定性修复

> 2026-12-22 · 基准 `HEAD = df534de180bb1c2e14c29711da8861f66b1cbebc`（工作区含未提交的 1.1.0 开发成果，未清理、未覆盖他人改动）
> 环境：Windows NT 10.0.26300.0 · PowerShell 5.1 · Node v26.13.1 · Electron 45.7.0 · 进程环境 `CI=true`
> 结论：原始用例 5 次中失败 2 次（与外部评估一致），已确认是**产品事件处理缺陷**而非单纯测试时序；修复 1 处产品逻辑 + 重写/稳定测试后，`npm.cmd run test:e2e:skills` 连续 **20/20** 通过（每轮 79/79）。

## 一、基线复现（修复前，原始测试代码）

原用例 `npm.cmd run test:e2e:skills` 独立串行 5 次，每次独立启动并退出 Electron，使用临时 userData。见[第 2 轮](agent-a/baseline-run-2.txt)和[第 5 轮](agent-a/baseline-run-5.txt)。

| 轮次 | 开始 | 耗时 | 退出码 | 结果 |
| --- | --- | --- | --- | --- |
| 1 | 13:43:33 | 11.8s | 0 | 66/66 通过 |
| 2 | 13:43:45 | 9.3s | 1 | **失败**：① `✗ 虚拟分轨末步调时后保留位置，一次撤销恢复`；② 随后长轴用例 `✗ 测试异常: TypeError: Cannot read properties of null (reading 'click')`（`last.click()`，第 200 步卡片尚未挂载） |
| 3 | 13:43:54 | 11.5s | 0 | 66/66 通过 |
| 4 | 13:44:06 | 11.3s | 0 | 66/66 通过 |
| 5 | 13:44:17 | 11.3s | 1 | 65/66：`✗ 虚拟分轨末步调时后保留位置，一次撤销恢复` |

- 主问题复现比例：**2/5**（40%），分布在独立进程运行中，不依赖其他套件。
- 另发现一处同族偶发：**1/5**，`tests/e2e/skills-bar.test.js` 的 200 步长轴块在 `box.scrollLeft = box.scrollWidth` 后只等固定 120ms 就取 `.lane-step[data-index="199"]`，滚动后虚拟列表按 rAF 重绘未完成时 `last` 为 null，抛异常中止整套后续用例。

## 二、根因

### 已确认（有事件时间线证据）

失败现场（`docs/1.1.0/agent-a/lane-timing-fail-evidence.json`、`lane-timing-fail-before-fix.png`，旁路探针只记录不等待、不重放输入）：

| 相对时间(t) | 事件 |
| --- | --- |
| 11ms | `Timeline.load(200步)` + `AppStepPanel.setSelectedIndex(199)` 完成；`TimelineLaneView.reveal()` 程序化修改 `scrollLeft` 到 19152，**滚动事件被排在下一渲染帧派发** |
| 16ms | 测量到末步卡片矩形 `[1090.58, 262.33, 48, 48]`，`scrollLeft=19152`，`elementFromPoint` 命中 `.lane-skill` |
| 17ms | `pointerdown`，`TimelineLaneTiming.begin()` 启动 |
| 35–36ms | `pointermove`（-24px）；预览已开始：`.lane-column.current.timing`、`.timeline-container.adjusting-time`、`.lane-shift` 徽标均已出现 |
| 39ms | `gotpointercapture`（容器持有捕获） |
| **40ms** | **`scroll` 事件到达容器，`scrollLeft=19152`（与按下时相同，是按下前那段程序化滚动的延迟事件）**；`container.addEventListener('scroll', stop, {signal})` 直接调用 `stop()` |
| 40ms | 类名被移除（`adjusting-time`、`timing`、`lane-shift` 移除），监听器被 `abort()` |
| 45–46ms | `lostpointercapture`；`pointerup` 落回卡片，已无监听 → 拖动被静默取消：无时长变化、无历史、无重做 |

结论：`js/timeline-lane-timing.js` 的 `begin()` 对 `scroll` 事件无条件 `stop()`，会把**按下前已经完成的程序化滚动（`reveal()` 等）在下一帧才派发的延迟 `scroll` 事件**误判为“拖动中滚动”，从而取消刚按下的拖动。只要用户在程序化滚动后的同一帧内按下并拖动（自动化输入约 5–30ms 完成按下→移动→松开即可触发），操作就会静默丢失。这是产品缺陷，不是测试断言问题。

### 仍存假设 / 边界

- 真实人手操作在同一帧（约 16ms）内按下→移动→松开的概率较低，但快速连点/键盘定位后立刻拖动的路径同源；自动化用 CDP 稳定复现了该窗口。
- 拖动期间**真实滚动**（`scrollLeft`/`scrollTop` 相对按下时发生变化）仍会取消拖动——这是既有设计，本次保留。
- 未发现其他异步源（如 `blur`、`pointercancel`、窗口重绘替换卡片）参与本次失败；事件记录中 `scroll` 与 `stop()` 清理类名在同一毫秒发生。

### 次要偶发（同族测试时序）

`skills-bar.test.js` 长轴块：`box.scrollLeft = box.scrollWidth` 后固定 `setTimeout(120)`，虚拟分轨由 `TimelineVirtual.onScroll` 在 rAF 中重绘，负载下可能超过 120ms，`last` 为 null 抛 `TypeError` 并中止后续检查。属测试层固定延时缺陷。

## 三、修改清单

仅 3 个文件，均在任务允许范围内；`js/timeline-lane-view.js`、`js/timeline-lanes.js`、`js/timeline-virtual.js`、`js/app-step-panel.js`、`js/timeline-render.js`、`tests/e2e/with-page-focus.js` 未改动（哈希与基准一致）。未改版本号、未提交、未打包、未动其他 Agent 文件。

1. **`js/timeline-lane-timing.js`**（118 → 124 行，+6）
   - `begin()` 在 pointerdown 时记录 `originScroll = { left: container.scrollLeft, top: container.scrollTop }`。
   - `scroll` 监听改为：`scrollLeft` 与 `scrollTop` 均等于按下时位置则忽略（延迟派发的旧滚动事件），只有相对按下时确实发生变化才 `stop()`。
2. **`tests/e2e/lane-timing.js`**（117 → 313 行）
   - 原有前置断言全部保留：左拖实时预览/起止时间与总时长、v4 耗时与 `params.duration`/`hint` 保留、一次撤销、Esc 取消恢复刻度并保留重做、右拖、段首固定、轻点选择、Alt 重排入口。
   - 原末尾合并断言拆成两条独立路径，共 14 项检查（原 1 项 → 66 项增至 79 项）：
     - **快速操作路径**：`Timeline.load(200步) + setSelectedIndex(199)` 与“刚载入可操作性快照”在同一任务内完成（记录挂载、滚动容器内可见、`elementFromPoint` 命中卡片或子元素、起点 99.5），随后**立即**按下、左移 24px、松手，不等待双帧稳定。
     - **稳定交互路径**：重新载入并选中，用只读 rAF 条件等待（超时 2500ms 返回未满足原因与快照）：循环段、索引 199、200 步、末步已挂载、目标点在容器可见区、命中卡片或子元素、`scrollLeft` 与矩形连续两帧一致；通过后再拖。
   - 松手后用只读轮询 `waitFor('commit')` 等待可观察状态（模型 `duration=0.2`、`AxisFile.normalizeStep` 后仍为 0.2、`.lane-time` 99.2、当前列索引 199、卡片已挂载、无 `adjusting-time`/`lane-shift`），超时返回现场。
   - 每条路径拆分断言：① 初始/稳定可操作性；② 拖后仍选中循环段 199 且末步可见；③ 索引 198 耗时 0.5→0.2 且 v4 字段约定保持（无 `params` 时仅 4 个键、不凭空新增；`AxisFile.normalizeStep` 后 duration 一致；有 `params` 的同步已由本文件既有启动段用例覆盖）；④ 末步起点 99.5→99.2、末步耗时仍 0.5；⑤ 顺序/数量/启动段/其他步骤参数不变；⑥ 一次撤销恢复 0.5 与 99.5、无额外历史（`canUndo=false`）、重做可用（`canRedo=true`）；⑦ 重做恢复 0.2 与 99.2。
   - 无固定 sleep、无失败重试、无放宽断言、未禁用虚拟化或改运行参数。
   - 清理：`finally` 先 `TimelineLaneTiming.cancel(container)` 终止未完成的拖动并释放捕获，删除页面辅助对象 `window.__laneA`，`setIgnoreMouseEvents(false)`，恢复 `Timeline.load(saved)`。
3. **`tests/e2e/skills-bar.test.js`**（813 → 837 行，仅长轴块）
   - 把滚动后固定 `setTimeout(120)` 换成只读 rAF 条件等待（超时 2500ms）：第 200 步卡片已挂载、中心在容器可见区且 `elementFromPoint` 命中卡片或子元素；超时则返回 `{ lastTimeout: true, scrollLeft, scrollWidth, clientWidth }` 诊断对象，由现有 check 输出失败详情而不是抛异常中止整套。

## 四、修复后验证

### 1. 静态与单测（修复后，各命令退出码）

| 命令 | 退出码 | 结果 |
| --- | --- | --- |
| `npm.cmd run lint` | 0 | 通过 |
| `npm.cmd run test:unit:lanes` | 0 | 三人分轨单测 18/18 |
| `npm.cmd run test:unit:contract` | 0 | 模块契约 19/19 |
| `npm.cmd run test:unit:structure` | 0 | 结构预算 7/7 |
| `git diff --check -- . ':(exclude)examples/axes/**'` | 0 | 无输出 |

### 2. 产品修复的旁路探针复验

修复后在带探针的诊断副本上连续跑 4 次（临时副本已删除，未入库）：4/4 探针判定通过，`d198=0.2`、`.lane-time=99.2`、`canUndo=true`；延迟 `scroll` 事件仍会在拖动早期到达，但因滚动位置未变被忽略，预览与提交完成。

### 3. 20 轮连续验证（同一份代码，`npm.cmd run test:e2e:skills`，每轮独立 Electron 进程）

| 轮次 | 开始 | 结束 | 耗时 | 退出码 | 结果 |
| --- | --- | --- | --- | --- | --- |
| 01 | 13:52:26 | 13:52:39 | 12.6s | 0 | 79/79 通过 |
| 02 | 13:52:39 | 13:52:51 | 12.4s | 0 | 79/79 通过 |
| 03 | 13:52:51 | 13:53:04 | 12.1s | 0 | 79/79 通过 |
| 04 | 13:53:04 | 13:53:16 | 12.3s | 0 | 79/79 通过 |
| 05 | 13:53:16 | 13:53:28 | 12.3s | 0 | 79/79 通过 |
| 06 | 13:53:28 | 13:53:40 | 11.9s | 0 | 79/79 通过 |
| 07 | 13:53:40 | 13:53:52 | 12.1s | 0 | 79/79 通过 |
| 08 | 13:53:52 | 13:54:05 | 12.4s | 0 | 79/79 通过 |
| 09 | 13:54:05 | 13:54:17 | 12.2s | 0 | 79/79 通过 |
| 10 | 13:54:17 | 13:54:29 | 12.3s | 0 | 79/79 通过 |
| 11 | 13:54:29 | 13:54:41 | 12.3s | 0 | 79/79 通过 |
| 12 | 13:54:41 | 13:54:54 | 12.0s | 0 | 79/79 通过 |
| 13 | 13:54:54 | 13:55:05 | 11.9s | 0 | 79/79 通过 |
| 14 | 13:55:05 | 13:55:17 | 11.9s | 0 | 79/79 通过 |
| 15 | 13:55:17 | 13:55:29 | 12.0s | 0 | 79/79 通过 |
| 16 | 13:55:29 | 13:55:41 | 11.9s | 0 | 79/79 通过 |
| 17 | 13:55:41 | 13:55:53 | 12.2s | 0 | 79/79 通过 |
| 18 | 13:55:53 | 13:56:05 | 11.7s | 0 | 79/79 通过 |
| 19 | 13:56:05 | 13:56:17 | 11.4s | 0 | 79/79 通过 |
| 20 | 13:56:17 | 13:56:28 | 11.4s | 0 | 79/79 通过 |

**20/20 全部通过，无失败轮次。**（环境变量与上面一致；未挑选轮次、未中途修改代码。）

### 4. 产品逻辑改动后的补充回归（串行）

| 命令 | 耗时 | 退出码 | 结果 |
| --- | --- | --- | --- |
| `npm.cmd run test:e2e:main` | 55.3s | 0 | 主窗口集成 192/192 |
| `npm.cmd run test:e2e:compatibility` | 42.7s | 0 | G1 兼容与体验 93/93 |

## 五、失败证据位置

- `docs/1.1.0/agent-a/lane-timing-fail-before-fix.png`：失败瞬间的合成页面截图（200 步循环轴、末步 99.5s 选中态、仍为 0.5 秒）。
- `docs/1.1.0/agent-a/lane-timing-fail-evidence.json`：失败快照与精简事件记录（pointer/scroll/rAF/DOM 类名变更时间线、滚动位置、挂载数、选区、修订号等）。
- [第 2 轮失败输出](agent-a/baseline-run-2.txt)和[第 5 轮失败输出](agent-a/baseline-run-5.txt)已归档，临时目录已脱敏。原始 .log 文件仅留在本机。
- 原始临时目录（可能被系统清理）：`%TEMP%\wwaxis-agentA\`（baseline-N.log、dbg-run-N.log、rounds/round-NN.log、rounds-summary.txt、e2e-main.log、e2e-compat.log）。

## 六、未测项与需主 Agent 接入

- 本次未跑全量 `npm.cmd run verify`、其余 Electron 套件（overlay / character-drawer / editor-advanced / editor-keys-warnings / practice / tray）和性能/内存脚本——按任务书留给主 Agent 在合并候选上串行执行。
- 未做实体鼠标手感、真实游戏、混合 DPI 多屏、真实输入法的人工验证。
- 主清单/README 测试计数需由主 Agent 更新：分轨、技能栏与单步编辑集成 **66 → 79**（+13，原 1 项合并断言拆为两条路径共 14 项）；集成合计 778 → 791（若其他 Agent 未另行改动）。
- 合并时请纳入这 3 个文件：`js/timeline-lane-timing.js`、`tests/e2e/lane-timing.js`、`tests/e2e/skills-bar.test.js`；另新增本交接文档与 `docs/1.1.0/agent-a/` 证据 4 件（约 0.2MB）。其他 Agent 期间对 `README*`、`LICENSE`、`NOTICE`、`package*.json` 的改动我未触碰。
- 说明：本机进程环境带 `CI=true`（测试代码未读取该变量）；20 轮为单机单次连续批次，已记录每轮时间与耗时。

## 七、Electron 释放与基线声明

- **Electron 已全部退出**：交接时 `Get-Process electron` 为 0；本轮所有测试进程已结束，无残留渲染进程。**Electron 测试时段已释放，Agent B 可开始 Electron 基线采集。**
- **分轨相关代码已停止改动**：`js/timeline-lane-timing.js`、`tests/e2e/lane-timing.js`、`tests/e2e/skills-bar.test.js` 为最终基线（SHA-256 前 12 位：`0659E2E84DDC` / `C9CB5FBC3392` / `F81B770576F2`）；`js/timeline-lane-view.js`（`4933AFFFAC37`）、`js/timeline-lanes.js`（`4A335FBBA29C`）、`js/timeline-virtual.js`（`B5543847B6D4`）未改动且与开工时一致。
