#!/usr/bin/env node
/* ============================================================
 * 角色数据 → 内置角色包生成器
 *
 *   npm run data:pack
 *
 * 唯一数据源: data/characters.js
 * 输出:       data/packs/characters.json（格式 wwcharacters v1）
 *
 * 角色数据更新后跑一次，保证浏览器 / 桌面 / 角色包三条路径一致；
 * tests/unit/character-pack-sync.test.js 会校验两者是否同步。
 * ============================================================ */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PACK_FILE = path.join(ROOT, 'data', 'packs', 'characters.json');

function readSource(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

const sandbox = { console };
vm.createContext(sandbox);
['data/constants.js', 'data/mechanics.js', 'data/characters.js'].forEach(rel => {
  vm.runInContext(readSource(rel), sandbox, { filename: rel });
});
vm.runInContext('globalThis.__CHARS = FIVE_STAR.concat(FOUR_STAR);', sandbox);

const characters = sandbox.__CHARS || [];
if (!characters.length) {
  console.error('✗ 没有读到角色数据');
  process.exit(1);
}

let prior = {};
try {
  prior = JSON.parse(fs.readFileSync(PACK_FILE, 'utf8'));
} catch (err) {
  prior = {};
}

const pack = {
  format: 'wwcharacters',
  version: 1,
  pack: prior.pack || 'builtin',
  dataVersion: prior.dataVersion || '2026.12',
  gameVersion: prior.gameVersion || '4.0',
  author: prior.author || 'WWAxis',
  characters
};

fs.mkdirSync(path.dirname(PACK_FILE), { recursive: true });
fs.writeFileSync(PACK_FILE, JSON.stringify(pack, null, 2) + '\n', 'utf8');
console.log(`✓ 已生成 ${path.relative(ROOT, PACK_FILE)} · ${characters.length} 个角色`);
