# Agent D 交接记录 · U6 GitHub Releases 自动更新产物与构建流程

> 版本保持 1.1.0。本轮只新增 4 个文件，**没有修改**任何生效中的工作流、`package.json`、锁文件、`tests/run-all.mjs`、安装器或已有 `dist/` 文件；没有执行真实打包、创建标签、提交、推送、发布，也没有访问网络 / GitHub 凭据 / 现有 Release。

## 1. 交付文件

| 文件 | 作用 |
| --- | --- |
| `docs/1.1.0/updates/release.candidate.yml` | 候选 GitHub Actions 发布工作流（替换 `.github/workflows/release.yml` 前由主 Agent 审核） |
| `tools/verify-update-artifacts.mjs` | 离线校验器：`ref` 发布门禁 + `artifacts` 产物/清单/blockmap/运行时依赖校验 |
| `tests/unit/update-artifacts.test.js` | 209 项合成夹具单测 + 临时 git 仓库 CLI 端到端 + 候选工作流静态断言 |
| `docs/1.1.0/updates/Agent-D-handoff.md` | 本交接文档 |

所有测试数据均在 `os.tmpdir()` 内动态生成并清理，不读取、不修改真实用户存档、`dist/` 现有产物或任何发布样例。

## 2. 解决的核心问题

现行 `release.yml` 把发布版本写死为 `v1.1.0` / `WWAxis-1.1.0-*`，且直接 `gh release create --latest` 公开发布、没有同 SHA 测试门禁、没有 `latest.yml` / blockmap 校验。候选工作流改为：

1. **版本单一来源**：标签 `vX.Y.Z` → 校验器 `ref` → `GITHUB_OUTPUT`（`version` / `tag` / `publish` / `sha`）→ `test` / `build` / `publish` 全部通过 `needs.verify.outputs.*` 引用，工作流全文不出现任何写死的 `x.y.z` 版本号或 `1.1.0` 字面量（单测强制断言）。
2. **严格发布门禁**（`verify` job，`ubuntu-latest`，零 npm 依赖）：
   - 触发：`push` 标签 `v*.*.*` 或 `workflow_dispatch`（Actions 的 tag 过滤是 glob，严格正则由校验器强制）。
   - 标签必须匹配 `^v(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$`：拒绝预发布 `-beta.1`、构建元数据 `+build.1`、缺段 `v1.1`、前导零 `v01.1.0`、`release-1.1.0`、大写 `V1.1.0` 等；删除标签事件、分支 push 直接失败。
   - 触发 SHA = 本地 `HEAD` = `refs/tags/<tag>^{commit}`；`package.json.version` = 标签 = 稳定版本；`package-lock.json` 的 `version` 与 `packages[""].version` 一致；`.github/release-notes/<version>.md` 存在且非空。
   - 手动 `workflow_dispatch`：只做验证构建（`ok=true, publish=false, mode=dry-run`），版本/lock/说明/SHA 仍须一致；fork 仓库给警告并强制 `publish=false`。
3. **同 SHA 测试门禁**：`test`（`windows-latest`）检出 `needs.verify.outputs.sha`，运行 `npm ci`、`npm run lint`、`npm run test:coverage`、`npm test`、`npm run test:perf`（对齐 `ci.yml` 门槛），`build` 依赖 `verify + test`。
4. **构建期无凭据**：`build`（`windows-latest`）不使用 `GH_TOKEN` / `secrets.*`；`electron-builder --win portable nsis --x64 --publish never --config.electronDist=node_modules/electron/dist` 只构建；`npm run dist:source -- --head` 生成源码包；PowerShell 检查源码 zip 前缀 `WWAxis-<version>-source/`、禁止路径、`package.json` 版本、发布说明；随后运行 `verify-update-artifacts.mjs artifacts` 并写 `$GITHUB_STEP_SUMMARY`；`upload-artifact`（版本表达式动态路径）上传 6 个文件：`setup.exe`、`setup.exe.blockmap`、`portable.exe`、`source.zip`、`latest.yml`、`release-notes.md`。
5. **草稿发布流程**（`publish` job 是唯一拥有 `permissions: contents: write` 的任务）：
   - 前置：`gh api --paginate` 查该标签是否已有任何 Release/Draft，有则拒绝（v1.0.3 等已发布版本永不被覆盖）。
   - 复核 `git rev-parse HEAD` 与远端 `repos/$REPO/commits/$TAG` 的 `.sha` 都等于 `verify` 输出的 SHA。
   - `npm ci --ignore-scripts --omit=optional`，下载 `release-files` 到 `release/`，重新运行离线校验器（`--notes-source` 对比）。
   - REST API 创建草稿：`POST repos/$REPO/releases`（`draft=true`、`prerelease=false`、`target_commitish=$SHA`、body 来自 `release/release-notes.md`）；从响应校验 `draft===true`、`tag_name` 并提取 `id`。
   - 逐个 `POST repos/$REPO/releases/$id/assets?name=<name>` 上传 5 个资产：`WWAxis-<v>-setup.exe`、`WWAxis-<v>-setup.exe.blockmap`、`WWAxis-<v>-portable.exe`、`WWAxis-<v>-source.zip`、`latest.yml`（`Content-Type: application/octet-stream`，`gh api --input` 读文件，Token 只来自 `GH_TOKEN: ${{ github.token }}` 环境变量）。
   - 核对草稿（`GET repos/$REPO/releases/$id`）：`draft===true`、`prerelease===false`、`tag_name===tag`、资产名集合恰好 5 个、每个 `state==='uploaded'`、远端 `size` 等于本地字节数、若 API 返回 `digest`（`sha256:`）则与本地 SHA-256 比对、`browser_download_url` 属于官方仓库。
   - 全部通过后才 `PATCH repos/$REPO/releases/$id`（`draft=false`、`prerelease=false`、`make_latest=true`），并校验响应 `draft===false`、`prerelease===false`、`tag_name`、`html_url`、资产数 5，再检查 `releases/latest` 的 `tag_name===TAG`。
   - 任何一步失败：Release 保持草稿不可见，绝不公开发布、不覆盖已有 Release、不移动标签。
   - 关键设计：不使用 `gh release create` / `gh release upload`（草稿按标签查询在 GitHub「按标签取 Release」接口上不可靠），统一走 REST API + Release ID。

## 3. 校验器 `tools/verify-update-artifacts.mjs`

ESM，可同时作为 CLI 和模块使用（`path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)` 守卫直接执行）。运行时动态 `import('js-yaml')`（`JSON_SCHEMA`，禁止正则替代）与 `import('@electron/asar')`（仅 `--unpacked` 需要）。

### CLI

```bash
# 发布引用门禁（零 npm 依赖；读取 EVENT_NAME/EVENT_DELETED/REF/REF_TYPE/REF_NAME/SHA/REPOSITORY，
# 也兼容 GITHUB_* 标准变量；--output 追加 version/tag/publish/sha/mode/ok 行到 GITHUB_OUTPUT）
node tools/verify-update-artifacts.mjs ref --root . --output "$GITHUB_OUTPUT" [--json]

# 产物校验（构建后 / 上传前 / 公开前共用）
node tools/verify-update-artifacts.mjs artifacts \
  --dist dist --version X.Y.Z [--tag vX.Y.Z] [--commit <40位SHA>] \
  [--repo QGPHST/wuthering-waves-axis] [--unpacked dist/win-unpacked] \
  [--notes-source .github/release-notes/X.Y.Z.md] [--notes <自定义说明路径>] \
  [--summary "$GITHUB_STEP_SUMMARY"] [--json]
```

退出码：`0` 通过；`1` 校验失败（stderr 打印 `✗ <code>: <message>`）；`2` 参数或异常错误。

### 导出函数（供测试与其他工具复用）

- `OFFICIAL_REPO`, `OFFICIAL_REPOSITORY`, `STABLE_VERSION_RE`, `STABLE_TAG_RE`, `SHA512_BASE64_RE`, `UPDATER_RUNTIME_MODULES`
- `parseYamlSafe(text, filename, {maxBytes})`
- `isSafeArtifactName(name)`
- `validateLatestManifest(text, {version, setupSize, setupSha512})`
- `validateBlockmap(buffer, {setupSize})`
- `validateAppUpdateYaml(text, {repo})`
- `verifyArtifacts({distDir, version, tag, commit, repo, unpackedDir, notesPath, notesSource, summaryPath})` → `{ok, version, tag, commit, repository, distDir, errors, warnings, artifacts:[{name, role, size, sha256}], latest, blockmap, notes, runtime}`
- `formatArtifactsSummary(result)`（Markdown 摘要，含全部制品大小与 SHA-256 对照表）
- `evaluateReleaseRef(input)` → `{ok, mode, publish, reason, version, tag, sha, repository, officialRepository, errors, warnings}`
- `collectReleaseRefContext(rootDir, env)`

### 主要错误码

| 域 | 错误码 |
| --- | --- |
| 参数/目录 | `dist_missing`, `version_invalid`, `tag_mismatch`, `unexpected_repository`, `commit_invalid` |
| 必需文件 | `missing_setup` / `empty_setup`, `missing_portable` / `empty_portable`, `missing_source` / `empty_source` / `source_not_zip`, `missing_latest` / `empty_latest` / `latest_too_large`, `missing_blockmap` / `empty_blockmap`, `missing_notes` / `notes_empty` / `notes_invalid` / `notes_too_large` / `notes_mismatch` / `notes_source_missing`, `summary_write_failed` |
| latest.yml | `latest_yaml_invalid`, `latest_not_object`, `latest_unknown_field`, `latest_version_mismatch`, `latest_files_count`, `latest_file_invalid`, `latest_file_unknown_field`, `latest_file_url_invalid`, `latest_portable_selected`, `latest_wrong_file`, `latest_path_mismatch`, `latest_sha512_invalid`, `latest_sha512_mismatch`, `latest_size_invalid`, `latest_size_mismatch`, `latest_release_date_invalid`, `yaml_parser_missing` |
| blockmap | `blockmap_invalid_gzip`, `blockmap_invalid_json`, `blockmap_too_large`, `blockmap_version`, `blockmap_files_count`, `blockmap_file_invalid`, `blockmap_unknown_field`, `blockmap_file_name`, `blockmap_offset`, `blockmap_arrays`, `blockmap_checksum_invalid`, `blockmap_size_invalid`, `blockmap_size_mismatch` |
| win-unpacked | `missing_app_update_yml` / `empty_app_update_yml`, `update_source_invalid`, `update_source_unknown_field`, `update_source_provider`, `update_source_repo_mismatch`, `update_source_cache_dir`, `missing_app_asar` / `empty_app_asar`, `runtime_updater_missing`, `asar_parser_missing`, `asar_invalid` |
| ref 门禁 | `event_not_allowed`, `tag_deleted`, `tag_not_stable`, `not_tag_push`, `version_invalid`, `version_mismatch`, `lockfile_mismatch`, `release_notes_missing`, `sha_invalid`, `checkout_sha_mismatch`, `tag_commit_mismatch`, `repository_missing`；警告 `repository_not_official` |

### 校验口径（与 `desktop/update/candidate.js` 及 Agent A 第 6 节约定一致）

- `latest.yml`：顶层仅允许 `version, files, path, sha512, releaseDate, releaseName, releaseNotes, isAdminRightsRequired, stagingPercentage`；`files` 恰好 1 条，仅允许 `url, sha512, size`；`url`/`path` 必须等于 `WWAxis-<version>-setup.exe`（指向便携版单独报 `latest_portable_selected`，含 `/ \ .. : % ? #`、scheme、外部主机等报 `latest_file_url_invalid`）；`sha512` 必须是 `^[A-Za-z0-9+/]{86}==$` 且等于安装包实际 SHA-512 base64；`size` 为正整数且等于安装包字节数；顶层 `path`/`sha512` 必须与 `files[0]` 一致（兼容 electron-builder 写出的字段）；`releaseDate` 非空且可被 `Date.parse` 解析、≤64 字符；文件 ≤64 KB；YAML 用 `JSON_SCHEMA` 解析（重复键、未知 tag 均拒绝）。
- `WWAxis-<v>-setup.exe.blockmap`：gzip 解压上限 64 MB → JSON；顶层仅 `version`（必须 `"2"`）、`files`（恰好 1 条）；文件条目仅 `name`（必须 `"file"`）、`offset`（必须 `0`）、`checksums`、`sizes`（非空等长、checksum 匹配 18 字节 base64 `^[A-Za-z0-9+/]{24}$`、size 为正整数）；`sum(sizes) === setup.exe` 字节数。
- `resources/app-update.yml`：仅允许 `owner, repo, provider, updaterCacheDirName` 四键；`provider === 'github'`、`owner/repo` 等于官方仓库、`updaterCacheDirName` 为安全目录名；`url`、`token` 等可疑字段直接拒绝。
- `resources/app.asar`：`@electron/asar.listPackage` 归一化路径后必须同时包含 `/node_modules/electron-updater/package.json` 与 `/node_modules/builder-util-runtime/package.json`。
- 报告输出 `artifacts` 数组（`setup/portable/source/latest/blockmap/notes` 各自 `size` 与 `sha256`）方便人工对照；`blockmap` 本身也计入 SHA-256 对照表。

## 4. 主 Agent 接入清单（尚未执行）

### 4.1 `package.json`（必须）

1. 增加 electron-builder 发布源（electron-builder 26.18.1 源码核实：即使 `--publish never`，只要有显式 `build.publish`，仍会在 `dist/` 写出 `latest.yml` 并给 `win-unpacked/resources/app-update.yml` 写入含 `updaterCacheDirName` 的配置，但不实际上传；不配置则只能回退 git remote，不可靠）：

```json
"build": {
  "publish": [
    { "provider": "github", "owner": "QGPHST", "repo": "wuthering-waves-axis" }
  ]
}
```

2. 把 `"electron-updater": "^6.8.11"` 从 `optionalDependencies` 移到 `dependencies`（`uiohook-napi` 保持 `optionalDependencies`），保证 `electron-updater` 与 `builder-util-runtime` 进 `app.asar`，并保证 `npm ci` 默认安装（`publish` job 使用 `--omit=optional` 也能校验）。
3. `devDependencies` 增加直接依赖：`"js-yaml": "^4.3.3"`、`"@electron/asar": "^3.4.1"`（当前已在 `node_modules` 与 lockfile 中，只是传递依赖）。更新锁文件根条目可执行：

```bash
npm install --save-dev --package-lock-only js-yaml@^4.3.3 @electron/asar@^3.4.1
npm install --save-prod --package-lock-only electron-updater@^6.8.11
```

（注意：把 `electron-updater` 从 optional 移入 dependencies 时，确认 `package-lock.json` 根 `packages[""]` 的 `dependencies` / `optionalDependencies` 同步；锁文件根 `version` 与 `packages[""].version` 必须保持 `1.1.0`，候选工作流 `ref` 门禁会强制检查。）

4. 测试接入：`package.json` scripts 或 `tests/run-all.mjs` 中加入 `node tests/unit/update-artifacts.test.js`（本轮按约束未改 `tests/run-all.mjs`）。

### 4.2 替换发布工作流

```bash
# 主 Agent 审核后执行（本轮未执行）
cp docs/1.1.0/updates/release.candidate.yml .github/workflows/release.yml
```

注意：当前工作区 `.github/workflows/release.yml` 已有主 Agent 未提交改动，请先确认其中是否有需要保留的差异（如触发条件、构建参数），再以候选文件为基础合并。

### 4.3 本地接入后验证建议（不发布）

```powershell
node tests/unit/update-artifacts.test.js
npx --no-install eslint tools/verify-update-artifacts.mjs tests/unit/update-artifacts.test.js
# 手动 dispatch 等价 dry-run（PowerShell；不发布）
$env:EVENT_NAME='workflow_dispatch'; $env:EVENT_DELETED='false'; $env:REF='refs/heads/main'; $env:REF_TYPE='branch'; $env:REF_NAME='main'; $env:SHA=(git rev-parse HEAD); $env:REPOSITORY='QGPHST/wuthering-waves-axis'
node tools/verify-update-artifacts.mjs ref --root .
```

真实构建后离线复核（构建产物目录按实际路径）：

```powershell
node tools/verify-update-artifacts.mjs artifacts --dist dist --version 1.1.0 --tag v1.1.0 --commit (git rev-parse HEAD) --unpacked dist/win-unpacked --notes-source .github/release-notes/1.1.0.md
```

## 5. 本地已完成验证

- `node tests/unit/update-artifacts.test.js`：**209 项全部通过**（合成夹具；临时 git 仓库 CLI 端到端；候选工作流静态断言）。覆盖：1.1.0/1.1.1 正常通过、summary 输出、全部文件缺失/空/类型错误、latest.yml 版本/文件名/便携包误选/路径跳转/外部 URL/size/sha512/顶层一致/多条目/未知字段/YAML 非法/重复键/恶意标签/超长、blockmap gzip/JSON/结构/块和/checksum 校验、app-update.yml 字段与 app.asar 运行时模块、ref 门禁全部拒绝/警告分支、CLI 退出码与 GitHub Output、候选工作流无硬编码版本/权限/步骤顺序/草稿发布流程静态断言。
- `npx --no-install eslint tools/verify-update-artifacts.mjs tests/unit/update-artifacts.test.js`：**通过（0 错误）**。
- 候选工作流 YAML 已用 `js-yaml` 解析成功，确认 `verify/test/build/publish` 四个 job 与发布步骤脚本缩进正确。
- **只读**独立函数核对（未修改任何文件、未纳入单测）：现有 `dist/1.0.3/latest.yml`、`WWAxis-1.0.3-setup.exe.blockmap`、`win-unpacked/resources/app-update.yml`、`app.asar` 均通过本校验器口径（5690 块、总大小 119455854 与安装包一致；`app.asar` 内含 `electron-updater` 与 `builder-util-runtime`）。这证明校验器与 electron-builder 真实产物格式兼容。

## 6. 待 Windows / GitHub Runner 实测项（本轮无法离线确认）

1. `electron-builder 26.18.1` 在 `--publish never` + `build.publish` 下是否确实写出 `dist/latest.yml`、`dist/WWAxis-<v>-setup.exe.blockmap`、`dist/win-unpacked/resources/app-update.yml`；若 `latest.yml` 缺顶层 `path`/`sha512` 或字段名变化，校验器会以 `latest_*` 错误码直接失败（不会静默放过）。
2. 真实 `latest.yml` 与客户端 `desktop/update/candidate.js` 兼容（字段口径已对齐：单条 `files`、`url === WWAxis-<v>-setup.exe`、`sha512` 88 字符 `==` 结尾、`size` 正整数、`path`/顶层 `sha512` 一致、`releaseDate` 可选字符串）。
3. `npm ci` 在 `electron-updater` 移入 `dependencies`、`js-yaml`/`@electron/asar` 进入 `devDependencies` 后可正常安装；`npm run test:coverage` / `npm test` / `npm run test:perf` 在 `windows-latest` 上通过。
4. `gh api --method POST -H "Content-Type: application/octet-stream" --input "release/<file>" "repos/$REPO/releases/$id/assets?name=<name>"` 上传约 120 MB 安装包的行为与超时（必要时改用 `GH_HOST`/上传 API Host `uploads.github.com`，或换用 `curl --data-binary`）。
5. 草稿资产 API 是否返回 `digest` 字段（脚本设计为：返回则严格比对，缺省不因此失败）；`browser_download_url` 前缀是否始终为 `https://github.com/<repo>/releases/download/`。
6. `gh api --paginate "repos/$REPO/releases?per_page=100"` 行为（含超过 100 个 Release 时的分页、是否包含草稿；如不含草稿，残留草稿会被创建步骤的 422 拒绝，需先清理再重跑）。
7. 源码 zip PowerShell 检查在 `windows-latest` 上对真实 git archive（`WWAxis-<version>-source/` 前缀、`examples/axes`、`server/data`、`.env`、`*.log`、`tests/perf/report.json` 等禁止路径）通过；源码包中 `.github/release-notes/<version>.md` 存在（若 `git archive` 使用 `export-ignore` 行为不同需调整）。
8. `node - <<'NODE'`、`node -e '...' "$TAG"`、bash heredoc 在 `ubuntu-latest` 的 `gh` 版本上运行正常。
9. `actionlint` 未安装未运行；主 Agent 接入后建议在 CI 或本地 `actionlint .github/workflows/release.yml` 复检。
10. `workflow_dispatch` 手动构建全程不触发 `publish`（`publish=false`）；fork 仓库同理只构建不发布。

## 7. 失败重试与草稿核对 SOP

- **verify / test / build 失败**：无任何 Release 变更，修复问题后按正常流程推送新提交并重新打标签（或重跑失败任务）；不修改已有标签指向。
- **publish 在创建草稿前失败**：没有草稿产生，直接重跑该次 run 的 `publish` job 即可。
- **publish 在创建草稿后、公开前失败**（上传失败 / 草稿核对失败）：Release 仍是草稿，用户不可见，不影响已发布的旧版本。处理步骤：
  1. 在 Actions 日志中找到 `RELEASE_ID` 与失败错误码（`::error::...`）。
  2. 在 GitHub Releases 页面 Drafts 看到残留草稿，先核对草稿 ID 与标签；
  3. 手动删除残留草稿：`gh api --method DELETE repos/QGPHST/wuthering-waves-axis/releases/<RELEASE_ID>`（或 UI 删除草稿）；
  4. 重新运行同一 commit/标签的 workflow（`Re-run jobs` 或重新触发 workflow_dispatch 不会发布；要发布需重新跑这次 tag push 的 run 的 publish job 或重新走正式标签发布流程），**不要**删除或移动已推送标签，**不要**覆盖任何已发布的 Release。
- **publish 在 PATCH 公开之后失败**（公开发布后响应校验或 `releases/latest` 校验失败）：不要再次运行 publish（前置 guard 会发现该 tag 已有 Release 并拒绝）。人工检查 Release 页面：若已公开但未标记 latest，在页面勾选「Set as the latest release」；若资产异常，按事故流程人工处理，不覆盖其他版本。Release 一经公开不会自动回退为草稿。
- **已发布版本 / v1.0.3**：`Refuse to modify any existing release` 步骤在创建草稿前就会因标签已存在 Release 直接失败，不会改动、覆盖或删除 v1.0.3 及任何历史 Release。
- **校验器摘要**：构建与发布阶段写入 `$GITHUB_STEP_SUMMARY` 的 Markdown 表包含每个制品的大小与 SHA-256、`latest.yml` 版本/路径/大小/SHA-512、blockmap 块数与覆盖字节、提交 SHA，可直接人工对照。

## 8. 未验证范围与回退办法

- 未执行：真实 `electron-builder` 打包、真实发布/上传、任何 GitHub API/Release/凭据操作、标签创建、提交、推送、安装器运行、GitHub Runner 实测、`actionlint`。
- 未修改：`.github/workflows/release.yml`、`package.json`、`package-lock.json`、`tests/run-all.mjs`、`build/installer/*`、任何现有 `dist/` 文件、发布说明文件与并行 Agent 产物。
- 回退办法：删除本轮新增的 4 个文件即可完全恢复原状（无任何现有文件被改动）：
  - `docs/1.1.0/updates/release.candidate.yml`
  - `docs/1.1.0/updates/Agent-D-handoff.md`
  - `tools/verify-update-artifacts.mjs`
  - `tests/unit/update-artifacts.test.js`
- 发布说明不影响旧流程：本轮未修改 `.github/release-notes/1.1.0.md` 及历史发布说明；主 Agent 若在 1.1.0 发布说明中提及新发布流程，应说明候选工作流仅在主 Agent 审核接入后生效，旧流程在接入前保持不变。