'use strict';
const assert = require('node:assert/strict');
const { createUpdateLifecycle } = require('../../desktop/update/lifecycle');
let passed = 0;
function check(label, value) {
  assert.ok(value, label);
  console.log('  ✓ ' + label);
  passed++;
}

async function run() {
  const calls = [];
  let busy = false, current, backup = true, flush = true;
  const sender = {
    mainFrame: {}, isDestroyed: () => false, isLoadingMainFrame: () => false,
    send: (name, payload) => { calls.push(name); if (name === 'update:prepare') current = payload; }
  };
  const event = { sender, senderFrame: sender.mainFrame };
  const store = {
    freezeWrites: x => calls.push('freeze:' + x),
    flushChecked: () => flush
  };
  const guard = {
    flush: async () => ({ ok: true }),
    prepareUpgrade: async ({ toVersion }) => {
      calls.push('backup:' + toVersion);
      return { ok: backup, backup: { verified: backup } };
    }
  };
  const life = createUpdateLifecycle({
    Windows: { getMainWindow: () => ({ webContents: sender, isDestroyed: () => false }) },
    Settings: store, backend: store, guard, isBusy: () => busy, timeoutMs: 30
  });
  const start = () => life.prepareInstall({ version: '1.1.1' });
  const reply = (extra, source = event) => life.answer(source, { ...current, ok: true, ...extra });
  busy = true;
  check('录制期间拒绝，无保存请求', (await start()).errorCode === 'busy' && !current);
  busy = false;
  const first = start();
  check('仅允许渲染层收尾写入', life.permits('update-data:sync') && !life.permits('record:start'));
  check('并发安装被拒绝', (await start()).errorCode === 'busy');
  check('拒绝错误窗口', !reply({}, { ...event, sender: {} }));
  check('拒绝子框架', !reply({}, { ...event, senderFrame: {} }));
  check('拒绝错误版本', !reply({ version: '1.1.2' }));
  check('拒绝错误请求编号', !reply({ id: 'wrong' }));
  const stale = current;
  check('超时解除冻结，不生成备份', (await first).errorCode === 'save' && !calls.some(c => c.startsWith('backup:')));
  flush = false;
  const second = start();
  check('上次响应失效', !reply(stale));
  check('一次性应答', reply() && !reply());
  check('落盘失败不允许安装', (await second).errorCode === 'save' && life.permits('record:start'));
  flush = true;
  backup = false;
  const third = start();
  reply();
  check('备份失败恢复编辑', (await third).errorCode === 'backup' && calls.at(-1) === 'update:resume');
  backup = true;
  const good = start();
  reply();
  check('通过后禁止任何存档改写', (await good).ok && !life.permits('update-data:sync'));
  life.release();
  check('安装器失败时恢复操作', life.permits('record:start') && calls.at(-1) === 'update:resume');
  console.log('升级前握手单测: ' + passed + ' 项 · 通过 ' + passed + ' · 失败 0');
}
run().catch(err => { console.error(err); process.exitCode = 1; });
