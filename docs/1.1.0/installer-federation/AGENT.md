# WWAxis 1.1.0 子 Agent 执行任务书 · 新联邦月夜站台

你负责将已确认的「新联邦月夜站台」接入 WWAxis 的 Windows x64 安装器。请直接在现有仓库完成安装器代码、构建配置接入、可执行的检查和交接记录。保留当前工作区中其他人的修改。主 Agent 将依据本任务书和实测证据验收。

**本轮只做开发与非打包验证。** 继续遵守用户的「暂不打包」要求。真实安装、升级和卸载留给另行授权的 H2。完成当前能做的工作后，明确报告剩余验证项。

## 1. 先确认基线

1. 从仓库根目录查看相关文件的 Git 状态和差异。检查 `package.json`、`package-lock.json`、`.github/workflows/release.yml` 和 `tools/package-source.mjs`。记录已有改动，避免整文件覆盖、重置、清理或顺手格式化。
2. 依次查看 [安装设置](setup.png)、[安装中](progress.png)、[安装完成](finish.png)，打开 [交互原型](index.html) 核对布局。三张截图是本轮视觉基准，原型中的路径、进度、页面切换和详情仅作演示。
3. 核对本机 `node_modules/app-builder-lib/templates/nsis/` 与 `node_modules/app-builder-lib/out/targets/nsis/NsisTarget.js`。任务书编写时锁文件和本地模板均为 `26.18.1`，若版本变化，以实际安装的源码复核扩展点。
4. 先确定目录、进度、完成三个页面分别由什么代码创建和驱动，列出关键差异后继续实现。交付要包含正式 NSIS 入口可达的改动。单独的网页、设计图或孤立脚本无法证明接入。

| 核对项 | 应保持的行为 |
| --- | --- |
| 应用身份 | `WWAxis`，`com.wutheringwavestool.axis`，当前版本 `1.1.0` |
| 安装版 | `dist:setup` 指向 NSIS，`oneClick: false`，允许选择目录，产物名 `WWAxis-${version}-setup.exe` |
| 便携版 | 默认 `dist` 仍构建 x64 portable，产物名 `WWAxis-${version}-portable.exe`，不加载安装器界面 |
| 发布与源码 | 发布工作流会同时构建 portable 和 nsis，源码包从 HEAD 生成。新增的必要文件应能由新检出目录复现，不能依赖本地缓存、忽略文件或未说明的前置命令 |

## 2. 按定稿还原

以下素材路径均相对本文件。保留参考图和原型原件，开发截图另存。无需重新绘制或联网获取素材。

| 区域 | 实施要求 |
| --- | --- |
| 窗口 | 以 1024×576 内容区为参考，按可用工作区与 DPI 等比适配。保留可拖动区域、可见的关闭入口、键盘操作和系统安全提示。原型底部的测试切页按钮不进入安装器 |
| 左上角 | [新联邦地区徽记](new-federation-emblem.png) 约 41×41，与两行标题整体垂直居中。第一行白色粗体「鸣潮4.0」约 22px，第二行浅蓝色 `WUTHERING WAVES` 约 10px Arial 粗体，左对齐、间距约 5px。保留双语组合 |
| 背景 | 仅使用 [细化版底图](federation-skyrail-v2.png)，居中等比填充。保留金色弯月、流星、双节薄荷色列车、桥拱和穹顶。星点已在底图中，宽度 50% 至 60% 处渐变过渡到深蓝操作区 |
| 人物 | 从左到右依次为今汐、卡提希娅、爱弥斯、心。按下方素材表使用 64×72 透明原图，基准显示 128×144，最近邻放大。保留四种定稿表情、动作和比例。人物组左距 3.7%、宽约 52%、底距 8.9%，脚底约在画面高度 90%，衔接阶梯状像素阴影 |
| 右侧 | 操作区左边界约 60.8%，右距 5.2%。使用 `assets/brand/logo-transparent.svg` 的品牌图形和 WWAxis 字标。版本从构建元数据读取，独立于左上角游戏版本。主按钮和三段状态指示沿用截图中的青色高亮 |

允许将背景、徽记、人物与阴影预合成为安装器专用静态图片。保留源文件和可复现的生成方式。路径、复选框、按钮、状态、错误和可翻译文字必须由真实控件或原生绘制逻辑呈现。排除整页截图、旧背景、放大参考图及浏览器原型。避免将安装器素材放进应用的 `assets/**/*` 通配范围。徽记来源见 [Wuthering Waves Wiki](https://wutheringwaves.wiki.gg/wiki/File:New_Federation_Emblem.png)，交接时保留来源和分发授权待核对说明。

## 3. 实现路径与关键风险

- **接入方式**　优先复用 electron-builder 的 NSIS 流程及原生控件。新增脚本和必要资源集中放在项目内安装器专用目录，例如 `build/installer/`。按需最小修改 `build.nsis`，保持版本号、锁文件与无关配置不变。禁止修改 `node_modules`、额外启动 Electron、依赖运行时联网或引入来源不明的插件。
- **目录页**　查看 `assistedInstaller.nsh`。当前模板已插入 `MUI_PAGE_DIRECTORY` 与 `MUI_PAGE_INSTFILES`。确认自定义页不会叠加出第二个选择目录或进度页面。保留安装范围、许可、升级跳页与目录规范化逻辑。核实最终写入的 `$INSTDIR` 与用户确认路径相符，不重复追加 WWAxis。
- **快捷方式**　检查 `installSection.nsh` 与 `include/installer.nsh`。现有 `addDesktopLink` 先于 `customInstall` 执行，需在创建前让复选框选择生效，兼顾 `isNoDesktopShortcut` 和 `keepShortcuts`。不能靠安装完再删除用户已有快捷方式模拟取消勾选。
- **进度与完成**　跟随 NSIS 真实安装事件。优先保留原生进度和日志机制。接管 `customFinishPage` 时复核默认 `StartApp`、普通用户权限、启动目标、更新参数与静默启动分支。若使用完整自定义脚本，检查 `NsisTarget.js` 的卸载器生成和签名分支并记录影响。
- **可行性取舍**　精确视觉与安装可靠性冲突时，保留原生安装功能并尽量贴近设计。在交接中逐项说明限制、采取的方案和截图差异。不要通过隐藏错误、跳过安装步骤或定时器模拟成功来达成视觉效果。

## 4. 三页验收标准

| 页面 | 用户操作和结果 |
| --- | --- |
| 安装设置 | 读取真实默认目录，支持手输和浏览。取消浏览后保留原值。处理中文、空格、长路径、无效盘符、权限不足、空间不足。明确显示最终目标与错误。首次安装可勾选或取消桌面快捷方式，防止连续点击重复启动 |
| 安装中 | 高亮当前阶段，显示实际进度或可确认的阶段。详情可展开、收起并查看真实记录。长路径不撑破布局。不要写死原型的 68% 或固定文件名。按原生能力处理关闭、中止和失败，失败不得进入成功页 |
| 安装完成 | 仅在成功后显示。普通交互安装勾选「完成后启动 WWAxis」才启动一次，取消勾选仅退出安装器。保留静默安装、更新与强制启动的既有语义 |

必要的许可、安装范围选择与 UAC 提示可以保留在三页主流程之外。中英文界面均需可操作，检查 Tab 顺序、Enter、Esc、焦点提示、关闭行为和高对比度。应用本体、悬浮窗、角色库、用户设置与轴数据保持原状。

## 5. 本轮验证与权限边界

1. **允许执行**　静态检查、非打包单测、无安装副作用的原生预览。至少提供一项可重复执行的安装器专项检查，覆盖配置入口、素材可达性、页面顺序或关键分支。运行 `npm.cmd run lint`、`npm.cmd run test:unit:contract`、`git diff --check -- . ':(exclude)examples/axes/**'`。单独检查新增文件，Git 差异检查不会覆盖未跟踪文件。通用 lint 和 DOM 测试无法独立证明 NSIS 正常运行。
2. **视觉复核**　尽可能覆盖 100%、125%、150% 缩放及 1366×768 小屏。核对徽记与英文副标题、人物脚底、文字截断、焦点和操作区。记录截图来源与实际尺寸。仅能运行浏览器时标为浏览器预览，未能运行的原生检查列为待测。
3. **本轮暂缓**　不运行 `dist`、`dist:setup`、`dist:source` 或其他实际打包、安装、升级、卸载命令。不覆盖用户安装版本，不触碰个人存档、`examples/axes/` 和正在运行的主程序。不得改许可证、发布工作流、主进度清单，不提交、不推送、不打标签、不发布。若需要 Electron 回归，使用隔离数据并串行运行。
4. **另行授权后的 H2**　在隔离 Windows 环境使用模拟数据验证全新安装、中文及空格路径、快捷方式两种选择、取消与错误、重装、1.0.3 升级、静默更新、启动权限、卸载和回退。复核便携版与源码包兼容性。本轮只交付这部分测试计划。

## 6. 交接给主 Agent

请新增 `docs/1.1.0/Installer-federation-handoff.md`，新增实测截图放在 `docs/1.1.0/installer-federation/verification/`。不要覆盖三张设计基准图。交接中写清以下内容。

- 逐文件改动、与已有工作的边界、配置入口、页面与事件调用关系、新增依赖及素材来源。
- 三页分别列出已实现、已验证、未验证与视觉差异。附可核对的截图或日志、执行命令、退出码、环境和失败原因。没有原生截图时说明具体障碍。
- 记录新增资源大小。真实安装包体积、升级与卸载结果须以实际构建和实测为准。
- 给出 H2 测试步骤和按文件回退办法，说明如何保留其他 Agent 的改动。最后用简短中文总结已完成事项、剩余风险与需要主 Agent 复核的内容。

## 定稿角色素材

用户最终选定保留四种表情的 [四人合照](party.png)。请直接复用对应的透明单人原图，保持合照里的头身比、表情、动作和配色。放大图用来检查像素细节。

![今汐、卡提希娅、爱弥斯、心的定稿合照](party.png)

| 从左到右 | 透明原图 · 64×72 | 六倍参考图 · 384×432 |
| --- | --- | --- |
| 今汐 | [jinhsi.png](jinhsi.png) | [查看放大图](jinhsi-preview.png) |
| 卡提希娅 | [cartethyia.png](cartethyia.png) | [查看放大图](cartethyia-preview.png) |
| 爱弥斯 | [aemeath.png](aemeath.png) | [查看放大图](aemeath-preview.png) |
| 心 | [xin.png](xin.png) | [查看放大图](xin-preview.png) |

如需恢复丢失的图片，可在本目录运行 `node draw.cjs`。该命令会同时覆盖四张单人原图、四张放大图和合照。不要把网络参考图或完整角色立绘加入安装包。

造型参考来自[今汐](https://wutheringwaves.wiki.gg/wiki/Jinhsi/Gallery)、[卡提希娅](https://wutheringwaves.wiki.gg/wiki/Cartethyia/Gallery)、[爱弥斯](https://wutheringwaves.wiki.gg/wiki/Aemeath/Gallery)、[心](https://wutheringwaves.wiki.gg/wiki/Hsin/Gallery)的角色资料及项目头像。环境参考来自[新联邦专题](https://new-federation.kurogames-global.com/?lang=en)和[布法罗山脉资料](https://wutheringwaves.wiki.gg/wiki/Sierra_Buffalo)。此设计为 WWAxis 非官方工具的视觉方案。


## 月夜站台背景生成记录

使用内置 ImageGen 生成初版，再以 `federation-skyrail.png` 为编辑输入生成 `federation-skyrail-v2.png`。交接时直接使用细化版 PNG。

<details>
<summary>查看细化版提示词</summary>

```text
Refine this exact 16:9 background asset into beautiful, carefully hand-crafted retro JRPG pixel art at a FINER resolution, as if redrawn on a 512 x 288 grid. Preserve the asymmetric layout and dreamy navy, pink, periwinkle, mint palette. The image is an empty scenery layer, no UI, no text, no people.
Redraw the left-hand scene with square pixels about 1/3 the current size, pronounced stepped edges, tidy ink-blue outlines and rich but restrained color clusters, matching finely pixelled anime chibi sprites. Make the mint-and-ivory sky train a charming little two-car elevated train rounding the same bend, with detailed small amber window lights, door frames, headlamps, windshield reflections and a tiny gold star on its nose. Keep it at mid-height. Articulate the viaduct with a few fine lights, rails and support trusses. Layer silhouettes of the canyon town into the distance, with a sparkling aqua observatory dome and slim beacon tower, clusters of warm tiny windows. Refine the golden crescent, a little smaller with a few pale gold pixel facets; replace chunky plus signs with delicate four-point pixel stars, a single fine shooting star and a sprinkling of tiny pinpoints. Give the lavender pink clouds softly rounded, stepped silhouettes with pearly peach rim lights. High craft, cozy sense of wonder. No painterly blurring or excessive noise.
Preserve the dark top left corner for a future label and the entire quiet dark navy negative space on the RIGHT 43 percent. Keep the area from y=66% down to y=85% dark and calm for future sprites. Keep the flat empty indigo station deck along the bottom 15 percent, with subtle tile seams, and replace the harsh mint strip with very subtle dim blue edges. No foreground props or railings. No frames, letters, logos or characters.
```

</details>

<details>
<summary>查看初版提示词</summary>

```text
Use case: stylized-concept. Create a new 16:9 landscape, edge-to-edge BACKGROUND ASSET ONLY, for a cozy retro pixel art desktop installer. NO user interface, NO text, NO letters, NO typography, NO characters. Reimagine a futuristic new federation canyon town as a charming moonlit sky-rail stop for a party of super deformed chibi sprites.

Art direction: genuine low resolution side-view JRPG pixel art with clean, visibly LARGE square pixels in the style of a hand-authored 320 x 180 pixel tile set magnified by nearest neighbor. Cute, toy-like and dreamy. Big clusters, stepped curves, flat fills, one dark indigo pixel outlines, two or three shade ramps only, limited sweet palette of midnight blue, cornflower, periwinkle, lavender lilac, pale rose and mint light. No high-detail cinematic art, no thin realistic lines, no painterly brushwork, no noise, no lens flare, no gradients within objects, no blur. It must feel like it belongs with 64px tall chibi sprites. The silhouettes must read clearly even at a tiny thumbnail.

Composition is essential. On the LEFT HALF alone, place a single small whimsical short mint-and-cream futuristic hover tram showing its rounded front and side with midnight blue windshield, three warm square amber windows, little cyan stripe and pixel headlights, traveling on a curved elevated track above a fantastical town. Place the charming tram centered around x 26% y 46% spanning about 19% of the whole canvas. The track sweeps from the left edge to the center horizon, elevated against a few simplified toy-like indigo mesas, distant moonbase spires and one little observatory with a glowing aqua dome, a few tiny peach lights. A single luminous large butter-yellow crescent moon floats at x 32% y 20%, framed by a few stepped candy lavender and blush pink clouds and sparse four-point mint and ivory pixel stars. A gentle dusky blue-purple sky over that landscape, with a thin band of warm pink at the left horizon. Upper-left corner stays dark for a label.
The RIGHT 43 percent is an unbroken very dark navy blue quiet area for text to be overlaid later; the landscape naturally fades to deep midnight navy before reaching there. No bright features on the right, no panels, no visible border or hard divide. Bottom-left quadrant y 66–84% must be simple dark periwinkle silhouettes with very little detail, to provide contrast for sprites added later.
Foreground: a simple straight horizontal low station deck made of a few wide, chunky dark blue metal tiles with thin muted mint edge lights across the lowest 15% of the image, viewed side-on. Its top surface starts at y=85% height so future figures stand at y=90%. Completely empty, no foreground props, nobody on the platform. No signage or lettering, no people anywhere, no game UI, no watermark, no framing or ornamental border. 16:9.
```

</details>
