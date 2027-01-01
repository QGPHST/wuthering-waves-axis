#!/usr/bin/env node
/* ============================================================
 * 纯逻辑单测 · desktop/auto-update.js 适配层
 *
 * 用假 electron / Settings / electron-updater 验证真实适配层:
 *   - 固定官方源与关闭自动下载 / 退出安装
 *   - 检查 → 下载（真实 SHA-512 校验）→ prepareInstall → 受保护安装交接 → app.quit
 *   - 官方链接经 shell.openExternal 打开
 * 运行: node tests/unit/update-engine-adapter.test.js
 * ============================================================ */

'use strict';

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { EventEmitter } = require('events');

const ROOT = path.resolve(__dirname, '..', '..');

let pass = 0;
let fail = 0;
const failures = [];

function check(name, cond, detail) {
  if (cond) {
    pass += 1;
    console.log('  \u2713 ' + name);
  } else {
    fail += 1;
    failures.push(name);
    console.log('  \u2717 ' + name + (detail ? ' \u2192 ' + detail : ''));
  }
}

function eq(name, actual, expected) {
  const same = Object.is(actual, expected) ||
    JSON.stringify(actual) === JSON.stringify(expected);
  check(name, same, '期望 ' + JSON.stringify(expected) + '，实际 ' + JSON.stringify(actual));
}

function section(title) {
  console.log('\n' + title);
}

async function waitUntil(predicate, timeoutMs) {
  const limit = Date.now() + (timeoutMs || 1500);
  while (Date.now() < limit) {
    if (predicate()) return true;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  return predicate();
}

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wwaxis-update-adapter-'));
const fixturePath = path.join(tmpDir, 'WWAxis-1.2.0-setup.exe');
const fixtureContent = Buffer.from('wwaxis-adapter-fake-installer-1.2.0');
fs.writeFileSync(fixturePath, fixtureContent);
const fixtureSha = crypto.createHash('sha512').update(fixtureContent).digest('base64');

const opened = [];
const snapshots = [];
const prepared = [];
const handoffs = [];
let appQuitCalls = 0;
const fakeElectron = {
  app: { isPackaged: true, getVersion: () => '1.1.0', quit() { appQuitCalls += 1; } },
  shell: {
    openExternal: async url => {
      opened.push(url);
    }
  }
};
const settingsData = { update: { autoEnabled: false, lastCheckAt: 0, manifestUrl: '' } };
const fakeSettings = {
  get() {
    return JSON.parse(JSON.stringify(settingsData));
  },
  patch(partial) {
    if (partial && partial.update) Object.assign(settingsData.update, partial.update);
    return JSON.parse(JSON.stringify(settingsData));
  }
};
const fakeIdentity = {
  detectIdentity: () => ({ mode: 'installed', reason: 'test' })
};
const emitter = new EventEmitter();
const fakeUpdater = {
  autoDownload: true,
  autoInstallOnAppQuit: true,
  allowPrerelease: true,
  allowDowngrade: true,
  disableWebInstaller: false,
  forceDevUpdateConfig: true,
  feedUrls: [],
  checkCalls: 0,
  downloadCalls: 0,
  quitCalls: [],
  setFeedURL(options) {
    this.feedUrls.push(options);
  },
  on(event, fn) {
    emitter.on(event, fn);
  },
  checkForUpdates() {
    this.checkCalls += 1;
    return Promise.resolve({
      isUpdateAvailable: true,
      updateInfo: {
        version: '1.2.0',
        tag: 'v1.2.0',
        releaseDate: '2026-12-26T00:00:00.000Z',
        releaseNotes: '<p>适配层测试</p>',
        files: [{ url: 'WWAxis-1.2.0-setup.exe', sha512: fixtureSha, size: fixtureContent.length }],
        path: 'WWAxis-1.2.0-setup.exe',
        sha512: fixtureSha
      }
    });
  },
  downloadUpdate() {
    this.downloadCalls += 1;
    return Promise.resolve([fixturePath]);
  },
  quitAndInstall() {
    this.quitCalls.push(Array.prototype.slice.call(arguments));
  }
};

const Signature = require('../../desktop/update/signature');
const { signRelease } = require('../../tools/sign-update.cjs');
const yaml = require('js-yaml');
const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
const pin = publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
const originalLoad = Module._load;
Module._load = function (request, parent) {
  if (request === 'electron') return fakeElectron;
  if (request === 'electron-updater') return { autoUpdater: fakeUpdater };
  const fromAutoUpdate = parent && typeof parent.filename === 'string' &&
    parent.filename.replace(/\\/g, '/').endsWith('desktop/auto-update.js');
  if (fromAutoUpdate && request === './update/signature') {
    return { verify: (candidate, signature) => Signature.verify(candidate, signature, pin) };
  }
  if (fromAutoUpdate && request === './update/protected-launch') {
    return {
      async launchProtectedInstaller({ file, candidate, canCommit }) {
        handoffs.push({ file, size: candidate.size, sha512: candidate.sha512, verified: candidate.verified });
        return canCommit() === true;
      }
    };
  }
  if (fromAutoUpdate && request === './settings') return fakeSettings;
  if (fromAutoUpdate && request === './update/identity') return fakeIdentity;
  return originalLoad.apply(this, arguments);
};

const AutoUpdate = require(path.join(ROOT, 'desktop', 'auto-update.js'));

async function main() {
  section('1. 适配层初始化');

  const initial = AutoUpdate.init({
    send: snapshot => snapshots.push(snapshot),
    prepareInstall: async payload => {
      prepared.push(payload);
      return { ok: true };
    }
  });
  eq('init 返回快照', [initial.mode, initial.available, initial.state, initial.version],
    ['installed', true, 'idle', '1.1.0']);
  check('关闭自动下载与退出安装并关闭预发布 / 降级',
    fakeUpdater.autoDownload === false && fakeUpdater.autoInstallOnAppQuit === false &&
    fakeUpdater.allowPrerelease === false && fakeUpdater.allowDowngrade === false &&
    fakeUpdater.disableWebInstaller === true && fakeUpdater.forceDevUpdateConfig === false);
  eq('适配层配置官方 GitHub 源', fakeUpdater.feedUrls[0], {
    provider: 'github',
    owner: 'QGPHST',
    repo: 'wuthering-waves-axis',
    channel: 'latest'
  });
  eq('status 与 getSnapshot 一致', AutoUpdate.status(), AutoUpdate.getSnapshot());
  check('init 推送完整快照', snapshots.length >= 1 && snapshots[0].state === 'idle');

  section('2. 检查 → 下载 → 准备 → 安装');

  const rejected = await AutoUpdate.check();
  eq('未签名更新被阻止', [rejected.errorCode, fakeUpdater.downloadCalls], ['manifest', 0]);
  const { updateInfo } = await fakeUpdater.checkForUpdates();
  const setup = path.join(tmpDir, updateInfo.path);
  fs.writeFileSync(setup, fixtureContent);
  const manifest = path.join(tmpDir, 'latest.yml');
  fs.writeFileSync(manifest, yaml.dump(updateInfo));
  signRelease(tmpDir, updateInfo.version, privateKey.export({ format: 'pem', type: 'pkcs8' }), pin);
  eq('安装包 SHA-256 文件', fs.readFileSync(setup + '.sha256', 'utf8'),
    crypto.createHash('sha256').update(fixtureContent).digest('hex') + '  ' + updateInfo.path + '\n');
  const signed = yaml.load(fs.readFileSync(manifest, 'utf8'));
  const unrelatedKey = crypto.generateKeyPairSync('ed25519').publicKey
    .export({ format: 'der', type: 'spki' }).toString('base64');
  const candidate = { version: signed.version, filename: signed.path, size: fixtureContent.length, sha512: fixtureSha };
  check('拒绝其他发布密钥', !Signature.verify(candidate, signed.wwaxisSignature, unrelatedKey));
  check('拒绝空公钥', !Signature.verify(candidate, signed.wwaxisSignature, ''));
  for (const field of Object.keys(candidate)) {
    check('拒绝签名字段篡改 ' + field, !Signature.verify({ ...candidate, [field]: 'changed' }, signed.wwaxisSignature, pin));
  }
  fakeUpdater.checkForUpdates = async () => ({ isUpdateAvailable: true, updateInfo: signed });
  const checked = await AutoUpdate.check();
  eq('检查成功', checked, { ok: true });
  const available = AutoUpdate.getSnapshot();
  eq('发现新版本', [available.state, available.info && available.info.version, available.info && available.info.notes],
    ['available', '1.2.0', '适配层测试']);
  eq('检查不触发下载', fakeUpdater.downloadCalls, 0);

  const downloadResult = await AutoUpdate.download();
  eq('开始下载', downloadResult, { ok: true });
  await waitUntil(() => AutoUpdate.getSnapshot().state === 'downloaded');
  const downloaded = AutoUpdate.getSnapshot();
  eq('真实 SHA-512 校验通过后进入 downloaded', [downloaded.state, downloaded.canInstall], ['downloaded', true]);
  eq('下载调用一次', fakeUpdater.downloadCalls, 1);

  const installResult = await AutoUpdate.install();
  eq('准备通过后只调用受保护交接一次，使用真实验签候选摘要',
    [installResult.ok, prepared, handoffs, fakeUpdater.quitCalls, appQuitCalls],
    [true, [{ version: '1.2.0' }], [{ file: fixturePath, size: fixtureContent.length, sha512: fixtureSha, verified: true }], [], 1]);
  eq('安装中快照', [AutoUpdate.getSnapshot().state, AutoUpdate.getSnapshot().canInstall], ['installing', false]);

  const aborted = AutoUpdate.abortInstall({ errorCode: 'install', error: '模拟主进程退出失败' });
  eq('已交接安装不能取消或重新启动旧执行路径',
    [aborted.ok, aborted.errorCode, AutoUpdate.getSnapshot().state, AutoUpdate.getSnapshot().canInstall, handoffs.length, fakeUpdater.quitCalls.length],
    [false, 'busy', 'installing', false, 1, 0]);

  section('3. 官方链接');

  const portable = await AutoUpdate.openOfficial('portable');
  eq('便携入口使用同版本 portable.exe', [portable.ok, opened[0]],
    [true, 'https://github.com/QGPHST/wuthering-waves-axis/releases/download/v1.2.0/WWAxis-1.2.0-portable.exe']);
  const release = await AutoUpdate.openOfficial('release');
  eq('发布页入口使用官方标签页', [release.ok, opened[1]],
    [true, 'https://github.com/QGPHST/wuthering-waves-axis/releases/tag/v1.2.0']);
  const bad = await AutoUpdate.openOfficial('https://evil.example');
  eq('非法入口不打开浏览器', [bad.ok, bad.errorCode, opened.length], [false, 'unsupported', 2]);

  fs.rmSync(tmpDir, { recursive: true, force: true });
  Module._load = originalLoad;

  console.log('\n' + '-'.repeat(56));
  console.log('更新适配层单测: ' + (pass + fail) + ' 项 · 通过 ' + pass + ' · 失败 ' + fail);
  if (fail) {
    console.log('失败项:');
    failures.forEach(name => console.log('  - ' + name));
    console.log('-'.repeat(56));
    process.exitCode = 1;
  } else {
    console.log('全部通过');
    console.log('-'.repeat(56));
  }
}

main().catch(err => {
  console.error('\n✗ 测试异常中止:', err);
  Module._load = originalLoad;
  fs.rmSync(tmpDir, { recursive: true, force: true });
  process.exit(1);
});
