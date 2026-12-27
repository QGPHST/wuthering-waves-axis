# 工作区分轨鼠标框选 · 交接记录

**任务书**：[Lane-marquee-agent.md](Lane-marquee-agent.md) · **参考图**：[Lane-marquee-reference.png](Lane-marquee-reference.png)

在 1.1.0 本地工作区完成工作区分轨空白处鼠标左键框选，支持启动轴与循环轴、跨行、未归行、注释、Shift 追加、长轴自动滚动、200 步虚拟分轨、批量删除 / 复制 / 移动与一次撤销。保留既有工作区改动，未修改 `docs/1.1.0/README.md`（主进度清单）、版本号、工作流、安装器、个人样例或 `examples/axes/`；未提交、推送、打包或发布。

## 1. 改动文件

| 文件 | 改动 |
| --- | --- |
| `js/timeline-lane-marquee.js`（新增） | 独立框选模块：纯几何命中、内容坐标选框、卡片主体矩形（含虚拟未挂载项）、实时预览、Shift 并集、自动滚动、取消 / 过期手势清理、一次性提交选区；有效 491 / 原始 548 行 |
| `js/timeline.js` | 新增并导出 `Timeline.setSelection(refs)`：统一校验、去重、按段与索引排序，实际变化时只绘制一次并派发一次 `ww:selection-changed`，不写历史 / 草稿 / 步骤；有效 500 / 原始 639 行 |
| `js/timeline-lane-view.js` | `render` 顶部取消旧手势并幂等绑定 `TimelineLaneMarquee.bind(container)`；`patch` / `reset` 取消活动手势 |
| `js/app-axis-editor-tools.js` | `onPanDown` 跳过 `.lane-track` 空白：分轨步骤区空白交给框选，扁平 / 时间轴视图的空白拖动平移保持不变 |
| `css/timeline-lanes.css` | 新增 `.lane-marquee-box`（固定定位、`pointer-events:none`、主题色细边框与半透明填充）、`.lane-step.marquee-hit` 预览高亮、`.show-lanes.lane-marquee-active` 拖动光标与禁选 |
| `index.html` | 在 `timeline-lane-timing.js` 后、`timeline-lane-view.js` 前引入 `js/timeline-lane-marquee.js` |
| `tests/unit/timeline-lane-marquee.test.js`（新增） | 44 项几何与选区单测：四方向、反向拖过起点、回缩、空框、边界仅触边、跨行、未归行 / 注释额外行、重复动作、隐藏项、200 步未挂载末步、Shift 并集、非法引用、`setSelection` 事件 / 绘制次数 / 无历史 / 批量删除复制移动 |
| `tests/e2e/lane-marquee.test.js`（新增） | 46 项真实 Electron + CDP 鼠标集成测试，并生成两种尺寸 8 张截图 |
| `tests/unit/dom-contract.test.js` | 增加框选脚本加载顺序与 `timeline-lane-view.js` 调用 `TimelineLaneMarquee` 的契约断言（19/19） |
| `package.json`、`tests/run-all.mjs` | 接入 `test:unit:lane-marquee`、`test:e2e:lane-marquee` 到统一测试入口 |
| `docs/1.1.0/lane-marquee/*.png`（新增） | 1180×760 与 820×560 的真实截图（拖动中 / 松开后多选栏 / 删除后 / 撤销后） |

未改：`js/timeline-lane-timing.js`（原有调时 / Alt 重排入口保持原样）、`js/timeline-render.js`、`js/timeline-delegation.js`、`js/app-axis-editor.js`、`js/app-shortcuts.js`、`js/timeline-virtual.js`、`js/timeline-lanes.js`、版本与主进度清单。

## 2. 交互与实现要点

### 起点与排除区域

- 仅在 `#timeline-container.show-lanes` 的分轨步骤区空白处、鼠标主键（`button === 0` 且 `isPrimary`）起拖；忽略 Alt / Ctrl / Meta，Shift 允许用于追加。
- 以下目标不会发起框选：`.lane-step`（卡片任意子元素）、`.lane-rail`（头像 / 固定栏）、`.tl-summary` / `.lane-current`（统计条）、`.lane-time`（时间刻度）、`.lane-empty`、按钮 / 输入框 / 链接 / 可编辑元素；弹窗（`AppDialogs`）、编队抽屉（`AppCharacterDrawer`）、右键菜单（`AppAxisEditorTools`）、按键捕获、跟练 `pr-playing` / `[inert]` 期间也不启动。
- 起点必须落在实际可见步骤区（由 `.lane-track`、`.lane-rail`、`.tl-summary`、容器内容区与滚动位置计算），头像栏、时间刻度、滚动条与容器外区域不能起拖。
- 移动距离达到约 5 CSS 像素才进入框选；未达阈值不创建选框、不拦截点击，保留原空白点击行为。

### 坐标、裁剪与命中

主 Agent 复核修正了跨屏漏选。显示层只绘制当前可见的部分，命中计算则保留按下时的内容坐标，只把终点限制到可见步骤区。新增的 200 步测试会等第 1 步卸载、第 200 步挂载，再验证松手后选中的索引完整覆盖 0 到 199。

- 统一使用轨道内容坐标：`clientX - track.getBoundingClientRect().left`、`clientY - track.getBoundingClientRect().top`；起点在按下时固定为内容坐标，滚动时用当前 `trackRect` 重新换算终点，不重复累加 `scrollLeft`。
- 选框裁剪到可见步骤区：左边界取头像栏右边界（sticky 覆盖区），右边界取容器内容右边界，上边界取轨道时间刻度下沿与 sticky 摘要下沿，下边界取容器内容底部（排除横向滚动条与下方说明区）。允许指针越界，松手仍按裁剪后的区域结算。
- 命中判定使用卡片**主体矩形**的正面积相交（严格 `<` / `>`）：仅触边、零宽高、连线、整列背景、外伸键帽与告警角标均不算命中。
- 卡片矩形按列索引、行位置与**实际卡片尺寸**生成：轨道宽高、`--ruler`、`--rows`、`--colWidth` 来自当前 DOM 几何与计算样式；普通卡片优先读取已挂载 `.lane-step` 的实际宽高，未挂载时按 `--disc` 与 `--studio-zoom` 公式；未归行 / 注释额外行优先读取已挂载 `.lane-other` 的实际宽高，未挂载时按 `min(90% 列宽, 110px) × --disc`。因此同 x 范围的上方角色行与未归行互不误选，重复动作各按列独立计数。
- 虚拟分轨：几何列表来自 `Timeline.getLanes(segment).columns` 全量列，未挂载项同样参与命中；不关闭虚拟渲染、不逐卡绑定监听。命中高亮只切换当前已挂载卡片的 `.marquee-hit` 类，并通过 `MutationObserver` 在虚拟窗口新卡片挂载时补上预览类；真正隐藏的已挂载卡片（`hidden` / `aria-hidden` / `display:none` / `visibility:hidden` / 零尺寸）会跳过。

### 预览、提交与选区

- 拖动预览独立于正式选区：不改 `Timeline` 的 selection、不触发 `ww:selection-changed`、不显示多选栏，避免轨道高度跳动；缩回时实时移除离开框的 `.marquee-hit` 高亮。
- 松手时以 `pointerup` 最终坐标同步结算命中，按动画帧合并的预览可能尚未刷新也不影响最终结果。
- 普通框选替换原选区；框空时 `setSelection([])` 清空；Shift 起拖以按下瞬间的 `Timeline.getSelection()` 为基准追加，保留另一段原选项、去重不重复计数。Shift 单击卡片仍由原有委托逻辑切换单项。
- 提交只调用一次 `Timeline.setSelection(refs)`：统一校验 segment / index、去重、按段与索引排序；实际变化时只 `paintSelection()` 一次并派发一次 `ww:selection-changed`。选中一步也进入批量选区，多选栏显示实际总数，Delete / Backspace、删除、复制、移动、清空、撤销 / 重做均沿用现有逻辑与容量校验。
- 仅框选不写历史、草稿、步骤内容或悬浮窗数据；测试断言 revision / canUndo / 草稿写入次数不变。

### 取消、过期手势与误点击防护

- 拖动中按 Esc：在 `window` 捕获阶段拦截并 `stopPropagation` / `stopImmediatePropagation`，只取消本次预览，不会触发 `AppAxisEditor.onKey` 清空旧选区。
- 窗口 `blur`、`pointercancel`、`lostpointercapture`、窗口 `resize`、`ww:team-changed`、`ww:language-changed`、`ww:icon-style-changed`、`Timeline.onChange`（切段、切视图、数据变更、撤销重做、载入新轴等）以及分轨重绘 / `patch` / `reset` 均取消活动手势，不把旧索引写回新文档。
- `pointermove` 检测到鼠标主键已松开（`buttons & 1 === 0`）时取消预览，处理在窗口外松手。
- 越过阈值后对容器调用 `setPointerCapture`（合成事件失败时回退到 window 捕获监听）；清理时先中止监听并清空活动手势，再释放捕获，`lostpointercapture` 不会回滚已提交选区。
- 每次已开始的手势结束后短暂吞掉紧随其后的 `click`（下一次 `pointerdown` 或 0ms 定时器即解除），避免松手触发误点击；未越阈值的点击不受影响。
- 所有临时监听通过 `AbortController` 清理；动画帧 `cancelAnimationFrame`；选框层从 DOM 移除；`.marquee-hit` 与容器状态类全部清除。

### 长轴自动滚动

- 靠近步骤区左右边缘（36px）时按动画帧自动横向滚动（每帧 16px）；指针垂直离开可见步骤区（如越界到滚动条或下方说明区）立即停止横向滚动；离开边缘或结束手势立即停止。
- 自动滚动期间持续以内容坐标重算终点、选框、命中与虚拟窗口高亮；到达滚动边界后停止。

### 手势冲突处理

- **卡片交互**：在 `.lane-step` 上按下直接放行，原有左右拖动调时（`TimelineLaneTiming`）、Alt 拖动重排、单击编辑、Shift 单击多选、右键菜单全部不变。
- **空白平移**：原 `AppAxisEditorTools.onPanDown` 允许在分轨空白处拖动平移；本轮改为跳过 `.lane-track`，把分轨步骤区空白拖动让给框选。扁平 / 时间轴视图的空白拖动平移保持不变，分轨仍可通过横向滚动条、滚轮与触控板滚动。**需主 Agent 复核此取舍**（任务书要求分轨空白左键拖动用于框选）。
- **技能拖入 / 跟练 / 搜索 / 其他视图**：未改原有拖放、跟练、搜索、扁平 / 时间轴 / 按键谱逻辑；切视图时取消手势。
- **头像 / 模态切换**：头像点击切换技能栏、共鸣模态按钮切换角色模态均正常，且不会启动框选。

## 3. 测试结果

所有命令均在本机当前工作区实际执行，Electron 套件串行运行。

| 命令 | 结果 |
| --- | --- |
| `npm.cmd run lint` | 通过（exit 0） |
| `npm.cmd run test:unit:lanes` | 18 / 18 通过 |
| `npm.cmd run test:unit:timeline-batch` | 93 / 93 通过 |
| `npm.cmd run test:unit:contract` | 19 / 19 通过 |
| `npm.cmd run test:unit:structure` | 7 / 7 通过（`js/timeline-lane-marquee.js` 491/548，`js/timeline.js` 500/639，`js/timeline-lane-view.js` 348/373，`js/app-axis-editor-tools.js` 390/459） |
| `npm.cmd run test:unit:lane-marquee` | 44 / 44 通过 |
| `npm.cmd run test:e2e:lane-marquee` | 46 / 46 通过，无未处理页面脚本错误 |
| `npm.cmd run test:e2e:advanced` | 115 / 115 通过 |
| `npm.cmd run test:e2e:skills` | 120 / 120 通过 |
| `npm.cmd run test:e2e:compatibility` | 93 / 93 通过 |
| `npm.cmd run test:e2e:main`（额外复核） | 193 / 193 通过 |
| `git diff --check -- . ':(exclude)examples/axes/**'` | 通过（仅 Git LF/CRLF 提示，无空白错误） |

`test:e2e:lane-marquee` 使用真实 Electron 与 CDP `Input.dispatchMouseEvent` / `Input.dispatchKeyEvent` 复现按下、移动、抬起、Delete、Ctrl+Z / Ctrl+Shift+Z、Esc、右键、Shift / Alt 修饰键，覆盖：

- 首要场景：合成队伍心 / 爱弥斯 / 洛瑟菈 + 队外莉莉；循环 10 列中未归行 7 步（E、切到莉莉、普攻、重击、重击、Q、R），上方心切人与两次普攻不被选中；起点紧邻头像栏右边界，终点越过滚动条落在下方说明区；实时预览、越界裁剪、松手提交「已选 7 步」、Delete 只删 7 步、一次 Ctrl+Z 完整恢复、重做再次删除、启动轴不变；选区事件仅 1 次、无草稿 / 历史写入。
- 跨行与注释、Shift 从空白起拖追加并保留另一段选区（1 启动 + 7 循环 = 8 步）、Shift 单击卡片仍切换单项。
- Esc、窗口失焦、`pointercancel`、意外 `releasePointerCapture` 失去捕获均取消预览并保留旧选区。
- 拖动中切段、切视图、数据变更、换队事件丢弃过期手势；启动轴框选隔离。
- 框选后点击批量复制 / 移动，撤销恢复两段内容与编辑段。
- 200 步虚拟分轨保持窗口化渲染；滚动后框选、靠近右边缘自动滚动、离开边缘停止、回缩移除离开项高亮、自动滚到末尾命中索引 199、再次回缩取消末步高亮、松手提交含末步的选区；指针垂直离开步骤区停止自动滚动，Esc 取消不提交。
- 回归：卡片拖动调时（只改前一步 0.5 → 0.7）、Alt 拖动保留原生重排入口、右键菜单打开 / Esc 关闭且保留选区、头像点击与拖动、共鸣模态切换、底部技能栏拖入、搜索输入框 Backspace 原生删除不误删框选、编队抽屉遮挡不启动框选。

## 4. 真实截图

目录：[`docs/1.1.0/lane-marquee/`](lane-marquee/)

| 尺寸 | 拖动中 | 松开后多选栏 | 删除后 | 撤销后 |
| --- | --- | --- | --- | --- |
| 1180×760 | [dragging](lane-marquee/marquee-1180x760-dragging.png) | [selected](lane-marquee/marquee-1180x760-selected.png) | [deleted](lane-marquee/marquee-1180x760-deleted.png) | [undone](lane-marquee/marquee-1180x760-undone.png) |
| 820×560 | [dragging](lane-marquee/marquee-820x560-dragging.png) | [selected](lane-marquee/marquee-820x560-selected.png) | [deleted](lane-marquee/marquee-820x560-deleted.png) | [undone](lane-marquee/marquee-820x560-undone.png) |

截图由 `LANE_MARQUEE_SCREENSHOT_DIR=docs/1.1.0/lane-marquee electron tests/e2e/lane-marquee.test.js` 真实 `capturePage()` 生成，尺寸已核对为 1180×760 与 820×560。820×560 下未归行位于时间轴纵向可滚动区域，截图前将容器纵向滚到底部以完整展示未归行与操作；未使用私人存档。

## 5. 失败或未验证项

- 本轮所有必跑命令及额外主窗口回归均通过，无已知失败项。
- 未运行完整 `npm.cmd run verify`（覆盖率、性能预算、全量单测与全部 Electron 套件），按任务书由主 Agent 合并验收时执行。
- 未做真实实体鼠标 / 触控板手感、混合 DPI 多屏、真实游戏内跟练与读屏软件人工验证；自动化使用 CDP 真实鼠标 / 键盘事件与单屏 100% 缩放。
- 未改个人样例与素材；未修改 `docs/1.1.0/README.md` 主进度清单。
- `js/timeline.js` 有效代码恰为 500 行上限，后续若再修改需先压缩或拆分。

## 6. 需要主 Agent 复核

1. **分轨空白拖动平移改为框选**：`js/app-axis-editor-tools.js` 中 `onPanDown` 跳过 `.lane-track`；请确认这是否符合预期，其他视图平移保持。
2. **`Timeline.setSelection` 接口**：新增一次性选区提交，校验 / 去重 / 排序 / 单次绘制与事件；是否作为正式选区接口保留在 `timeline.js`（当前恰 500 行上限）。
3. **长轴自动滚动参数**：边缘 36px、每帧 16px、垂直离开步骤区停止；如需调整手感可修改 `timeline-lane-marquee.js` 顶部常量。
4. **测试入口与截图**：`package.json` 与 `tests/run-all.mjs` 已接入两项新测试；截图位于 `docs/1.1.0/lane-marquee/`，主进度清单未改。
5. **完整验收**：运行 `npm.cmd run verify`，重点复核 `test:unit:lanes`、`test:unit:timeline-batch`、`test:unit:contract`、`test:unit:structure`、`test:e2e:advanced`、`test:e2e:skills`、`test:e2e:compatibility`、`test:e2e:main` 与新增 `test:unit:lane-marquee` / `test:e2e:lane-marquee`。
