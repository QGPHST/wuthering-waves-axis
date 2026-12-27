/* ============================================================
 * 应用内更新 · 下载、进度、取消与完整性校验
 *
 * 每个下载任务持有独立取消令牌与任务编号；取消后迟到事件 /
 * 旧任务结果一律忽略，新任务不会覆盖或继承旧任务状态。
 * ============================================================ */

'use strict';

const Errors = require('./errors');

function finiteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

function normalizeProgress(payload, fallbackTotal) {
  const src = payload && typeof payload === 'object' ? payload : {};
  const total = finiteNumber(src.total);
  const transferred = finiteNumber(src.transferred);
  let percent = finiteNumber(src.percent);
  if (percent == null && total != null && total > 0 && transferred != null) {
    percent = (transferred / total) * 100;
  }
  if (percent != null) percent = Math.max(0, Math.min(100, Math.round(percent)));
  return {
    percent,
    transferred,
    total: total == null ? finiteNumber(fallbackTotal) : total,
    bytesPerSecond: finiteNumber(src.bytesPerSecond)
  };
}

function defaultCreateToken() {
  try {
    const runtime = require('builder-util-runtime');
    if (runtime && typeof runtime.CancellationToken === 'function') {
      return new runtime.CancellationToken();
    }
  } catch (err) {
    /* 组件缺失时由 updater 不可用分支兜底 */
  }
  let cancelled = false;
  const handlers = [];
  return {
    get cancelled() { return cancelled; },
    cancel() {
      if (cancelled) return;
      cancelled = true;
      handlers.splice(0).forEach(fn => {
        try { fn(); } catch (err) { /* ignore */ }
      });
    },
    onCancel(fn) {
      if (cancelled) fn();
      else handlers.push(fn);
    }
  };
}

function createDownloader(ctx) {
  function safeRemove(filePath) {
    try {
      ctx.removeFile(filePath);
    } catch (err) {
      /* ignore */
    }
  }

  function onProgressEvent(payload) {
    const task = ctx.activeDownload;
    if (!task || task.cancelled || ctx.state !== 'progress') return;
    ctx.progress = normalizeProgress(payload, ctx.candidate ? ctx.candidate.size : null);
    ctx.emit();
  }

  function onCancelledEvent() {
    const task = ctx.activeDownload;
    if (!task || !task.cancelled) return;
    if (ctx.state === 'progress') {
      ctx.progress = null;
      ctx.state = 'cancelled';
      ctx.error = null;
      ctx.errorCode = null;
      ctx.emit();
    }
  }

  function finishCancelled(task) {
    if (!ctx.activeDownload || ctx.activeDownload.id !== task.id) return;
    ctx.activeDownload = null;
    ctx.progress = null;
    if (ctx.state === 'progress') {
      ctx.state = 'cancelled';
      ctx.error = null;
      ctx.errorCode = null;
      ctx.emit();
    }
  }

  async function handleDownloadSuccess(task, files) {
    if (!ctx.activeDownload || ctx.activeDownload.id !== task.id) return;
    if (task.cancelled) {
      finishCancelled(task);
      return;
    }
    let filePath = '';
    if (Array.isArray(files)) {
      filePath = files.find(item => typeof item === 'string' && item) || '';
    } else if (typeof files === 'string') {
      filePath = files;
    }
    let verified = false;
    if (filePath && ctx.candidate && ctx.candidate.verified) {
      try {
        verified = (await ctx.verifyDownloadedFile(filePath, ctx.candidate.sha512)) === true;
      } catch (err) {
        verified = false;
      }
    }
    if (!ctx.activeDownload || ctx.activeDownload.id !== task.id) return;
    if (task.cancelled) {
      finishCancelled(task);
      return;
    }
    ctx.activeDownload = null;
    ctx.progress = null;
    if (!verified) {
      if (filePath) safeRemove(filePath);
      ctx.candidate = null;
      ctx.info = null;
      ctx.state = 'error';
      ctx.errorCode = 'integrity';
      ctx.error = '更新文件完整性校验失败，请重新检查更新';
      ctx.emit();
      return;
    }
    ctx.downloadedPath = filePath;
    ctx.state = 'downloaded';
    ctx.error = null;
    ctx.errorCode = null;
    ctx.emit();
  }

  function handleDownloadFailure(task, err) {
    if (!ctx.activeDownload || ctx.activeDownload.id !== task.id) return;
    ctx.activeDownload = null;
    ctx.progress = null;
    if (task.cancelled || Errors.isCancellation(err)) {
      const alreadyCancelled = ctx.state === 'cancelled';
      ctx.state = 'cancelled';
      ctx.error = null;
      ctx.errorCode = null;
      if (!alreadyCancelled) ctx.emit();
      return;
    }
    const code = Errors.classifyDownloadError(err);
    if (code === 'integrity') {
      ctx.candidate = null;
      ctx.info = null;
    }
    ctx.state = 'error';
    ctx.errorCode = code;
    ctx.error = Errors.errorMessage(err, '下载更新失败');
    ctx.emit();
  }

  function download() {
    if (!ctx.updater) {
      ctx.state = 'unavailable';
      ctx.errorCode = 'unsupported';
      ctx.error = '更新组件不可用';
      ctx.emit();
      return Promise.resolve({ ok: false, errorCode: 'unsupported', error: ctx.error });
    }
    if (ctx.mode === 'unsupported') return Promise.resolve(ctx.setUnsupported());
    if (ctx.mode === 'portable') {
      return Promise.resolve({
        ok: false,
        errorCode: 'unsupported',
        error: '便携版不支持应用内下载，请使用官方便携版下载入口'
      });
    }
    if (ctx.installTask || ctx.state === 'preparing' || ctx.state === 'installing') {
      return Promise.resolve({ ok: false, errorCode: 'busy', error: '正在准备安装更新' });
    }
    if (ctx.state === 'checking' || ctx.checkPromise) {
      return Promise.resolve({ ok: false, errorCode: 'busy', error: '正在检查更新' });
    }
    if (ctx.state === 'downloaded' && ctx.candidate) return Promise.resolve({ ok: true });
    if (ctx.activeDownload) {
      if (!ctx.activeDownload.cancelled) {
        return Promise.resolve({ ok: false, errorCode: 'busy', error: '正在下载更新' });
      }
      const pending = ctx.activeDownload;
      return pending.settled.then(() => download());
    }
    if (!ctx.candidate || !ctx.candidate.verified) {
      return Promise.resolve({
        ok: false,
        errorCode: 'manifest',
        error: ctx.errorCode === 'integrity'
          ? '更新文件校验失败，请重新检查更新'
          : '没有已验证的更新，请先检查更新'
      });
    }
    if (!ctx.applyFeed()) {
      ctx.state = 'error';
      ctx.errorCode = 'manifest';
      ctx.error = '官方更新源配置失败';
      ctx.emit();
      return Promise.resolve({ ok: false, errorCode: 'manifest', error: ctx.error });
    }
    const token = ctx.createToken();
    ctx.downloadedPath = null;
    const task = { id: ++ctx.taskSeq, token: token, cancelled: false, settled: null };
    ctx.activeDownload = task;
    ctx.state = 'progress';
    ctx.error = null;
    ctx.errorCode = null;
    ctx.progress = {
      percent: 0,
      transferred: 0,
      total: ctx.candidate.size,
      bytesPerSecond: null
    };
    ctx.emit();
    let downloadPromise;
    try {
      downloadPromise = Promise.resolve(ctx.updater.downloadUpdate(token));
    } catch (err) {
      downloadPromise = Promise.reject(err);
    }
    task.settled = downloadPromise
      .then(files => handleDownloadSuccess(task, files), err => handleDownloadFailure(task, err))
      .then(() => {}, () => {});
    return Promise.resolve({ ok: true });
  }

  function cancel() {
    if (ctx.installTask || ctx.state === 'preparing' || ctx.state === 'installing') {
      return { ok: false, errorCode: 'busy', error: '正在准备安装更新，无法取消' };
    }
    const task = ctx.activeDownload;
    if (!task || task.cancelled || ctx.state !== 'progress') {
      if (ctx.state === 'cancelled') return { ok: true };
      return { ok: false, errorCode: 'busy', error: '当前没有正在下载的更新' };
    }
    task.cancelled = true;
    try {
      if (task.token && typeof task.token.cancel === 'function') task.token.cancel();
    } catch (err) {
      ctx.logger.warn('[auto-update] 取消下载失败:', err && err.message);
    }
    ctx.state = 'cancelled';
    ctx.progress = null;
    ctx.error = null;
    ctx.errorCode = null;
    ctx.emit();
    return { ok: true };
  }

  return {
    download,
    cancel,
    onProgressEvent,
    onCancelledEvent
  };
}

module.exports = {
  finiteNumber,
  normalizeProgress,
  defaultCreateToken,
  createDownloader
};
