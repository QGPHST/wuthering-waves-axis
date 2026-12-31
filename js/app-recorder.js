/* ============================================================
 * 鸣潮可视化排轴器 · 操作录制入口（主窗口）
 *
 * 流程:
 *   工作区「记录操作」→ 核对当前配队并选择起始角色
 *   → 主进程 record:prepare 打开「录制准备」悬浮窗（不启动录制）
 *   → 用户在悬浮窗调整位置 / 大小 / 起始角色后点击「开始录制」
 *   → 3-2-1 倒计时结束才正式记录；F9 或悬浮窗停止后生成轴
 *   → 主窗口用录到的步骤生成轴，并进入工作区继续完善
 *
 * 依赖: window.wwDesktop（recordPrepare / recordStop / onRecordState /
 *       onRecordDone）、Timeline、AppShell 弹窗与 Toast
 * ============================================================ */

const AppRecorder = (function () {
  'use strict';

  let ctx = null;
  let startSlot = 0;
  let phase = 'idle';
  let latestStatus = null;
  let statusQuery = 0;
  let busy = false;
  // 本轮录制目标：文档 / 编辑版本 / 队伍 / 会话令牌，防止覆盖录制期间切换或修改后的轴
  let recordTarget = null;
  let lastPreparedSessionId = null;
  let gameInputEdited = false;
  let recovery = null;
  let ready = false;
  let prepareEpoch = 0;
  let statePushes = 0;
  let openRequest = null;
  function recoverPending() {
    ready = true;
    return recovery?.check();
  }

  function desktopApi() {
    return window.wwDesktop && typeof window.wwDesktop.recordPrepare === 'function'
      ? window.wwDesktop
      : null;
  }

  function tr(key, params) {
    if (typeof I18n !== 'undefined' && I18n && typeof I18n.t === 'function') {
      return I18n.t(key, params);
    }
    return key;
  }

  function currentTeam() {
    const raw = typeof ctx.getTeam === 'function' ? ctx.getTeam() : [];
    return [0, 1, 2].map(i => (typeof raw[i] === 'string' && raw[i] ? raw[i] : null));
  }

  function sameTeam(a, b) {
    if (!Array.isArray(a) || !Array.isArray(b)) return false;
    return [0, 1, 2].every(i => (a[i] || null) === (b[i] || null));
  }

  function defaultSlot(team) {
    const index = Array.isArray(team) ? team.findIndex(Boolean) : -1;
    return index >= 0 ? index + 1 : 0;
  }

  function timelineDocumentId() {
    return typeof Timeline !== 'undefined' && typeof Timeline.getDocumentId === 'function'
      ? Timeline.getDocumentId() : 0;
  }

  function timelineRevision() {
    return typeof Timeline !== 'undefined' && typeof Timeline.getRevision === 'function'
      ? Timeline.getRevision() : 0;
  }

  function clearRecordTarget() {
    recordTarget = null;
  }

  function resolveDoneSessionId(result) {
    if (!result || typeof result !== 'object') return null;
    if (Number.isSafeInteger(result.sessionId) && result.sessionId > 0) return result.sessionId;
    return null;
  }

  /* ---------- 弹窗 ---------- */

  function syncSlotButtons() {
    const buttons = ctx.els.recordStartMode
      ? ctx.els.recordStartMode.querySelectorAll('[data-slot]')
      : [];
    buttons.forEach(btn => {
      btn.classList.toggle('active', Number(btn.dataset.slot) === startSlot);
    });
  }

  function renderTeam() {
    const box = ctx.els.recordTeam;
    if (!box) return;

    const team = currentTeam();
    box.innerHTML = '';
    for (let i = 0; i < 3; i += 1) {
      const id = team[i];
      const char = id && typeof getChar === 'function' ? getChar(id) : null;
      const item = document.createElement('div');
      item.className = 'record-team-slot' + (char ? '' : ' empty');
      if (char) {
        const color = (typeof ELEMENT_COLOR !== 'undefined' && ELEMENT_COLOR[char.element]) || '';
        item.style.borderColor = color ? color + '66' : '';
        item.innerHTML = `<b>${i + 1}</b><img src="${esc(getAvatarPath(char.id))}" alt="" data-img-fallback="remove"><span>${esc(char.name)}</span>`;
      } else {
        item.innerHTML = `<b>${i + 1}</b><span>空号位</span>`;
      }
      box.appendChild(item);
    }

    const buttons = ctx.els.recordStartMode
      ? ctx.els.recordStartMode.querySelectorAll('[data-slot]')
      : [];
    buttons.forEach(btn => {
      const slot = Number(btn.dataset.slot);
      btn.disabled = slot > 0 && !team[slot - 1];
    });
    if (startSlot > 0 && !team[startSlot - 1]) startSlot = defaultSlot(team);
    syncSlotButtons();
  }

  function selectSlot(slot) {
    const team = currentTeam();
    const next = Number.isInteger(slot) ? slot : 0;
    if (next > 0 && !team[next - 1]) return;
    startSlot = next;
    syncSlotButtons();
  }

  function statusLineText(status) {
    if (!status || !status.phase || status.phase === 'idle') return '';
    if (status.phase === 'preparing') {
      return tr('录制准备中：请调整好位置和大小后，在悬浮窗中点击「开始录制」。');
    }
    if (status.phase === 'countdown') {
      return tr('即将开始：倒计时结束后才会记录操作，可在悬浮窗中取消。');
    }
    if (status.phase === 'recording' || status.phase === 'stopping') {
      return tr('正在录制：请在悬浮窗点击「停止并生成轴」或按 F9。');
    }
    return '';
  }

  function updateModalStatus() {
    const el = ctx && ctx.els ? ctx.els.recordStatus : null;
    if (!el) return;
    const text = statusLineText(latestStatus);
    if (!text) {
      el.hidden = true;
      el.textContent = '';
      return;
    }
    let suffix = '';
    if (latestStatus && Array.isArray(latestStatus.team) &&
        latestStatus.team.some(Boolean) && !sameTeam(latestStatus.team, currentTeam())) {
      suffix = tr('（当前队伍已变化，本次录制结果不会写入当前轴）');
    }
    el.hidden = false;
    el.textContent = text + suffix;
  }

  function changedTargetReason(target) {
    if (!sameTeam(target.team, currentTeam())) return tr('录制期间队伍已切换，录制结果未写入当前轴');
    if (timelineDocumentId() !== target.documentId) return tr('录制期间当前轴已切换，录制结果未写入新轴');
    if (timelineRevision() !== target.revision) return tr('录制期间当前轴已被修改，录制结果未覆盖当前轴');
    return '';
  }

  async function open() {
    if (openRequest) return;
    const request = {};
    openRequest = request;
    const identity = ctx.getSaveIdentity?.();
    try {
      await openChecked(() => openRequest === request && ctx.getSaveIdentity?.() === identity);
    } finally {
      if (openRequest === request) openRequest = null;
    }
  }

  async function openChecked(current) {
    if (!desktopApi()) {
      ctx.alertDialog('操作录制只在桌面程序中可用\n\n请用 npm start 启动，或运行打包后的 exe。');
      return;
    }
    if (recovery && await recovery.check(true)) return;
    if (!current()) return;
    let status = null;
    try {
      if (typeof window.wwDesktop.getRecordStatus === 'function') {
        status = await window.wwDesktop.getRecordStatus();
      }
    } catch (err) { /* 状态查询失败按空闲处理 */ }
    if (!current()) return;
    const team = currentTeam();
    if (!team.some(Boolean)) {
      ctx.alertDialog('当前队伍是空的\n\n先在左侧选择角色（最多 3 人），再开始记录。');
      return;
    }
    applyStatus(status);
    const option = ctx.els.recordGameInput;
    if (option) {
      const selectable = desktopApi().supportsGameInput && status?.gameInputSelectable !== false;
      option.parentElement.hidden = !selectable;
      option.disabled = !selectable || phase !== 'idle';
      option.checked = selectable && (phase === 'preparing' ? !!status?.gameInput :
        !!status?.gameInputDefault);
      gameInputEdited = false;
    }
    if (phase === 'preparing' && status && Number.isInteger(status.startSlot) &&
        (status.startSlot === 0 || team[status.startSlot - 1])) {
      startSlot = status.startSlot;
    } else if (startSlot > 0 && !team[startSlot - 1]) {
      startSlot = defaultSlot(team);
    } else if (!status || !status.phase || status.phase === 'idle') {
      startSlot = defaultSlot(team);
    }
    renderTeam();
    updateModalStatus();
    ctx.openModal(ctx.els.modalRecord);
  }

  function close() {
    openRequest = null;
    ctx.closeModal(ctx.els.modalRecord);
  }

  /* ---------- 状态与按钮 ---------- */

  function applyStatus(status) {
    if (!status || typeof status !== 'object') {
      setPhase('idle');
      return;
    }
    const next = ['idle', 'preparing', 'countdown', 'recording', 'stopping'].includes(status.phase)
      ? status.phase
      : (status.recording ? 'recording' : 'idle');
    // 正常停止时 record:done 先于 idle 到达；若直接进入 idle，说明本轮取消 / 关闭 / 失败清理。
    if (next === 'idle') {
      clearRecordTarget();
      prepareEpoch++;
    }
    latestStatus = next === 'idle' ? null : status;
    if (next === 'preparing' && Number.isInteger(status.startSlot)) {
      const team = currentTeam();
      if (status.startSlot === 0 || team[status.startSlot - 1]) {
        startSlot = status.startSlot;
        if (ctx.els && ctx.els.recordStartMode) syncSlotButtons();
      }
    }
    setPhase(next);
    updateModalStatus();
  }

  function setPhase(next) {
    phase = next;
    const btn = ctx.els.aeRecord;
    if (!btn) return;
    const recording = next === 'recording' || next === 'stopping';
    const preparing = next === 'preparing';
    const counting = next === 'countdown';
    btn.classList.toggle('recording', recording);
    btn.classList.toggle('preparing', preparing || counting);
    if (recording) {
      btn.innerHTML = '<span class="ui-ico" data-ui="pause"></span>停止记录';
      btn.title = '停止记录并生成轴（也可按 F9 或点击悬浮窗停止）';
    } else if (counting) {
      btn.innerHTML = '<span class="ui-ico" data-ui="pause"></span>即将开始';
      btn.title = '倒计时结束后自动开始录制；可在悬浮窗中取消';
    } else if (preparing) {
      btn.innerHTML = '<span class="ui-ico" data-ui="target"></span>录制准备中';
      btn.title = '录制悬浮窗已打开：可调整位置和大小，在悬浮窗中点击「开始录制」';
    } else {
      btn.innerHTML = '<span class="ui-ico" data-ui="target"></span>记录操作';
      btn.title = '打开悬浮窗记录游戏中的按键（支持键鼠与手柄）并生成轴';
    }
  }

  /* ---------- 录制 ---------- */

  async function start() {
    const api = desktopApi();
    if (!api) {
      ctx.alertDialog('操作录制只在桌面程序中可用\n\n请用 npm start 启动，或运行打包后的 exe。');
      return;
    }
    if (busy) return;

    const team = currentTeam();
    if (!team.some(Boolean)) {
      ctx.alertDialog('当前队伍是空的，请先选择角色');
      return;
    }
    if (phase !== 'idle') {
      close();
      ctx.toast(tr('录制流程已在进行中，请在悬浮窗中操作'));
      return;
    }
    if (startSlot > 0 && !team[startSlot - 1]) startSlot = defaultSlot(team);

    const identity = ctx.getSaveIdentity?.();
    if (Timeline.getAllSteps().length) {
      const ok = await ctx.confirmDialog(
        tr('录制完成后会替换当前轴（启动轴 + 循环轴）；仅打开准备窗口或取消不会修改当前轴。继续？'),
        { title: tr('录制操作'), okText: tr('打开录制悬浮窗') }
      );
      if (!ok) return;
    }

    if (identity !== ctx.getSaveIdentity?.() || phase !== 'idle' || busy) {
      ctx.toast('录制目标已变化，请重新确认');
      return;
    }
    close();
    // 主窗口退到后面，录制期间以悬浮窗为准
    if (typeof ctx.closeEditor === 'function') ctx.closeEditor();

    // 用户确认后立即记录本轮目标的文档 / 编辑版本 / 队伍，防止录制期间切换或修改后被静默覆盖
    const targetSnapshot = {
      documentId: timelineDocumentId(),
      revision: timelineRevision(),
      team: team.slice(), identity,
      token: recovery ? crypto.randomUUID() : null
    };

    const pushesBeforePrepare = statePushes;
    const button = ctx.els.recordStart;
    if (button) button.disabled = true;
    busy = true;
    let result = null;
    try {
      const option = ctx.els.recordGameInput;
      const useSavedDefault = !option || !api.supportsGameInput || option.disabled || !gameInputEdited;
      const request = { team, startSlot };
      if (recovery) {
        const { token, documentId, revision } = targetSnapshot;
        request.target = { token, documentId, revision };
      }
      result = await api.recordPrepare(useSavedDefault ? request :
        { ...request, gameInput: option.checked, saveGameInput: true });
    } catch (err) {
      result = { ok: false, error: err.message };
    } finally {
      busy = false;
      if (button) button.disabled = false;
    }

    if (!result || result.ok !== true) {
      clearRecordTarget();
      ctx.alertDialog(tr('打开录制悬浮窗失败：') + ((result && result.error) || '未知错误'));
      refreshStatus();
      return;
    }

    const sessionId = Number.isFinite(result.sessionId)
      ? result.sessionId
      : (result.status && Number.isFinite(result.status.sessionId) ? result.status.sessionId : null);
    recordTarget = Object.assign({ sessionId }, targetSnapshot);
    lastPreparedSessionId = sessionId;
    recovery?.arm(recordTarget);
    if (statePushes === pushesBeforePrepare) applyStatus(result.status || result);
    if (recovery) void recovery.check();
    if (phase !== 'preparing') return;
    ctx.toast(tr('录制悬浮窗已打开，请调整好位置和大小后，在悬浮窗中点击开始录制。'));
  }

  function reopenPrepare() {
    const api = desktopApi();
    if (!api || busy) return;
    const epoch = ++prepareEpoch;
    const status = latestStatus;
    const team = status && Array.isArray(status.team) && status.team.some(Boolean)
      ? status.team
      : currentTeam();
    const slot = status && Number.isInteger(status.startSlot) ? status.startSlot : startSlot;
    Promise.resolve(api.recordPrepare({ team, sessionId: status?.sessionId, startSlot: slot, gameInput: !!status?.gameInput }))
      .then(res => {
        if (epoch !== prepareEpoch || phase !== 'preparing' ||
            latestStatus?.sessionId !== status?.sessionId) return;
        if (res && res.ok) {
          if (res.status) applyStatus(res.status);
          ctx.toast(tr('录制悬浮窗已显示：请调整位置和大小后在悬浮窗中点击「开始录制」'));
        } else {
          ctx.toast(tr('显示录制悬浮窗失败：') + ((res && res.error) || '未知错误'));
        }
      })
      .catch(err => ctx.toast(tr('显示录制悬浮窗失败：') + err.message));
  }

  async function stop() {
    const api = window.wwDesktop;
    if (!api || typeof api.recordStop !== 'function') return;
    try {
      const result = await api.recordStop(latestStatus?.sessionId);
      if (!result || result.ok !== true) {
        ctx.toast((result && result.error) || '停止记录失败');
        refreshStatus();
      }
    } catch (err) {
      ctx.toast('停止记录失败: ' + err.message);
      refreshStatus();
    }
  }

  function onDone(result) {
    if (recovery && (result?.recoveryId || result?.steps?.length)) {
      openRequest = null;
      if (!busy) recovery.check();
      return;
    }
    const doneSessionId = resolveDoneSessionId(result);
    if (!recordTarget && doneSessionId !== null && doneSessionId === lastPreparedSessionId) {
      // R8-D2：状态查询/推送的 idle 可能早于 record:done 到达并清空 recordTarget；
      // 对同一准备会话的完成结果仍需正常收尾（尤其是空录制提示），不能被静默丢弃。
      clearRecordTarget();
      lastPreparedSessionId = null;
      latestStatus = null;
      setPhase('idle');
      updateModalStatus();
      if (!result || !Array.isArray(result.steps) || !result.steps.length) {
        ctx.toast('没有记录到操作：请确认游戏窗口在前台，且按了对应按键');
      }
      return;
    }
    if (!recordTarget || doneSessionId === null || recordTarget.sessionId !== doneSessionId) return;
    const target = recordTarget;
    lastPreparedSessionId = null;
    clearRecordTarget();
    latestStatus = null;
    setPhase('idle');
    updateModalStatus();
    if (!result || !Array.isArray(result.steps) || !result.steps.length) {
      ctx.toast('没有记录到操作：请确认游戏窗口在前台，且按了对应按键');
      return;
    }
    if (Array.isArray(result.team) && result.team.some(Boolean) &&
        !sameTeam(result.team, currentTeam())) {
      ctx.toast(tr('录制期间队伍已切换，录制结果未写入当前轴'));
      return;
    }
    if (target) {
      if (Array.isArray(target.team) && target.team.some(Boolean) &&
          !sameTeam(target.team, currentTeam())) {
        ctx.toast(tr('录制期间队伍已切换，录制结果未写入当前轴'));
        return;
      }
      if (timelineDocumentId() !== target.documentId) {
        ctx.toast(tr('录制期间当前轴已切换，录制结果未写入新轴'));
        return;
      }
      if (timelineRevision() !== target.revision) {
        ctx.toast(tr('录制期间当前轴已被修改，录制结果未覆盖当前轴'));
        return;
      }
    }
    ctx.applyRecordedSteps(result.steps);
    ctx.toast(`已生成 ${result.steps.length} 步：可在工作区继续调整，右键步骤可「从该步拆分」`);
  }

  // 悬浮窗被关闭 / 取消录制主窗口收不到 record:done，用状态查询兜底
  function refreshStatus() {
    if (!window.wwDesktop || typeof window.wwDesktop.getRecordStatus !== 'function') return;
    const before = latestStatus;
    const query = ++statusQuery;
    window.wwDesktop.getRecordStatus()
      .then(status => {
        // 旧接口依赖有序推送。支持恢复副本时，idle 查询也可触发结果核对。
        if (query !== statusQuery || before !== latestStatus || (!recovery && recordTarget && status?.phase === 'idle')) return;
        applyStatus(status);
        if (recovery && ready && !busy && status?.phase === 'idle') recovery.check();
      })
      .catch(() => { /* 浏览器模式忽略 */ });
  }

  /* ---------- 事件 ---------- */

  function onRecordButton() {
    if (phase === 'recording' || phase === 'stopping') {
      stop();
      return;
    }
    if (phase === 'countdown') {
      ctx.toast(tr('即将开始录制，请在悬浮窗中取消或等待倒计时结束'));
      return;
    }
    if (phase === 'preparing') {
      reopenPrepare();
      return;
    }
    open();
  }

  function bind() {
    const els = ctx.els;

    if (els.aeRecord) els.aeRecord.addEventListener('click', onRecordButton);
    if (els.recordClose) els.recordClose.addEventListener('click', close);
    if (els.recordCancel) els.recordCancel.addEventListener('click', close);
    if (els.modalRecord) {
      els.modalRecord.addEventListener('click', (e) => {
        if (e.target === els.modalRecord) close();
      });
    }
    if (els.recordStartMode) {
      els.recordStartMode.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-slot]');
        if (!btn || btn.disabled) return;
        selectSlot(Number(btn.dataset.slot));
      });
    }
    if (els.recordStart) els.recordStart.addEventListener('click', start);
    if (els.recordGameInput) els.recordGameInput.addEventListener('change', () => { gameInputEdited = true; });
  }

  function init(bridge) {
    ctx = bridge;
    bind();
    if (typeof window.wwDesktop?.getRecordRecovery === 'function') {
      recovery = AppRecordRecovery.create(ctx, window.wwDesktop, changedTargetReason);
      window.addEventListener('focus', () => {
        if (ready && !busy) recovery.check();
      });
    }

    if (window.wwDesktop && typeof window.wwDesktop.onRecordDone === 'function') {
      window.wwDesktop.onRecordDone(result => onDone(result));
    }
    if (window.wwDesktop && typeof window.wwDesktop.onRecordState === 'function') {
      window.wwDesktop.onRecordState(status => {
        statePushes++;
        if (phase !== 'idle' || status?.phase !== 'idle') openRequest = null;
        applyStatus(status);
        if (ready && !busy && status?.phase === 'idle') recovery?.check();
      });
    }
    refreshStatus();
    window.addEventListener('focus', refreshStatus);
  }

  return {
    init, open, onDone, recoverPending,
    isRunning: () => phase !== 'idle',
    getPhase: () => phase
  };
})();
