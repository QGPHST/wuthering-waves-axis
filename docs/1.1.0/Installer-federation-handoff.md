# WWAxis 1.1.0 · 新联邦月夜站台安装器交接（H1）

> 范围：本轮只做开发与非打包验证；未运行 `dist` / `dist:setup` / `dist:source`，未做真实安装、升级、卸载。
> 验证分层说明：**浏览器原型**（`installer-federation/index.html`，仅作视觉/交互参考，未接入安装器）；
> **原生安装器预览**（`build/installer/preview.nsi` 编译出的 NSIS 程序，复用正式页面函数与素材，但安装节只做 `DetailPrint` + 模拟进度 + `Sleep`，不写文件/快捷方式/注册表）；
> **真实安装测试**（未执行，留给 H2）。

## 主 Agent 视觉复核

界面复核通过，实际安装与升级仍待 H2。以 `setup.png`、`progress.png`、`finish.png` 对照布局，以新版四人图为准。保留原角色像素、站位、脚底基线和原型文件。旧截图仍在 `verification/`，复核后的 NSIS 原生窗口另存于 `verification/review/`。

| 语言 | 安装设置 | 安装中 | 完成 | 小窗口 |
| --- | --- | --- | --- | --- |
| 中文 | [设置](installer-federation/verification/review/zh-setup.png) | [进度](installer-federation/verification/review/zh-progress.png) | [完成](installer-federation/verification/review/zh-finish.png) | [80% 进度](installer-federation/verification/review/zh-progress-80.png) |
| English | [Setup](installer-federation/verification/review/en-setup.png) | [Installing](installer-federation/verification/review/en-progress.png) | [Finish](installer-federation/verification/review/en-finish.png) | [50% 路径报错](installer-federation/verification/review/en-error-50.png) |

- 修正把设计稿像素误当磅值的问题。中文用微软雅黑 UI，英文用 Segoe UI，路径、版本和百分比用 Consolas。统一标题、步骤和按钮对齐，缩窄时采用简短英文步骤名。重新匹配 WWAxis 斜体字重、右侧辉光和按钮切角底色。
- 进度条按 40 段裁剪，保留真实位置与日志。三页的主按钮都用运行时绘制的本地化文字与同一套渐变斜角底图。复选框仍使用系统白框，文字改为浅色。
- 修正带引号的目录末字被删、错误态残留旧路径的问题。只有实际目标与输入有差异时才显示目标提示。小窗口下错误文字可换行。
- `npm run test:installer` 79/79，`npm run lint` 通过。中英文预览和使用占位载荷的 electron-builder 安装、卸载模板均通过 `-WX` 编译。预览通过原生控件消息实测中文 100% / 80%、英文 100% / 50% 三页流程，包括切换快捷方式、错误恢复、详情开关、取消启动和完成退出。缩放档位通过 `PREVIEW_SCALE` 指定，宿主系统为 125% 缩放。预览的模拟进度会随 NSIS 执行位置变化。
- 同期全项目 `test:unit:contract` 15/19。四项失败涉及 `js/update-data.js` 的页面加载、初始化、`Storage.prototype` 契约和 `update-data:*` 的 preload 接入。由更新模块集成时复核，本次未修改相关文件。未执行正式打包、安装、升级、卸载或发布。

## 1. 实际完成内容

- 新增安装器专用目录 `build/installer/`：
  - `installer.nsh`：通过 `package.json -> build.nsis.include = "installer/installer.nsh"` 接入 electron-builder 26.18.1 NSIS 流程，实现三页「安装设置 → 安装中 → 安装完成」。
  - `preview.nsi`：无安装副作用的原生预览入口（可选中/英文、可选启用真实 StdUtils 定时器）。
  - `assets/`：`tools/build-installer-art.cjs` 从定稿素材离线生成的 3 张 1024×576 背景（setup/progress/finish）与 11 张 50%–100%（步长 5%）按钮位图。
- 人物形象已按用户提供的新角色图替换：站位顺序按 `新4区.png` 从左到右仍为 **今汐、卡提希娅、爱弥斯、心**；四人脚底统一对齐 y=526。今汐/卡提希娅/爱弥斯为 64×72 原图（显示 128×144），新「心」为 64×80 原图（显示 128×160，狐耳更高，底部对齐）。四张新角色拆分预览图按 6× 最近邻无损还原为原图尺寸（块一致性检查 0 异常），并同步替换 `party.png` 与 `*-preview.png`。
- 安装设置页：真实读取默认目录、手输 + 浏览（取消保留原值）、规范化（去空格/引号、`/`→`\`、非法字符、盘符、长度 ≤240、末尾追加 `\WWAxis` 且不重复）、写入权限检测、磁盘空间检测（安装节大小 + 32 MB 余量）、明确显示最终目标与错误、桌面快捷方式复选框、防重复点击。
- 安装中页：复用原生 `MUI_PAGE_INSTFILES` 的进度条（1004）/状态行（1006）/详情列表（1016）/取消与中止机制；重排并深色重绘；标题行右侧百分比由定时回调读取原生进度条位置（`PBM_GETPOS` / 量程 0..30000）换算；详情列表默认收起，点击青色「查看详情/收起详情」切换（原生自动复选框 + 定时回调同步显隐与文案）；恢复 `SetDetailsPrint both` 并追加真实阶段记录，使详情显示 NSIS/Nsis7z 真实安装记录；安装成功后由 `AutoCloseWindow true` 自动进入完成页，失败/中止停留并显示原生错误。
- 安装完成页：自定义 `customFinishPage` 接管；仅在成功后显示；「完成后启动 WWAxis」勾选才启动一次，取消仅退出；保留 `--updated`、`ExecShellAsUser`（非提权用户上下文启动）、`HIDE_RUN_AFTER_FINISH` 语义；完成页显示后 400 ms 内忽略队列点击/回车，避免进度页解压期间排队的点击误触退出。
- 保留模板逻辑：升级跳页（`isUpdated`）、静默安装（不显示页面，`$fedNoDesktopShortcut` 为空时按默认创建快捷方式）、卸载（`BUILD_UNINSTALLER` 下本脚本整体跳过）、用户数据保护、安装范围（`customInstallmode` 让模板安装范围页按 `initMultiUser` 已确定范围直接跳过；per-machine 且非管理员时沿用该页原有 UAC 提权逻辑；提权内层实例由 `customInit` 设为 per-all-users）、目录规范化（目录页已通过 `!undef allowToChangeInstallationDirectory` 省略，规范化移入 `customInit` 用模板 `StrContains` 规则执行）、快捷方式（`_isNoDesktopShortcut` 覆盖在 `addDesktopLink` 之前生效，不删除用户已有快捷方式，保留 `keepShortcuts` 机制）。
- 新增专项静态检查 `tools/check-installer.mjs`（`npm run test:installer`）与素材生成脚本 `tools/build-installer-art.cjs`（`npm run installer:art`）。
- 未修改：主程序 UI、悬浮窗、角色技能素材、`examples/axes/`、个人存档、许可证、发布工作流、主进度清单、`node_modules`、版本号（保持 1.1.0）、锁文件。

## 2. 新增及修改文件清单

| 文件 | 类型 | 说明 |
| --- | --- | --- |
| `build/installer/installer.nsh` | 新增 | 安装器全部自定义界面、校验、页面钩子与安全约束 |
| `build/installer/preview.nsi` | 新增 | 原生预览脚本（无安装副作用） |
| `build/installer/assets/bg-setup.bmp`、`bg-progress.bmp`、`bg-finish.bmp` | 新增 | 1024×576 24-bit 背景（各 1,769,526 B） |
| `build/installer/assets/btn-050.bmp` … `btn-100.bmp` | 新增 | 11 档按钮位图，349×53 等比缩放（共 359,586 B） |
| `docs/1.1.0/installer-federation/jinhsi.png`、`cartethyia.png`、`aemeath.png`（64×72）、`xin.png`（64×80） | 替换 | 用户提供的新角色原图（由 6× 预览图最近邻还原） |
| `docs/1.1.0/installer-federation/jinhsi-preview.png`、`cartethyia-preview.png`、`aemeath-preview.png`、`xin-preview.png`、`party.png` | 替换 | 用户提供的新角色拆分预览图与合照（顺序基准） |
| `tools/build-installer-art.cjs` | 新增/修改 | 素材生成（Electron 隐藏窗口 + canvas）；支持按原图高度 2× 绘制并统一脚底基线 |
| `tools/check-installer.mjs` | 新增 | 安装器专项静态检查 |
| `docs/1.1.0/installer-federation/verification/*.png` | 新增 | 原生预览实测截图（中/英文 + 校验错误态） |
| `docs/1.1.0/Installer-federation-handoff.md` | 新增 | 本交接文档 |
| `package.json` | 修改 | 仅新增：`build.nsis.include`、`scripts.installer:art`、`scripts.test:installer`；版本/产物名/其他配置未动 |

> 前序其他 Agent 的改动（角色技能、警告逻辑、图标等）保持原样，未触碰。

## 3. 安装器实现原理与接入方式

- 接入：electron-builder `NsisTarget.computeCommonInstallerScriptHeader()` 先写入 `StdUtils.nsh`、flags 宏、语言、消息 LangString、插件目录，再 `!include` 自定义 `installer.nsh`（位于 `build/installer/`，即 `buildResourcesDir/installer/`），随后才拼接模板 `installer.nsi`。因此本脚本在模板解析前生效，只能用「在模板后续展开的钩子宏」或对 -D 标志做 `!undef`，不能在自定义脚本内引用模板稍后才定义的变量/宏（例如 `$installMode`、`${APP_EXECUTABLE_FILENAME}` 均未直接引用；改为在钩子展开时使用或使用 `-D` 已定义的 `${APP_FILENAME}`）。
- 页面与事件关系：
  - `.onInit`：模板 `initMultiUser` 确定范围 → `customInit` 记录 `$fedInstallAll`；UAC 内层实例设 per-all-users；按模板 `instFilesPre` 同规则用 `StrContains` 补全 `\WWAxis`。
  - 模板安装范围页：`customInstallmode` 按 `$installMode` 设置 `$isForceMachineInstall`/`$isForceCurrentInstall`，走该页原有分支（含 per-machine 非管理员的 `UAC_RunElevated`）并 `Abort`，不显示页面。
  - 模板目录页：`installer.nsh` 中 `!undef allowToChangeInstallationDirectory` 使其不被插入（`customPageAfterChangeDir` 仍会插入自定义页，不受该 ifdef 影响）。
  - 自定义「安装设置」页：`Page custom FedSetupCreate FedSetupLeave`。`isUpdated` 时跳过；提权内层实例若存在 `$TEMP\wwaxis-fed-setup.tmp`（由 `FedElevate` 写入，作为安全网）则读取路径/快捷方式选择并跳过；`FedSetupLeave` 校验通过后写 `$INSTDIR`、`$fedNoDesktopShortcut`，必要时调用 `FedElevate`，失败留在本页显示错误并刷新按钮文字层。
  - 安装中页：`customPageAfterChangeDir` 同时为随后插入的 `MUI_PAGE_INSTFILES` 定义 `MUI_PAGE_CUSTOMFUNCTION_SHOW FedInstShow` / `LEAVE FedInstLeave`。`FedInstShow` 找到内层 `#32770`，重排原生 1004/1006/1016、隐藏原生 1027、创建标题/百分比/详情开关（`BS_AUTOCHECKBOX|BS_CENTER|BS_VCENTER`，id 4002）与公共装饰，最后创建背景并启动 `StdUtils.TimerCreate` 定时回调 `FedInstTick`。`FedInstLeave` 销毁定时器。`AutoCloseWindow true` 使成功时自动进入下一页，中止/失败停留本页。
  - 安装节内：`customUnInstallCheck` 在模板 `handleUninstallResult`（`SHELL_CONTEXT` 分支）中执行 `SetDetailsPrint both` 并原样保留模板错误处理逻辑，随后 Nsis7z 解压与后续 `DetailPrint` 都会进入原生详情列表；`customFiles_x64` 记录「应用文件写入完成」；`customInstall` 记录启动目标、安装目录与桌面快捷方式实际状态。
  - 安装完成页：`customFinishPage` → `Page custom FedFinishCreate FedFinishLeave`；`FedFinishLeave` 读取复选框并只启动一次，`isUpdated` 传 `--updated`；`AutoCloseWindow true` 使点击完成按钮后自动关闭。
- 快捷方式：覆盖模板 `_isNoDesktopShortcut` 宏：先判断参数 `no-desktop-shortcut`，再判断 `$fedNoDesktopShortcut == "1"`；`addDesktopLink` 在创建前调用该判断，因此取消勾选时不会创建，也不会删除用户已有快捷方式。
- 定时回调安全约束：实测 NSIS 安装节运行在独立安装线程，而插件回调（StdUtils 定时器）运行在 UI 线程，两者共享 `$0-$9/$R0-$R9` 寄存器与 NSIS 栈（探针中回调写 `$0/$R0` 会破坏安装循环计数）。因此 `FedInstTick` 只使用内置指令（`SendMessage`/`ShowWindow`/`IntOp`/`StrCpy`/`StrCmp`/`IntCmp`/`Goto`/`Return`）与本脚本私有全局变量，不使用寄存器、栈、LogicLib、`Call`、`System::Call` 或 `DetailPrint`；专项检查对此有断言。实测在 300 次循环安装节中回调多次触发后，安装线程寄存器与栈保持完好（`final0=300 finalR0=111`）。

## 4. 新增依赖及资源体积

- npm 依赖：无新增（未改 `package-lock.json`）。
- 二进制/插件：无新增；仅使用 electron-builder 模板已引入的 `StdUtils` 插件与 NSIS 自带 `System`、`uxtheme`、`nsDialogs` 等，未引入来源不明插件。
- 安装器素材：`build/installer/assets/` 共 14 个 BMP，**5,668,164 字节（约 5.41 MB）**：
  - 背景 3 × 1,769,526 B = 5,308,578 B
  - 按钮 11 张共 359,586 B（14,310 – 55,598 B）
- 未压缩预览 exe：约 1.83 MB（中/英文预览各一份，位于临时目录，不进入仓库）。
- 真实安装包体积变化须以 H2 实际 `dist:setup` 结果为准（BMP 会被 NSIS 压缩）。
- 素材来源：`docs/1.1.0/installer-federation/` 下 `federation-skyrail-v2.png`（细化版底图）、`new-federation-emblem.png`、`assets/brand/logo-transparent.svg`，以及用户本轮提供的新角色图：`新4区.png`（站位顺序：今汐、卡提希娅、爱弥斯、心）与四张拆分预览（`jinhsi-preview-v2.png`、`cartethyia-preview-v6.png`、`aemeath-preview-v7.png`、`xin-preview-v6.png`）。拆分预览均为 6× 最近邻放大（384×432 / 384×480），已无损还原为 64×72 / 64×80 原图存入 `jinhsi.png`、`cartethyia.png`、`aemeath.png`、`xin.png`，并按 2× 最近邻绘制（未重绘、未改变表情/动作/比例）；角色在安装器中统一脚底对齐。徽记来源见 `AGENT.md` 所注 Wuthering Waves Wiki，**分发授权待核对**。

## 5. 子 Agent 首轮测试与截图（复核前）

环境：Windows（`2560×1440` 物理分辨率、系统缩放 125% → 逻辑工作区 `2048×1104`）；`makensis` 为 electron-builder 缓存 `nsis-3.0.4.1`；模板为 `node_modules/app-builder-lib` 26.18.1；所有编译均带 `-WX -INPUTCHARSET UTF8`（警告即错误）。临时探针与输出位于系统临时目录，不在仓库内。

| 测试 | 命令（要点） | 结果 |
| --- | --- | --- |
| 安装器专项检查 | `npm.cmd run test:installer`（`node tools/check-installer.mjs`） | 见第 11 节实际输出；退出码 0 |
| 中文原生预览编译 | `makensis -WX -INPUTCHARSET UTF8 /DPREVIEW_EN=0 /DPREVIEW_OUT=<tmp>\preview-zh.exe /DPREVIEW_STDUTILS_DIR=<electron-builder nsis-resources 插件目录> build/installer/preview.nsi` | 通过，0 警告，退出码 0 |
| 英文原生预览编译 | 同上 `/DPREVIEW_EN=1` → `preview-en.exe` | 通过，0 警告，退出码 0 |
| 真实模板集成编译（安装器） | 临时脚本按 `NsisTarget` 方式组装 sharedHeader（StdUtils、flags、addLangs、LangString、自定义 include）+ 模板 `installer.nsi`，以 stdin + cwd=templates 目录编译（dummy `APP_64` 7z、dummy uninstaller、`allowToChangeInstallationDirectory`、`MULTIUSER_INSTALLMODE_ALLOW_ELEVATION`、`INSTALL_MODE_PER_ALL_USERS_REQUIRED` 等与 package.json 等价的 defines） | 通过，0 警告，`Install: 4 pages, 1 section`，退出码 0（未生成正式安装包，仅编译验证钩子/宏展开） |
| 真实模板集成编译（卸载器） | 同上加 `BUILD_UNINSTALLER` | 通过，0 警告，`Uninstall: 4 pages`，退出码 0 |
| 预览全流程（中文） | 启动 `preview-zh.exe` → 点击「立即安装」→ 进度页 → 展开/收起详情 → 自动进入完成页 → 点击「完成」 | 通过：进度页出现，`60%/62%` 随原生进度条位置变化；点击详情按钮后 ≤1.8s 列表展开且文字变为「收起详情」，再次点击恢复「查看详情」并收起；Section 结束后自动进入完成页；点击完成后进程退出 |
| 预览全流程（英文） | `preview-en.exe` 同上 | 通过：三页英文文案（Install Location / Change Path / Create desktop shortcut / Install Now / Installing / View details / Installation Complete / Launch WWAxis after finishing / Finish）均正确 |
| 路径校验（中文预览） | 用脚本向路径输入框发送 `WM_SETTEXT` 后点击「立即安装」 | 空值 →「请输入安装位置」；`C:\bad<path>` →「路径包含无效字符…」；`Z:\Games` →「盘符无效或不存在：Z:」；`C:\Windows\System32\WWAxis` →「没有写入权限：请选择其他位置或使用管理员身份运行」；`%LOCALAPPDATA%\Programs\wwaxis 测试` → 提示「最终安装位置：…\wwaxis 测试\WWAxis」并可进入进度页（中文+空格、自动追加且不重复追加）。错误后按钮文字层已修复为仍显示「立即安装」 |
| 定时回调寄存器安全探针 | 300 次循环安装节 + 纯内置指令回调（模拟 `FedInstTick`） | `final0=300 finalR0=111`，寄存器/栈未受污染 |
| 真实 `Nsis7z::Extract` 行为探针 | 用 1200 文件 7z 测试：默认/`SetDetailsPrint none`/`SetDetailsPrint both` 对比 | 模板默认 `SetDetailsPrint none` 时详情列表为空；`both` 时 Nsis7z 与 `DetailPrint` 产生真实记录；`Extract` 只更新原生进度条，不覆盖状态行 |
| 自动前进/失败探针 | 普通 NSIS `Page instfiles` + 自定义页 / `AutoCloseWindow true` + `Abort` | 无 `AutoCloseWindow` 时停留进度页；`AutoCloseWindow true` 成功自动进入下一页、失败停留显示错误（不进入成功页） |
| 真实安装 / 升级 / 卸载 / 静默 | — | **未执行**（按边界要求，留给 H2） |

截图（均为**原生安装器预览**，不是真实安装；CopyFromScreen 物理像素 `1288×756`，对应 1024×576 逻辑内容区在 125% 系统缩放下的显示；已使用新角色图重新生成素材并重新截图）：

- `docs/1.1.0/installer-federation/verification/zh-setup-125dpi-1288x756.png`：中文安装设置页（默认路径、最终位置提示、青色主按钮、步骤高亮）。
- `.../zh-setup-validation-error-125dpi-1288x756.png`：中文校验错误态（无写入权限，停留在设置页，按钮文字正常）。
- `.../zh-progress-details-open-125dpi-1288x756.png`：中文安装中页（标题+真实百分比、原生进度条、深色信息行、展开的详情列表与真实记录、青色「收起详情」）。
- `.../zh-finish-125dpi-1288x756.png`：中文安装完成页（完成高亮、启动复选框、青色「完成」）。
- `.../en-setup-125dpi-1288x756.png`、`en-progress-details-open-125dpi-1288x756.png`、`en-finish-125dpi-1288x756.png`：英文三页。
- 说明：未归档浏览器原型截图（本轮视觉验收以原生预览为准；原型仅用于对照布局）。

## 6. 与设计稿的差异及原因

| 项 | 设计稿 / 原型 | 实际实现 | 原因 |
| --- | --- | --- | --- |
| 进度条 | 蓝青渐变分段细条 | 青色分段条与深蓝底 | 对原生进度控件设置区域裁剪，保留 NSIS 进度数据 |
| 进度百分比刷新 | 原型静态 68% | 读取原生进度条位置换算，定时回调约 1.5s 一次（StdUtils 回调节奏） | 实测 NSIS 插件回调在安装线程运行时存在共享寄存器/栈风险，故只做只读纯内置轮询；无法做到每帧刷新 |
| 详情开关 | 渐变斜角按钮 | 同款按钮，展开后显示原生日志 | 以 BS_PUSHLIKE 和 BS_BITMAP 呈现真实切换状态，由定时器同步文字、位图与列表 |
| 详情内容 | 原型单行「预览路径」 | NSIS/Nsis7z 真实记录（输出目录、抽取、阶段文字、安装完成/快捷方式状态等） | 验收要求查看真实记录；由 `SetDetailsPrint both` 与 `customFiles_x64`/`customInstall` 记录产生 |
| 设置页/完成页主按钮 | CSS 渐变与斜角 | 11 档底图加运行时本地化文字 | 按钮本身保留文本，去除上层标签 |
| 人物 | 新角色图（`新4区.png`）四人底对齐，心狐耳更高 | 今汐/卡提希娅/爱弥斯 64×72 → 128×144，心 64×80 → 128×160，四人脚底统一 y=526，2× 最近邻；阴影基线一致 | 新「心」原图高度为 80px，若强行压入 128×144 会破坏像素比例；按原图比例绘制并底对齐，与 `新4区.png` 站位/脚底一致 |
| 设置/完成页复选框 | 青色方框 | 原生白色方框和浅色文字 | 保留系统勾选行为，关闭该控件的主题着色以确保深色背景对比度 |
| 文字截断 | 单行/不截断 | 长默认路径在输入框内滚动显示；「最终安装位置」超长时以省略号截断；错误信息可换行 | 控件宽度固定 349px；完整值仍写入 `$INSTDIR` 并用于安装 |
| 字体 | Arial、Consolas、微软雅黑 UI | WWAxis 采用 Arial Black 斜体，中文微软雅黑 UI，英文 Segoe UI，路径、版本和百分比用 Consolas | 按逻辑像素换算，系统字体渲染受 DPI 影响 |
| 错误文案颜色 | 原型无错误态 | 浅红 `#FF9D9D`（原 BGR 写反已修正为 RGB 语义） | 设计稿未定义；选择与深蓝底对比明显的提示色 |
| DPI | 浏览器任意缩放 | NSIS 3.0.4.1 为 DPI 无关：布局按工作区逻辑像素计算 5% 档位缩放（50%–100%）并居中，系统再按 DPI 缩放窗口 | NSIS 原生限制；本机 125% 系统缩放下验证 |
| 窗口 | 无标题栏概念 | 保留系统标题栏与关闭按钮；外层 MUI 控件（上一步/下一步/取消/头部）隐藏 | 保留可拖动、关闭与系统安全提示 |
| 完成页勾选框文字/按钮 | 原型「完成后启动 WWAxis」+「完成」 | 一致；`runAfterFinish:false` 时按模板 `HIDE_RUN_AFTER_FINISH` 不显示勾选框 | 兼容模板配置 |

## 7. 未验证范围和遗留问题

未验证（需 H2 或后续授权）：
- 真实 `dist:setup` 打包、全新安装、中文/空格/长路径真实写入、桌面快捷方式两种选择的实际结果、覆盖安装、1.0.3 升级、静默安装/静默更新、`/allusers` 提权流程、卸载与用户数据保留、启动参数 `--updated`、便携版与源码包回归。
- 真实 `Nsis7z::Extract` 解压期间的界面响应（实测解压期间 UI 线程被插件占用，定时回调与外部查询会暂停；解压完成后恢复）；真实安装时详情列表由 Nsis7z 写入的记录条数/内容需 H2 实测确认。
- 150% DPI 与 1366×768 小屏实机截图（缩放算法按 5% 档位计算并已有 100% 逻辑基准验证，但未在对应显示环境运行）；其他语言（仅中/英）。
- 键盘完整走查（Tab 顺序、Enter、Esc、焦点提示、高对比度）仅依赖 NSIS 原生对话框行为与控件样式，未逐项截图验证。
- 空间不足提示（代码路径已实现并静态检查，但本机无小于 32 MB 可用空间的磁盘，未实际触发）；`FedCheckWritable` 对只读盘/网络盘的表现未实测。
- per-machine 提权内层实例沿用外层选择的临时文件机制依赖同用户 `%TEMP%`（管理员批准提权场景）；若使用「其他管理员账户」凭据，内层会正常显示设置页让用户重新确认（可接受的降级，未实测）。
- 原生预览中模拟进度由 NSIS 指令进度/预览节设置驱动，仅用于界面验证，不代表真实安装速度。

已知遗留/注意：
- 进度页百分比与详情开关刷新受 StdUtils 回调约 1.5s 节奏限制；解压阻塞期间不刷新。
- 安装器界面固定中文/英文两套文案，与 NSIS `$LANGUAGE` 对应（2052 为中文，其余为英文）。
- `docs/1.1.0/installer-federation/draw.cjs` 仍为旧版角色像素绘制脚本，本轮未改写；**不要运行 `node draw.cjs`**，否则会把已替换的新角色 PNG 覆盖回旧版。新角色 PNG 与预览图以本目录当前文件为准。
- `verification/` 另含约 7.2 MiB 复核截图，会被 `dist:source` 打包进源码包；如不希望包含，可在主 Agent 决定后加入忽略规则（本轮未改打包脚本）。
- 徽记来源授权待核对（见第 4 节）。

## 8. 后续 H2 打包验收步骤（另行授权后）

1. 在隔离 Windows 环境（建议快照/虚拟机，勿用日常安装环境）执行 `npm ci` 后 `npm.cmd run test:installer` 确认静态检查通过。
2. 运行 `npm.cmd run dist:setup` 生成 `dist/WWAxis-1.1.0-setup.exe`；记录产物体积并与未接入版本对比。
3. 全新安装（默认 per-user）：验证三页视觉（对照 `verification/`）、默认目录 `%LOCALAPPDATA%\Programs\WWAxis`、立即安装→真实进度/详情/自动进入完成页、完成后启动仅启动一次。
4. 中文+空格路径：手输 `C:\Users\<用户>\AppData\Local\Programs\wwaxis 测试`，确认最终目录为 `...\wwaxis 测试\WWAxis` 且不重复追加；测试浏览按钮取消后保留原值。
5. 错误与取消：空路径/非法字符/无效盘符/无权限目录；安装中点取消或关闭窗口，确认不进入成功页、显示原生中止信息；确认进度页解压期间的关闭/取消行为。
6. 快捷方式：分别勾选/取消「创建桌面快捷方式」，安装后检查桌面 `.lnk` 是否存在；取消时已有快捷方式不应被删除。
7. 升级：先安装 1.0.3，再运行 1.1.0 安装器，确认跳过设置页、保留安装目录与用户数据、`--updated` 启动参数、快捷方式保留；再测 per-machine（`/allusers` 或已存在 HKLM 安装）升级的 UAC 提权流程。
8. 静默安装/更新：`WWAxis-1.1.0-setup.exe /S`（及 `/allusers`、`no-desktop-shortcut` 等参数）验证无 UI、目录正确、快捷方式默认行为、`$INSTDIR\WWAxis.exe` 可启动。
9. 卸载：控制面板/`Uninstall WWAxis.exe`，确认卸载页正常、安装目录清理、用户数据保留（除显式删除参数）。
10. 兼容性：`npm.cmd run dist`（portable）与 `npm.cmd run dist:source`，确认未加载安装器界面、源码包可复现新增文件。
11. 记录 H2 结果、截图与问题；若发现重绘/提权/进度问题，按第 10 节回退对应文件。

## 9. 需要主 Agent 接入的内容

- `package.json` 已接入 `build.nsis.include = "installer/installer.nsh"` 及 `installer:art`、`test:installer` 两个脚本；无需再改配置。`build.nsis.oneClick/allowToChangeInstallationDirectory/artifactName` 与 portable/版本/锁文件未动。
- 建议将 `npm.cmd run test:installer` 纳入发布前检查（可选）；`npm run installer:art` 仅在修改定稿素材或按钮生成逻辑时需要重新运行（产物已提交到 `build/installer/assets/`）。
- 发布工作流与主进度清单本轮按要求未改；如需在发布说明中引用 `verification/` 截图或决定是否将 `verification/` 排除出源码包，由主 Agent 处理。
- 若主 Agent 后续调整 `build.files`/`extraResources`，请确保不要把 `build/installer/` 加入应用文件通配（当前 `build.files` 为白名单，不会包含）。
- 提醒：`docs/1.1.0/installer-federation/` 原始设计稿/素材未改动；`verification/` 为新增目录。

## 10. 文件级回退方案

1. 删除新增文件/目录：`build/installer/`（含 `installer.nsh`、`preview.nsi`、`assets/`）、`tools/build-installer-art.cjs`、`tools/check-installer.mjs`、`docs/1.1.0/Installer-federation-handoff.md`、`docs/1.1.0/installer-federation/verification/`。
2. 在 `package.json` 中仅移除：`build.nsis.include` 一行、`scripts.installer:art` 与 `scripts.test:installer` 两行（不要整文件覆盖，以免丢失其他 Agent 的改动；若确认 `package.json` 仅有本任务改动，也可 `git checkout -- package.json`）。
3. 回退后 electron-builder 恢复默认安装器 UI（含默认目录页/进度页/完成页）；不涉及主程序代码、锁文件、许可证、工作流与其他 Agent 的改动。
4. 其他 Agent 的改动保留：本任务只触碰上列文件与 `package.json` 三处；回退时不要执行 `git reset --hard`、`git clean -fd` 或整目录删除 `build/`。

---

## 11. 子 Agent 首轮实际检查输出摘录（复核前）

- `npm.cmd run test:installer`（退出码 0）：
  ```
  安装器专项检查: 通过 67 项, 失败 0 项
  安装器素材: 12 个 BMP, 合计 5.38 MB (5637096 字节)
  ✓ 全部通过
  ```
- `npm.cmd run lint`：无输出错误，退出码 0（`eslint js overlay desktop server tests tools eslint.config.mjs`）。
- `npm.cmd run test:unit:contract`：`模块契约测试: 19 项 · 通过 19 · 失败 0`，退出码 0。
- `git diff --check -- . ':(exclude)examples/axes/**'`：退出码 0（仅 Git 的 LF/CRLF 提示，无空白错误）；新增未跟踪文本文件另行检查无行尾空白、无 `fed-debug` 残留。
- 预览编译：`preview-zh.exe` 1,825,049 B / `preview-en.exe` 1,825,050 B（新角色素材重新生成后重编，均 `-WX` 0 警告，位于系统临时目录，未进仓库）。
- 真实模板集成编译：安装器 `Install: 4 pages (256 bytes), 1 section ... 2 language tables`，退出码 0；卸载器 `Uninstall: 4 pages ...`，退出码 0（仅编译验证，未产出正式安装包）。
- 说明：以上结果为本轮开发结束时实测；交接后如环境或文件变化，请以重新运行命令的结果为准。真实安装/升级/卸载/静默测试未执行，不在此标记为通过。
