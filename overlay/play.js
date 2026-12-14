/* ============================================================
 * 鸣潮可视化排轴器 · 悬浮窗播放控制
 *
 * 从 overlay.js 拆出（1.1.1 结构收敛）:
 *   - 顶栏阶段 / 进度 / 播放按钮状态
 *   - 本地双段预览播放（浏览器直接打开时）
 *   - 主进程状态机桥接（overlayAPI.control / onState / onProgress）
 *   - 底部状态条（倒计时 / 等待按键 / 按错 / 阶段切换）
 * ============================================================ */

const OverlayPlay = (function () {
  'use strict';

  const {
    els, state, hasAPI, clamp, counts, stepsOf, firstPhase, phaseLabel,
    domIndex, ACTION_KEY
  } = OverlayCore;

  let playTimer = null;
  let statusTimer = null;
  let audioCtx = null;

  /* ---------- 步骤提示音（本地合成, 不联网） ---------- */

  function playCue() {
    if (!state.sound) return;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      audioCtx = audioCtx || new Ctx();
      if (audioCtx.state === 'suspended') audioCtx.resume();

      const now = audioCtx.currentTime;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(880, now);
      gain.gain.setValueAtTime(Math.max(0.0001, state.soundVolume * 0.22), now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.09);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(now);
      osc.stop(now + 0.1);
    } catch (err) {
      // 音频不可用（无输出设备 / 自动播放限制）时静默降级
    }
  }

  /* ---------- 轴长对比 ---------- */

  function durationOf(step) {
    return step && Number.isFinite(step.duration) ? step.duration : 0;
  }

  // 已用时间: 循环段播放时包含前面整段启动轴
  function usedSeconds(phase, index) {
    let total = 0;
    if (phase !== 'startup') stepsOf('startup').forEach(s => { total += durationOf(s); });
    const list = stepsOf(phase);
    for (let i = 0; i < list.length && i <= index; i += 1) total += durationOf(list[i]);
    return total;
  }

  function fullAxisSeconds() {
    const sum = list => list.reduce((acc, s) => acc + durationOf(s), 0);
    return sum(stepsOf('startup')) + sum(stepsOf('loop'));
  }

  // 目标轴长: 优先使用设置值, 未设置时用整轴实际时长
  function lengthLabel(phase, index) {
    const used = usedSeconds(phase, index);
    const configured = OverlayCore.targetLength();
    const total = Math.max(configured, fullAxisSeconds());
    return {
      used,
      total,
      over: used > total + 0.05,
      text: `已用 ${used.toFixed(1)}s / ${total.toFixed(1)}s`
    };
  }

  /* ---------- 顶栏 ---------- */

  function currentPhase() {
    const phase = hasAPI ? state.runtimePhase : state.localPhase;
    return phase === 'startup' || phase === 'loop' ? phase : firstPhase();
  }

  function currentIndex() {
    return hasAPI ? state.runtimeIndex : state.localIndex;
  }

  function updateChrome() {
    if (!els.phaseChip || !els.phaseProgress) return;

    const st = state.runtimeState || (hasAPI ? 'idle' : (state.playing ? 'running' : 'idle'));
    const phase = currentPhase();
    const list = stepsOf(phase);
    const total = list.length;
    const index = currentIndex();

    let chipText = '待机';
    let chipPhase = 'idle';
    if (!hasAPI) {
      chipText = state.playing ? '预览播放' : '预览';
      chipPhase = phase;
    } else if (st === 'finished') {
      chipText = '完成';
      chipPhase = 'finished';
    } else if (st !== 'idle') {
      chipText = phase === 'startup' ? '启动 ×1' : '循环 ↻';
      chipPhase = phase;
    }

    els.phaseChip.textContent = chipText;
    els.phaseChip.dataset.phase = chipPhase;
    els.phaseProgress.textContent = total ? `${Math.min(index + 1, total)} / ${total}` : '';
    els.root.dataset.phase = chipPhase;
  }

  function updatePlayButton() {
    if (!els.btnPlay) return;

    const apply = (text, icon) => {
      const label = els.btnPlay.querySelector('#play-label');
      const ico = els.btnPlay.querySelector('#play-ico');
      if (label) label.textContent = text;
      else els.btnPlay.textContent = text;
      if (ico && icon) ico.dataset.ico = icon;
    };

    if (hasAPI) {
      const st = state.runtimeState || 'idle';
      const text = st === 'armed' ? '取消'
        : st === 'running' ? '暂停'
          : st === 'paused' ? '继续'
            : st === 'finished' ? '重播'
              : '开始';
      const icon = st === 'running' || st === 'armed' ? 'pause'
        : st === 'finished' ? 'loop' : 'play';
      apply(text, icon);
      els.btnPlay.classList.toggle('playing', st === 'running' || st === 'armed');
      return;
    }

    apply(state.playing ? '暂停' : '开始', state.playing ? 'pause' : 'play');
    els.btnPlay.classList.toggle('playing', state.playing);
  }

  function updateLoopButton() {
    if (!els.btnLoop) return;
    const label = els.btnLoop.querySelector('#loop-label');
    if (label) label.textContent = state.loop ? '循环开' : '循环关';
    else els.btnLoop.textContent = state.loop ? '循环开' : '循环关';
    els.btnLoop.classList.toggle('on', state.loop);
  }

  /* ---------- 本地双段播放（浏览器预览） ---------- */

  function stepDuration(phase, index) {
    const step = stepsOf(phase)[index];
    const value = step && Number.isFinite(step.duration) ? step.duration : 1.2;
    return clamp(value, 0.3, 10);
  }

  function localAdvance() {
    const c = counts();
    const list = stepsOf(state.localPhase);

    if (state.localIndex + 1 < list.length) {
      state.localIndex += 1;
      OverlayPointer.alignTo(domIndex(state.localPhase, state.localIndex), true);
      return true;
    }

    // 启动轴结束 → 进入循环轴（只发生一次）
    if (state.localPhase === 'startup' && c.loop > 0) {
      state.localPhase = 'loop';
      state.localIndex = 0;
      OverlayPointer.alignTo(domIndex('loop', 0), true);
      flashStatus('✓ 启动轴完成 · 进入循环轴', 'phase', 1600);
      return true;
    }

    // 循环轴结束 → 循环开关决定是否重开
    if (state.localPhase === 'loop' && state.loop) {
      state.localIndex = 0;
      OverlayPointer.alignTo(domIndex('loop', 0), false);
      return true;
    }

    state.playing = false;
    updatePlayButton();
    updateChrome();
    updateStatusPill();
    return false;
  }

  function scheduleNext() {
    clearTimeout(playTimer);
    if (!state.playing) return;

    const total = stepsOf(state.localPhase).length;
    if (!total) {
      state.playing = false;
      updatePlayButton();
      return;
    }

    playTimer = setTimeout(() => {
      if (!state.playing) return;
      if (localAdvance()) scheduleNext();
    }, Math.round(stepDuration(state.localPhase, state.localIndex) * 1000));
  }

  function startPlayback() {
    if (!counts().startup && !counts().loop) return;

    const c = counts();
    const atEnd = state.localPhase === 'loop' &&
      state.localIndex >= Math.max(0, c.loop - 1);

    if (!state.playing && (atEnd && !state.loop || state.localIndex < 0)) {
      state.localPhase = firstPhase();
      state.localIndex = 0;
      OverlayPointer.alignTo(domIndex(state.localPhase, 0), false);
    }

    state.playing = true;
    updatePlayButton();
    updateChrome();
    updateStatusPill();
    scheduleNext();
  }

  function pausePlayback() {
    state.playing = false;
    clearTimeout(playTimer);
    updatePlayButton();
    updateChrome();
    updateStatusPill();
  }

  function localMove(delta) {
    const c = counts();
    if (!c.startup && !c.loop) return;

    let phase = state.localPhase;
    let list = stepsOf(phase);
    let target = state.localIndex + delta;
    let loopRestart = false;

    if (target >= list.length) {
      if (phase === 'startup' && c.loop) {
        phase = 'loop';
        list = stepsOf('loop');
        target = 0;
      } else if (phase === 'loop' && delta > 0) {
        // 循环轴最后一步手动下一步 = 回到第 1 步
        target = 0;
        loopRestart = true;
      } else {
        target = list.length - 1;
      }
    } else if (target < 0) {
      if (phase === 'loop' && c.startup) {
        phase = 'startup';
        list = stepsOf('startup');
        target = list.length - 1;
      } else {
        target = 0;
      }
    }

    if (!list.length) return;
    state.localPhase = phase;
    state.localIndex = clamp(target, 0, list.length - 1);
    OverlayPointer.alignTo(domIndex(phase, state.localIndex), true);
    updateChrome();
    if (loopRestart) flashStatus('↻ 循环轴 · 回到第 1 步', 'phase', 900);
  }

  function togglePlayback() {
    if (hasAPI) {
      const st = state.runtimeState || 'idle';
      if (st === 'armed' || st === 'running') control('pause');
      else if (st === 'paused') control('resume');
      else control('start');
      return;
    }

    if (state.playing) pausePlayback();
    else startPlayback();
  }

  /* ---------- 主进程状态机桥接 ---------- */

  function control(action, value) {
    if (!hasAPI || typeof window.overlayAPI.control !== 'function') {
      return Promise.resolve(null);
    }
    return Promise.resolve(window.overlayAPI.control(action, value)).catch(err => {
      console.warn('[overlay] 控制指令失败:', err && err.message);
      return null;
    });
  }

  function isInputMode() {
    return !!(state.monitor && state.monitor.active && state.monitor.mode === 'input');
  }

  // 步骤提示: 优先用状态机快照（与当前步严格对应）, 浏览器预览时回退轴数据
  function currentStepHint() {
    if (state.runtimeStep) {
      return typeof state.runtimeStep.hint === 'string' ? state.runtimeStep.hint : '';
    }
    const step = stepsOf(state.runtimePhase)[state.runtimeIndex];
    return step && typeof step.hint === 'string' ? step.hint : '';
  }

  function setStatus(text, tone) {
    if (!els.playStatus) return;
    els.playStatus.textContent = text || '';
    els.playStatus.dataset.tone = tone || 'info';
    els.playStatus.classList.add('show');
  }

  function flashStatus(text, tone, ms = 1200) {
    clearTimeout(statusTimer);
    setStatus(text, tone);
    els.playStatus.classList.remove('flash');
    void els.playStatus.offsetWidth;
    els.playStatus.classList.add('flash');
    statusTimer = setTimeout(updateStatusPill, ms);
  }

  function updateStatusPill() {
    if (!state.axis || (!counts().startup && !counts().loop)) {
      setStatus('', 'info');
      return;
    }

    const phase = currentPhase();
    const label = phaseLabel(phase);

    if (!hasAPI) {
      if (state.playing) {
        setStatus(`▶ ${label} · 预览播放`, phase === 'startup' ? 'timed' : 'running');
      } else {
        setStatus(`已就绪 · 从${label}开始`, 'paused');
      }
      return;
    }

    const st = state.runtimeState || 'idle';

    if (st === 'armed') {
      setStatus(`⏱ ${state.countdown || 3} 秒后开始 · ${label}`, 'armed');
      return;
    }
    if (st === 'paused') {
      setStatus(`⏸ 已暂停 · ${label}`, 'paused');
      return;
    }
    if (st === 'finished') {
      setStatus('✓ 播放结束 · 点「重播」从启动轴再来一次', 'finished');
      return;
    }
    if (st === 'running') {
      const length = lengthLabel(phase, currentIndex());
      const tone = length.over ? 'warn' : 'running';
      if (isInputMode()) {
        // 循环末步注释: 不需要按键, 展示完自动回到第 1 步
        if (OverlayPointer.isTerminalWrap()) {
          setStatus(`${label} · 循环结束，即将回到第 1 步 · ${length.text}`, tone);
          return;
        }
        const key = OverlayPointer.expectedStepLabel();
        const hint = currentStepHint();
        const tail = hint || '只读监听';
        setStatus(key
          ? `${label} · 等待 ${key} · ${tail} · ${length.text}`
          : `${label} · 等待输入 · ${tail} · ${length.text}`, tone);
      } else {
        setStatus(`安全模式 · ${label} 按步骤时长自动推进 · ${length.text}`, length.over ? 'warn' : 'timed');
      }
      return;
    }

    setStatus('', 'info');
  }

  function syncPlayAttr() {
    els.root.dataset.play = state.runtimeState || (hasAPI ? 'idle' : (state.playing ? 'running' : 'idle'));
    els.root.dataset.mode = isInputMode() ? 'input' : 'timed';
  }

  function runtimePhaseOf(snapshot) {
    if (snapshot.phase === 'startup' || snapshot.phase === 'loop') return snapshot.phase;
    return firstPhase();
  }

  function applyRuntimeState(snapshot) {
    if (!snapshot || typeof snapshot !== 'object') return;

    const first = state.runtimeState == null;
    const next = snapshot.state || 'idle';
    const prevPhase = state.runtimePhase;
    const prevIndex = state.runtimeIndex;
    state.runtimeState = next;
    state.runtimeMode = snapshot.mode === 'input' ? 'input' : 'timed';
    state.runtimePhase = runtimePhaseOf(snapshot);
    if (typeof snapshot.loop === 'boolean') state.loop = snapshot.loop;
    if (Number.isFinite(snapshot.index)) state.runtimeIndex = snapshot.index;
    if (Number.isFinite(snapshot.total)) state.runtimeTotal = snapshot.total;
    state.runtimeStep = snapshot.step && typeof snapshot.step === 'object' ? snapshot.step : null;
    if (next !== 'armed') state.countdown = 0;

    // 启动轴 → 循环轴: 明确提示一次
    if (!first && prevPhase === 'startup' && state.runtimePhase === 'loop' && next === 'running') {
      flashStatus('✓ 启动轴完成 · 进入循环轴', 'phase', 1600);
    }

    // 步骤或阶段变化时播放提示音（可关 / 音量可调）
    if (!first && next === 'running' &&
        (state.runtimeIndex !== prevIndex || state.runtimePhase !== prevPhase)) {
      playCue();
    }

    // 倒计时圆环: armed 时显示, 其余状态隐藏
    if (next === 'armed') {
      setCountdownRing(state.countdown || 3, 3);
    } else {
      setCountdownRing(0, 0);
    }

    if (first) {
      OverlayPointer.alignTo(domIndex(state.runtimePhase, state.runtimeIndex), false);
    } else if (next === 'armed') {
      OverlayPointer.alignTo(domIndex(state.runtimePhase, 0), false);
    } else if (next === 'idle' && snapshot.index === 0) {
      OverlayPointer.alignTo(domIndex(state.runtimePhase, 0), false);
    } else {
      OverlayPointer.alignTo(domIndex(state.runtimePhase, state.runtimeIndex), true);
    }

    updatePlayButton();
    updateLoopButton();
    updateChrome();
    syncPlayAttr();
    updateStatusPill();
  }

  function applyProgress(payload) {
    if (!payload || !Number.isFinite(payload.index)) return;

    const phase = payload.phase === 'startup' || payload.phase === 'loop'
      ? payload.phase
      : (state.runtimePhase || firstPhase());
    const phaseChanged = !!payload.phaseChanged || phase !== state.runtimePhase;

    state.runtimePhase = phase;
    state.runtimeIndex = payload.index;
    if (Number.isFinite(payload.total)) state.runtimeTotal = payload.total;
    state.runtimeStep = null;

    OverlayPointer.alignTo(domIndex(phase, payload.index), true);
    playCue();
    updateChrome();
    syncPlayAttr();

    if (payload.phaseChanged && payload.fromPhase === 'startup') {
      flashStatus('✓ 启动轴完成 · 进入循环轴', 'phase', 1600);
    } else if (payload.timeout) {
      flashStatus('⏱ 超时 · 已跳到下一步', 'paused', 1200);
    } else if (payload.loopRestart) {
      flashStatus('↻ 循环轴 · 回到第 1 步继续', 'phase', 1200);
    } else if (phaseChanged && phase === 'loop') {
      flashStatus('循环轴 · 开始循环', 'phase', 1200);
    } else {
      updateStatusPill();
    }
  }

  function applyCountdown(payload) {
    if (!payload || !Number.isFinite(payload.remaining)) return;
    state.countdown = payload.remaining;
    setCountdownRing(payload.remaining, payload.total);
    updateStatusPill();
  }

  // 3 秒倒计时可视化: 指针上方圆环 + 剩余秒数
  function setCountdownRing(remaining, total) {
    const ring = els.countdownRing;
    if (!ring) return;

    const active = state.runtimeState === 'armed' && Number(remaining) > 0;
    ring.classList.toggle('on', active);
    if (!active) return;

    const totalSeconds = Number(total) > 0 ? Number(total) : Math.max(1, Number(remaining));
    const progress = clamp(Number(remaining) / totalSeconds, 0, 1);
    ring.style.setProperty('--cd-progress', String(progress));
    if (els.countdownNum) els.countdownNum.textContent = String(Math.max(1, Math.ceil(Number(remaining))));
  }

  function applyWarning(payload) {
    if (payload && payload.kind === 'ignored') {
      flashStatus('↷ 已忽略按错 · 继续下一步', 'info', 900);
      return;
    }

    const message = payload && payload.message ? payload.message : '按错啦';
    flashStatus('✕ ' + message, 'warn', 1300);
    els.pointer.classList.remove('shake');
    void els.pointer.offsetWidth;
    els.pointer.classList.add('shake');
    setTimeout(() => els.pointer.classList.remove('shake'), 200);
  }

  function applyMonitor(status) {
    if (!status || typeof status !== 'object') return;
    state.monitor = status;
    syncPlayAttr();

    // 请求开启但原生监听不可用: 明确告知已降级为计时播放
    if (status.requested && !status.available) {
      flashStatus('监听不可用 · 已切换为计时播放', 'warn', 2600);
    } else {
      updateStatusPill();
    }
  }

  return {
    currentPhase,
    currentIndex,
    updateChrome,
    updatePlayButton,
    updateLoopButton,
    startPlayback,
    pausePlayback,
    scheduleNext,
    localMove,
    togglePlayback,
    control,
    isInputMode,
    currentStepHint,
    setStatus,
    flashStatus,
    updateStatusPill,
    syncPlayAttr,
    applyRuntimeState,
    applyProgress,
    applyCountdown,
    applyWarning,
    applyMonitor
  };
})();
