/* ============================================================
 * 应用内更新 · 安装准备与安装入口
 *
 * 只在安装版 downloaded 状态接受安装；先等待主进程注入的
 * prepareInstall({ version })，只有明确返回 { ok: true } 才调用
 * 受保护的原生交接组件。准备失败保留已验证下载以便重试。
 * ============================================================ */

'use strict';

const Constants = require('./constants');
const Errors = require('./errors');

function createInstaller(ctx) {
  function notifyInstallError(payload) {
    if (typeof ctx.onInstallError !== 'function') return;
    try {
      ctx.onInstallError(payload);
    } catch (err) {
      ctx.logger.warn('[auto-update] 安装失败回调异常:', err && err.message);
    }
  }

  function handleInstallFailure(err) {
    if (ctx.state !== 'installing' && !ctx.installTask) return false;
    const version = ctx.installTask && ctx.installTask.candidate
      ? ctx.installTask.candidate.version
      : (ctx.candidate ? ctx.candidate.version : null);
    const message = Errors.errorMessage(err, '安装器启动失败');
    ctx.installTask = null;
    ctx.state = 'downloaded';
    ctx.errorCode = 'install';
    ctx.error = message;
    ctx.lastInstallFailure = { errorCode: 'install', error: message };
    ctx.emit();
    notifyInstallError({ errorCode: 'install', error: message, version: version });
    return true;
  }

  function onErrorEvent() {
    // Legacy updater only downloads; late errors cannot cancel trusted handoff.
  }

  function withTimeout(promise, ms, message) {
    if (!(ms > 0)) return promise;
    return new Promise((resolve, reject) => {
      let done = false;
      const timer = ctx.clock.setTimeout(() => {
        if (done) return;
        done = true;
        const err = new Error(message);
        err.code = 'ERR_UPDATE_TIMEOUT';
        reject(err);
      }, ms);
      if (timer && typeof timer.unref === 'function') timer.unref();
      promise.then(
        value => {
          if (done) return;
          done = true;
          ctx.clock.clearTimeout(timer);
          resolve(value);
        },
        err => {
          if (done) return;
          done = true;
          ctx.clock.clearTimeout(timer);
          reject(err);
        }
      );
    });
  }

  async function install() {
    if (!ctx.updater) {
      return { ok: false, errorCode: 'unsupported', error: '更新组件不可用' };
    }
    if (ctx.mode !== 'installed') {
      return {
        ok: false,
        errorCode: 'unsupported',
        error: ctx.mode === 'portable'
          ? '便携版不支持应用内安装，请使用官方便携版下载入口'
          : '当前环境不支持应用内安装'
      };
    }
    if (ctx.installTask || ctx.state === 'preparing' || ctx.state === 'installing') {
      return { ok: false, errorCode: 'busy', error: '正在安装更新' };
    }
    if (ctx.state !== 'downloaded' || !ctx.candidate || ctx.candidate.verified !== true) {
      return { ok: false, errorCode: 'busy', error: '没有已下载并校验的更新' };
    }
    if (typeof ctx.prepareInstall !== 'function') {
      ctx.errorCode = 'install';
      ctx.error = '缺少安装前准备回调，无法安装更新';
      ctx.emit();
      return { ok: false, errorCode: 'install', error: ctx.error };
    }
    const locked = ctx.candidate;
    const task = { id: ++ctx.taskSeq, candidate: locked };
    ctx.installTask = task;
    ctx.state = 'preparing';
    ctx.error = null;
    ctx.errorCode = null;
    ctx.emit();

    // “稍后”可能跨越很长时间。重新读取缓存，损坏或丢失时不得开始保存和退出。
    const file = ctx.downloadedPath;
    let verified = false;
    try {
      verified = !!file && await ctx.verifyDownloadedFile(file, locked.sha512) === true;
    } catch (err) { /* 缓存不可读时需重新检查 */ }
    if (ctx.installTask !== task) return { ok: false, errorCode: 'busy', error: '安装状态已变化' };
    if (!verified) {
      ctx.installTask = ctx.downloadedPath = ctx.candidate = ctx.info = null;
      ctx.state = 'error';
      ctx.errorCode = 'integrity';
      ctx.error = '更新文件完整性校验失败，请重新检查更新';
      if (file) {
        try { ctx.removeFile(file); } catch (err) { /* 缓存清理失败仍应阻止安装 */ }
      }
      ctx.emit();
      return { ok: false, errorCode: ctx.errorCode, error: ctx.error };
    }

    let prepared;
    try {
      prepared = await withTimeout(
        Promise.resolve().then(() => ctx.prepareInstall({ version: locked.version })),
        ctx.prepareTimeoutMs,
        '安装前准备超时'
      );
    } catch (err) {
      if (!ctx.installTask || ctx.installTask.id !== task.id) {
        return { ok: false, errorCode: 'busy', error: '安装状态已变化' };
      }
      ctx.installTask = null;
      ctx.state = 'downloaded';
      ctx.errorCode = 'install';
      ctx.error = Errors.errorMessage(err, '安装前准备失败');
      notifyInstallError({ errorCode: 'install', error: ctx.error, version: locked.version });
      ctx.emit();
      return { ok: false, errorCode: 'install', error: ctx.error };
    }
    if (!ctx.installTask || ctx.installTask.id !== task.id || ctx.state !== 'preparing') {
      return { ok: false, errorCode: 'busy', error: '安装状态已变化' };
    }
    if (!prepared || prepared.ok !== true) {
      ctx.installTask = null;
      ctx.state = 'downloaded';
      ctx.errorCode = Constants.isValidErrorCode(prepared && prepared.errorCode)
        ? prepared.errorCode
        : 'install';
      ctx.error = prepared && typeof prepared.error === 'string' && prepared.error
        ? prepared.error
        : '安装前准备未通过';
      ctx.emit();
      return { ok: false, errorCode: ctx.errorCode, error: ctx.error };
    }
    // 备份可能耗时。复核候选、缓存路径和签名清单中的摘要，
    // 只能缩短路径式启动的风险窗口，不能代替受保护的执行交接。
    function rejectLate(code, message) {
      ctx.installTask = ctx.downloadedPath = ctx.candidate = ctx.info = null;
      ctx.state = 'error';
      ctx.errorCode = code;
      ctx.error = message;
      ctx.emit();
      notifyInstallError({ errorCode: code, error: message, version: locked.version });
      return { ok: false, errorCode: code, error: message };
    }

    function checkAssociation() {
      if (ctx.downloadedPath !== file) {
        return rejectLate('integrity', '更新缓存路径已变化，请重新检查更新');
      }
      if (!ctx.candidate || ctx.candidate !== locked || ctx.candidate.verified !== true) {
        return rejectLate('manifest', '更新候选已变化，请重新检查更新');
      }
      return null;
    }

    let associationError = checkAssociation();
    if (associationError) return associationError;
    let verifiedAfterPrepare = false;
    try {
      verifiedAfterPrepare = !!file && await ctx.verifyDownloadedFile(file, locked.sha512) === true;
    } catch (err) { /* 缓存不可读时拒绝安装 */ }
    if (ctx.installTask !== task || ctx.state !== 'preparing') {
      return { ok: false, errorCode: 'busy', error: '安装状态已变化' };
    }
    associationError = checkAssociation();
    if (associationError) return associationError;
    if (!verifiedAfterPrepare) {
      return rejectLate('integrity', '安装准备期间更新文件完整性校验失败，请重新检查更新');
    }

    ctx.state = 'installing';
    ctx.error = null;
    ctx.errorCode = null;
    ctx.emit();
    ctx.lastInstallFailure = null;
    try {
      if (!ctx.launchProtectedInstaller) throw new Error('缺少安全更新组件，未启动安装器');
      const launched = await ctx.launchProtectedInstaller({
        file,
        candidate: locked,
        canCommit() {
          if (ctx.installTask !== task || ctx.state !== 'installing' ||
              ctx.candidate !== locked || locked.verified !== true ||
              ctx.downloadedPath !== file || task.committed) return false;
          task.committed = true;
          return true;
        }
      });
      if (ctx.installTask !== task || ctx.state !== 'installing') {
        return { ok: false, errorCode: 'busy', error: '安装状态已变化' };
      }
      if (launched !== true || !task.committed) throw new Error('安全更新安装器未确认启动');
      if (ctx.onInstallerAccepted) ctx.onInstallerAccepted();
    } catch (err) {
      if (ctx.installTask !== task) return { ok: false, errorCode: 'busy', error: '安装状态已变化' };
      if (err && err.handoffUnknown) {
        // Once GO has been sent, no ACK is not evidence that execution failed.
        // Keep captured data frozen and forbid retry/cancel; user can close the
        // app normally with the saved backup intact. Never launch a fallback.
        ctx.errorCode = 'install';
        ctx.error = '安全更新执行结果未确认。本次会话保持已保存数据冻结，不能重试，请正常退出后检查安装结果';
        ctx.emit();
        return { ok: false, errorCode: ctx.errorCode, error: ctx.error };
      }
      handleInstallFailure(err);
      const failure = ctx.lastInstallFailure;
      ctx.lastInstallFailure = null;
      return { ok: false, errorCode: 'install', error: failure ? failure.error : Errors.errorMessage(err, '安装器启动失败') };
    }

    return { ok: true };
  }

  function abortInstall(payload) {
    if (ctx.state !== 'preparing' && ctx.state !== 'installing') {
      return { ok: false, errorCode: 'busy', error: '当前没有正在进行的安装准备' };
    }
    if (ctx.installTask && ctx.installTask.committed) {
      return { ok: false, errorCode: 'busy', error: '安全更新已交接，不能取消启动' };
    }
    const p = payload && typeof payload === 'object' ? payload : {};
    const code = Constants.isValidErrorCode(p.errorCode) ? p.errorCode : 'install';
    const message = typeof p.error === 'string' && p.error ? p.error : '安装已中止';
    const version = ctx.installTask && ctx.installTask.candidate ? ctx.installTask.candidate.version : null;
    ctx.installTask = null;
    ctx.state = 'downloaded';
    ctx.errorCode = code;
    ctx.error = message;
    ctx.emit();
    notifyInstallError({ errorCode: code, error: message, version: version });
    return { ok: true };
  }

  return {
    install,
    abortInstall,
    handleInstallFailure,
    onErrorEvent
  };
}

module.exports = {
  createInstaller
};
