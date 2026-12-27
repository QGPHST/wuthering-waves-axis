# WWAxis 1.1.0 · O7 悬浮窗角色分段色框、自适应渐变动画与极简信息密度

> 专项：O7。版本保持 `1.1.0`；未提交、未推送、未打包、未发布。
> 保留工作区全部既有未提交改动；未读取或修改 `examples/axes/` 个人轴文件，未改角色素材、手柄底层服务、主进程、安装器、发布工作流和主进度清单。
> 动态预览参考：`<local-visualization-demo>`（已实际阅读其 HTML/CSS/JS，提取色框分组、滑动坐标、金色插值与动态时长；未复制演示数据、控制面板、播放按钮或模拟状态机）。

## 1. 实际修改与新增文件

**新增**

| 文件 | 作用 |
| --- | --- |
| `overlay/role-colors.js` | 纯逻辑配色：属性色、同属性冲突、角色代表色、动态备用色、有界缓存 |
| `overlay/role-segments.js` | 纯逻辑分段：连续角色分组、切人归属、注释中性段、跨段 / 跨轮边界、可视区求交、动态动画时长、金色热值 |
| `overlay/role-motion.js` | DOM 装饰层：色框 / 极简色条、统一 rAF 时间基准、轨道位移逐帧写入、键帽金色交接、推进间隔估算、动画中断与定时兜底 |
| `overlay/role-segments.css` | 色框 / 色条 / 金色交接 / 极简历史 / 聚焦属性色的样式层 |
| `tests/unit/overlay-role-motion.test.js` | 纯逻辑单测 39 项 |
| `tests/e2e/overlay-role-motion.test.js` | 真实 Electron 集成测试 33 项；可选截图与真实窗口连续帧 |
| `docs/1.1.0/overlay-role-motion/` | 18 张验收截图、3 个离线动态回放、70 张真实窗口连续帧 |

**修改**

| 文件 | 改动 |
| --- | --- |
| `overlay/overlay.html` | 引入 `role-segments.css` 与三个新脚本；轨道视口新增 `#role-frames` 装饰层（`aria-hidden`、`pointer-events:none`） |
| `overlay/overlay.css` | 轨道 transform 改为由 O7 统一 rAF 驱动，移除 CSS 二次过渡；极简隐藏规则加入 `:not(.mini-history)`；极简注释更新 |
| `overlay/pointer.js` | 滑动目标改为 JS 逐帧写入；每次推进按真实间隔计算时长；极简历史 / 预告按实际卡片宽度裁剪；布局切换、窗口重建、图例刷新时同步色框；min 历史类名 |
| `overlay/render.js` | 渲染窗口后重建色框；换轴 / 空轴清理动画；极简顶栏预告范围使用实际容量 |
| `overlay/play.js` | 成功推进时记录间隔（输入模式用事件时间戳，安全计时用上一步时长）；暂停 / 倒计时 / 换轴重置估算；压缩代码保持 ≤500 有效行 |
| `overlay/view.js` | 新增 `miniPlan` / `miniHistoryCount`；极简可见数改为 12–16（宽）/ 7–10（窄），`countsFor` 返回 history |
| `tests/unit/gamepad-overlay.test.js` | 极简容量断言更新为 16/10；静态契约适配新的 `refreshDisplay` 写法 |
| `tests/unit/overlay-appearance.test.js` | 极简容量与 `countsFor` 返回值更新 |
| `tests/e2e/overlay.test.js` | 极简断言改为“历史 + 当前 + 更多预告”；同属性预览选择后续技能；输入拖动前显式激活测试窗口 |
| `tests/e2e/gamepad-overlay.test.js` | 极简容量断言更新；图例刷新改为验证动画位移继续前进而非内联 transform 字符串相等 |

未修改：`index.html`、`desktop/*`、`js/gamepad-glyphs.js`、`css/gamepad-glyphs.css`、`js/timeline*.js`、`data/*`、`package.json`、`package-lock.json`、`tests/run-all.mjs`、安装器、发布工作流、`docs/1.1.0/README.md` 主清单。

## 2. 色框分组算法

`overlay/role-segments.js` 的 `buildSegments(axis, { ghosts, colorOf, neutral })`：

1. 按“启动轴 → 循环轴 → 下一轮预告副本”展开为连续全局下标 `gi`。
2. 每步解析角色：`note` → 中性；`switch` → `step.to`；技能 / 协奏 → `step.charId`。
3. 连续同角色、同类型（角色 / 注释）、同阶段、同为真实步骤或同为预告副本的步骤合并为一段；任一条件变化即新起一段。
4. 切人归入即将切入的目标角色；同一角色连续技能共用一个框；同一角色多次上场各自成段。
5. 启动轴与循环轴、循环末步与下一轮预告副本之间强制断段，禁止跨段 / 跨轮合并。
6. 注释独立成中性段（虚线框），前后同角色步骤被注释隔开时重新起段；连续注释可共用一段。
7. 协奏步骤沿用现有业务语义，按 `charId` 归入所属角色。
8. 未知角色 / 不在队伍中的角色回退 `#9090a0` 中性色，不报错、不阻断播放。

## 3. 同属性角色颜色冲突

`overlay/role-colors.js` 的 `assign(team, resolveChar)`：

- 六种属性直接读取 `data/constants.js` 的 `ELEMENT_COLOR`（浏览器全局），不在悬浮窗内维护完整角色属性表。
- 按队伍槽位顺序处理：某属性第一次出现时使用原始属性色；后续同属性角色进入冲突分支。
- 冲突分支优先角色代表色：`suoming → #ff8079`、`xin → #8fe0dc`；代表色必须同时远离已用色和队内全部原始属性色（redmean 距离 ≥ 46）。
- 代表色不可用时，从 12 色备用池中选择“与已用色 + 队内原始属性色最小距离最大”的颜色；三名同属性角色也能拿到互不相同的颜色。
- 备用色避让的是“队内所有属性的原始色”，即使该属性最终因重复未使用，避免与另一名队员的属性色撞色。
- 纯函数 + 按 `id:element` 签名做最多 32 条缓存；相同队伍、相同槽位、切换启动 / 循环、暂停恢复、键鼠 / 手柄切换都不会改变颜色。
- 不从头像图片提取主色，无 Canvas 读取与额外内存开销。

## 4. 边框移动与收缩算法

- 色框是 `#role-frames` 内独立绝对定位层，`pointer-events:none`，不进入步骤 DOM、不参与命中与读屏。
- `refresh()` 在轴渲染、窗口重建、布局 / 尺寸变化后重建记录：读取步骤 `offsetLeft / offsetTop / offsetHeight`，按分组首尾步骤求局部左右边界，再向外扩 `gutter = clamp(cellGap × 0.32, 3, 12)`。
- 滑动期间与轨道共用同一时间基准：O7 的 rAF 逐帧写入 `track` 的 `translate(x)`，同一帧用相同 `tx` 计算色框屏幕位置，因此色框与卡片 / 小三角不会不同步。
- 可视区求交：
  `left = clamp(groupLeft + tx, 1, viewportWidth - 1)`，
  `right = clamp(groupRight + tx, 1, viewportWidth - 1)`，
  宽度不足 2px 时隐藏。
- 历史片段滑出左侧时，左边界贴合视口，左圆角保持完整，右边界继续随轨道移动，宽度自然缩短；右侧新片段从视口外平滑进入，不突然出现、不压住相邻角色、不重叠。
- 当前段高亮、历史段降亮（opacity 0.5）、后续段保持克制（0.84）；宽度过小时按 `width / 24` 淡出，避免突然消失。
- 极简模式复用同一分组结果，但渲染为步骤底部 2–3px 色条，并提升到轨道底板之上、步骤之下（`z-index:2`），保证锁定态暗色胶囊不会盖住色条。

## 5. 金色渐变时长计算

`animationDuration(intervalMs) = min(interval × 0.75, max(45, min(220, round(interval × 0.45))))`。

| 间隔 ms | 1500 | 1000 | 500 | 400 | 300 | 200 | 140 | 100 | 50 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 时长 ms | 220 | 220 | 220 | 180 | 135 | 90 | 63 | 45 | 38 |

- 键鼠 / 手柄输入模式：只在实际成功推进时用 `performance.now()` 记录间隔；重复状态快照按 `phase:index` 去重；无关按键、错误按键、鼠标移动、摇杆模拟量、长按重复事件都不参与。
- 安全计时模式：用播放引擎已有的上一步时长作为间隔，不修改引擎参数、不写回轴文件。
- 同一次滑动、轨道位移、色框移动、金色交接共用同一时长与缓动 `cubic-bezier(.22,.61,.36,1)`。
- 无间隔数据（首次 / 恢复后首次）使用 195ms 默认值。

## 6. 高速输入中断处理

- 新推进到达时：读取当前可见位移（`getComputedStyle(track).transform` 的实时矩阵），取消上一段 rAF 与定时兜底，从当前视觉位置直接向新目标过渡；动画队列长度为 1，不排队、不等待旧动画、不延迟按键匹配。
- `track.style.transform` 由 O7 逐帧写目标值，CSS 不再做二次过渡，避免两套动画互相追赶。
- 动画未完成时再次推进，`fromPos` 使用 `OverlayRoleMotion.position()` 的连续位置，`fromTx` 使用实时矩阵；金色热值从当前中间值继续。
- 暂停、停止、换轴、布局切换、关闭动画都会取消 rAF 与定时器；无动画期间不保留 `requestAnimationFrame`。
- 定时兜底 `duration + 40ms` 保证遮挡 / 后台窗口 rAF 被降频时仍按墙钟收敛到真实索引；视觉完成从不驱动播放业务。
- 稳定后只保留一个 `.locked`，色框与金色全部落到最终位置。

## 7. 极简模式容量计算

- `OverlayView.miniPlan(width, pastAvailable)` 先给出计划：宽 ≥860 目标 16 个操作（3 历史 + 当前 + 12 预告）；中窄 11（2 + 当前 + 8）；窄窗 10（2 + 当前 + 7）；轴开头没有历史时把历史额度转给预告。上限 16、下限 6。
- `pointer.fitMini()` 再用**实际窗口像素宽度**与真实卡片宽度裁剪：当前步中心固定在指针比例处，分别计算左 / 右侧历史与预告所需宽度（含 8px 间距与当前步一半宽度），超出预算就从最远的预告 / 历史开始减少，**不压缩字号**。
- 历史步骤加 `.mini-history`：亮度 0.52，保留可辨认的键帽与切人头像（头像缩小到 19px）；普通技能仍只留键名，切人保留小头像。
- 极简底部色条按角色分组共享一条，当前段提亮，历史段降亮，随按键同步滑动与收缩。
- 手柄键帽复用公共组件；组合键 `LB + X` / `L1 + □` 作为一个整体计算宽度，不拆分、不截断。

## 8. 手柄兼容

- 保留公共 `js/gamepad-glyphs.js` 与 `css/gamepad-glyphs.css`，未修改。
- 手柄键帽的整块金色在 `.gold-handoff` 下通过覆盖 `--gp-key-bg / --gp-key-line / --gp-a…--gp-sq / --gp-hold-*` 变量渐变；组合键仍然是一个 SVG、一个步骤、一次热值。
- 切人显示十字键方向 + 目标头像，颜色仍按目标角色分组。
- 图例切换（Xbox / PS）只刷新键帽，不重启播放、不改变索引、不打断滑动；`refreshDisplay` 在动画进行中保留当前视觉位置。
- 键鼠 / 手柄混合、自动识别、断线暂停沿用 CSP-5/6/7 行为，O7 未新增设备监听、IPC 或持久化字段。

## 9. 内存与性能前后对比

**主窗口性能预算（同机、改动前后各 1 次完整 `npm.cmd run test:perf`）**

| 指标 | 改动前 | 改动后 | 结论 |
| --- | --- | --- | --- |
| 首屏 | 276 ms | 296 ms | +20 ms，仍远低于 700 ms 门槛 |
| 200 步三人分轨 | 240 fps | 240.1 fps | 持平 |
| 200 步按键谱 | 231.1 fps | 234.1 fps | 持平 / 略升 |
| 热首屏 Browser+Tab | 232.6 MB | 234.2 MB | +1.6 MB，处于运行波动范围 |
| 分轨滚动后 | 242.3 MB | 244.0 MB | +1.7 MB |
| 按键谱滚动后 | 262.5 MB | 265.8 MB | +3.3 MB |
| 反复切换后（预算采样点） | 251 MB | 253.7 MB | 原报告 scope 为 ci，符合 CI <280 MB，两次采样均超出本地 <250 MB 限制 |
| 全部进程工作集 | 445.8 MB | 445.9 MB | 持平 |

**悬浮窗独立诊断（`tests/perf/memory-overlay.js`，改动后）**

- 首次打开：悬浮窗渲染进程 127.7 MB 工作集 / 55.8 MB 私有；DOM **375 节点**、12 步、35 张图（20 已解码）。
- P4 基线记录的同路径悬浮窗 DOM 同为 **375 节点**（图为 38 张，夹具不同）；O7 未增加常驻节点数量。
- 10 轮打开 / 关闭全部回收（`recycled: 10/10`，无残留渲染进程），主进程增长 25.5 MB、悬浮窗渲染进程增长 2.3 MB，未发现随轮次持续增长。
- 色框 DOM 数量与可见分组一致（完整窗口最多约 9 个分组 / 极简 ≤17 个色条），随视口移动复用，不按 200 步全量创建。
- 动画期间只有 O7 一个 rAF；静止、暂停、关闭布局后取消；卡片 / 头像 / SVG 均复用现有 DOM，没有逐帧重建或 Canvas 持续绘制。

## 10. 全部实际测试结果

| 测试 | 命令 | 结果 |
| --- | --- | --- |
| 全量 lint | `npm.cmd run lint` | 通过，0 错误 |
| 结构预算 | `node tests/unit/structure-budget.test.js` | 7/7 通过（`overlay/play.js` 已压回 ≤500 有效行） |
| 模块契约 | `node tests/unit/dom-contract.test.js` | 19/19 通过 |
| 新增纯逻辑单测 | `node tests/unit/overlay-role-motion.test.js` | 39/39 通过 |
| 新增 Electron 集成 | `npx electron tests/e2e/overlay-role-motion.test.js` | 33/33 通过（含截图 / 动态帧运行同样 33/33） |
| 悬浮窗既有集成 | `npx electron tests/e2e/overlay.test.js` | 247/247 通过 |
| 手柄悬浮窗集成 | `npx electron tests/e2e/gamepad-overlay.test.js` | 47/47 通过 |
| 跟练预览 | `npx electron tests/e2e/practice.test.js` | 31/31 通过 |
| 手柄键帽 | `npx electron tests/e2e/gamepad-glyphs.test.js` | 40/40 通过 |
| 手柄运行时接入 | `npx electron tests/e2e/gamepad-runtime.test.js` | 31/31 通过（日志中的 `update-data:sync` 为测试窗口被拒的既有预期） |
| 手柄悬浮窗单测 | `node tests/unit/gamepad-overlay.test.js` | 27/27 通过 |
| 外观模型单测 | `node tests/unit/overlay-appearance.test.js` | 61/61 通过 |
| 性能预算 | `npm.cmd run test:perf` | 交接时通过 CI 口径，严格本地结果见主验收 |
| 悬浮窗内存诊断 | `npx electron tests/perf/memory-overlay.js` | 10/10 回收，无残留进程 |

所有 Electron 测试串行执行，使用临时 `userData`，未关闭用户窗口。

**测试用例的合理调整**（非降低门槛）：极简模式从“当前 + 后五 = 六步”升级为“历史 + 当前 + 更多预告”，相关断言由固定 6 步改为 10–16 / 7–10，并新增历史、密度、色条与无裁切断言；图例刷新断言由“内联 transform 字符串完全相同”改为“动画位移继续前进且最终对齐”，因为滑动已改为 JS 单一时间基准；跨段对齐用例的“轨道已静止”条件补充 `OverlayRoleMotion.stats().animating === false`，因为 CSS 过渡已移除，需要同时等待 O7 的 JS 位移结束。输入拖动用例增加 `win.focus()`，避免首次按下只用于激活窗口造成的偶发失败。

**测试事故记录**：调试期间曾用 `npx electron ... | head` / `| grep` 截断长任务标准输出，导致主进程 `console.log` 写入已关闭管道，抛出 `EPIPE: broken pipe` 并弹出 Electron 错误框。这不是产品缺陷；后续统一把输出重定向到临时文件后再读取。

## 11. 截图与动态演示路径

目录：`docs/1.1.0/overlay-role-motion/`

| 文件 | 内容 |
| --- | --- |
| `01-full-role-groups.png` | 完整模式多角色分组、当前段高亮 |
| `02-full-key-before.png` | 推进前当前键香槟金 |
| `03-full-key-transition.png` | **真实中间帧**：旧键褪金、新键增金、两个键帽部分金色 |
| `04-full-key-after.png` | 交接完成、单一当前键 |
| `05-full-left-boundary.png` | 历史片段滑到左侧，左圆角完整、宽度收缩 |
| `06-full-role-switch.png` | 切人归入目标角色、中性注释虚线框 |
| `07-same-element-team.png` | 两名导电角色蓝 / 红区分，莉莉黄色 |
| `08-three-same-element.png` | 三名导电角色三色可辨 |
| `09-minimal-history.png` | 极简历史 3 步 + 当前 + 多步预告 + 底部色条 |
| `10-minimal-wide.png` | 极简常规宽度密度 |
| `11-minimal-narrow.png` | 562×115 窄窗 7–10 个操作、无截断 |
| `12-focus-mode.png` | 聚焦模式当前卡片、属性色、金色键帽 |
| `13-xbox-full.png` | Xbox 组合键 `LB + X`、十字键切人、色框 |
| `14-playstation-full.png` | PlayStation 图例 |
| `15-gamepad-minimal.png` | 极简手柄键帽与色条 |
| `16-transparent-locked.png` | 全透明锁定仍可读 |
| `17-loop-transition.png` | 循环末步 → 下一轮首步预告滑入 |
| `18-fast-input.png` | 高速连续推进后的稳定状态 |

动态回放（真实 Electron 窗口连续帧，非模拟动画）：

- [O7-full-demo.html](overlay-role-motion/O7-full-demo.html) · 26 帧
- [O7-minimal-demo.html](overlay-role-motion/O7-minimal-demo.html) · 24 帧
- [O7-fast-input-demo.html](overlay-role-motion/O7-fast-input-demo.html) · 23 帧

原始帧保留在 `overlay-role-motion/demo/full|minimal|fast/`，可重新生成回放。三个 HTML 已用 Electron 实际加载验证（帧图片加载成功、计数器推进）。

## 12. 已知问题与未验证范围

1. **实体手柄 / 游戏前台未测**：O7 只验证键鼠 / 模拟手柄键帽与动画，实体 Xbox / PlayStation、Steam Input、游戏前台跟练仍属 CSP-9。
2. **真实混合 DPI 多屏 / 物理缩放**：自动化覆盖 980×200、562×115 与手柄测试中的 125% / 150%；物理多屏与 127% 系统缩放仍建议人工复核一次。
3. **颜色覆盖范围**：角色代表色只登记 `锁暝 / 心`；其余同属性角色走动态备用色算法。新增角色或自定义角色包无需改代码，但若希望使用官方代表色，可在 `role-colors.js` 的覆盖表补一条。
4. **注释放置**：注释使用独立中性虚线框；如果一条注释夹在同一角色两步之间，会自然把该角色分成两段，这是设计取舍，不视为错误合并。
5. **极简色条层级**：色条提升到轨道底板之上（3px），在极少数自定义主题高亮底板上可能比边框更醒目；已通过深色 / 透明 / 锁定截图复核。
6. **性能对比口径**：主窗口性能预算为改动前后各一次完整运行，系统负载不同会带来 1–3 MB 波动；悬浮窗独立诊断只有改动后数据，与 P4 的 DOM 节点基线对照。未重复跑 5 分钟双窗 / 200 步悬浮窗全轴手柄压力测试。
7. **动画遮挡场景**：新增 `duration + 40ms` 定时兜底，避免 rAF 在遮挡窗口被降频导致视觉落后；真实游戏前台（独占全屏）下的表现仍需 CSP-9 实机确认。

## 13. 主 Agent 需要接入的测试入口

本次未修改 `tests/run-all.mjs` 与 `package.json`。建议主 Agent 统一补入：

```json
"test:unit:overlay-role-motion": "node tests/unit/overlay-role-motion.test.js",
"test:e2e:overlay-role-motion": "electron tests/e2e/overlay-role-motion.test.js"
```

并在 `tests/run-all.mjs` 的单测与 Electron 集成串行队列中分别加入：

- `tests/unit/overlay-role-motion.test.js`
- `tests/e2e/overlay-role-motion.test.js`（必须与其他 Electron 测试串行）

截图 / 动态帧再生命令：

```bash
O7_SCREENSHOT_DIR=docs/1.1.0/overlay-role-motion O7_CAPTURE_DEMO=1 \
  npx electron tests/e2e/overlay-role-motion.test.js
```

CSP-8 串行验证时请把本集成测试排在既有悬浮窗 / 手柄测试之后，与它们共享串行时段。

## 14. 文件级回退

按以下顺序可只回退 O7，不影响其他并行改动：

1. 删除新增文件：`overlay/role-colors.js`、`overlay/role-segments.js`、`overlay/role-motion.js`、`overlay/role-segments.css`、`tests/unit/overlay-role-motion.test.js`、`tests/e2e/overlay-role-motion.test.js`、`docs/1.1.0/overlay-role-motion/`、本交接文档。
2. `overlay/overlay.html`：删除 `role-segments.css` 引用、`#role-frames` 节点、三个新脚本标签。
3. `overlay/overlay.css`：恢复 `.track.animated { transition: transform var(--slide-ms, 195ms) cubic-bezier(0.22,0.61,0.36,1); }`；极简隐藏规则去掉 `:not(.mini-history)`。
4. `overlay/pointer.js`：恢复 `setTrackTransform` 直接写 transform；删除 `currentTrackX` 与 `OverlayRoleMotion.*` 调用；`applyAheadClasses` 恢复固定 `miniAheadCount`（不调用 `fitMini`）；`updateSpacers` / `refreshDisplay` 去除色框刷新；隐藏类去掉 `mini-history`。
5. `overlay/render.js`：删除 `OverlayRoleMotion.refresh/reset` 与极简实际容量 horizon。
6. `overlay/play.js`：删除 `Motion` 与 `noteAdvance/noteLocalStep/resetClock` 调用；若需恢复行数，可保留压缩后的等价写法。
7. `overlay/view.js`：恢复 `miniAheadCount` 原 5/4 与 `countsFor` 原返回结构。
8. 测试文件：恢复极简 6 步 / 5 步断言、图例刷新 transform 相等断言、拖动前 `win.focus()` 可按需保留（不影响断言强度）。

## 附录：核心接口

```js
OverlayRoleColors.assign(team, resolveChar, elementColors?) // { byId, slots, elements, signature }
OverlayRoleSegments.buildSegments(axis, { ghosts, colorOf, neutral })
OverlayRoleSegments.frameRect(left, right, viewLeft, viewRight, minWidth?)
OverlayRoleSegments.animationDuration(intervalMs)
OverlayRoleSegments.hotFor(gi, pos)
OverlayRoleMotion.init / refresh / onAlign({ from, to, fromTx, toTx, animate, duration })
OverlayRoleMotion.paintStatic(pos, tx) / position() / duration()
OverlayRoleMotion.noteAdvance(key, forcedMs) / noteLocalStep(phase, index, prevStep)
OverlayRoleMotion.resetClock() / reset() / stats()
```

## 主 Agent 复核

测试入口已接入。后续修正与本地性能结果见 [联合验收记录](O7-acceptance.md)。
