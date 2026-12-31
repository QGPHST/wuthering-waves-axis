/* ============================================================
 * 鸣潮可视化排轴器 · 轴文件管理
 *
 * 管理保存在本机（默认 userData/axis-files，可自定义目录）的 .wwaxis 文件:
 *   列出 / 打开文件夹 / 更改目录 / 删除 / 添加(当前轴) / 导入(复制进目录)
 *
 * 纯桌面程序功能: 通过 preload 暴露的 wwDesktop.axisFiles 走原生 IPC。
 * 浏览器模式下降级为提示, 不提供可用操作。
 * ============================================================ */

const AppFiles = (function () {
  'use strict';

  let ctx = null;

  function init(bridge) {
    ctx = bridge;
  }

  function desktop() {
    return !!(window.wwDesktop && window.wwDesktop.axisFiles);
  }

  function renderEmpty(message) {
    ctx.els.filesList.innerHTML = `<div class="empty">${esc(message)}</div>`;
  }

  function formatFileSize(value) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return '—';
    if (value < 1024) return Math.round(value) + ' B';
    const units = ['KB', 'MB', 'GB', 'TB'];
    let num = value / 1024;
    let idx = 0;
    while (num >= 1024 && idx < units.length - 1) { num /= 1024; idx += 1; }
    return num.toFixed(1) + ' ' + units[idx];
  }

  /* ---------- 列表 ---------- */

  async function refresh() {
    const els = ctx.els;
    if (!els.filesList) return;

    if (!desktop()) {
      els.filesHint.textContent = '浏览器模式下不可用：轴文件管理是桌面程序专用功能。';
      renderEmpty('请在桌面程序中打开「轴文件管理」。');
      return;
    }

    try {
      const res = await window.wwDesktop.axisFiles.list();
      if (!res || !res.ok) {
        els.filesHint.textContent = '读取失败：' + ((res && res.error) || '未知错误');
        els.filesList.innerHTML = '';
        return;
      }

      els.filesHint.textContent = `轴文件目录：${res.dir}（共 ${res.files.length} 个文件）`;
      if (els.filesResetDir) els.filesResetDir.hidden = !res.custom;
      els.filesList.innerHTML = '';

      if (!res.files.length) {
        renderEmpty('还没有轴文件。点「保存当前轴到文件夹」或「添加轴文件」。');
        return;
      }

      res.files.forEach(f => {
        const item = document.createElement('div');
        item.className = 'axis-item';

        const size = formatFileSize(f.size);
        const mtime = new Date(f.mtime).toLocaleString('zh-CN', { hour12: false });
        item.innerHTML = `
          <div class="axis-name">${esc(f.fileName)}</div>
          <div class="axis-meta">${size} · ${mtime}</div>
        `;

        const delBtn = document.createElement('button');
        delBtn.className = 'btn ghost danger';
        delBtn.textContent = '删除';
        delBtn.title = '删除这个轴文件';
        delBtn.addEventListener('click', () => deleteFile(f.fileName));
        item.appendChild(delBtn);

        ctx.els.filesList.appendChild(item);
      });
    } catch (err) {
      els.filesHint.textContent = '读取失败：' + err.message;
      els.filesList.innerHTML = '';
    }
  }

  /* ---------- 删除 ---------- */

  async function deleteFile(fileName) {
    if (!desktop()) return;
    const ok = await AppShell.confirmDialog(`删除轴文件「${fileName}」?`, {
      title: '删除轴文件',
      okText: '删除',
      danger: true
    });
    if (!ok) return;
    try {
      const r = await window.wwDesktop.axisFiles.delete(fileName);
      if (r && r.ok) ctx.toast('已删除 ' + fileName);
      else AppShell.alertDialog('删除失败：' + ((r && r.error) || '未知错误'));
      refresh();
    } catch (err) {
      AppShell.alertDialog('删除失败：' + err.message);
    }
  }

  /* ---------- 打开文件夹 ---------- */

  async function openFolder() {
    if (!desktop()) {
      AppShell.alertDialog('浏览器模式下不可用');
      return;
    }
    try {
      const r = await window.wwDesktop.axisFiles.openFolder();
      if (r && !r.ok) AppShell.alertDialog('打开失败：' + (r.error || '未知错误'));
    } catch (err) {
      AppShell.alertDialog('打开失败：' + err.message);
    }
  }

  /* ---------- 更改 / 恢复轴文件目录 ---------- */

  async function chooseDir() {
    if (!desktop()) {
      AppShell.alertDialog('浏览器模式下不可用');
      return;
    }
    try {
      const r = await window.wwDesktop.axisFiles.chooseDir();
      if (!r || r.canceled) return;
      if (!r.ok) {
        AppShell.alertDialog('更改目录失败：' + (r.error || '未知错误'));
        return;
      }
      ctx.toast('轴文件目录已切换到 ' + r.dir);
      refresh();
    } catch (err) {
      AppShell.alertDialog('更改目录失败：' + err.message);
    }
  }

  async function resetDir() {
    if (!desktop()) return;
    const ok = await AppShell.confirmDialog('恢复为默认轴文件目录？已有文件不会移动。', {
      title: '恢复默认目录',
      okText: '恢复'
    });
    if (!ok) return;
    try {
      const r = await window.wwDesktop.axisFiles.resetDir();
      if (!r || !r.ok) {
        AppShell.alertDialog('恢复失败：' + ((r && r.error) || '未知错误'));
        return;
      }
      ctx.toast('已恢复默认轴文件目录');
      refresh();
    } catch (err) {
      AppShell.alertDialog('恢复失败：' + err.message);
    }
  }

  /* ---------- 添加当前轴 ---------- */

  async function addCurrent() {
    if (!desktop()) {
      AppShell.alertDialog('浏览器模式下不可用');
      return;
    }
    if (Timeline.getAllSteps().length === 0) {
      AppShell.alertDialog('当前轴是空的,先排几步吧');
      return;
    }
    if (!ctx.getTeam().length) {
      AppShell.alertDialog('请先选择队伍角色');
      return;
    }

    const axis = ctx.getAxisData();
    if (!axis) return;
    const check = AxisFile.validate(axis, { allowMissing: true });
    if (!check.ok) {
      AppShell.alertDialog('无法保存:\n\n' + check.errors.join('\n'));
      return;
    }

    const text = AxisFile.serialize(axis);
    const name = AxisFile.suggestFileName(axis.name);
    try {
      const r = await window.wwDesktop.axisFiles.add(name, text);
      if (r && r.ok) {
        ctx.toast('已保存轴文件 ' + r.fileName);
        refresh();
      } else {
        AppShell.alertDialog('保存失败：' + ((r && r.error) || '未知错误'));
      }
    } catch (err) {
      AppShell.alertDialog('保存失败：' + err.message);
    }
  }

  /* ---------- 保存当前队伍轴（队伍栏按钮） ---------- */

  async function saveTeamAxis() {
    if (!desktop()) {
      AppShell.alertDialog('浏览器模式下不可用：请用 npm start 启动，或运行打包后的 exe。');
      return;
    }
    const team = ctx.getTeam().filter(Boolean);
    if (!team.length) {
      AppShell.alertDialog('当前队伍是空的，请先选择角色');
      return;
    }
    if (Timeline.getAllSteps().length === 0) {
      AppShell.alertDialog('当前轴是空的，先排几步再保存');
      return;
    }

    const axis = ctx.getAxisData();
    if (!axis) return;
    const check = AxisFile.validate(axis, { allowMissing: true });
    if (!check.ok) {
      AppShell.alertDialog('无法保存:\n\n' + check.errors.join('\n'));
      return;
    }

    const base = AxisFile.suggestFileName(axis.name);
    const fileName = /\.wwaxis$/i.test(base) ? base : base + '.wwaxis';

    let existingFile = null;
    try {
      const res = await window.wwDesktop.axisFiles.list();
      if (res && res.ok) {
        const targetName = String(axis.name || '').trim();
        const hit = res.files.find(f =>
          String(f.fileName).toLowerCase() === fileName.toLowerCase() ||
          (targetName && String(f.name || '').trim() === targetName)
        );
        if (hit) existingFile = hit.fileName;
      }
    } catch (err) { /* 列表失败时直接写入, 由写入结果兜底 */ }

    const exists = !!existingFile;
    if (exists) {
      const ok = await AppShell.confirmDialog(
        `已拥有当前队伍的轴文件「${existingFile}」，是否替换？`,
        { title: '保存队伍轴', okText: '替换' }
      );
      if (!ok) return;
    }

    const writeName = existingFile || fileName;
    try {
      const r = await window.wwDesktop.axisFiles.add(
        writeName,
        AxisFile.serialize(axis),
        { overwrite: exists }
      );
      if (r && r.ok) {
        ctx.toast((exists ? '已替换轴文件 ' : '已保存轴文件 ') + r.fileName);
        refresh();
      } else {
        AppShell.alertDialog('保存失败：' + ((r && r.error) || '未知错误'));
      }
    } catch (err) {
      AppShell.alertDialog('保存失败：' + err.message);
    }
  }

  /* ---------- 导入（复制 .wwaxis 进目录） ---------- */

  async function importFile() {
    if (!desktop()) {
      AppShell.alertDialog('浏览器模式下不可用');
      return;
    }
    try {
      const r = await window.wwDesktop.axisFiles.importFile();
      if (!r || r.canceled) return;
      if (!r.ok) {
        AppShell.alertDialog('添加失败：' + (r.error || '未知错误'));
        return;
      }
      ctx.toast('已添加轴文件 ' + r.fileName);
      refresh();
    } catch (err) {
      AppShell.alertDialog('添加失败：' + err.message);
    }
  }

  /* ---------- 事件 ---------- */

  function bindEvents() {
    const els = ctx.els;

    // 队伍栏「保存队伍轴」：按队伍名生成 .wwaxis，重名时确认替换
    if (els.btnSaveTeamAxis) els.btnSaveTeamAxis.addEventListener('click', saveTeamAxis);

    if (!els.filesAddCurrent) return;

    els.filesAddCurrent.addEventListener('click', addCurrent);
    els.filesImport.addEventListener('click', importFile);
    els.filesOpenFolder.addEventListener('click', openFolder);
    els.filesRefresh.addEventListener('click', refresh);
    if (els.filesChooseDir) els.filesChooseDir.addEventListener('click', chooseDir);
    if (els.filesResetDir) els.filesResetDir.addEventListener('click', resetDir);
  }

  return {
    init,
    bindEvents,
    refresh,
    formatFileSize,
    addCurrent,
    saveTeamAxis,
    importFile,
    openFolder,
    chooseDir,
    resetDir
  };
})();
