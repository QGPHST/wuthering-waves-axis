#!/usr/bin/env node
/* ============================================================
 * 纯逻辑单测 · 轴文件目录（desktop/axis-files.js）
 *
 * 覆盖「用户自定义轴文件目录」的关键规则:
 *   绝对路径才生效 / 空值与相对路径回退默认 / 文件名清洗 / 重名去重
 *
 * 运行: node tests/unit/axis-files.test.js
 * ============================================================ */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');

/* 用假 electron.app 指向临时 userData，才能测 list / read / save 的真实读写 */
const USER_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'wwaxis-af-user-'));
const fakeElectron = { app: { getPath: () => USER_DATA } };
const originalLoad = Module._load;
Module._load = function (request) {
  if (request === 'electron') return fakeElectron;
  return originalLoad.apply(this, arguments);
};
const AxisFiles = require(path.resolve(__dirname, '..', '..', 'desktop', 'axis-files.js'));
const Settings = require(path.resolve(__dirname, '..', '..', 'desktop', 'settings.js'));
Module._load = originalLoad;
Settings.init();

let pass = 0;
let fail = 0;

function check(name, cond, detail) {
  if (cond) {
    pass += 1;
    console.log('  \u2713 ' + name);
  } else {
    fail += 1;
    console.log('  \u2717 ' + name + (detail ? ' \u2192 ' + detail : ''));
  }
}

function eq(name, actual, expected) {
  check(name, JSON.stringify(actual) === JSON.stringify(expected),
    '期望 ' + JSON.stringify(expected) + '，实际 ' + JSON.stringify(actual));
}

function section(title) {
  console.log('\n' + title);
}

const FALLBACK = path.join(os.tmpdir(), 'wwaxis-default-axis-files');
const CUSTOM = path.join(os.tmpdir(), 'wwaxis-custom-axis-files');

section('目录解析');

eq('空配置回退默认目录', AxisFiles.resolveDir('', FALLBACK), FALLBACK);
eq('纯空白回退默认目录', AxisFiles.resolveDir('   ', FALLBACK), FALLBACK);
eq('非字符串回退默认目录', AxisFiles.resolveDir(null, FALLBACK), FALLBACK);
eq('相对路径回退默认目录', AxisFiles.resolveDir('axis-files', FALLBACK), FALLBACK);
eq('绝对路径生效', AxisFiles.resolveDir(CUSTOM, FALLBACK), CUSTOM);
eq('末尾分隔符被规范化',
  AxisFiles.resolveDir(CUSTOM + path.sep, FALLBACK), path.normalize(CUSTOM + path.sep));

section('文件名与重名');

eq('非法字符替换为下划线',
  AxisFiles.sanitizeName('a/b:c*d?"e<f>g|h.wwaxis'), 'a_b_c_d__e_f_g_h.wwaxis');
eq('超长文件名截断到 80 字符',
  AxisFiles.sanitizeName('x'.repeat(120)).length, 80);
eq('空名字使用默认名', AxisFiles.sanitizeName(''), '未命名轴');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wwaxis-axis-files-test-'));
fs.writeFileSync(path.join(tmp, '测试.wwaxis'), '{}', 'utf8');
eq('重名自动追加序号',
  path.basename(AxisFiles.uniquePath(tmp, '测试.wwaxis')), '测试 (1).wwaxis');
eq('不重名保持原名',
  path.basename(AxisFiles.uniquePath(tmp, '新轴.wwaxis')), '新轴.wwaxis');

check('列表大小上限 2MB', AxisFiles.MAX_LIST_BYTES === 2 * 1024 * 1024);
check('写入大小上限 512KB', AxisFiles.MAX_WRITE_BYTES === 512 * 1024);

fs.rmSync(tmp, { recursive: true, force: true });

/* ---------- 读写 / 目录切换 / 异常 ---------- */

section('默认目录读写');

eq('默认目录在 userData 下', AxisFiles.defaultDir(), path.join(USER_DATA, 'axis-files'));
eq('未配置时使用默认目录', AxisFiles.dir(), AxisFiles.defaultDir());
check('默认目录不算自定义', AxisFiles.isCustom() === false);

const axisJson = JSON.stringify({
  name: '甲轴', version: 4,
  startupSteps: [{}], loopSteps: [{}, {}]
});
const saved = AxisFiles.save('甲轴', axisJson);
check('保存成功并补后缀', saved.ok === true && saved.fileName === '甲轴.wwaxis',
  JSON.stringify(saved));
eq('默认目录被创建', fs.existsSync(AxisFiles.defaultDir()), true);

const listed = AxisFiles.list();
check('列表读取成功', listed.ok === true, JSON.stringify(listed));
eq('列表数量', listed.files.length, 1);
eq('列表名字 / 步数 / 版本',
  [listed.files[0].name, listed.files[0].startup, listed.files[0].loop, listed.files[0].version],
  ['甲轴', 1, 2, 4]);
check('列表标记默认目录', listed.custom === false && listed.dir === AxisFiles.defaultDir());

/* ---------- 自定义目录 ---------- */

section('自定义目录');

const CUSTOM_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'wwaxis-af-custom-'));
Settings.patch({ files: { axisDir: CUSTOM_DIR } });
eq('自定义目录生效', AxisFiles.dir(), path.normalize(CUSTOM_DIR));
check('isCustom 标记自定义', AxisFiles.isCustom() === true);

const savedCustom = AxisFiles.save('乙轴', JSON.stringify({
  name: '乙轴', version: 4, startupSteps: [{}], loopSteps: [{}]
}));
check('保存到自定义目录', savedCustom.ok === true &&
  fs.existsSync(path.join(CUSTOM_DIR, '乙轴.wwaxis')), JSON.stringify(savedCustom));

const customList = AxisFiles.list();
eq('自定义目录列表只含自身文件', customList.files.map(f => f.fileName), ['乙轴.wwaxis']);
eq('自定义列表目录与标记',
  [customList.dir, customList.custom], [path.normalize(CUSTOM_DIR), true]);

const readOk = AxisFiles.read('乙轴.wwaxis');
check('读取成功', readOk.ok === true && readOk.data.name === '乙轴', JSON.stringify(readOk));
check('拒绝非 wwaxis 文件', AxisFiles.read('a.txt').ok === false);

const outsideName = 'wwaxis-outside-' + Date.now() + '.wwaxis';
fs.writeFileSync(path.join(path.dirname(CUSTOM_DIR), outsideName), axisJson, 'utf8');
check('路径穿越被 basename 拦下',
  AxisFiles.read('../../' + outsideName).ok === false);
fs.rmSync(path.join(path.dirname(CUSTOM_DIR), outsideName), { force: true });

/* ---------- 损坏 / 超大文件 ---------- */

section('损坏与超大文件');

fs.writeFileSync(path.join(CUSTOM_DIR, '坏.wwaxis'), '{oops', 'utf8');
const badRead = AxisFiles.read('坏.wwaxis');
check('损坏 JSON 读取失败',
  badRead.ok === false && badRead.error.startsWith('读取失败'), JSON.stringify(badRead));

fs.writeFileSync(path.join(CUSTOM_DIR, '空.wwaxis'), 'null', 'utf8');
check('非对象 JSON 被拒绝', AxisFiles.read('空.wwaxis').ok === false);

fs.writeFileSync(path.join(CUSTOM_DIR, '大.wwaxis'), 'x'.repeat(AxisFiles.MAX_LIST_BYTES + 1), 'utf8');
check('超大文件读取失败', AxisFiles.read('大.wwaxis').ok === false);

const mixedList = AxisFiles.list();
eq('损坏 / 超大文件不出现在列表', mixedList.files.map(f => f.fileName), ['乙轴.wwaxis']);

/* ---------- 保存异常与去重 ---------- */

section('保存异常与去重');

check('空内容被拒绝', AxisFiles.save('空', '').ok === false);
check('超过 512KB 被拒绝',
  AxisFiles.save('超大', 'x'.repeat(AxisFiles.MAX_WRITE_BYTES + 1)).ok === false);

const dup1 = AxisFiles.save('重名', axisJson);
const dup2 = AxisFiles.save('重名', axisJson);
eq('同名自动追加序号', [dup1.fileName, dup2.fileName], ['重名.wwaxis', '重名 (1).wwaxis']);

const replaced = AxisFiles.save('重名', JSON.stringify({ name: '替换' }), { overwrite: true });
eq('overwrite 直接替换',
  [replaced.fileName, AxisFiles.read('重名.wwaxis').data.name], ['重名.wwaxis', '替换']);

eq('保存时清洗非法字符', AxisFiles.save('a/b:c', axisJson).fileName, 'a_b_c.wwaxis');
eq('自动补 .wwaxis 后缀', AxisFiles.save('无后缀', axisJson).fileName, '无后缀.wwaxis');

/* ---------- 目录不可用 ---------- */

section('目录不可用');

const blocked = path.join(os.tmpdir(), 'wwaxis-af-block-' + Date.now());
fs.writeFileSync(blocked, 'not a directory', 'utf8');
Settings.patch({ files: { axisDir: blocked } });

const failedList = AxisFiles.list();
check('目录不可用时列表返回错误',
  failedList.ok === false && failedList.files.length === 0, JSON.stringify(failedList));
check('目录不可用时保存失败', AxisFiles.save('无法保存', axisJson).ok === false);

Settings.patch({ files: { axisDir: '' } });
eq('清空配置回到默认目录', AxisFiles.dir(), AxisFiles.defaultDir());

/* ---------- 清理 ---------- */

fs.rmSync(blocked, { force: true });
fs.rmSync(CUSTOM_DIR, { recursive: true, force: true });
fs.rmSync(USER_DATA, { recursive: true, force: true });

console.log('\n' + '-'.repeat(56));
console.log(`轴文件目录单测: ${pass + fail} 项 · 通过 ${pass} · 失败 ${fail}`);
console.log('-'.repeat(56));
process.exit(fail ? 1 : 0);
