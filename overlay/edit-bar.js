/* ============================================================
 * 鸣潮可视化排轴器 · 悬浮窗编辑栏
 *
 * 从 overlay.js 拆出（1.1.1 结构收敛）:
 *   透明度 / 指针位滑杆、编辑态与锁定、临时隐藏、缩小态
 *   控制按钮事件绑定（播放 / 上一步 / 下一步 / 循环）
 *
 * 所有可写设置经 overlayAPI.saveSettings 落到 overlay-settings.json。
 * ============================================================ */

const OverlayEditBar = (function () {
  'use strict';

  const { els, state, hasAPI, clamp, esc } = OverlayCore;

  let saveTimer = null;
  let scaleSaveTimer = null;
  let scaleDragging = false;
  let scalePreviewValue = null;
  let lockRevealTimer = null;
  let adjustOpen = false;
  const LOCK_REVEAL_DELAY = 1000;

  /* ---------- 设置 ---------- */

  function applyCss() {
    els.root.style.setProperty('--overlay-bg-alpha', String(state.bgAlpha));
    els.root.style.setProperty('--overlay-content-alpha', String(state.contentAlpha));
    els.root.style.setProperty('--overlay-pointer-alpha', String(state.pointerAlpha));
    els.root.style.setProperty('--pointer-ratio', String(state.pointerRatio));
    els.root.classList.toggle('no-anim', state.animation === false);
    els.root.classList.toggle('hide-char-name', state.showCharName === false);
    // 背景完全透明时收起右上角控制, 避免眼睛 / 锁头等图标悬空显示
    els.root.classList.toggle('bg-clear', state.bgAlpha <= 0.001);
    els.root.dataset.layout = state.layout;
  }

  function applyOverlaySettings(s) {
    if (!s || typeof s !== 'object') return;
    if (Number.isFinite(s.bgAlpha)) state.bgAlpha = clamp(s.bgAlpha, 0, 1);
    if (Number.isFinite(s.contentAlpha)) state.contentAlpha = clamp(s.contentAlpha, 0, 1);
    if (Number.isFinite(s.pointerAlpha)) state.pointerAlpha = clamp(s.pointerAlpha, 0, 1);
    if (Number.isFinite(s.pointerRatio)) state.pointerRatio = clamp(s.pointerRatio, 0.2, 0.4);
    if (Number.isFinite(s.scale)) state.scale = clamp(s.scale, 0.5, 1.5);
    if (typeof s.animation === 'boolean') state.animation = s.animation;
    if (typeof s.showCharName === 'boolean') state.showCharName = s.showCharName;
    if (s.layout === 'track' || s.layout === 'focus' || s.layout === 'mini') {
      applyLayout(s.layout, false);
    }
    if (s.layoutsByWidth && typeof s.layoutsByWidth === 'object') {
      state.layoutsByWidth = Object.assign({}, s.layoutsByWidth);
    }
    if (typeof s.sound === 'boolean') state.sound = s.sound;
    if (Number.isFinite(s.soundVolume)) state.soundVolume = clamp(s.soundVolume, 0, 1);
    // 玩家自定义外观: 字号 / 强调色 / HUD 色 / 卡片尺寸, 统一写成 CSS 变量
    if (typeof OverlayAppearance !== 'undefined') {
      OverlayAppearance.apply(s.appearance, document.documentElement);
    }
    updateSoundButton();
  }

  /* ---------- 布局 ---------- */

  // 宽度档位: 每 100px 一档, 用于「按分辨率记忆布局」
  function widthBucket() {
    const width = (els.root && els.root.clientWidth) || OverlayCore.UI_BASE_WIDTH;
    return String(Math.max(400, Math.round(width / 100) * 100));
  }

  // 优先精确档位; 没有就取 ±200px 内最接近的; 再没有用全局布局
  function resolveLayoutForWidth() {
    const map = state.layoutsByWidth || {};
    const bucket = Number(widthBucket());
    if (map[bucket]) return map[bucket];

    let best = null;
    let bestDiff = Infinity;
    Object.keys(map).forEach(key => {
      const value = Number(key);
      if (!Number.isFinite(value)) return;
      const diff = Math.abs(value - bucket);
      if (diff <= 200 && diff < bestDiff) {
        best = map[key];
        bestDiff = diff;
      }
    });
    return best || state.layout || 'track';
  }

  function syncLayoutForWidth() {
    const next = resolveLayoutForWidth();
    if (next !== state.layout) applyLayout(next, false);
  }

  function applyLayout(value, persist) {
    const next = ['track', 'focus', 'mini'].includes(value) ? value : 'track';
    state.layout = next;
    els.root.dataset.layout = next;
    if (els.layoutSelect) els.layoutSelect.value = next;
    if (persist) {
      state.layoutsByWidth = Object.assign({}, state.layoutsByWidth, {
        [widthBucket()]: next
      });
      persistSettings();
    }
    // 布局变化会改变可用宽度, 重新对齐当前步骤
    requestAnimationFrame(() => {
      OverlayPointer.updateSpacers();
      OverlayPointer.alignTo(state.index, false);
    });
    return next;
  }

  /* ---------- 提示音开关 ---------- */

  function updateSoundButton() {
    if (!els.btnSound) return;
    els.btnSound.classList.toggle('on', !!state.sound);
    els.btnSound.title = state.sound ? '关闭步骤提示音' : '开启步骤提示音';
    if (els.soundIco) els.soundIco.dataset.ico = state.sound ? 'sound' : 'mute';
  }

  function toggleSound() {
    state.sound = !state.sound;
    updateSoundButton();
    persistSettings();
    OverlayPlay.flashStatus(state.sound ? '提示音已开启' : '提示音已关闭', 'info', 900);
  }

  function syncSliders() {
    const bg = document.getElementById('slider-bg');
    const content = document.getElementById('slider-content');
    const pointer = document.getElementById('slider-pointer');
    const ratio = document.getElementById('slider-ratio');
    const scale = document.getElementById('slider-scale');
    // 缩放拖动 / 提交等待期间不要让外部 settings 回写覆盖原生滑块与预览数值
    const scalePreviewActive = scaleDragging || scalePreviewValue != null;
    if (bg) bg.value = String(Math.round(state.bgAlpha * 100));
    if (content) content.value = String(Math.round(state.contentAlpha * 100));
    if (pointer) pointer.value = String(Math.round(state.pointerAlpha * 100));
    if (ratio) ratio.value = String(Math.round(state.pointerRatio * 100));
    if (scale && !scalePreviewActive) {
      scale.value = String(Math.round(state.scale * 100));
      scale.setAttribute('aria-valuetext', Math.round(state.scale * 100) + '%');
    }
    const set = (id, value) => {
      const el = document.getElementById(id);
      if (el) el.textContent = Math.round(value) + '%';
    };
    set('adj-bg-val', state.bgAlpha * 100);
    set('adj-content-val', state.contentAlpha * 100);
    set('adj-pointer-val', state.pointerAlpha * 100);
    set('adj-ratio-val', state.pointerRatio * 100);
    if (!scalePreviewActive) set('adj-scale-val', state.scale * 100);
  }

  /* ---------- 调整面板（透明度 / 指针位置 / 缩放） ---------- */

  function setAdjustOpen(open) {
    adjustOpen = !!open;
    if (els.adjustPanel) els.adjustPanel.hidden = !adjustOpen;
    if (els.btnAdjust) {
      els.btnAdjust.classList.toggle('on', adjustOpen);
      els.btnAdjust.setAttribute('aria-expanded', adjustOpen ? 'true' : 'false');
    }
    if (els.root) els.root.classList.toggle('adjust-open', adjustOpen);
    if (adjustOpen) syncSliders();
  }

  function persistSettings() {
    if (!hasAPI) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      window.overlayAPI.saveSettings({
        bgAlpha: state.bgAlpha,
        contentAlpha: state.contentAlpha,
        pointerAlpha: state.pointerAlpha,
        pointerRatio: state.pointerRatio,
        layout: state.layout,
        layoutsByWidth: state.layoutsByWidth,
        sound: state.sound,
        soundVolume: state.soundVolume
      });
    }, 250);
  }

  /* ---------- 悬浮窗内切换轴 ---------- */

  async function refreshAxisList() {
    if (!hasAPI || typeof window.overlayAPI.listAxes !== 'function' || !els.axisSelect) return;
    try {
      const res = await window.overlayAPI.listAxes();
      const files = res && Array.isArray(res.files) ? res.files : [];
      state.axisFiles = files;
      els.axisSelect.innerHTML = '<option value="">当前轴</option>' + files.map(file =>
        `<option value="${esc(file.fileName)}">${esc(file.name)}（${file.startup}+${file.loop}）</option>`
      ).join('');
      if (state.activeAxisFile) els.axisSelect.value = state.activeAxisFile;
    } catch (err) {
      console.warn('[overlay] 轴文件列表读取失败:', err && err.message);
    }
  }

  async function switchAxis(fileName) {
    if (!hasAPI || !fileName || typeof window.overlayAPI.switchAxis !== 'function') return false;
    try {
      const res = await window.overlayAPI.switchAxis(fileName);
      if (res && res.ok) {
        state.activeAxisFile = fileName;
        OverlayPlay.flashStatus('已切换到 ' + ((res.axis && res.axis.name) || fileName), 'phase', 1600);
        return true;
      }
      OverlayPlay.flashStatus('切换失败：' + ((res && res.error) || '未知错误'), 'warn', 2200);
    } catch (err) {
      OverlayPlay.flashStatus('切换失败：' + err.message, 'warn', 2200);
    }
    if (els.axisSelect) els.axisSelect.value = '';
    return false;
  }

  /* ---------- 编辑 / 锁定 ---------- */

  // 锁定态: 鼠标在悬浮窗上停留 1 秒后单独显示锁头, 点击即可解锁
  function hideLockReveal() {
    clearTimeout(lockRevealTimer);
    lockRevealTimer = null;
    if (els.root) els.root.classList.remove('lock-reveal-on');
  }

  function scheduleLockReveal() {
    if (!els.root || state.editing || lockRevealTimer ||
        els.root.classList.contains('recording') ||
        els.root.classList.contains('lock-reveal-on')) return;
    lockRevealTimer = setTimeout(() => {
      lockRevealTimer = null;
      if (state.editing || els.root.classList.contains('recording')) return;
      els.root.classList.add('lock-reveal-on');
      setOverlayInteractive(true);
    }, LOCK_REVEAL_DELAY);
  }

  function updateLockButton() {
    const key = state.hotkeys ? state.hotkeys.lock : '';
    if (els.keyLock) els.keyLock.textContent = key || '';
    const label = state.editing ? '锁定悬浮窗（鼠标穿透）' : '解锁悬浮窗（可拖动 / 调节）';
    const text = typeof I18n !== 'undefined' ? I18n.t(label) : label;
    if (els.btnLockToggle) {
      const ico = els.btnLockToggle.querySelector('.oc-ico');
      if (ico) ico.dataset.oc = state.editing ? 'unlock' : 'lock';
      els.btnLockToggle.title = text + (key ? ` · ${key}` : '');
      els.btnLockToggle.classList.toggle('on', state.editing);
    }
    if (els.btnLockReveal) {
      els.btnLockReveal.title = text + (key ? ` · ${key}` : '');
      els.btnLockReveal.setAttribute('aria-label', text);
    }
  }

  function setEditing(value) {
    state.editing = !!value;
    hideLockReveal();
    // 进入编辑时自动恢复显示, 避免在隐藏态下调参数
    if (state.editing && state.peeking) setPeek(false);
    if (!state.editing) setAdjustOpen(false);
    els.root.classList.toggle('editing', state.editing);
    updateLockButton();
    // 进入编辑态时拉取最新轴文件列表
    if (state.editing) refreshAxisList();
    // 如果鼠标本来就停在悬浮窗上, 锁定后同样按 1 秒停留显示锁头
    if (!state.editing && els.root.matches && els.root.matches(':hover')) {
      scheduleLockReveal();
    }

    // 编辑栏出现/消失会改变视口高度, 由 ResizeObserver 重新对齐
    OverlayPointer.updateSpacers();
    OverlayPointer.alignTo(state.index, false);
  }

  // 锁定 / 解锁切换（锁头按钮与系统级锁定快捷键共用）
  function toggleEditing() {
    const next = !state.editing;
    if (hasAPI) window.overlayAPI.setEditing(next);
    else setEditing(next);
  }

  // 锁定态下鼠标穿透, 悬停控制按钮时临时接管点击
  function setOverlayInteractive(value) {
    if (hasAPI && typeof window.overlayAPI.setInteractive === 'function') {
      window.overlayAPI.setInteractive(value);
    }
  }

  /* ---------- 临时隐藏 / 缩小 ---------- */

  // P3: 临时隐藏。悬浮窗快捷键（默认 F5）或右上角眼睛按钮都可切换
  function setPeek(active) {
    const on = !!active;
    state.peeking = on;
    els.root.classList.toggle('peek', on);
    if (!els.btnPeek) return;
    const key = state.hotkeys ? state.hotkeys.peek : '';
    const label = typeof I18n !== 'undefined' ? I18n.t('临时隐藏 / 恢复') : '临时隐藏 / 恢复';
    els.btnPeek.classList.toggle('on', on);
    els.btnPeek.title = key ? `${label} · ${key}` : label;
  }

  // 缩小 / 恢复: 只保留顶栏, 窗口高度由主进程调整
  function applyCompact(value) {
    state.compact = !!value;
    els.root.classList.toggle('compact', state.compact);
    if (els.btnMinimize) {
      const ico = els.btnMinimize.querySelector('.oc-ico');
      if (ico) ico.dataset.oc = state.compact ? 'expand' : 'minimize';
      els.btnMinimize.title = state.compact ? '恢复悬浮窗' : '缩小悬浮窗';
      els.btnMinimize.classList.toggle('on', state.compact);
    }
    if (!state.compact) {
      requestAnimationFrame(() => {
        OverlayPointer.updateSpacers();
        OverlayPointer.alignTo(state.index, false);
      });
    }
  }

  /* ---------- 事件 ---------- */

  function bindControls() {
    const defs = [
      { id: 'slider-bg', key: 'bgAlpha', map: v => v / 100 },
      { id: 'slider-content', key: 'contentAlpha', map: v => v / 100 },
      { id: 'slider-pointer', key: 'pointerAlpha', map: v => v / 100 },
      { id: 'slider-ratio', key: 'pointerRatio', map: v => v / 100 }
    ];

    defs.forEach(def => {
      const input = document.getElementById(def.id);
      if (!input) return;
      input.addEventListener('input', () => {
        state[def.key] = def.map(Number(input.value));
        applyCss();
        syncSliders();
        OverlayPointer.updateSpacers();
        OverlayPointer.alignTo(state.index, false);
        persistSettings();
      });
    });

    const scaleInput = document.getElementById('slider-scale');
    if (scaleInput) {
      if (hasAPI && window.overlayAPI.onScale) {
        window.overlayAPI.onScale(value => {
          if (!Number.isFinite(value)) return;
          state.scale = clamp(value, 0.5, 1.5);
          syncSliders();
        });
      }
      const readScale = () => clamp(Number(scaleInput.value) / 100, 0.5, 1.5);
      const previewScaleLabel = () => {
        if (scalePreviewValue == null) return;
        const label = document.getElementById('adj-scale-val');
        scaleInput.setAttribute('aria-valuetext', Math.round(scalePreviewValue * 100) + '%');
        if (label) label.textContent = Math.round(scalePreviewValue * 100) + '%';
      };
      const applyPendingScale = () => {
        clearTimeout(scaleSaveTimer);
        scaleSaveTimer = null;
        if (scalePreviewValue == null) return;
        const target = clamp(scalePreviewValue, 0.5, 1.5);
        scalePreviewValue = null;
        scaleDragging = false;
        state.scale = target;
        syncSliders();
        if (hasAPI && typeof window.overlayAPI.setScale === 'function') {
          Promise.resolve(window.overlayAPI.setScale(target)).then(res => {
            if (res && Number.isFinite(res.scale)) {
              state.scale = clamp(res.scale, 0.5, 1.5);
              if (!scaleDragging && scalePreviewValue == null) syncSliders();
            }
          }).catch(() => {});
        }
      };
      const scheduleScaleCommit = (delay = 60) => {
        if (scalePreviewValue == null) return;
        clearTimeout(scaleSaveTimer);
        scaleSaveTimer = setTimeout(applyPendingScale, delay);
      };
      // 拖动期间只更新百分比与预览，不实时改窗口尺寸：窗口缩放会移动 / 缩放滑块自身，
      // 在指针按住时造成坐标漂移与数值来回跳变；松手（change）或键盘提交后再一次性改窗口尺寸。
      // 非指针输入（键盘 / 自动化脚本直接派发 input）仍按原 80ms 防抖提交，保留既有行为。
      scaleInput.addEventListener('pointerdown', e => {
        if (e.button === 0) scaleDragging = true;
      });
      scaleInput.addEventListener('mousedown', e => {
        if (e.button === 0) scaleDragging = true;
      });
      scaleInput.addEventListener('input', () => {
        scalePreviewValue = readScale();
        previewScaleLabel();
        if (!scaleDragging) scheduleScaleCommit(80);
      });
      scaleInput.addEventListener('change', () => {
        const next = readScale();
        scaleDragging = false;
        if (scalePreviewValue == null && Math.abs(state.scale - next) < 0.0005) return;
        scalePreviewValue = next;
        previewScaleLabel();
        scheduleScaleCommit(60);
      });
      const finishScalePointer = () => {
        scaleDragging = false;
        if (scalePreviewValue == null) return;
        // change 通常紧随 pointerup / mouseup；等待事件结束后仍无 change 时兜底提交
        setTimeout(() => {
          if (scalePreviewValue != null) applyPendingScale();
        }, 0);
      };
      scaleInput.addEventListener('pointerup', finishScalePointer);
      scaleInput.addEventListener('pointercancel', finishScalePointer);
      scaleInput.addEventListener('mouseup', finishScalePointer);
      scaleInput.addEventListener('blur', () => {
        if (scalePreviewValue != null) applyPendingScale();
        else scaleDragging = false;
      });
    }

    if (els.btnAdjust) {
      els.btnAdjust.addEventListener('click', () => setAdjustOpen(!adjustOpen));
    }
    if (els.btnAdjustClose) {
      els.btnAdjustClose.addEventListener('click', () => setAdjustOpen(false));
    }

    els.btnRestart.addEventListener('click', () => {
      if (hasAPI) {
        OverlayPlay.control('restart');
        return;
      }
      state.localPhase = OverlayCore.firstPhase();
      state.localIndex = 0;
      OverlayPointer.alignTo(OverlayCore.domIndex(state.localPhase, 0), false);
      OverlayPlay.updateChrome();
      OverlayPlay.updateStatusPill();
    });

    els.btnPrev.addEventListener('click', () => {
      if (hasAPI) {
        OverlayPlay.control('prev');
        return;
      }
      OverlayPlay.localMove(-1);
      if (state.playing) OverlayPlay.scheduleNext();
    });
    els.btnNext.addEventListener('click', () => {
      if (hasAPI) {
        OverlayPlay.control('next');
        return;
      }
      OverlayPlay.localMove(1);
      if (state.playing) OverlayPlay.scheduleNext();
    });

    els.btnPlay.addEventListener('click', OverlayPlay.togglePlayback);
    if (els.btnSound) els.btnSound.addEventListener('click', toggleSound);

    if (els.layoutSelect) {
      els.layoutSelect.addEventListener('change', () => {
        applyLayout(els.layoutSelect.value, true);
        OverlayPlay.flashStatus(
          els.layoutSelect.value === 'track' ? '布局：完整轨道'
            : els.layoutSelect.value === 'focus' ? '布局：聚焦' : '布局：极简',
          'info', 900
        );
      });
    }

    if (els.axisSelect) {
      els.axisSelect.addEventListener('change', () => {
        switchAxis(els.axisSelect.value);
      });
    }

    // 点击轨道任意步骤 = 跳转到该步（主进程状态下发 progress 后自动对齐）
    if (els.track) {
      els.track.addEventListener('click', (e) => {
        const step = e.target.closest('.step');
        if (!step) return;
        const phase = step.dataset.phase;
        const index = Number(step.dataset.index);
        const label = phase === 'startup' ? '启动轴' : '循环轴';

        if (!hasAPI) {
          state.localPhase = phase;
          state.localIndex = index;
          OverlayPointer.alignTo(OverlayCore.domIndex(phase, index), true);
          OverlayPlay.updateChrome();
          OverlayPlay.updateStatusPill();
          return;
        }

        OverlayPlay.control('jump', { phase, index });
        OverlayPlay.flashStatus(`跳转到${label}第 ${index + 1} 步`, 'info', 900);
      });
    }
    els.btnLoop.addEventListener('click', () => {
      state.loop = !state.loop;
      OverlayPlay.updateLoopButton();
      OverlayRender.syncPreviews();
      OverlayPointer.alignTo(state.index, false);
      if (hasAPI) OverlayPlay.control('set-loop', state.loop);
    });

    // 锁定态: 悬停 1 秒后才显示锁头并临时接管点击, 移出窗口恢复穿透
    els.root.addEventListener('mouseenter', scheduleLockReveal);
    els.root.addEventListener('mousemove', scheduleLockReveal);
    els.root.addEventListener('mouseleave', () => {
      hideLockReveal();
      if (!state.editing) setOverlayInteractive(false);
    });
    if (els.btnLockReveal) {
      els.btnLockReveal.addEventListener('click', toggleEditing);
    }

    if (els.btnPeek) els.btnPeek.addEventListener('click', () => setPeek(!state.peeking));

    if (els.btnMinimize) {
      els.btnMinimize.addEventListener('click', () => {
        const next = !state.compact;
        applyCompact(next);
        if (hasAPI && typeof window.overlayAPI.setCompact === 'function') {
          window.overlayAPI.setCompact(next);
        }
      });
    }

    if (els.btnLockToggle) {
      els.btnLockToggle.addEventListener('click', toggleEditing);
    }

    if (els.btnOverlayClose) {
      els.btnOverlayClose.addEventListener('click', () => {
        if (hasAPI) window.overlayAPI.closeOverlay();
        else setEditing(false);
      });
    }

    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && state.editing) {
        if (adjustOpen) {
          setAdjustOpen(false);
          return;
        }
        if (hasAPI) window.overlayAPI.setEditing(false);
        else setEditing(false);
        return;
      }
      // 编辑模式下空格开始/暂停
      const target = e.target || {};
      const tag = (target.tagName || '').toUpperCase();
      const isControl = ['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON', 'A'].includes(tag) || target.isContentEditable;
      if (e.code === 'Space' && state.editing &&
          !isControl && !e.repeat) {
        e.preventDefault();
        OverlayPlay.togglePlayback();
      }
    });
  }

  return {
    applyCss,
    applyOverlaySettings,
    applyLayout,
    syncLayoutForWidth,
    updateSoundButton,
    refreshAxisList,
    switchAxis,
    syncSliders,
    persistSettings,
    setEditing,
    toggleEditing,
    setOverlayInteractive,
    cancelLockReveal: hideLockReveal,
    setPeek,
    applyCompact,
    updateLockButton,
    setAdjustOpen,
    bindControls
  };
})();
