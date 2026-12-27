/* ============================================================
 * WWAxis 1.1.0 · U4 本地存档保护 · 常量与白名单
 *
 * 独立存档位于 userData/update-data/，不依赖本地服务端口。
 * localStorage 业务键白名单必须与 js/update-data.js 保持一致
 * （tests/unit/update-data-archive.test.js 会逐项比对）。
 * ============================================================ */

'use strict';

const FORMAT_ARCHIVE = 'wwaxis-update-archive';
const FORMAT_SNAPSHOT = 'wwaxis-local-snapshot';
const FORMAT_BACKUP = 'wwaxis-update-backup';
const FORMAT_PENDING = 'wwaxis-pending-upgrade';

// 稳定存档 / 备份清单的数据版本（不是应用版本号）
const DATA_VERSION = 1;

const ARCHIVE_DIR = 'update-data';
const ARCHIVE_FILE = 'archive.json';
const BACKUPS_DIR = 'backups';
const CONFLICTS_DIR = 'conflicts';
const PENDING_FILE = 'pending-upgrade.json';
const STATE_FILE = 'state.json';

// 渲染层记录「本来源已与稳定存档同步到哪一版」的内部键（不属于业务白名单）
const STORAGE_MARKER_KEY = 'wwaxis_update_data_sync_v1';
const ORIGINAL_PORT = 3789;

const LIMITS = Object.freeze({
  maxKeyBytes: 2 * 1024 * 1024,
  maxSnapshotBytes: 16 * 1024 * 1024,
  maxManagedFileBytes: 64 * 1024 * 1024,
  backupKeep: 3
});

// 业务 localStorage 键白名单：队伍 / 每队轴 / 草稿 / 轴库 / 分组 / 设置 / 工作区偏好
const STORAGE_KEYS = Object.freeze([
  'wuthering_axis_draft_v1',
  'wuthering_axis_teams_v1',
  'wuthering_axis_team_axes_v1',
  'wuthering_axis_lib_v1',
  'wuthering_axis_groups_v1',
  'wuthering_axis_settings_v1',
  'wwaxis_lang',
  'wwaxis_target_length',
  'wwaxis_timeline_pps',
  'wwaxis_editor_layout',
  'wwaxis_editor_sidebar_w',
  'wwaxis_editor_inspector_w',
  'wwaxis_settings_collapsed_v1',
  'wwaxis_gpu_mode',
  'wwaxis-first-run-v1'
]);

const STORAGE_KEY_SET = new Set(STORAGE_KEYS);

// 供设置页 / 交接文档展示的数据清单
const KEY_LABELS = Object.freeze({
  'wuthering_axis_draft_v1': '当前草稿（双段轴 / 当前队伍）',
  'wuthering_axis_teams_v1': '用户自定义队伍与活动队伍',
  'wuthering_axis_team_axes_v1': '每支队伍的独立轴',
  'wuthering_axis_lib_v1': '轴库',
  'wuthering_axis_groups_v1': '自定义角色分组',
  'wuthering_axis_settings_v1': '应用设置与主题',
  'wwaxis_lang': '界面语言偏好',
  'wwaxis_target_length': '目标轴长',
  'wwaxis_timeline_pps': '时间轴缩放比例',
  'wwaxis_editor_layout': '工作区布局模式',
  'wwaxis_editor_sidebar_w': '左侧栏宽度',
  'wwaxis_editor_inspector_w': '右侧面板宽度',
  'wwaxis_settings_collapsed_v1': '设置分区折叠状态',
  'wwaxis_gpu_mode': '图形渲染模式偏好',
  'wwaxis-first-run-v1': '首次使用引导标记'
});

module.exports = {
  FORMAT_ARCHIVE, FORMAT_SNAPSHOT, FORMAT_BACKUP, FORMAT_PENDING,
  DATA_VERSION,
  ARCHIVE_DIR, ARCHIVE_FILE, BACKUPS_DIR, CONFLICTS_DIR, PENDING_FILE, STATE_FILE,
  STORAGE_MARKER_KEY, ORIGINAL_PORT, LIMITS,
  STORAGE_KEYS, STORAGE_KEY_SET, KEY_LABELS
};