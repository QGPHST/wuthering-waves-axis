# RC-7 · WWAxis 1.1.0 最终发行候选包构建与完整性验证

- 执行日期：2026-12-28（北京时间）
- 结论：**未进入正式构建。** 原候选 S4 截图异常未被退出码拦截，详见 3.1 节与 [复核报告](RC-7-review.md)。干净工作树通过 `npm ci`、`lint`、安装器 81/81、云函数 2108/2108、`verify`（CI 门槛）和安装器素材核查；但**本地严格性能门槛 250MB 连续两次失败（251MB / 252MB）**，且父提交同样为 251.2MB。按用户决定“先修内存再构建”，本轮停止在构建前，未生成 setup / portable / source / 1.1.1 实验包，未提交、未推送、未发布。

## 1. 候选版本与环境

| 项目 | 值 |
| --- | --- |
| 候选 Git SHA | `b094dd667358f4f70b149e9f12323d5c8a6af623` |
| 分支 | `rc1/1.1.0-local` |
| 主工作区状态 | 仅未跟踪 `docs/1.1.0/release-candidate/RC-6-network-services.md`；正式代码干净 |
| package.json / package-lock | 1.1.0 / 1.1.0 |
| 构建工作树 | `<RC7工作目录>\b094dd6`（`git worktree add --detach`，独立干净目录） |
| Node.js / npm | v26.13.1 / 11.20.0 |
| Electron / electron-builder | 45.7.0 / 26.18.1 |
| 操作系统 | Windows 11 家庭版中文版 10.0.26300 x64 |
| 云分享构建源 | 本机 `~/.wwaxis-build/cloud-origin.txt` 存在，`approvedOrigin` 通过，SHA-256 前缀 `380e6d06bf58`；构建时需显式转为 `WWAXIS_CLOUD_ORIGIN`（当前 shell `CI=true`，构建脚本不会读本机文件） |
| 安装器配置 | `appId=com.wutheringwavestool.axis`，`productName=WWAxis`；portable + nsis；oneClick=false、allowToChangeInstallationDirectory=true；`WWAxis-${version}-setup.exe` / `-portable.exe`；extraResources 含 LICENSE / NOTICE / THIRD_PARTY_NOTICES.md 与 SDL3.dll / 许可证；asarUnpack 含 uiohook-napi 与 Koffi |

未跟踪的 RC-6 报告不属于候选提交，若从 HEAD 构建源码包不会包含它；它不是产品运行代码。

## 2. 构建前检查

- 使用独立干净工作树，未清理或覆盖主工作区、S6/S8/S9/S10/H2 历史产物。
- `npm ci` 安装 396 个包，退出 0；`npm audit` 报告 12 个漏洞（11 moderate、1 high），本轮未执行 `audit fix`。
- `koffi 3.5.1`、`uiohook-napi` 可加载；原生依赖可用。
- `git diff --check` 通过，工作树无空白错误。

## 3. 完整门禁结果

| 门禁 | 结果 |
| --- | --- |
| `npm ci` | 通过（396 packages） |
| `npm run lint` | 通过 |
| `npm run test:installer` | 81/81；14 个 BMP，5,668,164 B（5.41MB） |
| 云函数核心 `node cloud/unicloud-alipay/tests/core.test.cjs` | 2,108/2,108 |
| `git diff --check` | 通过 |
| `npm run verify`（CI 环境，`CI=true`） | 退出 0；覆盖率 87.07% statements/lines、76.97% branches、80.32% functions |
| 单测 | 59 组；带数字汇总 49 组 2,732 项，另 10 组仅输出“全部通过”；按 RC-2 去重口径合计 3,519 项 |
| Electron 集成 | 23 组；S4 软件渲染复跑 108/108 后合计 1,500 项 |
| 性能预算（CI 280MB） | 首屏 248ms、分轨 240.1fps、按键谱 235.1fps、预算内存 250.8MB；通过 |
| 测试临时目录 | `%TEMP%\wwaxis-tests-v1` 无遗留 `run-*` 目录 |

### 3.1 S4 云端分享 UI 的测试环境问题

`verify` 内 S4 UI 首次运行在 `capturePage()` 抛 `UnknownVizError`，打印“✗ S4 测试失败”，但该测试脚本仍以退出码 0 结束，因此 `npm run verify` 未把它计为失败。使用仓库外临时包装器 `app.disableHardwareAcceleration()` 复跑后 **108/108 通过**，15 张截图正常生成。该问题与 RC-6 记录一致，属于截图/GPU 合成环境限制，但**测试脚本未传播失败退出码**，建议后续单独修复测试门禁。

## 4. 性能门槛阻塞（本轮停止原因）

同一干净工作树、`CI` 取消后执行 `npm run test:perf`：

| 轮次 | 首屏 | 分轨 | 按键谱 | 预算内存（Browser + Tab） | 结果 |
| --- | --- | --- | --- | --- | --- |
| 1 | 252ms | 238.1fps | 235.6fps | **251MB** | 失败（>250MB） |
| 2 | 236ms | 240.0fps | 230.1fps | **252MB** | 失败（>250MB） |
| 父提交 `b094dd6^` 对照 | 240ms | 240.0fps | 237.6fps | **251.2MB** | 失败 |
| 旧基线提交 `2f6c1be`（旧版性能脚本，仅单视图） | 276ms | 239.7fps | — | 246.8MB | 通过，但口径不同，不可直接比较 |

分阶段（严格轮次）：

- 热首屏后 232.6–233.2MB
- 分轨滚动后 243.0–243.7MB
- 按键谱滚动后 263.0–263.7MB
- 反复切换后 251–252MB

帧率、首屏、真实滚动证据均通过；唯一超线项是预算内存，超出 1–2MB。父提交同样失败，说明不是 RC-5 顶栏输入设备切换或本轮 RC-7 引入。尝试把按键谱缓存 TTL 从 4000ms 改为 0，结果升至 255.8MB，已还原；未继续做无依据的“压线”改动。

当前系统同时运行 Trae、Word、ChatGPT、Edge WebView 等，内存压缩约 900MB，属于高负载环境；但本轮没有用强制 GC、裁剪工作集或反复挑选通过轮次来美化结果。

## 5. 安装器素材核查

- 三页背景均为 1024×576 24bit BMP，各 1,769,526 B；按钮 11 档缩放（050–100）齐全。
- 四人定稿素材存在且哈希如下（取前 16 位）：今汐 `8ff08d685cceb389`、卡提希娅 `7a4551aebcf97140`、爱弥斯 `3e7118e4bfb1da67`、心 `c87d69d75b813c12`。
- 新联邦像素背景 `federation-skyrail-v2.png` 哈希 `2de23545941d55e3`；徽记 `2fa12d141e2b0f42`。
- 背景视觉检查：四人完整、脚底统一基线 y=526、像素风背景无遮挡；设置页路径区域、进度/详情区域、完成页按钮区域均留白给 NSIS 原生控件，未烘焙文字。
- `test:installer` 静态检查通过：安装路径输入、真实进度/详情、完成页、桌面快捷方式、升级跳过设置页、UAC 内层实例、卸载保护等 81 项。
- 背景 BMP SHA-256：setup `612ee4c7…89f5`、progress `6cb6e300…8832`、finish `8905936e…a546c`；SDL3.dll `6cffcf8a…c9aa1`（与锁定值一致）。

## 6. 未执行的构建

按用户决定停止，以下均**未生成**：

- `WWAxis-1.1.0-setup.exe`
- `WWAxis-1.1.0-setup.exe.blockmap`
- `WWAxis-1.1.0-portable.exe`
- `WWAxis-1.1.0-source.zip`
- `latest.yml`
- `release-notes.md`
- SHA-256 / SHA-512 校验清单

因此也没有 app.asar 文件清单、解包产物审计、安装版/便携版版本资源检查或 `verify-update-artifacts` 结果。`dist/rc-1.1.0/` 未创建。

## 7. 1.1.1 实验包

未生成。已准备仓库外隔离配置 `<RC7工作目录>\config\1.1.1.cjs`：

- 复用正式 `tools/cloud-share-build.cjs` 的云分享注入与打包规则；
- 仅覆盖 `extraMetadata.version=1.1.1` 与输出目录 `dist/1.1.1-exp/raw`；
- 不修改仓库版本号，不写入 Release，不混入 1.1.0 发行目录。

该配置尚未执行。

## 8. 安全与未授权操作

- 未 GitHub 发布、未推送、未创建标签、未安装到宿主机、未覆盖任何历史验收包、未修改云服务配置。
- 未读取真实用户存档、个人轴文件或云数据库内容；构建工作树使用临时 `userData`/临时后端数据目录。
- 云分享地址只以哈希前缀记录，未在文档中写入完整地址、`RATE_SALT` 或凭据。
- 未运行 `draw.cjs`，未覆盖定稿角色素材；安装器素材仅做只读检查。

## 9. 下一步

1. 主 Agent 决定 250MB 严格门槛的处理方式：优化内存并建立新候选提交，或明确修订性能基线（需单独授权，不能由 RC-7 自行放宽）。
2. 新候选提交后，从新 SHA 重新创建干净工作树，重跑 `npm ci`、`lint`、`test:installer`、`verify`、本地严格 `test:perf`、云函数与 `git diff --check`。
3. 门禁通过后再执行 setup / portable / source 与 1.1.1 实验包构建；构建时显式设置 `WWAXIS_CLOUD_ORIGIN`（从已核准本机文件读取），禁止把地址写入源码。
4. 产物审计需覆盖：app.asar 必需/禁止文件、SDL3.dll 与 Koffi、LICENSE/NOTICE/THIRD_PARTY、正式分享地址注入、更新模块与 `app-update.yml`、安装器版本资源、`latest.yml`/blockmap/SHA-512、源码包隐私路径。

## 10. 复现路径

- 干净工作树：`<RC7工作目录>\b094dd6`
- 父提交对照：`<RC7工作目录>\parent`
- 旧基线对照：`<RC7工作目录>\base`
- 原始 verify 日志位于外部执行器的临时目录，复核时已不可用。
- 严格性能失败证据：`<RC7工作目录>\b094dd6\dist\test-failures\`（两轮）
- 安装器背景转换检查：`<RC7工作目录>\inspect\bg-*.png`
- S4 软件渲染包装器：`<RC7工作目录>\s4-soft.cjs`

上述 `<RC7工作目录>` 为构建/诊断临时目录，不属于产品仓库；主工作区未新增构建产物。
