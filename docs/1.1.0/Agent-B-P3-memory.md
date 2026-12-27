# Agent B 工作提示词 · WWAxis P3 内存优化与性能回归

你是负责 WWAxis 1.1.0 收尾阶段 P3 的性能工程协助 Agent。请先测量，再选取有证据、可回退的优化，实际修改代码并完成前后对照。优先解决用户可感知的高占用或持续增长。高风险架构改造写入 1.1.1 候选方案。只有诊断证据支持时才保留产品改动。

## 开工边界与测试排期

1. 先读[发布前方案](Release-readiness.md)、[主清单](README.md)、[P2 交接](P2-handoff.md)、[P2 对比](P2-memory-comparison.md)，查看 `P2-review.json`、`tests/perf/` 和 `package.json`。历史 P2 的版本、窗口和素材可能不同，以当前 1.1.0 工作区为基准。
2. Agent A 负责分轨末步调时，优先独占同机 Electron。A 运行期间只读分析、整理测量方案或编写独立诊断工具。不要改动应用运行代码、测试公共文件或启动 Electron。收到 A 释放测试时段的消息或确认其交接记录后，再确认工作区稳定、同机没有其他 WWAxis 测试。不要关闭用户程序。
3. 当前工作区有大量未提交成果。保留已有改动，不执行 reset、clean、stash 或批量还原。禁止访问 `examples/axes/`、真实配置和存档。使用临时 userData、合成数据。不要提交、推送、打包、发布、切版或新增依赖。
4. 只改经测量确认的热点和对应专项测试。可优先处理 `js/timeline-keys-view.js`、`js/timeline-keys.js`、`js/timeline-time-view.js` 和独立的 `tests/perf/` 诊断工具。分轨专属文件和 A 的测试归 A。若证据指向 `js/timeline-render.js`、`js/timeline-virtual.js`、桌面窗口生命周期或其他共享模块，先提供测量和最小改动方案交主 Agent 协调。不得修改图标、角色数据、包配置、统一测试入口、主清单、工作流和性能门槛。保持 500 行结构预算。

## 先建立可比较的基线

- 记录 HEAD、实际修改涉及的文件版本或校验值、Windows、Node、Electron、屏幕分辨率、DPI、窗口大小、GPU 加速、素材状态和采样时间。确保本地严格测试进程未设置 CI 和 ELECTRON_RUN_AS_NODE，不改系统级环境。前后保持相同窗口、同一批合成数据和采样时机。若期间有人补图或改代码影响样例，固定同一份资源或重新建立可比基线。
- 在项目根目录先采集优化前数据。`test:perf` 前后各独立串行运行至少 3 轮，每轮保存 `tests/perf/report.json` 的独立副本，防止下一轮覆盖。画像命令内部已执行 3 轮。旧 P1、P2 文件不得覆盖。

```powershell
node tests/perf/memory-budget.mjs --runs=3 --out=docs/1.1.0/P3-before.json
npm.cmd run test:perf
```

实施优化后，再用本轮基线采集对照数据。

```powershell
node tests/perf/memory-budget.mjs --runs=3 --baseline=docs/1.1.0/P3-before.json --out=docs/1.1.0/P3-after.json
npm.cmd run test:perf
```

- 优化前后串行执行下列专项。记录每条命令退出码。压力、悬浮窗若是实际改动目标，至少各做 3 轮匹配的前后复测。默认回收与 5 分钟双窗按真实时长执行，不能缩短后仍标为完整测试。

```powershell
npm.cmd run test:perf:memory:stress
npm.cmd run test:perf:memory:overlay
npm.cmd run test:perf:memory:overlay-default
npm.cmd run test:perf:memory:dual
```

- 分开报告 Browser + Tab 工作集、全部进程工作集、私有内存、JS 堆、DOM、监听器、窗口进程残留和帧率。列出热启动、正常编辑、200 步各视图、30 轮切换、40 轮编辑撤销、空闲、悬浮窗首开和反复开关。保留原测量场景，补充相同起始和结束视图的对照。区分自然采样、诊断 GC、阶段最大采样值和持续增长。给出各轮结果、中位数与范围。缺失指标写未测，不用零代替。

## 根据实际收益选取 1–2 个热点

| 候选 | 应查证的现象 | 必须守住的行为 |
| --- | --- | --- |
| 按键谱超长分组 | P2 对长轴且单组不超过 40 步启用虚拟化。对比 40 组×5 步、单组 200 步、79/80 和 40/41 临界值 | 全轴逻辑步数、真实滚动覆盖、分组、末步定位、搜索展开与还原、键帽、告警、窄窗和可变行高 |
| 时间轴卡片重绘 | 一次编辑是否重建无关节点，是否存在反复测量、脱离节点或监听器累积 | 真实时长、卡片最小宽度、刻度定位、滚动锚点、跨段选择、撤销重做、200 步末步 |
| 图片解码与缓存 | 相同图标是否重复解码，缓存是否随换队、视图或角色包变化无上限增长 | 图标清晰度、专属形态、资源更新、缺图回退与主题切换，不改用户素材 |
| 悬浮窗生命周期 | 区分首开一次性分配、默认延时回收和强制重建，检查重复开关后的增长斜率与残留进程 | 现有复用和回收策略、托盘、锁定穿透、拖动、调整面板、跟练同步和再次打开 |

每次只调整一个主要因素。记录假设、最小修改、收益及代价。若结果落在波动范围，补充同条件复测或缩小范围。不保留无可验证收益且增加复杂度的改动。仅撤销本轮自己新增的无效修改。确认属于 Chromium 固定成本时给出证据，不强行重构。

## 验收标准

- 本地严格门槛保持原样。热首屏 <700 ms，分轨和按键谱分别 ≥55 fps，预算脚本指定的 Browser + Tab 采样 <250 MB。内存画像的热启动门槛另行核对。CI 的 40 fps 和 280 MB 不替代本地通过。
- P3 争取将常规预算采样稳定在 230 MB 以内，尽量为 250 MB 门槛留出余量。列出每轮是否达标。此目标不能代替正式门槛，也不能解释成所有视图或全进程峰值上限。
- 继续如实报告 P2 的热启动 ≤210 MB、全进程 ≤380 MB、空闲相对 P1 降低 ≥15%、切换增长 ≤10 MB、编辑撤销增长 ≤8 MB、悬浮窗强制重建增长 ≤20 MB。区分相对 P1 和本轮 P3 基线，不混用比较分母。口径不可比时标注原因。
- 禁止缩小测试数据、跳过长轴、关闭 GPU、隐藏窗口、清空用户状态、降低画质、修改阈值、改变采样终点或向产品加入强制 GC。已有诊断脚本中的 GC 结果只用于归因。任何超线或异常运行都保留记录。
- 串行执行以下回归，涉及悬浮窗另跑 `npm.cmd run test:e2e`、`npm.cmd run test:e2e:practice` 和 `npm.cmd run test:e2e:tray`。必要时补等价行为测试，保持既有断言强度。全量 verify 和最终合并由主 Agent 负责。

```powershell
npm.cmd run lint
npm.cmd run test:unit:timeline-keys
npm.cmd run test:unit:timeline-time
npm.cmd run test:unit:contract
npm.cmd run test:unit:structure
npm.cmd run test:e2e:main
npm.cmd run test:e2e:keys-warnings
npm.cmd run test:e2e:compatibility
git diff --check -- . ':(exclude)examples/axes/**'
```

## 交付

在 `docs/1.1.0/` 下交付 `P3-before.json`、`P3-after.json`、`P3-memory-comparison.md`、`P3-handoff.md`。性能报告的各轮副本和大体积诊断快照保存在工作区外的专项临时目录，交接中给出位置。不要提交个人路径或原始个人数据。

交接需说明测量环境、文件级改动、各项原值及新值、绝对变化和百分比、波动范围、未达目标、功能回归、遗留风险、可单独回退的改动、建议纳入 1.1.0 或延后到 1.1.1 的依据。未测项目保持未测。如环境不足以建立可比基线，交付已有证据并列出还缺什么，禁止编造优化幅度。
