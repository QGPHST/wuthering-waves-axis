/* ============================================================
 * 鸣潮可视化排轴器 · 操作录制入口（主窗口）
 *
 * 流程:
 *   工作区「记录操作」→ 确认当前配队并选择起始角色
 *   → 主进程打开悬浮窗并启动只读监听
 *   → 玩家在游戏中操作，悬浮窗实时显示当前角色与最近步骤
 *   → 停止后主窗口用录到的步骤生成轴，并进入工作区继续完善
 *
 * 依赖: window.wwDesktop（recordStart / recordStop / onRecordDone）、
 *       Timeline（判断当前轴是否为空）、AppShell 弹窗与 Toast
 * ============================================================ */

const AppRecorder = (function () {
  'use strict';

  let ctx = null;
  let startSlot = 0;
  let running = false;

  function desktopApi() {
    return window.wwDesktop && typeof window.wwDesktop.recordStart === 'function'
      ? window.wwDesktop
      : null;
  }

  /* ---------- 弹窗 ---------- */

  function renderTeam() {
    const box = ctx.els.recordTeam;
    if (!box) return;

    const team = ctx.getTeam().slice(0, 3);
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

    // 空号位不能作为起始角色
    const buttons = ctx.els.recordStartMode
      ? ctx.els.recordStartMode.querySelectorAll('[data-slot]')
      : [];
    buttons.forEach(btn => {
      const slot = Number(btn.dataset.slot);
      btn.disabled = slot > 0 && !team[slot - 1];
    });
  }

  function selectSlot(slot) {
    startSlot = Number.isInteger(slot) ? slot : 0;
    const buttons = ctx.els.recordStartMode
      ? ctx.els.recordStartMode.querySelectorAll('[data-slot]')
      : [];
    buttons.forEach(btn => {
      btn.classList.toggle('active', Number(btn.dataset.slot) === startSlot);
    });
  }

  function open() {
    if (!desktopApi()) {
      ctx.alertDialog('操作录制只在桌面程序中可用\n\n请用 npm start 启动，或运行打包后的 exe。');
      return;
    }
    refreshStatus();
    const team = ctx.getTeam().filter(Boolean);
    if (!team.length) {
      ctx.alertDialog('当前队伍是空的\n\n先在左侧选择角色（最多 3 人），再开始记录。');
      return;
    }
    renderTeam();
    selectSlot(0);
    ctx.openModal(ctx.els.modalRecord);
  }

  function close() {
    ctx.closeModal(ctx.els.modalRecord);
  }

  /* ---------- 录制 ---------- */

  function setRecording(value) {
    running = !!value;
    const btn = ctx.els.aeRecord;
    if (!btn) return;
    btn.classList.toggle('recording', running);
    btn.innerHTML = `<span class="ui-ico" data-ui="${running ? 'pause' : 'target'}"></span>${running ? '停止记录' : '记录操作'}`;
    btn.title = running
      ? '停止记录并生成轴（也可按 F9 或点击悬浮窗停止）'
      : '打开悬浮窗记录游戏中的按键（支持键鼠与手柄）并生成轴';
  }

  async function start() {
    const api = desktopApi();
    if (!api) {
      ctx.alertDialog('操作录制只在桌面程序中可用\n\n请用 npm start 启动，或运行打包后的 exe。');
      return;
    }

    const team = ctx.getTeam().slice(0, 3);
    if (!team.filter(Boolean).length) {
      ctx.alertDialog('当前队伍是空的，请先选择角色');
      return;
    }

    if (Timeline.getAllSteps().length) {
      const ok = await ctx.confirmDialog('开始记录会替换当前轴（启动轴 + 循环轴），继续？', {
        title: '记录操作',
        okText: '开始记录'
      });
      if (!ok) return;
    }

    close();
    // 主窗口退到后面，录制期间以悬浮窗为准
    if (typeof ctx.closeEditor === 'function') ctx.closeEditor();

    const button = ctx.els.recordStart;
    if (button) button.disabled = true;
    let result = null;
    try {
      result = await api.recordStart({ team, startSlot });
    } catch (err) {
      result = { ok: false, error: err.message };
    } finally {
      if (button) button.disabled = false;
    }

    if (!result || result.ok !== true) {
      ctx.alertDialog('开始记录失败：' + ((result && result.error) || '未知错误'));
      return;
    }

    setRecording(true);
    ctx.toast(startSlot
      ? `已开始记录：从 ${startSlot} 号位角色开始；F9 或悬浮窗「停止记录」结束`
      : '已开始记录：先按键鼠 1 / 2 / 3 或手柄切人键选择起始角色；F9 或悬浮窗「停止记录」结束');
  }

  async function stop() {
    const api = desktopApi();
    if (!api) return;
    try {
      const result = await api.recordStop();
      // 会话已经结束（例如悬浮窗被关闭）时同步回未录制状态
      if (!result || result.ok !== true) setRecording(false);
    } catch (err) {
      ctx.toast('停止记录失败: ' + err.message);
      setRecording(false);
    }
  }

  function onDone(result) {
    setRecording(false);
    if (!result || !Array.isArray(result.steps) || !result.steps.length) {
      ctx.toast('没有记录到操作：请确认游戏窗口在前台，且按了对应按键');
      return;
    }
    ctx.applyRecordedSteps(result.steps);
    ctx.toast(`已生成 ${result.steps.length} 步：可在工作区继续调整，右键步骤可「从该步拆分」`);
  }

  // 悬浮窗被关闭 / 取消录制时主窗口收不到 record:done，用状态查询兜底
  function refreshStatus() {
    if (!window.wwDesktop || typeof window.wwDesktop.getRecordStatus !== 'function') return;
    window.wwDesktop.getRecordStatus()
      .then(status => setRecording(!!(status && status.recording)))
      .catch(() => { /* 浏览器模式忽略 */ });
  }

  /* ---------- 事件 ---------- */

  function bind() {
    const els = ctx.els;

    if (els.aeRecord) {
      els.aeRecord.addEventListener('click', () => {
        if (running) stop();
        else open();
      });
    }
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
  }

  function init(bridge) {
    ctx = bridge;
    bind();

    if (window.wwDesktop && typeof window.wwDesktop.onRecordDone === 'function') {
      window.wwDesktop.onRecordDone(result => onDone(result));
    }
    refreshStatus();
    window.addEventListener('focus', refreshStatus);
  }

  return { init, open, onDone, isRunning: () => running };
})();
