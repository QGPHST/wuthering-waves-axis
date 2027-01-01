/* 应用更新与存档保护的主窗口入口。 */
const AppUpdateData = (() => {
  const el = id => document.getElementById(id);
  const t = key => I18n.t(key);
  let frozen = null;
  let saving;
  let working = false;
  let pendingUpgrade = false;

  function busy() {
    return AppRecorder.isRunning() || !!document.querySelector('.app.pr-playing');
  }

  function freeze(id) {
    frozen = id;
    document.body.inert = true;
  }

  function resume(id) {
    if (id && frozen === id) {
      document.body.inert = false;
      frozen = null;
    }
  }

  async function persist() {
    if (UpdateData.getStatus().state !== 'ready' || !saving()) return false;
    const result = await UpdateData.flush();
    return result.ok === true && !result.skipped && !UpdateData.getStatus().pending;
  }

  async function prepare({ id, version }) {
    const answer = { id, version, ok: false, errorCode: 'busy' };
    if (!frozen && !working && !busy()) {
      freeze(id);
      answer.errorCode = 'save';
      try { answer.ok = await persist(); } catch (err) { answer.ok = false; }
    }
    try {
      const accepted = await window.wwDesktop.answerUpdate(answer);
      if (accepted !== true || !answer.ok) resume(id);
    } catch (err) { resume(id); }
  }

  function status() {
    const info = UpdateData.getStatus();
    const conflict = info.state === 'conflict';
    el('archive-origin').hidden = el('archive-stable').hidden = !conflict;
    el('archive-create').disabled = info.state !== 'ready';
    el('archive-release').hidden = !pendingUpgrade && info.state === 'ready';
    const messages = {
      ready: '升级前自动备份，保留最近三份成功备份。',
      conflict: '本地数据存在冲突。双方副本已保留，请选择要继续使用的数据。',
      migration_pending: '旧数据尚未迁移。请释放 3789 端口后重新启动，或恢复备份。'
    };
    const message = pendingUpgrade && info.state === 'ready' ? '上次升级未确认，请检查版本和备份。'
      : messages[info.state] || '存档暂不可用，已暂停同步。请检查磁盘或恢复备份。';
    el('archive-status').textContent = t(message);
  }

  async function run(action) {
    if (working || frozen) return;
    working = true;
    try { await action(); }
    catch (err) { AppShell.toast(t('存档操作失败，请检查磁盘和备份。')); }
    finally { working = false; }
  }

  async function restore(id) {
    if (busy()) return AppShell.toast(t('请先结束录制或跟练'));
    if (!await AppShell.confirmDialog(t('恢复将覆盖同名数据并退出程序。恢复前会创建安全备份，退出后请从原安装启动入口或原便携程序重新打开，确定继续？'))) return;
    if (!(await UpdateData.verifyBackup(id)).ok) return AppShell.toast(t('备份校验失败，已取消恢复。'));
    if (UpdateData.getStatus().state === 'ready' && !await persist()) throw new Error('save');
    let restored = false;
    try {
      freeze('restore');
      let result = await UpdateData.restoreBackup(id);
      if (result.errorCode === 'external_confirmation_required') {
        resume('restore');
        if (!await AppShell.confirmDialog(t('将覆盖自定义轴目录下的同名文件，确认恢复？'))) return;
        freeze('restore');
        result = await UpdateData.restoreBackup(id, { confirmExternal: true });
      }
      if (!result.ok) {
        if (result.errorCode === 'rollback_failed') {
          resume('restore');
          return AppShell.alertDialog(t('恢复和回滚均失败。请暂停编辑并保留回滚目录。') + '\n' + result.rollbackDir);
        }
        throw new Error(result.errorCode);
      }
      restored = true;
    } finally { if (!restored) resume('restore'); }
  }

  async function list() {
    const entries = await UpdateData.listBackups();
    if (!Array.isArray(entries)) throw new Error('list');
    const panel = el('archive-list');
    panel.replaceChildren();
    if (!entries.length) panel.textContent = t('暂无升级备份');
    for (const item of entries) {
      const row = document.createElement('div');
      row.className = 'settings-actions';
      const label = document.createElement('span');
      label.textContent = item.valid ? new Date(item.createdAt).toLocaleString() + ' · v' + item.sourceVersion : t('备份不可用');
      row.append(label);
      for (const [name, action] of [
        ['校验备份', async () => AppShell.toast(t((await UpdateData.verifyBackup(item.id)).ok ? '备份校验通过' : '备份校验失败，已取消恢复。'))],
        ['恢复并退出', () => restore(item.id)]
      ]) {
        const button = document.createElement('button');
        button.className = 'btn';
        button.type = 'button';
        button.disabled = !item.valid;
        button.textContent = t(name);
        button.onclick = () => run(action);
        row.append(button);
      }
      panel.append(row);
    }
  }

  async function resolve(choice) {
    const label = choice === 'origin' ? '保留当前窗口数据' : '使用稳定存档';
    if (!await AppShell.confirmDialog(t(label) + ' · ' + t('确认后将重新载入工作区。'))) return;
    if (!(await UpdateData.resolveConflict(choice)).ok) throw new Error('conflict');
    freeze('reload');
    window.location.reload();
  }

  async function init(save) {
    if (!UpdateData.getStatus().bridged) return;
    saving = save;
    const desktop = window.wwDesktop;
    desktop.onPrepareUpdate(prepare);
    desktop.onResumeUpdate(resume);
    el('update-data-panel').hidden = false;
    el('archive-origin').onclick = () => run(() => resolve('origin'));
    el('archive-stable').onclick = () => run(() => resolve('archive'));
    el('archive-refresh').onclick = () => run(list);
    el('archive-release').onclick = () => desktop.openOfficialRelease('release');
    el('archive-create').onclick = () => run(async () => {
      if (busy() || !await persist()) throw new Error('save');
      const result = await UpdateData.createBackup();
      if (!result.ok) throw new Error('backup');
      await list();
      AppShell.toast(t(result.warnings?.length ? '部分文件未备份，请检查目录权限。' : '已创建本地备份'));
    });
    UpdateData.subscribe(status);
    document.addEventListener('ww:language-changed', () => {
      status();
      if (el('archive-list').hasChildNodes()) run(list);
    });
    if (UpdateData.getStatus().state === 'ready') {
      const result = await UpdateData.confirmStartup();
      pendingUpgrade = !result.ok;
    }
    status();
    if (pendingUpgrade || UpdateData.getStatus().state !== 'ready') {
      AppShell.toast(el('archive-status').textContent + ' ' + t('请前往设置 → 数据。'));
    }
  }
  return { init, isFrozen: () => frozen !== null };
})();
