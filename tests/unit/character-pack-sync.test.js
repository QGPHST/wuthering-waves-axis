#!/usr/bin/env node
/* ============================================================
 * 数据同步校验 · data/characters.js ↔ data/packs/characters.json
 *
 * 角色数据的唯一源文件是 data/characters.js；内置角色包由
 *   npm run data:pack
 * 生成。本测试防止只改一边导致浏览器 / 桌面数据不一致。
 *
 * 运行: node tests/unit/character-pack-sync.test.js
 * ============================================================ */

'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..', '..');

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

/* ---------- 读取 ---------- */

const sandbox = { console };
vm.createContext(sandbox);
['data/constants.js', 'data/mechanics.js', 'data/characters.js'].forEach(rel => {
  vm.runInContext(fs.readFileSync(path.join(ROOT, rel), 'utf8'), sandbox, { filename: rel });
});
vm.runInContext('globalThis.__CHARS = FIVE_STAR.concat(FOUR_STAR);', sandbox);
const chars = sandbox.__CHARS || [];

const pack = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'data', 'packs', 'characters.json'), 'utf8')
);
const packChars = Array.isArray(pack.characters) ? pack.characters : [];

/* ---------- 校验 ---------- */

console.log('\n内置角色包同步');

check('角色包格式正确', pack.format === 'wwcharacters' && pack.version === 1);
check('角色数量一致', packChars.length === chars.length,
  `JS ${chars.length} / JSON ${packChars.length}`);

const jsIds = new Set(chars.map(c => c.id));
const packIds = new Set(packChars.map(c => c.id));
const missing = chars.filter(c => !packIds.has(c.id)).map(c => c.id);
const extra = packChars.filter(c => !jsIds.has(c.id)).map(c => c.id);
check('id 集合一致', missing.length === 0 && extra.length === 0,
  '缺少: ' + missing.join(',') + ' / 多余: ' + extra.join(','));

const packMap = new Map(packChars.map(c => [c.id, c]));
const diffs = [];
chars.forEach(char => {
  const row = packMap.get(char.id);
  if (!row) return;
  const keys = new Set([...Object.keys(char), ...Object.keys(row)]);
  keys.forEach(key => {
    if (JSON.stringify(char[key]) !== JSON.stringify(row[key])) {
      diffs.push(char.id + '.' + key);
    }
  });
});
check('字段内容完全一致', diffs.length === 0,
  diffs.slice(0, 12).join(', ') + (diffs.length > 12 ? ' …' : ''));

if (diffs.length) {
  console.log('\n提示: 角色数据更新后请运行 npm run data:pack 重新生成内置角色包。');
}

console.log('\n' + '-'.repeat(56));
console.log(`角色包同步校验: ${pass + fail} 项 · 通过 ${pass} · 失败 ${fail}`);
console.log('-'.repeat(56));
process.exit(fail ? 1 : 0);
