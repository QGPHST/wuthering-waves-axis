# WWAxis 1.1.0 · 悬浮窗「调整」面板滑块修复交接

> **主 Agent 复验补记**　下文记录交接时的状态。第 10 节第 4 项已解决。两个窗口通过 `overlay:scale` 单独接收缩放变化，测试已取消 127% 窗口路径的标签豁免，并覆盖双向同步、拉伸与首次打开时的宽度恢复。保留 5% 步进。详见[桌面交互专项](README.md#桌面交互专项)。

> 专项：修复悬浮窗「调整」面板五个滑块无法用鼠标左键拖动（P0）。保留 O1–O6 视觉与三布局设计；未修改主程序品牌图标、分轨拖动调时、`package.json` / `package-lock.json`、版本号、`.github/workflows/release.yml`、悬浮窗输入监听安全边界、个人样例与主进度清单。未提交、未推送、未打包、未发布。

## 1. Bug 复现条件

- 环境：Windows x64、2560×1440 @125%（Electron DIP 工作区 2048×1152）、Electron 45.7.0、临时 `userData` 与通用合成轴；悬浮窗由 `Windows.showOverlay()` 打开（默认 `editing=true`），`Windows.setOverlayScale(1.27)` 将窗口缩放为约 127%（窗口 `1246×255`，`--ui-scale=1.2714`），点击右上角「调整」展开面板。
- 复现结果（修复前）：五个滑块（`slider-bg` / `slider-content` / `slider-pointer` / `slider-ratio` / `slider-scale`）在页面 DOM 中可被 `document.elementFromPoint()` 命中为对应 `INPUT`，计算样式 `webkitAppRegion` 均为 `no-drag`；用 Chromium CDP `Input.dispatchMouseEvent` 直接向渲染层注入鼠标事件时数值可变化，但用 Windows 原生窗口命中测试 `WM_NCHITTEST` 查询同一屏幕位置时，五个滑块与调整面板内所有点均返回 `HTCAPTION(2)`（应可交互的客户区被当作标题栏拖动区），只有「调整」按钮返回 `HTCLIENT(1)`。
- 因此真实鼠标左键按下 / 拖动滑块时，Windows 将操作识别为拖动整个悬浮窗：不产生滑块的 `pointerdown` / `mousedown` / `input` 事件，滑块数值不变，窗口反而可能随鼠标移动；外层面板看起来能打开、按钮能点，唯独滑块区失效。问题在 100% 缩放下同样存在，127% 只是用户截图中的实际状态；与缩放是否为整数无必然关系，但 127% 时面板整体位移更明显，更容易被用户察觉。
- 修复前 `WM_NCHITTEST` 探针关键结果（100% 与 127% 一致）：

| 点击位置（页面 CSS 坐标 + 窗口原点） | 修复前 WM_NCHITTEST |
| --- | --- |
| `slider-bg` / `slider-content` / `slider-pointer` / `slider-ratio` / `slider-scale` 中心 | 全部 `2`（HTCAPTION） |
| `adjust-panel` 标题、关闭按钮、标签、空白区（面板内整块网格采样） | 全部 `2`（HTCAPTION） |
| `btn-adjust`（调整按钮） | `1`（HTCLIENT） |
| 编辑栏空白区 `editBarBlank` | `2`（HTCAPTION，窗口可拖动区） |
| 轨道视口 `trackViewport` | `2`（HTCAPTION，窗口可拖动区） |

## 2. 根因及对应证据

**根因：Windows Electron 拖拽区域按文档/绘制顺序叠加，位于后面的 drag 兄弟节点覆盖了前面调整面板的 no-drag 区域。**

1. 悬浮窗编辑态在 `#overlay-root.editing` 上设置整窗 `-webkit-app-region: drag`，并给按钮、输入框、`.adjust-panel` 等设置 `no-drag`。Chromium 计算可拖动区域时会把 `-webkit-app-region` 继承给子元素，并按 DOM 顺序 / 绘制顺序处理 drag 与 no-drag 区域；后出现的 drag 矩形会覆盖先出现的 no-drag 矩形。
2. 修复前 `overlay/overlay.html` 中 `#adjust-panel` 位于 `.edit-bar` 之后、`.record-panel` / `.track-viewport` / `.panel-progress` / `.play-status` / `#btn-lock-reveal` **之前**。这些后续兄弟节点继承 `#overlay-root.editing` 的 `drag`，且 `.track-viewport` 的矩形正好与绝对定位的调整面板重叠（调整面板 `z-index:40` 只影响视觉绘制，不改变 Windows 原生拖拽区域的顺序判定）。因此调整面板及其全部子元素的 `no-drag` 被后面兄弟节点的 `drag` 覆盖，`WM_NCHITTEST` 全部返回 `HTCAPTION`。
3. 证据 A（真实悬浮窗原生探针）：修复前 `slider-*` / 面板内网格全部 `hit=2`，而 `#btn-adjust` 位于 `.edit-bar` 中、未被后续节点覆盖，返回 `hit=1`——与「调整按钮可点、面板打开正常、五个滑块拖不动」的用户现象完全一致。
4. 证据 B（最小可控复现，不依赖实际鼠标）：在临时无边框透明窗口中构造 `#root.editing{-webkit-app-region:drag}`、`#panel{transform:scale(1.27);overflow:hidden}` 及绝对定位 `no-drag` 子块；当 `no-drag` 子块之后存在覆盖同区域的透明 `drag` 兄弟节点时，`WM_NCHITTEST` 从 `1` 变为 `2`；把 `no-drag` 子块移到该兄弟节点之后（DOM 顺序在后），`WM_NCHITTEST` 恢复为 `1`，而前面的 `flow` / `button` / `range` 等保持 `1`、未覆盖的拖拽背景保持 `2`。
5. 证据 C（修复后真机探针）：仅移动 `#adjust-panel` DOM 顺序后，在 100% 与 127% 下五个滑块、面板标题 / 关闭按钮 / 标签 / 面板内部网格全部返回 `HTCLIENT(1)`；`btn-adjust` 仍为 `1`；编辑栏空白与轨道视口仍为 `2`，窗口原有拖动区域保留。
6. 次要但真实的缩放滑块问题（修复前 CDP 慢速拖动实测）：在 127% 下拖动 `slider-scale` 时，`input` 事件每 80ms 就调用一次 `overlayAPI.setScale()` 改变窗口尺寸；窗口缩放会同步改变面板与滑块自身的位置 / 宽度，鼠标仍按原坐标拖动，导致数值剧烈跳动（实测 `125→130→110→150→65→150→60→150→55→150→50→150`，窗口宽度在 `1226/1276/1080/1472/638/...` 间来回变化）。同时 `state.scale=1.27` 时滑杆按 step=5 规范化为 `125` 而标签显示 `127%`，首次未改变值的预览需要特别处理。该问题独立于原生命中根因，随本次一并修复。

## 3. 为什么原有测试没有发现问题

- 原 `tests/e2e/overlay.test.js` 中滑块用例（如「调整面板缩放滑杆可缩放窗口并同步数值」）直接写 `document.getElementById('slider-...').value = '110'; dispatchEvent(new Event('input'))`，只验证了事件回调 / 设置落盘逻辑，从未经过真实鼠标按下、移动、释放路径。
- 原有测试没有检查调整面板及其祖先 / 兄弟节点的 DOM 顺序，也没有断言 `-webkit-app-region` 计算值或原生窗口层命中结果；CDP / `sendInputEvent` / JS 事件直接进入渲染层，会绕过 Windows 的拖拽区域拦截，因此在修复前也能「通过」。
- 原有测试没有在 127% 等非整数缩放下进行拖动；缩放测试走的是程序化 `setScale` 与单次 `input` 事件，无法暴露拖动过程中窗口实时 resize 引起的坐标漂移。
- 本次新增的真实输入路径回归测试同时覆盖：CDP 鼠标按下 → 多次移动 → 释放、中间值 / CSS / 落盘断言、窗口拖动与尺寸稳定性、DOM 顺序与计算样式契约，以及 Windows `WM_NCHITTEST` 原生命中验证。

## 4. 实际修复方案

### 4.1 原生拖拽区域修复（根因）

- 修改 `overlay/overlay.html`：将 `#adjust-panel`（含五个滑块、关闭按钮）移动到 `.overlay-panel` 的**最后**，置于 `#btn-lock-reveal` 之后、所有继承 drag 的兄弟节点（`.record-panel` / `.track-viewport` / `.panel-progress` / `.play-status` / `#btn-lock-reveal`）之后。面板仍为 `position:absolute; top:68px; right:10px; z-index:40`，视觉、尺寸、层级、所有 DOM ID 与脚本引用完全不变；只改变原生拖拽区域的叠加顺序，使 `adjust-panel` 的 `no-drag` 不再被后面的 `drag` 覆盖。
- 在 HTML 注释中注明该顺序是 Windows Electron 拖拽区域要求，避免后续重构把面板移回轨道之前再次引入回归。
- 保留原有 `-webkit-app-region: drag` 根节点、按钮 / 选择框 / 输入框 / `.adjust-panel` 的 `no-drag` 规则，未通过关闭拖拽、永久关闭鼠标穿透或删除拖动区域来规避问题；编辑栏空白、面板背景、轨道视口的拖动行为保持不变。

### 4.2 缩放滑块提交策略（非整数缩放与无漂移）

修改 `overlay/edit-bar.js` 的缩放滑块逻辑，其他四个滑块保持原生即时 `input` 更新：

- 新增 `scaleDragging` / `scalePreviewValue` 状态；拖动期间只实时更新 `#adj-scale-val` 百分比与预览值，**不调用 `setScale` / 不改变窗口尺寸**；`syncSliders()` 在拖动或待提交期间不覆盖 `slider-scale` 值与预览标签，避免外部 `overlay:settings` 回写造成回弹。
- 松手时由原生 `change` 事件（辅以 `pointerup` / `mouseup` / `pointercancel` 的 0ms 兜底与 `blur` 兜底）触发提交：统一在 60ms 防抖后调用一次 `overlayAPI.setScale(target)`，随后用主进程返回的实际缩放值更新 `state.scale` 并同步滑杆 / 标签；窗口只 resize 一次，鼠标拖动期间滑块与指针位置保持稳定。
- 保留 `min=50`、`max=150`、`step=5` 范围与步进规则；保留原有 80ms 防抖语义给键盘与脚本直接派发 `input` 的路径（没有 `pointerdown` 时仍会自动提交），因此既有测试与键盘方向键均可继续工作；键盘方向键触发的 `input` + `change` 合并为一次提交。
- 不新增轮询定时器；每次拖动最多一次 `overlay:set-scale` IPC，无 IPC 风暴；不改变用户其他外观设置；仍复用 `Windows.setOverlayScale` / `Settings.patch` / `saveBounds` 原有窗口尺寸记忆逻辑。
- 细节：初始实际窗口缩放为 127% 时，滑杆受 `step=5` 规范显示在 125，标签准确显示 `127%`；一旦用户拖动或按方向键，数值按 5% 步进重新计算并提交，标签和滑杆保持一致。

## 5. 修改文件清单

| 文件 | 改动 |
| --- | --- |
| `overlay/overlay.html` | 将 `#adjust-panel` 移至 `.overlay-panel` 最后（所有拖拽兄弟之后）；添加说明注释；未改任何 ID / 结构 / 视觉 |
| `overlay/edit-bar.js` | 缩放滑块拖动期间仅预览标签、松手单次提交；`syncSliders` 拖动保护；保留键盘 / 脚本输入回退与原有范围步进 |
| `tests/e2e/overlay.test.js` | 新增「调整面板滑块鼠标拖动（P0）」段落与 `nativeWindowHitTest()` 原生 `WM_NCHITTEST` 辅助；共新增 14 项断言（223 → 237 项），并保留原有全部断言 |
| `docs/1.1.0/overlay-slider-before.png` | 修复后实际 Electron 截图：调整面板初始状态（127%，五个滑块初始值） |
| `docs/1.1.0/overlay-slider-dragging.png` | 拖动中截图：真实 CDP 左键按住 `slider-bg` 拖动至 57%，背景实时变化、面板保持打开 |
| `docs/1.1.0/overlay-slider-after.png` | 松手后截图：四个外观滑块经真实拖动后的最终状态（背景 72% / 内容 64% / 指针 44% / 指针位 35%） |
| `docs/1.1.0/overlay-slider-scale-125.png` | 缩放至 125% 后截图：窗口与面板等比缩放，滑杆 / 标签显示 125%，其余设置保持 |
| `docs/1.1.0/Overlay-slider-fix-handoff.md` | 本交接文档 |

未修改：`desktop/window-manager.js`、`desktop/overlay-preload.js`、`desktop/settings.js`、`desktop/ipc/*`、`overlay/core.js`、`overlay/pointer.js`、`overlay/view.js`、`overlay/overlay.js`、`overlay/overlay.css`、`overlay/skin.css`、字体 / 视觉样式、`package.json`、`package-lock.json`、版本号、工作流、主进度清单、分轨拖动调时与品牌图标文件。

## 6. 五个滑块分别验证的结果

以下为 `tests/e2e/overlay.test.js` 自动回归与临时探针实际结果；鼠标路径使用 Chromium debugger `Input.dispatchMouseEvent`（`mousePressed` → 多次 `mouseMoved` → `mouseReleased`，每步约 70ms），并在 Windows 下额外使用 `WM_NCHITTEST` 验证原生窗口命中（修复后五个滑块均为 `HTCLIENT(1)`）。

| 滑块 | 真实鼠标输入路径结果 | 中间值 / 最终值 | CSS / 持久化 / 状态 |
| --- | --- | --- | --- |
| 背景透明度 `slider-bg` | 左键按下 15% 轨道位置并拖到 75%，窗口未移动，面板未关闭 | 中间 12 个采样递增（14→20→…→80），唯一值 ≥4；最终 80%（截图流程为 72%） | `--overlay-bg-alpha` 实时跟随 `value/100`；百分比标签同步；落盘 `bgAlpha` 一致 |
| 内容透明度 `slider-content` | 从 85% 拖到 30%，窗口未移动；另测先设 0% 再从 5% 拖到 55% 恢复成功 | 中间 87→…→26；最终 26% 落在 18–35 预期区间；0% 恢复后约 50% | `--overlay-content-alpha`、标签、`contentAlpha` 落盘一致；0% 时滑杆仍可用 |
| 指针透明度 `slider-pointer` | 从 100% 边界（90% 轨道内）拖到 25% | 中间 92→…→20，最终 20% 落在 12–30 预期区间 | `--overlay-pointer-alpha`、标签、`pointerAlpha` 落盘一致 |
| 指针位置 `slider-ratio` | 从 45% 轨道位置拖到 85%（20–40% 范围） | 中间由 30 递增到 39，最终 39%（上限 40%） | `--pointer-ratio`、标签、`pointerRatio` 落盘一致；轨道对齐 / 指针位置预览正常 |
| 整体缩放 `slider-scale` | 127% 下从 125 刻度位置拖到 0.45 轨道位置；拖动全过程窗口 bounds 保持 `1246×255` 不变，松手后一次性 resize 到 `933×191` | 中间 125→120→115→110→105→100→95（唯一值 7 个），标签逐级更新，无回弹 / 无跳变；最终 95% | 松手 60ms 后一次 `overlay:set-scale`；`overlay-settings.json` 中 `scale=0.95`；标签 `95%` 与滑杆一致；窗口宽高比 4.9 正常 |

补充验证：

- 关闭调整面板后重新打开：五个滑杆分别保持 80 / 26 / 20 / 39 / 95（与拖动结果一致）。
- 渲染进程 `reload` 后按 `overlay-settings.json` 恢复：`bg/content/pointer/ratio` 数值与标签一致，`scale` 标签按落盘实际比例显示（100%）。
- 所有非缩放滑块拖动中 `win.getBounds()` 均与拖动前完全一致（无窗口移动 / 无缩放抖动）；缩放滑块仅提交后改变一次尺寸。
- 调整面板关闭按钮与 `btn-adjust` 均保持原有行为；滑块 DOM ID、范围、步进、标签 ID 未变。

## 7. 缩放及 DPI 回归结果

- **缩放专项（通过滑杆输入路径与窗口路径覆盖）**：

| 目标 | 实际窗口宽×高 | 宽高比 | `--ui-scale` | 面板内五滑块可命中 / 不裁切 | 滑杆 / 标签 |
| --- | --- | --- | --- | --- | --- |
| 50% | 493×100 | 4.93 | 0.5020 | 是 | 50% / 50% |
| 75% | 737×151 | 4.88 | 0.7510 | 是 | 75% / 75% |
| 100% | 982×200 | 4.91 | 1.0020 | 是 | 100% / 100% |
| 125% | 1226×251 | 4.88 | 1.2510 | 是 | 125% / 125% |
| 约 127%（`setOverlayScale(1.27)` 窗口路径） | 1246×255 | 4.89 | 1.2714 | 是 | 初始标签 127%，滑杆按 5% 步进显示 125（符合原有步进规则） |
| 150% | 1471×300 | 4.90 | 1.5010 | 是 | 150% / 150% |

  - 每个缩放档位下五个滑块中心 `elementFromPoint` 均为对应 `input`，面板底边不超过窗口高度，滑块矩形均在面板矩形内（误差 ≤1px）。
  - 窗口宽度 / 高度仍满足约 4.9 比例与工作区限制；原有 100% / 125% / 150% 对齐断言（222→现有测试）全部通过。
- **127% 专项**：
  - 缩放滑块拖动期间窗口不变、滑块不漂移、数值无回弹（见第 6 节）；松手后窗口从 1246×255 → 933×191，落盘 `scale=0.95`。
  - 原生 `WM_NCHITTEST` 在 127% 下五个滑块均返回 `HTCLIENT(1)`；缩放后 50/75/100/125/150% 通过滑杆再次确认面板 / 滑块几何正常。
- **DPI / 缩放模拟**：
  - 本机系统显示缩放 125%，上述原生探测在该环境下完成；窗口内部通过 `Windows.setOverlayScale()` 覆盖 50%–150% 比例。
  - 自动化输入坐标为 Chromium CSS 像素（100% 逻辑像素）；原生探针使用 DIP 屏幕坐标（已在 125% 缩放环境实测正确）。未在真实 100% / 150% 物理显示器上做人工鼠标验收。
- **键盘可访问性**：聚焦 `slider-scale` 后发送 CDP `ArrowRight` / `ArrowLeft`：`100% → 105%`（窗口宽度约 1029/1030）→ `100%`（宽度恢复），标签与滑杆同步，步进 5% 保留；其他四个原生 range 的方向键逻辑未被改动。
- **无轮询 / IPC 节流**：仅使用一次性 `setTimeout` 做提交防抖（60ms / 兼容直接 input 的 80ms），没有 `setInterval`；拖动期间不发送 `overlay:set-scale`，松手最多发送一次。

## 8. 锁定与鼠标穿透回归结果

- `Windows.setEditing(false)`（锁定）：最后一次 `setIgnoreMouseEvents` 调用为 `true, { forward: true }`，`isFocusable() === false`；`Windows.setEditing(true)`（解锁）：为 `false, { forward: true }`，`isFocusable() === true`。
- 锁定 → 解锁往返后重新打开调整面板，再次用真实 CDP 鼠标拖动 `slider-bg`（75%→40%）成功：中间值连续、窗口未移动、落盘更新，证明穿透开关切换不影响滑块输入。
- 既有悬浮窗回归（全部通过，未改动安全边界）：锁定态鼠标穿透、悬停 1 秒锁头接管 / 移出恢复、`setInteractive`、F5 临时隐藏 / 恢复、F6 锁定 / 解锁、F7 播放 / 暂停、全透明锁定显示、内容透明度 0% 保存与恢复、指针透明度 / 位置、轨道对齐、播放中调整、启动轴 / 循环轴切换、中英文切换、三布局与缩小态。
- 窗口原有拖动区域仍可用：修复后 `editBarBlank` 与 `trackViewport` 的 `WM_NCHITTEST` 仍为 `HTCAPTION(2)`；编辑栏按钮 / 下拉、左上角调整按钮等仍为 `HTCLIENT(1)`。

## 9. 自动化测试结果

以下命令均在仓库根目录、清除 `CI` / `ELECTRON_RUN_AS_NODE` 等环境后串行执行；Electron 测试使用独立临时 `userData` / 临时轴目录，未触碰真实配置、个人轴库或游戏窗口。

| 命令 | 结果 |
| --- | --- |
| `npm.cmd run lint` | 通过（0 error / 0 warning，退出码 0） |
| `npm.cmd run test:unit:appearance` | **61 / 61 通过**（退出码 0） |
| `npm.cmd run test:unit:settings` | **54 / 54 通过**（退出码 0） |
| `npm.cmd run test:unit:contract` | **19 / 19 通过**（退出码 0） |
| `npm.cmd run test:unit:structure` | **7 / 7 通过**（退出码 0；所有模块仍在结构预算内） |
| `npm.cmd run test:e2e` | **237 / 237 通过**（原 223 项 + 新增 14 项，退出码 0，耗时约 52s） |
| `npm.cmd run test:e2e:practice` | **31 / 31 通过**（退出码 0） |
| `git diff --check` | 通过（退出码 0，仅仓库既有 LF→CRLF 提示） |

新增的 14 项断言（全部通过）：

1. 调整面板位于轨道 / 状态条之后，面板与五个滑块计算样式均为 `no-drag`。
2. Windows 原生命中：127% 下五个滑块为 `HTCLIENT(1)`，编辑栏空白仍可拖动窗口（`HTCAPTION(2)`）。
3. 背景透明度滑块真实鼠标拖动：中间值连续、数字 / CSS 同步、窗口不移动。
4. 内容透明度滑块真实鼠标拖动：同上。
5. 指针透明度滑块真实鼠标拖动（从 100% 边界开始）：同上。
6. 指针位置滑块真实鼠标拖动（20–40% 范围）：同上。
7. 缩放滑块拖动期间不改窗口尺寸 / 无漂移 / 无回弹，松手后一次提交并同步数值。
8. 四个外观滑块最终值写入 `overlay-settings.json`。
9. 关闭并重新打开调整面板后五个滑块保持最终设置。
10. 锁定穿透 → 解锁后调整面板滑块仍可鼠标拖动。
11. 内容透明度 0% 时仍可拖动滑块恢复可见内容。
12. 50% / 75% / 100% / 125% / 127% / 150% 缩放下面板、五个滑块命中与窗口比例正常。
13. 缩放滑块支持键盘方向键微调并同步窗口尺寸（100% ↔ 105%）。
14. 关闭悬浮窗渲染进程重载后按持久化设置恢复五个滑块。

## 10. 未验证范围及剩余风险

1. **实体鼠标验证未能独立完成**：测试期间宿主机的物理鼠标指针被用户 / 其他进程持续移动，无法在不受干扰的情况下用真实鼠标完成按下—拖动—松开的人工验收；同时 CDP 输入会绕过 Electron 原生拖拽区域。为此本次额外做了 Windows 原生 `WM_NCHITTEST`（OS 窗口过程实际使用的命中测试）修复前后探针：修复前五个滑块全部 `HTCAPTION`，修复后全部 `HTCLIENT`，并已固化进自动化测试。仍建议主 Agent 在真机上用实体鼠标复核 127% 下五个滑块的真实手感以及「调整」按钮 / 面板空白区 / 编辑栏空白拖动窗口的边界。
2. **非 Windows 平台**：本次原生拖拽区域问题与修复针对 Windows Electron（`WM_NCHITTEST`）；macOS / Linux 本地拖拽区域实现不同，未在对应平台实测，但 DOM 顺序修复与 `no-drag` 契约同样不会产生负面影响。
3. **非整数缩放的显示细节**：初始窗口缩放为 127% 时，按原有 `step=5` 规则滑杆位置落在 125% 刻度而标签显示真实 127%；用户首次拖动后按 5% 步进提交。如果主 Agent 希望 127% 也精确落在滑杆刻度，应另行评估是否放宽步进规则，本次按需求保留原步进。
4. **主窗口设置改缩放时的标签同步（既有行为，未扩大修改）**：`desktop/ipc/overlay-ipc.js` 的 `overlay:set-scale` / `Windows.setOverlayScale()` 仅修改窗口尺寸与持久化，不向渲染进程广播 `overlay:settings`。若调整面板保持打开时从主窗口修改缩放，悬浮窗滑杆标签可能暂时保留旧值直到下次设置同步 / 重开；这与本次鼠标拖动 bug 独立，已在测试矩阵中注明「窗口路径」不校验标签，建议主 Agent 决定是否另行补广播。
5. **DPI / 多屏**：原生探针与截图在本机系统缩放 125% 的环境完成；窗口内部缩放 50–150% 已覆盖，但未在真实 100% / 150% 物理显示器及混合 DPI 多屏上人工复验；未测试高对比度 / 强制颜色模式。
6. **截图中的「before」含义**：`overlay-slider-before.png` 为修复后调整面板打开、拖动前的初始状态；修复前原生拦截无法通过视觉截图体现，修复前证据以第 1、2 节的 `WM_NCHITTEST` 探针数据为准。未录制实体操作视频。
7. 未改动悬浮窗输入监听（uiohook）安全边界、未在本专项执行真实游戏内跟练 / 锁定人工验证；完整回归中相关既有自动化用例均通过。

## 11. 需要主 Agent 复核的内容

1. 在真实桌面用实体鼠标复核：127% 缩放下五个滑块单击轨道、按住连续往返拖动、移出滑轨后继续拖动、松手即时停止、标签 / CSS / 预览实时同步；同时确认拖动滑块时窗口不再跟随移动，且编辑栏空白、面板空白 / 轨道仍可拖动窗口。
2. 确认 `overlay/overlay.html` 中 `#adjust-panel` 位于 `.overlay-panel` 末尾的 DOM 顺序与注释；后续若有新面板 / 节点插入 `.overlay-panel`，需注意不要在其后新增覆盖它的继承 drag 节点（或同样保持 no-drag 节点在最后）。
3. 复核 `overlay/edit-bar.js` 缩放滑块的「拖动只更新预览、松手单次提交」策略与 60ms / 80ms 防抖；确认产品接受 127% 时滑杆位置按 step=5 显示 125% 刻度、标签显示 127% 的现状。
4. 将本轮新增的 4 张截图、`Overlay-slider-fix-handoff.md`、`overlay/overlay.html`、`overlay/edit-bar.js`、`tests/e2e/overlay.test.js` 变更纳入后续提交；同步 `docs/1.1.0/README.md` 主进度与验收记录（本轮按边界未改）。
5. 如需要，再评估是否补充第 10 节第 4 条的主窗口→悬浮窗缩放设置广播；本轮未扩大范围修改 IPC / 窗口管理模块。
