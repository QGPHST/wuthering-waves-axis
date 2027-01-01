#!/usr/bin/env node
/* ============================================================
 * 纯逻辑单测 · 应用内更新引擎（U1 / U3）
 *
 * 使用可注入的模拟 provider / 下载器 / 时钟 / 安装替身，
 * 不发起真实网络下载、不启动安装程序。
 * 运行: node tests/unit/update-engine.test.js
 * ============================================================ */

'use strict';

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');

const ROOT = path.resolve(__dirname, '..', '..');
const Candidate = require(path.join(ROOT, 'desktop', 'update', 'candidate.js'));
const Identity = require(path.join(ROOT, 'desktop', 'update', 'identity.js'));
const Constants = require(path.join(ROOT, 'desktop', 'update', 'constants.js'));
const Verify = require(path.join(ROOT, 'desktop', 'update', 'verify.js'));
const Engine = require(path.join(ROOT, 'desktop', 'update', 'engine.js'));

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
  const same = Object.is(actual, expected) ||
    JSON.stringify(actual) === JSON.stringify(expected);
  check(name, same, '期望 ' + JSON.stringify(expected) + '，实际 ' + JSON.stringify(actual));
}

function section(title) {
  console.log('\n' + title);
}

function tick() {
  return new Promise(resolve => setImmediate(resolve));
}

async function waitUntil(predicate, timeoutMs) {
  const limit = Date.now() + (timeoutMs || 1500);
  while (Date.now() < limit) {
    if (predicate()) return true;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  return predicate();
}

/* ---------- 夹具 ---------- */

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wwaxis-update-test-'));
let fileSeq = 0;

function sha512Of(buffer) {
  return crypto.createHash('sha512').update(buffer).digest('base64');
}

function contentFor(version) {
  return Buffer.from('wwaxis-fake-installer-' + version);
}

function makeInfo(overrides) {
  const o = overrides || {};
  const version = o.version || '1.2.0';
  const content = contentFor(version);
  const sha = sha512Of(content);
  const base = {
    version: version,
    tag: 'v' + version,
    releaseDate: '2026-12-26T00:00:00.000Z',
    releaseNotes: '<p>修复若干问题 &amp; 优化</p>',
    files: [{
      url: 'WWAxis-' + version + '-setup.exe',
      sha512: sha,
      size: content.length
    }],
    path: 'WWAxis-' + version + '-setup.exe',
    sha512: sha
  };
  Object.keys(o).forEach(key => { base[key] = o[key]; });
  return base;
}

function writeFixture(version, content) {
  const versionContent = contentFor(version);
  const buffer = content == null ? versionContent : Buffer.from(content);
  const filePath = path.join(tmpDir, 'setup-' + (++fileSeq) + '.exe');
  fs.writeFileSync(filePath, buffer);
  return {
    filePath: filePath,
    buffer: versionContent,
    sha512: sha512Of(versionContent),
    size: versionContent.length
  };
}

function createClock(start) {
  let now = typeof start === 'number' ? start : 1700000000000;
  let seq = 1;
  const timers = new Map();
  return {
    now: () => now,
    setTimeout(fn, ms) {
      const id = seq++;
      timers.set(id, { fn: fn, at: now + Math.max(0, Number(ms) || 0) });
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    advance(ms) {
      const target = now + ms;
      let guard = 0;
      while (guard++ < 1000) {
        let nextId = null;
        let nextTimer = null;
        timers.forEach((timer, id) => {
          if (timer.at <= target && (!nextTimer || timer.at < nextTimer.at)) {
            nextId = id;
            nextTimer = timer;
          }
        });
        if (!nextTimer) break;
        timers.delete(nextId);
        now = nextTimer.at;
        nextTimer.fn();
      }
      now = target;
    },
    pending: () => timers.size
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

function createFakeUpdater() {
  const emitter = new EventEmitter();
  const updater = {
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
    setFeedURL(options) {
      this.feedUrls.push(options);
    },
    on(event, fn) {
      emitter.on(event, fn);
    },
    emit(event) {
      emitter.emit.apply(emitter, arguments);
    },
    checkForUpdates() {
      this.checkCalls += 1;
      if (typeof this.nextCheck === 'function') return Promise.resolve(this.nextCheck(this));
      return Promise.resolve(this.nextCheck || { isUpdateAvailable: false, updateInfo: { version: '1.1.0' } });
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
  return updater;
}

function createSettings(update) {
  const data = {
    update: Object.assign({
      autoEnabled: false,
      lastCheckAt: 0,
      manifestUrl: ''
    }, update || {})
  };
  return {
    data: data,
    get() {
      return JSON.parse(JSON.stringify(data));
    },
    patch(partial) {
      if (partial && partial.update && typeof partial.update === 'object') {
        data.update = Object.assign({}, data.update, partial.update);
      }
      return JSON.parse(JSON.stringify(data));
    }
  };
}

function createDeferred() {
  let resolveFn;
  let rejectFn;
  const promise = new Promise((resolve, reject) => {
    resolveFn = resolve;
    rejectFn = reject;
  });
  return { promise: promise, resolve: resolveFn, reject: rejectFn };
}

function createEnv(opts) {
  const o = opts || {};
  const clock = o.clock || createClock();
  const settings = o.settings || createSettings(o.settingsUpdate);
  const updater = Object.prototype.hasOwnProperty.call(o, 'updater')
    ? o.updater
    : createFakeUpdater();
  const snapshots = [];
  const opened = [];
  const installErrors = [];
  const removed = [];
  const verifyCalls = [];
  const engine = Engine.createUpdateEngine({
    updater: updater,
    launchProtectedInstaller: o.launchProtectedInstaller || (async ({ canCommit }) => {
      if (!canCommit()) return false;
      return (await updater.quitAndInstall(true, true)) !== false;
    }),
    appInfo: Object.assign({
      version: '1.1.0',
      isPackaged: true,
      execPath: 'C:\\Users\\Tester\\AppData\\Local\\Programs\\WWAxis\\WWAxis.exe'
    }, o.appInfo || {}),
    detectMode: o.detectMode || (() => o.mode || 'installed'),
    settings: settings,
    clock: clock,
    openExternal: o.openExternal || (async url => { opened.push(url); }),
    verifyDownloadedFile: o.verifyDownloadedFile || (async (filePath, expected) => {
      verifyCalls.push({ filePath: filePath, expected: expected });
      return Verify.verifyFileSha512(filePath, expected);
    }),
    removeFile: o.removeFile || (filePath => {
      removed.push(filePath);
      Verify.removeFileQuietly(filePath);
    }),
    createCancellationToken: o.createCancellationToken || createFakeToken,
    startupDelayMs: o.startupDelayMs == null ? 4000 : o.startupDelayMs,
    prepareTimeoutMs: o.prepareTimeoutMs == null ? 30000 : o.prepareTimeoutMs,

    send: snapshot => snapshots.push(snapshot),
    prepareInstall: o.prepareInstall,
    onInstallError: payload => installErrors.push(payload),
    logger: { warn() {} }
  });
  return {
    engine: engine,
    updater: updater,
    settings: settings,
    clock: clock,
    snapshots: snapshots,
    opened: opened,
    installErrors: installErrors,
    removed: removed,
    verifyCalls: verifyCalls
  };
}

async function makeAvailable(env, version) {
  const target = version || '1.2.0';
  env.updater.nextCheck = { isUpdateAvailable: true, updateInfo: makeInfo({ version: target }) };
  const result = await env.engine.check();
  return result;
}

function makePendingDownload(updater, options) {
  const o = options || {};
  const deferred = createDeferred();
  updater.nextDownload = token => {
    if (o.autoRejectOnCancel !== false) {
      token.onCancel(() => {
        const err = new Error('cancelled');
        err.name = 'CancellationError';
        deferred.reject(err);
      });
    }
    return deferred.promise;
  };
  return deferred;
}

async function main() {
  /* ============================================================
   * 1. 候选版本校验
   * ============================================================ */
  section('1. 候选校验 · 版本 / 标签 / 包名 / 大小 / SHA-512');

  const valid = Candidate.validateUpdateInfo(makeInfo(), { currentVersion: '1.1.0' });
  eq('合法稳定版进入 available', valid.status, 'available');
  eq('候选版本', valid.candidate && valid.candidate.version, '1.2.0');
  eq('候选标签', valid.candidate && valid.candidate.tag, 'v1.2.0');
  eq('候选安装包名', valid.candidate && valid.candidate.filename, 'WWAxis-1.2.0-setup.exe');
  eq('候选大小', valid.candidate && valid.candidate.size, contentFor('1.2.0').length);
  eq('候选 SHA-512', valid.candidate && valid.candidate.sha512, sha512Of(contentFor('1.2.0')));
  eq('候选说明去 HTML', valid.candidate && valid.candidate.notes, '修复若干问题 & 优化');
  eq('候选发布页地址', valid.candidate && valid.candidate.releaseUrl,
    'https://github.com/QGPHST/wuthering-waves-axis/releases/tag/v1.2.0');
  eq('候选便携版地址', valid.candidate && valid.candidate.portableUrl,
    'https://github.com/QGPHST/wuthering-waves-axis/releases/download/v1.2.0/WWAxis-1.2.0-portable.exe');

  eq('预发布版本被过滤为 none',
    Candidate.validateUpdateInfo(makeInfo({ version: '1.2.0-beta.1', tag: 'v1.2.0-beta.1' }), { currentVersion: '1.1.0' }).status,
    'none');
  eq('build 元数据被过滤为 none',
    Candidate.validateUpdateInfo(makeInfo({ version: '1.2.0+build.7', tag: 'v1.2.0+build.7' }), { currentVersion: '1.1.0' }).status,
    'none');
  eq('非法版本号报 manifest 错误',
    Candidate.validateUpdateInfo(makeInfo({ version: 'not-a-version', tag: 'vnot-a-version' }), { currentVersion: '1.1.0' }).status,
    'invalid');
  eq('同版本不提示更新',
    Candidate.validateUpdateInfo(makeInfo({ version: '1.1.0' }), { currentVersion: '1.1.0' }).status, 'none');
  eq('降级版本不提示更新',
    Candidate.validateUpdateInfo(makeInfo({ version: '1.0.9' }), { currentVersion: '1.1.0' }).status, 'none');
  eq('标签与版本不一致被拒绝',
    Candidate.validateUpdateInfo(makeInfo({ version: '1.2.0', tag: 'v1.2.1' }), { currentVersion: '1.1.0' }).status,
    'invalid');
  eq('标签缺失被拒绝',
    Candidate.validateUpdateInfo(makeInfo({ version: '1.2.0', tag: '' }), { currentVersion: '1.1.0' }).status,
    'invalid');

  const badUrlInfo = makeInfo({ version: '1.2.0' });
  badUrlInfo.files = [{ url: 'https://evil.example/WWAxis-1.2.0-setup.exe', sha512: badUrlInfo.sha512, size: badUrlInfo.files[0].size }];
  eq('异常外部来源被拒绝',
    Candidate.validateUpdateInfo(badUrlInfo, { currentVersion: '1.1.0' }).status, 'invalid');

  const traversalInfo = makeInfo({ version: '1.2.0' });
  traversalInfo.files = [{ url: '../WWAxis-1.2.0-setup.exe', sha512: traversalInfo.sha512, size: traversalInfo.files[0].size }];
  eq('路径跳转被拒绝',
    Candidate.validateUpdateInfo(traversalInfo, { currentVersion: '1.1.0' }).status, 'invalid');

  const portableInfo = makeInfo({ version: '1.2.0' });
  portableInfo.files = [{ url: 'WWAxis-1.2.0-portable.exe', sha512: portableInfo.sha512, size: portableInfo.files[0].size }];
  portableInfo.path = 'WWAxis-1.2.0-portable.exe';
  eq('便携包误选为安装包被拒绝',
    Candidate.validateUpdateInfo(portableInfo, { currentVersion: '1.1.0' }).status, 'invalid');

  const multiFileInfo = makeInfo({ version: '1.2.0' });
  multiFileInfo.files = multiFileInfo.files.concat([multiFileInfo.files[0]]);
  eq('多个安装包条目被拒绝',
    Candidate.validateUpdateInfo(multiFileInfo, { currentVersion: '1.1.0' }).status, 'invalid');

  const badShaInfo = makeInfo({ version: '1.2.0' });
  badShaInfo.files = [{ url: 'WWAxis-1.2.0-setup.exe', sha512: 'abc', size: badShaInfo.files[0].size }];
  badShaInfo.sha512 = 'abc';
  eq('非法 SHA-512 被拒绝',
    Candidate.validateUpdateInfo(badShaInfo, { currentVersion: '1.1.0' }).status, 'invalid');

  const noSizeInfo = makeInfo({ version: '1.2.0' });
  noSizeInfo.files = [{ url: 'WWAxis-1.2.0-setup.exe', sha512: noSizeInfo.sha512 }];
  eq('缺少大小被拒绝',
    Candidate.validateUpdateInfo(noSizeInfo, { currentVersion: '1.1.0' }).status, 'invalid');

  const zeroSizeInfo = makeInfo({ version: '1.2.0' });
  zeroSizeInfo.files = [{ url: 'WWAxis-1.2.0-setup.exe', sha512: zeroSizeInfo.sha512, size: 0 }];
  eq('大小为零被拒绝',
    Candidate.validateUpdateInfo(zeroSizeInfo, { currentVersion: '1.1.0' }).status, 'invalid');

  const floatSizeInfo = makeInfo({ version: '1.2.0' });
  floatSizeInfo.files = [{ url: 'WWAxis-1.2.0-setup.exe', sha512: floatSizeInfo.sha512, size: 12.5 }];
  eq('非整数大小被拒绝',
    Candidate.validateUpdateInfo(floatSizeInfo, { currentVersion: '1.1.0' }).status, 'invalid');

  const pathMismatch = makeInfo({ version: '1.2.0', path: 'WWAxis-1.2.0-portable.exe' });
  eq('顶层 path 与安装包不一致被拒绝',
    Candidate.validateUpdateInfo(pathMismatch, { currentVersion: '1.1.0' }).status, 'invalid');

  const shaMismatch = makeInfo({ version: '1.2.0', sha512: sha512Of(Buffer.from('other')) });
  eq('顶层 SHA-512 与 files 不一致被拒绝',
    Candidate.validateUpdateInfo(shaMismatch, { currentVersion: '1.1.0' }).status, 'invalid');

  eq('说明清洗脚本 / 样式 / 标签并解码实体',
    Candidate.sanitizeNotes('<script>alert(1)</script><style>x{}</style><p>Hello &amp; &lt;b&gt;world&lt;/b&gt;</p>'),
    'Hello & <b>world</b>');
  eq('说明数组拼接',
    Candidate.sanitizeNotes([{ note: '第一条' }, { note: '第二条' }]), '第一条\n\n第二条');
  eq('空说明返回空串', Candidate.sanitizeNotes(null), '');

  /* ============================================================
   * 2. 安装身份识别
   * ============================================================ */
  section('2. 安装身份识别 · 开发 / 便携 / 注册表 InstallLocation');

  const GUID = Constants.APP_GUID;
  const EXE_DIR = 'C:\\Users\\Tester\\AppData\\Local\\Programs\\WWAxis';
  const baseIdentity = {
    appInfo: { isPackaged: true, execPath: EXE_DIR + '\\WWAxis.exe' },
    platform: 'win32',
    env: {}
  };

  eq('开发模式 → unsupported',
    Identity.detectIdentity(Object.assign({}, baseIdentity, { appInfo: { isPackaged: false, execPath: EXE_DIR + '\\WWAxis.exe' } })).mode,
    'unsupported');
  eq('非 Windows → unsupported',
    Identity.detectIdentity(Object.assign({}, baseIdentity, { platform: 'linux' })).mode,
    'unsupported');
  eq('便携启动标记 → portable',
    Identity.detectIdentity(Object.assign({}, baseIdentity, {
      env: { PORTABLE_EXECUTABLE_DIR: 'D:\\WWAxis' },
      readRegistryValue: () => EXE_DIR
    })).mode,
    'portable');
  eq('便携文件标记 → portable',
    Identity.detectIdentity(Object.assign({}, baseIdentity, {
      env: { PORTABLE_EXECUTABLE_FILE: 'D:\\WWAxis-1.1.0-portable.exe' }
    })).mode,
    'portable');
  eq('HKCU InstallLocation 一致 → installed',
    Identity.detectIdentity(Object.assign({}, baseIdentity, {
      readRegistryValue: (key, name) => key.startsWith('HKCU\\') && name === 'InstallLocation' ? EXE_DIR : ''
    })).mode,
    'installed');
  eq('HKLM InstallLocation 一致（含尾斜杠 / 大小写 / 引号）→ installed',
    Identity.detectIdentity(Object.assign({}, baseIdentity, {
      readRegistryValue: key => key.startsWith('HKLM\\') ? '  "c:/users/tester/appdata/local/programs/wwaxis/"  ' : ''
    })).mode,
    'installed');
  eq('注册表路径不一致 → unsupported',
    Identity.detectIdentity(Object.assign({}, baseIdentity, {
      readRegistryValue: () => 'C:\\Program Files\\WWAxis'
    })).mode,
    'unsupported');
  eq('注册表缺失（仅打包）→ unsupported',
    Identity.detectIdentity(Object.assign({}, baseIdentity, {
      readRegistryValue: () => ''
    })).mode,
    'unsupported');
  eq('注册表读取异常 → unsupported',
    Identity.detectIdentity(Object.assign({}, baseIdentity, {
      readRegistryValue: () => { throw new Error('reg failed'); }
    })).mode,
    'unsupported');
  check('默认注册表键包含本应用 GUID（用户与机器范围）',
    Constants.INSTALL_REGISTRY_KEYS.includes('HKCU\\Software\\' + GUID) &&
    Constants.INSTALL_REGISTRY_KEYS.includes('HKLM\\Software\\' + GUID),
    JSON.stringify(Constants.INSTALL_REGISTRY_KEYS));

  eq('Windows 路径规范化', Identity.normalizeWinPath(' "C:/Program Files/WWAxis/" '),
    'c:\\program files\\wwaxis');
  eq('规范化去除 \\\\?\\ 前缀', Identity.normalizeWinPath('\\\\?\\C:\\Apps\\WWAxis\\'),
    'c:\\apps\\wwaxis');
  eq('reg query 输出解析', Identity.parseRegQueryOutput(
    '\r\nHKEY_CURRENT_USER\\Software\\x\r\n    InstallLocation    REG_SZ    C:\\Apps\\WWAxis\r\n',
    'InstallLocation'), 'C:\\Apps\\WWAxis');
  eq('reg query 无匹配返回空串', Identity.parseRegQueryOutput('nothing', 'InstallLocation'), '');
  const gbk = Buffer.concat([Buffer.from('  InstallLocation  REG_SZ  C:/'), Buffer.from('d6d0cec4', 'hex')]);
  eq('中文代码页下可识别安装路径', Identity.decodeRegistryValue(gbk, 'InstallLocation',
    Identity.normalizeWinPath('C:/中文')), 'C:/中文');

  /* ============================================================
   * 3. 初始化 / 启动开关 / 24 小时节流 / 手动检查
   * ============================================================ */
  section('3. 初始化 · 启动检查开关与 24 小时节流');

  {
    const env = createEnv();
    const initial = env.engine.snapshot();
    eq('初始快照字段完整', Object.keys(initial).sort(), [
      'available', 'canInstall', 'enabled', 'error', 'errorCode', 'info', 'lastCheckAt',
      'mode', 'packaged', 'progress', 'state', 'version'
    ]);
    eq('初始状态 idle', [initial.state, initial.mode, initial.available, initial.packaged, initial.version],
      ['idle', 'installed', true, true, '1.1.0']);
    check('初始 info/progress/error 为空',
      initial.info === null && initial.progress === null && initial.error === null &&
      initial.errorCode === null && initial.canInstall === false && initial.lastCheckAt === 0);
    env.engine.init({ send: () => {} });
    check('初始化关闭自动下载与退出安装',
      env.updater.autoDownload === false && env.updater.autoInstallOnAppQuit === false &&
      env.updater.allowPrerelease === false && env.updater.allowDowngrade === false &&
      env.updater.disableWebInstaller === true && env.updater.forceDevUpdateConfig === false);
    eq('固定 GitHub 官方源与稳定频道', env.updater.feedUrls[0], {
      provider: 'github',
      owner: 'QGPHST',
      repo: 'wuthering-waves-axis',
      channel: 'latest'
    });
    env.clock.advance(10000);
    await tick();
    eq('启动检查默认关闭：不发起联网', env.updater.checkCalls, 0);
  }

  {
    const clock = createClock();
    const settings = createSettings({
      autoEnabled: true,
      lastCheckAt: clock.now() - 25 * 60 * 60 * 1000
    });
    const env = createEnv({ clock: clock, settings: settings });
    env.updater.nextCheck = { isUpdateAvailable: false, updateInfo: { version: '1.1.0' } };
    env.engine.init();
    env.clock.advance(3999);
    await tick();
    eq('启动检查延迟未到时不联网', env.updater.checkCalls, 0);
    env.clock.advance(1);
    await tick();
    await tick();
    eq('开启且超过 24 小时：启动检查联网一次', env.updater.checkCalls, 1);
    eq('成功检查后写入 lastCheckAt', env.engine.snapshot().lastCheckAt, clock.now());
    const firstCheckAt = env.engine.snapshot().lastCheckAt;
    env.clock.advance(60 * 60 * 1000);
    await env.engine.startupCheck();
    eq('24 小时内不重复启动检查', env.updater.checkCalls, 1);
    eq('节流期间 lastCheckAt 不变', env.engine.snapshot().lastCheckAt, firstCheckAt);
  }

  {
    const clock = createClock();
    const settings = createSettings({
      autoEnabled: true,
      lastCheckAt: clock.now() - 60 * 60 * 1000
    });
    const env = createEnv({ clock: clock, settings: settings });
    env.engine.init();
    env.clock.advance(10000);
    await tick();
    eq('24 小时内启动检查跳过', env.updater.checkCalls, 0);
  }

  {
    const clock = createClock();
    const settings = createSettings({ autoEnabled: false, lastCheckAt: clock.now() });
    const env = createEnv({ clock: clock, settings: settings });
    env.updater.nextCheck = { isUpdateAvailable: false, updateInfo: { version: '1.1.0' } };
    env.engine.init();
    const result = await env.engine.check();
    eq('手动检查不受启动开关与间隔限制', [result.ok, env.updater.checkCalls], [true, 1]);
    eq('手动检查成功更新 lastCheckAt', env.engine.snapshot().lastCheckAt, clock.now());
    eq('手动检查结果 none', env.engine.snapshot().state, 'none');
  }

  {
    const env = createEnv();
    env.updater.nextCheck = () => {
      const err = new Error('connect ECONNREFUSED 127.0.0.1:443');
      err.code = 'ECONNREFUSED';
      return Promise.reject(err);
    };
    env.engine.init();
    const result = await env.engine.check();
    eq('断网检查失败返回 network', [result.ok, result.errorCode], [false, 'network']);
    eq('失败检查不写 lastCheckAt', env.engine.snapshot().lastCheckAt, 0);
    eq('失败快照状态 error + network',
      [env.engine.snapshot().state, env.engine.snapshot().errorCode], ['error', 'network']);
  }

  {
    const env = createEnv();
    const deferred = createDeferred();
    env.updater.nextCheck = () => deferred.promise;
    env.engine.init();
    const first = env.engine.check();
    const second = env.engine.check();
    eq('并发检查去重只发起一次', env.updater.checkCalls, 1);
    deferred.resolve({ isUpdateAvailable: false, updateInfo: { version: '1.1.0' } });
    const results = await Promise.all([first, second]);
    eq('并发检查返回同一结果', results, [{ ok: true }, { ok: true }]);
  }

  /* ============================================================
   * 4. 检查结果校验与错误归类
   * ============================================================ */
  section('4. 检查结果 · 新版本 / 过滤 / 404 / 异常清单');

  {
    const env = createEnv();
    env.engine.init();
    const result = await makeAvailable(env);
    eq('发现新版本 ok', result, { ok: true });
    const snap = env.engine.snapshot();
    eq('发现新版本状态 available', snap.state, 'available');
    eq('info 字段与大小', snap.info, {
      version: '1.2.0',
      releaseDate: '2026-12-26T00:00:00.000Z',
      notes: '修复若干问题 & 优化',
      size: contentFor('1.2.0').length
    });
    eq('检查阶段不下载', env.updater.downloadCalls.length, 0);
    eq('检查成功写入 lastCheckAt', snap.lastCheckAt, env.clock.now());
    check('推送的每份快照都是完整快照',
      env.snapshots.length >= 2 &&
      env.snapshots.every(item => item && typeof item === 'object' &&
        'state' in item && 'mode' in item && 'canInstall' in item && 'errorCode' in item &&
        'info' in item && 'progress' in item && 'lastCheckAt' in item));
    const checkingIndex = env.snapshots.findIndex(item => item.state === 'checking');
    const availableIndex = env.snapshots.findIndex(item => item.state === 'available');
    check('检查过程先推送 checking 再推送 available',
      checkingIndex >= 0 && availableIndex > checkingIndex, JSON.stringify(env.snapshots.map(item => item.state)));
  }

  {
    const env = createEnv();
    env.engine.init();
    env.updater.nextCheck = { isUpdateAvailable: false, updateInfo: { version: '1.1.0' } };
    await env.engine.check();
    eq('无更新 → none 且 info 为空', [env.engine.snapshot().state, env.engine.snapshot().info], ['none', null]);
  }

  {
    const env = createEnv();
    env.engine.init();
    env.updater.nextCheck = {
      isUpdateAvailable: true,
      updateInfo: makeInfo({ version: '1.2.0-beta.1', tag: 'v1.2.0-beta.1' })
    };
    await env.engine.check();
    eq('预发布版本不提示更新', [env.engine.snapshot().state, env.engine.snapshot().info], ['none', null]);
  }

  {
    const env = createEnv();
    env.engine.init();
    env.updater.nextCheck = {
      isUpdateAvailable: true,
      updateInfo: makeInfo({ version: '1.0.9', tag: 'v1.0.9' })
    };
    await env.engine.check();
    eq('降级版本不提示更新', env.engine.snapshot().state, 'none');
  }

  {
    const env = createEnv();
    env.engine.init();
    const bad = makeInfo({ version: '1.2.0' });
    bad.files = [{ url: 'WWAxis-1.2.0-portable.exe', sha512: bad.sha512, size: bad.files[0].size }];
    bad.path = 'WWAxis-1.2.0-portable.exe';
    env.updater.nextCheck = { isUpdateAvailable: true, updateInfo: bad };
    const result = await env.engine.check();
    eq('清单校验失败返回 manifest', [result.ok, result.errorCode], [false, 'manifest']);
    const snap = env.engine.snapshot();
    eq('清单失败状态 error + manifest 且不写检查时间',
      [snap.state, snap.errorCode, snap.lastCheckAt, snap.info], ['error', 'manifest', 0, null]);
    const download = await env.engine.download();
    eq('清单失败后禁止下载', [download.ok, download.errorCode, env.updater.downloadCalls.length],
      [false, 'manifest', 0]);
    const install = await env.engine.install();
    eq('清单失败后禁止安装', [install.ok, env.updater.quitCalls.length], [false, 0]);
  }

  {
    const env = createEnv();
    env.engine.init();
    env.updater.nextCheck = () => {
      const err = new Error('HttpError: 404 Not Found');
      err.statusCode = 404;
      return Promise.reject(err);
    };
    const result = await env.engine.check();
    eq('404 归类为 manifest', [result.ok, result.errorCode], [false, 'manifest']);
  }

  {
    const env = createEnv();
    env.engine.init();
    env.updater.nextCheck = () => {
      const err = new Error('Cannot find latest.yml in the latest release artifacts');
      err.code = 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND';
      return Promise.reject(err);
    };
    const result = await env.engine.check();
    eq('缺少 latest.yml 归类为 manifest', [result.ok, result.errorCode], [false, 'manifest']);
  }

  {
    const env = createEnv();
    env.engine.init();
    env.updater.nextCheck = () => {
      const err = new Error('Cannot parse update info');
      err.code = 'ERR_UPDATER_INVALID_UPDATE_INFO';
      return Promise.reject(err);
    };
    const result = await env.engine.check();
    eq('清单解析失败归类为 manifest', [result.ok, result.errorCode], [false, 'manifest']);
  }

  {
    const env = createEnv();
    env.engine.init();
    env.updater.nextCheck = () => {
      const err = new Error('HttpError: 429 Too Many Requests');
      err.statusCode = 429;
      return Promise.reject(err);
    };
    const result = await env.engine.check();
    eq('限流 429 归类为 network', [result.ok, result.errorCode], [false, 'network']);
  }

  /* ============================================================
   * 5. 下载 · 进度 / 完整性 / 取消重试
   * ============================================================ */
  section('5. 下载 · 进度 / 完整性校验 / 取消与重试');

  {
    const env = createEnv();
    env.engine.init();
    await makeAvailable(env);
    const fixture = writeFixture('1.2.0');
    const deferred = makePendingDownload(env.updater);
    const started = await env.engine.download();
    eq('开始下载返回 ok', started, { ok: true });
    eq('下载调用一次', env.updater.downloadCalls.length, 1);
    eq('进入 progress 状态与初始进度', [env.engine.snapshot().state, env.engine.snapshot().progress], ['progress', {
      percent: 0,
      transferred: 0,
      total: fixture.size,
      bytesPerSecond: null
    }]);
    const again = await env.engine.download();
    eq('下载中重复点击返回 busy', [again.ok, again.errorCode, env.updater.downloadCalls.length],
      [false, 'busy', 1]);
    env.updater.emit('download-progress', {
      percent: 42.4,
      transferred: 10,
      total: fixture.size,
      bytesPerSecond: 1234.5
    });
    eq('进度事件更新快照', env.engine.snapshot().progress, {
      percent: 42,
      transferred: 10,
      total: fixture.size,
      bytesPerSecond: 1234.5
    });
    env.updater.emit('download-progress', {
      percent: NaN,
      transferred: undefined,
      total: null,
      bytesPerSecond: NaN
    });
    eq('缺失进度数字为 null', env.engine.snapshot().progress, {
      percent: null,
      transferred: null,
      total: fixture.size,
      bytesPerSecond: null
    });
    deferred.resolve([fixture.filePath]);
    await waitUntil(() => env.engine.snapshot().state === 'downloaded');
    const snap = env.engine.snapshot();
    eq('下载完成进入 downloaded', [snap.state, snap.canInstall, snap.progress, snap.error], ['downloaded', true, null, null]);
    eq('完整性校验使用清单 SHA-512', env.verifyCalls[0].expected, fixture.sha512);
    const dup = await env.engine.download();
    eq('已下载后重复下载不重复执行', [dup.ok, env.updater.downloadCalls.length], [true, 1]);
  }

  {
    const env = createEnv();
    env.engine.init();
    await makeAvailable(env);
    const good = writeFixture('1.2.0');
    const corrupted = writeFixture('1.2.0', 'corrupted-installer-bytes');
    const deferred = makePendingDownload(env.updater);
    await env.engine.download();
    deferred.resolve([corrupted.filePath]);
    await waitUntil(() => env.engine.snapshot().state === 'error');
    const snap = env.engine.snapshot();
    eq('哈希不符进入 integrity 错误', [snap.state, snap.errorCode, snap.canInstall], ['error', 'integrity', false]);
    eq('哈希不符清空候选与信息', snap.info, null);
    check('哈希不符清理坏文件', env.removed.includes(corrupted.filePath));
    const retry = await env.engine.download();
    eq('哈希失败后必须重新检查才能下载', [retry.ok, retry.errorCode, env.updater.downloadCalls.length],
      [false, 'manifest', 1]);
    await makeAvailable(env);
    const deferred2 = makePendingDownload(env.updater);
    await env.engine.download();
    deferred2.resolve([good.filePath]);
    await waitUntil(() => env.engine.snapshot().state === 'downloaded');
    eq('重新检查并下载成功', [env.engine.snapshot().state, env.engine.snapshot().canInstall], ['downloaded', true]);
  }

  {
    const env = createEnv();
    env.engine.init();
    await makeAvailable(env);
    const fixture = writeFixture('1.2.0');
    env.updater.nextDownload = () => {
      const err = new Error('read ECONNRESET');
      err.code = 'ECONNRESET';
      return Promise.reject(err);
    };
    await env.engine.download();
    await waitUntil(() => env.engine.snapshot().state === 'error');
    const failed = env.engine.snapshot();
    eq('下载断网归类 network 并保留候选', [failed.state, failed.errorCode, failed.info && failed.info.version, failed.canInstall],
      ['error', 'network', '1.2.0', false]);
    const deferred = makePendingDownload(env.updater);
    const retry = await env.engine.download();
    eq('下载失败后可直接重试', [retry.ok, env.updater.downloadCalls.length], [true, 2]);
    deferred.resolve([fixture.filePath]);
    await waitUntil(() => env.engine.snapshot().state === 'downloaded');
    eq('重试下载完成', env.engine.snapshot().state, 'downloaded');
  }

  {
    const env = createEnv();
    env.engine.init();
    await makeAvailable(env);
    const fixture = writeFixture('1.2.0');
    const first = makePendingDownload(env.updater);
    await env.engine.download();
    const cancelResult = env.engine.cancel();
    eq('取消当前下载返回 ok', cancelResult, { ok: true });
    eq('取消后进入 cancelled 且保留候选', [
      env.engine.snapshot().state,
      env.engine.snapshot().progress,
      env.engine.snapshot().info && env.engine.snapshot().info.version,
      env.updater.downloadCalls[0].cancelled
    ], ['cancelled', null, '1.2.0', true]);
    env.updater.emit('download-progress', { percent: 90, transferred: 9, total: 10, bytesPerSecond: 1 });
    eq('取消后的迟到进度不覆盖状态', [env.engine.snapshot().state, env.engine.snapshot().progress],
      ['cancelled', null]);
    first.reject(Object.assign(new Error('cancelled'), { name: 'CancellationError' }));
    await tick();
    await tick();
    eq('取消任务结束仍为 cancelled', env.engine.snapshot().state, 'cancelled');
    eq('取消任务已收尾', env.updater.downloadCalls.length, 1);
    eq('重复取消幂等', env.engine.cancel(), { ok: true });
    const second = makePendingDownload(env.updater);
    const retry = await env.engine.download();
    eq('取消后可重新下载', [retry.ok, env.updater.downloadCalls.length], [true, 2]);
    second.resolve([fixture.filePath]);
    await waitUntil(() => env.engine.snapshot().state === 'downloaded');
    eq('取消后重试下载成功', env.engine.snapshot().state, 'downloaded');
  }

  {
    const env = createEnv();
    env.engine.init();
    eq('空闲时取消返回 busy', env.engine.cancel(), { ok: false, errorCode: 'busy', error: '当前没有正在下载的更新' });
  }

  {
    // 迟到结果不得覆盖新任务：旧任务取消后未立即结束，新下载等待旧任务收尾
    const env = createEnv();
    env.engine.init();
    await makeAvailable(env);
    const fixture = writeFixture('1.2.0');
    const oldDeferred = createDeferred();
    const newDeferred = createDeferred();
    let call = 0;
    env.updater.nextDownload = () => {
      call += 1;
      return call === 1 ? oldDeferred.promise : newDeferred.promise;
    };
    await env.engine.download();
    env.engine.cancel();
    const retryPromise = env.engine.download();
    await tick();
    eq('旧任务未收尾时新下载等待', env.updater.downloadCalls.length, 1);
    oldDeferred.resolve([writeFixture('1.2.0', 'stale-old-content').filePath]);
    await waitUntil(() => env.updater.downloadCalls.length === 2);
    eq('旧任务迟到结果被忽略并启动新任务', env.updater.downloadCalls.length, 2);
    eq('新任务处于 progress', env.engine.snapshot().state, 'progress');
    newDeferred.resolve([fixture.filePath]);
    await waitUntil(() => env.engine.snapshot().state === 'downloaded');
    const retryResult = await retryPromise;
    eq('新任务成功且只使用新结果', [retryResult.ok, env.engine.snapshot().state, env.engine.snapshot().canInstall],
      [true, 'downloaded', true]);
  }

  /* ============================================================
   * 6. 安装准备与安装入口
   * ============================================================ */
  section('6. 安装 · prepareInstall / 超时 / 失败重试 / 重复安装');

  async function makeDownloaded(env) {
    await makeAvailable(env);
    const fixture = writeFixture('1.2.0');
    const deferred = makePendingDownload(env.updater);
    await env.engine.download();
    deferred.resolve([fixture.filePath]);
    await waitUntil(() => env.engine.snapshot().state === 'downloaded');
    return fixture;
  }

  {
    let prepares = 0;
    const env = createEnv({ prepareInstall: async () => { prepares++; return { ok: true }; } });
    env.engine.init();
    const fixture = await makeDownloaded(env);
    fs.appendFileSync(fixture.filePath, 'changed');
    const result = await env.engine.install();
    eq('稍后安装前复验失败，不保存退出、不启动安装器', [result.errorCode, prepares, env.updater.quitCalls.length],
      ['integrity', 0, 0]);
    eq('损坏下载失效且不再允许安装', [fs.existsSync(fixture.filePath), env.engine.snapshot().canInstall], [false, false]);
  }

  {
    const calls = [];
    const env = createEnv({
      prepareInstall: async payload => {
        calls.push(payload);
        return { ok: true };
      }
    });
    env.engine.init();
    await makeDownloaded(env);
    const result = await env.engine.install();
    eq('准备成功后安装返回 ok', result, { ok: true });
    eq('prepareInstall 收到版本号', calls, [{ version: '1.2.0' }]);
    eq('quitAndInstall 只调用一次且使用静默 + 强制重启参数', env.updater.quitCalls, [[true, true]]);
    const states = env.snapshots.map(item => item.state);
    check('状态依次经过 preparing → installing',
      states.indexOf('preparing') >= 0 && states.indexOf('installing') > states.indexOf('preparing'),
      JSON.stringify(states));
    const snap = env.engine.snapshot();
    eq('安装中不可再次安装', [snap.state, snap.canInstall], ['installing', false]);
    const repeat = await env.engine.install();
    eq('重复安装返回 busy 且不再调用安装器', [repeat.ok, repeat.errorCode, env.updater.quitCalls.length],
      [false, 'busy', 1]);
  }

  {
    const env = createEnv();
    env.engine.init();
    await makeDownloaded(env);
    const result = await env.engine.install();
    eq('缺少准备回调时阻止安装', [result.ok, result.errorCode, env.updater.quitCalls.length],
      [false, 'install', 0]);
    const snap = env.engine.snapshot();
    eq('缺少准备回调保留已验证下载', [snap.state, snap.canInstall, snap.errorCode], ['downloaded', true, 'install']);
    const calls = [];
    env.engine.setPrepareInstall(async payload => {
      calls.push(payload);
      return { ok: true };
    });
    const retry = await env.engine.install();
    eq('补注入回调后重试成功', [retry.ok, calls.length, env.updater.quitCalls.length], [true, 1, 1]);
  }

  {
    let attempt = 0;
    const env = createEnv({
      prepareInstall: async () => {
        attempt += 1;
        if (attempt === 1) return { ok: false, errorCode: 'backup', error: '备份失败' };
        return { ok: true };
      }
    });
    env.engine.init();
    await makeDownloaded(env);
    const first = await env.engine.install();
    eq('准备失败原样返回错误码与文案', first, { ok: false, errorCode: 'backup', error: '备份失败' });
    eq('准备失败不调用安装器', env.updater.quitCalls.length, 0);
    const snap = env.engine.snapshot();
    eq('准备失败保留已验证下载并可重试', [snap.state, snap.canInstall, snap.errorCode, snap.error],
      ['downloaded', true, 'backup', '备份失败']);
    const second = await env.engine.install();
    eq('准备失败后重试成功', [second.ok, env.updater.quitCalls.length], [true, 1]);
  }

  {
    const env = createEnv({
      prepareInstall: async () => {
        throw new Error('保存握手失败');
      }
    });
    env.engine.init();
    await makeDownloaded(env);
    const result = await env.engine.install();
    eq('准备回调异常阻止安装', [result.ok, result.errorCode, result.error, env.updater.quitCalls.length],
      [false, 'install', '保存握手失败', 0]);
    eq('准备异常后仍可重试', env.engine.snapshot().canInstall, true);
  }

  {
    const clock = createClock();
    let release = null;
    const env = createEnv({
      clock: clock,
      prepareTimeoutMs: 1000,
      prepareInstall: () => new Promise(resolve => { release = resolve; })
    });
    env.engine.init();
    await makeDownloaded(env);
    const pending = env.engine.install();
    await waitUntil(() => !!release);
    eq('准备期间状态 preparing 且锁定候选', [env.engine.snapshot().state, env.engine.snapshot().canInstall],
      ['preparing', false]);
    const duringCancel = env.engine.cancel();
    eq('准备期间不能取消下载', [duringCancel.ok, duringCancel.errorCode], [false, 'busy']);
    clock.advance(1000);
    const result = await pending;
    eq('准备超时阻止安装', [result.ok, result.errorCode, env.updater.quitCalls.length],
      [false, 'install', 0]);
    eq('超时后回到 downloaded 可重试', [env.engine.snapshot().state, env.engine.snapshot().canInstall],
      ['downloaded', true]);
    if (release) release({ ok: true });
    await tick();
    eq('超时后迟到的准备结果不会触发安装', env.updater.quitCalls.length, 0);
    eq('超时计时器已清理', clock.pending(), 0);
  }

  {
    const env = createEnv({
      prepareInstall: async () => ({ ok: true })
    });
    env.updater.quitImpl = () => { throw new Error('spawn EACCES'); };
    env.engine.init();
    await makeDownloaded(env);
    const result = await env.engine.install();
    eq('安装器启动同步报错返回 install', [result.ok, result.errorCode, result.error, env.updater.quitCalls.length],
      [false, 'install', 'spawn EACCES', 1]);
    eq('安装器启动报错通知主进程解除冻结', env.installErrors, [{
      errorCode: 'install',
      error: 'spawn EACCES',
      version: '1.2.0'
    }]);
    const snap = env.engine.snapshot();
    eq('启动报错后保留下载并解除锁定', [snap.state, snap.canInstall, snap.errorCode],
      ['downloaded', true, 'install']);
    env.updater.quitImpl = null;
    const retry = await env.engine.install();
    eq('启动报错后可重试安全交接', [retry.ok, env.updater.quitCalls[1]], [true, [true, true]]);
  }

  {
    const env = createEnv({ prepareInstall: async () => ({ ok: true }) });
    env.engine.init();
    await makeDownloaded(env);
    env.updater.quitImpl = async () => { throw new Error('Cannot run installer'); };
    const result = await env.engine.install();
    eq('交接异步报错回到 downloaded', [result.ok, env.engine.snapshot().state, env.engine.snapshot().errorCode, env.engine.snapshot().canInstall],
      [false, 'downloaded', 'install', true]);
    eq('异步安装报错回调主进程', env.installErrors.length, 1);
    env.updater.quitImpl = null;
    const retry = await env.engine.install();
    eq('异步报错后允许重试', [retry.ok, env.updater.quitCalls.length], [true, 2]);
  }

  {
    const env = createEnv({ prepareInstall: async () => ({ ok: true }) });
    env.engine.init();
    await makeDownloaded(env);
    const accepted = await env.engine.install();
    eq('受保护交接已确认', accepted.ok, true);
    const aborted = env.engine.abortInstall({ errorCode: 'install', error: '主进程退出流程失败' });
    eq('GO 后 abortInstall 拒绝取消且保留安装冻结',
      [aborted.ok, aborted.errorCode, env.engine.snapshot().state, env.engine.snapshot().canInstall],
      [false, 'busy', 'installing', false]);
    eq('GO 后拒绝取消不发送解除冻结通知', env.installErrors.length, 0);
    const retry = await env.engine.install();
    eq('GO 后不得重复执行安装', [retry.ok, retry.errorCode, env.updater.quitCalls.length], [false, 'busy', 1]);
  }

  {
    const gate = createDeferred();
    let reached = false;
    let lateCommit = null;
    const env = createEnv({
      prepareInstall: async () => ({ ok: true }),
      launchProtectedInstaller: async ({ canCommit }) => {
        reached = true;
        await gate.promise;
        lateCommit = canCommit();
        return lateCommit;
      }
    });
    env.engine.init();
    await makeDownloaded(env);
    const pending = env.engine.install();
    await waitUntil(() => reached);
    const aborted = env.engine.abortInstall({ errorCode: 'install', error: '安全交接前取消' });
    eq('GO 前 abortInstall 解除安装冻结', [aborted.ok, env.engine.snapshot().state, env.engine.snapshot().canInstall],
      [true, 'downloaded', true]);
    eq('GO 前取消通知主进程', env.installErrors.length, 1);
    gate.resolve();
    const late = await pending;
    eq('取消后迟到 GO 必须拒绝且不启动安装器',
      [lateCommit, late.ok, late.errorCode, env.updater.quitCalls.length, env.engine.snapshot().state],
      [false, false, 'busy', 0, 'downloaded']);
    const idle = env.engine.abortInstall();
    eq('非安装状态 abortInstall 返回 busy', [idle.ok, idle.errorCode], [false, 'busy']);
  }

  {
    const env = createEnv();
    const deferred = createDeferred();
    env.updater.nextCheck = () => deferred.promise;
    env.engine.init();
    const checking = env.engine.check();
    env.updater.emit('error', new Error('late error event'));
    eq('检查中的 error 事件不覆盖状态', env.engine.snapshot().state, 'checking');
    deferred.resolve({ isUpdateAvailable: false, updateInfo: { version: '1.1.0' } });
    await checking;
    eq('检查仍正常完成', env.engine.snapshot().state, 'none');
  }

  /* ============================================================
   * 7. 便携版 / 不支持环境 / 组件缺失 / 官方入口
   * ============================================================ */
  section('7. 便携版 / 不支持环境 / 官方链接');

  {
    const env = createEnv({ mode: 'portable' });
    env.engine.init();
    eq('便携版初始可检查更新', [env.engine.snapshot().mode, env.engine.snapshot().available, env.engine.snapshot().state],
      ['portable', true, 'idle']);
    await makeAvailable(env);
    eq('便携版可发现新版本', env.engine.snapshot().state, 'available');
    const download = await env.engine.download();
    eq('便携版禁止应用内下载 NSIS', [download.ok, download.errorCode, env.updater.downloadCalls.length],
      [false, 'unsupported', 0]);
    const install = await env.engine.install();
    eq('便携版禁止安装', [install.ok, install.errorCode, env.updater.quitCalls.length],
      [false, 'unsupported', 0]);
    const portable = await env.engine.openOfficial('portable');
    eq('便携版打开同版本 portable.exe', [portable.ok, env.opened[0]],
      [true, 'https://github.com/QGPHST/wuthering-waves-axis/releases/download/v1.2.0/WWAxis-1.2.0-portable.exe']);
    const release = await env.engine.openOfficial('release');
    eq('打开官方发布页（同标签）', [release.ok, env.opened[1]],
      [true, 'https://github.com/QGPHST/wuthering-waves-axis/releases/tag/v1.2.0']);
    const invalid = await env.engine.openOfficial('other');
    eq('非法官方链接类型被拒绝', [invalid.ok, invalid.errorCode, env.opened.length], [false, 'unsupported', 2]);
  }

  {
    const env = createEnv({ mode: 'portable' });
    env.engine.init();
    const result = await env.engine.openOfficial('portable');
    eq('未知版本时便携入口回退官方发布页', [result.ok, env.opened[0]],
      [true, 'https://github.com/QGPHST/wuthering-waves-axis/releases']);
  }

  {
    const env = createEnv({ mode: 'unsupported' });
    env.engine.init();
    eq('不支持环境初始快照', [
      env.engine.snapshot().mode,
      env.engine.snapshot().state,
      env.engine.snapshot().errorCode,
      env.engine.snapshot().available
    ], ['unsupported', 'unavailable', 'unsupported', true]);
    const check = await env.engine.check();
    eq('不支持环境不发起检查', [check.ok, check.errorCode, env.updater.checkCalls],
      [false, 'unsupported', 0]);
    const download = await env.engine.download();
    eq('不支持环境不下载', [download.ok, download.errorCode, env.updater.downloadCalls.length],
      [false, 'unsupported', 0]);
    const install = await env.engine.install();
    eq('不支持环境不安装', [install.ok, install.errorCode, env.updater.quitCalls.length],
      [false, 'unsupported', 0]);
    const release = await env.engine.openOfficial('release');
    eq('不支持环境提供官方发布页', [release.ok, env.opened[0]],
      [true, 'https://github.com/QGPHST/wuthering-waves-axis/releases']);
  }

  {
    const env = createEnv({ updater: null });
    env.engine.init();
    eq('组件缺失快照 unavailable', [
      env.engine.snapshot().available,
      env.engine.snapshot().state,
      env.engine.snapshot().errorCode
    ], [false, 'unavailable', 'unsupported']);
    const check = await env.engine.check();
    eq('组件缺失检查返回 unsupported', [check.ok, check.errorCode], [false, 'unsupported']);
    const download = await env.engine.download();
    eq('组件缺失下载返回 unsupported', [download.ok, download.errorCode], [false, 'unsupported']);
    const install = await env.engine.install();
    eq('组件缺失安装返回 unsupported', [install.ok, install.errorCode], [false, 'unsupported']);
    const release = await env.engine.openOfficial('release');
    eq('组件缺失仍可打开官方发布页', [release.ok, env.opened[0]],
      [true, 'https://github.com/QGPHST/wuthering-waves-axis/releases']);
  }

  {
    const env = createEnv({
      openExternal: async () => { throw new Error('shell failed'); }
    });
    env.engine.init();
    const result = await env.engine.openOfficial('release');
    eq('打开官方页面失败返回 network', [result.ok, result.errorCode], [false, 'network']);
  }

  {
    const env = createEnv({
      settingsUpdate: {
        autoEnabled: false,
        manifestUrl: 'https://evil.example/latest.yml'
      }
    });
    env.engine.init();
    await makeAvailable(env);
    const feeds = env.updater.feedUrls;
    check('旧 manifestUrl 不影响官方源配置',
      feeds.length > 0 && feeds.every(item => item.provider === 'github' &&
        item.owner === 'QGPHST' && item.repo === 'wuthering-waves-axis'),
      JSON.stringify(feeds));
    eq('官方链接校验放行发布页',
      Constants.isOfficialReleaseUrl('https://github.com/QGPHST/wuthering-waves-axis/releases'), true);
    eq('官方链接校验放行安装包',
      Constants.isOfficialReleaseUrl('https://github.com/QGPHST/wuthering-waves-axis/releases/download/v1.2.0/WWAxis-1.2.0-setup.exe'), true);
    eq('官方链接校验拒绝 http',
      Constants.isOfficialReleaseUrl('http://github.com/QGPHST/wuthering-waves-axis/releases'), false);
    eq('官方链接校验拒绝其他仓库',
      Constants.isOfficialReleaseUrl('https://github.com/other/wuthering-waves-axis/releases'), false);
    eq('官方链接校验拒绝跳转路径',
      Constants.isOfficialReleaseUrl('https://github.com/QGPHST/wuthering-waves-axis/releases/../../evil'), false);
    eq('官方链接校验拒绝凭据链接',
      Constants.isOfficialReleaseUrl('https://user:pass@github.com/QGPHST/wuthering-waves-axis/releases'), false);
    eq('官方链接校验拒绝 javascript',
      Constants.isOfficialReleaseUrl('javascript:alert(1)'), false);
  }

  /* ============================================================
   * 8. 文件校验工具
   * ============================================================ */
  section('8. SHA-512 文件校验工具');

  {
    const fixture = writeFixture('1.2.0');
    eq('hashFileSha512 与标准算法一致', await Verify.hashFileSha512(fixture.filePath), fixture.sha512);
    eq('verifyFileSha512 匹配返回 true', await Verify.verifyFileSha512(fixture.filePath, fixture.sha512), true);
    eq('verifyFileSha512 不匹配返回 false',
      await Verify.verifyFileSha512(fixture.filePath, sha512Of(Buffer.from('other'))), false);
    eq('verifyFileSha512 空校验值返回 false', await Verify.verifyFileSha512(fixture.filePath, ''), false);
    Verify.removeFileQuietly(fixture.filePath);
    eq('removeFileQuietly 删除文件', fs.existsSync(fixture.filePath), false);
    Verify.removeFileQuietly(fixture.filePath);
    check('removeFileQuietly 重复删除不抛错', true);
  }

  /* ---------- 清理与汇总 ---------- */

  fs.rmSync(tmpDir, { recursive: true, force: true });

  console.log('\n' + '-'.repeat(56));
  console.log('应用内更新引擎单测: ' + (pass + fail) + ' 项 · 通过 ' + pass + ' · 失败 ' + fail);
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
  fs.rmSync(tmpDir, { recursive: true, force: true });
  process.exit(1);
});
