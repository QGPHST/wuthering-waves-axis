'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const { createPool, run } = require('../test-temp.cjs');

async function check(base) {
  const evidence = path.join(base, 'evidence');
  const messages = [];
  const pool = createPool(base, evidence, message => messages.push(message));
  const child = String.raw`
    const fs = require('node:fs'), path = require('node:path');
    const dir = require('node:os').tmpdir();
    if (dir !== process.env.TEMP || dir !== process.env.TMPDIR || dir !== process.env.TMP) process.exit(9);
    fs.mkdirSync(path.join(dir, 'Cache'));
    fs.writeFileSync(path.join(dir, 'Cache', 'skip.log'), 'cache');
    fs.writeFileSync(path.join(dir, 'shot.png'), 'sample');
    console.log('sample stdout');
    console.error('sample stderr');
  `;
  assert.equal(await run(process.execPath, ['-e', child], 'success', pool), 0);
  assert.deepEqual(fs.readdirSync(pool.root), []);
  assert.ok(!fs.existsSync(evidence));
  assert.equal(await run(process.execPath, ['-e', child + 'process.exitCode = 7;'], 'fixture', pool), 7);
  assert.deepEqual(fs.readdirSync(pool.root), []);
  assert.ok(messages.some(message => message.includes('失败证据')));
  const folder = path.join(evidence, fs.readdirSync(evidence)[0]);
  const log = fs.readFileSync(path.join(folder, 'output.log'), 'utf8');
  assert.match(log, /sample stdout/);
  assert.match(log, /sample stderr/);
  assert.match(log, /fixture exit 7/);
  assert.ok(messages.includes('fixture exit 7'));
  assert.equal(JSON.parse(fs.readFileSync(path.join(folder, 'result.json'))).code, 7);
  assert.deepEqual(fs.readdirSync(path.join(folder, 'tmp')), ['shot.png']);

  // 模拟窗口提前关闭，子进程退出 0 但没有执行完 S4。
  const preload = path.join(base, 'early-exit.cjs');
  fs.writeFileSync(preload, 'process.exit(0);');
  const previous = process.env.NODE_OPTIONS;
  try {
    process.env.NODE_OPTIONS = '--require "' + preload.replaceAll('\\', '/') + '"';
    const status = await run(process.execPath, ['tests/s4-cloud-share/run.test.js'], 'S4 early exit', pool);
    assert.equal(status, 1);
    assert.ok(messages.some(message => message.includes('S4 未完成')));
  } finally {
    if (previous === undefined) delete process.env.NODE_OPTIONS;
    else process.env.NODE_OPTIONS = previous;
  }

  const dead = spawnSync(process.execPath, ['-e', '']).pid;
  const ttl = 72 * 3600000;
  function abandoned(extra = {}) {
    const job = pool.begin('stale');
    fs.writeFileSync(path.join(job.dir, 'owner.json'), JSON.stringify({ ...job.meta, pid: dead, ...extra }));
    return job;
  }
  const stale = abandoned();
  const active = pool.begin('active');
  const liveChild = abandoned({ child: process.pid });
  const invalid = abandoned({ owner: 'other' });
  const invalidChild = abandoned({ child: -1 });
  const unknown = path.join(pool.root, 'run-abcdef');
  fs.mkdirSync(unknown);
  const recent = abandoned();
  const future = Date.now() + ttl + 10000;
  const file = path.join(recent.work, 'recent.log');
  fs.writeFileSync(file, 'recent');
  fs.utimesSync(file, new Date(future), new Date(future));
  const linked = abandoned();
  fs.symlinkSync(folder, path.join(linked.work, 'outside'), 'junction');
  assert.equal(pool.sweep(stale.meta.started + ttl), 0);
  assert.equal(pool.sweep(future), 1);
  assert.ok(!fs.existsSync(stale.dir));
  for (const dir of [active.dir, liveChild.dir, invalid.dir, invalidChild.dir, unknown, recent.dir, linked.dir, folder]) {
    assert.ok(fs.existsSync(dir), dir);
  }
  assert.throws(() => pool.finish({ ...active, dir: folder }, 0));
  assert.throws(() => pool.finish(invalid, 0));
  pool.finish(active, 0);
  assert.ok(!fs.existsSync(active.dir));
  console.log('✓ 测试目录隔离、成功清理、失败归档、72 小时边界、进程和链接保护');
}

const base = fs.mkdtempSync(path.join(os.tmpdir(), 'pool-'));
check(base).finally(() => fs.rmSync(base, { recursive: true, force: true }));
