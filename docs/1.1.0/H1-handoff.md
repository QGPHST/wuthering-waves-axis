# WWAxis 1.1.0 · H1 版本同步与发布准备交接

> **历史交接**　以下为切版前的检查结果。主工作区已切换至 1.1.0，草案已合并，当前状态见[验收清单](README.md)。

> 交接时状态　**H1 已完成允许范围内的检查、草案、工具修复与验证；前置复核未通过，未切版。** 版本号保持 `1.0.3`；未修改 `package.json` / `package-lock.json` / 主进度清单 / 生效中的 `.github/workflows/release.yml` / 现有 README / CHANGELOG / 架构与设计文档；未执行 H2；未提交、未推送、未创建或移动标签、未正式打包、未发布 GitHub Release。
> 仅使用临时 `userData`、临时配置与通用合成样例；未读取、修改、截图或复制 `examples/axes/` 个人样例。
> 保留工作区其他 Agent 的全部既有成果；本轮 H1 自身只改动/新增下文第 9 节列出的文件。

## 1. 接手基线

- 分支：`main`；HEAD：`df534de`（`ci: 在干净构建机上准备 Electron 并从原标签重建 [release v1.0.3]`）；已发布起点 `v1.0.3`（`6d7dd46`）。
- 接手时 `git status --short -- . ':(exclude)examples/axes/**'`：**56 个已修改文件** + 既有未跟踪资源（`assets/brand/`、`css/` 7 个新样式、`docs/`、`js/` 14 个新模块、`overlay/view.js`、`tests/e2e/` 10 个、`tests/perf/` 6 个、`tests/unit/` 7 个等）。全部保留，未执行 reset / clean / stash / 批量还原 / 暂存 / 提交。
- 接手时已修改文件：`css/style.css`、`data/character-index.js`、`data/i18n-en-base.js`、`data/i18n-en-overlay.js`、`desktop/runtime/v4.js`、`index.html`、`js/app-axis-editor-tools.js`、`js/app-axis-editor.js`、`js/app-axis-file.js`、`js/app-axis-io.js`、`js/app-dialogs.js`、`js/app-editor-layout.js`、`js/app-files.js`、`js/app-language.js`、`js/app-overlay-bridge.js`、`js/app-roster.js`、`js/app-settings-input.js`、`js/app-shell.js`、`js/app-shortcuts.js`、`js/app-skills-panel.js`、`js/app-statusbar.js`、`js/app-step-panel.js`、`js/app-team-bar.js`、`js/axis-file.js`、`js/axis-v4.js`、`js/character-packs.js`、`js/i18n-rules.js`、`js/i18n.js`、`js/main.js`、`js/share.js`、`js/simulator.js`、`js/timeline-render.js`、`js/timeline-virtual.js`、`js/timeline.js`、`overlay/core.js`、`overlay/edit-bar.js`、`overlay/overlay.css`、`overlay/overlay.html`、`overlay/overlay.js`、`overlay/play.js`、`overlay/pointer.js`、`overlay/render.js`、`overlay/skin.css`、`package.json`、`tests/e2e/main-window.test.js`、`tests/e2e/overlay.test.js`、`tests/perf/budget.mjs`、`tests/perf/measure.js`、`tests/run-all.mjs`、`tests/unit/axis-file.test.js`、`tests/unit/dom-contract.test.js`、`tests/unit/overlay-appearance.test.js`、`tests/unit/share.test.js`、`tests/unit/timeline-history.test.js`、`更新计划.md`、`更新路线图.md`。`package.json` 已有 P2 追加的 `test:perf:memory:overlay-default` / `dual` 等既有改动，不属于 H1。
- 接手时未跟踪资源：见第 5.4 节候选文件清单；`examples/axes/` 为未跟踪且未被 `.gitignore` 排除的个人样例目录（未读取内容，源码打包按路径排除）。
- 接手时 `package.json`、`package-lock.json` 顶层及 `packages[""]` 版本均为 `1.0.3`。

## 2. 前置检查结论：角色技能图标（未通过，未切版）

### 2.1 结论与执行边界

**技能图标尚未补齐，切版前置条件未满足。** 按 `H1-agent.md` 执行边界，本轮保持版本号 `1.0.3`，未修改生效版本、生效工作流与正式发布说明文件，把切版留给主 Agent 确认；已完成完整核对、文档 / 发布说明 / 工作流草案、源码打包工具修复、隔离环境验证与全量回归。

- 未发现技能图标 Agent 的交付记录或新增素材：`assets/skills/` 仍是 Git 已跟踪的 507 张 PNG（与 HEAD 一致，无修改 / 未跟踪 PNG）；`docs/1.1.0/` 只有品牌图标压缩包 `WWAxis-icons.zip` 与 `WWAxis-icons/` 源文件目录，没有技能图标包。
- `assets/avatars/README.md` 与 `角色数据.md` 自身也记录 8 个角色暂无完整技能图标目录。
- **缺口表**（真实缺图，未把通用占位或动作回退算作补齐）：

| 分类 | 期望 | 实际 | 缺口 / 判定 |
| --- | --- | --- | --- |
| 技能目录 / 角色 ID | 61 | 61 个目录，与 `data/characters.js` 的 61 个 ID 一一对应 | 通过；无缺失 / 多余 / 大小写冲突 / 目录内大小写重名 |
| 普攻 `normal.png` | 61 | 61/61 | 通过；按武器类型复用 5 种 SHA256（长刃 / 臂铠 / 迅刀 / 佩枪 / 音感仪），奥古斯塔单独 1 张（`69cfc5c900`），属有效复用 / 专属素材 |
| 声骸 `echo.png` | 61 | 61/61 | 通过；61 文件 38 个唯一哈希，重复组对应同声骸 / 同类技能（如维里奈 / 白芷 / 釉瑚 / 卜灵 4 人同图），无通用占位迹象 |
| 共鸣技能 `resonance.png` | 61 | 55/61 | **真实缺 6 人**：`ciaccona` 夏空、`qingxiao` 清宵、`xin` 心、`suoming` 锁暝、`jingran` 景燃、`lili` 莉莉 |
| 共鸣解放 `ultimate.png` | 61 | 55/61 | **真实缺 6 人**：同上 6 人 |
| 协奏 `assist.png` | 61 | 53/61 | **真实缺 8 人**：上述 6 人 + `augusta` 奥古斯塔、`zani` 赞妮 |
| 重击 `heavy` | 61 个动作可用 | 60 人有效复用 `normal.png` + `augusta` 覆盖 `heavy.png` | 通过；`CHARACTER_ACTION_ICONS.augusta.heavy = 'heavy'` 指向的 `assets/skills/augusta/heavy.png` 存在且可解码；其余按 `SKILL_ICON_ACTION.heavy = 'normal'` 有效复用 |
| 闪避 / 跳跃 | 通用动作 | `assets/icons/actions/dodge.png` / `jump.png` | 允许的通用回退；两文件存在、可解码 |
| 详情附加卡 `circuit` / `outro` / `passive1` / `passive2` | 各 61 | `circuit` 53、`outro` 52、`passive1` 53、`passive2` 53 | **真实缺图**：`circuit / passive1 / passive2` 缺 8 人（`ciaccona`、`qingxiao`、`augusta`、`xin`、`suoming`、`jingran`、`lili`、`zani`）；`outro` 缺 9 人（上述 8 人 + `lynas` 琳奈） |
| 专属扩展图标 | `CHARACTER_EXTRA_ICONS` 共 10 张 | `zani` 5/5、`augusta` 5/5 | 通过 |
| 通用动作 / 键帽素材 | `ACTION_ICON_PATH` 10 项、`KEY_ICON_PATH` 8 项 | 10/10、8/8 存在且有效 | 通过 |

缺失角色汇总：

| 角色 ID | 名称 | 缺失项 |
| --- | --- | --- |
| `ciaccona` | 夏空 | `resonance`、`ultimate`、`assist`、`circuit`、`outro`、`passive1`、`passive2` |
| `qingxiao` | 清宵 | 同上 7 项 |
| `xin` | 心 | 同上 7 项 |
| `suoming` | 锁暝 | 同上 7 项 |
| `jingran` | 景燃 | 同上 7 项 |
| `lili` | 莉莉 | 同上 7 项 |
| `augusta` | 奥古斯塔 | `assist`、`circuit`、`outro`、`passive1`、`passive2`（已有 `heavy` / `resonance` / `ultimate` 与 5 张专属扩展） |
| `zani` | 赞妮 | `assist`、`circuit`、`outro`、`passive1`、`passive2`（已有 `resonance` / `ultimate` 与 5 张专属扩展） |
| `lynas` | 琳奈 | `outro` |

### 2.2 核对范围与证据

- 数据与映射：`data/characters.js`（61 名，49 五星 + 12 四星）、`data/constants.js` 的 `SKILL_ICON_ACTION`、`CHARACTER_ACTION_ICONS`、`CHARACTER_EXTRA_ICONS`、`NO_GAME_ICON_ACTIONS`、`ACTION_ICON_PATH`、`KEY_ICON_PATH`、`getSkillIconPath` / `getSkillAssetPath` / `resolveSkillIcon`。
- 解析路径：主窗口 `js/app-skills-panel.js`、`js/app-axis-editor.js`、`js/app-char-detail.js`、`js/timeline-lane-view.js`、`js/image-fallback.js`；悬浮窗 `overlay/overlay.html` 加载 `data/constants.js` → `overlay/core.js` 的 `skillIconPath()` / `assetUrl()` → `overlay/render.js` 的 `.art-skill` / `.art-fallback`（缺图由 `image-fallback` 移除 `<img>` 露出动作简称）。悬停 / 悬浮窗均按同一 `resolveSkillIcon` 映射取图，路径经 `assetUrl` 提升到项目根。
- 路径与解码：61 个目录与期望文件名大小写精确匹配；507 张 PNG 全部校验签名、IHDR/IDAT/IEND、每块 CRC、zlib 解压、扫描线长度与 filter 字节，**0 损坏**；另用 Electron 45.7.0 `nativeImage.createFromPath` 解码 572 张栅格素材（507 技能 + 61 头像 + 4 品牌 ICO/PNG），**572/572 可解码**。头像 61/61 均为 128×128，无多余文件。
- 尺寸观察（不阻塞，但供后续统一素材参考）：507 张技能 PNG 尺寸并非完全统一——128×128 373 张、127×127 28 张、128×127 28 张、127×128 33 张、129×128 25 张、129×127 13 张、64×64 6 张、144×144 1 张。
- 未确认范围：未对 507 张素材逐一与游戏内技能美术做目视比对，仅核对路径映射、文件名、哈希复用关系、解码与抽查显示；无法排除同名错图，需图标 Agent / 人工最终复核。

### 2.3 单元测试与通用队伍抽查

- `npm.cmd run test:unit:data`：**25/25 通过**（退出码 0）；`npm.cmd run test:unit:pack-sync`：**4/4 通过**（退出码 0）。
- 通用队伍抽查（临时 userData / 临时后端 / 合成队伍 `camellya` 椿、`zani` 赞妮、`augusta` 奥古斯塔；悬浮窗另加 `ciaccona` 夏空；未使用个人样例）：
  - **主窗口经典布局技能卡，游戏原图 `game`**：椿 9/9 张图加载成功；赞妮 `assist` 的 `<img>` 按预期移除并露出文字占位「协」，其余加载成功（重击复用 `normal.png`）；奥古斯塔 `assist` 露出「协」占位，`heavy` 加载专属 `assets/skills/augusta/heavy.png`，其余加载成功。
  - **主窗口自绘模式 `action`**：三名角色 27/27 张动作图标（含 `switch.svg`、`dodge.png`、`jump.png`）全部加载成功，不读取缺失的专属 PNG。
  - **悬浮窗 `?preview=1` 重新渲染自定义 6 步轴，游戏原图**：椿 `normal` / `resonance`、奥古斯塔 `heavy` / `normal` 读取对应 `assets/skills/...` 并加载成功；赞妮 `assist`、夏空 `resonance` 缺图时 `.art-skill` 被移除、`.art-fallback` 显示「协」/「技」，键帽与模块布局保持。
  - **悬浮窗自绘模式**：上述 6 步全部切到 `assets/icons/actions/*.svg` 并加载成功，缺图角色同样有通用动作图标，无破图。
  - 抽查测试中仅为验证懒加载状态临时把测试页图片改为 eager，不改变生产代码；控制台仅有一条既有 CSP `frame-ancestors` meta 提示，与图标无关。

## 3. 品牌图标核对（单独报告）

- `assets/brand/` 为**未跟踪**目录（`git ls-files assets/brand` 为空），共 5 个文件：
  - `icon.ico`（242,013 B）：合法 ICO，10 个图像项（16/20/24/32/40/48/64/96/128 BMP + 256 PNG），偏移 / 大小有效。
  - `favicon.ico`（15,086 B）：合法 ICO，3 个 BMP 图像项（16/32/48）。
  - `tray.ico`（43,006 B）：合法 ICO，7 个 BMP 图像项（16/20/24/32/40/48/64）。
  - `icon.png`（1,337,713 B）：PNG 1024×1024，RGBA 8-bit，CRC / 解压校验通过。
  - `logo.svg`（3,737 B）：SVG 完整，`viewBox="0 0 1254 1254"`。
  - Electron `nativeImage` 解码 4 个栅格文件全部成功。
- 交付来源：`docs/1.1.0/WWAxis-icons.zip` 根目录 5 个文件与 `assets/brand/` SHA256 完全一致；zip 另有 `WWAxis-master.png` 与 `png/WWAxis-{16,20,24,32,40,48,64,96,128,192,256,512}.png`；`docs/1.1.0/WWAxis-icons/` 目录保留源文件（`WWAxis-master.png` + `png/WWAxis-{16..1024}`，含 1024）。这些源文件未复制进 `assets/brand/`。
- 实际引用 / 打包状态（**文件存在不代表已生效**）：
  - `index.html` 没有 `<link rel="icon">`；`desktop/main.js` / `desktop/window-manager.js` 的 `BrowserWindow` 没有传入 `icon`；项目没有创建 `Tray`，`tray.ico` 未引用。
  - `server/server.js` 静态白名单允许 `/favicon.ico`，但仓库根目录无 `favicon.ico`（仅 `assets/brand/favicon.ico`），访问会 404；`logo.svg` 未被页面 / CSS 引用（顶栏仍用 `assets/icons/ui/brand.svg` 遮罩）。
  - `package.json` 的 `build` / `win` 无 `icon` 字段，electron-builder 继续使用默认 Electron 图标；`README.md` / `README.en.md` 仍写「exe 使用默认 Electron 图标」，与现状一致。
- **结论**：品牌图标目前只是未跟踪、未接入的候选素材，安装包 / 窗口 / 桌面快捷方式 / 托盘图标均未生效。主 Agent 如决定在 1.1.0 启用，需将 `assets/brand/`（以及是否纳入 `docs/1.1.0/WWAxis-icons*` 源文件）纳入候选提交，并补 `index.html`、`BrowserWindow.icon`、`package.json` `win.icon` 等引用后在 H2 用真实安装包复验；本轮未擅自接入。

## 4. 版本 / 更新检查 / 旧版本残留核查

- 当前应用版本一致性（切版前）：`package.json` 第 3 行、`package-lock.json` 顶层第 3 行与 `packages[""].version` 第 9 行均为 `1.0.3`；`lockfileVersion: 3`；依赖版本未动。
- 动态版本路径（切版无需改代码）：`desktop/ipc/update-ipc.js` 的 `updateConfigPayload` 使用 `app.getVersion()`；`desktop/updater.js` / `auto-update.js` 读取 `app.getVersion()`；`js/app-update.js` 关于页显示 `v + info.version`（浏览器模式显示「浏览器模式」）；`server/server.js` 的 `/api/health` 读取 `package.json` 版本；`package.json` 的 portable / nsis `artifactName` 使用 `${version}`；`tools/package-source.mjs` 已在 `--head` 模式改为读取 HEAD 版本。
- 切版时需改的硬编码 / 文案（详见 [本地版本收尾记录](README.md)）：`package.json` 第 3 行、`package-lock.json` 第 3 / 9 行、`index.html` 第 717 行更新清单示例、`README.md` / `README.en.md` 构建名与版本摘要、`设计文档.md` 第 26 / 858 行、`CHANGELOG.md` 第 4 行、`changelogs/README.md` 第 19 / 37 行、`文件架构.md` 第 20 行；保留全部历史 1.0.3 记录、发布说明、升级回退链接、测试夹具及 `package-lock.json` 里依赖自身的 1.0.3 字符串。
- 版本检查 / 下载名：`desktop/updater.js` 仅校验清单版本并返回下载地址，清单示例中的 `WWAxis-1.0.3-setup.exe` 与 `version: 1.0.3` 是唯一需要随切版更新的示例；electron-builder 产物名随 `${version}` 自动为 `WWAxis-1.1.0-portable.exe` / `setup.exe`，源码脚本在 `--head` 模式下随目标提交 `package.json` 生成 `WWAxis-1.1.0-source.zip`。
- 旧版本残留 / 文档冲突发现（未修改，交主 Agent）：
  - `CHANGELOG.md` 第 4 行与 `changelogs/README.md` 第 19 行旧规则仍把 1.1.0 描述为「架构升级（多轴并行 / 条件编辑器）」，与当前真实 1.1.0 范围冲突；草案已给替换文本，多轴并行 / 条件编辑器保留为待排期。
  - `README.md` / `README.en.md`、`文件架构.md`、`设计文档.md` 仍保留 1.0.3 / 旧悬浮窗视觉描述（音乐弹窗风、向右小三角、短指针等），需在切版时按 `H1-doc-updates.draft.md` 同步。
  - `index.html` 关于页列表写「输入跟随为可选只读监听（默认关闭）」，但 `desktop/settings.js` 的 `DEFAULTS.inputFollow.enabled = true`、`README.md` 均写默认识别键鼠；这是既有文案不一致，建议主 Agent 在切版前统一说明（本轮未改）。
  - 相对链接检查：使用脚本检查 `README.md` / `README.en.md` / `CHANGELOG.md` / `changelogs/*.md` / `文件架构.md` / `设计文档.md` / `更新计划.md` / `更新路线图.md` / `角色数据.md` / `docs/1.1.0/*.md` 共 195 条相对链接 / 图片，**0 条失效**（含本轮 5 个 H1 文档）。

## 5. GitHub Actions 审查、工作流草案与源码包

### 5.1 现有 `.github/workflows/release.yml` 问题（未修改生效文件）

1. `on.push.tags: ['v1.0.3']`、`env.RELEASE_TAG: v1.0.3` 写死旧版本。
2. `push.branches: [main]` + `paths: ['.github/workflows/release.yml']` + build job `if` 中 `contains(github.event.head_commit.message, '[release v1.0.3]')` 是为 1.0.3 重建保留的 main 提交信息发布通道，普通分支 / 提交信息可绕过标签进入发布准备。
3. `actions/checkout` 固定 `ref: refs/tags/${RELEASE_TAG}`：手动 `workflow_dispatch` 只能检出旧 `v1.0.3` 标签，无法验证当前候选提交，依赖已存在的旧标签。
4. `publish` job 仅 `needs: build`，没有 `if: github.event_name == 'push' && github.ref == 'refs/tags/v1.1.0'` 限制；在 1.0.3 逻辑下手动构建也会尝试发布；且未校验发布 job 只在目标标签 push 时运行。
5. 缺少：tag 与检出提交一致性（`git rev-parse refs/tags/...^{commit}`）、触发提交 `github.sha` 与 HEAD 一致性、`package-lock.json` 顶层及 `packages[""]` 版本一致性、发布说明路径存在性、源码 ZIP 文件名 / 前缀 / 内含 `package.json` 版本 / 禁止路径校验。原逻辑只比较 tag 与 `package.json` 版本并复制发布说明。
6. 需保留的契约：Windows x64 portable + NSIS 安装版 + 源码 ZIP + `release-notes.md`；`--publish never`；`--config.electronDist=node_modules/electron/dist`；`npm ci`；`node -e "const exe=require('electron'); ..."` 解析 Electron；`npm run dist:source -- --head`；上传缺失即失败（`if-no-files-found: error`）；发布前检查四个文件非空并打印 `sha256sum`；`gh release create ... --verify-tag --latest --notes-file release-notes.md`；最小权限（顶层 `contents: read`，仅 publish job `contents: write`）。

### 5.2 工作流草案

上轮准备的草案已合并到[发布工作流](../../.github/workflows/release.yml)。

- 触发：`push.tags: ['v1.1.0']` + `workflow_dispatch`；顶层 `env.RELEASE_TAG: v1.1.0`；顶层 `permissions: contents: read`。
- checkout：`fetch-depth: 0`、`fetch-tags: true`、`persist-credentials: false`；`ref: ${{ github.event_name == 'workflow_dispatch' && github.sha || github.ref }}`（标签 push 检出触发标签引用，手动构建检出当前候选提交，不依赖正式标签）。
- `Verify version, lockfile and release notes`（Node）：要求 `package.json.version === '1.1.0'`、`package-lock.json.version` 与 `packages[""].version` 一致、`.github/release-notes/1.1.0.md` 存在；复制到 `dist/release-notes.md`；显式检查 `$LASTEXITCODE`。
- `Verify tag and checked out commit`（pwsh）：`HEAD === github.sha`；仅当 `EVENT_NAME == push` 时要求 `GITHUB_REF === refs/tags/v1.1.0`、`git rev-parse refs/tags/v1.1.0^{commit}` 存在且等于 HEAD，并记录 `git cat-file -t`；手动构建跳过标签检查并明确 publish 不会运行。
- build：保留 `npm ci`、Electron 解析、`npx --no-install electron-builder --win portable nsis --x64 --publish never --config.electronDist=node_modules/electron/dist`、`npm run dist:source -- --head`。
- `Verify release artifacts and source archive`（pwsh）：检查 `dist/WWAxis-1.1.0-portable.exe`、`-setup.exe`、`-source.zip`、`release-notes.md` 存在且非空；用 `System.IO.Compression.ZipFile` 检查源码 ZIP 的 `WWAxis-1.1.0-source/package.json` 版本为 1.1.0、含 `.github/release-notes/1.1.0.md`、不含 `examples/axes/` / `server/data/` / `node_modules/` / `coverage/` / `dist/` / `.log` / `.env` / 密钥等禁止路径。
- upload-artifact：精确上传四个产物路径，`if-no-files-found: error`，`compression-level: 0`，保留 3 天。
- publish：`needs: build`，`if: github.event_name == 'push' && github.ref_type == 'tag' && github.ref == 'refs/tags/v1.1.0' && needs.build.result == 'success'`；仅此 job `permissions: contents: write`；下载 artifact，检查三个附件与 `release-notes.md` 非空，打印 `sha256sum`，`gh release create "$RELEASE_TAG" ... --verify-tag --latest --notes-file release-notes.md`。

### 5.3 触发条件结果矩阵（静态预期）

| 触发 | build | publish | 说明 |
| --- | --- | --- | --- |
| push 标签 `v1.1.0` 且标签指向提交满足版本 / 锁 / 说明 | 运行；校验 tag → HEAD、版本与产物 | 运行并发布 GitHub Release | 唯一允许正式发布的路径 |
| push 标签 `v1.1.0`，但 package / lock 版本不符、缺发布说明、tag 指向提交 ≠ checkout HEAD 或 `github.sha` ≠ HEAD | 校验步骤失败，不上传 | 不运行（needs 失败 / if 不成立） | 不会发布 |
| push 普通分支 `main` / `master` / feature | 不触发 | 不触发 | 已移除 `branches` / `paths` 与 `[release v1.0.3]` 提交信息通道 |
| push 其他标签（`v1.0.3`、`v1.1.0-rc` 等） | 不触发 | 不触发 | 仅允许 `v1.1.0` |
| 手动 `workflow_dispatch` 在当前候选提交 | 运行；校验 HEAD == `github.sha`、版本 / 锁 / 说明并构建上传 artifact | **不运行**（`event_name` 非 push） | 仅构建验证，不依赖未创建标签 |
| 手动 `workflow_dispatch` 在旧 `1.0.3` 提交 | 版本校验失败，不上传 | 不运行 | 不会误发布旧版本 |
| 手动 `workflow_dispatch` 即使选择了标签引用 | build 按 `github.sha` 检出并校验版本，跳过 tag 解析 | 不运行 | 仍不发布 |

### 5.4 静态与本地逻辑验证

- YAML 解析通过：`jobs = build, publish`，触发 `push, workflow_dispatch`；无 `branches:`、无 `release v1` / `head_commit` 旧通道；保留 `--publish never`、`electronDist=node_modules/electron/dist`、`dist:source -- --head`。
- PowerShell 语法解析通过（2 个 `pwsh` 块）；在临时合成 Git 仓库运行验证脚本：tag `v1.1.0` 匹配 HEAD（push）→ 通过；无标签手动构建 → 通过并提示不发布；tag 指向旧提交 / `github.sha` 不符 → 退出 1；`package.json` 仍为 1.0.3 → 退出 1；缺 `.github/release-notes/1.1.0.md` → 退出 1。
- 未在线触发任何 GitHub Actions；未在真实仓库创建提交或标签。

### 5.5 `tools/package-source.mjs` 修复与隔离测试

**发现的问题**：原脚本在 `--head` 模式下仍从**工作区** `package.json` 读取 `PKG.version` 来决定输出文件名、ZIP 前缀与提交信息；若工作区版本与 HEAD 不同（例如工作区已改版本 / 旧 HEAD），会产出「文件名带工作区版本、内容来自 HEAD」的错配包。原 `FORBIDDEN` 未覆盖个人样例、运行时数据与密钥；默认工作区模式 `git add -A` 会把未忽略的 `examples/axes/` 个人样例收进临时树。

**本轮修改（仅 `tools/package-source.mjs`）**：
- `HEAD_ONLY` 早期判定；`--head` 时通过 `git show HEAD:package.json` 读取目标提交版本，并校验 `x.y.z` 格式；输出文件名 `WWAxis-<version>-source.zip`、前缀 `WWAxis-<version>-source/`、提交信息统一使用该版本；工作区模式仍读取工作区 `package.json`（保持显式设计：默认模式包含未提交改动，不在共享工作区执行正式打包）。
- 新增并保留 `git` 仓库 / JSON / 版本错误处理。
- `FORBIDDEN` 增加 `^examples\/axes\//`、`^server\/data\//`、`(^|\/)\.env(\..*)?$`、`(^|\/)id_(rsa|ed25519|ecdsa)(\.pub)?$`、`\.(pem|key|p12|pfx)$`；原有 `node_modules/coverage/dist/.git`、`test-output-*.txt`、`tests/perf/report.json`、`*.log` 保留。已跟踪的禁止文件会让脚本以非零退出并列出路径。
- 工作区模式 `git add -A -- . ':(exclude)examples/axes/**' ':(exclude)server/data/**'` 显式跳过未跟踪个人样例与运行时数据。

**隔离临时 Git 仓库测试（未在真实仓库提交 / 标签）**：
- 合成 HEAD：`package.json` 1.1.0；工作区把 `package.json` 改成 9.9.9，修改 `index.html`，新增未跟踪 `js/untracked.js`、`examples/axes/personal.wwaxis`、`server/data/store.json`、`node_modules/...`、`coverage/...`、`dist/...`、`debug.log`、`tests/perf/report.json`、`.env`（`.env` 在合成 `.gitignore` 中）。
  - `node tools/package-source.mjs --head`：退出 0，输出 `dist/WWAxis-1.1.0-source.zip`；ZIP 前缀 `WWAxis-1.1.0-source/`；包内 `package.json` 版本 1.1.0、`index.html` 为 HEAD 内容；不含未提交 / 未跟踪 / `examples/axes` / `server/data` / `.env` / 依赖 / 覆盖率 / 构建物 / 日志 / 性能报告（10 个文件）。
  - 默认 `node tools/package-source.mjs`：退出 0，输出 `dist/WWAxis-9.9.9-source.zip`，包含工作区版本 / 内容与 `js/untracked.js`，仍排除 `examples/axes`、`server/data`、`.env`、依赖 / 覆盖率 / 构建物 / 日志 / 性能报告（11 个文件）。证明默认模式会收进未提交 / 未跟踪内容，正式发布必须在目标提交上使用 `--head`。
- 已跟踪 `examples/axes/sample.wwaxis`（HEAD 中）：`--head` 与默认模式均退出 1，报「以下生成物仍被 Git 跟踪，会污染源码包」。
- 未忽略且未跟踪的 `.env`：默认模式退出 1 并被禁止列表拦截；HEAD 版本格式非法（`not-a-version`）：退出 1。
- **真实仓库当前状态**：`examples/axes/` 未跟踪且未被 `.gitignore` 忽略；`server/data/` 由 `.gitignore` 忽略但脚本仍显式跳过；`coverage/`、`dist/`、`node_modules/`、`tests/perf/report.json`、`*.log` 已被 `.gitignore` 忽略且 `FORBIDDEN` 兜底；未发现已跟踪的禁止路径。`assets/brand/`、`docs/1.1.0/WWAxis-icons*`、`WWAxis-icons.zip` 未跟踪，是否进入候选提交由主 Agent 决定（进入后在 `--head` 包中可见）。
- **正式源码包须等候选提交形成后**：由主 Agent 在目标提交 / 目标标签运行 `npm run dist:source -- --head`（不要在共享工作区用默认模式）；当前 HEAD `df534de` 仍为 1.0.3 基线，不能视为 1.1.0。

### 5.6 候选文件清单（待主 Agent 在目标 SHA 上复核 / 纳入提交）

当前 `git status --porcelain -uall -- . ':(exclude)examples/axes/**'`：**57 个已修改文件**（其中 56 个为接手前既有改动，另有 H1 修改的 `tools/package-source.mjs`）+ **156 个未跟踪文件**（其中 5 个为 H1 新增文档 / 草案；`docs/1.1.0` 下共 106 个文件含参考图 / 截图 / 源文件）。候选提交应纳入：

- **修改（57）**：第 1 节列出的 56 个既有文件 + `tools/package-source.mjs`；特别注意 `package.json` 已有 P2 脚本改动、`tests/run-all.mjs` 已接入新增测试、`index.html` 已加载新脚本，不要丢弃。
- **新增代码 / 样式（22）**：`css/{character-drawer,practice,skills-bar,step-edit,step-warnings,timeline-keys,timeline-lanes}.css`；`js/{app-character-drawer,app-character-drawer-view,app-practice,app-step-edit,character-drawer-model,practice,skills-panel-model,step-warnings,timeline-delegation,timeline-keys,timeline-keys-view,timeline-lanes,timeline-lane-view,timeline-summary}.js`；`overlay/view.js`。
- **新增测试 / 诊断（23）**：`tests/unit/{character-drawer,practice,skills-panel-model,step-warnings,timeline-batch,timeline-keys,timeline-lanes}.test.js`；`tests/e2e/{character-drawer.test.js,editor-advanced.test.js,editor-compatibility.test.js,editor-keys-warnings.test.js,editor-parity.js,practice-overlay.js,practice.test.js,skills-bar.test.js,step-edit.js,with-page-focus.js}`；`tests/perf/{memory-budget.mjs,memory-dual-window.js,memory-overlay-default.js,memory-overlay.js,memory-profile.js,memory-stress.js}`。`tests/perf/report.json` 是被忽略的生成物，不提交。
- **新增文档 / 截图（`docs/1.1.0/**`，106 个文件）**：原有阶段交接与设计记录（含 `README.md`、`G1/G2/O1-O6/P1/P2/...`）、`docs/1.1.0/README.md` 引用的 14 张 `o16-*.png` 与 A1–G2 截图、`overlay-reference/` 8 张参考图、P1 / P2 的 `*-before/after/review.json` 等；本轮新增 `H1-handoff.md`、`H1-release-notes-1.1.0.draft.md`、`H1-changelog-1.1.0.draft.md`、`H1-doc-updates.draft.md`、`H1-release-workflow.draft.yml`。`docs/1.1.0/WWAxis-icons/` 与 `WWAxis-icons.zip` 是品牌图标源文件 / 打包副本，可按仓库体积策略决定是否提交（不提交不影响应用；如要保留交付记录可提交）。
- **资源（待定）**：`assets/brand/` 5 个未跟踪文件（见第 3 节；未引用、未打包进 exe 图标；纳入提交前主 Agent 需确认是否接入引用，或在发布前明确保持「默认 Electron 图标」）。
- **明确排除（不得暂存 / 打包）**：`examples/axes/**`（未跟踪个人样例，未读取）；`server/data/**`（运行时数据）；`node_modules/`、`coverage/`、`dist/`、`tests/perf/report.json`、`test-output-*.txt`、`*.log`、`.env`、密钥 / 证书文件。`.gitignore` 仅作辅助，已跟踪的禁止文件由 `package-source.mjs` 拦截，主 Agent 暂存前请按路径复核。

## 6. 隔离环境 Electron 依赖冷下载 / 安装验证

- 环境准备：本机默认 Node 为 v26.13.1；为贴近工作流 Node 22，从 `nodejs.org` 下载最新 Node `v22.24.0` Windows x64 zip 到独立临时目录 `%TEMP%\wwaxis-h1-node22\`，用官方 `SHASUMS256.txt` 校验 zip SHA256 一致后解压；`node -v` = `v22.24.0`，`npm -v` = `10.9.9`。工作流实际运行于 `windows-latest` + `actions/setup-node@v4 node-version: 22`，本地无法等同于 GitHub Runner，但 Node 22 主版本已复现。
- 隔离目录：`%TEMP%\wwaxis-h1-clean-default-20261221-132328`；**只复制** `package.json`、`package-lock.json`（当时版本 1.0.3；本 H1 未升版本，依赖与锁文件内容即候选的依赖基线），没有复制或引用项目原有 `node_modules`。
- 独立空缓存：`npm_config_cache=<tmp>\npm-cache`（初始空）、`ELECTRON_CACHE=<tmp>\electron-cache`（初始空）、`electron_config_cache=<tmp>\electron-cache`、`ELECTRON_BUILDER_CACHE=<tmp>\electron-builder-cache`；清除 `ELECTRON_SKIP_BINARY_DOWNLOAD`、`ELECTRON_OVERRIDE_DIST_PATH`、`ELECTRON_RUN_AS_NODE`、`ELECTRON_FORCE_IS_PACKAGED`、`CI`、`ELECTRON_MIRROR` / `npm_config_electron_mirror` 后执行。未删除或改动用户系统缓存。
- `npm.cmd ci --foreground-scripts`（Node 22.24.0 / npm 10.9.9）：**退出 0**，`added 394 packages, and audited 395 packages`；`uiohook-napi@1.5.5` `node-gyp-build` 与 `electron-winstaller` 安装脚本正常。说明：Electron 45.7.0 的 npm 包不再带 `postinstall`，二进制是在首次 `require('electron')` 时由 `install.js` 懒下载；因此 `npm ci` 后 `node_modules/electron/dist/electron.exe` 尚不存在，需要执行工作流中的 Electron 解析命令。
- **默认下载源（GitHub Releases）**：执行 `node -e "const fs=require('node:fs');const exe=require('electron');fs.accessSync(exe);console.log(exe,fs.statSync(exe).size)"` → **退出 1**，`Downloading Electron binary...` 后 `TypeError: fetch failed`（访问 GitHub release 下载连接被重置；`curl` 预检同样 `Recv failure: Connection was reset`）；`node_modules/electron/dist` 未生成，临时 `electron-cache` 未产生文件。未禁用 TLS、未绕过完整性检查。
- **安全恢复（镜像）**：记录失败后设置 `ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/` 重试同一命令 → **退出 0**，`@electron/get` 从镜像下载并校验；输出 `...\node_modules\electron\dist\electron.exe 250777088`。
  - 二进制：`<tmp>\node_modules\electron\dist\electron.exe`，250,777,088 字节；`path.txt` = `electron.exe`；`.\node_modules\.bin\electron.cmd --version` 输出 `v45.7.0`（退出 0）。
  - 临时 Electron 缓存首次真正写入：`<tmp>\electron-cache\3736d69bfb32272e86076ab960ef108e6d4af259ec4a80ceb0688fd879604055\electron-v45.7.0-win32-x64.zip`（158,514,720 字节）。下载前该目录为空，故 Electron 二进制属于**真冷下载**（镜像源，不是 GitHub 源，也未命中用户系统缓存）。
  - npm 临时缓存由本次安装从默认 registry `https://registry.npmjs.org/` 新鲜填充（882 个文件、35,145,492 字节）；镜像重试只重新触发了 Electron 二进制下载，npm 包来自本次测试自己刚填充的临时缓存，没有复用项目 `node_modules` 或用户缓存。
  - 安装结果版本：electron 45.7.0、electron-builder 26.18.1、eslint 10.17.0、uiohook-napi 1.5.5、electron-updater 6.8.11。npm 输出现有依赖审计 16 vulnerabilities（15 moderate / 1 high，来自既有依赖树），不属 H1 版本升级范围，未擅自升级依赖。
- 结论：**隔离空缓存下依赖安装成功；Electron 二进制在默认 GitHub 源因本机网络失败，使用 README 记录的 npmmirror 镜像后冷下载并校验成功**。这不等同于 GitHub Actions 托管 Runner 的实际下载测试；正式工作流首次运行时需确认 Runner 能访问默认源或配置对应镜像。未修改工作流默认源，也未将镜像硬编码进提交。

## 7. 全量回归与验证结果

环境：Windows x64，清除 `CI`、`ELECTRON_RUN_AS_NODE`、`ELECTRON_FORCE_IS_PACKAGED`、`WW_OVERLAY_RECYCLE_MS`、`PRACTICE_MEMORY`、截图目录环境变量后在共享工作区串行执行；未并行运行 Electron 测试；未删减测试、未放宽门槛、未修改测试断言。

| 命令 | 结果 |
| --- | --- |
| `npm.cmd run test:unit:data` | 通过，25/25（退出 0） |
| `npm.cmd run test:unit:pack-sync` | 通过，4/4（退出 0） |
| `npm.cmd run lint` | 通过，0 error / 0 warning（退出 0） |
| `npm.cmd run test:unit:contract` | 通过，18/18（退出 0） |
| `npm.cmd run test:unit:structure` | 通过，7/7（退出 0）；全部模块在 500 有效行 / 700 原始行预算内（最大 `app-character-drawer.js` 486/561） |
| `npm.cmd run verify` | **退出 0**：ESLint、覆盖率、全量测试、性能预算全部通过 |
| `git diff --check` | 退出 0（仅有仓库既有 LF→CRLF 提示，无空白错误） |
| 相对链接检查 | 195 条相对链接 / 图片，0 条失效 |

- **全量测试**：单测 **1,600 项**（36 套件）+ Electron 集成测试 **685 项** = **2,285 项通过 / 0 失败**（覆盖率阶段的单测不重复计）。Electron 分项：悬浮窗 223、主窗口 172、角色抽屉 19、分轨 / 技能栏 / 单步编辑 52、D2 高级编辑 61、E1 按键谱与 E2 警告 34、跟练与悬浮窗联测 31、G1 兼容与体验 93。
- **覆盖率（c8，门槛行 / 语句 / 函数 ≥80%、分支 ≥70%）**：Statements 90.81%（6,784 / 7,470）、Branches 79.38%（1,787 / 2,251）、Functions 85.17%（316 / 371）、Lines 90.81%（6,784 / 7,470）。与 P2 / O1–O6 既有记录一致。
- **性能预算（`npm run test:perf`，门槛保持首屏 <700 ms、每视图 ≥55 fps、预算内存 <250 MB）**：
  - 热首屏 **56 ms**；200 步三人分轨 **240.1 fps**（481 帧 / 2004 ms，滚动 1172 px）；200 步按键谱 **234.6 fps**（470 帧 / 2004 ms，滚动 1172 px）。
  - 按键谱全轴遍历 11 帧：覆盖 200/200 索引、同帧重复 0、空窗 0、可见空白 0、挂载 40–60、首步可达 / 末步可达 / 末步可选均为 true；逻辑分组 40、初始挂载 40；反复切换 4 轮后 DOM 2408 → 2408、时间轴节点 420 → 420。
  - 预算内存（Browser 102.2 + Tab 135.5）**237.7 MB** < 250 MB；分阶段参考：热首屏后 221.1 MB、分轨滚动后 230.2 MB、按键谱滚动后 253.5 MB、反复切换后 237.7 MB；全部进程工作集 426.7 MB（GPU 136.9、Utility 52.1，仅供参考，不参与双进程预算）。`tests/perf/report.json` 已刷新（`.gitignore` 产物，不提交）。
- **测试结果写入**：`tests/perf/report.json` 仅作为本地验证产物更新；无其他测试文件被 H1 修改。

## 8. 已准备的文档草案（切版时由主 Agent 应用）

| 草案 | 目标 / 用途 |
| --- | --- |
| [发布工作流](../../.github/workflows/release.yml) | 已合并。仅标签推送可发布，手动构建不发布。 |
| [发布说明](../../.github/release-notes/1.1.0.md) | 已合并。待更新技能图标与实际升级验证结果。 |
| [版本记录](../../changelogs/1.1.0.md) | 已合并。保留原有版本记录。 |
| [项目说明](../../README.md) | 已同步中英文说明、架构、设计、计划与路线图。 |

- 草案内容已按实际实现与实测编写；未虚构发布日期、签名、下载可用性或真实设备结果。正式发布前请把图标缺口、品牌图标是否接入、实际发布日期与 H2 产物结果补入。

## 9. H1 逐文件改动

| 文件 | 改动 |
| --- | --- |
| `tools/package-source.mjs` | 修复 `--head` 从 HEAD 读取 `package.json` 版本 / 文件名 / 前缀；新增路径排除与禁止项；校验版本格式；临时仓库隔离测试通过（见第 5.5 节） |
| `docs/1.1.0/H1-handoff.md`（新增） | 本交接报告 |
| `docs/1.1.0/H1-release-workflow.draft.yml`（新增） | 发布工作流草案，未生效 |
| `docs/1.1.0/H1-release-notes-1.1.0.draft.md`（新增） | 玩家发布说明草案 |
| `docs/1.1.0/H1-changelog-1.1.0.draft.md`（新增） | 1.1.0 更新日志草案 |
| `docs/1.1.0/H1-doc-updates.draft.md`（新增） | 文档更新与版本同步草案 |
| `tests/perf/report.json`（忽略文件） | `verify` 刷新，不纳入提交 |

未修改：`package.json`、`package-lock.json`、`index.html`、`README.md`、`README.en.md`、`CHANGELOG.md`、`changelogs/README.md`、`文件架构.md`、`设计文档.md`、`更新计划.md`、`更新路线图.md`、`.github/workflows/release.yml`、`docs/1.1.0/README.md`、业务 JS / CSS / 测试断言 / 素材。

## 10. 剩余风险与未验证范围

1. **图标前置未通过**：8 名角色缺完整技能图标（6 人缺共鸣技能 / 解放，8 人缺协奏，附加卡 8–9 人缺失），`assets/skills/` 未新增素材；建议主 Agent 让图标 Agent 补齐并对 507 张现有图 + 新增图做映射 / 解码 / 显示 / 美术复核后再恢复切版。
2. **品牌图标未生效**：`assets/brand/` 未跟踪且未被任何页面 / 窗口 / 托盘 / electron-builder `win.icon` 引用；exe 仍默认 Electron 图标；`assets/brand/` 与 `docs/1.1.0/WWAxis-icons*` 是否纳入提交需主 Agent 决定，若接入需补引用与 H2 实测。
3. **发布工作流仍是旧版**：生效 `.github/workflows/release.yml` 仍为 `v1.0.3` 专用逻辑（含 main 提交信息通道、固定旧标签 checkout、无条件 publish job）；未替换为草案，切版时必须替换并复审。当前未在线触发远程工作流 / Release。
4. **切版尚未发生**：版本号仍 `1.0.3`；当前 HEAD `df534de` 不是 1.1.0 目标提交；候选提交尚未形成，无法在真实仓库验证 `npm run dist:source -- --head` 的 1.1.0 输出、标签解析或手动 dispatch；待主 Agent 在候选 SHA 上复核并执行。
5. **冷安装网络差异**：本机默认 GitHub Electron 下载 `fetch failed`，使用 npmmirror 镜像成功；GitHub Actions Windows Runner 默认源下载未实际在线验证。完整 `npm ci` 在 Node 22.24.0 通过，但未在 `windows-latest` 上实际运行构建 / 打包（H2 范围）。
6. **真实环境未测**：真实游戏内悬浮窗置顶 / 穿透 / 锁定 / 跟练、实体键鼠拖动 / 滚轮、物理多屏混合 DPI、真实输入法候选窗、真实自定义角色包缺图与极长名称、1.0.3 覆盖安装 / 便携替换升级均未实测；自动化仅用 CDP 模拟缩放、测试桥、单屏与通用合成样例。
7. **内存挑战目标未全部达成**：详见第 7 节与 `P2-memory-comparison.md`；250 MB 为反复切换后的预算采样门槛，不约束全过程峰值（本次按键谱滚动后参考读数 253.5 MB）。不将挑战目标写成硬门槛或已完成。
8. **既有文案不一致**：`index.html` 关于页「输入跟随…默认关闭」与 `desktop/settings.js` 默认 `inputFollow.enabled = true` / README「默认识别键鼠」冲突；主 Agent 切版前可一并统一（本轮未改）。
9. **依赖审计提示**：隔离安装 npm 报告 16 vulnerabilities（15 moderate / 1 high）属于既有依赖树，H1 未升级依赖或改锁文件；是否处理由主 Agent 决定。

## 11. 下一步（主 Agent）与 H2 验收事项

1. **补齐并验收图标**：补齐第 2 节缺口表（`ciaccona`、`qingxiao`、`xin`、`suoming`、`jingran`、`lili`、`augusta`、`zani`、`lynas` 对应缺项），运行图标映射 / 解码 / 显示抽查，更新 `assets/avatars/README.md`、`角色数据.md` 与 H1 缺口记录；确认后恢复 H1 切版。
2. **决策品牌图标**：是否纳入 `assets/brand/` / `docs/1.1.0/WWAxis-icons*` 并接入 `index.html` favicon、`BrowserWindow.icon`、`package.json win.icon`；如不接入，保持文档「默认 Electron 图标」说明。
3. **按草案切版**（工作区保留其他 Agent 改动，不整文件回退）：
   - `package.json` / `package-lock.json` 两处版本改 `1.1.0`（不运行改锁命令）；`index.html` 更新清单示例改 `1.1.0`。
   - 复制 `H1-release-workflow.draft.yml` → `.github/workflows/release.yml`；复制 `H1-release-notes-1.1.0.draft.md` 正文（删提示块）→ `.github/release-notes/1.1.0.md`；复制 `H1-changelog-1.1.0.draft.md` → `changelogs/1.1.0.md` 并填实际发布日期。
   - 按 `H1-doc-updates.draft.md` 更新 `README.md`、`README.en.md`、`CHANGELOG.md`、`changelogs/README.md`、`文件架构.md`、`设计文档.md`、`更新计划.md`、`更新路线图.md`；保留历史 1.0.3 记录；`docs/1.1.0/README.md` 主进度与 H1/H2 勾选由主 Agent 更新。
   - 重新检查 `docs/1.1.0/H1-release-notes` 中图标限制与品牌说明，确认无「已发布 / 可下载」提前声明。
4. **提交前检查**：核对第 5.6 节候选清单与 `git status`；确认不暂存 `examples/axes/**`、`server/data/**`、`node_modules/`、`coverage/`、`dist/`、`tests/perf/report.json`、日志、`.env` / 密钥；在候选提交（目标 SHA）复核工作流触发矩阵与 `--head` 源码包。
5. **重跑验证**：清除 `CI` / `ELECTRON_RUN_AS_NODE` 等后串行运行 `npm.cmd run lint`、`npm.cmd run test:unit:data`、`npm.cmd run test:unit:pack-sync`、`npm.cmd run test:unit:contract`、`npm.cmd run test:unit:structure`、`npm.cmd run verify`、`git diff --check`；在隔离临时 Git 仓库 / 干净检出验证 `npm run dist:source -- --head` 得到 `WWAxis-1.1.0-source.zip`（前缀 `WWAxis-1.1.0-source/`、包内版本 1.1.0、无禁止路径）。
6. **H2 本地验收（本轮不做）**：在目标提交构建 `WWAxis-1.1.0-portable.exe`、`WWAxis-1.1.0-setup.exe`、`WWAxis-1.1.0-source.zip`；本地验证安装版 / 便携版 / 源码包解压后 `npm ci` + `npm start`；用独立存档验证从 1.0.3 升级覆盖安装后读取旧轴、设置、队伍与角色包；核对附件名、发布说明、SHA256、已知限制；保留 1.0.3 发布页、标签与回退途径；收到正式发布指令后才推送 `v1.1.0` 标签并触发工作流 / 发布。
7. **可选实测**：真实游戏内悬浮窗、实体键鼠、混合 DPI 多屏、真实输入法、真实角色包缺图 / 极长名称；按实际记录更新发布说明，不要用模拟结果替代。

## 12. 中文简述

- **已完成**：完整阅读指定交接文件；核对 61 角色 / 507 张技能 PNG 的 ID、映射、大小写、解码、特殊形态与主窗口 / 悬浮窗显示，确认缺口并运行 data / pack-sync 单测与通用队伍双模式抽查；核对 `assets/brand/` 与图标 zip / 源文件、引用和打包状态；完成版本 / 更新检查 / 旧版本残留核查；完成现有发布工作流逐项审查、v1.1.0 工作流草案、触发矩阵、静态与临时仓库逻辑验证；修复 `tools/package-source.mjs` 的 `--head` 版本来源与隐私 / 文件边界并在临时 Git 仓库验证；使用 Node 22.24.0 + 独立空缓存完成隔离 `npm ci` 与 Electron 冷下载验证（默认 GitHub 源失败，npmmirror 镜像成功）；准备玩家发布说明、1.1.0 更新日志、文档与版本同步草案；完成 `lint`、契约 / 结构单测、`verify` 全量回归（2,285 项通过、行覆盖率 90.81%、分支 79.38%、性能门槛全部通过）、`git diff --check` 与 195 条相对链接检查。
- **未完成 / 未实测**：技能图标未补齐（切版前置未通过，版本保持 `1.0.3`；未改生效工作流、未升版本、未改现有 README / 日志 / 架构设计文档 / 主进度）；品牌图标未接入；未生成正式 1.1.0 安装包 / 便携版 / 源码包（仅临时合成仓库测试脚本）；真实游戏 / 实体键鼠 / 物理多屏混合 DPI / 真实输入法 / 升级安装未实测；GitHub 托管 Runner 上默认 Electron 下载未在线验证；H2 未执行。
- **下一步需要主 Agent 做**：先补齐并验收技能图标、决定品牌图标与 `assets/brand/` 提交范围；按 `H1-doc-updates.draft.md` 与三个切版草案同步版本号、文档、发布说明与工作流；复核候选文件清单并在目标提交 / 标签完成 `--head` 源码包与 H2 本地安装 / 升级 / 打包验收；收到发布指令后再推送标签、发布并核对下载附件；本轮不提交、不推送、不发布，保留 v1.0.3 发布页与回退途径。
