# Agent C · U4 本地存档保护、升级备份和恢复

你负责 WWAxis 1.1.0 的本地存档保护。请实际实现可独立测试的存档模块。先读 [执行方案](README.md)，再读 `js/storage.js`、`js/app-teams.js`、`js/team-axis.js`、`js/app-backup.js`、`js/main.js`、`desktop/main.js`、`desktop/axis-files.js`、`desktop/character-packs.js`、`desktop/settings.js` 和 `server/server.js`。全程使用临时目录和合成数据，禁止读取真实 userData、个人轴目录和 `examples/axes/`。

## 允许修改

新增 `desktop/update-data/`、`js/update-data.js`、`tests/unit/update-data*.test.js` 和 `docs/1.1.0/updates/Agent-C-handoff.md`。允许修改 `js/storage.js`、`js/app-teams.js`、`js/team-axis.js` 中必要的存档写入通知。新浏览器模块需在未装配时安全降级。主 Agent 统一接入 HTML、preload、IPC、启动、后端和更新前冻结。交接提供准确的接线代码及加载顺序。

## 要做的事

1. 列出本地存储键与文件。重点保护队伍、每队轴、活动队伍、未保存的双段草稿、轴库、分组、工作区偏好、热键、悬浮窗设置、角色包和轴文件。现有设置导出字段不足以恢复全部数据。保持 .wwaxis v1–v4、现有设置、用户自定义目录与浏览器模式兼容。
2. 设计 `app.getPath('userData')` 下独立的带版本号存档，用明确的业务键白名单桥接旧 localStorage。实现恢复、持续同步、等待最后一次写入完成的接口。主进程限定路径，使用串行写入、同目录临时文件、校验和原子替换。损坏、未知版本或读取失败时保留原文件并阻止空白回写。区分正常清空与读取空值。保留旧数据，迁移可重复执行。不要直接复制运行中的 Chromium 数据库。
3. 已有有效稳定存档时，换端口也要能恢复。首次迁移若 3789 被占用且当前来源无历史数据，要标记尚未完成迁移，保留旧来源，提示回原端口或从备份恢复。不得连接占用端口的其他进程读取旧数据。两端存在冲突时保留副本并提示处理，不静默覆盖。
4. 提供供主进程调用的备份、列出、校验、恢复接口。覆盖稳定存档、`overlay-settings.json`、`data/store.json`、用户角色包、默认或自定义目录中受管的 .wwaxis 文件。记录源版本、目标版本、数据版本、时间与文件完整性。只处理受管文件，拒绝路径越界、链接跳转和递归备份。发现数据目录位于安装目录内时报告风险并阻止不安全升级，不自行搬迁用户文件。
5. 备份完成后重读验证，最近三份成功备份按时间保留，未完成升级引用的备份不得清理。恢复前先校验并备份当前数据，遇到写入失败能回滚。恢复外部同名文件要先确认。绝不因空间不足、权限异常或文件损坏删除唯一可用副本。

## 验收与交付

离线单测覆盖旧存档、换端口、首次迁移空来源、真正空队、立即切队后退出、合法删除、并发保存、未知版本、损坏 JSON、备份失败、中文路径、自定义目录、链接越界、恢复中断回滚与保留轮数。逐项比对恢复后的数据及文件内容。

执行新增单测、`npm.cmd run test:unit:backup`、`npm.cmd run test:unit:team-axis`、`npm.cmd run test:unit:axis-files` 和改动范围 ESLint。说明独立模块与集成状态，给出主 Agent 在 `loadDraft()` 前、正常编辑后、`saveDraftNow()` 后和首次升级启动时的调用方式。未装配的脚本要由主 Agent 接入后再跑结构和契约测试。
