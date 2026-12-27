# Agent D · U6 GitHub Releases 构建与产物校验

你负责 WWAxis 1.1.0 与后续稳定版的更新产物。请先读 [执行方案](README.md)、`package.json`、锁文件、`.github/workflows/release.yml`、`.github/workflows/ci.yml`、`tools/package-source.mjs`、`build/installer/installer.nsh` 和现有发布说明。交付可审查的完整工作流候选及离线测试。不要触发生效工作流或实际打包、发布。

## 允许修改

新增 `docs/1.1.0/updates/release.candidate.yml`、`docs/1.1.0/updates/Agent-D-handoff.md`、`tools/verify-update-artifacts.mjs`、`tests/unit/update-artifacts.test.js` 及必要合成夹具。主 Agent 接入包配置、依赖锁、生效工作流、安装器和统一测试。不得操作 GitHub 凭据、远端仓库、标签、真实 Release 或现有 dist 文件。

## 要做的事

1. 提供完整候选工作流，去掉写死的 1.1.0。仅严格匹配 v主版本.次版本.修订号 的稳定标签允许发布。用实际程序校验版本，不能只依赖触发器通配符。验证标签提交、检出 SHA、package.json、锁文件根版本和对应 .github/release-notes 文件。分支、预发布、手动构建和删除标签不得公开发布。保留同一 SHA 测试通过的前置条件。
2. 给主 Agent 提供 `build.publish` GitHub 配置，指定 QGPHST/wuthering-waves-axis。确认运行时 electron-updater 能被正式包包含。给 A 提供可靠的安装版身份判断建议。保留 appId、产品名、自定义 NSIS 界面、安装范围、桌面快捷方式选择与便携版。
3. 保留 builder 只构建、发布任务统一上传的职责。检查打包资源内 `app-update.yml` 指向指定仓库。发布包含 `WWAxis-<版本>-setup.exe`、`WWAxis-<版本>-portable.exe`、`WWAxis-<版本>-source.zip`、`latest.yml` 和对应的 `setup.exe.blockmap`。若当前构建不产生 blockmap，调查原因并告知主 Agent，不伪造文件。latest.yml 应指向同版安装包，禁止误指便携版。保留源码包排除个人数据、版本和前缀检查。
4. 离线校验器核对文件存在、非空、版本、安装包名、大小、SHA-512 和更新源。用项目可用的安全 YAML 解析方式，所需直接依赖交给主 Agent 加入，禁止以正则代替 YAML 解析。检查单一 x64 目标的 files 与兼容字段一致，拒绝路径跳转、可疑外部地址和错误文件。输出制品 SHA-256 便于人工对照。
5. 仅发布任务获得 contents:write。先准备草稿并上传全部制品和说明，核验成功后再公开并设为 latest。失败保持不可见，不覆盖已发布版本，不改 v1.0.3。说明失败重试和草稿核对方法。不要把 Token 写入客户端或日志。

## 验收与交付

仅在临时目录生成小型假文件和清单，验证正常版本及 1.1.1 变量替换。覆盖缺文件、错版本、哈希不符、便携包误选、发布说明缺失、恶意路径、非稳定标签和手动构建禁止发布。运行 `node tests/unit/update-artifacts.test.js`、改动范围 ESLint 和本地可用的工作流语法检查，明确未跑的检查。交接说明主 Agent 需要的配置、候选替换步骤、实际安装包验证方法和哪些结论仍需 Windows Runner 实测。
