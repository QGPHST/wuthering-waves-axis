#!/usr/bin/env node
/* ============================================================
 * 桌面模块依赖图单测
 *
 * 检查:
 *   1. relative require 均能解析到真实文件
 *   2. desktop/ 模块 require 图无循环依赖
 *   3. 除预加载脚本外，所有桌面模块都能从 desktop/main.js 到达
 *   4. IPC 模块不反向 require desktop/main.js
 *
 * 运行: node tests/unit/dependency-graph.test.js
 * ============================================================ */

'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const DESKTOP = path.join(ROOT, 'desktop');
const MAIN = path.join(DESKTOP, 'main.js');
const PRELOAD_FILES = new Set([
  'desktop/main-preload.js',
  'desktop/overlay-preload.js'
]);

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

function walk(dir, out) {
  fs.readdirSync(dir, { withFileTypes: true }).forEach(entry => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.name.endsWith('.js')) out.push(full);
  });
  return out;
}

function rel(file) {
  return path.relative(ROOT, file).replace(/\\/g, '/');
}

function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1');
}

function resolveLocal(fromFile, spec) {
  const base = path.resolve(path.dirname(fromFile), spec);
  const candidates = [base, base + '.js', path.join(base, 'index.js')];
  return candidates.find(file => fs.existsSync(file) && fs.statSync(file).isFile()) || null;
}

console.log('\n依赖图: desktop/');

const files = walk(DESKTOP, []).sort();
const fileSet = new Set(files);
const graph = new Map();
const missing = [];
const mainRefs = [];

files.forEach(file => {
  const src = stripComments(fs.readFileSync(file, 'utf8'));
  const deps = [];
  for (const match of src.matchAll(/require\(\s*['"](\.[^'"]+)['"]\s*\)/g)) {
    const target = resolveLocal(file, match[1]);
    if (!target) {
      missing.push(`${rel(file)} → ${match[1]}`);
      continue;
    }
    if (target === MAIN) mainRefs.push(rel(file));
    if (fileSet.has(target)) deps.push(target);
  }
  graph.set(file, deps);
});

check('相对 require 路径全部可解析', missing.length === 0, missing.join(', '));

const cycles = [];
const visited = new Set();
const onStack = new Set();
function dfs(file, stack) {
  if (onStack.has(file)) {
    const start = stack.indexOf(file);
    cycles.push(stack.slice(start).concat(file).map(rel).join(' → '));
    return;
  }
  if (visited.has(file)) return;
  visited.add(file);
  onStack.add(file);
  stack.push(file);
  (graph.get(file) || []).forEach(dep => dfs(dep, stack));
  stack.pop();
  onStack.delete(file);
}
files.forEach(file => dfs(file, []));
check('desktop/ require 图无循环依赖', cycles.length === 0, cycles.join('; '));

const reachable = new Set();
function reach(file) {
  if (reachable.has(file)) return;
  reachable.add(file);
  (graph.get(file) || []).forEach(reach);
}
reach(MAIN);
const unreachable = files
  .filter(file => !PRELOAD_FILES.has(rel(file)) && !reachable.has(file))
  .map(rel);
check('所有非预加载模块均可从 desktop/main.js 到达', unreachable.length === 0, unreachable.join(', '));

const ipcToMain = mainRefs.filter(file => file.startsWith('desktop/ipc/'));
check('IPC 模块不反向依赖 desktop/main.js', ipcToMain.length === 0, ipcToMain.join(', '));

console.log('\n' + '-'.repeat(56));
console.log(`依赖图: ${pass + fail} 项 · 通过 ${pass} · 失败 ${fail}`);
console.log('-'.repeat(56));
process.exit(fail ? 1 : 0);
