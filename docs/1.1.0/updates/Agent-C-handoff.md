# Agent C 交接 · U4 本地数据持久化、旧数据迁移、升级前备份与恢复

**范围**：WWAxis 1.1.0 更新专项 U4。本地服务端口从固定 `3789` 退到随机端口后，浏览器 `localStorage` 按「协议 + 主机 + 端口」隔离，旧源的队伍、每队轴、草稿与偏好会读不到；本任务用 `userData/update-data/` 下与端口无关的稳定存档解决迁移，并提供升级前完整备份、完整性校验、最近 3 份保留、失败回滚与异常阻断升级。

**约束遵守**：版本保持 `1.1.0`；未打包、未提交、未推送、未发布；所有测试只使用 `os.tmpdir()` 临时目录与合成数据，未读取或修改真实用户存档、真实 `userData`、个人样例与现有 `data/`；未改 `desktop/main.js`、`desktop/ipc/register-all.js`、`desktop/main-preload.js`、`index.html`、`js/main.js`、`package.json`、`tests/run-all.mjs`（由主 Agent 统一接线）。

---

## 1. 文件清单

### 1.1 新增主进程模块 `desktop/update-data/`（均未接入 `desktop/main.js`，等主 Agent 接线）

| 文件 | 行数 | 职责 |
| --- | --- | --- |
| `constants.js` | 83 | 格式常量、数据版本 `DATA_VERSION=1`、路径常量、`STORAGE_MARKER_KEY`、`ORIGINAL_PORT=3789`、`LIMITS`、15 个 `localStorage` 业务键白名单 `STORAGE_KEYS`、`KEY_LABELS` |
| `util.js` | 260 | `stableStringify`、`sha256Hex`、`normalizeSnapshot`、`hashSnapshot`、路径越界判断 `isInside` / `validateRelPath` / `resolveWithin`、`lstatOrNull`、`assertNoLinksBelow`（逐级拒绝符号链接 / junction）、`safeBaseName`、`writeAtomic`（同目录临时文件 + `fsync` + `fstat` 大小校验 + `rename`）、`readJsonOrNull`、`makeBackupId` 等 |
| `archive-schema.js` | 300+ | 存档 / 快照 / 迁移 / 标记严格校验，`computeChecksum`，`CONFLICT_FORMAT` |
| `archive.js` | 402 | 稳定存档读写与状态机：`load` / `writeArchive` / `bootstrap` / `sync` / `ackHydrate` / `resolveConflict` / `describe` |
| `managed-files.js` | 250+ | 受管文件收集、轴目录解析（默认或 `overlay-settings.json` 自定义绝对路径）、升级安全目录检查、备份清单条目校验、恢复目标解析、`inventory` |
| `backup-verify.js` | 180+ | `BACKUP_ID_RE`、备份清单 envelope 校验、`createBackupVerifier`（`readManifest` / `verifyBackupDir` 全量重算 SHA-256） |
| `backup.js` | 430 | 备份管理器：`createBackup` / `listBackups` / `verifyBackup` / `pruneBackups` / `restoreBackup` / `markUpgradePending` / `getPendingUpgrade` / `clearUpgradePending` / `getState` / `inventory` / `checkUpgradeSafety` |
| `index.js` | 302 | 门面 `createDataGuard(options)`：串行 Promise 队列，汇总存档、备份、恢复、`prepareUpgrade`、`status`、`inventory` |
| `ipc.js` | 75 | `registerUpdateDataIpc(ctx, guard)`，注册 13 个 `update-data:*` 通道；`module.exports.CHANNELS` 列出通道名 |

模块均不依赖 `electron`，可离线单测。依赖方向：`constants → util → archive-schema → archive`，`constants → util → managed-files → backup-verify → backup`，`index → archive + backup`，`ipc → guard`（未直接 require Electron，只读取 `ctx.ipcMain`）。

### 1.2 新增渲染层模块

| 文件 | 行数 | 职责 |
| --- | --- | --- |
| `js/update-data.js` | 545（限额 545） | 全局 `UpdateData`：写入观察器、启动 bootstrap、hydrate、串行 sync、flush、启动确认、备份/恢复桥封装；Node 下可 `require` |

### 1.3 修改的既有文件（仅加写入通知钩子，不改业务逻辑）

| 文件 | 改动 |
| --- | --- |
| `js/storage.js` | 新增 `notifyUpdateData(key)`；`safeSet` 成功后通知；`clearDraft` 的 `removeItem` 后通知 |
| `js/app-teams.js` | `saveStore` 的 `setItem` 成功后通知 `STORE_KEY` |
| `js/team-axis.js` | `createStore.saveAll` 的 `setItem` 成功后通知对应 key |

三处钩子都有 `typeof UpdateData !== 'undefined'` 守卫，即使 `js/update-data.js` 未加载也不抛错。`js/update-data.js` 还通过补丁 `Storage.prototype.setItem/removeItem/clear`（测试 / 非浏览器环境退回包裹实例方法）捕获**所有**白名单键写入，因此其余模块（设置、主题、语言、面板宽度、GPU 模式、首次引导等）无需逐处加钩子。

### 1.4 新增测试（全部合成数据 + `os.tmpdir()`，结束清理）

| 文件 | 断言数 | 覆盖 |
| --- | --- | --- |
| `tests/unit/update-data-archive.test.js` | 97 | 首次迁移、端口变化、旧数据优先、空数据且原端口被占 → 迁移待定、待定迁移完成/完成空迁移、稳定存档覆盖新端口空数据、合法清空、空队伍、并发保存与 flush、冲突与冲突副本、`resolveConflict` 两选项、损坏 JSON / 校验和错 / 白名单外键 / 非字符串 → `archive_corrupt`、版本过新、读取失败、EPERM/ENOSPC 原子失败保留原文件、中文路径、`prepareUpgrade` 成功与异常阻断 |
| `tests/unit/update-data-backup.test.js` | 96 | 备份清单与 SHA-256 校验、轴文件 / 悬浮窗设置 / 角色包 / 稳定存档 / 自定义轴目录、中文与长文件名、最近 3 份保留、待升级引用保护、损坏备份不删、外部目录确认、恢复成功与 `requiresReload`、恢复失败回滚、回滚失败保留目录、安全备份失败、链接越界拒绝、安装目录内数据目录检查、自定义轴目录 |
| `tests/unit/update-data-renderer.test.js` | 67 | 白名单与桌面端一致、迁移 / 换端口、待定迁移不篡改新端口数据、冲突、损坏阻断、合法清空、写入钩子上报与微任务合并、`flush`、桥异常与缺失降级、备份/校验/恢复后 `force` hydrate + `ackHydrate`、`confirmStartup` 清除待升级、冲突选择 |

---

## 2. 数据保护范围

### 2.1 `localStorage` 业务白名单（15 键，两端逐项一致，测试会比对）

`wuthering_axis_draft_v1`（当前草稿）、`wuthering_axis_teams_v1`（自定义队伍与活动队伍）、`wuthering_axis_team_axes_v1`（每队轴）、`wuthering_axis_lib_v1`（轴库）、`wuthering_axis_groups_v1`（分组）、`wuthering_axis_settings_v1`（设置与主题）、`wwaxis_lang`、`wwaxis_target_length`、`wwaxis_timeline_pps`、`wwaxis_editor_layout`、`wwaxis_editor_sidebar_w`、`wwaxis_editor_inspector_w`、`wwaxis_settings_collapsed_v1`、`wwaxis_gpu_mode`、`wwaxis-first-run-v1`。

内部同步标记键 `wwaxis_update_data_sync_v1` 记录「本来源已同步到的 `archiveId` + `revision`」，不属于业务白名单，不参与比较。

### 2.2 受管文件（`inventory()` 返回全部 5 类）

| 类别 `id` | 位置 | 说明 |
| --- | --- | --- |
| `archive` | `userData/update-data/archive.json` | 稳定存档（唯一必需文件） |
| `overlay-settings` | `userData/overlay-settings.json` | 悬浮窗设置 |
| `store` | `userData/data/store.json`（打包后 `app.getPath('userData')/data/store.json`，即现有 `WW_AXIS_DATA_DIR`） | 后端存储 |
| `packs` | `userData/character-packs/*.json`（顶层非递归） | 用户导入的角色包 |
| `axis-files` | 默认 `userData/axis-files/*.wwaxis`；若 `overlay-settings.json` 的 `files.axisDir` 为绝对路径则用自定义目录 | 自定义轴文件 |

说明：
- 不解析 `.wwaxis` 内容，备份与恢复按原始字节复制并校验 SHA-256，因此 `.wwaxis` v1–v4 及未来旧版文件保持原样兼容。
- 不从磁盘删除备份之外新增的轴文件；恢复只覆盖备份清单里列出的文件。
- 自定义轴目录若在 `userData` 之外，备份会记录 `external: true` 与绝对路径；恢复覆盖已存在同名外部文件时必须显式 `confirmExternal: true`。

---

## 3. 磁盘格式（`userData/update-data/`）

```
userData/update-data/
├── archive.json                 # 稳定存档（带校验和 envelope）
├── pending-upgrade.json         # 升级前写入的待升级标记，启动确认成功后清除
├── state.json                   # 备份管理器内部状态（如果启用）
├── conflicts/
│   └── conflict-<时间戳>-<hash8>.json   # 冲突副本，只增不覆盖
└── backups/
    └── bk-<UTC时间戳>-<hex>/
        ├── manifest.json        # 备份清单（带校验和 envelope）
        └── files/…              # 实际复制的数据文件
```

### 3.1 envelope

```json
{
  "format": "wwaxis-update-archive | wwaxis-update-backup | wwaxis-pending-upgrade",
  "version": 1,
  "algorithm": "sha256",
  "checksum": "<对 payload 的 stableStringify 计算>",
  "payload": { }
}
```

### 3.2 稳定存档 payload（`archive.json`）

- `archiveId`：随机稳定 ID，跨端口不变。
- `revision`：每次写入递增。
- `migration`：`{ status: 'complete' | 'pending', pendingPort, pendingOrigin, completedOrigins }`。
- `pendingHydrate`：`true` 时下次启动强制把稳定存档 hydrate 回 `localStorage`（备份恢复后走这条路）。
- `restoredFrom`：`{ backupId, at }`（若由恢复写入）。
- `data`：`{ format: 'wwaxis-local-snapshot', keys: { <白名单键>: <原始字符串> } }`；缺失键表示应删除。
- 另有 `appVersion`、`updatedAt` 等元信息。

### 3.3 备份清单 payload（`manifest.json`）

`id`、`createdAt`、`reason`（`pre-upgrade` / `manual` / `pre-restore`）、`sourceVersion`、`targetVersion`、`dataVersion`、`files[{ id, kind, root, relPath, storedAs, external, size, sha256 }]`、`totalBytes`、`axisDir`、`axisDirCustom`、`warnings`、`checksum`。备份 ID 形如 `bk-20261226T...-ab12cd34`，匹配 `^bk-[A-Za-z0-9-]{4,80}$`。

### 3.4 待升级标记（`pending-upgrade.json`）

`{ backupId, fromVersion, toVersion, createdAt }`。存在期间：对应备份在清理时受保护（`protectedByPending: true`，不被保留 3 份策略删掉）；`createBackup` 的保留逻辑跳过该 ID；只有渲染层调用 `confirmStartup()` 且存档已通过启动读取校验后才会清除。

### 3.5 恢复回滚

恢复前把将被覆盖的原文件复制到 `update-data/.restore-rollback-*`，应用完成后删除；中途失败按逆序恢复并校验。回滚也失败时保留目录并在结果中返回 `rollbackDir`。

---

## 4. 主进程接口（`desktop/update-data/index.js`）

### 4.1 创建

```js
const { createDataGuard } = require('./update-data');

const dataGuard = createDataGuard({
  userDataDir: app.getPath('userData'),   // 必填
  installDir: path.dirname(app.getPath('exe')), // 可选，用于升级安全目录检查
  storeDir: path.join(app.getPath('userData'), 'data'), // 可选，真实数据目录
  appVersion: app.getVersion(),
  originalPort: 3789,                      // 可省略，默认 3789
  port                                      // 本次实际监听端口
});
```

所有写操作经内部 Promise 队列串行；`flush()` 等待队列中最后一次写入。

### 4.2 方法表

| 方法 | 用途 | 关键返回 |
| --- | --- | --- |
| `bootstrap({ snapshot, marker })` | 启动时由渲染层调用；主进程用自己绑定的 `port` 作为本次 origin，不信任渲染层端口 | `{ ok, action, ... }`，`action` 见 §4.3 |
| `sync({ snapshot, marker })` | 渲染层数据变化后同步到稳定存档 | `{ ok, archiveId, revision, action }`；拒绝过期标记或缺失标记的覆盖 → `ok:false, errorCode:'origin_archive_conflict'` |
| `ackHydrate()` | 渲染层应用完存档后确认，清 `pendingHydrate` 并推进 `revision` | `{ ok, archiveId, revision }` |
| `resolveConflict({ choice: 'archive' \| 'origin', snapshot })` | 用户选稳定存档或当前渲染层数据 | `{ ok, choice, snapshot? , marker?, archiveId?, revision? }` |
| `createBackup({ reason })` | `reason`：`pre-upgrade`（默认）/ `manual` / `pre-restore` | 成功 `{ ok:true, backup:{ id, createdAt, reason, sourceVersion, targetVersion, dataVersion, fileCount, totalBytes, verified:true }, warnings, pruned, protectedIds, risk }`；失败 `{ ok:false, errorCode:'backup_failed' \| 'unsafe_data_dir' \| 'backup_verify_failed', error, errors? }`。`pre-upgrade` 在数据目录位于安装目录内时拒绝 `unsafe_data_dir`（`manual` / `pre-restore` 只返回 `risk`） |
| `listBackups()` | 列出备份，**返回数组**（按 `createdAt` 降序） | `[{ id, valid, verified, protectedByPending, createdAt, reason, sourceVersion, targetVersion, dataVersion, fileCount, totalBytes, warnings, errors? }]`；`valid` 只表示清单可读，是否逐文件完好需 `verifyBackup(id)` |
| `verifyBackup(id)` | 全量重新计算清单与全部文件 SHA-256 | `{ ok, id, errors:[{ code, message }], filesChecked, totalBytes, manifest }`；清单版本过新时 `errors` 含 `code:'unknown_version'`（`restoreBackup` 会映射成 `errorCode:'backup_unknown_version'`）；非法 ID → `id_invalid`，缺失 → `backup_missing`，文件被改 → `stored_checksum` / `total_bytes` |
| `restoreBackup(id, { confirmExternal })` | 恢复 | 成功 `{ ok:true, backupId, safetyBackupId, restoredFiles, archiveRestored, requiresReload:true }`；失败见 §4.4 |
| `pruneBackups()` | 手动清理到最近 3 份成功备份 | `{ ok:true, pruned:[id], skipped:[{id,reason}], protectedIds:[id], kept:[id], keep:3 }` |
| `markUpgradePending({ backupId, fromVersion, toVersion })` | 先校验备份，再写待升级标记 | `{ ok:true, pending:{ backupId, fromVersion, toVersion, createdAt, appVersion } }`；失败 `backup_id_invalid` / `backup_verify_failed` / `pending_write_failed` |
| `getPendingUpgrade()` | 读标记（无、JSON 损坏或校验和不符均视为 `null`） | payload 对象或 `null` |
| `clearUpgradePending()` | 清除标记；存档未健康读取时拒绝 `archive_not_verified` | `{ ok:true, cleared:boolean }` |
| `checkUpgradeSafety()` | 检查 `userDataDir / storeDir / packsDir / axisDir` 是否位于 `installDir` 内 | `{ safe:boolean, risks:[{ code:'data_in_install_dir', id, label, path, installDir, message }] }` |
| `prepareUpgrade({ toVersion })` | **升级前完整流程**：安全目录 → 存档健康 → 创建并校验 `pre-upgrade` 备份 → 写待升级标记 | `{ ok:true, backup, pending }` 或 `{ ok:false, errorCode, error }` |
| `inventory()` | 数据清单（5 类文件 + 存档描述 + 待升级） | `{ format:'wwaxis-data-inventory', version, userDataDir, installDir, localStorageKeys:[{key,label}], managedFiles:[{id,kind,label,path,exists,count?,custom?,external?}], safety, archive, pendingUpgrade }` |
| `status()` | 完整状态快照 | `{ format:'wwaxis-data-status', version, appVersion, port, originalPort, archive, lastBootstrap, lastSync, migrationPending, conflict, backups:[...], latestBackup, pendingUpgrade, safety, paths:{userDataDir,archive,conflicts,backups} }` |
| `flush()` | 等队列 | `{ ok:true, idle:true }` |

> 注：`status()` / `inventory()` 不带 `ok` 字段，字段直接取用（结构亦见 `tests/unit/update-data-backup.test.js` 与 `update-data-archive.test.js`）。

### 4.3 `bootstrap` 判定顺序与 `action`

1. `archive.json` 不存在：
   - 渲染层有数据 → `migrated`（写存档，`migration.status='complete'`，并把原端口记入 `completedOrigins`）。
   - 渲染层为空且 `port !== originalPort`（原 `3789` 被占，换了新端口）→ 建 `migration.status='pending'` 存档并返回 `migration_pending`，**阻止新端口空数据回写覆盖旧源数据**。
   - 渲染层为空且 `port === originalPort` → `fresh`。
2. 存档有效：
   - `pendingHydrate === true` → `hydrate`（`force:true`，渲染层应用后 `ackHydrate`）。
   - `migration.status === 'pending'`：渲染层有数据 → 完成迁移 `migrated`；渲染层为空且回到原端口 → `migration_completed_empty`；否则 `migration_pending`。
   - 记录与存档一致 → `in_sync` / `adopted`。
   - 同源已同步代数继续写入（包括合法清空）→ `updated_from_origin`。
   - 空来源且无标记 → `hydrate`。
   - 其余（有数据且不同源 / 标记不符）→ `conflict`：写冲突副本 `conflicts/conflict-<ts>-<hash8>.json`（含 `originSnapshot` 与 `archiveSnapshot`，去重，不覆盖原存档），返回 `{ ok:false, action:'conflict', errorCode:'origin_archive_conflict', conflict:{...} }`。
3. 存档损坏 / 校验和不匹配 / 白名单外键 / 非字符串值 → `archive_corrupt`；`version > 1` → `archive_unknown_version`；读文件异常 → `archive_unreadable`。**均保留原文件、返回 `ok:false` 且阻止回写**，待用户选恢复备份。

### 4.4 错误码语义

| 错误码 | 场景 | 处理 |
| --- | --- | --- |
| `archive_corrupt` | 存档 JSON 损坏 / 校验和不符 / 含白名单外键或非字符串值 | 阻止回写，原文件保留；引导用户在设置恢复备份 |
| `archive_unknown_version` | 存档 `version > 1` | 阻止回写，提示版本过新 |
| `archive_unreadable` | 存档读取 IO 异常 | 阻止回写 |
| `migration_pending` | 旧端口数据尚未迁入（当前端口为空） | 不改本地数据，升级被 `prepareUpgrade` 阻断（`archive_unhealthy`） |
| `origin_archive_conflict` | 启动或 sync 时来源与存档分歧（含 stale marker） | 渲染层进入 `conflict` 状态，弹选择；`resolveConflict` 处理 |
| `archive_unhealthy` | `prepareUpgrade` 时存档状态不是 ok/missing | 阻断升级 |
| `unsafe_data_dir` | 数据目录位于安装目录内（升级会清空） | 阻止升级前备份 / 阻止升级；渲染层恢复仍可继续 |
| `external_confirmation_required` | 恢复到自定义外部轴目录且会覆盖已存在同名文件，未带 `confirmExternal:true` | **零改动**，UI 确认后带 `confirmExternal:true` 重试 |
| `backup_unknown_version` | 备份清单 `version > 1`（`verifyBackup` 返回 `errors[].code='unknown_version'`，`restoreBackup` 归一为该 errorCode） | 拒绝恢复/校验 |
| `backup_verify_failed` | `verifyBackup` 全量校验失败（文件被改 / 缺失 / 大小不符） | 拒绝恢复，提示备份损坏 |
| `backup_id_invalid` / `backup_missing` | 备份编号不合法 / 备份不存在 | 拒绝 |
| `pending_write_failed` / `pending_clear_failed` | 写 / 清待升级标记失败 | 升级前发生则阻断升级 |
| `safety_backup_failed` | 恢复前 `pre-restore` 安全备份失败 | 零改动，不执行恢复 |
| `restore_failed_rolled_back` | 恢复中途失败，已逆序回滚原文件并校验成功 | 数据回到恢复前状态 |
| `rollback_failed` | 恢复失败且回滚也失败 | 保留 `rollbackDir`，提示用户勿再写入并保留现场 |
| `target_unsafe` | 恢复目标含符号链接 / junction 越界或非普通文件 | 零改动 |
| `backup_failed` / `pending_mark_failed` | `prepareUpgrade` 中备份失败 / 写待升级标记失败 | 阻断升级 |
| `snapshot_invalid` / `bootstrap_failed` / `sync_failed` | 快照非法 / 内部异常 | 返回 `ok:false` |

### 4.5 备份与恢复行为要点

- 创建顺序：`.tmp-bk-*` 复制文件 → 逐个重读校验 SHA-256 → 写 `manifest.json` → `verifyBackupDir` → rename 为正式目录 → 再验证。任一步失败清理临时目录并返回 `ok:false`。
- 保留策略：按 `createdAt` 保留最近 **3** 份成功备份；损坏 / 校验失败的备份**不删除**（`pruned` 中跳过）；被待升级标记引用的备份受保护不清理。
- 恢复顺序：`verifyBackup` 全量校验 → 构造目标计划并 `assertNoLinksBelow` + `lstat` 普通文件（不安全 → `target_unsafe`，零改动）→ 外部覆盖确认（`external_confirmation_required`，零改动）→ 创建 `pre-restore` 安全备份（失败 → `safety_backup_failed`）→ 保存待覆盖原文件到回滚目录 → 逐文件原子写入并重读校验 → 若含 `archive` 则写 `pendingHydrate=true`、`restoredFrom`、`revision+1` → 清理回滚目录 → 返回 `requiresReload:true`。任一步抛错逆序回滚并校验：成功 `restore_failed_rolled_back`，失败 `rollback_failed` 并保留 `rollbackDir`。

---

## 5. IPC 与 preload

### 5.1 IPC 通道（`desktop/update-data/ipc.js`）

`registerUpdateDataIpc(ctx, guard)` 使用 `ctx.ipcMain`（已经过 `register-all.js` 的可信来源校验），只挑选白名单字段，不信任渲染层传入的端口 / 路径 / 版本：

| 渲染层调用 | 通道 | 主进程调用 |
| --- | --- | --- |
| `bootstrap(payload)` | `update-data:bootstrap` | `guard.bootstrap({ snapshot, marker })` |
| `sync(payload)` | `update-data:sync` | `guard.sync({ snapshot, marker })` |
| `ackHydrate()` | `update-data:ack-hydrate` | `guard.ackHydrate()` |
| `flush()` | `update-data:flush` | `await guard.flush()` → `{ ok:true, idle:true }` |
| `status()` | `update-data:status` | `guard.status()` |
| `inventory()` | `update-data:inventory` | `guard.inventory()` |
| `createBackup(payload)` | `update-data:backup-create` | `guard.createBackup({ reason: payload.reason==='pre-upgrade' ? 'pre-upgrade' : 'manual' })` |
| `listBackups()` | `update-data:backup-list` | `guard.listBackups()` |
| `verifyBackup(id)` | `update-data:backup-verify` | `guard.verifyBackup(id)` |
| `restoreBackup(id, opts)` | `update-data:backup-restore` | `guard.restoreBackup(id, { confirmExternal: !!opts.confirmExternal })` |
| `resolveConflict(payload)` | `update-data:resolve-conflict` | `guard.resolveConflict({ choice, snapshot: payload.snapshot })` |
| `clearPendingUpgrade()` | `update-data:clear-pending-upgrade` | `guard.clearUpgradePending()` |
| `checkUpgradeSafety()` | `update-data:check-upgrade-safety` | `guard.checkUpgradeSafety()` |

### 5.2 `desktop/main-preload.js` 需追加的 `wwDesktop.updateData`

注意渲染层 `callBridge` 的参数形态：`verifyBackup(id)` 传字符串、`createBackup(payload)` 传对象、`restoreBackup(id, opts)` 传两个参数，所以 preload 必须按下表**转换**后 `invoke`：

```js
  // 1.1.0 U4 本地存档保护（稳定存档 / 迁移 / 备份 / 恢复）
  updateData: {
    bootstrap: (payload) => ipcRenderer.invoke('update-data:bootstrap', payload || {}),
    sync: (payload) => ipcRenderer.invoke('update-data:sync', payload || {}),
    ackHydrate: () => ipcRenderer.invoke('update-data:ack-hydrate'),
    flush: () => ipcRenderer.invoke('update-data:flush'),
    status: () => ipcRenderer.invoke('update-data:status'),
    inventory: () => ipcRenderer.invoke('update-data:inventory'),
    createBackup: (payload) => ipcRenderer.invoke('update-data:backup-create', payload || {}),
    listBackups: () => ipcRenderer.invoke('update-data:backup-list'),
    verifyBackup: (id) => ipcRenderer.invoke('update-data:backup-verify', { id }),
    restoreBackup: (id, opts) => ipcRenderer.invoke('update-data:backup-restore', {
      id, confirmExternal: !!(opts && opts.confirmExternal === true)
    }),
    resolveConflict: (payload) => ipcRenderer.invoke('update-data:resolve-conflict', payload || {}),
    clearPendingUpgrade: () => ipcRenderer.invoke('update-data:clear-pending-upgrade'),
    checkUpgradeSafety: () => ipcRenderer.invoke('update-data:check-upgrade-safety')
  },
```

放在 `contextBridge.exposeInMainWorld('wwDesktop', { ... })` 对象内，建议紧跟 `packs` 之后、`minimizeWindow` 之前。`dom-contract` 与主进程 `ipc` 会校验渲染层用到的通道均已暴露。

---

## 6. 渲染层模块 `js/update-data.js`

### 6.1 初始化

- 脚本加载即创建 `window.UpdateData`（Node 测试 `require` 也可）。
- `UpdateData.init(options?)`：`options` 可传 `{ bridge, desktop, storage, target }`（测试注入用，可省略）。定位 `wwDesktop.updateData` 桥；缺失或浏览器模式降级 `state='unsupported'`，**不抛异常**。
- `init()` 先缓存原始 `storage` 引用，再安装写入观察器：
  - 浏览器环境 patch `Storage.prototype.setItem / removeItem / clear`（仅当 `this === localStorage` 且键在白名单内才 `notifyWrite`）；
  - 测试 / 非浏览器环境退回包裹实例方法；`clear()` 时把白名单键视为变化。
  - 注册 `pagehide` 与 `visibilitychange`（隐藏时）`syncNow()`。
- `notifyWrite(key)`：微任务合并多次写入 → `syncNow()`；`syncNow` 链式串行（`syncBusy`）防重入。
- `UpdateData.WHITELIST`、`UpdateData.MARKER_KEY` 与主进程逐项一致（测试强制比对）。

### 6.2 启动状态机 `state`

| state | 触发 | 本地数据 | 说明 |
| --- | --- | --- | --- |
| `ready` | `bootstrap` 返回健康 action（`migrated` / `fresh` / `in_sync` / `adopted` / `updated_from_origin` / `hydrate` / `migration_completed_empty`） | hydrate 类会 `applySnapshot` | 正常进入 `sync` 写入链 |
| `migration_pending` | 空数据 + 原端口被占 / 待迁移未完成 | **不改** | `notice.code='migration_pending'`，提示用户用原端口（关闭占用 3789 的程序）重新打开一次以完成迁移；此时 `confirmStartup()` 不会清待升级标记，`prepareUpgrade` 会被阻断 |
| `conflict` | 渲染层与稳定存档都有不同数据 | **不改** | `getStatus().conflict` 给出双方摘要，UI 弹选择调用 `resolveConflict('archive' \| 'origin')` |
| `blocked` | 存档损坏 / 版本过新 / 读取失败 | **不改** | `lastError` 为 `archive_corrupt` / `archive_unknown_version` / `archive_unreadable`；提示恢复备份 |
| `error` | 桥异常 | **不改** | 可重试 |
| `unsupported` | 浏览器模式 / 桥缺失 | 正常读写 | 静默降级，无异常 |

- `hydrate`：`applySnapshot(res.snapshot)`（白名单键存在则 `setItem` 原字符串，缺失则 `removeItem`，期间 `suspended=true` 防回写循环），再写 marker `wwaxis_update_data_sync_v1 = { archiveId, revision }`；`force=true`（备份恢复后 / `pendingHydrate`）时 `await bridge.ackHydrate()` 更新 `revision`。
- `migration_pending / conflict / blocked / error` 均不改本地数据、不启动自动 sync。

### 6.3 公共方法

| 方法 | 说明 |
| --- | --- |
| `init(options?)` | 见 6.1；返回 Promise |
| `bootstrap()` | 读取快照 + 标记发送 `bootstrap`；应用结果；返回结果对象 |
| `syncNow()` | 立即同步当前快照（串行排队，合并）；`state!=='ready'` 时跳过 |
| `flush()` / `whenIdle()` | 等待队列和最后一次写入，并调用 `bridge.flush()`；**升级前 / 退出前必须调用** |
| `notifyWrite(key)` | 写入观察器调用；手动加钩子的模块也调它 |
| `confirmStartup()` | 仅 `state==='ready'` 时调用 `bridge.clearPendingUpgrade()` 清除待升级标记；其他状态返回 `{ ok:false, errorCode:'archive_not_ready' }`（不抛错） |
| `resolveConflict(choice)` | `'archive'` 或 `'origin'`；`archive` 会应用快照并 `ackHydrate`，成功后 `state='ready'` |
| `listBackups()` / `verifyBackup(id)` / `createBackup(reason)` / `restoreBackup(id, opts)` | 桥薄封装，异常返回 `{ ok:false, errorCode:'bridge_error' \| 'unsupported' }`，不抛错 |
| `getRemoteStatus()` / `getInventory()` | 取主进程 `status()` / `inventory()` |
| `getStatus()` | 本地状态：`{ state, bridged, archiveId, revision, pending, lastError, notice, conflict, migration, lastAction }` |
| `subscribe(listener)` | 状态变化订阅，返回取消函数 |

`notice` 建议由主 Agent 在启动完成后展示（或交给设置页数据区展示）：`migration_pending`（提示换端口原因与处理方式）、`archive_corrupt/unknown/unreadable`（提示到设置 → 数据与备份恢复备份）、`conflict`（弹选择）。

---

## 7. 主 Agent 接线清单（按文件）

### 7.1 `index.html`

在 `js/main.js` 之前引入（必须早于 `js/storage.js` 及所有业务模块，确保写入观察器先安装）：

```html
<script src="js/update-data.js"></script>
```

（按现有脚本分组放在 `js/storage.js` 之前或与 `js/storage.js` 相邻均可，唯一要求：早于 `js/main.js` 且早于第一次 `localStorage` 写入。）

### 7.2 `js/main.js`（渲染层）

1. `init()` 中 `initBridges();` 之后、`await AppPacks.init(...)` / `initModules()` 之前（约 46–49 行）：

```js
  // 1.1.0 U4：读取队伍 / 草稿 / 角色包前完成稳定存档迁移或恢复
  if (typeof UpdateData !== 'undefined') {
    await UpdateData.init();
    await UpdateData.bootstrap();
  }
```

这样 `AppSettings.init`（第 166 行）、`AppTeams.init`（第 238 行）读到的是 hydrate 后的 `localStorage`，且保留了角色包加载顺序。

2. `init()` 末尾 `restoring = false;` 之后（约第 65 行）调用启动确认，并用 `notice` 给用户提示：

```js
  if (typeof UpdateData !== 'undefined') {
    UpdateData.confirmStartup();
    const dataStatus = UpdateData.getStatus();
    if (dataStatus.notice && dataStatus.notice.code === 'migration_pending') {
      AppShell.alertDialog('检测到旧版本数据尚未迁移完成，本次不会覆盖已有存档。\n请关闭占用 3789 端口的程序后重新打开应用，或到「设置 → 数据与备份」查看详情。', { title: '本地数据保护' });
    } else if (dataStatus.state === 'blocked' || dataStatus.state === 'conflict') {
      AppShell.alertDialog('本地存档需要处理，本次启动不会覆盖任何数据。\n请到「设置 → 数据与备份」查看并恢复备份或选择保留的数据。', { title: '本地数据保护' });
    }
  }
```

（若 `AppShell` 尚未在此处可用，可把提示延迟到 `AppShell.bindEvents()` 之后。）

3. `saveDraftNow()` 第 474 行 `AppShell.markSaved()` 之后追加：

```js
    if (typeof UpdateData !== 'undefined' && UpdateData.syncNow) UpdateData.syncNow();
```

4. `bindEvents()` 的 `pagehide`（第 281–283 行）追加 flush：

```js
    window.addEventListener('pagehide', () => {
      if (saveTimer !== null) saveDraftNow();
      if (typeof UpdateData !== 'undefined' && UpdateData.flush) UpdateData.flush();
    });
```

> 其余写入已由 `js/storage.js` / `js/app-teams.js` / `js/team-axis.js` 的钩子 + `Storage.prototype` 观察器捕获，无需逐模块添加。

5. 为升级前强制落盘暴露一个受控钩子（`js/main.js` 顶层，`window.__wwFlushDraft = saveDraftNow;`，放在 `init()` 之前或内部均可；`saveDraftNow` 是模块内函数，需在可访问作用域内赋值）。它会把 300 ms 防抖中的草稿立刻写入并触发 `syncNow`，`desktop/main.js` 的 `prepareInstall` 会在 `UpdateData.flush()` 之前调用它，确保备份包含用户最后一刻的编辑。

### 7.3 `desktop/main.js`

顶部引入：

```js
const { createDataGuard } = require('./update-data');
let dataGuard = null;
```

`initApp()` 的 `startBackend().then(port => { ... })` 内，在 `registerAllIpc` 之前创建并注入（约第 58–67 行）：

```js
      dataGuard = createDataGuard({
        userDataDir: app.getPath('userData'),
        installDir: path.dirname(app.getPath('exe')),
        storeDir: path.join(app.getPath('userData'), 'data'),
        appVersion: app.getVersion(),
        originalPort: 3789,
        port
      });
      const services = registerAllIpc({
        app, backend, controller, sendToOverlay, dataGuard,
        prepareInstall: buildPrepareInstall(dataGuard)
      });
```

`prepareInstall`（放在 `desktop/main.js` 或独立小模块；U5 的 `register-all.js` 已把 `ctx.prepareInstall` 传给 Agent A 的更新引擎）：

```js
function buildPrepareInstall(guard) {
  return async function prepareInstall({ version }) {
    // 1) 让渲染层把草稿 / 队伍 / 每队轴 / 设置写入稳定存档，并等待主进程队列清空
    const win = Windows.getMainWindow();
    if (win && !win.isDestroyed()) {
      try {
        await win.webContents.executeJavaScript(`(async () => {
          try { if (typeof window.__wwFlushDraft === 'function') window.__wwFlushDraft(); } catch (e) {}
          if (typeof UpdateData !== 'undefined' && UpdateData.flush) await UpdateData.flush();
          return { ok: true };
        })()`);
      } catch (err) { /* 渲染层不可用不致命，继续主进程 flush */ }
    }
    await guard.flush();
    // 2) 风险检查 → 存档健康 → pre-upgrade 备份校验 → 写待升级标记
    const res = await guard.prepareUpgrade({ toVersion: version });
    if (!res.ok) {
      // 映射到 Agent A installer 认可的 errorCode（backup / save / install）
      const mapped = (res.errorCode === 'unsafe_data_dir' || res.errorCode === 'backup_failed')
        ? 'backup' : 'save';
      return { ok: false, errorCode: mapped, error: '升级前数据保护未通过（' + res.errorCode + '）：' + (res.error || '') };
    }
    return { ok: true };
  };
}
```

> Agent A 的 `installer.js` 只在 `prepareInstall` 返回 `{ ok:true }` 时才调用 `quitAndInstall`；返回 `ok:false` 会回到 `downloaded` 状态并展示 `error`，实现「异常阻止升级」。`update-data:*` 的 errorCode 不在 Agent A `ERROR_CODES` 时会被归一成 `install`，所以上面做了映射，原始码保留在 `error` 文案中。

`will-quit`（第 134–144 行）在 `backend.flush()` 之前追加：

```js
  if (dataGuard) {
    try { dataGuard.flush(); } catch (err) { /* 忽略退出写盘失败 */ }
  }
```

### 7.4 `desktop/ipc/register-all.js`

- 顶部引入：`const registerUpdateDataIpc = require('../update-data/ipc');`
- 导出函数签名改为 `module.exports = function registerAllIpc({ app, backend, controller, sendToOverlay, dataGuard, prepareInstall })`。
- `ctx` 对象内加：

```js
    dataGuard,
    prepareInstall,
```

- 在 `registerUpdateIpc(ctx)` 之前或之后注册均可（`prepareInstall` 必须在 `registerUpdateIpc` 之前放进 `ctx`，因为 `update-ipc.js` 注册时读取 `ctx.prepareInstall`）：

```js
  registerUpdateDataIpc(ctx, dataGuard);
```

- 注意 `registerAllIpc` 若被既有单测直接调用且未传 `dataGuard`，`registerUpdateDataIpc` 会抛「需要 dataGuard」——主 Agent 需同步更新相关测试夹具，或在 `register-all.js` 中对 `dataGuard` 缺失做保护（建议测试夹具传入带 `createDataGuard` 的假 guard）。

### 7.5 设置页「数据与备份」入口（UI 建议，主 Agent/Agent B 实现）

1. 列表：`const list = await UpdateData.listBackups();`（数组）渲染每份的 `id/createdAt/reason/sourceVersion/fileCount/totalBytes/valid/protectedByPending`；`valid:false` 的备份展示 `errors` 且禁用恢复按钮。
2. 校验：`const res = await UpdateData.verifyBackup(id);` 展示 `res.ok`、`filesChecked`、`totalBytes`；失败时展示 `res.errors` 中每项的 `message`（版本过新时 `code==='unknown_version'`）。
3. 手动备份：`await UpdateData.createBackup('manual')`；检查 `ok`，`unsafe_data_dir` 要明确告知数据目录位于安装目录内。
4. 恢复：
   - `let res = await UpdateData.restoreBackup(id);`
   - 若 `res.errorCode === 'external_confirmation_required'`：弹确认框说明将覆盖自定义轴目录中的同名文件；确认后 `res = await UpdateData.restoreBackup(id, { confirmExternal: true });`
   - `res.ok && res.requiresReload`：提示「恢复成功，即将重新加载」，调用 `location.reload()`（或主进程 `win.webContents.reload()`）。重载后启动 `bootstrap` 见 `pendingHydrate` → `force` hydrate 稳定存档 → `ackHydrate`。
   - `restore_failed_rolled_back`：提示「恢复失败，已回滚到操作前状态，数据未丢失」，展示 `res.error`。
   - `rollback_failed`：红色高危提示，展示 `res.rollbackDir`，建议不要继续编辑并联系支持。
   - `safety_backup_failed` / `target_unsafe`：提示未做任何修改。
5. 冲突/异常：`UpdateData.getStatus()` 或 `UpdateData.subscribe()` 展示 `notice`；`conflict` 时提供「使用稳定存档（丢弃本次新改动）」`resolveConflict('archive')` 与「保留当前数据并覆盖稳定存档」`resolveConflict('origin')` 两个按钮。
6. 待升级恢复提示：`getRemoteStatus()` 的 `pendingUpgrade` 非空时展示「上次升级前已备份，可一键恢复」入口。

### 7.6 `tests/run-all.mjs`

在三套新单测加进 `unitCode` 链（或由主 Agent 统一补）：

```js
const updateArchiveCode = await run(process.execPath, ['tests/unit/update-data-archive.test.js'], '纯逻辑单测 · update-data（稳定存档 / 迁移 / 冲突）');
const updateBackupCode = await run(process.execPath, ['tests/unit/update-data-backup.test.js'], '纯逻辑单测 · update-data（备份 / 校验 / 恢复回滚）');
const updateRendererCode = await run(process.execPath, ['tests/unit/update-data-renderer.test.js'], '纯逻辑单测 · update-data（渲染层桥 / 写入钩子 / hydrate）');
```

并把 `updateArchiveCode === 0 && updateBackupCode === 0 && updateRendererCode === 0` 加入 `unitCode` 判定。

---

## 8. 关键时序

### 8.1 首次启动 1.1.0（从旧版升级上来）

1. 旧版数据在 `http://127.0.0.1:3789` 的 `localStorage`。1.1.0 若 3789 可用 → 同源读取 + 空存档 → `migrated` 写入 `update-data/archive.json`。
2. 若 3789 被占（如 Agent A 的 `startBackend` 改用随机端口）→ 新 origin `localStorage` 为空、稳定存档不存在 → 建 `migration.status='pending'`（存档内不写伪造数据），渲染层进入 `migration_pending`：**不写空数据、不改本地数据，待迁移期间 `sync` 被阻止并返回 `migration_pending`**（单测「待迁移期间阻止写入」「待迁移存档文件未被改写」）。后续：
   - 用户释放 3789 后重开 → 原端口读到旧数据 → `migrated`，旧来源记入 `completedOrigins`，之后任意端口可 `hydrate`。
   - 原端口确实无历史数据（旧版本未用过）→ 回到原端口启动时 `migration_completed_empty`，迁移标记置 `complete`。
   - 待迁移期间若新端口来源产生了数据（例如用户在新端口编辑后落盘的 localStorage），下次启动 `bootstrap` 看到来源有数据 → 将其记为迁移完成（`migrated`）；旧端口数据仍留在旧 origin 的 `localStorage` 中，之后在原端口启动时因与稳定存档不同且无匹配标记 → `conflict`，先写冲突副本，不会静默覆盖。因此启动提示要明确建议用户优先释放 3789 重开一次以取回旧数据。
3. 迁移完成后 `migration.status='complete'`，`archive.json` 成为稳定真相源，之后端口再变也通过 `bootstrap` 的 `hydrate`/`in_sync`/`adopted`/`updated_from_origin` 恢复，不再依赖 source origin。

### 8.2 日常保存

任意白名单键写入 → `Storage.prototype` 观察器（或手动钩子）→ `notifyWrite` → 微任务合并 → `syncNow` 取当前完整快照 + marker 发 `update-data:sync` → 主进程队列串行原子写入 `archive.json`（临时文件 + fsync + fstat + rename）。`saveDraftNow` 额外主动 `syncNow()` 确保保存出口即时同步。

### 8.3 升级前（Agent A `installAutoUpdate` → U5 `prepareInstall`）

`UpdateData.flush()`（渲染层队列 + 主进程 flush）→ `dataGuard.flush()` → `dataGuard.prepareUpgrade({ toVersion })`：目录安全检查 → 存档健康检查 → `pre-upgrade` 备份（完整复制 + 逐文件 SHA-256 + verify）→ 写 `pending-upgrade.json` → 返回 `ok:true` 才允许 `quitAndInstall`；任一步失败返回 `ok:false` 并阻断升级。

### 8.4 升级后首次启动

渲染层 `UpdateData.init()` + `bootstrap()` → 读取稳定存档 / `pendingHydrate` → 应用数据 → 主流程读取队伍/草稿/包 → `restoring=false` → `UpdateData.confirmStartup()` → `clearUpgradePending()` 清除 `pending-upgrade.json`（此时对应备份才可被保留策略清理）。若升级后启动失败、用户回滚到旧版：`pending-upgrade.json` 与备份仍在，旧版不识别但不会删；重新装回 1.1.0 后设置页可用待升级备份恢复。

---

## 9. 测试与验证记录

运行命令（在项目根目录）：

```powershell
node tests/unit/update-data-archive.test.js     # 97/97
node tests/unit/update-data-backup.test.js      # 96/96
node tests/unit/update-data-renderer.test.js    # 67/67
npx eslint desktop/update-data js/update-data.js js/storage.js js/app-teams.js js/team-axis.js tests/unit/update-data-*.test.js
node tests/unit/backup.test.js                  # 53/53 无回归
node tests/unit/team-axis.test.js               # 58/58 无回归
node tests/unit/axis-files.test.js              # 43/43 无回归
node tests/unit/desktop-settings.test.js        # 54/54 无回归
```

当前结果：**三套新单测 260 项断言全部通过（97 + 96 + 67），ESLint 0 错误**；上述既有单测全部通过。

**预期未装配失败（主 Agent 接线后应消失）**：

- `node tests/unit/structure-budget.test.js`：仅 1 项失败「`js/` 全部被 `index.html` 引入 → `js/update-data.js`」——因为尚未在 `index.html` 加 `<script>`。
- `node tests/unit/dependency-graph.test.js`：仅 1 项失败「所有非预加载模块可从 `desktop/main.js` 到达 → `desktop/update-data/*`」——因为 `desktop/main.js` 尚未 `require('./update-data')`。
- `node tests/unit/dom-contract.test.js`：新 IPC 通道在 preload 暴露前可能报契约失败；按 §5.2、§7.3、§7.4 接线后重跑。
- 行数预算：`js/update-data.js` 545/545、`archive.js` 402/443、`backup.js` 430/462、`index.js` 302/—（在限额内）。主 Agent 若在 `js/update-data.js` 增加内容会触发行数上限，请把新 UI 逻辑放到设置页模块而非此文件。

未运行、未修改任何真实用户环境或存档；未改 `package.json` / 安装器 / 工作流。

---

## 10. 注意事项与已知边界

1. **不要**在未接 `preload` 的情况下启动 Electron 验证 `update-data:*`：渲染层 `wwDesktop.updateData` 缺失时会降级 `unsupported`（无异常），但数据不会同步到稳定存档；接线后先用设置页或 DevTools `await UpdateData.getStatus()` 确认 `bridged:true` 且 `state:'ready'`。
2. `createDataGuard` 的 `userDataDir` 必须与 Electron `app.getPath('userData')` 一致；`server.js` 读取 `WW_AXIS_DATA_DIR` 后的 `store.json` 路径也要对上（打包后代码设为 `path.join(app.getPath('userData'), 'data')`，即 `userData/data/store.json`；开发模式确认 `server.js` 默认路径与 `storeDir` 一致后再填 `storeDir`，若不一致 `inventory` 会缺 `store` 项但不会误删文件）。
3. 悬浮窗设置 `overlay-settings.json` 与角色包 `character-packs/` 均由现有桌面模块以 `app.getPath('userData')` 为根，U4 只读复制，不改它们的格式。
4. 备份默认不加密；`manifest.json` 含绝对路径（自定义轴目录场景），仅保存在本机 `userData`。
5. 恢复成功返回 `requiresReload:true`，必须重载窗口，否则内存中的旧状态会继续写入并在下次 sync 与恢复后的存档产生冲突。
6. 冲突副本只增不减（按内容 hash 去重），不参与 3 份清理；目前无自动清理入口，避免误删用户证据。
7. 任何情况下 U4 不会自动删除用户的自定义队伍、轴文件、角色包；恢复只覆盖清单列出的文件，备份之外新增的轴文件会保留。