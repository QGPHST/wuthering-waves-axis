# WWAxis 1.1.0 · 主程序左上角透明品牌图标交接

> **主 Agent 复验补记**　已核对两套布局、明暗主题与小窗截图。保留 28 px 透明标识，窗口和托盘继续分别使用 `icon.ico`、`tray.ico`。主窗口 196 项集成测试通过。详见[桌面交互专项](README.md#桌面交互专项)。

> 范围：仅主程序左上角品牌标识（统一工作区 `#studio-nav` 与经典布局 `.brand`）。未修改桌面 EXE 图标、Windows 快捷方式图标、`BrowserWindow` 图标、favicon、托盘图标、导航点击行为、窗口拖动区域；未修改 `package.json` / `package-lock.json`、悬浮窗代码、分轨拖动调时功能、主进度清单；未读取或修改 `examples/axes/`；未提交、未推送、未打包、未发布。

## 1. 原有问题

- 主程序左上角两处品牌标识原本都直接使用 `assets/brand/icon-64.png`（64px 原版完整图标，按 26px 显示）。该图自带深色圆角方形底板（`graphite` 背景渐变 + `sheen` 光照层）。
- 在 26px 小尺寸下，左侧 W 上半部分原本使用接近深灰的渐变（`#171b23 → #343c49`），与图标自身的深色底板接近，轮廓辨识度不足；右侧 W 浅金色部分在浅色主题顶栏上对比也偏弱，缩小后上下光圈与闪电指针细节容易糊在一起。
- 用户要求保留 B 方案核心设计（两个右倾 W、左蓝右香槟金、中央金色闪电指针与上下金银光圈），去掉深色圆角方形底板和背景光照，使用真正透明背景，并针对小尺寸提升辨识度。

## 2. 设计调整及理由

基于原始 `assets/brand/logo.svg` 派生透明专用版本 `assets/brand/logo-transparent.svg`，未覆盖或重新设计原始品牌文件。

1. **移除底板与背景光照**：删除 `graphite` 圆角矩形和 `sheen` 径向光照层；不再保留任何绘制在根节点下的不透明背景矩形。`logo-transparent.svg` 的 viewBox 从 `0 0 1254 1254` 收紧为 `57 45 1150 1150`（保持正方形与原构图中心），在同样 28px 显示下有效字形与光圈占比更大，避免小尺寸下内容过小。
2. **保留 B 方案原有五个核心元素**：沿用原路径与 ID——`resonance`（上下金 / 银四道光圈）、`wwaxis`、`left-w`、`right-w`、`playhead`（金色闪电与指针融合体）；只调整颜色、描边、负空间与比例，不改品牌结构。
3. **左侧 W 上部提亮 + 双轮廓**：保留由深到浅的蓝色渐变方向，将顶部由接近黑色的 `#171b23 / #343c49` 提升为钢蓝到天蓝（`#2f5f9e → #3f7fc8 → #3aa7f5 → #7fd0ff → #d9efff → #f4f9ff`），并增强原冰蓝内描边（14 单位）；在填充层后增加深海军蓝外轮廓（`#142f52`，40 单位）。浅色主题靠深蓝外轮廓保证边缘清晰，深色主题靠提亮后的蓝色渐变与冰蓝内描边保证“左 W 顶部不发黑、不消失”。
4. **右侧 W 香槟金加深 + 青铜外轮廓**：保留原香槟金由浅到暖的方向，将中下段调整为更稳的暖金（`#ffe3a8 → #ffd489 → #f2ba5d → #d99934 → #e8ae4e`），外层加青铜色轮廓（`#704514`，38 单位）和浅金内描边（`#ffe7b8`，8 单位），避免浅金色顶部在浅色顶栏上发白融合；深色主题下金色仍保持明亮。
5. **闪电指针与负空间**：保留原 `playhead` 轮廓，提亮为 `#ffcc1a → #ffd94a → #ffb300` 并加深棕金描边（`#6b3f00`，22 单位）；通过 SVG `<mask id="bt-gap">` 在闪电指针周围切出 34 单位透明间隙（遮罩仅位于 `<defs>` 内，不绘制背景），让两个 W 与闪电指针之间形成真正透明的负空间，在浅色、深色和自定义主题上都能分开辨认，而不是用某种固定底色遮挡。
6. **光圈加粗与提高对比**：保留上下外金内银四道光圈位置，将回程曲线加宽，使 26–32px 下仍可辨认；金色使用不透明三段金属色（`#b8791b → #f5c35d → #ffe0a0`），银色改为更稳的钢银（`#5e7894 → #9fb6d1 → #dfeafa`），去掉原渐变两端约 0.2 透明度导致小尺寸末端消失的问题。
7. **避免过度装饰**：全部为平面渐变 + 窄描边 + 内部遮罩，没有外发光、模糊滤镜、厚重投影或复杂纹理；`<img>` 不额外加 CSS filter / 背景色。
8. **尺寸选择**：在 26 / 28 / 30 / 32px 实际对比后选择 **28px**。26px 时双光圈与左 W 上部仍偏紧；30–32px 虽更醒目，但会相对 17px 的 WWAxis 字标与 820×560 顶栏按钮更占空间。28px 在亮度、光圈可辨认度与顶栏占位之间最平衡，故将两处 `<img class="brand-mark">` 的 `width/height` 与 `.brand-mark` CSS 统一为 28px（`object-fit: contain`），保留原字号、间距与布局结构。
9. **明暗适配策略**：不按主题切换图片，也不增加 JS 分支；同一张透明 SVG 通过“深色轮廓保证浅底边界 + 提亮渐变与亮边保证深底轮廓”在浅色、深色与自定义主题下通用。中文与英文界面只影响文字，不影响该图标资源。

## 3. 修改和新增文件

**修改（本专项改动部分）**

- `index.html`：仅将 `#studio-nav` 与 `.brand` 内两个 `<img class="brand-mark">` 的 `src` 从 `assets/brand/icon-64.png` 改为 `assets/brand/logo-transparent.svg`，`width/height` 从 26 改为 28；未改 `<link rel="icon">`、导航按钮结构、拖动区域或其他顶栏控件。
- `css/style.css`：`.brand-mark` 增加 `width: 28px; height: 28px; object-fit: contain;`，保留 `display:block; flex:none; pointer-events:none;`；未改 `.brand`、`.brand-text`、`#studio-nav` 其他样式或布局。
- `tests/e2e/main-window.test.js`：扩展左上角品牌断言（透明矢量路径、28px、背景透明、pointer-events、不挤压队伍名称/顶栏不溢出），新增 `checkBrandIcon(win)`：统一工作区 1180×760 浅色 / 深色 / 自定义浅深主题、820×560、经典布局、中英文、100% / 125% / 150% 两布局缩放、Canvas alpha 四角透明与主体不透明、点击左上角打开导航并切页；支持可选 `BRAND_SCREENSHOT_DIR=docs/1.1.0` 由 CDP `Page.captureScreenshot` 输出精确 CSS 像素截图（未设置时不写文件）。
- `tests/unit/dom-contract.test.js`：新增第 12 节静态契约，确认仅两处左上角引用透明 SVG、favicon 仍为完整背景版本、SVG 自包含（无脚本 / 外部图片 / href / 网络资源）、无绘制背景矩形、无原 graphite/sheen、保留五个核心元素 ID。
- `文件架构.md`：同步第 10 行模块索引，将主窗口引用说明更新为透明矢量 `assets/brand/logo-transparent.svg`，并注明 favicon / 桌面窗口 / 安装包继续使用完整背景版本；未改主进度清单。

**新增**

- `assets/brand/logo-transparent.svg`（4,260 B，UTF-8 无 BOM）：自包含透明矢量品牌图标，派生自 `assets/brand/logo.svg`。
- `docs/1.1.0/brand-transparent-light.png`（1180×760）
- `docs/1.1.0/brand-transparent-dark.png`（1180×760）
- `docs/1.1.0/brand-transparent-820.png`（820×560）
- `docs/1.1.0/brand-transparent-classic.png`（1180×760）
- `docs/1.1.0/brand-transparent-comparison.png`（960×593，原版 26px vs 透明版 26/28/30/32px 及实际顶栏组合对比）
- `docs/1.1.0/Brand-transparent-handoff.md`（本文件）

**明确未改动**：`package.json`、`package-lock.json`（工作区中它们的修改来自其他 Agent）、`assets/brand/logo.svg`、`assets/brand/icon-64.png`、`assets/brand/icon.png`、`assets/brand/icon.ico`、`assets/brand/favicon.ico`、`assets/brand/tray.ico`、`overlay/*`、桌面图标 / 窗口图标配置、分轨拖动调时相关代码、`docs/1.1.0/README.md`、`examples/axes/`。

## 4. 透明背景实现方式

- SVG 根节点下直接绘制 `resonance` 光圈组与带遮罩的 `wwaxis` 组、`playhead`，**没有**背景 `<rect>`、没有 `graphite` / `sheen` 渐变或光照；唯一 `<rect>` 位于 `<defs><mask id="bt-gap">` 内，是遮罩白色底，不显示到画面（`dom-contract` 会剥离 `<defs>` 后断言无 `<rect>`）。
- 背景完全透明而非白色模拟：`<img>` 计算样式 `background-color` 为 `rgba(0, 0, 0, 0)`；测试在页面 Canvas 上绘制该图并读取透明度：四角 alpha 均为 0、主体不透明像素 > 200（实际通过），证明渲染结果带真正透明通道且非空图。
- SVG 自包含：仅使用标准命名空间 `xmlns="http://www.w3.org/2000/svg"`（不是网络请求），所有渐变、遮罩通过内部 `url(#...)` 引用；无 `<script>`、`<image>`、`href` / `xlink:href`、`@import`、远程字体或外链，没有任何网络请求。
- 缩小后不出现黑色方块（无底板）、白边（描边为深蓝 / 青铜 / 冰蓝 / 浅金有向轮廓，不是白色外发光）、锯齿与裁切（viewBox 留有安全边距，矢量在 100/125/150% 下清晰；28px 下边框与模块均未裁切）。

## 5. 不同主题与 DPI 的实际表现

通过临时用户目录与真实 Electron 主窗口（Electron 45.7.0，CDP `Emulation.setDeviceMetricsOverride`）实际验证，测试队伍为通用样例 1 椿 / 2 散华 / 3 守岸人，循环第 8 步选中：

| 场景 | 实测表现 |
| --- | --- |
| 1180×760 统一工作区 · 浅色（mist / `#f2f5fb`） | 28px 图标位于左上角 `#studio-nav`，透明背景露出顶栏底色；左 W 上部蓝色轮廓清晰，右 W 香槟金有青铜轮廓、不融底；闪电指针与双 W 间透明间隙清晰；仅占横向 28px，`WWAxis` 字标与队伍名「椿散守」间距正常，顶栏无溢出 |
| 1180×760 统一工作区 · 深色（midnight / `#0b0d16`） | 无黑块或深色圆角底板；左 W 上部为清晰蓝色，上下金 / 银光圈与闪电指针可辨；与深色顶栏及 `WWAxis` 字标层次正常，无溢出 |
| 1180×760 统一工作区 · 自定义浅色（`#fdf5ec`） | 图标加载、背景透明、28px，顶栏无溢出 / 不挤压队名 |
| 1180×760 统一工作区 · 自定义深色（`#1a1426`） | 图标加载、背景透明、28px，顶栏无溢出 / 不挤压队名 |
| 820×560 统一工作区 · 浅色 | 图标在最小窗口左上角完整可见，无裁切；`#studio-nav` / 队名不重叠，顶栏 `scrollWidth - clientWidth <= 1`；原有导航与顶栏按钮均可点击（既有 820 布局用例同时通过） |
| 1180×760 经典布局 · 浅色 | `.brand` 中透明图标与「鸣潮 可视化排轴器」文字对齐正常，图标位于左上角，顶栏无溢出 |
| 经典布局 · 英文界面 | `I18n.setLang('en')` 后图标仍为 28px 透明矢量并正常加载，顶栏无溢出 |
| 100% / 125% / 150% 显示缩放 | 两布局下 `deviceScaleFactor` 1 / 1.25 / 1.5 均加载成功、CSS 尺寸保持 28px、无溢出；矢量渲染不依赖位图放大 |
| 点击行为 | 点击左上角 `#studio-nav` 仍能展开导航并切换页面；`.brand` 图标保留 `pointer-events: none` 不阻挡顶栏；窗口 / 动作栏拖动区域规则未改 |

补充视觉检查：对实际 Electron 截图左上角做像素放大检查，确认浅色和深色下左 W 顶部、香槟金右 W、上下光圈与金色闪电均可区分，透明背景无残留方形块或白边。最终采用的 28px 在实际截图与 `brand-transparent-comparison.png` 中对照 26 / 30 / 32px 均更均衡。

## 6. 自动化测试结果

在本机仓库根目录串行执行；Electron 测试使用临时 `userData` / 临时轴目录，未触碰用户当前窗口或真实配置：

| 命令 | 结果 |
| --- | --- |
| `npm.cmd run lint` | 通过，退出码 0（0 error / 0 warning） |
| `npm.cmd run test:e2e:main`（含 `BRAND_SCREENSHOT_DIR=docs/1.1.0`） | **196 项通过 / 0 失败**，退出码 0；其中新增/扩展的左上角透明品牌图标检查全部通过（浅 / 深 / 自定义浅深、820×560、经典、英文、DPI 1/1.25/1.5 两布局、Canvas alpha、点击导航） |
| `npm.cmd run test:unit:contract` | **19 项通过 / 0 失败**（原 18 项 + 新增透明品牌图标静态契约 1 项） |
| `npm.cmd run test:unit:structure` | **7 项通过 / 0 失败** |
| `git diff --check` | 退出码 0（仅仓库既有 LF→CRLF 提示，无空白错误） |

测试结果说明：`main-window.test.js` 的 196 项包含工作区既有与其他 Agent 并发加入的用例；本专项新增/扩展的关键断言见交接上文和第 3 节。测试期间工作区有其他 Agent 并发修改设置页 / 托盘相关文件，曾在一次运行中出现无关的旧加载失败；待并发修改落盘后重跑，最终主窗口全量 196 项通过。本专项未删减原有断言或放宽任何门槛。

## 7. 截图位置

均位于 `docs/1.1.0/`（本轮新增，未覆盖其他 Agent 的截图）：

| 文件 | 实际尺寸 | 内容 |
| --- | --- | --- |
| `brand-transparent-light.png` | 1180×760 | 统一工作区、浅色主题（mist）、通用样例队伍「椿散守」、循环第 8 步选中、28px 透明图标 |
| `brand-transparent-dark.png` | 1180×760 | 统一工作区、深色主题（midnight）、同一状态 |
| `brand-transparent-820.png` | 820×560 | 最小窗口统一工作区、浅色主题 |
| `brand-transparent-classic.png` | 1180×760 | 经典布局、浅色主题 |
| `brand-transparent-comparison.png` | 960×593 | 实际 Electron / Chromium 1:1 像素对比：原版 `icon-64.png` 26px 与透明版 26 / 28 / 30 / 32px（✓ 为最终 28px），含浅色 / 深色面板及“原版 vs 优化版”实际顶栏组合 |

前四张由 `BRAND_SCREENSHOT_DIR=docs/1.1.0 npm.cmd run test:e2e:main` 在主窗口测试中通过 CDP `Page.captureScreenshot` 生成（精确 CSS 像素尺寸）；对比图由本次独立 Electron/Chromium 页面使用真实 `assets/brand/icon-64.png`、`assets/brand/logo-transparent.svg` 渲染后保存（临时脚本仅位于系统临时目录，不进入仓库）。

## 8. 未验证范围

- DPI 1.25 / 1.5 为 Electron CDP `Emulation.setDeviceMetricsOverride` 模拟，未在真实 125% / 150% 物理显示器及多屏混合 DPI 环境逐一手动验收；未测试 Windows 高对比度、强制颜色、色弱滤镜等特殊显示设置。
- 仅验证 Electron 45.7.0 / Chromium 渲染；未在 Chrome / Edge / Firefox 静态浏览器中单独截图验证该 SVG（SVG 仅使用标准渐变、路径与内部 mask，无外部资源）。
- 未重新验证、且本专项未改动：桌面 EXE 图标、Windows 快捷方式图标、`BrowserWindow` 图标、favicon、托盘图标与实际安装包；这些继续使用原有完整背景素材。
- 未验证真实游戏内悬浮窗（本专项未修改悬浮窗代码）及 H2 安装 / 升级流程。
- 图标在极低 DPI 或系统强制缩放非整数倍下的像素观感未逐一人工评定；28px 为当前 100% / 125% / 150% 模拟与截图中综合最佳。

## 9. 需要主 Agent 接入或复核的内容

1. 复核并验收新视觉：确认透明背景、左侧 W 顶部蓝色辨识度、右侧香槟金轮廓、光圈与闪电负空间、28px 尺寸在浅 / 深 / 自定义主题及中英文、两布局下的效果；若不满意可只调 `assets/brand/logo-transparent.svg`，无需改接入代码。
2. 将以下新增文件纳入后续候选提交：`assets/brand/logo-transparent.svg`、`docs/1.1.0/brand-transparent-{light,dark,820,classic,comparison}.png`、`docs/1.1.0/Brand-transparent-handoff.md`；并保留本轮对 `index.html`、`css/style.css`、`tests/e2e/main-window.test.js`、`tests/unit/dom-contract.test.js`、`文件架构.md` 的对应改动（注意与并发 Agent 对同一文件的修改共存）。
3. 在 `docs/1.1.0/README.md` 主进度 / 测试记录中登记本专项与最新主窗口测试数（本轮按边界未修改主进度清单）；如需重跑全套请与其他 Electron 测试串行，避免并发。
4. 确认 favicon / 桌面 EXE / 快捷方式 / `BrowserWindow` / 托盘图标仍指向原有完整背景版本（本轮未改）；如后续要把透明版用于托盘或窗口图标，请另行评估透明托盘在深浅任务栏上的对比并补实测。
5. 可选：在 H2 实际安装 / 升级后补看真实系统 100% / 125% / 150% 显示器下的左上角观感；本专项不涉及安装包逻辑。
