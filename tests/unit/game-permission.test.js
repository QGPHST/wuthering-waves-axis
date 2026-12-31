'use strict';
const assert = require('node:assert/strict');
const { inspect, isTargetForeground, createElevatedTransport, isGameWindow, collectCandidates } = require('../../desktop/game-permission');
const platform = 'win32', arch = 'x64';
const target = {
  pid: 321, created: 'abcdef', session: 1, integrity: 0x2000,
  image: 'D:\\Wuthering Waves Game\\Client\\Binaries\\Win64\\Client-Win64-Shipping.exe'
};
const run = async () => {
  const opts = ({ candidates = [target], self = { session: 1, integrity: 0x2000 },
    expected, foreground = target } = {}) => ({
    platform, arch, targetId: expected,
    reader: { candidates: () => candidates, self: () => self, foregroundTarget: () => foreground }
  });
  for (const title of ['鸣潮', '鸣潮  ', '鳴潮 ', 'Wuthering Waves', 'Wuthering Waves  ', 'Wuthering Waves'.padEnd(64, ' ')]) {
    assert.equal(isGameWindow('UnrealWindow', title), true);
  }
  for (const title of [' 鸣潮', '鸣潮\t', '鸣潮\u00a0', '鸣潮  other', '鸣潮\n', 'wuthering waves', 'Wuthering Waves'.padEnd(65, ' '), 'Wuthering Waves Launcher', '', null]) {
    assert.equal(isGameWindow('UnrealWindow', title), false);
  }
  assert.equal(isGameWindow('OtherWindow', '鸣潮  '), false);
  const visited = [];
  const titles = ['other', '鸣潮  ', '鸣潮 other', '鸣潮  ', '鳴潮 '];
  const reader = {
    next: hwnd => Number(hwnd) < titles.length ? Number(hwnd)+1 : 0,
    visible: hwnd => hwnd !== 5,
    title: hwnd => titles[hwnd-1],
    pidOf: hwnd => { visited.push(hwnd); return target.pid; },
    describe: () => target
  };
  assert.deepEqual(collectCandidates(reader), [target]);
  assert.deepEqual(visited, [2,2,4]);
  assert.equal(collectCandidates({...reader, next: hwnd => Number(hwnd)+1, visible: () => false}),null);
  assert.deepEqual(inspect(opts()), {
    status: 'compatible', reason: 'supported-integrity', targetId: '321:abcdef', canAuthorize: false
  });
  assert.deepEqual(inspect(opts({ candidates: [{ ...target, integrity: 0x3000 }] })), {
    status: 'needsElevation', reason: 'higher-integrity', targetId: '321:abcdef', canAuthorize: false
  });
  assert.equal(inspect(opts({ candidates: [] })).reason, 'target-not-found');
  assert.equal(inspect(opts({ candidates: null })).reason, 'target-query-failed');
  assert.equal(inspect(opts({ candidates: [target, { ...target, pid: 333 }] })).reason, 'multiple-targets');
  assert.equal(inspect(opts({ candidates: [{ ...target, image: 'C:\\wrong.exe' }] })).reason, 'target-identity');
  assert.equal(inspect(opts({ candidates: [{ ...target, image: 'E:\\Games\\AnyFolder\\Client\\Binaries\\Win64\\Client-Win64-Shipping.exe' }] })).status, 'compatible');
  assert.equal(inspect(opts({ candidates: [{ ...target, image: 'C:\\Games\\Wuthering Waves.exe' }] })).reason, 'target-identity');
  assert.equal(inspect(opts({ candidates: [{ ...target, image: 'C:\\Games\\Client\\Binaries\\Win64\\Client-Win64-Shipping.exe.bak' }] })).reason, 'target-identity');
  assert.equal(inspect(opts({ candidates: [{ ...target, image: 'Client\\Binaries\\Win64\\Client-Win64-Shipping.exe' }] })).reason, 'target-identity');
  assert.equal(isTargetForeground('321:abcdef', opts({ foreground: { ...target, image:'C:\\Games\\Wuthering Waves.exe' } })),false);
  assert.equal(inspect(opts({ candidates: [{ ...target, integrity: null }] })).reason, 'integrity-unavailable');
  assert.equal(inspect(opts({ self: { session: 2, integrity: 0x2000 } })).reason, 'target-session');
  assert.equal(inspect(opts({ expected: '321:deadbeef' })).reason, 'target-changed');
  assert.equal(inspect({ platform: 'linux', arch }).status, 'unsupported');
  assert.equal(inspect({ platform, arch: 'arm64' }).status, 'unsupported');
  assert.equal(inspect({ platform, arch, reader: { candidates() { throw new Error(); } } }).reason, 'inspection-failed');
  assert.equal(isTargetForeground('321:abcdef', opts()), true);
  assert.equal(isTargetForeground('321:abcdef', opts({ foreground: { ...target, created: 'new' } })), false);
  assert.equal(isTargetForeground('321:abcdef', opts({ foreground: null })), false);
  await assert.rejects(createElevatedTransport(), { code: 'helper-unavailable' });
  console.log('game-permission: identity, bounded window enumeration and title matching passed');
};
run().catch(error => { console.error(error); process.exitCode = 1; });
