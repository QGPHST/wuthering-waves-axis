/* ============================================================
 * 鸣潮可视化排轴器 · .wwteam 队伍导入 / 导出
 *
 * 导出: 当前全部队伍写进单个文件（最多 30 只）
 * 导入: 同名编成有变化时保留带轴原队，名额不足时跳过冲突；未知角色提示后跳过
 * ============================================================ */

const AppTeamFile = (function () {
  'use strict';

  let ctx = null;

  function init(bridge) {
    ctx = bridge;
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

  async function exportTeams() {
    const data = typeof AppTeams !== 'undefined' && AppTeams.exportData
      ? AppTeams.exportData()
      : { teams: [] };
    if (!data.teams.length) {
      ctx.toast('还没有保存过队伍，先在队伍编成里保存一个');
      return false;
    }

    const file = TeamFile.create(data.teams);
    const text = TeamFile.serialize(file);
    const fileName = TeamFile.suggestFileName();

    if (window.wwDesktop && typeof window.wwDesktop.saveTextFile === 'function') {
      const res = await window.wwDesktop.saveTextFile(fileName, text, {
        extension: 'wwteam',
        filterName: 'WWAxis 队伍文件',
        title: '导出队伍'
      });
      if (!res || res.canceled) return false;
      if (!res.ok) {
        ctx.toast('导出失败: ' + (res.error || '未知错误'));
        return false;
      }
      ctx.toast(`已导出 ${file.teams.length} 只队伍`);
      return true;
    }

    if (download(text, fileName)) {
      ctx.toast(`已导出 ${file.teams.length} 只队伍`);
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
      input.accept = '.wwteam,.json';
      input.addEventListener('change', () => {
        resolve(input.files && input.files[0] ? input.files[0] : null);
      });
      input.click();
    });
  }

  async function importTeams() {
    let text = '';

    if (window.wwDesktop && typeof window.wwDesktop.openTextFile === 'function') {
      const res = await window.wwDesktop.openTextFile({
        extension: 'wwteam',
        filterName: 'WWAxis 队伍文件',
        title: '导入队伍'
      });
      if (!res || res.canceled) return false;
      if (!res.ok) {
        ctx.toast('读取失败: ' + (res.error || '未知错误'));
        return false;
      }
      text = res.text;
    } else {
      const file = await pickInBrowser();
      if (!file) return false;
      text = await readFile(file);
    }

    const parsed = TeamFile.parse(text);
    if (!parsed.ok) {
      if (typeof AppShell !== 'undefined') {
        AppShell.alertDialog('队伍文件不合法：\n\n' + parsed.errors.join('\n'));
      }
      return false;
    }

    let result;
    try {
      result = AppTeams.importData(parsed.teams, 'merge');
    } catch (err) {
      const message = '导入失败：' + ((err && err.message) || '队伍保存失败');
      ctx.toast(message);
      if (typeof AppShell !== 'undefined') AppShell.alertDialog(message);
      return false;
    }
    const lines = [
      `导入完成：新增 ${result.added} 只，覆盖 ${result.replaced} 只。`,
      parsed.warnings.length ? '提示：\n' + parsed.warnings.join('\n') : '',
      result.warnings.length ? result.warnings.join('\n') : ''
    ].filter(Boolean);

    ctx.toast(`队伍导入：+${result.added} / 覆盖 ${result.replaced}`);
    if (typeof AppShell !== 'undefined') AppShell.alertDialog(lines.join('\n\n'));
    return true;
  }

  function bindEvents() {
    const els = ctx.els;
    if (els.teamExport) els.teamExport.addEventListener('click', exportTeams);
    if (els.teamImport) els.teamImport.addEventListener('click', importTeams);
  }

  return { init, bindEvents, exportTeams, importTeams };
})();
