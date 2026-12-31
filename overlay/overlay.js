/* ============================================================
 * 鸣潮可视化排轴器 · 悬浮窗入口
 *
 * 1.1.1 结构收敛后只负责装配:
 *   core.js     共享状态 / DOM / 双段数据工具
 *   render.js   步骤卡片与轨道增量渲染
 *   pointer.js  指针与对齐
 *   play.js     本地预览 / 状态机桥接 / 状态条
 *   edit-bar.js 编辑栏 / 锁定 / 临时隐藏 / 缩小态
 *
 * 播放:
 *   - 桌面程序由主进程状态机驱动（overlayAPI.control / onState / onProgress）
 *   - 无 overlayAPI 时保留本地双段预览播放（浏览器直接打开）
 * ============================================================ */

(() => {
  'use strict';

  const { els, state, hasAPI } = OverlayCore;

  /* ---------- 预览数据（浏览器直接打开时） ---------- */

  function buildPreviewAxis() {
    const base = {
      name: '悬浮窗预览',
      team: ['yinlin', 'changli', 'jiyan'],
      startupSteps: [
        { type: 'skill', charId: 'yinlin', action: 'resonance' },
        { type: 'switch', to: 'changli' }
      ],
      loopSteps: [
        { type: 'skill', charId: 'changli', action: 'ultimate' },
        { type: 'skill', charId: 'jiyan', action: 'resonance' },
        { type: 'note', text: '等变奏条满再切' }
      ]
    };

    // 浏览器预览也走一遍轴文件补全, 保证键帽/时长与桌面一致
    try {
      if (typeof AxisFile !== 'undefined') return AxisFile.create(base);
    } catch (err) { /* 轴文件模块缺失时直接用原始数据 */ }
    return base;
  }

  /* ---------- 尺寸变化 ---------- */

  function bindResize() {
    const sync = () => {
      OverlayCore.applyUiScale();
      OverlayEditBar.syncLayoutForWidth();
      OverlayPointer.updateSpacers();
      OverlayPointer.alignTo(state.index, false);
    };

    if (window.ResizeObserver) {
      new ResizeObserver(sync).observe(els.root);
    } else {
      window.addEventListener('resize', sync);
    }
  }

  // 播放 / 锁定 / 临时隐藏快捷键角标：设置页修改后实时同步
  function applyHotkeyInfo(info) {
    if (!info) return;
    const action = info.action === 'lock' || info.action === 'peek' ? info.action : 'play';
    const label = info.hotkey ? (info.label || info.hotkey) : '';
    if (state.hotkeys) state.hotkeys[action] = label;

    if (action === 'play') {
      if (!els.btnPlay) return;
      // 播放按钮上直接显示快捷键角标, 改键后实时同步
      if (els.keyPlay) els.keyPlay.textContent = label;
      els.btnPlay.title = label
        ? `开始 / 暂停（${label}，锁定与缩小态可用）`
        : '开始 / 暂停（未设置悬浮窗快捷键）';
      return;
    }
    if (action === 'peek') {
      if (els.keyPeek) els.keyPeek.textContent = label;
      if (els.btnPeek) {
        els.btnPeek.title = label
          ? `${I18n.t('临时隐藏 / 恢复')} · ${label}`
          : I18n.t('临时隐藏 / 恢复');
      }
      return;
    }
    OverlayEditBar.updateLockButton();
  }

  /* ---------- 启动 ---------- */

  // 轴 / 轨道重建后只翻译会变化的节点; 中文模式直接跳过, 不再整树扫描 document.body
  function applyCurrentText() {
    if (typeof I18n === 'undefined' || I18n.getLang() !== 'en') return;
    [els.track, els.pointerLabel, els.compactKey, els.phaseChip, els.playStatus, els.emptyHint,
      els.axisName, els.headChar, els.headAction, els.headNext, document.getElementById('adjust-panel')]
      .forEach(el => { if (el) I18n.apply(el); });
  }

  async function boot() {
    if (typeof I18n !== 'undefined') I18n.init();
    if (typeof OverlayRoleMotion !== 'undefined') OverlayRoleMotion.init();
    OverlayCore.applyUiScale();
    OverlayEditBar.bindControls();
    OverlayEditBar.updateSoundButton();
    OverlayRecord.init();
    OverlayPlay.updateLoopButton();
    OverlayPlay.updatePlayButton();
    bindResize();
    if (hasAPI) OverlayEditBar.refreshAxisList();

    if (hasAPI) {
      // 先订阅再取初始快照, 避免错过状态机事件
      window.overlayAPI.onAxis(axis => {
        OverlayRender.renderAxis(axis);
        if (state.editing) OverlayEditBar.refreshAxisList();
        applyCurrentText();
      });
      if (typeof window.overlayAPI.onLanguage === 'function') {
        window.overlayAPI.onLanguage(lang => {
          I18n.setLang(lang);
          const recordActive = OverlayRecord.isActive();
          if (typeof OverlayRender !== 'undefined' && OverlayRender.updateHead) OverlayRender.updateHead();
          if (!recordActive && typeof OverlayPlay !== 'undefined' && OverlayPlay.updateChrome) OverlayPlay.updateChrome();
          if (!recordActive && typeof OverlayPlay !== 'undefined' && OverlayPlay.updateStatusPill) OverlayPlay.updateStatusPill();
        });
      }
      if (typeof window.overlayAPI.onIconStyle === 'function') {
        window.overlayAPI.onIconStyle(style => {
          if (typeof setIconStyle === 'function') setIconStyle(style);
          OverlayRender.renderAxis(state.axis, { forceRebuild: true });
          applyCurrentText();
        });
      }
      // 播放 / 锁定 / 临时隐藏快捷键: 锁定与缩小态没有可点按钮, 由主进程转发
      if (typeof window.overlayAPI.onHotkey === 'function') {
        window.overlayAPI.onHotkey(payload => {
          if (!payload || OverlayRecord.isActive()) return;
          if (payload.action === 'toggle-lock') {
            OverlayEditBar.toggleEditing();
            return;
          }
          if (payload.action === 'toggle-peek') {
            OverlayEditBar.setPeek(!state.peeking);
            return;
          }
          if (payload.action === 'toggle-play') OverlayPlay.togglePlayback();
        });
      }
      // 右上角快捷键角标: 眼睛 = 临时隐藏快捷键（默认 F5）, 锁头 = 锁定快捷键（默认 F6）
      const requestHotkey = action => {
        if (typeof window.overlayAPI.getHotkey === 'function') {
          window.overlayAPI.getHotkey(action).then(applyHotkeyInfo).catch(() => {});
        } else if (action === 'play' && typeof window.overlayAPI.getPlayHotkey === 'function') {
          window.overlayAPI.getPlayHotkey().then(applyHotkeyInfo).catch(() => {});
        }
      };
      requestHotkey('play');
      requestHotkey('lock');
      requestHotkey('peek');
      if (typeof window.overlayAPI.onHotkeyConfig === 'function') {
        window.overlayAPI.onHotkeyConfig(info => applyHotkeyInfo(info));
      }
      window.overlayAPI.onEditing(value => OverlayEditBar.setEditing(value));
      if (typeof window.overlayAPI.onRecordState === 'function') {
        window.overlayAPI.onRecordState(snapshot => OverlayRecord.applyState(snapshot));
      }
      if (typeof window.overlayAPI.onCompact === 'function') {
        window.overlayAPI.onCompact(value => OverlayEditBar.applyCompact(value));
      }
      if (typeof window.overlayAPI.onSettings === 'function') {
        window.overlayAPI.onSettings(settings => {
          OverlayEditBar.applyOverlaySettings(settings);
          OverlayEditBar.syncLayoutForWidth();
          OverlayEditBar.syncSliders();
          OverlayCore.applyUiScale();
          OverlayEditBar.applyCss();
          OverlayPointer.updateSpacers();
          OverlayPointer.alignTo(state.index, false);
        });
      }
      if (typeof window.overlayAPI.onState === 'function') {
        window.overlayAPI.onState(snapshot => OverlayPlay.applyRuntimeState(snapshot));
        window.overlayAPI.onProgress(payload => OverlayPlay.applyProgress(payload));
        window.overlayAPI.onCountdown(payload => OverlayPlay.applyCountdown(payload));
        window.overlayAPI.onWarning(payload => OverlayPlay.applyWarning(payload));
        window.overlayAPI.onMonitor(status => OverlayPlay.applyMonitor(status));
      }

      try {
        const init = await window.overlayAPI.getInit();
        // 语言 / 角色包先应用, 再渲染轴
        if (typeof I18n !== 'undefined' && init && init.language) {
          I18n.setLang(init.language, { silent: true });
        }
        if (init && init.iconStyle && typeof setIconStyle === 'function') {
          setIconStyle(init.iconStyle);
        }
        if (init && Array.isArray(init.packs) && init.packs.length && typeof CharacterPacks !== 'undefined') {
          CharacterPacks.applyAll(init.packs);
        }
        OverlayEditBar.applyOverlaySettings(init && init.settings ? init.settings.overlay : null);
        OverlayEditBar.syncLayoutForWidth();
        OverlayEditBar.syncSliders();
        OverlayCore.applyUiScale();
        OverlayEditBar.applyCss();
        OverlayRender.renderAxis(init ? init.axis : null);
        applyCurrentText();
        OverlayEditBar.setEditing(!!(init && init.editing));
        OverlayEditBar.applyCompact(!!(init && init.compact));
        if (init && init.follow) OverlayPlay.applyMonitor(init.follow);
        if (init && init.runtime) OverlayPlay.applyRuntimeState(init.runtime);
        if (init && init.record) OverlayRecord.applyState(init.record);
        return;
      } catch (err) {
        console.error('[overlay] 初始化失败, 进入预览模式:', err);
        // hasAPI 在模块加载时已固定, 只能带 ?preview=1 重载到纯预览分支
        if (!new URLSearchParams(location.search).has('preview')) {
          location.search = '?preview=1';
          return;
        }
      }
    }

    const params = new URLSearchParams(location.search);
    OverlayEditBar.applyOverlaySettings({
      bgAlpha: 0.35,
      contentAlpha: 0.9,
      pointerAlpha: 1,
      pointerRatio: 0.3,
      scale: 1
    });
    OverlayEditBar.syncSliders();
    OverlayEditBar.applyCss();
    OverlayRender.renderAxis(buildPreviewAxis());
    OverlayEditBar.setEditing(params.get('editing') === '1' || params.get('preview') === '1');
  }

  boot();
})();
