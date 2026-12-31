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
const vm = require('vm');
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

/* ---------- 列表 size 字段（F3）与前端格式化 ---------- */

section('列表文件大小与字节数');

const SIZE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'wwaxis-af-size-'));
Settings.patch({ files: { axisDir: SIZE_DIR } });

const chineseAxis = {
  format: 'wwaxis', version: 4, name: '中文角色轴',
  team: ['yinlin', 'changli', 'jiyan'],
  note: '中文批注：共鸣解放起手，循环轴衔接共鸣技能',
  startupSteps: [
    { type: 'skill', charId: 'yinlin', action: 'resonance', note: '起手' },
    { type: 'switch', to: 'changli' },
    { type: 'skill', charId: 'changli', action: 'normal' }
  ],
  loopSteps: [
    { type: 'skill', charId: 'changli', action: 'ultimate', note: '爆发' },
    { type: 'skill', charId: 'jiyan', action: 'echo' }
  ]
};
const chineseText = JSON.stringify(chineseAxis, null, 2);
const savedChinese = AxisFiles.save('中文角色轴-多步骤', chineseText);
check('中文文件名轴保存成功', savedChinese.ok === true &&
  savedChinese.fileName === '中文角色轴-多步骤.wwaxis', JSON.stringify(savedChinese));
const chinesePath = path.join(SIZE_DIR, savedChinese.fileName);
const diskSize = fs.statSync(chinesePath).size;
check('测试文本 UTF-8 字节数大于字符数（覆盖中文批注）',
  Buffer.byteLength(chineseText, 'utf8') > chineseText.length,
  JSON.stringify({ chars: chineseText.length, bytes: Buffer.byteLength(chineseText, 'utf8') }));

const sizeList1 = AxisFiles.list();
const sizeEntry1 = sizeList1.files.find(f => f.fileName === savedChinese.fileName);
check('list 返回 size 且类型为 number', !!sizeEntry1 &&
  typeof sizeEntry1.size === 'number' && Number.isFinite(sizeEntry1.size),
  JSON.stringify(sizeEntry1));
eq('list size 等于 fs.statSync().size', sizeEntry1 && sizeEntry1.size, diskSize);
check('list 保留原有字段（中文名 / 步数 / 版本 / mtime）', !!sizeEntry1 &&
  sizeEntry1.name === '中文角色轴' && sizeEntry1.startup === 3 &&
  sizeEntry1.loop === 2 && sizeEntry1.version === 4 &&
  typeof sizeEntry1.mtime === 'number', JSON.stringify(sizeEntry1));

const readChinese = AxisFiles.read(savedChinese.fileName);
check('读取中文多步骤轴保持内容', readChinese.ok === true &&
  readChinese.data.name === '中文角色轴' &&
  readChinese.data.note.includes('中文批注') &&
  readChinese.data.startupSteps.length === 3 &&
  readChinese.data.loopSteps.length === 2, JSON.stringify(readChinese));

// 排序保持 mtime 降序：旧文件在前，新文件在后
const older = AxisFiles.save('较早轴', JSON.stringify({ name: '较早轴', version: 4 }));
const olderPath = path.join(SIZE_DIR, older.fileName);
const oldTime = new Date(Date.now() - 60000);
fs.utimesSync(olderPath, oldTime, oldTime);
const sortedList = AxisFiles.list();
check('列表仍按 mtime 降序',
  sortedList.files.length >= 2 &&
  sortedList.files[0].fileName !== older.fileName &&
  sortedList.files.every((item, i, arr) => i === 0 || arr[i - 1].mtime >= item.mtime),
  JSON.stringify(sortedList.files.map(f => ({ fileName: f.fileName, mtime: f.mtime }))));

// 保存修改（覆盖同名）后重新加载，size 必须跟随新文件字节数
const modifiedAxis = Object.assign({}, chineseAxis, {
  name: '中文角色轴-修改',
  note: '修改后的中文批注：' + '循环验证'.repeat(30),
  loopSteps: chineseAxis.loopSteps.concat([
    { type: 'skill', charId: 'yinlin', action: 'echo', note: '追加' },
    { type: 'skill', charId: 'yinlin', action: 'ultimate', note: '收尾' }
  ])
});
const modifiedText = JSON.stringify(modifiedAxis, null, 2);
const overwritten = AxisFiles.save('中文角色轴-多步骤', modifiedText, { overwrite: true });
check('覆盖保存返回同一文件名', overwritten.ok === true &&
  overwritten.fileName === savedChinese.fileName, JSON.stringify(overwritten));
const updatedDiskSize = fs.statSync(chinesePath).size;
const sizeList2 = AxisFiles.list();
const sizeEntry2 = sizeList2.files.find(f => f.fileName === savedChinese.fileName);
check('保存修改后重新加载 size 与新磁盘字节数一致',
  updatedDiskSize !== diskSize && !!sizeEntry2 && sizeEntry2.size === updatedDiskSize,
  JSON.stringify({ oldSize: diskSize, updatedDiskSize, sizeEntry2 }));
check('重新加载后的步数 / 名称同步更新', !!sizeEntry2 &&
  sizeEntry2.name === '中文角色轴-修改' && sizeEntry2.loop === 4,
  JSON.stringify(sizeEntry2));

// 无效文件仍被跳过，不影响有效文件返回 size
fs.writeFileSync(path.join(SIZE_DIR, '损坏.wwaxis'), '{broken', 'utf8');
fs.writeFileSync(path.join(SIZE_DIR, '超大.wwaxis'), 'x'.repeat(AxisFiles.MAX_LIST_BYTES + 1), 'utf8');
const filteredList = AxisFiles.list();
check('损坏与超大文件仍被跳过',
  filteredList.ok === true &&
  filteredList.files.every(f => f.fileName !== '损坏.wwaxis' && f.fileName !== '超大.wwaxis') &&
  filteredList.files.some(f => f.fileName === savedChinese.fileName && f.size === updatedDiskSize),
  JSON.stringify(filteredList.files.map(f => `${f.fileName}:${f.size}`)));

// 删除后列表不再包含该文件，其余文件 size 仍准确
fs.unlinkSync(olderPath);
const afterDeleteList = AxisFiles.list();
check('删除后列表移除文件且其余 size 不变',
  afterDeleteList.files.every(f => f.fileName !== older.fileName) &&
  afterDeleteList.files.find(f => f.fileName === savedChinese.fileName).size === updatedDiskSize,
  JSON.stringify(afterDeleteList.files.map(f => f.fileName)));

section('前端文件大小格式化');

const appFilesSource = fs.readFileSync(
  path.resolve(__dirname, '..', '..', 'js', 'app-files.js'), 'utf8');
let legacyListResponse = { ok: true, files: [], dir: '/tmp/axis-files', custom: false };
const makeEl = tag => ({
  tag, children: [], className: '', textContent: '', title: '', _html: '',
  set innerHTML(value) { this._html = String(value); this.children = []; },
  get innerHTML() { return this._html; },
  appendChild(child) { this.children.push(child); return child; },
  addEventListener() {}
});
const sandbox = {
  window: { wwDesktop: { axisFiles: { list: async () => legacyListResponse } } },
  document: { createElement: makeEl },
  esc: value => String(value),
  AppShell: {}, Timeline: {}, AxisFile: {}
};
vm.runInNewContext(appFilesSource + '\n;globalThis.__AppFiles = AppFiles;', sandbox);
const AppFiles = sandbox.__AppFiles;
const formatFileSize = AppFiles && AppFiles.formatFileSize;
check('AppFiles 导出 formatFileSize', typeof formatFileSize === 'function');
if (typeof formatFileSize === 'function') {
  const cases = [
    [0, '0 B'], [1, '1 B'], [1023, '1023 B'],
    [1024, '1.0 KB'], [1536, '1.5 KB'], [2048, '2.0 KB'],
    [undefined, '—'], [null, '—'], [NaN, '—'],
    [Infinity, '—'], [-Infinity, '—'], [-1, '—'],
    ['1024', '—'], [{}, '—'], [true, '—'], [1048576, '1.0 MB']
  ];
  for (const [input, expected] of cases) {
    eq('formatFileSize(' + String(input) + ') = ' + expected,
      formatFileSize(input), expected);
  }

}

async function checkFrontendRefresh() {
  // 真实 refresh() 渲染：旧版后端缺 size 时显示「—」，不出现 undefined/NaN
  const filesList = makeEl('div');
  const filesHint = makeEl('div');
  const filesResetDir = makeEl('div');
  AppFiles.init({
    els: { filesList, filesHint, filesResetDir },
    toast: () => {}, getTeam: () => [], getAxisData: () => null
  });
  legacyListResponse = {
    ok: true, dir: '/tmp/axis-files', custom: false,
    files: [{ fileName: '旧版无size.wwaxis', mtime: Date.now() }]
  };
  await AppFiles.refresh();
  const legacyHtml = filesList.children.map(el => el.innerHTML).join('\n');
  check('旧版后端缺 size 时列表显示 — 而非 undefined B',
    legacyHtml.includes('— ·') && !/undefined|NaN|null B/.test(legacyHtml), legacyHtml);

  legacyListResponse = {
    ok: true, dir: '/tmp/axis-files', custom: false,
    files: [
      { fileName: '边界.wwaxis', size: 1024, mtime: Date.now() },
      { fileName: '非法.wwaxis', size: null, mtime: Date.now() }
    ]
  };
  await AppFiles.refresh();
  const mixedHtml = filesList.children.map(el => el.innerHTML).join('\n');
  check('refresh 按边界值渲染 1.0 KB 与非法值 —',
    mixedHtml.includes('1.0 KB ·') && mixedHtml.includes('— ·') &&
    !/undefined|NaN|null B/.test(mixedHtml), mixedHtml);
}

Settings.patch({ files: { axisDir: '' } });
fs.rmSync(SIZE_DIR, { recursive: true, force: true });

/* ---------- 清理 ---------- */

fs.rmSync(blocked, { force: true });
fs.rmSync(CUSTOM_DIR, { recursive: true, force: true });
fs.rmSync(USER_DATA, { recursive: true, force: true });

checkFrontendRefresh().then(() => {
  console.log('\n' + '-'.repeat(56));
  console.log(`轴文件目录单测: ${pass + fail} 项 · 通过 ${pass} · 失败 ${fail}`);
  console.log('-'.repeat(56));
  process.exit(fail ? 1 : 0);
}).catch(err => {
  check('前端 refresh 测试未抛出异常', false, err && (err.stack || err.message));
  console.log('\n' + '-'.repeat(56));
  console.log(`轴文件目录单测: ${pass + fail} 项 · 通过 ${pass} · 失败 ${fail}`);
  console.log('-'.repeat(56));
  process.exit(1);
});
