'use strict';

/* RC-3 只读校验：不访问 examples/axes，不写入任何文件。
 * 运行: node tests/release-examples/verify.cjs */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { loadRuntime } = require('../../tools/release-examples-runtime.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const RELEASE = path.join(ROOT, 'examples', 'release', '1.1.0');
const MANIFEST_PATH = path.join(RELEASE, 'manifest.json');

const { AxisFile, Share, CharacterModes, EXTRA_ICONS, getChar } = loadRuntime();

let pass = 0;
let fail = 0;
const failures = [];

function check(name, cond, detail) {
  if (cond) {
    pass += 1;
    console.log('  \u2713 ' + name);
  } else {
    fail += 1;
    failures.push(name);
    console.log('  \u2717 ' + name + (detail ? ' \u2192 ' + detail : ''));
  }
}

function section(title) {
  console.log('\n' + title);
}

function sha256(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

function iconExists(rel) {
  return fs.existsSync(path.join(ROOT, rel));
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function stepVariantMeta(charId, variant) {
  const rows = Array.isArray(EXTRA_ICONS[charId]) ? EXTRA_ICONS[charId] : [];
  return rows.find(row => Array.isArray(row) && row[0] === variant) || null;
}

function actionAllowed(meta, action) {
  if (!meta) return false;
  const allowed = meta[2];
  return Array.isArray(allowed) ? allowed.includes(action) : allowed === action;
}

function scanSensitive(text, label) {
  const patterns = [
    [/[A-Za-z]:\\/, 'Windows 绝对路径'],
    [/(^|[\s"'(])\/(Users|home)\//, 'Unix 用户路径'],
    [/\b\d{1,3}(?:\.\d{1,3}){3}\b/, 'IPv4 地址'],
    [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/, '邮箱'],
    [/\b(token|secret|password|api[_-]?key)\b/i, '凭据关键词'],
    [/(^|[\\/])examples[\\/]axes([\\/]|$)/i, '个人轴目录'],
    [/\bwwaxis-share\b/i, '云端空间标识']
  ];
  const hit = patterns.find(([re]) => re.test(text));
  check(label + ' 无个人路径/凭据/云端标识', !hit, hit && hit[1]);
}

function compareShare(axis, decoded) {
  if (!decoded || decoded.shareVersion !== 3) return ['分享版本不是 3'];
  const errors = [];
  if (JSON.stringify(decoded.team) !== JSON.stringify(axis.team)) errors.push('team 不一致');
  if (decoded.startupSteps.length !== axis.startupSteps.length) errors.push('启动段长度不一致');
  if (decoded.loopSteps.length !== axis.loopSteps.length) errors.push('循环段长度不一致');
  if ((decoded.loop !== false) !== (axis.loop !== false)) errors.push('loop 不一致');
  if (decoded.loopCount !== axis.loopCount) errors.push('loopCount 不一致');
  if (decoded.iconStyle !== 'game') errors.push('iconStyle 未恢复为 game');
  if (JSON.stringify(decoded.settings && decoded.settings.characterModes || {}) !==
      JSON.stringify(axis.settings.characterModes || {})) {
    errors.push('characterModes 不一致');
  }
  ['startupSteps', 'loopSteps'].forEach(key => {
    axis[key].forEach((step, i) => {
      const other = decoded[key][i];
      if (!other) {
        errors.push(key + ' 第 ' + (i + 1) + ' 步缺失');
        return;
      }
      if (step.type !== other.type) errors.push(key + ' 第 ' + (i + 1) + ' 步 type 不一致');
      if (step.charId !== other.charId) errors.push(key + ' 第 ' + (i + 1) + ' 步角色不一致');
      if (step.action !== other.action) errors.push(key + ' 第 ' + (i + 1) + ' 步动作不一致');
      if ((step.variant || '') !== (other.variant || '')) errors.push(key + ' 第 ' + (i + 1) + ' 步形态不一致');
      if ((step.hint || '') !== (other.hint || '')) errors.push(key + ' 第 ' + (i + 1) + ' 步提示不一致');
      if ((Number(step.holdMs) || 0) !== (Number(other.holdMs) || 0)) {
        errors.push(key + ' 第 ' + (i + 1) + ' 步长按不一致');
      }
      if (JSON.stringify(step.inputs || null) !== JSON.stringify(other.inputs || null)) {
        errors.push(key + ' 第 ' + (i + 1) + ' 步双键不一致');
      }
      if ((step.input || '') !== (other.input || '')) {
        errors.push(key + ' 第 ' + (i + 1) + ' 步按键不一致');
      }
    });
  });
  return errors;
}

function verifyExample(item, index) {
  section((index + 1) + '. ' + item.name);
  const filePath = path.join(RELEASE, item.file);
  check('文件存在', fs.existsSync(filePath));
  if (!fs.existsSync(filePath)) return;

  const text = fs.readFileSync(filePath, 'utf8');
  check('文件不超过 512KB', Buffer.byteLength(text, 'utf8') < 512 * 1024);
  check('SHA-256 与清单一致', sha256(text) === item.sha256,
    '清单 ' + item.sha256 + ' / 实际 ' + sha256(text));
  check('字节数与清单一致', Buffer.byteLength(text, 'utf8') === item.bytes);
  check('文件为 .wwaxis 扩展名', item.file.endsWith('.wwaxis'));

  const parsed = AxisFile.parse(text);
  check('AxisFile 校验通过', parsed.ok, parsed.errors && parsed.errors.join('；'));
  if (!parsed.ok) return;
  const axis = parsed.axis;
  check('格式为 wwaxis v4', axis.format === 'wwaxis' && axis.version === 4);
  check('名称与清单一致', axis.name === item.name);
  check('队伍名称存在', typeof item.teamName === 'string' && item.teamName.length > 0);
  check('队伍与清单一致', JSON.stringify(axis.team) === JSON.stringify(item.team));
  check('启动步数与清单一致', axis.startupSteps.length === item.startupSteps);
  check('循环步数与清单一致', axis.loopSteps.length === item.loopSteps);
  check('启动段不超过 200 步', axis.startupSteps.length <= AxisFile.MAX_STEPS);
  check('循环段不超过 200 步', axis.loopSteps.length <= AxisFile.MAX_STEPS);
  check('队伍 1–3 人且无重复', axis.team.length >= 1 && axis.team.length <= 3 &&
    new Set(axis.team).size === axis.team.length);
  check('角色名与清单一致',
    JSON.stringify(axis.team.map(id => (getChar(id) || {}).name || id)) === JSON.stringify(item.characters));
  check('循环段为启用状态', axis.loop === true);
  check('循环轮数为 1', axis.loopCount === 1);

  // 模态
  const modes = axis.settings.characterModes || {};
  check('模态与清单一致', JSON.stringify(modes) === JSON.stringify(item.modes));
  Object.entries(modes).forEach(([charId, mode]) => {
    check('模态角色在队伍中: ' + charId, axis.team.includes(charId));
    const options = CharacterModes.list(charId);
    check('模态合法: ' + charId + '/' + mode, options.some(option => option.id === mode));
  });

  const anchors = new Set();
  const conditions = new Set();
  let stepProblems = 0;
  ['startupSteps', 'loopSteps'].forEach(key => {
    axis[key].forEach((step, i) => {
      const at = key + ' 第 ' + (i + 1) + ' 步';
      if (step.anchor) {
        if (anchors.has(step.anchor)) { stepProblems += 1; check(at + ' 锚点不重复', false); }
        anchors.add(step.anchor);
      }
      if (Array.isArray(axis.conditions)) {
        axis.conditions.forEach(condition => {
          if (condition && condition.name) conditions.add(condition.name);
        });
      }
      if (step.type === 'switch') {
        if (!axis.team.includes(step.to)) { stepProblems += 1; check(at + ' 切人目标在队伍中', false); }
        return;
      }
      if (step.type !== 'skill') return;
      if (!axis.team.includes(step.charId)) { stepProblems += 1; check(at + ' 技能角色在队伍中', false); }
      if (step.variant) {
        const meta = stepVariantMeta(step.charId, step.variant);
        check(at + ' 形态已登记: ' + step.variant, !!meta);
        if (meta) check(at + ' 形态动作兼容: ' + step.action, actionAllowed(meta, step.action));
        check(at + ' 形态图标存在', iconExists('assets/skills/' + step.charId + '/' + step.variant + '.png'));
      } else {
        const own = iconExists('assets/skills/' + step.charId + '/' + step.action + '.png');
        const fallback = iconExists('assets/icons/actions/' + step.action + '.svg');
        check(at + ' 动作图标存在', own || fallback);
      }
    });
  });
  check('步骤引用无非法项', stepProblems === 0);
  if (Array.isArray(axis.conditions)) {
    check('具名条件不重复', new Set(axis.conditions.map(c => c && c.name)).size === axis.conditions.length);
  }

  scanSensitive(text, '轴文件');
  scanSensitive(JSON.stringify(item), '清单条目');

  // 导入 → 导出 → 重新导入
  const exported = AxisFile.serialize(axis);
  const reimported = AxisFile.parse(exported);
  check('重新导入校验通过', reimported.ok, reimported.errors && reimported.errors.join('；'));
  check('重新导入结果稳定', reimported.ok && JSON.stringify(reimported.axis) === JSON.stringify(axis));
  check('导出文本与源文件一致', exported === text);

  // 分享编码 → 解码
  const payload = Share.encodeAxis(Object.assign({}, axis, { iconStyle: 'game' }));
  check('分享负载不超过 128KiB', Buffer.byteLength(payload, 'utf8') < 128 * 1024);
  const decoded = Share.decodeAxis(payload);
  check('分享解码成功', !!decoded);
  if (decoded) {
    const shareErrors = compareShare(axis, decoded);
    check('分享往返字段一致', shareErrors.length === 0, shareErrors.slice(0, 3).join('；'));
    check('分享后 AxisFile 可再次校验', AxisFile.validate(
      Object.assign({}, decoded, { format: 'wwaxis', version: 4, name: axis.name })
    ).ok);
  }

  check('清单标注为合成教学示例', item.source && item.source.type === 'synthetic-teaching');
  check('清单标注未游戏实测', item.gameVerified === false && item.source.gameVerified === false);
  check('清单含来源与授权', !!item.source.author && item.source.license === 'LicenseRef-MITNC-1.0');
  check('清单兼容版本正确', item.compatibility === 'WWAxis 1.1.0+ / .wwaxis v4');
}

function main() {
  section('0. 清单');
  check('manifest.json 存在', fs.existsSync(MANIFEST_PATH));
  if (!fs.existsSync(MANIFEST_PATH)) return finish();
  const manifest = readJson(MANIFEST_PATH);
  check('清单格式版本正确', manifest.format === 'wwaxis-release-examples' && manifest.formatVersion === 1);
  check('示例数量为 3–6', Array.isArray(manifest.examples) &&
    manifest.examples.length >= 3 && manifest.examples.length <= 6);
  check('清单声明只读且不自动导入',
    manifest.distribution && manifest.distribution.readOnly === true &&
    manifest.distribution.autoImport === false && manifest.distribution.writesUserData === false);
  check('清单含免责声明', typeof manifest.disclaimer === 'string' && manifest.disclaimer.includes('非实战'));
  check('文件名与 ID 唯一',
    new Set(manifest.examples.map(e => e.file)).size === manifest.examples.length &&
    new Set(manifest.examples.map(e => e.id)).size === manifest.examples.length);
  const files = new Set(fs.readdirSync(RELEASE).filter(name => name.endsWith('.wwaxis')));
  check('目录中没有清单外 .wwaxis', files.size === manifest.examples.length);

  manifest.examples.forEach((item, index) => verifyExample(item, index));
  finish();
}

function finish() {
  console.log('\n' + '-'.repeat(58));
  console.log('RC-3 发行示例校验: ' + (pass + fail) + ' 项 · 通过 ' + pass + ' · 失败 ' + fail);
  if (fail) {
    console.log('失败项:');
    failures.forEach(name => console.log('  - ' + name));
    console.log('-'.repeat(58));
    process.exitCode = 1;
  } else {
    console.log('全部通过');
    console.log('-'.repeat(58));
  }
}

main();
