/* ============================================================
 * IPC 分组 · 悬浮窗快捷键
 *   hotkey:get      读取单个动作的快捷键（不传 action 默认 play）
 *   hotkey:get-all  读取播放 / 锁定两个动作 + 默认值
 *   hotkey:set      修改并立即尝试注册, 失败 / 撞键时回滚并返回错误
 * ============================================================ */

module.exports = function registerHotkeyIpc(ctx) {
  const { ipcMain, Settings, Hotkey, sendToOverlay } = ctx;

  ipcMain.handle('hotkey:get', (_event, action) => Object.assign(
    { ok: true },
    Hotkey.get(action)
  ));

  ipcMain.handle('hotkey:get-all', () => Object.assign({ ok: true }, Hotkey.getAll()));

  ipcMain.handle('hotkey:set', (_event, payload) => {
    // 兼容旧调用 hotkey:set('F7')，新调用传 { action, value }
    const data = payload && typeof payload === 'object'
      ? payload
      : { action: 'play', value: payload };
    const action = Hotkey.ACTIONS.includes(data.action) ? data.action : 'play';

    const result = Hotkey.update(action, data.value);
    if (!result.ok) return result;

    const state = Hotkey.get(action);
    Settings.patch({ hotkey: { [action]: state.hotkey } });
    // 悬浮窗打开时实时更新播放按钮提示里的按键名
    sendToOverlay('overlay:hotkey-config', {
      action,
      hotkey: state.hotkey,
      label: state.label
    });
    return {
      ok: true,
      action,
      hotkey: state.hotkey,
      label: state.label,
      active: state.active,
      defaultHotkey: state.defaultHotkey
    };
  });
};
