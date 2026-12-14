#!/usr/bin/env node
/* ============================================================
 * 结构预算单测
 *
 * 目的: 防止业务模块重新膨胀成难维护的大文件。
 *
 * 口径:
 *   有效代码行 = 去掉空行与注释后的行数（模板字符串内部的展示文本保留）
 *   有效代码 ≤ 500 行；desktop/main.js ≤ 300 行
 *   原始行数 ≤ 700 行（硬上限，防止注释/空行失控）
 *
 * 另检查:
 *   js/ 与 overlay/ 的脚本都被对应 HTML 引入
 *   拆分后的模块不是空壳
 *
 * 运行: node tests/unit/structure-budget.test.js
 * ============================================================ */

'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const CODE_LIMIT = 500;
const RAW_LIMIT = 700;
const MAIN_LIMIT = 300;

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

function rawLines(file) {
  const text = fs.readFileSync(file, 'utf8').replace(/\r?\n$/, '');
  return text.split(/\r?\n/).length;
}

function codeLines(file) {
  const text = fs.readFileSync(file, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1');
  return text.split(/\r?\n/).map(line => line.trim()).filter(Boolean).length;
}

function walk(dir, out) {
  if (!fs.existsSync(dir)) return out;
  fs.readdirSync(dir, { withFileTypes: true }).forEach(entry => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (['node_modules', 'dist', 'release'].includes(entry.name)) return;
      walk(full, out);
    } else if (entry.name.endsWith('.js')) {
      out.push(full);
    }
  });
  return out;
}

function relative(file) {
  return path.relative(ROOT, file).replace(/\\/g, '/');
}

console.log('\n结构预算: 单文件规模');

const jsFiles = walk(path.join(ROOT, 'js'), []);
const desktopFiles = walk(path.join(ROOT, 'desktop'), []);
const overlayFiles = walk(path.join(ROOT, 'overlay'), []);

function checkLimit(files, label) {
  const over = files.map(file => ({ file: relative(file), code: codeLines(file), raw: rawLines(file) }))
    .filter(item => item.code > CODE_LIMIT || item.raw > RAW_LIMIT)
    .sort((a, b) => b.code - a.code);
  check(`${label} 有效代码 ≤ ${CODE_LIMIT} 行且原始 ≤ ${RAW_LIMIT} 行`, over.length === 0,
    over.map(item => `${item.file} ${item.code}/${item.raw}`).join(', '));
}

checkLimit(jsFiles, 'js/');
checkLimit(desktopFiles, 'desktop/');
checkLimit(overlayFiles, 'overlay/');

const mainCode = codeLines(path.join(ROOT, 'desktop', 'main.js'));
check(`desktop/main.js 有效代码 ≤ ${MAIN_LIMIT} 行（实际 ${mainCode}）`, mainCode <= MAIN_LIMIT);

// 拆分后的模块不能是空壳：至少有几个函数/常量
const named = ['js/timeline.js', 'js/timeline-render.js', 'js/app-axis-editor.js',
  'js/app-axis-editor-tools.js', 'js/app-settings.js', 'js/app-settings-input.js',
  'js/app-settings-hotkey.js', 'js/team-library.js',
  'js/app-shell.js', 'js/app-dialogs.js', 'js/app-statusbar.js',
  'js/app-teams.js', 'js/app-team-manager.js', 'js/app-roster.js',
  'js/app-roster-mechanics.js', 'js/app-axis-io.js', 'js/app-axis-file.js'];
const thin = named.filter(rel => {
  const file = path.join(ROOT, rel);
  return !fs.existsSync(file) || codeLines(file) < 20;
});
check('拆分模块均存在且非空壳', thin.length === 0, thin.join(', '));

// 所有 js/ 文件都必须在 index.html 引入（overlay 单独检查）
const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const scriptSrcs = [...indexHtml.matchAll(/<script src="([^"]+)"><\/script>/g)].map(m => m[1]);
const missing = jsFiles.map(relative).filter(rel => !scriptSrcs.includes(rel));
check('js/ 全部被 index.html 引入', missing.length === 0, missing.join(', '));

const overlayHtml = fs.readFileSync(path.join(ROOT, 'overlay', 'overlay.html'), 'utf8');
const overlaySrcs = [...overlayHtml.matchAll(/<script src="([^"]+)"><\/script>/g)].map(m => m[1]);
const overlayMissing = overlayFiles.map(relative)
  .filter(rel => rel !== 'overlay/overlay.html')
  .filter(rel => {
    const fromOverlay = rel.replace(/^overlay\//, '');
    return !overlaySrcs.includes(fromOverlay) && !overlaySrcs.includes('../' + rel);
  });
check('overlay/ 脚本都被 overlay.html 引入', overlayMissing.length === 0, overlayMissing.join(', '));

console.log('\n模块规模概览（前 10 · 有效代码/原始行）');
jsFiles.map(file => ({ file: relative(file), code: codeLines(file), raw: rawLines(file) }))
  .sort((a, b) => b.code - a.code)
  .slice(0, 10)
  .forEach(item => console.log(`  ${String(item.code).padStart(4)} / ${String(item.raw).padStart(4)}  ${item.file}`));

console.log('\n' + '-'.repeat(56));
console.log(`结构预算: ${pass + fail} 项 · 通过 ${pass} · 失败 ${fail}`);
console.log('-'.repeat(56));
process.exit(fail ? 1 : 0);
