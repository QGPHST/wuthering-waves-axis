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

const AxisFiles = require(path.resolve(__dirname, '..', '..', 'desktop', 'axis-files.js'));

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

console.log('\n' + '-'.repeat(56));
console.log(`轴文件目录单测: ${pass + fail} 项 · 通过 ${pass} · 失败 ${fail}`);
console.log('-'.repeat(56));
process.exit(fail ? 1 : 0);
