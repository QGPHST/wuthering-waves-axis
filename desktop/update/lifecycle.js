'use strict';

const { randomUUID } = require('node:crypto');

// 只有当前主窗口可以应答。收到确认之前仅放行存档写入，之后封存全部写入口。
function createUpdateLifecycle({ app, Windows, Settings, backend, guard, isBusy, timeoutMs = 12000 }) {
  let task = null;
  const fail = (errorCode, error) => ({ ok: false, errorCode, error });
  function freeze(value) {
    backend.freezeWrites(value);
    Settings.freezeWrites(value);
  }

  function permits(channel) {
    if (!task) return true;
    if (channel === 'update:prepared' || channel === 'update:auto-get') return true;
    return task.phase === 'saving' && ['update-data:sync', 'update-data:flush'].includes(channel);
  }

  function validWindow(t) {
    const win = Windows.getMainWindow();
    return win && !win.isDestroyed() && win.webContents === t.sender &&
      !t.sender.isDestroyed() && t.sender.mainFrame === t.frame && !t.sender.isLoadingMainFrame();
  }

  function answer(event, payload) {
    const t = task;
    if (!t || !t.resolve || !payload || event.sender !== t.sender || event.senderFrame !== t.frame ||
        !validWindow(t) || payload.id !== t.id || payload.version !== t.version) return false;
    t.resolve(payload.ok === true ? { ok: true } :
      fail(payload.errorCode === 'busy' ? 'busy' : 'save', '未能保存当前编辑内容'));
    t.resolve = null;
    return true;
  }

  function release() {
    const t = task;
    if (!t || t.phase === 'restored') return;
    task = null;
    clearTimeout(t.timer);
    if (t.resolve) t.resolve(fail('save', '保存已取消'));
    freeze(false);
    if (!t.sender.isDestroyed()) t.sender.send('update:resume', t.id);
  }

  async function seal(t) {
    t.phase = 'sealed';
    if (!(await guard.flush()).ok || !backend.flushChecked() || !Settings.flushChecked()) {
      return fail('save', '保存本地数据失败');
    }
    if (task !== t || !validWindow(t)) return fail('save', '窗口已变化');
    if (isBusy()) return fail('busy', '请先结束录制或跟练');
    freeze(true);
    return { ok: true };
  }

  async function prepareInstall({ version }) {
    if (task || isBusy()) return fail('busy', '请先结束录制或跟练');
    const win = Windows.getMainWindow();
    if (!win || win.isDestroyed()) return fail('save', '主窗口不可用');
    const sender = win.webContents;
    const t = { id: randomUUID(), version, phase: 'saving', sender, frame: sender.mainFrame };
    if (!validWindow(t)) return fail('save', '主窗口未就绪');
    task = t;
    try {
      const ack = await new Promise(resolve => {
        t.resolve = resolve;
        t.timer = setTimeout(() => resolve(fail('save', '等待编辑器保存超时')), timeoutMs);
        sender.send('update:prepare', { id: t.id, version });
      });
      clearTimeout(t.timer);
      if (!ack.ok || task !== t) return ack;
      const saved = await seal(t);
      if (!saved.ok) return saved;
      const result = await guard.prepareUpgrade({ toVersion: version });
      if (!result.ok || !result.backup?.verified) return fail('backup', result.error || '备份校验失败');
      if (task !== t || !validWindow(t) || isBusy()) return fail('save', '保存后窗口或跟练状态发生变化');
      t.phase = 'installing';
      return { ok: true };
    } catch (err) {
      return fail(t.phase === 'sealed' ? 'backup' : 'save', err.message);
    } finally {
      if (task === t && t.phase !== 'installing') release();
    }
  }

  // 恢复会替换进程内已缓存的设置和后端库。保持冻结直到重启，避免旧缓存回写。
  async function restore(event, id, options) {
    if (task || isBusy()) return fail('busy', '请先结束录制或跟练');
    const t = { sender: event.sender, frame: event.senderFrame, phase: 'sealed' };
    task = t;
    try {
      const saved = await seal(t);
      if (!saved.ok) return saved;
      const restored = await guard.restoreBackup(id, options);
      if (restored.ok) {
        t.phase = 'restored';
        // 原生入口持有应用进程树与受保护临时目录；禁止 raw exe 自重启。
        // 已恢复资料保持冻结，正常退出后由用户从原可信入口重新启动。
        setImmediate(() => app.quit());
      }
      return restored;
    } catch (err) {
      return fail('backup', err.message);
    } finally {
      if (task === t && t.phase !== 'restored') release();
    }
  }

  return { prepareInstall, answer, release, permits, restore };
}

module.exports = { createUpdateLifecycle };
