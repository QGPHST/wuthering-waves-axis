/* ============================================================
 * 应用内更新 · 状态机与任务编排
 *
 * 固定官方源 GitHub QGPHST/wuthering-waves-axis 稳定频道。
 * 所有依赖可注入（updater / 时钟 / 安装身份 / 准备回调 / 校验器），
 * 主进程持有唯一状态快照，每次变化推送完整快照。
 * ============================================================ */

'use strict';

const Constants = require('./constants');
const Candidate = require('./candidate');
const Errors = require('./errors');
const Verify = require('./verify');
const Downloader = require('./downloader');
const Installer = require('./installer');

const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
const BUSY_STATES = ['checking', 'progress', 'downloaded', 'preparing', 'installing'];

function createUpdateEngine(options) {
  const opts = options && typeof options === 'object' ? options : {};
  const updater = opts.updater || null;
  const appInfo = Object.assign({
    version: '0.0.0',
    isPackaged: false,
    execPath: ''
  }, opts.appInfo || {});
  const settings = opts.settings || {
    get: () => ({ update: {} }),
    patch: () => ({ update: {} })
  };
  const clock = opts.clock || {
    now: () => Date.now(),
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: id => clearTimeout(id)
  };
  const logger = opts.logger && typeof opts.logger.warn === 'function' ? opts.logger : console;

  function detectMode() {
    if (typeof opts.detectMode === 'function') {
      try {
        const detected = opts.detectMode();
        const value = typeof detected === 'string' ? detected : detected && detected.mode;
        if (value === 'installed' || value === 'portable' || value === 'unsupported') return value;
      } catch (err) {
        return 'unsupported';
      }
    }
    return 'unsupported';
  }

  const mode = detectMode();
  const available = !!updater;
  const ctx = {
    updater,
    appInfo,
    mode,
    available,
    settings,
    clock,
    logger,
    openExternal: typeof opts.openExternal === 'function'
      ? opts.openExternal
      : () => Promise.reject(new Error('未配置外部浏览器打开能力')),
    createToken: typeof opts.createCancellationToken === 'function'
      ? opts.createCancellationToken
      : Downloader.defaultCreateToken,
    verifyDownloadedFile: typeof opts.verifyDownloadedFile === 'function'
      ? opts.verifyDownloadedFile
      : Verify.verifyFileSha512,
    removeFile: typeof opts.removeFile === 'function'
      ? opts.removeFile
      : Verify.removeFileQuietly,
    startupDelayMs: Number.isFinite(opts.startupDelayMs) ? Math.max(0, opts.startupDelayMs) : 4000,
    prepareTimeoutMs: Number.isFinite(opts.prepareTimeoutMs) ? Math.max(0, opts.prepareTimeoutMs) : 30000,
    launchProtectedInstaller: typeof opts.launchProtectedInstaller === 'function' ? opts.launchProtectedInstaller : null,
    onInstallerAccepted: typeof opts.onInstallerAccepted === 'function' ? opts.onInstallerAccepted : null,
    send: typeof opts.send === 'function' ? opts.send : () => {},
    prepareInstall: typeof opts.prepareInstall === 'function' ? opts.prepareInstall : null,
    onInstallError: typeof opts.onInstallError === 'function' ? opts.onInstallError : null,
    state: !available ? 'unavailable' : (mode === 'unsupported' ? 'unavailable' : 'idle'),
    error: !available ? '更新组件不可用' : (mode === 'unsupported' ? '当前环境不支持应用内更新' : null),
    errorCode: !available || mode === 'unsupported' ? 'unsupported' : null,
    candidate: null,
    info: null,
    progress: null,
    wired: false,
    initialized: false,
    startupTimer: null,
    checkPromise: null,
    activeDownload: null,
    downloadedPath: null,
    installTask: null,
    lastInstallFailure: null,
    taskSeq: 0
  };

  ctx.settingsUpdate = () => {
    try {
      const saved = settings.get();
      return saved && saved.update && typeof saved.update === 'object' ? saved.update : {};
    } catch (err) {
      return {};
    }
  };
  ctx.enabled = () => ctx.settingsUpdate().autoEnabled === true;
  ctx.lastCheckAt = () => {
    const value = Number(ctx.settingsUpdate().lastCheckAt);
    return Number.isFinite(value) && value > 0 ? value : 0;
  };
  ctx.markChecked = () => {
    try {
      (settings.patchChecked || settings.patch).call(settings, { update: { lastCheckAt: clock.now() } });
    } catch (err) {
      logger.warn('[auto-update] 保存检查时间失败:', err && err.message);
    }
  };
  ctx.infoOf = item => (item ? {
    version: item.version,
    releaseDate: item.releaseDate,
    notes: item.notes,
    size: item.size
  } : null);
  ctx.snapshot = () => ({
    available,
    enabled: ctx.enabled(),
    packaged: !!appInfo.isPackaged,
    version: appInfo.version,
    mode,
    state: ctx.state,
    lastCheckAt: ctx.lastCheckAt(),
    info: ctx.info ? Object.assign({}, ctx.info) : null,
    progress: ctx.progress ? Object.assign({}, ctx.progress) : null,
    error: ctx.error || null,
    errorCode: ctx.errorCode || null,
    canInstall: mode === 'installed' && ctx.state === 'downloaded' &&
      !!ctx.candidate && ctx.candidate.verified === true
  });
  ctx.emit = () => {
    try {
      ctx.send(ctx.snapshot());
    } catch (err) {
      logger.warn('[auto-update] 推送状态失败:', err && err.message);
    }
  };
  ctx.applyFeed = () => {
    if (!updater || typeof updater.setFeedURL !== 'function') return false;
    try {
      updater.setFeedURL({
        provider: 'github',
        owner: Constants.OWNER,
        repo: Constants.REPO,
        channel: Constants.CHANNEL
      });
      updater.autoDownload = false;
      updater.autoInstallOnAppQuit = false;
      updater.allowPrerelease = false;
      updater.allowDowngrade = false;
      if ('disableWebInstaller' in updater || typeof updater.disableWebInstaller === 'boolean') {
        updater.disableWebInstaller = true;
      }
      return true;
    } catch (err) {
      logger.warn('[auto-update] 设置官方更新源失败:', err && err.message);
      return false;
    }
  };
  ctx.setUnsupported = (message) => {
    ctx.state = 'unavailable';
    ctx.errorCode = 'unsupported';
    ctx.error = message || '当前环境不支持应用内更新';
    ctx.emit();
    return { ok: false, errorCode: 'unsupported', error: ctx.error };
  };

  const downloader = Downloader.createDownloader(ctx);
  const installer = Installer.createInstaller(ctx);

  function wire() {
    if (!updater || ctx.wired || typeof updater.on !== 'function') return;
    ctx.wired = true;
    try {
      updater.autoDownload = false;
      updater.autoInstallOnAppQuit = false;
      updater.allowPrerelease = false;
      updater.allowDowngrade = false;
      updater.forceDevUpdateConfig = false;
    } catch (err) {
      logger.warn('[auto-update] 初始化更新器选项失败:', err && err.message);
    }
    updater.on('download-progress', downloader.onProgressEvent);
    updater.on('update-cancelled', downloader.onCancelledEvent);
    updater.on('error', installer.onErrorEvent);
  }

  async function doCheck() {
    ctx.candidate = null;
    ctx.info = null;
    ctx.progress = null;
    ctx.error = null;
    ctx.errorCode = null;
    ctx.state = 'checking';
    ctx.emit();
    if (!ctx.applyFeed()) {
      ctx.state = 'error';
      ctx.errorCode = 'manifest';
      ctx.error = '官方更新源配置失败';
      ctx.emit();
      return { ok: false, errorCode: 'manifest', error: ctx.error };
    }
    let result;
    try {
      result = await updater.checkForUpdates();
    } catch (err) {
      const code = Errors.classifyCheckError(err);
      ctx.state = 'error';
      ctx.errorCode = code;
      ctx.error = Errors.errorMessage(err, '检查更新失败');
      ctx.emit();
      return { ok: false, errorCode: code, error: ctx.error };
    }
    if (ctx.state !== 'checking') {
      return { ok: false, errorCode: 'busy', error: '更新状态已变化' };
    }
    if (result == null) return ctx.setUnsupported('更新组件未启用');
    if (result.isUpdateAvailable !== true) {
      ctx.state = 'none';
      ctx.candidate = null;
      ctx.info = null;
      ctx.error = null;
      ctx.errorCode = null;
      ctx.markChecked();
      ctx.emit();
      return { ok: true };
    }
    const validation = Candidate.validateUpdateInfo(result.updateInfo, {
      currentVersion: appInfo.version,
      owner: Constants.OWNER,
      repo: Constants.REPO
    });
    if (validation.status === 'none') {
      ctx.state = 'none';
      ctx.candidate = null;
      ctx.info = null;
      ctx.error = null;
      ctx.errorCode = null;
      ctx.markChecked();
      ctx.emit();
      return { ok: true };
    }
    if (validation.status === 'available' && opts.verifyManifest &&
        !opts.verifyManifest(validation.candidate, result.updateInfo.wwaxisSignature)) {
      validation.status = 'invalid';
      validation.error = '无法验证更新签名，已阻止自动更新。请核对官方发布页。';
    }
    if (validation.status !== 'available') {
      ctx.state = 'error';
      ctx.candidate = null;
      ctx.info = null;
      ctx.errorCode = 'manifest';
      ctx.error = validation.error || '更新信息校验失败';
      ctx.emit();
      return { ok: false, errorCode: 'manifest', error: ctx.error };
    }
    ctx.candidate = validation.candidate;
    ctx.info = ctx.infoOf(ctx.candidate);
    ctx.state = 'available';
    ctx.error = null;
    ctx.errorCode = null;
    ctx.markChecked();
    ctx.emit();
    return { ok: true };
  }

  function startCheck(manual) {
    if (!updater) {
      ctx.state = 'unavailable';
      ctx.errorCode = 'unsupported';
      ctx.error = '更新组件不可用';
      ctx.emit();
      return Promise.resolve({ ok: false, errorCode: 'unsupported', error: ctx.error });
    }
    if (mode === 'unsupported') return Promise.resolve(ctx.setUnsupported());
    if (!manual && !ctx.enabled()) return Promise.resolve({ ok: true });
    if (ctx.checkPromise) return ctx.checkPromise;
    if (ctx.activeDownload && ctx.activeDownload.cancelled) {
      const pending = ctx.activeDownload;
      return pending.settled.then(() => startCheck(manual));
    }
    if (ctx.activeDownload || ctx.installTask || BUSY_STATES.includes(ctx.state)) {
      return Promise.resolve({ ok: false, errorCode: 'busy', error: '当前有更新任务进行中' });
    }
    if (!manual && clock.now() - ctx.lastCheckAt() < CHECK_INTERVAL_MS) {
      return Promise.resolve({ ok: true });
    }
    const promise = doCheck();
    ctx.checkPromise = promise;
    const clear = () => { if (ctx.checkPromise === promise) ctx.checkPromise = null; };
    promise.then(clear, clear);
    return promise;
  }

  function check() {
    return startCheck(true);
  }

  function startupCheck() {
    if (!ctx.enabled()) return Promise.resolve({ ok: true });
    if (!updater || mode === 'unsupported') return Promise.resolve({ ok: true });
    if (ctx.checkPromise) return ctx.checkPromise;
    if (ctx.activeDownload || ctx.installTask || BUSY_STATES.includes(ctx.state)) {
      return Promise.resolve({ ok: true });
    }
    if (clock.now() - ctx.lastCheckAt() < CHECK_INTERVAL_MS) return Promise.resolve({ ok: true });
    return startCheck(false);
  }

  function clearStartupTimer() {
    if (ctx.startupTimer == null) return;
    try {
      clock.clearTimeout(ctx.startupTimer);
    } catch (err) {
      /* ignore */
    }
    ctx.startupTimer = null;
  }

  function scheduleStartupCheck(delay) {
    clearStartupTimer();
    if (!ctx.enabled() || !updater || mode === 'unsupported') return;
    ctx.startupTimer = clock.setTimeout(() => {
      ctx.startupTimer = null;
      startupCheck().catch(err => {
        logger.warn('[auto-update] 启动检查失败:', err && err.message);
      });
    }, Math.max(0, Number(delay) || 0));
    if (ctx.startupTimer && typeof ctx.startupTimer.unref === 'function') {
      ctx.startupTimer.unref();
    }
  }

  function configure(patch) {
    const p = patch && typeof patch === 'object' ? patch : {};
    if (typeof p.autoEnabled === 'boolean') {
      try {
        (settings.patchChecked || settings.patch).call(settings, { update: { autoEnabled: p.autoEnabled } });
      } catch (err) {
        logger.warn('[auto-update] 保存启动检查开关失败:', err && err.message);
        return { ok: false, errorCode: 'save', error: '无法保存更新设置' };
      }
    }
    if (ctx.enabled()) scheduleStartupCheck(0);
    else clearStartupTimer();
    ctx.emit();
    return Object.assign({ ok: true }, ctx.snapshot());
  }

  async function openOfficial(kind) {
    if (kind !== 'release' && kind !== 'portable') {
      return { ok: false, errorCode: 'unsupported', error: '只支持打开正式发布页或便携版下载' };
    }
    let url = Constants.RELEASES_PAGE;
    if (ctx.candidate && ctx.candidate.verified) {
      url = kind === 'portable' ? ctx.candidate.portableUrl : ctx.candidate.releaseUrl;
    }
    if (!Constants.isOfficialReleaseUrl(url)) {
      return { ok: false, errorCode: 'unsupported', error: '官方链接校验失败' };
    }
    try {
      await ctx.openExternal(url);
      return { ok: true };
    } catch (err) {
      return { ok: false, errorCode: 'network', error: Errors.errorMessage(err, '打开官方页面失败') };
    }
  }

  function init(initOptions) {
    const o = initOptions && typeof initOptions === 'object' ? initOptions : {};
    if (typeof o.send === 'function') ctx.send = o.send;
    if (typeof o.prepareInstall === 'function') ctx.prepareInstall = o.prepareInstall;
    if (typeof o.onInstallError === 'function') ctx.onInstallError = o.onInstallError;
    wire();
    ctx.applyFeed();
    if (!ctx.initialized) {
      ctx.initialized = true;
      if (ctx.enabled()) scheduleStartupCheck(ctx.startupDelayMs);
    }
    ctx.emit();
    return ctx.snapshot();
  }

  function setPrepareInstall(fn) {
    ctx.prepareInstall = typeof fn === 'function' ? fn : null;
  }

  function setInstallErrorHandler(fn) {
    ctx.onInstallError = typeof fn === 'function' ? fn : null;
  }

  return {
    init,
    snapshot: ctx.snapshot,
    configure,
    check,
    startupCheck,
    download: downloader.download,
    cancel: downloader.cancel,
    install: installer.install,
    abortInstall: installer.abortInstall,
    openOfficial,
    setPrepareInstall,
    setInstallErrorHandler
  };
}

module.exports = {
  CHECK_INTERVAL_MS,
  createUpdateEngine
};
