/* ============================================================
 * 鸣潮可视化排轴器 · 应用更新（关于页「应用更新」分区）
 *
 * 主进程保存唯一状态快照；本模块只读快照、监听 update:auto-status，
 * 通过 wwDesktop 发起检查 / 下载 / 取消 / 安装 / 打开官方发布页。
 * 不接收 URL 或可执行路径；远端发布说明只以纯文本写入 DOM。
 * ============================================================ */

const AppUpdate = (function () {
  'use strict';

  const STATES = ['idle', 'checking', 'none', 'available', 'progress', 'downloaded',
    'preparing', 'installing', 'cancelled', 'error', 'unavailable'];
  const MODES = ['installed', 'portable', 'unsupported'];
  const ERROR_CODES = ['network', 'manifest', 'integrity', 'unsupported', 'busy', 'save', 'backup', 'install'];
  const ERR_TEXT = {
    network: '网络异常，无法连接更新源。请检查网络后重试，或前往 GitHub Releases 手动下载。',
    manifest: '更新信息校验失败，未执行下载或安装。请重新检查更新，或前往 GitHub Releases 手动下载。',
    integrity: '更新文件完整性校验失败，本次下载不可用于安装。请重新检查更新。',
    unsupported: '当前环境不支持应用内更新，请前往 GitHub Releases 手动下载。',
    busy: '当前有操作正在进行，请结束跟练或录制后再试。',
    save: '保存当前草稿和队伍轴失败，未进行安装。请先手动保存并确认磁盘可写后重试。',
    backup: '更新前备份校验失败，未进行安装。请检查磁盘空间与目录权限后重试，当前版本可继续使用。',
    install: '安装前准备或安装器启动失败，未进行安装。请重试；如仍失败，可前往 GitHub Releases 手动下载。'
  };

  let ctx = null;
  let snapshot = normalizeSnapshot(null);
  let hasDesktop = false, browserMode = true, dismissedVersion = '';
  let actionError = null, actionBusy = '', installBusy = false, confirmOpen = false, backupConfirmed = false;
  let bridgeBound = false, langBound = false, eventsBound = false;
  let loadSeq = 0, eventSeq = 0;

  function t(key, params) {
    return typeof I18n !== 'undefined' && I18n && typeof I18n.t === 'function' ? I18n.t(key, params) : key;
  }

  function lang() {
    return typeof I18n !== 'undefined' && I18n && typeof I18n.getLang === 'function' ? I18n.getLang() : 'zh';
  }

  function finiteNumber(value) {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
  }

  function formatBytes(value) {
    const n = finiteNumber(value);
    if (n == null) return '';
    if (n < 1024) return Math.round(n) + ' B';
    const units = ['KB', 'MB', 'GB', 'TB'];
    let num = n / 1024;
    let idx = 0;
    while (num >= 1024 && idx < units.length - 1) { num /= 1024; idx += 1; }
    return num.toFixed(num >= 100 ? 0 : 1) + ' ' + units[idx];
  }

  function formatCheckTime(ts) {
    const n = Number(ts);
    if (!Number.isFinite(n) || n <= 0) return t('尚未检查');
    const date = new Date(n);
    if (Number.isNaN(date.getTime())) return t('尚未检查');
    try {
      return date.toLocaleString(lang() === 'en' ? 'en-US' : 'zh-CN', { hour12: false });
    } catch (err) {
      return date.toISOString().slice(0, 19).replace('T', ' ');
    }
  }

  function formatReleaseDate(value) {
    if (typeof value !== 'string' || !value.trim()) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    try {
      return date.toLocaleDateString(lang() === 'en' ? 'en-US' : 'zh-CN');
    } catch (err) {
      return value.trim().slice(0, 10);
    }
  }

  function normalizeSnapshot(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const available = src.available === true;
    const mode = MODES.includes(src.mode) ? src.mode : 'unsupported';
    let state = STATES.includes(src.state) ? src.state : 'idle';
    if (!available) state = 'unavailable';
    else if (mode === 'unsupported' && state === 'idle') state = 'unavailable';
    const infoSrc = src.info && typeof src.info === 'object' ? src.info : null;
    const info = infoSrc && typeof infoSrc.version === 'string' && infoSrc.version ? {
      version: infoSrc.version,
      releaseDate: typeof infoSrc.releaseDate === 'string' ? infoSrc.releaseDate : null,
      notes: typeof infoSrc.notes === 'string' ? infoSrc.notes : '',
      size: finiteNumber(infoSrc.size) ? infoSrc.size : null
    } : null;
    const pSrc = src.progress && typeof src.progress === 'object' ? src.progress : null;
    const percent = pSrc ? finiteNumber(pSrc.percent) : null;
    const progress = pSrc ? {
      percent: percent == null ? null : Math.max(0, Math.min(100, Math.round(percent))),
      transferred: finiteNumber(pSrc.transferred),
      total: finiteNumber(pSrc.total),
      bytesPerSecond: finiteNumber(pSrc.bytesPerSecond)
    } : null;
    const errorCode = typeof src.errorCode === 'string' && ERROR_CODES.includes(src.errorCode) ? src.errorCode : null;
    return {
      available, enabled: src.enabled === true, packaged: src.packaged === true,
      version: typeof src.version === 'string' ? src.version : '',
      mode, state, lastCheckAt: finiteNumber(src.lastCheckAt) || 0,
      info, progress, error: typeof src.error === 'string' && src.error ? src.error : null,
      errorCode, canInstall: src.canInstall === true && available && mode === 'installed' && state === 'downloaded'
    };
  }

  function localizeError(code, detail) {
    const text = typeof detail === 'string' ? detail : '';
    if (code === 'busy' && /录制|record/i.test(text)) return t('当前正在录制操作，请先结束录制后再更新。');
    return t(ERR_TEXT[code] || '更新失败，请稍后重试。');
  }

  function statusFor(snap, opts) {
    const o = opts || {};
    if (o.browser) return { text: t('更新仅在桌面程序中可用，浏览器模式不会联网检查。'), tone: 'info' };
    if (!snap.available) {
      return { text: t('当前构建未包含更新组件，无法在应用内检查或安装。可前往 GitHub Releases 手动下载。'), tone: 'warn' };
    }
    if (snap.mode === 'unsupported') {
      if (!snap.packaged) return { text: t('开发模式不检查应用内更新；打包安装版后可用。'), tone: 'info' };
      return { text: t('无法确认当前安装身份（解压版或未知安装），不会自动安装更新。请前往 GitHub Releases 手动下载。'), tone: 'warn' };
    }
    const version = snap.info ? snap.info.version : '';
    if (snap.state === 'downloaded' && snap.errorCode) return { text: t('准备更新未通过，未进行安装。'), tone: 'error' };
    if (snap.state === 'error') return { text: t('更新失败，请查看下方原因后重试。'), tone: 'error' };
    switch (snap.state) {
      case 'checking': return { text: t('正在检查更新…'), tone: 'info' };
      case 'none': return { text: t('已是最新正式版。'), tone: 'ok' };
      case 'available':
        if (o.dismissed) return { text: t('发现新版本 v{version}，已选择稍后。', { version }), tone: 'info' };
        return {
          text: snap.mode === 'portable'
            ? t('发现新版本 v{version}，便携版请下载对应的便携安装包。', { version })
            : t('发现新版本 v{version}，可下载后重启更新。', { version }),
          tone: 'info'
        };
      case 'progress': return { text: t('正在下载更新…'), tone: 'info' };
      case 'downloaded':
        if (o.dismissed) return { text: t('新版本 v{version} 已下载，已选择稍后；重新打开关于页可继续更新。', { version }), tone: 'info' };
        return { text: t('新版本 v{version} 已下载，重启前会先保存当前草稿和队伍轴并完成备份。', { version }), tone: 'ok' };
      case 'preparing': return { text: t('正在保存当前草稿与队伍轴并备份，请稍候…'), tone: 'info' };
      case 'installing':
        return {
          text: o.backupConfirmed ? t('已保存并备份，正在重启并安装新版本…') : t('正在准备并启动安装…'),
          tone: 'ok'
        };
      case 'cancelled': return { text: t('下载已取消，可重新下载。'), tone: 'warn' };
      case 'unavailable': return { text: t('当前环境暂不支持应用内更新，请稍后重试或打开发布页。'), tone: 'warn' };
      default:
        return {
          text: snap.enabled
            ? t('启动时会自动检查更新（至多每 24 小时成功检查一次）。')
            : t('启动检查默认关闭，可手动检查更新。'),
          tone: 'info'
        };
    }
  }

  function progressFor(snap) {
    const hidden = { visible: false, indeterminate: false, percentText: '', width: '0%', ariaNow: null, ariaText: '', bytesText: '', speedText: '' };
    if (snap.state !== 'progress') return hidden;
    const p = snap.progress || {};
    const percent = finiteNumber(p.percent);
    const percentInt = percent == null ? null : Math.max(0, Math.min(100, Math.round(percent)));
    const total = finiteNumber(p.total);
    const transferred = finiteNumber(p.transferred);
    const speed = finiteNumber(p.bytesPerSecond);
    const percentText = percentInt != null ? percentInt + '%' : t('正在下载，百分比未知');
    let bytesText = t('下载大小未知');
    if (transferred != null && total != null) {
      bytesText = t('{done} / {total}', { done: formatBytes(transferred), total: formatBytes(total) });
    } else if (total != null) {
      bytesText = t('共 {size}', { size: formatBytes(total) });
    } else if (transferred != null) {
      bytesText = t('已下载 {size}', { size: formatBytes(transferred) });
    }
    return {
      visible: true, indeterminate: percentInt == null, percentText,
      width: percentInt != null ? percentInt + '%' : '0%',
      ariaNow: percentInt != null ? String(percentInt) : null, ariaText: percentText,
      bytesText, speedText: speed != null && speed > 0 ? t('{speed}/s', { speed: formatBytes(speed) }) : ''
    };
  }

  function deriveView(snap, opts) {
    const o = opts || {};
    const browser = o.browser === true;
    const state = snap.state;
    const info = snap.info;
    const dismissed = !!info && o.dismissedVersion === info.version;
    const dismissible = ['available', 'cancelled', 'error', 'downloaded'].includes(state);
    const showCard = !!info && (!dismissible || !dismissed);
    const isProgress = state === 'progress', isDownloaded = state === 'downloaded';
    const isPreparing = state === 'preparing', isInstalling = state === 'installing';
    const usable = !browser && snap.available && snap.mode !== 'unsupported';
    const busyState = ['checking', 'progress', 'downloaded', 'preparing', 'installing'].includes(state);
    const busy = o.actionBusy || '';
    const installing = o.installBusy === true;
    const status = statusFor(snap, { browser, dismissed, backupConfirmed: o.backupConfirmed === true });
    const progress = progressFor(snap);
    const snapError = (state === 'error' || (isDownloaded && snap.errorCode))
      ? { errorCode: snap.errorCode, error: snap.error } : null;
    const err = o.actionError && (o.actionError.errorCode || o.actionError.error) ? o.actionError : snapError;
    const errMessage = err ? localizeError(err.errorCode, err.error) : '';
    const errDetail = err && err.error && err.error !== errMessage ? err.error : '';
    const canRetry = ['available', 'cancelled', 'error'].includes(state) &&
      !(state === 'error' && snap.errorCode === 'integrity');
    const downloadVisible = usable && snap.mode === 'installed' && showCard && canRetry;
    const cancelVisible = usable && isProgress;
    const installVisible = usable && snap.mode === 'installed' && isDownloaded && snap.canInstall === true && showCard;
    const portableVisible = usable && snap.mode === 'portable' && showCard && canRetry;
    const laterVisible = usable && showCard && (canRetry || isDownloaded);
    let checkLabel = t('检查更新');
    if (state === 'checking') checkLabel = t('正在检查…');
    else if (state === 'error' && !info) checkLabel = t('重试检查');
    let note = t('检查更新不会自动下载或安装。');
    if (browser) note = t('仅桌面程序可用。');
    else if (!snap.available) note = t('当前构建未包含更新组件。');
    else if (snap.mode === 'unsupported') note = t('当前环境不支持应用内检查。');
    const metaParts = [];
    if (info) {
      metaParts.push(t('正式版'));
      const dateText = formatReleaseDate(info.releaseDate);
      if (dateText) metaParts.push(dateText);
    }
    return {
      versionText: snap.version ? 'v' + snap.version : '—',
      lastCheckText: formatCheckTime(snap.lastCheckAt),
      status, note,
      error: { visible: !!err && !browser, message: errMessage, detail: errDetail },
      toggle: {
        checked: snap.enabled,
        disabled: browser || !snap.available || snap.mode === 'unsupported' || isPreparing || isInstalling || busy === 'toggle'
      },
      check: {
        disabled: browser || !snap.available || snap.mode === 'unsupported' || busyState || busy === 'check',
        label: checkLabel
      },
      openRelease: { visible: !browser, disabled: busy === 'open' || isPreparing || isInstalling },
      card: {
        visible: showCard,
        versionText: info ? 'v' + info.version : '',
        metaText: metaParts.join(' · '),
        sizeText: info ? (info.size != null ? formatBytes(info.size) : t('大小未知')) : '',
        notesText: info ? (info.notes ? info.notes : t('本次更新没有提供发布说明。')) : ''
      },
      progress,
      actionsVisible: downloadVisible || cancelVisible || installVisible || portableVisible || laterVisible,
      buttons: {
        download: { visible: downloadVisible, disabled: !!busy, label: state === 'available' ? t('下载更新') : t('重试下载') },
        cancel: { visible: cancelVisible, disabled: busy === 'cancel' },
        install: { visible: installVisible, disabled: installing || !!busy, label: installing ? t('正在准备…') : t('重启并更新') },
        portable: { visible: portableVisible, disabled: !!busy },
        later: { visible: laterVisible, disabled: false }
      }
    };
  }

  /* ---------- 渲染 ---------- */

  function setText(el, text) { if (el && el.textContent !== text) el.textContent = text; }
  function setHidden(el, hidden) { if (el) el.hidden = !!hidden; }
  function setDisabled(el, disabled) { if (el) el.disabled = !!disabled; }

  function setBtn(el, state, label) {
    if (!el || !state) return;
    el.hidden = !state.visible;
    el.disabled = !!state.disabled;
    if (label != null) setText(el, label);
  }

  function render() {
    if (!ctx || !ctx.els) return;
    const els = ctx.els;
    const view = deriveView(snapshot, {
      browser: browserMode, dismissedVersion, actionError, actionBusy, installBusy, backupConfirmed
    });
    setText(els.updateCurrentVersion, view.versionText); setText(els.updateLastCheck, view.lastCheckText);
    setHidden(els.updateOpenRelease, !view.openRelease.visible); setDisabled(els.updateOpenRelease, view.openRelease.disabled);
    setDisabled(els.updateCheck, view.check.disabled); setText(els.updateCheckLabel, view.check.label);
    setText(els.updateCheckNote, view.note);
    if (els.setAutoUpdate) {
      els.setAutoUpdate.checked = view.toggle.checked;
      els.setAutoUpdate.disabled = view.toggle.disabled;
    }
    if (els.updateStatus) {
      els.updateStatus.textContent = view.status.text;
      els.updateStatus.dataset.tone = view.status.tone;
    }
    setHidden(els.updateError, !view.error.visible); setText(els.updateErrorMessage, view.error.message);
    setText(els.updateErrorDetail, view.error.detail); setHidden(els.updateErrorDetail, !view.error.detail);
    setHidden(els.updateCard, !view.card.visible); setText(els.updateTargetVersion, view.card.versionText);
    setText(els.updateTargetMeta, view.card.metaText); setText(els.updateTargetSize, view.card.sizeText);
    setText(els.updateNotes, view.card.notesText);
    if (els.updateNotes) els.updateNotes.setAttribute('aria-label', t('更新说明'));
    setHidden(els.updateProgressWrap, !view.progress.visible);
    if (els.updateProgress) {
      els.updateProgress.classList.toggle('is-indeterminate', view.progress.indeterminate);
      if (view.progress.ariaNow == null) els.updateProgress.removeAttribute('aria-valuenow');
      else els.updateProgress.setAttribute('aria-valuenow', view.progress.ariaNow);
      els.updateProgress.setAttribute('aria-valuetext', view.progress.ariaText);
    }
    if (els.updateProgressFill) els.updateProgressFill.style.width = view.progress.width;
    setText(els.updateProgressPercent, view.progress.percentText); setText(els.updateProgressBytes, view.progress.bytesText);
    setText(els.updateProgressSpeed, view.progress.speedText); setHidden(els.updateProgressSpeed, !view.progress.speedText);
    setHidden(els.updateActions, !view.actionsVisible);
    setBtn(els.updateDownload, view.buttons.download, view.buttons.download.label);
    setBtn(els.updateCancel, view.buttons.cancel);
    setBtn(els.updateInstall, view.buttons.install, view.buttons.install.label);
    setBtn(els.updateOpenPortable, view.buttons.portable);
    setBtn(els.updateLater, view.buttons.later);
  }

  /* ---------- 快照 / 事件 ---------- */

  function applySnapshot(raw, fromEvent) {
    if ((raw == null || typeof raw !== 'object') && fromEvent) return;
    const next = normalizeSnapshot(raw);
    snapshot = next;
    if (fromEvent) eventSeq += 1;
    if (!['available', 'cancelled', 'error', 'downloaded'].includes(next.state)) dismissedVersion = '';
    if (next.state !== 'installing') backupConfirmed = false;
    if (fromEvent) actionError = null;
    render();
  }

  function bindBridge() {
    hasDesktop = !!(window.wwDesktop && typeof window.wwDesktop.getAutoUpdate === 'function');
    browserMode = !hasDesktop;
    if (hasDesktop && !bridgeBound && typeof window.wwDesktop.onAutoUpdateStatus === 'function') {
      bridgeBound = true;
      window.wwDesktop.onAutoUpdateStatus(payload => applySnapshot(payload, true));
    }
    if (!langBound && typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      langBound = true;
      document.addEventListener('ww:language-changed', () => render());
    }
  }

  function bridgeFn(name) {
    return window.wwDesktop && typeof window.wwDesktop[name] === 'function'
      ? window.wwDesktop[name].bind(window.wwDesktop) : null;
  }

  function setActionError(error) {
    actionError = error && (error.errorCode || error.error) ? error : null;
    render();
  }

  function failFrom(result, fallbackCode) {
    if (result && result.ok === true) return null;
    const code = result && typeof result.errorCode === 'string' && ERROR_CODES.includes(result.errorCode)
      ? result.errorCode : (fallbackCode || 'network');
    return { errorCode: code, error: result && typeof result.error === 'string' ? result.error : '' };
  }

  /* ---------- 操作 ---------- */

  async function runSimple(kind, fnName, fallbackCode, arg) {
    if (actionBusy) return;
    const fn = bridgeFn(fnName);
    if (!fn) { setActionError({ errorCode: 'unsupported', error: '' }); return; }
    actionError = null;
    actionBusy = kind;
    render();
    try {
      const result = await (arg === undefined ? fn() : fn(arg));
      const failure = failFrom(result, fallbackCode);
      if (failure) setActionError(failure);
    } catch (err) {
      setActionError({ errorCode: fallbackCode, error: err && err.message ? err.message : '' });
    } finally {
      actionBusy = '';
      render();
    }
  }

  function runCheck() {
    if (browserMode || !snapshot.available || snapshot.mode === 'unsupported') return Promise.resolve();
    return runSimple('check', 'checkAutoUpdate', 'network');
  }

  function runDownload() { return runSimple('download', 'downloadAutoUpdate', 'network'); }
  function runCancel() { return runSimple('cancel', 'cancelAutoUpdate', 'busy'); }
  function openOfficial(kind) { return runSimple('open', 'openOfficialRelease', 'network', kind); }

  async function runInstall() {
    if (installBusy || confirmOpen || actionBusy) return;
    if (browserMode || snapshot.mode !== 'installed' || snapshot.state !== 'downloaded' || !snapshot.canInstall) return;
    const fn = bridgeFn('installAutoUpdate');
    if (!fn) { setActionError({ errorCode: 'unsupported', error: '' }); return; }
    const confirm = ctx && typeof ctx.confirmDialog === 'function' ? ctx.confirmDialog
      : (typeof AppShell !== 'undefined' && AppShell && typeof AppShell.confirmDialog === 'function'
        ? AppShell.confirmDialog : null);
    if (!confirm) { setActionError({ errorCode: 'install', error: '' }); return; }
    const version = snapshot.info ? snapshot.info.version : '';
    confirmOpen = true;
    let ok = false;
    try {
      ok = await confirm(
        t('确认重启并更新到 v{version}？\n重启前会先保存当前草稿和队伍轴并完成备份；若保存或备份失败，将不会安装并保留当前版本。\n正在跟练或录制时请先结束操作。',
          { version }),
        { title: t('重启并更新'), okText: t('重启并更新'), cancelText: t('取消') }
      );
    } catch (err) {
      ok = false;
    } finally {
      confirmOpen = false;
    }
    if (!ok || snapshot.state !== 'downloaded' || snapshot.mode !== 'installed' || !snapshot.canInstall) {
      render();
      return;
    }
    actionError = null;
    installBusy = true;
    render();
    try {
      const result = await fn();
      if (result && result.ok === true) {
        backupConfirmed = true;
        actionError = null;
      } else {
        backupConfirmed = false;
        setActionError(failFrom(result, 'install') || { errorCode: 'install', error: '' });
      }
    } catch (err) {
      backupConfirmed = false;
      setActionError({ errorCode: 'install', error: err && err.message ? err.message : '' });
    } finally {
      installBusy = false;
      render();
    }
  }

  function dismissCandidate() {
    if (!snapshot.info) return;
    dismissedVersion = snapshot.info.version;
    actionError = null;
    render();
  }

  async function toggleAuto() {
    const el = ctx && ctx.els ? ctx.els.setAutoUpdate : null;
    if (!el || actionBusy === 'toggle') return;
    const want = !!el.checked;
    const fn = bridgeFn('setAutoUpdate');
    if (!fn) {
      el.checked = !want;
      setActionError({ errorCode: 'unsupported', error: '' });
      return;
    }
    actionError = null;
    actionBusy = 'toggle';
    const seqAtStart = eventSeq;
    render();
    try {
      const result = await fn({ autoEnabled: want });
      if (result && result.ok === true) {
        if (eventSeq === seqAtStart && typeof result === 'object' && 'state' in result && 'mode' in result) {
          applySnapshot(result, false);
        }
        if (ctx.toast) ctx.toast(want ? t('已开启启动时检查更新') : t('已关闭启动时检查更新'));
      } else {
        el.checked = !want;
        setActionError(failFrom(result, 'unsupported') || { errorCode: 'unsupported', error: '' });
      }
    } catch (err) {
      el.checked = !want;
      setActionError({ errorCode: 'unsupported', error: err && err.message ? err.message : '' });
    } finally {
      actionBusy = '';
      render();
    }
  }

  /* ---------- 生命周期 ---------- */

  function init(bridge) {
    ctx = bridge || {};
    bindBridge();
    render();
  }

  async function loadIntoForm() {
    if (!ctx) return;
    dismissedVersion = '';
    actionError = null;
    const seq = ++loadSeq;
    const eventsAtStart = eventSeq;
    bindBridge();
    if (!hasDesktop) {
      snapshot = normalizeSnapshot(null);
      render();
      return;
    }
    try {
      const bridge = window.wwDesktop;
      let raw = await bridge.getAutoUpdate();
      // 兼容旧桥只给出开关状态的情况。仅取本地版本号，不使用旧更新地址。
      if (!raw?.version && typeof bridge.getUpdateConfig === 'function') {
        const config = await bridge.getUpdateConfig().catch(() => null);
        if (config?.version) raw = { ...(raw || { available: false }), version: config.version };
      }
      if (seq !== loadSeq || eventSeq !== eventsAtStart) return;
      snapshot = normalizeSnapshot(raw && typeof raw === 'object' ? raw : { available: false });
      render();
    } catch (err) {
      if (seq !== loadSeq || eventSeq !== eventsAtStart) return;
      setActionError({ errorCode: 'network', error: err && err.message ? err.message : '' });
    }
  }

  function bindEvents() {
    if (!ctx || !ctx.els) return;
    bindBridge();
    const els = ctx.els;
    if (!eventsBound) {
      eventsBound = true;
      if (els.updateCheck) els.updateCheck.addEventListener('click', runCheck);
      if (els.setAutoUpdate) els.setAutoUpdate.addEventListener('change', toggleAuto);
      if (els.updateDownload) els.updateDownload.addEventListener('click', runDownload);
      if (els.updateCancel) els.updateCancel.addEventListener('click', runCancel);
      if (els.updateInstall) els.updateInstall.addEventListener('click', runInstall);
      if (els.updateLater) els.updateLater.addEventListener('click', dismissCandidate);
      if (els.updateOpenRelease) els.updateOpenRelease.addEventListener('click', () => openOfficial('release'));
      if (els.updateOpenPortable) els.updateOpenPortable.addEventListener('click', () => openOfficial('portable'));
    }
    render();
  }

  return {
    init, bindEvents, loadIntoForm, render,
    __internals: {
      normalizeSnapshot, deriveView, statusFor, progressFor, localizeError,
      formatBytes, formatCheckTime, formatReleaseDate
    }
  };
})();
