# RC-1 · WWAxis 1.1.0 Git 工作区整理、完整备份与本地回滚点

日期：2026-12-28 · 分支：`rc1/1.1.0-local` · 状态：**本地回滚点已建立，未推送、未打 1.1.0 标签、未发布**。

## 0. 结论

- 原始 HEAD 为 `df534de180bb1c2e14c29711da8861f66b1cbebc`（仍属 1.0.3 发布阶段）。
- 已建立原始 HEAD 安全分支 `rc1-safety-df534de` 和本地 RC 分支 `rc1/1.1.0-local`。
- 471 项工作区变更已全部纳入三次本地提交；当前 `git status` 干净，无残留已跟踪修改。
- 仓库外有独立时间戳备份（bundle + 二进制补丁 + 完整工作区归档 + SHA-256 清单）；恢复演练在独立临时目录通过。
- 未推送、未创建 v1.1.0 标签、未发布、未修改 Cloudflare 或生产地址。

## 1. 原始工作区审计

| 项目 | 结果 |
| --- | --- |
| 当前分支 / HEAD | `main` / `df534de180bb1c2e14c29711da8861f66b1cbebc` |
| 最后一次提交 | `df534de ci: 在干净构建机上准备 Electron 并从原标签重建 [release v1.0.3]` |
| 变更记录 | 471 项：132 项已跟踪修改、1 项已跟踪删除、338 项未跟踪（1021 个未跟踪文件） |
| 暂存区 | 空（`git diff --cached --stat` 无输出） |
| `git diff --check` | 0 条空白错误 |
| 未跟踪文件总览 | `docs/1.1.0` 536、`assets/skills` 210、`tests/*` 116、`desktop/*` 35、`cloud/*` 35、`js/*` 32、`build/*` 19、`css/*` 12、`overlay/*` 5、`tools/*` 4、其它 |
| `.gitignore` | 已覆盖 `node_modules/`、`dist/`、`coverage/`、`server/data/`、`examples/axes/`、`*.log`、`tests/perf/report.json`、`test-output-*`、`.trae-html-share-packages/`、`.screenshots/`、Windows 保留名 `nul` |
| 忽略的云配置 | `cloud/share-worker/.wrangler/` 由子目录 `.gitignore` 排除，未进入提交或备份 |

### 唯一已跟踪删除项

`assets/skills/zani/enhanced-normal2.png`（6,916 字节，1.0.2 基线加入）。

- `data/constants.js:494-495` 明确将旧轴/草稿/分享中的 `zani/enhanced-normal2` 回退到 `enhanced-normal1`，并注明“重复图标沿用同图的保留项”。
- `assets/skills/zani/` 当前同时存在 `enhanced-normal1.png` 与新增的 `assist.png`、`outro.png`；删除是预期的去重，不是误删。
- 结论：保留删除，不恢复该图。

### 变更与风险分类

- 已跟踪修改集中在编辑器入口、分轨/批量编辑、角色数据、悬浮窗、手柄、更新、云端分享、安装器、测试与文档；与 1.1.0 各专项交接一致。
- 未跟踪大文件：`build/gamepad/SDL3.dll`（2.74 MB）、安装器 BMP（约 5.4 MB）、品牌/角色/技能 PNG、文档截图、三份 O7 交互演示 HTML。
- 未发现真实私钥、令牌、`.env`、`.npmrc`、`.pem/.pfx/.key` 或云账号凭据；`cloud/share-worker/wrangler.toml` 仅含占位 `database_id`。
- 3 份文档含本机绝对路径，已在提交前替换为 `<repo>` / `<local-visualization-demo>`；S7 证据中的云域名后缀改为 `<default-domain>`。

## 2. 仓库外备份

备份根目录（本机、仓库外、不入 Git）：`<external-backup-root>\backup-20261228-002113`；完整路径见交接消息。

| 文件 | 大小 | SHA-256 |
| --- | --- | --- |
| `repo-all.bundle`（全部本地分支与标签历史） | 6,292,039 B | `933f3c5652bba5b360e76abd9830bbd9197941b78041dbaceefb890136f1b9ac` |
| `unstaged.patch`（未暂存差异，含二进制） | 1,533,434 B | `df925ff13ae49350f72664ebf2485b2194d3304f0c878fd0a137a2a4b5f710c2` |
| `staged.patch`（暂存差异，空） | 0 B | `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855` |
| `worktree.tar.gz`（完整工作区归档） | 85,022,787 B | `073efdf6c9ee689c952f4c356b54698e638d49afe004b7176500fe1e5eed3215` |
| `head-snapshot.tar.gz`（原始 HEAD 纯快照） | 6,526,033 B | `ac5cc4a45a762b208b77a4dd0781db98f46a03adea318c825482bbc6939476d1` |
| `worktree-sha256.csv`（1859 个归档文件） | — | `8c83377d3ca15e05370f00017f1e0f759fa3ba1ef074c4f2f8379f0562d50120` |
| `sha256sums.txt`（备份工件总清单） | — | 文件内逐项列出 |

备份总计约 **95.06 MB**。包含：Git 历史与分支/标签引用、暂存差异、未暂存差异、合法未跟踪开发文件、二进制素材、工作区文件清单与 SHA-256。

**排除项**：`.git` 内部对象（由 bundle 覆盖）、`node_modules`、`dist`、`coverage`、`server/data`、`examples/axes`、`.trae-html-share-packages`、`.screenshots`、`*.log`、`test-output-*`、`cloud/share-worker/.wrangler`、`nul`。备份中未包含个人轴、运行数据、私钥、令牌或云端凭据。

### 恢复演练（独立临时目录）

演练目录：`<external-backup-root>\restore-drill`（不在当前工作区）。

1. `git clone repo-all.bundle` → HEAD `df534de...`，`git fsck --full` 退出码 0，标签 `v1.0.2`、`v1.0.3` 完整。
2. `git apply --binary --check unstaged.patch` → 0；应用后工作区为 **132 个修改 + 1 个删除**（`git status --porcelain` 133 行）。
3. 恢复后的 `git diff --binary HEAD` 与备份 `unstaged.patch` **逐字节一致**（SHA-256 同为 `df925ff1...`）。
4. 解压 `worktree.tar.gz`：1859/1859 个文件 SHA-256 一致，1233 个二进制素材全部匹配。
5. 已跟踪文件与工作区归档比较：596 个逐字节一致、241 个仅 CRLF/LF 差异、**0 个真实内容差异、0 个二进制差异**；删除项在恢复仓库中确实不存在。

## 3. 仓库内容分类

### 纳入 Git（3 次提交，共 932 个文件变更）

- 应用源码、角色/技能/品牌素材、悬浮窗、手柄、更新、云端分享、安装器构建资源、构建工具、许可证与发布工作流。
- 1636 个已跟踪文件；核心测试、E2E、性能预算、S4/S7/S8/S9 云端测试与合成样本全部纳入。
- 文档：`docs/1.1.0` 的 99 个 Markdown、P1-P4 性能基线/结构化 JSON、186 张被文档引用的截图、安装器定稿源图、O7 三个交互演示 HTML；根 README/CHANGELOG/架构/计划文档与 release-notes。
- 运行时素材：`assets/avatars`、`assets/skills`、`assets/icons`、`assets/brand`、`build/gamepad/SDL3.dll`、`build/installer/assets`（14 个 BMP，5.41 MB）。
- 云与构建：`cloud/share-worker`、`cloud/unicloud-alipay`、`tools/cloud-share-build.cjs`、`.github/workflows/release.yml`。

### 仓库外归档（不进入 Git，原文件保留在工作区）

- **222 张未被任何文档引用的过程截图，共 32.77 MB**。
- 归档位置：`<external-backup-root>\archive\docs-unreferenced-images-20261228-002801`，含 `files-sha256.csv`；复制后逐文件 SHA-256 校验 0 失败。
- 为保持工作区状态干净，已将这 222 个精确路径写入 `.git/info/exclude`（仅本地，不提交）；原文件未删除，可从归档或原路径恢复。
- 未纳入的还包括：`node_modules`、`dist`、`coverage`、`server/data`、`examples/axes`、`.wrangler`、日志、`tests/perf/report.json`、`test-output-*`。

### 保留依据

- 被文档引用的 186 张截图保留，避免破坏现有文档链接。
- `docs/1.1.0/installer-federation/` 中 `federation-skyrail-v2.png`、`new-federation-emblem.png`、`jinhsi.png`、`cartethyia.png`、`aemeath.png`、`xin.png` 是 `tools/build-installer-art.cjs` 的构建输入，全部保留。
- `docs/1.1.0/overlay-role-motion/O7-*.html` 被 O7 交接文档引用，保留。
- `docs/1.1.0/installer-character-candidates` 的候选大图与 `WWAxis-icons` 的未引用设计稿进入外部归档；安装器构建不依赖它们。

## 4. 本地回滚点与提交

| 分支 | 指向 | 用途 |
| --- | --- | --- |
| `main` | `df534de` | 原始 1.0.3 阶段基线，未改动 |
| `rc1-safety-df534de` | `df534de` | 原始 HEAD 安全分支，保留不变 |
| `rc1/1.1.0-local` | 3 次本地提交 | 1.1.0 本地开发回滚点 |

### 提交链

| SHA | 说明 | 文件变更 |
| --- | --- | --- |
| `2f6c1be` | `feat(rc1): 同步 1.1.0 应用源码、角色素材与构建配置` | 473 files, +38,227 / -3,918 |
| `123551d` | `test(rc1): 同步 1.1.0 单元、E2E、性能与云端测试` | 134 files, +55,905 / -453 |
| `e09536a` | `docs(rc1): 补充 1.1.0 交接、验收与性能基线` | 325 files, +67,988 / -228 |
| 本报告提交 | `docs(rc1): 记录 RC-1 Git 检查点、备份与恢复结果` | 1 file（提交后见 `git log -1`） |

**为什么合并为 3+1 次提交**：`index.html`、`package.json`、`desktop/main.js`、`desktop/main-preload.js`、`desktop/ipc/register-all.js`、`css/style.css` 等共享入口同时承载分轨、悬浮窗、手柄、更新、云端分享等 8 个专项的接线，按 10 个主题强行拆分会产生无法启动或相互引用缺失的中间版本。按任务书允许的“完整快照提交”原则，先提交可启动的完整源码快照，再分离测试与文档；最终树与全部专项成果一致。

每次提交前均检查了 `git diff --cached --stat`、`git diff --cached --check`、暂存路径范围与敏感信息；清理了两处新增文件的尾随空白。

## 5. 最终验证

| 检查 | 结果 |
| --- | --- |
| `git status` | 干净（`## rc1/1.1.0-local`） |
| `git log -5 --oneline` | 3 次 RC-1 提交 + `df534de` + `6d7dd46` |
| `git fsck --full` | 退出码 0；仅有历史 dangling 对象，无损坏 |
| `npm.cmd run lint` | 退出码 0 |
| `npm.cmd run test:unit:structure` | 7/7 通过 |
| `npm.cmd run test:unit:contract` | 19/19 通过 |
| `npm.cmd run test:unit:deps` | 4/4 通过 |
| 干净克隆 `git status` | 0 项未跟踪/修改；HEAD `e09536a`；1636 个文件 |
| 干净克隆依赖 | `npm ci` + Electron 安装成功；koffi/uiohook 原生模块可加载 |
| 干净克隆启动 | Electron 主窗口“鸣潮可视化排轴器”响应正常；后端监听 `http://127.0.0.1:3789`，测试后已退出 |
| 安装器专项 | `npm.cmd run test:installer` 81/81 通过；14 个 BMP、5.41 MB |
| 云构建入口 | `tools/cloud-share-build.cjs` 可加载；`approvedOrigin` 存在，`PRODUCTION_BASE_URL` 为空；构建源只读 `WWAXIS_CLOUD_ORIGIN` 或本机 `~/.wwaxis-build/cloud-origin.txt` |

干净克隆与恢复演练均在仓库外临时目录进行，未在当前工作区做恢复实验。`npm ci` 仅重建了被忽略的依赖目录；源码、提交与备份未受影响。

## 6. 仓库体积变化

| 指标 | RC-1 前 | RC-1 后 |
| --- | --- | --- |
| 已跟踪文件 | 约 1.0.3 基线 | 1636 |
| Git 对象数 | 1943 loose + 758 in-pack | 61 loose + 2745 in-pack |
| Git pack | 5.48 MiB | 77.73 MiB |
| `.git` 目录 | — | 约 78.26 MB |
| 已跟踪内容（blob） | — | 64.61 MB |

净增主要来自：正式运行角色/技能/品牌素材、安装器 BMP 与 SDL3.dll、186 张被引用验收截图、3 个 O7 交互演示 HTML、P1-P4 结构化性能基线。另有 32.77 MB 未引用截图已外置，不占 Git 体积。

## 7. 敏感信息审计

- 当时的提交树未检出真实凭据。联合验收时已从此说明移除本机用户名和云空间标识，历史提交未重写。
- `cloud/share-worker/wrangler.toml` 的 `database_id` 是全零占位；`.wrangler/`、`.env*`、`.dev.vars` 均被忽略且未进入提交/备份。
- `docs/1.1.0/cloud-share/S7-evidence.json` 使用 `<default-domain>`、掩码分享码与脱敏 SpaceID；完整测试地址只在聊天中交接。
- 构建正式包所需 `WWAXIS_CLOUD_ORIGIN` 只从已配置环境变量或本机仓库外文件读取；源码中没有完整云地址。
- 未提交 `examples/axes`、`server/data`、用户设置或运行缓存。

## 8. 剩余风险与建议

1. **合并建议**：`rc1/1.1.0-local` 是 `main` 的直接后继，可由主 Agent 审核后执行 `git merge --ff-only rc1/1.1.0-local`，或走 PR 流程；合并前建议运行完整 `npm.cmd run verify` 与 Electron E2E。
2. **保留安全分支**：在 1.1.0 正式发布并验证前不要删除 `rc1-safety-df534de`；原始 HEAD 仍可从 bundle 恢复。
3. **备份保留**：仓库外备份与外部截图归档至少保留到 1.1.0 发布验收后；备份含未提交状态，删除后无法从 Git 重建。
4. **未引用截图**：222 张仅存在于外部归档与本地工作区；若后续文档需要引用，需从归档恢复并重新加入 Git。
5. **S7 独立事项**：支付宝云测试端点与测试数据属于 S7 运行环境，不在本次 Git 回滚点内；其保留截止时间与清理步骤见 `S7-handoff.md`。
6. **中间提交**：提交 1 为完整应用快照（可启动），提交 2 增加测试，提交 3 增加文档；未制造无法启动的代码中间态。若需要更细的评审历史，建议在合并后用 `git log --stat` 按目录审阅，不再重写已建立的本地回滚点。
