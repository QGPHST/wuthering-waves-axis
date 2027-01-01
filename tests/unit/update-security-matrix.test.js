#!/usr/bin/env node
/* ============================================================
 * R7 · M2 更新文件身份与事务安全隔离矩阵
 *
 * 仅使用临时目录合成文件、测试替身与模拟安装接口；
 * 不发起网络请求、不执行真实安装器、不读取正式私钥。
 * 合成 Ed25519 密钥只存在于本进程内存，不写入任何文件。
 * 运行: node tests/unit/update-security-matrix.test.js
 * ============================================================ */

'use strict';

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');

const ROOT = path.resolve(__dirname, '..', '..');
const Verify = require(path.join(ROOT, 'desktop', 'update', 'verify.js'));
const Engine = require(path.join(ROOT, 'desktop', 'update', 'engine.js'));
const Signature = require(path.join(ROOT, 'desktop', 'update', 'signature.js'));
const Lifecycle = require(path.join(ROOT, 'desktop', 'update', 'lifecycle.js'));
const RecordRecovery = require(path.join(ROOT, 'desktop', 'record-recovery.js'));

/* ---------- 迷你断言 ---------- */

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
  const same = Object.is(actual, expected) || JSON.stringify(actual) === JSON.stringify(expected);
  check(name, same, '期望 ' + JSON.stringify(expected) + '，实际 ' + JSON.stringify(actual));
}

function section(title) {
  console.log('\n' + title);
}

/* ---------- 合成夹具 ---------- */

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wwaxis-update-matrix-'));
let seq = 0;

const synthetic = crypto.generateKeyPairSync('ed25519');
const syntheticPub = synthetic.publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
const otherKey = crypto.generateKeyPairSync('ed25519');
const otherPub = otherKey.publicKey.export({ type: 'spki', format: 'der' }).toString('base64');

function signWith(privateKey, candidate) {
  return crypto.sign(null, Signature.message(candidate), privateKey).toString('base64');
}

function sha512Of(buffer) {
  return crypto.createHash('sha512').update(buffer).digest('base64');
}

function contentFor(version) {
  return Buffer.from('wwaxis-synthetic-installer-' + version + '-' + 'X'.repeat(128));
}

function makeInfo(version, overrides) {
  const o = overrides || {};
  const content = contentFor(version);
  const sha512 = sha512Of(content);
  const base = {
    version: version,
    tag: 'v' + version,
    releaseDate: '2026-12-31T00:00:00.000Z',
    releaseNotes: '<p>合成更新说明</p>',
    files: [{ url: 'WWAxis-' + version + '-setup.exe', sha512: sha512, size: content.length }],
    path: 'WWAxis-' + version + '-setup.exe',
    sha512: sha512
  };
  Object.keys(o).forEach(key => { base[key] = o[key]; });
  return base;
}

function signedInfo(version, overrides) {
  const info = makeInfo(version, overrides);
  const candidate = {
    version: info.version,
    filename: info.files[0].url,
    size: info.files[0].size,
    sha512: info.files[0].sha512
  };
  info.wwaxisSignature = signWith(synthetic.privateKey, candidate);
  return info;
}

function createClock() {
  let now = 1700000000000;
  let idSeq = 1;
  const timers = new Map();
  return {
    now: () => now,
    setTimeout(fn, ms) {
      const id = idSeq++;
      timers.set(id, { fn: fn, at: now + Math.max(0, Number(ms) || 0) });
      return id;
    },
    clearTimeout(id) { timers.delete(id); }
  };
}

function createFakeToken() {
  let cancelled = false;
  const handlers = [];
  return {
    get cancelled() { return cancelled; },
    cancel() {
      if (cancelled) return;
      cancelled = true;
      handlers.splice(0).forEach(fn => fn());
    },
    onCancel(fn) {
      if (cancelled) fn();
      else handlers.push(fn);
    }
  };
}

function createDeferred() {
  let resolveFn;
  let rejectFn;
  const promise = new Promise((resolve, reject) => { resolveFn = resolve; rejectFn = reject; });
  return { promise: promise, resolve: resolveFn, reject: rejectFn };
}

function createFakeUpdater() {
  const emitter = new EventEmitter();
  return {
    autoDownload: true,
    autoInstallOnAppQuit: true,
    allowPrerelease: true,
    allowDowngrade: true,
    disableWebInstaller: false,
    forceDevUpdateConfig: true,
    feedUrls: [],
    checkCalls: 0,
    downloadCalls: [],
    quitCalls: [],
    nextCheck: null,
    nextDownload: null,
    quitImpl: null,
    setFeedURL(options) { this.feedUrls.push(options); },
    on(event, fn) { emitter.on(event, fn); },
    emit(event) { emitter.emit.apply(emitter, arguments); },
    checkForUpdates() {
      this.checkCalls += 1;
      if (typeof this.nextCheck === 'function') return Promise.resolve(this.nextCheck(this));
      return Promise.resolve(this.nextCheck || { isUpdateAvailable: false, updateInfo: {} });
    },
    downloadUpdate(token) {
      this.downloadCalls.push(token);
      if (typeof this.nextDownload === 'function') return this.nextDownload(token);
      return Promise.resolve([]);
    },
    quitAndInstall() {
      this.quitCalls.push(Array.prototype.slice.call(arguments));
      if (typeof this.quitImpl === 'function') return this.quitImpl.apply(this, arguments);
      return undefined;
    }
  };
}

function createEnv(options) {
  const o = options || {};
  const clock = o.clock || createClock();
  const updater = o.updater || createFakeUpdater();
  const snapshots = [];
  const installErrors = [];
  const removed = [];
  const verifyCalls = [];
  const engine = Engine.createUpdateEngine({
    updater: updater,
    launchProtectedInstaller: o.launchProtectedInstaller || (async ({ canCommit }) => {
      if (!canCommit()) return false;
      return (await updater.quitAndInstall(true, true)) !== false;
    }),
    appInfo: { version: '1.1.0', isPackaged: true, execPath: 'C:\\Users\\Tester\\AppData\\Local\\Programs\\WWAxis\\WWAxis.exe' },
    detectMode: () => 'installed',
    settings: {
      get: () => ({ update: { autoEnabled: false, lastCheckAt: 0 } }),
      patch: () => ({ update: { autoEnabled: false, lastCheckAt: 0 } })
    },
    clock: clock,
    verifyManifest: o.verifyManifest,
    verifyDownloadedFile: o.verifyDownloadedFile || (async (filePath, expected) => {
      verifyCalls.push({ filePath: filePath, expected: expected });
      return Verify.verifyFileSha512(filePath, expected);
    }),
    removeFile: o.removeFile || (filePath => {
      removed.push(filePath);
      Verify.removeFileQuietly(filePath);
    }),
    createCancellationToken: o.createCancellationToken || createFakeToken,
    prepareTimeoutMs: o.prepareTimeoutMs == null ? 30000 : o.prepareTimeoutMs,
    send: snapshot => snapshots.push(snapshot),
    prepareInstall: o.prepareInstall,
    onInstallError: payload => {
      installErrors.push(payload);
      if (typeof o.onInstallError === 'function') o.onInstallError(payload);
    },
    logger: { warn() {} }
  });
  engine.init({});
  return { engine, updater, clock, snapshots, installErrors, removed, verifyCalls };
}

function writeSetupFile(version, buffer) {
  const filePath = path.join(tmpDir, 'cache-' + (++seq) + '-' + version + '-setup.exe');
  fs.writeFileSync(filePath, buffer == null ? contentFor(version) : buffer);
  return filePath;
}

/* ---------- 生命周期与窗口替身 ---------- */

function createLifecycleEnv(options) {
  const o = options || {};
  const calls = [];
  const sent = [];
  const frame = {};
  const holder = {};
  const state = {
    frozenBackend: false,
    frozenSettings: false,
    settingsFlush: o.settingsFlush !== false,
    backendFlush: o.backendFlush !== false,
    guardFlush: o.guardFlush !== false,
    prepareUpgrade: o.prepareUpgrade || (async () => ({ ok: true, backup: { id: 'b1', verified: true } })),
    busy: !!o.busy,
    relaunched: 0,
    quit: 0
  };
  const sender = {
    mainFrame: frame,
    isDestroyed: () => false,
    isLoadingMainFrame: () => false,
    send(channel, payload) {
      sent.push({ channel, payload });
      if (channel === 'update:prepare' && typeof o.onPrepare === 'function') o.onPrepare(payload, holder.env);
    }
  };
  const mainWindow = { isDestroyed: () => false, webContents: sender };
  const guard = {
    flush: async () => { calls.push('guard:flush'); return { ok: state.guardFlush }; },
    prepareUpgrade: async input => {
      calls.push('guard:prepareUpgrade');
      return state.prepareUpgrade(input);
    },
    restoreBackup: async () => ({ ok: true })
  };
  const lifecycle = Lifecycle.createUpdateLifecycle({
    app: { relaunch() { state.relaunched += 1; }, quit() { state.quit += 1; } },
    Windows: { getMainWindow: () => mainWindow },
    Settings: {
      freezeWrites(value) { calls.push('settings:freeze:' + value); state.frozenSettings = value; },
      flushChecked: () => state.settingsFlush
    },
    backend: {
      freezeWrites(value) { calls.push('backend:freeze:' + value); state.frozenBackend = value; },
      flushChecked: () => state.backendFlush
    },
    guard: guard,
    isBusy: () => state.busy,
    timeoutMs: o.timeoutMs == null ? 12000 : o.timeoutMs
  });
  holder.env = { lifecycle, state, calls, sent, sender, frame, event: { sender: sender, senderFrame: frame } };
  return holder.env;
}

function answerPrepare(env, payload, override) {
  const answer = Object.assign({ id: payload.id, version: payload.version, ok: true }, override || {});
  return env.lifecycle.answer(env.event, answer);
}

/* ---------- 主流程 ---------- */

async function main() {
  const verifyWithSynthetic = (candidate, signature) => Signature.verify(candidate, signature, syntheticPub);

  /* ============================================================
   * 1. 合法更新（合成密钥）
   * ============================================================ */
  section('1. 合法更新（合成 Ed25519 密钥，模拟安装接口）');

  {
    const filePath = writeSetupFile('1.2.0');
    const life = createLifecycleEnv({
      onPrepare: (payload, env) => {
        const accepted = answerPrepare(env, payload);
        check('渲染层应答被接受（同一窗口与帧）', accepted === true);
      }
    });
    const env = createEnv({
      verifyManifest: verifyWithSynthetic,
      prepareInstall: life.lifecycle.prepareInstall,
      onInstallError: life.lifecycle.release
    });
    env.updater.nextCheck = { isUpdateAvailable: true, updateInfo: signedInfo('1.2.0') };
    env.updater.nextDownload = async () => [filePath];
    const checkResult = await env.engine.check();
    check('签名合法的新版本通过检查', checkResult.ok === true && env.engine.snapshot().state === 'available');
    eq('候选版本与标签来自已验签清单', [env.engine.snapshot().info.version], ['1.2.0']);
    const dl = await env.engine.download();
    check('下载请求被接受', dl.ok === true);
    await new Promise(resolve => setTimeout(resolve, 20));
    check('下载文件 SHA-512 校验通过并进入 downloaded',
      env.engine.snapshot().state === 'downloaded' && env.verifyCalls.length === 1 &&
      env.verifyCalls[0].filePath === filePath);
    const installResult = await env.engine.install();
    check('下载及安装准备前后均校验同一路径并调用模拟安装接口恰一次',
      installResult.ok === true && env.updater.quitCalls.length === 1 &&
      env.verifyCalls.length === 3 && env.verifyCalls[1].filePath === filePath && env.verifyCalls[2].filePath === filePath &&
      env.engine.snapshot().state === 'installing', JSON.stringify(installResult));
    eq('模拟安装参数为静默并强制重启', env.updater.quitCalls[0], [true, true]);
    check('三次摘要校验使用相同路径及清单摘要（不证明启动身份）',
      env.verifyCalls.every(call => call.filePath === filePath && call.expected === sha512Of(contentFor('1.2.0'))));
    check('安装阶段冻结存档写入且不发送 resume',
      life.state.frozenBackend === true && life.state.frozenSettings === true &&
      !life.sent.some(item => item.channel === 'update:resume'));
    const again = await env.engine.install();
    check('安装中 canInstall 为 false 且重复安装被拒绝',
      env.engine.snapshot().canInstall === false && again.errorCode === 'busy' &&
      env.updater.quitCalls.length === 1);
  }

  /* ============================================================
   * 2. 缺少签名 / 错误公钥
   * ============================================================ */
  section('2. 缺少签名与错误公钥');

  {
    const env = createEnv({ verifyManifest: Signature.verify });
    env.updater.nextCheck = { isUpdateAvailable: true, updateInfo: makeInfo('1.2.0') };
    const result = await env.engine.check();
    check('缺少 wwaxisSignature 时拒绝（生产验签函数）',
      result.ok === false && result.errorCode === 'manifest' && env.engine.snapshot().state === 'error' &&
      env.engine.snapshot().info === null && env.engine.snapshot().canInstall === false);
  }
  {
    const env = createEnv({ verifyManifest: Signature.verify });
    env.updater.nextCheck = { isUpdateAvailable: true, updateInfo: signedInfo('1.2.0') };
    const result = await env.engine.check();
    check('合成密钥签名无法通过生产公钥验签（错误公钥被拒绝）',
      result.ok === false && result.errorCode === 'manifest');
    const info = signedInfo('1.2.0');
    const candidate = { version: '1.2.0', filename: info.files[0].url, size: info.files[0].size, sha512: info.files[0].sha512 };
    check('合成公钥自身验签成功而其它公钥失败',
      Signature.verify(candidate, info.wwaxisSignature, syntheticPub) === true &&
      Signature.verify(candidate, info.wwaxisSignature, otherPub) === false &&
      Signature.verify(candidate, info.wwaxisSignature) === false);
    check('合成公钥为合法 Ed25519 SPKI DER',
      crypto.createPublicKey({ key: Buffer.from(syntheticPub, 'base64'), format: 'der', type: 'spki' })
        .asymmetricKeyType === 'ed25519');
  }

  /* ============================================================
   * 3. 版本 / 文件名 / 大小 / 摘要不匹配
   * ============================================================ */
  section('3. 版本、文件名、大小与摘要不匹配');

  {
    const env = createEnv({ verifyManifest: verifyWithSynthetic });
    env.updater.nextCheck = { isUpdateAvailable: true, updateInfo: signedInfo('1.2.0', { tag: 'v1.3.0' }) };
    const result = await env.engine.check();
    check('标签与版本不匹配被拒绝', result.ok === false && result.errorCode === 'manifest');
  }
  {
    const env = createEnv({ verifyManifest: verifyWithSynthetic });
    env.updater.nextCheck = { isUpdateAvailable: true, updateInfo: signedInfo('1.2.0', {
      files: [{ url: 'WWAxis-1.2.0-portable.exe', sha512: sha512Of(contentFor('1.2.0')), size: contentFor('1.2.0').length }]
    }) };
    const result = await env.engine.check();
    check('文件名不匹配（便携版冒充安装包）被拒绝', result.ok === false && result.errorCode === 'manifest');
  }
  {
    const env = createEnv({ verifyManifest: verifyWithSynthetic });
    env.updater.nextCheck = { isUpdateAvailable: true, updateInfo: signedInfo('1.2.0') };
    const available = await env.engine.check();
    const tamperedInfo = signedInfo('1.2.0');
    tamperedInfo.files[0].size += 1;
    env.updater.nextCheck = { isUpdateAvailable: true, updateInfo: tamperedInfo };
    const tampered = await env.engine.check();
    check('清单文件大小被篡改后签名验签失败并被拒绝',
      available.ok === true && tampered.ok === false && tampered.errorCode === 'manifest');
  }
  {
    const env = createEnv({ verifyManifest: verifyWithSynthetic });
    const wrongSha = sha512Of(Buffer.from('other-content'));
    env.updater.nextCheck = { isUpdateAvailable: true, updateInfo: signedInfo('1.2.0', {
      files: [{ url: 'WWAxis-1.2.0-setup.exe', sha512: wrongSha, size: contentFor('1.2.0').length }],
      sha512: wrongSha
    }) };
    const filePath = writeSetupFile('1.2.0');
    env.updater.nextDownload = async () => [filePath];
    const checked = await env.engine.check();
    await env.engine.download();
    await new Promise(resolve => setTimeout(resolve, 20));
    check('下载文件摘要与清单不一致时按完整性错误拒绝并清理文件',
      checked.ok === true && env.engine.snapshot().state === 'error' &&
      env.engine.snapshot().errorCode === 'integrity' && env.removed.includes(filePath) &&
      env.engine.snapshot().canInstall === false);
  }
  {
    const env = createEnv({ verifyManifest: verifyWithSynthetic });
    env.updater.nextCheck = { isUpdateAvailable: true, updateInfo: signedInfo('1.2.0') };
    const filePath = writeSetupFile('1.2.0', Buffer.from('corrupted download bytes'));
    env.updater.nextDownload = async () => [filePath];
    await env.engine.check();
    await env.engine.download();
    await new Promise(resolve => setTimeout(resolve, 20));
    check('下载内容损坏时拒绝进入 downloaded', env.engine.snapshot().state === 'error' &&
      env.engine.snapshot().errorCode === 'integrity' && env.removed.includes(filePath));
  }

  /* ============================================================
   * 4. 安装前文件发生变化
   * ============================================================ */
  section('4. 安装前文件发生变化');

  {
    const filePath = writeSetupFile('1.2.0');
    const env = createEnv({ verifyManifest: verifyWithSynthetic, prepareInstall: async () => ({ ok: true }) });
    env.updater.nextCheck = { isUpdateAvailable: true, updateInfo: signedInfo('1.2.0') };
    env.updater.nextDownload = async () => [filePath];
    await env.engine.check();
    await env.engine.download();
    await new Promise(resolve => setTimeout(resolve, 20));
    fs.writeFileSync(filePath, Buffer.from('replaced after download'));
    const result = await env.engine.install();
    check('安装前缓存被替换时阻止安装且不调用安装接口',
      result.ok === false && result.errorCode === 'integrity' &&
      env.updater.quitCalls.length === 0 && env.engine.snapshot().state === 'error' &&
      env.engine.snapshot().canInstall === false);
  }
  {
    const filePath = writeSetupFile('1.2.0');
    const env = createEnv({ verifyManifest: verifyWithSynthetic, prepareInstall: async () => ({ ok: true }) });
    env.updater.nextCheck = { isUpdateAvailable: true, updateInfo: signedInfo('1.2.0') };
    env.updater.nextDownload = async () => [filePath];
    await env.engine.check();
    await env.engine.download();
    await new Promise(resolve => setTimeout(resolve, 20));
    fs.unlinkSync(filePath);
    const result = await env.engine.install();
    check('安装前缓存丢失时阻止安装', result.ok === false && result.errorCode === 'integrity' &&
      env.updater.quitCalls.length === 0);
  }

  {
    const filePath = writeSetupFile('1.2.0');
    let recovered = false;
    const env = createEnv({
      verifyManifest: verifyWithSynthetic,
      prepareInstall: async () => {
        fs.writeFileSync(filePath, Buffer.from('replaced during preparation'));
        return { ok: true };
      },
      onInstallError: () => { recovered = true; }
    });
    env.updater.nextCheck = { isUpdateAvailable: true, updateInfo: signedInfo('1.2.0') };
    env.updater.nextDownload = async () => [filePath];
    await env.engine.check();
    await env.engine.download();
    await new Promise(resolve => setTimeout(resolve, 20));
    const result = await env.engine.install();
    check('安装准备期间内容变化时拒绝安装并通知恢复，不删除路径',
      result.ok === false && result.errorCode === 'integrity' &&
      env.verifyCalls.length === 3 && env.updater.quitCalls.length === 0 &&
      env.engine.snapshot().state === 'error' && env.engine.snapshot().canInstall === false &&
      recovered && env.installErrors.length === 1 &&
      env.installErrors[0].errorCode === 'integrity' && !env.removed.includes(filePath));
  }

  /* ============================================================
   * 5. 重复请求与并发互斥
   * ============================================================ */
  section('5. 重复请求更新与并发互斥');

  {
    const filePath = writeSetupFile('1.2.0');
    const env = createEnv({ verifyManifest: verifyWithSynthetic });
    const pending = createDeferred();
    env.updater.nextCheck = { isUpdateAvailable: true, updateInfo: signedInfo('1.2.0') };
    env.updater.nextDownload = () => pending.promise;
    await env.engine.check();
    const first = await env.engine.download();
    const second = await env.engine.download();
    const during = await env.engine.check();
    check('下载进行中重复下载/检查均返回 busy 且只启动一次下载',
      first.ok === true && second.ok === false && second.errorCode === 'busy' &&
      during.ok === false && during.errorCode === 'busy' && env.updater.downloadCalls.length === 1);
    pending.resolve([filePath]);
    await new Promise(resolve => setTimeout(resolve, 20));
    const prepared = createDeferred();
    env.engine.setPrepareInstall(() => prepared.promise);
    const installing = env.engine.install();
    const again = await env.engine.install();
    const checkBusy = await env.engine.check();
    const downloadBusy = await env.engine.download();
    check('安装准备进行中重复安装/检查/下载均被拒绝',
      again.errorCode === 'busy' && checkBusy.errorCode === 'busy' && downloadBusy.errorCode === 'busy');
    prepared.resolve({ ok: true });
    const done = await installing;
    check('并发安装仅触发一次模拟安装接口', done.ok === true && env.updater.quitCalls.length === 1);
  }

  /* ============================================================
   * 6. 更新取消与旧任务迟到
   * ============================================================ */
  section('6. 更新取消与旧任务迟到');

  {
    const filePath = writeSetupFile('1.2.0');
    const env = createEnv({
      verifyManifest: verifyWithSynthetic,
      prepareInstall: async () => ({ ok: true }),
      launchProtectedInstaller: async ({ canCommit }) => {
        if (!canCommit()) return false;
        const error = new Error('synthetic missing acknowledgement');
        error.handoffUnknown = true;
        throw error;
      }
    });
    env.updater.nextCheck = { isUpdateAvailable: true, updateInfo: signedInfo('1.2.0') };
    env.updater.nextDownload = async () => [filePath];
    await env.engine.check();
    await env.engine.download();
    await new Promise(resolve => setTimeout(resolve, 20));
    const result = await env.engine.install();
    const cancel = env.engine.abortInstall();
    const retry = await env.engine.install();
    check('GO 后确认未知保留冻结和安装锁，不回退、不重试',
      result.ok === false && result.errorCode === 'install' &&
      env.engine.snapshot().state === 'installing' && env.installErrors.length === 0 &&
      cancel.ok === false && retry.ok === false && env.updater.quitCalls.length === 0);
  }

  {
    const filePath = writeSetupFile('1.2.0');
    const staged = createDeferred();
    const resume = createDeferred();
    let commits = 0;
    const env = createEnv({
      verifyManifest: verifyWithSynthetic,
      prepareInstall: async () => ({ ok: true }),
      launchProtectedInstaller: async ({ canCommit }) => {
        staged.resolve();
        await resume.promise;
        if (!canCommit()) return false;
        commits++;
        return true;
      }
    });
    env.updater.nextCheck = { isUpdateAvailable: true, updateInfo: signedInfo('1.2.0') };
    env.updater.nextDownload = async () => [filePath];
    await env.engine.check();
    await env.engine.download();
    await new Promise(resolve => setTimeout(resolve, 20));
    const pending = env.engine.install();
    await staged.promise;
    const cancelled = env.engine.abortInstall({ error: 'cancel staging' });
    resume.resolve();
    const result = await pending;
    check('安全暂存期间取消会拒绝迟到提交并通知恢复',
      cancelled.ok === true && result.ok === false && commits === 0 &&
      env.installErrors.length === 1 && env.engine.snapshot().state === 'downloaded');
  }

  {
    const env = createEnv({ verifyManifest: verifyWithSynthetic });
    const pending = createDeferred();
    env.updater.nextCheck = { isUpdateAvailable: true, updateInfo: signedInfo('1.2.0') };
    env.updater.nextDownload = token => {
      token.onCancel(() => {
        const err = new Error('cancelled');
        err.name = 'CancellationError';
        pending.reject(err);
      });
      return pending.promise;
    };
    await env.engine.check();
    await env.engine.download();
    const cancelResult = env.engine.cancel();
    check('取消下载立即进入 cancelled 状态', cancelResult.ok === true && env.engine.snapshot().state === 'cancelled');
    await new Promise(resolve => setTimeout(resolve, 20));
    check('取消后仍保持 cancelled 且无候选可安装',
      env.engine.snapshot().state === 'cancelled' && env.engine.snapshot().canInstall === false &&
      env.updater.quitCalls.length === 0);
    check('取消后再次取消幂等', env.engine.cancel().ok === true);
  }
  {
    const filePath = writeSetupFile('1.2.0');
    const env = createEnv({ verifyManifest: verifyWithSynthetic });
    const firstTask = createDeferred();
    let call = 0;
    env.updater.nextCheck = { isUpdateAvailable: true, updateInfo: signedInfo('1.2.0') };
    env.updater.nextDownload = () => {
      call += 1;
      return call === 1 ? firstTask.promise : Promise.resolve([filePath]);
    };
    await env.engine.check();
    await env.engine.download();
    env.engine.cancel();
    const reDownloadPromise = env.engine.download();
    firstTask.resolve([writeSetupFile('1.2.0', Buffer.from('stale task file'))]);
    const reDownload = await reDownloadPromise;
    await new Promise(resolve => setTimeout(resolve, 40));
    check('取消后重新下载等待旧任务结算', reDownload.ok === true);
    check('旧任务迟到结果不影响新任务，新任务成功进入 downloaded',
      env.updater.downloadCalls.length === 2 && env.engine.snapshot().state === 'downloaded' &&
      env.engine.snapshot().progress === null, JSON.stringify(env.engine.snapshot()));
  }
  {
    const env = createEnv({ verifyManifest: verifyWithSynthetic });
    const pending = createDeferred();
    env.updater.nextCheck = { isUpdateAvailable: true, updateInfo: signedInfo('1.2.0') };
    env.updater.nextDownload = () => pending.promise;
    await env.engine.check();
    await env.engine.download();
    env.updater.emit('download-progress', { percent: 50, transferred: 10, total: 20 });
    const during = env.engine.snapshot().progress && env.engine.snapshot().progress.percent;
    env.engine.cancel();
    env.updater.emit('download-progress', { percent: 90, transferred: 18, total: 20 });
    env.updater.emit('update-cancelled');
    pending.resolve([writeSetupFile('1.2.0')]);
    await new Promise(resolve => setTimeout(resolve, 20));
    check('取消后的迟到进度/完成事件被忽略',
      during === 50 && env.engine.snapshot().state === 'cancelled' && env.engine.snapshot().progress === null);
  }

  /* ============================================================
   * 7. 备份失败 / 草稿保存失败 / 录制未保存 / 超时
   * ============================================================ */
  section('7. 安装前准备：备份、草稿保存、录制与超时');

  async function downloadedEnv(lifecycleOptions) {
    const filePath = writeSetupFile('1.2.0');
    const life = createLifecycleEnv(lifecycleOptions);
    const env = createEnv({
      verifyManifest: verifyWithSynthetic,
      prepareInstall: life.lifecycle.prepareInstall,
      onInstallError: life.lifecycle.release
    });
    env.updater.nextCheck = { isUpdateAvailable: true, updateInfo: signedInfo('1.2.0') };
    env.updater.nextDownload = async () => [filePath];
    await env.engine.check();
    await env.engine.download();
    await new Promise(resolve => setTimeout(resolve, 20));
    return { env, life, filePath };
  }

  {
    const { env, life } = await downloadedEnv({
      prepareUpgrade: async () => ({ ok: false, errorCode: 'backup_failed', error: '升级前备份失败' })
    });
    const installPromise = env.engine.install();
    await new Promise(resolve => setTimeout(resolve, 10));
    answerPrepare(life, life.sent.find(item => item.channel === 'update:prepare').payload);
    const result = await installPromise;
    check('备份失败时阻止安装且不调用安装接口',
      result.ok === false && result.errorCode === 'backup' && env.updater.quitCalls.length === 0 &&
      env.engine.snapshot().state === 'downloaded');
    check('备份失败后解冻写入并通知恢复编辑',
      life.state.frozenBackend === false && life.state.frozenSettings === false &&
      life.sent.some(item => item.channel === 'update:resume'));
  }
  {
    const { env, life } = await downloadedEnv({
      onPrepare: (payload, envObj) => {
        envObj.lifecycle.answer(envObj.event, { id: payload.id, version: payload.version, ok: false, errorCode: 'save' });
      }
    });
    const result = await env.engine.install();
    check('渲染层草稿保存失败时阻止安装并保留内容',
      result.ok === false && result.errorCode === 'save' && env.updater.quitCalls.length === 0 &&
      env.engine.snapshot().state === 'downloaded' && env.engine.snapshot().canInstall === true);
    check('草稿保存失败后解冻并通知恢复编辑',
      life.state.frozenBackend === false && life.sent.some(item => item.channel === 'update:resume'));
  }
  {
    const { env, life } = await downloadedEnv({ busy: true });
    const result = await env.engine.install();
    check('录制/跟练进行中拒绝安装（busy）',
      result.ok === false && result.errorCode === 'busy' && env.updater.quitCalls.length === 0 &&
      !life.sent.some(item => item.channel === 'update:prepare'));
  }
  {
    const { env, life } = await downloadedEnv({ backendFlush: false });
    const result = await env.engine.install();
    check('存档落盘失败时阻止安装（save）',
      result.ok === false && result.errorCode === 'save' && env.updater.quitCalls.length === 0 &&
      life.state.frozenBackend === false);
  }
  {
    const { env, life } = await downloadedEnv({ timeoutMs: 25 });
    const installPromise = env.engine.install();
    await new Promise(resolve => setTimeout(resolve, 10));
    check('准备握手已发出', life.sent.some(item => item.channel === 'update:prepare'));
    const result = await installPromise;
    check('渲染层应答超时后解除冻结并阻止安装',
      result.ok === false && result.errorCode === 'save' && env.updater.quitCalls.length === 0 &&
      life.state.frozenBackend === false && life.sent.some(item => item.channel === 'update:resume'));
  }
  {
    const { env, life } = await downloadedEnv();
    const installPromise = env.engine.install();
    await new Promise(resolve => setTimeout(resolve, 10));
    const payload = life.sent.find(item => item.channel === 'update:prepare').payload;
    check('握手拒绝错误版本、错误请求编号、错误窗口与子框架',
      life.lifecycle.answer(life.event, { id: payload.id, version: '9.9.9', ok: true }) === false &&
      life.lifecycle.answer(life.event, { id: 'wrong', version: payload.version, ok: true }) === false &&
      life.lifecycle.answer({ sender: {}, senderFrame: life.frame }, { id: payload.id, version: payload.version, ok: true }) === false &&
      life.lifecycle.answer({ sender: life.sender, senderFrame: {} }, { id: payload.id, version: payload.version, ok: true }) === false);
    check('握手一次性应答', answerPrepare(life, payload) === true &&
      life.lifecycle.answer(life.event, { id: payload.id, version: payload.version, ok: true }) === false);
    const result = await installPromise;
    check('正确握手后完成准备并调用安装接口', result.ok === true && env.updater.quitCalls.length === 1);
  }
  {
    const { env, life } = await downloadedEnv();
    env.updater.quitImpl = () => { throw new Error('安装器启动失败'); };
    const installPromise = env.engine.install();
    await new Promise(resolve => setTimeout(resolve, 10));
    answerPrepare(life, life.sent.find(item => item.channel === 'update:prepare').payload);
    const result = await installPromise;
    check('安装接口抛错时返回失败、不误报成功并恢复操作',
      result.ok === false && result.errorCode === 'install' && env.engine.snapshot().state === 'downloaded' &&
      life.state.frozenBackend === false && life.sent.some(item => item.channel === 'update:resume'));
  }
  {
    const { env, life } = await downloadedEnv();
    env.updater.quitImpl = () => {
      env.updater.emit('error', new Error('安装器启动失败'));
      return false;
    };
    const installPromise = env.engine.install();
    await new Promise(resolve => setTimeout(resolve, 10));
    answerPrepare(life, life.sent.find(item => item.channel === 'update:prepare').payload);
    const result = await installPromise;
    check('安装接口返回 false 并派发错误事件时不产生成功提示',
      result.ok === false && result.errorCode === 'install' && env.engine.snapshot().errorCode === 'install' &&
      env.engine.snapshot().state === 'downloaded');
  }
  {
    const { env, life } = await downloadedEnv();
    env.updater.quitImpl = () => {
      return Promise.reject(new Error('spawn failed'));
    };
    const installPromise = env.engine.install();
    await new Promise(resolve => setTimeout(resolve, 10));
    answerPrepare(life, life.sent.find(item => item.channel === 'update:prepare').payload);
    const result = await installPromise;
    check('安全交接异步拒绝被结算为失败并恢复编辑',
      result.ok === false && result.errorCode === 'install' &&
      env.engine.snapshot().state === 'downloaded' && env.engine.snapshot().errorCode === 'install' &&
      life.state.frozenBackend === false && life.sent.some(item => item.channel === 'update:resume'));
  }

  /* ============================================================
   * 8. 录制恢复副本与退出保护
   * ============================================================ */
  section('8. 录制恢复副本与退出保护');

  {
    const userData = path.join(tmpDir, 'userdata-' + (++seq));
    fs.mkdirSync(userData, { recursive: true });
    const recovery = RecordRecovery.createRecordRecovery(userData);
    const captured = recovery.capture({
      sessionId: 7,
      team: ['a', 'b', 'c'],
      steps: [{ t: 0, key: 'E' }]
    }, { token: 'doc-1', documentId: 1, revision: 1 });
    check('录制结果写入恢复副本并可读回',
      recovery.busy() === true && recovery.peek().recoveryId === captured.recoveryId &&
      fs.existsSync(path.join(userData, 'pending-recording.json')));
    const life = createLifecycleEnv({ busy: recovery.busy() });
    const filePath = writeSetupFile('1.2.0');
    const env = createEnv({
      verifyManifest: verifyWithSynthetic,
      prepareInstall: life.lifecycle.prepareInstall,
      onInstallError: life.lifecycle.release
    });
    env.updater.nextCheck = { isUpdateAvailable: true, updateInfo: signedInfo('1.2.0') };
    env.updater.nextDownload = async () => [filePath];
    await env.engine.check();
    await env.engine.download();
    await new Promise(resolve => setTimeout(resolve, 20));
    const result = await env.engine.install();
    check('存在未处理录制恢复副本时拒绝更新安装（不静默丢弃）',
      result.ok === false && result.errorCode === 'busy' && env.updater.quitCalls.length === 0 &&
      recovery.busy() === true);
    const quitWarning = () => {
      if (recovery.busy() && !recovery.persist()) return '录制恢复副本写入失败或文件已变动';
      return '';
    };
    check('恢复副本仍可落盘时退出不被告警阻断', quitWarning() === '');
    const resolved = recovery.resolve(captured.recoveryId, 'saved');
    check('显式结算后恢复副本清理且不再阻止更新',
      resolved === true && recovery.busy() === false && quitWarning() === '');
  }
  {
    const userData = path.join(tmpDir, 'userdata-fail-' + (++seq));
    fs.mkdirSync(userData, { recursive: true });
    const failingIo = Object.assign({}, fs, {
      writeFileSync() { throw new Error('ENOSPC'); },
      fsyncSync() { throw new Error('ENOSPC'); }
    });
    const recovery = RecordRecovery.createRecordRecovery(userData, failingIo);
    recovery.capture({ sessionId: 8, team: [], steps: [{ t: 0 }] }, null);
    const quitWarning = () => (recovery.persist() ? '' : '录制恢复副本写入失败或文件已变动。请先另存录制结果。');
    check('录制恢复副本落盘失败时退出被告警阻止',
      recovery.busy() === true && quitWarning().includes('录制恢复副本写入失败'));
  }

  /* ============================================================
   * 9. 退出保护（托盘 before-quit 与更新安装的交接）
   * ============================================================ */
  section('9. 退出保护与更新安装交接');

  {
    const electronPath = require.resolve('electron');
    const originalCache = require.cache[electronPath];
    const shown = [];
    const handlers = {};
    const fakeApp = {
      on(event, fn) { handlers[event] = fn; },
      once(event, fn) { handlers['once:' + event] = fn; },
      quit() { handlers.quitCalls = (handlers.quitCalls || 0) + 1; }
    };
    require.cache[electronPath] = {
      id: electronPath,
      filename: electronPath,
      loaded: true,
      exports: {
        Tray: class FakeTray {},
        Menu: { buildFromTemplate: () => ({}) },
        nativeImage: { createFromPath: () => ({ isEmpty: () => true }) },
        dialog: { showErrorBox: (title, message) => shown.push({ title, message }) },
        app: fakeApp
      }
    };
    let quitWarningText = '';
    const tray = require(path.join(ROOT, 'desktop', 'tray.js')).createTrayController({
      app: fakeApp,
      Windows: { getMainWindow: () => null, getStatus: () => ({ visible: false }) },
      Settings: { get: () => ({ app: { language: 'zh' } }) },
      closeOverlay: () => {},
      quitWarning: () => quitWarningText
    });
    check('托盘注册 before-quit 退出保护', typeof handlers['before-quit'] === 'function');

    quitWarningText = '请先完成或取消录制，再退出。';
    let prevented = 0;
    handlers['before-quit']({ preventDefault: () => { prevented += 1; } });
    check('存在未保存录制或恢复副本时阻止退出并提示',
      prevented === 1 && shown.length === 1 && shown[0].title === '暂时无法退出' &&
      shown[0].message.includes('录制'));

    quitWarningText = '';
    prevented = 0;
    handlers['before-quit']({ preventDefault: () => { prevented += 1; } });
    check('无退出阻碍时放行退出', prevented === 0 && shown.length === 1);
    check('托盘控制器导出接口完整', typeof tray.attach === 'function' && typeof tray.choose === 'function');

    if (originalCache) require.cache[electronPath] = originalCache;
    else delete require.cache[electronPath];
  }

  /* ---------- 汇总 ---------- */

  fs.rmSync(tmpDir, { recursive: true, force: true });

  console.log('\n' + '-'.repeat(56));
  console.log('M2 更新安全隔离矩阵: ' + (pass + fail) + ' 项 · 通过 ' + pass + ' · 失败 ' + fail);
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
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (err2) { /* ignore */ }
  console.error('测试运行异常:', err);
  process.exitCode = 1;
});
