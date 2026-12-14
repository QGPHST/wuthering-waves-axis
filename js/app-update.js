/* ============================================================
 * 鸣潮可视化排轴器 · 版本检查（设置页「版本检查」分区）
 *
 * 职责:
 *   读取主进程更新配置 → 回填清单地址 / 版本号
 *   手动检查更新 → 结果提示 + 打开下载页
 *   后台检查到新版本时记录下载地址（noteUpdateAvailable）
 *
 * 依赖: window.wwDesktop（getUpdateConfig / setUpdateConfig / checkUpdate / openUpdateUrl）
 * 注入: app-settings.js 通过 init(bridge) 提供 els / toast
 * ============================================================ */

const AppUpdate = (function () {
  'use strict';

  let ctx = null;

  let downloadUrl = '';
  let busy = false;
  let envUrl = '';
  let autoStatus = null;
  let autoBound = false;

  function init(bridge) {
    ctx = bridge;
  }

  /* ---------- 自动更新状态 ---------- */

  function renderAutoStatus(payload) {
    const els = ctx.els;
    if (!els.updateAutoStatus) return;
    const status = payload || autoStatus || {};
    if (payload) autoStatus = payload;

    const available = status.available !== false;
    // 开发模式（未打包）无法真正更新，开关保持禁用
    const canAuto = available && status.packaged !== false;
    if (els.setAutoUpdate) {
      els.setAutoUpdate.checked = status.enabled === true;
      els.setAutoUpdate.disabled = !canAuto;
    }

    let text = '';
    switch (status.state) {
      case 'checking':
        text = '正在检查自动更新…';
        break;
      case 'available':
        text = '发现新版本 v' + ((status.info && status.info.version) || '?') +
          '，点「下载并安装」开始下载。';
        break;
      case 'progress':
        text = '正在下载更新：' + ((status.progress && status.progress.percent) || 0) + '%';
        break;
      case 'downloaded':
        text = '新版本已下载，点「重启安装」完成更新。';
        break;
      case 'none':
        text = '已是最新版本。';
        break;
      case 'error':
        text = '自动更新失败：' + (status.error || '未知错误');
        break;
      case 'off':
        text = '自动更新已关闭（默认）。开启后可自动检查并下载新版本。';
        break;
      case 'unavailable':
        text = '未安装 electron-updater：自动更新不可用，仍可手动检查并打开下载页。';
        break;
      default:
        text = status.enabled
          ? '自动更新已开启：启动后会自动检查新版本。'
          : '自动更新默认关闭，开启后启动时自动检查。';
        break;
    }
    if (!available) {
      text = '当前构建未包含 electron-updater，自动更新不可用；手动下载入口仍然可用。';
    } else if (status.packaged === false) {
      text = '开发模式（npm start）不检查自动更新；打包安装版（npm run dist）后可用。';
    }
    if (status.smartScreenTip) {
      text += '\n' + status.smartScreenTip;
    }
    els.updateAutoStatus.textContent = text;

    if (els.updateAutoDownload) {
      els.updateAutoDownload.hidden = !(available && status.state === 'available');
    }
    if (els.updateAutoInstall) {
      els.updateAutoInstall.hidden = !(available && status.state === 'downloaded');
    }
  }

  /* ---------- 状态渲染 ---------- */

  function setStatus(text) {
    if (ctx.els.updateStatus) ctx.els.updateStatus.textContent = text;
  }

  function setDownload(url) {
    downloadUrl = url || '';
    if (ctx.els.updateOpen) ctx.els.updateOpen.hidden = !downloadUrl;
  }

  function formatCheckTime(ts) {
    if (!ts) return '';
    try {
      return new Date(ts).toLocaleString('zh-CN', { hour12: false });
    } catch {
      return '';
    }
  }

  // 主进程后台检查到新版本时调用（页面没打开也要记住下载地址）
  function noteUpdateAvailable(result) {
    if (!result || !result.hasUpdate) return;
    setDownload(result.url);
    setStatus('发现新版本 v' + result.latest + '（当前 v' + result.current + '）。' +
      (result.notes ? '更新内容：' + result.notes : ''));
  }

  function applyCheckResult(result) {
    if (!result || !result.ok) {
      setDownload('');
      setStatus('检查失败：' + ((result && result.error) || '未知错误'));
      return;
    }
    if (result.hasUpdate) {
      setDownload(result.url);
      setStatus('发现新版本 v' + result.latest + '（当前 v' + result.current + '）。' +
        (result.notes ? '更新内容：' + result.notes : '') +
        (result.url ? '' : '清单未提供下载地址。'));
    } else {
      setDownload('');
      setStatus('已是最新版本（v' + result.current + '）。');
    }
  }

  /* ---------- 表单 ---------- */

  async function loadIntoForm() {
    const els = ctx.els;
    const desktop = !!window.wwDesktop && typeof window.wwDesktop.getUpdateConfig === 'function';

    if (!desktop) {
      if (els.aboutVersion) els.aboutVersion.textContent = '浏览器模式';
      if (els.updateUrl) els.updateUrl.disabled = true;
      if (els.updateCheck) els.updateCheck.disabled = true;
      setDownload('');
      setStatus('版本检查只在桌面程序中可用。');
      return;
    }

    try {
      const info = await window.wwDesktop.getUpdateConfig();
      if (els.aboutVersion) els.aboutVersion.textContent = 'v' + info.version;
      if (els.updateUrl) els.updateUrl.value = info.manifestUrl || '';
      envUrl = info.envUrl || '';
      if (info.auto) renderAutoStatus(info.auto);

      // 启动时后台已发现新版本: 保留「发现新版本」提示, 不被当前清单信息覆盖
      if (downloadUrl) return;

      if (info.effectiveUrl) {
        const time = formatCheckTime(info.lastCheckAt);
        setStatus('当前清单：' + info.effectiveUrl +
          (info.envUrl ? '（环境变量 WWAXIS_UPDATE_URL 优先）' : '') +
          (time ? ' · 上次检查：' + time : '') + '。');
      } else {
        setStatus('尚未配置更新清单地址，填好后点「检查更新」。');
      }
    } catch (err) {
      console.warn('[update] 读取更新配置失败:', err);
      setStatus('读取更新配置失败：' + err.message);
    }
  }

  async function runManualCheck() {
    const els = ctx.els;
    if (busy || !window.wwDesktop) return;

    const input = (els.updateUrl.value || '').trim();
    if (!input && !envUrl) {
      setStatus('先填写更新清单地址（http/https），再点「检查更新」。');
      return;
    }

    busy = true;
    els.updateCheck.disabled = true;
    setStatus('正在检查…');

    try {
      // 先保存, 让下次启动的后台检查沿用同一份地址（仅环境变量时不写配置）
      if (input) {
        const saved = await window.wwDesktop.setUpdateConfig({ manifestUrl: input });
        if (!saved.ok) {
          setStatus(saved.error || '更新清单地址无效');
          setDownload('');
          return;
        }
        els.updateUrl.value = saved.manifestUrl || '';
      }

      const result = await window.wwDesktop.checkUpdate(els.updateUrl.value);
      applyCheckResult(result);
      if (result && result.ok && result.hasUpdate) ctx.toast('发现新版本 v' + result.latest);
    } catch (err) {
      setStatus('检查失败：' + err.message);
    } finally {
      busy = false;
      els.updateCheck.disabled = false;
    }
  }

  /* ---------- 事件 ---------- */

  function bindEvents() {
    const els = ctx.els;
    if (!els.updateCheck) return;

    // 自动更新（electron-updater 可选，默认关）
    if (!autoBound && window.wwDesktop && typeof window.wwDesktop.onAutoUpdateStatus === 'function') {
      autoBound = true;
      window.wwDesktop.onAutoUpdateStatus(payload => renderAutoStatus(payload));
    }

    if (els.setAutoUpdate) {
      els.setAutoUpdate.addEventListener('change', async () => {
        if (!window.wwDesktop || typeof window.wwDesktop.setAutoUpdate !== 'function') {
          els.setAutoUpdate.checked = false;
          ctx.toast('仅桌面程序可开启自动更新');
          return;
        }
        try {
          const status = await window.wwDesktop.setAutoUpdate({
            autoEnabled: els.setAutoUpdate.checked
          });
          renderAutoStatus(status);
          ctx.toast(status.enabled ? '已开启自动更新' : '已关闭自动更新');
        } catch (err) {
          ctx.toast('设置失败: ' + err.message);
        }
      });
    }

    if (els.updateAutoDownload) {
      els.updateAutoDownload.addEventListener('click', async () => {
        if (!window.wwDesktop || typeof window.wwDesktop.downloadAutoUpdate !== 'function') return;
        try {
          const res = await window.wwDesktop.downloadAutoUpdate();
          if (!res || !res.ok) ctx.toast((res && res.error) || '下载失败');
        } catch (err) {
          ctx.toast('下载失败: ' + err.message);
        }
      });
    }

    if (els.updateAutoInstall) {
      els.updateAutoInstall.addEventListener('click', async () => {
        if (!window.wwDesktop || typeof window.wwDesktop.installAutoUpdate !== 'function') return;
        const ok = await AppShell.confirmDialog('立即重启并安装新版本？未保存的轴请先保存。', {
          title: '重启安装',
          okText: '重启安装'
        });
        if (!ok) return;
        await window.wwDesktop.installAutoUpdate();
      });
    }

    els.updateCheck.addEventListener('click', runManualCheck);

    els.updateUrl.addEventListener('change', async () => {
      if (!window.wwDesktop || typeof window.wwDesktop.setUpdateConfig !== 'function') return;
      try {
        const saved = await window.wwDesktop.setUpdateConfig({
          manifestUrl: (els.updateUrl.value || '').trim()
        });
        if (!saved.ok) {
          setDownload('');
          setStatus(saved.error || '更新清单地址无效');
          ctx.toast(saved.error || '更新清单地址无效');
          return;
        }
        els.updateUrl.value = saved.manifestUrl || '';
        setDownload('');
        setStatus(saved.effectiveUrl
          ? '更新清单已保存：' + saved.effectiveUrl
          : '已清空更新清单地址（不再检查更新）。');
      } catch (err) {
        ctx.toast('保存更新配置失败: ' + err.message);
      }
    });

    els.updateOpen.addEventListener('click', async () => {
      if (!downloadUrl) return;
      if (!window.wwDesktop || typeof window.wwDesktop.openUpdateUrl !== 'function') return;
      try {
        const res = await window.wwDesktop.openUpdateUrl(downloadUrl);
        if (!res || !res.ok) ctx.toast((res && res.error) || '打开下载页失败');
      } catch (err) {
        ctx.toast('打开下载页失败: ' + err.message);
      }
    });
  }

  return {
    init,
    bindEvents,
    loadIntoForm,
    noteUpdateAvailable,
    runManualCheck,
    renderAutoStatus
  };
})();
