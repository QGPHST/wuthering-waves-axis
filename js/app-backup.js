/* ============================================================
 * 鸣潮可视化排轴器 · 设置备份 / 恢复
 *
 * 导出: 悬浮窗设置 + 主题 + 键位 + 播放行为 + 队伍 + 语言
 * 导入: 校验后逐项应用，队伍按名称合并（同名覆盖 / 新名追加）
 *
 * 文件读写: 桌面程序走 file:save-text / file:open-text；
 * 浏览器模式用 Blob 下载 + 隐藏 input 兜底。
 * ============================================================ */

const AppBackup = (function () {
  'use strict';

  let ctx = null;

  function init(bridge) {
    ctx = bridge;
  }

  function setStatus(text) {
    const el = ctx && ctx.els ? ctx.els.backupStatus : null;
    if (el) el.textContent = text;
  }

  async function collect() {
    const desktop = !!window.wwDesktop;
    const keymap = desktop && window.wwDesktop.getKeymap ? await window.wwDesktop.getKeymap() : null;
    const play = desktop && window.wwDesktop.getPlayOptions ? await window.wwDesktop.getPlayOptions() : null;
    const overlay = desktop && window.wwDesktop.getOverlaySettings
      ? await window.wwDesktop.getOverlaySettings()
      : null;

    return SettingsBackup.create({
      app: { language: I18n.getLang() },
      theme: typeof Theme !== 'undefined' ? Theme.get() : null,
      keymap,
      play,
      overlay,
      teams: typeof AppTeams !== 'undefined' && AppTeams.exportData ? AppTeams.exportData().teams : []
    });
  }

  function download(text, fileName) {
    try {
      const blob = new Blob([text], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return true;
    } catch (err) {
      ctx.toast('导出失败: ' + err.message);
      return false;
    }
  }

  async function exportBackup() {
    const data = await collect();
    const text = SettingsBackup.serialize(data);
    const fileName = SettingsBackup.suggestFileName();

    if (window.wwDesktop && typeof window.wwDesktop.saveTextFile === 'function') {
      const res = await window.wwDesktop.saveTextFile(fileName, text, {
        extension: 'json',
        filterName: 'WWAxis 设置备份',
        title: '导出设置备份'
      });
      if (!res || res.canceled) return false;
      if (!res.ok) {
        ctx.toast('导出失败: ' + (res.error || '未知错误'));
        return false;
      }
      setStatus('已导出备份：' + res.filePath);
      ctx.toast('设置备份已导出');
      return true;
    }

    if (download(text, fileName)) {
      setStatus('已导出备份（浏览器下载）');
      ctx.toast('设置备份已导出');
      return true;
    }
    return false;
  }

  function readFile(file) {
    return new Promise((resolve, reject) => {
      if (file && typeof file.text === 'function') {
        file.text().then(resolve, reject);
        return;
      }
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('文件读取失败'));
      reader.readAsText(file);
    });
  }

  function pickInBrowser() {
    return new Promise(resolve => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.json,.wwsettings';
      input.addEventListener('change', () => {
        resolve(input.files && input.files[0] ? input.files[0] : null);
      });
      input.addEventListener('cancel', () => resolve(null));
      input.click();
    });
  }

  async function applyData(data) {
    const applied = [];
    const warnings = [];
    const desktop = window.wwDesktop || null;
    const prevLanguage = I18n.getLang();
    const prevTheme = typeof Theme !== 'undefined' ? Theme.get() : null;
    const wantsKeymap = !!(desktop && desktop.setKeymap && data.keymap && Object.keys(data.keymap).length);
    const wantsPlay = !!(desktop && desktop.setPlayOptions && data.play && Object.keys(data.play).length);
    const wantsOverlay = !!(desktop && desktop.saveOverlaySettings &&
      data.overlay && Object.keys(data.overlay).length);
    let prevKeymap = null;
    let prevPlay = null;
    let prevOverlay = null;

    const snapshot = async fn => {
      try { return fn ? await fn() : null; } catch (err) { return null; }
    };
    const teamSnapshot = typeof AppTeams !== 'undefined' && AppTeams.captureStoreSnapshot
      ? AppTeams.captureStoreSnapshot()
      : null;
    let teamTouched = false;
    if (wantsKeymap) prevKeymap = await snapshot(desktop.getKeymap && (() => desktop.getKeymap()));
    if (wantsPlay) prevPlay = await snapshot(desktop.getPlayOptions && (() => desktop.getPlayOptions()));
    if (wantsOverlay) {
      prevOverlay = await snapshot(desktop.getOverlaySettings && (() => desktop.getOverlaySettings()));
    }

    const rollback = async () => {
      if (teamTouched && teamSnapshot && typeof AppTeams !== 'undefined' &&
        AppTeams.restoreStoreSnapshot) {
        try { AppTeams.restoreStoreSnapshot(teamSnapshot); } catch (err) { /* 忽略回滚错误 */ }
      }
      if (applied.includes('语言')) {
        try { I18n.setLang(prevLanguage); } catch (err) { /* 忽略回滚错误 */ }
      }
      if (applied.includes('主题') && prevTheme && typeof Theme !== 'undefined') {
        try {
          Theme.save(prevTheme);
          if (typeof AppSettings !== 'undefined' && AppSettings.renderThemeForm) {
            AppSettings.renderThemeForm();
          }
        } catch (err) { /* 忽略回滚错误 */ }
      }
      if (applied.includes('键位') && prevKeymap && desktop) {
        try { await desktop.setKeymap(prevKeymap); } catch (err) { /* 忽略回滚错误 */ }
      }
      if (applied.includes('播放行为') && prevPlay && desktop) {
        try { await desktop.setPlayOptions(prevPlay); } catch (err) { /* 忽略回滚错误 */ }
      }
      if (applied.includes('悬浮窗') && prevOverlay && desktop) {
        try { await desktop.saveOverlaySettings(prevOverlay); } catch (err) { /* 忽略回滚错误 */ }
      }
    };
    const checkSaved = (res, label) => {
      if (res === false || (res && res.ok === false)) {
        throw new Error((res && res.error) || (label + '保存失败'));
      }
    };

    try {
      if (data.app && data.app.language) {
        I18n.setLang(data.app.language);
        applied.push('语言');
      }

      if (data.theme && Object.keys(data.theme).length && typeof Theme !== 'undefined') {
        Theme.save(data.theme);
        if (typeof AppSettings !== 'undefined' && AppSettings.renderThemeForm) {
          AppSettings.renderThemeForm();
        }
        applied.push('主题');
      }

      if (wantsKeymap) {
        checkSaved(await desktop.setKeymap(data.keymap), '键位');
        applied.push('键位');
      }
      if (wantsPlay) {
        checkSaved(await desktop.setPlayOptions(data.play), '播放行为');
        applied.push('播放行为');
      }
      if (wantsOverlay) {
        checkSaved(await desktop.saveOverlaySettings(data.overlay), '悬浮窗');
        applied.push('悬浮窗');
      }

      if (Array.isArray(data.teams) && data.teams.length && typeof AppTeams !== 'undefined' &&
        AppTeams.importData) {
        teamTouched = true;
        const result = AppTeams.importData(data.teams, 'merge');
        if (!result || !Number.isFinite(result.added)) throw new Error('队伍导入失败');
        if (Array.isArray(result.warnings) && result.warnings.length) {
          warnings.push(...result.warnings.map(String));
        }
        applied.push(`队伍 +${result.added} / 覆盖 ${result.replaced}`);
      }

      return { applied, warnings };
    } catch (err) {
      await rollback();
      throw err;
    }
  }

  async function importBackup() {
    try {
    let text = '';
    let fileName = '';

    if (window.wwDesktop && typeof window.wwDesktop.openTextFile === 'function') {
      const res = await window.wwDesktop.openTextFile({
        extension: 'json',
        filterName: 'WWAxis 设置备份',
        title: '导入设置备份'
      });
      if (!res || res.canceled) return false;
      if (!res.ok) {
        ctx.toast('读取失败: ' + (res.error || '未知错误'));
        return false;
      }
      text = res.text;
      fileName = res.fileName || '';
    } else {
      const file = await pickInBrowser();
      if (!file) return false;
      text = await readFile(file);
      fileName = file.name || '';
    }

    const parsed = SettingsBackup.parse(text);
    if (!parsed.ok) {
      ctx.toast('备份文件不合法');
      if (typeof AppShell !== 'undefined') {
        AppShell.alertDialog('导入失败：\n\n' + parsed.errors.join('\n'));
      }
      return false;
    }

    const result = await applyData(parsed.data);
    const applied = (result && result.applied) || [];
    const warnings = (result && result.warnings) || [];
    const message = `已恢复备份${fileName ? '（' + fileName + '）' : ''}：` +
      (applied.length ? applied.join(' · ') : '没有可应用的设置') +
      (warnings.length ? ' / 提示：' + warnings.join(' / ') : '');
    setStatus(message);
    ctx.toast('设置备份已恢复');
    if (typeof AppShell !== 'undefined') AppShell.alertDialog(message);
    return true;
    } catch (err) {
      const message = '恢复失败：' + ((err && err.message) || '未知错误');
      setStatus(message);
      ctx.toast(message);
      if (typeof AppShell !== 'undefined') {
        AppShell.alertDialog('导入失败：' + ((err && err.message) || '未知错误'));
      }
      return false;
    }
  }

  function bindEvents() {
    const els = ctx.els;
    if (els.backupExport) els.backupExport.addEventListener('click', exportBackup);
    if (els.backupImport) els.backupImport.addEventListener('click', importBackup);
  }

  return { init, bindEvents, exportBackup, importBackup, collect, applyData };
})();
