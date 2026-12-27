# RC-3 · WWAxis 1.1.0 内置推荐轴与发行示例轴

日期：2026-12-28 · 状态：**5 套合成教学示例已交付并校验通过；未修改共享入口；未提交**。

## 0. 结论

- 已建立独立发行目录 `examples/release/1.1.0/`，与个人轴目录 `examples/axes/` 完全隔离。
- 交付 5 套 `.wwaxis` v4 合成教学示例（基础轮切、启动/循环、多形态、多模态同奏、长按/组合键），均带队伍、说明、难度、模态、适用条件、来源/授权、兼容版本与“未游戏实测”标记。
- `tests/release-examples/verify.cjs` 只读校验：**344 / 344 项通过**。
- **没有访问 `examples/axes/`**，没有把测试夹具包装成实战推荐轴，没有把示例描述为最优/毕业轴。
- 未修改 `package.json`、`index.html`、共享推荐轴模块、preload 或 IPC 注册；精确接线方案见第 5 节。

## 1. 交付文件

| 文件 | 说明 |
| --- | --- |
| `examples/release/1.1.0/01-basic-rotation.wwaxis` | 吟霖/长离/忌炎，基础三人轮切，10 启动 + 10 循环 |
| `examples/release/1.1.0/02-startup-loop.wwaxis` | 莫宁/爱弥斯/达妮娅，启动轴/循环轴，16 + 11 |
| `examples/release/1.1.0/03-multiform.wwaxis` | 爱弥斯/莫宁/安娜，多形态与多模态，15 + 9 |
| `examples/release/1.1.0/04-concert.wwaxis` | 心/锁暝/今汐，同奏模态，14 + 11 |
| `examples/release/1.1.0/05-hold-combo.wwaxis` | 长离/吟霖/维里奈，长按/组合键/双键，10 + 7 |
| `examples/release/1.1.0/manifest.json` | 清单：角色、难度、模态、步数、说明、条件、来源/授权、SHA-256、分享大小 |
| `examples/release/1.1.0/README.md` | 使用、导入、校验、分发说明 |
| `examples/release/1.1.0/SOURCES.md` | 来源与授权表、缺失实战样例说明 |
| `tools/build-release-examples.cjs` | 可复现生成器（固定 `created`，只写发行目录） |
| `tools/release-examples-runtime.cjs` | 在 Node vm 中装载真实 AxisFile/Share/角色数据 |
| `tests/release-examples/verify.cjs` | 只读校验脚本 |
| `docs/1.1.0/release-candidate/RC-3-example-axes.md` | 本交接 |

## 2. 示例内容

| 文件 | 场景 | 队伍 | 难度 | 模态 | 文件 / 分享负载 |
| --- | --- | --- | --- | --- | --- |
| 01 | 基础三人轮切 | 吟霖 / 长离 / 忌炎 | 入门 | — | 3,838 B / 1,376 B |
| 02 | 启动轴与循环轴 | 莫宁 / 爱弥斯 / 达妮娅 | 进阶 | 爱弥斯 聚爆、达妮娅 集谐 | 5,582 B / 2,332 B |
| 03 | 多形态与多模态 | 爱弥斯 / 莫宁 / 安娜 | 进阶 | 爱弥斯 聚爆、安娜 恒谐 | 4,997 B / 2,076 B |
| 04 | 共鸣模态（同奏） | 心 / 锁暝 / 今汐 | 进阶 | 心 同奏 | 5,115 B / 2,120 B |
| 05 | 长按与组合操作 | 长离 / 吟霖 / 维里奈 | 入门 | — | 3,306 B / 1,164 B |

覆盖：中文批注、启动/循环双段、多形态键（`form-switch` / `combo-thrust` / `enhanced-heavy` / `ultimate2`）、角色模态（聚爆/集谐/恒谐/同奏）、长按 `holdMs`、`Ctrl+KeyE` 组合键、双键任一、手柄跟练提示。所有循环段 `loopCount: 1`，避免无限循环。

## 3. 来源与授权

- 全部为 **WWAxis contributors 原创合成教学示例**，通过真实 `AxisFile.create/serialize/parse` 与 `Share.encodeAxis/decodeAxis` 生成。
- 授权：`LicenseRef-MITNC-1.0`（与项目一致）。
- 不含个人轴、第三方作者轴、用户存档、游戏美术/音频/文本资源；角色 ID/名称/形态键引用仓库公开数据，游戏权利归权利人所有。
- `gameVerified: false`：**未经过真实游戏逐帧验证**；不得在 UI 中标注“最优”“毕业”“实测”。
- 详细逐文件表见 `examples/release/1.1.0/SOURCES.md`。

## 4. 自动化校验

运行：

```bash
node tests/release-examples/verify.cjs
```

结果：**344 项通过 / 0 失败**。覆盖：

- `.wwaxis` v4 格式、512KB 上限、文件 SHA-256/字节数与 manifest 一致。
- 队伍 1–3 人、无重复、角色 ID 真实存在、角色名一致。
- 每段 ≤200 步、步骤类型/动作/切人目标合法、切人目标在队伍中。
- 形态键已在 `CHARACTER_EXTRA_ICONS` 登记、动作兼容、`assets/skills/{id}/{variant}.png` 实际存在；基础动作图标存在或可回退全局动作图标。
- 轴级模态合法且角色在队伍中（爱弥斯 fusion、达妮娅 jixie、安娜 hengxie、心 concert）。
- 无 `C:\`、`/Users/`、IPv4、邮箱、token/secret/password、`examples/axes`、云端空间标识。
- 导入 → 导出 → 重新导入稳定，导出文本与源文件逐字节一致。
- 分享编码/解码：team、双段步数、动作、形态、提示、长按、双键/按键、modal、loopCount、iconStyle 全部一致，分享负载 <128KiB。
- manifest 与目录无清单外 `.wwaxis`，来源/授权/未实测字段完整。

## 5. 发布集成边界与精确接线方案

本次**未修改**以下共享入口：`package.json`、`index.html`、`js/axis-file.js`、`js/share.js`、`js/recommend.js`、`desktop/main-preload.js`、`desktop/ipc/register-all.js`、`tests/run-all.mjs`。建议主 Agent 按下列方式接线。

### 5.1 随安装包分发（推荐）

在 `package.json` 的 `build.extraResources` 追加（保持现有项不变）：

```json
{
  "from": "examples/release/1.1.0",
  "to": "examples/1.1.0",
  "filter": ["*.wwaxis", "manifest.json", "README.md", "SOURCES.md"]
}
```

- 开发态路径：`path.join(app.getAppPath(), 'examples', 'release', '1.1.0')`
- 打包态路径：`path.join(process.resourcesPath, 'examples', '1.1.0')`
- 放在 `extraResources` 而不是 `build.files`，避免被打进 asar 后无法作为普通文件读取；不复制到用户数据目录。

### 5.2 只读 IPC 服务

新增 `desktop/example-axes.js`（建议）：

- `createExampleAxesService({ rootDir })`：读取 `manifest.json`，只返回清单元数据；`read(file)` 只接受清单中存在的文件名（`path.basename(file) === file`），读取上限 512KB，拒绝路径穿越；不写文件、不列目录外内容。
- `registerExampleAxesIpc(ctx)`：`example-axes:list`、`example-axes:read`；沿用 S3 的主窗口顶层 frame 校验（`event.sender === main.webContents && event.senderFrame === main.webContents.mainFrame`）。
- 错误只返回 `{ ok:false, error:'NOT_AVAILABLE' | 'BAD_REQUEST' | 'TOO_LARGE' }`，不回传绝对路径。

### 5.3 preload 与 UI

`desktop/main-preload.js` 的 `wwDesktop` 增加：

```js
exampleAxes: {
  list: () => ipcRenderer.invoke('example-axes:list'),
  read: (file) => ipcRenderer.invoke('example-axes:read', file)
}
```

UI 入口建议放在现有「导入轴」附近：

1. 按钮文案「示例轴」；`window.wwDesktop?.exampleAxes` 不存在时隐藏（旧页面不受影响）。
2. 打开只读列表（名称/队伍/难度/摘要/来源标记），用户选择后读取文本。
3. 复用 `AppAxisFile.importAxisFromText(text, '内置示例')` 或现有导入确认流程；**必须由用户确认队伍与导入**，不自动 `applyAxis`、不写 localStorage、不覆盖草稿。
4. 在列表/预览中显示「合成教学示例 · 未游戏实测」，不显示“最优/毕业”。

### 5.4 测试入口

在 `tests/run-all.mjs` 增加一组：

```js
const releaseExamplesCode = await run(
  process.execPath,
  ['tests/release-examples/verify.cjs'],
  '只读校验 · RC-3 发行示例轴'
);
```

并在 `unitCode` 条件链加入 `releaseExamplesCode === 0`。可选在 `package.json` 增加：

```json
"test:unit:release-examples": "node tests/release-examples/verify.cjs"
```

## 6. 缺失的实战样例

- 当前仓库没有**获得明确授权**的真实实战轴；本次只交付合成教学示例。
- 建议主 Agent 向用户收集 3–6 套可分发实战轴时，逐套记录：作者/来源、授权范围、游戏验证版本、队伍与练度、武器/声骸条件、是否允许随安装包分发。
- 收到后按 `SOURCES.md` 的字段补充，重新运行生成器与校验器，并更新 manifest/SHA-256。
- 禁止从 `examples/axes/` 个人轴库采集，禁止把测试夹具直接包装为实战推荐。

## 7. 风险与限制

1. 示例为教学合成轴，未经过游戏实测；不代表伤害最优或官方推荐。
2. `.wwaxis` v4 需要 WWAxis 1.1.0+；旧客户端可能无法读取，不应在 1.0.x 中宣传为可用。
3. 形态键/模态依赖 1.1.0 的角色素材与 `CharacterModes` 注册；后续若改名需同步重新生成并校验。
4. 未修改共享入口，因此**当前 UI 还看不到示例轴**；需要主 Agent 完成第 5 节接线。
5. 示例目录约 23KB（5 个轴 + manifest + 说明），适合随安装包分发，不需要云服务或额外下载。

## 8. 主 Agent 后续动作

- [ ] 审核 5 套示例内容与来源/授权表。
- [ ] 按 5.1–5.4 接线 `extraResources`、只读 IPC、preload、UI 与测试入口。
- [ ] 在安装器中确认 `resources/examples/1.1.0/` 存在，且启动时不自动导入。
- [ ] 收集用户授权的真实实战轴后补充，并重新运行 `node tests/release-examples/verify.cjs`。
- [ ] 若同意本次交付，再将新增文件纳入 RC 分支提交；当前未提交、未推送。
