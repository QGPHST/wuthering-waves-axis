/* ============================================================
 * 鸣潮可视化排轴器 · 设置面板
 *
 * 悬浮窗外观 / 位置 / 锁定
 * 全局键位（只读监听用）
 * 播放行为（重击阈值 / 超时 / 按错反馈）
 * 当前轴覆盖（超时 / 按错反馈）
 * 输入跟随开关与安全模式说明
 *
 * 步骤详情的单步按键捕获在主程序中，二者通过 bridge 互斥。
 * ============================================================ */

const AppSettings = (function () {
  'use strict';

  let ctx = null;

  function init(bridge) {
    ctx = bridge;
    // 应用更新分区拆到 app-update.js
    AppUpdate.init({ els: bridge.els, toast: bridge.toast });
    // 键位 / 播放行为拆到 app-settings-input.js
    AppSettingsInput.init({
      els: bridge.els,
      toast: bridge.toast,
      isStepCapturing: bridge.isStepCapturing,
      endStepCapture: bridge.endStepCapture,
      onPlayChanged: () => syncAxisOverrideForm()
    });
    // 悬浮窗播放快捷键拆到 app-settings-hotkey.js
    AppSettingsHotkey.init({
      els: bridge.els,
      toast: bridge.toast,
      isStepCapturing: bridge.isStepCapturing,
      endStepCapture: bridge.endStepCapture
    });
  }

  function isCapturing() {
    return AppSettingsInput.isCapturing();
  }

  function endKeyCapture() {
    AppSettingsInput.endKeyCapture();
  }

  /* ---------- 当前轴覆盖 ---------- */

  function bindAxisOverrideEvents() {
    const els = ctx.els;
    const apply = () => {
      const timeout = els.setAxisTimeout.value;
      const mismatch = els.setAxisMismatch.value;
      ctx.applyAxisSettings({
        characterModes: ctx.getAxisOptions().characterModes,
        timeoutSec: timeout === 'global' ? null : Number(timeout),
        ignoreMismatch: mismatch === 'global' ? null : mismatch !== 'warn',
        advanceOnMismatch: mismatch === 'global' ? null : mismatch === 'advance'
      });
      ctx.pushAxisUpdate();
      ctx.toast('当前轴播放设置已更新');
    };

    els.setAxisTimeout.addEventListener('change', apply);
    els.setAxisMismatch.addEventListener('change', apply);
  }

  // 下拉里没有的轴内值（如手改的 7 秒）动态补一个选项, 避免显示错位
  function setSelectValue(select, value) {
    const raw = value == null ? 'global' : String(value);
    if (!Array.from(select.options).some(opt => opt.value === raw)) {
      select.add(new Option(raw + ' 秒', raw));
    }
    select.value = raw;
  }

  function syncAxisOverrideForm() {
    const els = ctx.els;
    if (!els.setAxisTimeout || !els.setAxisMismatch) return;

    const axisOptions = ctx.getAxisOptions();
    setSelectValue(els.setAxisTimeout, axisOptions.timeoutSec);
    const axisMismatch = axisOptions.advanceOnMismatch === true
      ? 'advance'
      : (axisOptions.ignoreMismatch === true ? 'loose'
        : (axisOptions.ignoreMismatch === false ? 'warn' : null));
    els.setAxisMismatch.value = axisMismatch || 'global';

    if (!els.axisOverrideHint) return;

    const timeoutLabel = value => (Number.isFinite(value) ? (value === 0 ? '关闭' : value + ' 秒') : '—');
    const mismatchLabel = value => ({
      warn: '提示', loose: '宽松', advance: '忽略并继续'
    }[value] || '—');
    const globalTimeout = Number(els.setTimeoutMode.value || 0);
    const globalMismatch = els.setMismatch.value;

    const override = [];
    if (Number.isFinite(axisOptions.timeoutSec)) override.push('超时 ' + timeoutLabel(axisOptions.timeoutSec));
    if (axisMismatch) override.push('按错 ' + mismatchLabel(axisMismatch));

    els.axisOverrideHint.textContent = '全局当前：超时 ' + timeoutLabel(globalTimeout) +
      ' · 按错 ' + mismatchLabel(globalMismatch) + '。' +
      (override.length ? '当前轴覆盖：' + override.join(' · ') + '。' : '当前轴跟随全局。');
  }

  /* ---------- 输入跟随 ---------- */

  function renderMouseSwitchForm(status) {
    const els = ctx.els;
    if (!els.setMouseSwitch) return;

    const desktop = !!window.wwDesktop;
    const cfg = (status && status.mouseSwitch) || {};
    const pct = value => Math.round(Number(value) * 1000) / 10;

    els.setMouseSwitch.checked = desktop && !!cfg.enabled;
    els.setMouseSwitch.disabled = !desktop || !(status && status.available);

    const fields = [
      [els.setMouseX, cfg.x, 93],
      [els.setMouseY, cfg.y, 30],
      [els.setMouseGap, cfg.gap, 11],
      [els.setMouseRadius, cfg.radius, 5.5]
    ];
    fields.forEach(([el, value, fallback]) => {
      if (!el) return;
      el.value = pct(Number.isFinite(value) ? value : fallback / 100);
      el.disabled = !desktop;
    });
  }

  async function saveMouseSwitch(patch) {
    if (!window.wwDesktop || typeof window.wwDesktop.setMouseSwitch !== 'function') {
      ctx.toast('仅桌面程序可用');
      return;
    }
    try {
      const status = await window.wwDesktop.setMouseSwitch(patch);
      renderInputFollowStatus(status);
      ctx.toast('鼠标队伍栏设置已保存');
    } catch (err) {
      ctx.toast('设置失败: ' + err.message);
    }
  }

  function renderInputFollowStatus(status) {
    const els = ctx.els;
    if (!els.setInputFollow || !els.setInputFollowStatus) return;

    renderMouseSwitchForm(status);
    const desktop = !!window.wwDesktop;
    els.setInputFollow.checked = !!(status && status.requested);
    AppSettingsInput.renderCompatibilityCheckbox(status, desktop);

    if (!desktop) {
      els.setInputFollow.checked = false;
      els.setInputFollow.disabled = true;
      els.setInputFollowStatus.textContent = '当前是浏览器模式：输入跟随只在桌面程序中可用。';
      return;
    }

    if (AppSettingsInput.renderCompatibilityStatus(status, els)) return;

    if (!status || !status.available) {
      els.setInputFollowStatus.textContent =
        '原生监听不可用（' + ((status && status.error) || '未安装 uiohook-napi') +
        '），将使用安全模式：按步骤时长计时推进。';
      els.setInputFollow.closest('.settings-toggle').classList.add('disabled');
      return;
    }

    els.setInputFollow.closest('.settings-toggle').classList.remove('disabled');

    if (status.requested) {
      els.setInputFollowStatus.textContent = status.running
        ? '只读监听已开启（播放中运行）：只接收按键，不拦截、不吞键、不模拟输入。'
        : '只读监听已开启：点悬浮窗「开始」后生效，暂停 / 停止会立即释放全局钩子。';
    } else {
      els.setInputFollowStatus.textContent =
        '安全计时模式：不注册全局钩子，全部步骤按轴内时长计时推进。';
    }
  }

  /* ---------- 悬浮窗外观 ---------- */

  function updateSettingsLabels() {
    const els = ctx.els;
    const pct = v => Math.round(Number(v) * 100) + '%';
    els.setBgValue.textContent = pct(els.setBg.value);
    els.setContentValue.textContent = pct(els.setContent.value);
    els.setPointerValue.textContent = pct(els.setPointer.value);
    els.setRatioValue.textContent = pct(els.setRatio.value);
    if (els.setSoundVolumeValue) els.setSoundVolumeValue.textContent = pct(els.setSoundVolume.value);
  }

  let settingsSaveTimer = null;
  function scheduleSettingsSave() {
    const els = ctx.els;
    if (!window.wwDesktop || typeof window.wwDesktop.saveOverlaySettings !== 'function') return;
    clearTimeout(settingsSaveTimer);
    settingsSaveTimer = setTimeout(async () => {
      try {
        await window.wwDesktop.saveOverlaySettings({
          bgAlpha: Number(els.setBg.value),
          contentAlpha: Number(els.setContent.value),
          pointerAlpha: Number(els.setPointer.value),
          pointerRatio: Number(els.setRatio.value),
          animation: els.setAnimation.checked,
          showCharName: els.setCharName.checked,
          layout: els.setOverlayLayout.value,
          sound: els.setSound.checked,
          soundVolume: Number(els.setSoundVolume.value)
        });
        ctx.toast('设置已应用');
      } catch (err) {
        console.warn('[settings] 保存失败:', err);
      }
    }, 200);
  }

  // 缩放滑杆改的是悬浮窗窗口尺寸: 窗口变宽后整块面板（顶栏/编辑栏/卡片/状态）一起缩放
  let scaleSaveTimer = null;
  function showOverlayScale(value) {
    if (!Number.isFinite(value) || scaleSaveTimer != null) return;
    const { setScale, setScaleValue } = ctx.els;
    setScale.value = String(value);
    // 窗口边缘拉伸可能产生 127% 等非整档比例，标签按实际值显示。
    setScaleValue.textContent = Math.round(value * 100) + '%';
    setScale.setAttribute('aria-valuetext', setScaleValue.textContent);
  }

  function scheduleOverlayScale() {
    const els = ctx.els;
    clearTimeout(scaleSaveTimer);
    scaleSaveTimer = setTimeout(async () => {
      scaleSaveTimer = null;
      if (!window.wwDesktop || typeof window.wwDesktop.setOverlayScale !== 'function') return;
      try {
        await window.wwDesktop.setOverlayScale(Number(els.setScale.value));
      } catch (err) {
        console.warn('[settings] 设置悬浮窗缩放失败:', err);
      }
    }, 120);
  }

  async function loadOverlaySettingsIntoForm() {
    const els = ctx.els;
    const desktop = !!window.wwDesktop && typeof window.wwDesktop.getOverlaySettings === 'function';

    els.settingsDesktopHint.textContent = desktop
      ? ''
      : '当前是浏览器模式：悬浮窗设置只在桌面程序中可用。';

    [els.setBg, els.setContent, els.setPointer, els.setRatio, els.setScale,
     els.setAnimation, els.setCharName, els.setOverlayLayout,
     els.setSound, els.setSoundVolume,
     els.settingsOpenOverlay, els.settingsResetPosition, els.settingsLock].forEach(el => {
      el.disabled = !desktop;
    });
    ctx.syncOverlayLockButton();

    await AppSettingsInput.loadKeymapIntoForm();
    await AppSettingsInput.loadPlayOptionsIntoForm();
    await AppSettingsHotkey.load();

    if (!desktop) {
      renderInputFollowStatus(null);
      return;
    }

    try {
      if (typeof window.wwDesktop.getInputFollow === 'function') {
        renderInputFollowStatus(await window.wwDesktop.getInputFollow());
      } else {
        renderInputFollowStatus(null);
      }
    } catch (err) {
      console.warn('[settings] 读取输入跟随状态失败:', err);
    }

    try {
      const s = await window.wwDesktop.getOverlaySettings();
      els.setBg.value = s.bgAlpha;
      els.setContent.value = s.contentAlpha;
      els.setPointer.value = s.pointerAlpha;
      els.setRatio.value = s.pointerRatio;
      showOverlayScale(s.scale);
      els.setAnimation.checked = s.animation !== false;
      els.setCharName.checked = s.showCharName !== false;
      els.setOverlayLayout.value = s.layout === 'focus' || s.layout === 'mini' ? s.layout : 'track';
      els.setSound.checked = s.sound === true;
      els.setSoundVolume.value = Number.isFinite(s.soundVolume) ? s.soundVolume : 0.5;
      updateSettingsLabels();
      els.settingsOpenOverlay.textContent = ctx.getOverlayVisible() ? '隐藏悬浮窗' : '显示悬浮窗';
    } catch (err) {
      console.warn('[settings] 读取失败:', err);
    }
  }

  /* ---------- 主题 ---------- */

  function renderThemeForm() {
    const els = ctx.els;
    const box = els.themePresets;
    if (!box) return;

    const active = Theme.get();
    box.innerHTML = '';

    Theme.PRESETS.forEach(preset => {
      const swatch = Theme.swatchOf(preset);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'theme-card' + (active.preset === preset.id ? ' on' : '');
      btn.dataset.preset = preset.id;
      btn.innerHTML = `
        <span class="tc-preview" style="background:${swatch.bg}">
          <span class="tc-panel" style="background:${swatch.panel};border-color:${swatch.border}"></span>
          <span class="tc-accent" style="background:${swatch.accent}"></span>
        </span>
        <span class="tc-meta">
          <span class="tc-name">${preset.name}</span>
          <span class="tc-desc">${preset.desc}</span>
        </span>`;
      box.appendChild(btn);
    });

    if (els.themeBg) els.themeBg.value = active.bg || '#f2f5fb';
    if (els.themeAccent) els.themeAccent.value = active.accent || '#4f63e8';
  }

  function applyTheme(config, tip) {
    Theme.save(config);
    renderThemeForm();
    if (tip) ctx.toast(tip);
  }

  // 进入「设置」页时刷新: 主题 + 悬浮窗状态 + 各表单项
  let gamepadPanel;
  function closeGamepadPanel() {
    if (!gamepadPanel) return;
    AppSettingsGamepad.unmount();
    gamepadPanel = null;
    window.wwDesktop?.gamepad?.closePanel?.().catch(() => {});
  }
  async function refreshSettingsPage() {
    if (!gamepadPanel) {
      const host = document.getElementById('settings-gamepad-mount');
      const api = window.wwDesktop?.gamepad;
      if (host) gamepadPanel = AppSettingsGamepad.mount(host, api && {
        ...api,
        async save(patch) {
          const result = await api.save(patch);
          AppOverlay.refreshPlayMode();
          window.wwDesktop.getInputFollow().then(renderInputFollowStatus);
          return result;
        }
      });
    }
    renderThemeForm();
    if (ctx.els.setIconStyle) ctx.els.setIconStyle.value = getIconStyle();
    await AppSettingsGpu.syncSelect(ctx);
    if (typeof AppLanguage !== 'undefined' && AppLanguage.syncSelect) AppLanguage.syncSelect();
    if (typeof AppPacks !== 'undefined' && AppPacks.render) AppPacks.render();
    await ctx.refreshOverlayStatus();
    await loadOverlaySettingsIntoForm();
  }

  // 关于页与检查按钮共用同一份版本快照，打开页面不发起联网检查。
  function refreshAboutVersion() {
    return AppUpdate.loadIntoForm();
  }

  /* ---------- 事件 ---------- */

  function bindEvents() {
    const els = ctx.els;

    // 主题：预设卡片 / 自定义配色 / 恢复默认
    if (els.themePresets) {
      els.themePresets.addEventListener('click', (e) => {
        const card = e.target.closest('.theme-card');
        if (!card) return;
        applyTheme({ preset: card.dataset.preset }, '主题已切换');
      });
    }

    if (els.themeApplyCustom) {
      els.themeApplyCustom.addEventListener('click', () => {
        applyTheme({
          preset: 'custom',
          bg: els.themeBg ? els.themeBg.value : '',
          accent: els.themeAccent ? els.themeAccent.value : ''
        }, '已应用自定义配色');
      });
    }

    if (els.themeReset) {
      els.themeReset.addEventListener('click', () => {
        applyTheme(Theme.DEFAULT_THEME, '已恢复默认主题');
      });
    }

    [els.setBg, els.setContent, els.setPointer, els.setRatio].forEach(slider => {
      slider.addEventListener('input', () => {
        updateSettingsLabels();
        scheduleSettingsSave();
      });
    });

    if (window.wwDesktop && window.wwDesktop.onOverlayScale) {
      window.wwDesktop.onOverlayScale(showOverlayScale);
    }
    els.setScale.addEventListener('input', () => {
      els.setScaleValue.textContent = Math.round(Number(els.setScale.value) * 100) + '%';
      els.setScale.setAttribute('aria-valuetext', els.setScaleValue.textContent);
      scheduleOverlayScale();
    });

    [els.setAnimation, els.setCharName].forEach(box => {
      box.addEventListener('change', scheduleSettingsSave);
    });

    // 布局 / 提示音（1.1.4）
    els.setOverlayLayout.addEventListener('change', scheduleSettingsSave);
    els.setSound.addEventListener('change', scheduleSettingsSave);
    els.setSoundVolume.addEventListener('input', updateSettingsLabels);
    els.setSoundVolume.addEventListener('change', scheduleSettingsSave);

    // 图标风格: 本地偏好（不改轴文件）, 同步刷新技能面板与轴编辑面板
    if (els.setIconStyle) {
      els.setIconStyle.value = getIconStyle();
      // 启动时把主窗口本地偏好同步给主进程，悬浮窗打开即可使用同一风格
      if (window.wwDesktop && typeof window.wwDesktop.setIconStyle === 'function') {
        window.wwDesktop.setIconStyle(getIconStyle()).catch(() => {});
      }
      els.setIconStyle.addEventListener('change', () => {
        const next = setIconStyle(els.setIconStyle.value);
        els.setIconStyle.value = next;
        if (window.wwDesktop && typeof window.wwDesktop.setIconStyle === 'function') {
          window.wwDesktop.setIconStyle(next).catch(() => {});
        }
        if (typeof AppSkillsPanel !== 'undefined' && AppSkillsPanel.render) {
          AppSkillsPanel.render();
        }
        document.dispatchEvent(new CustomEvent('ww:icon-style-changed'));
        ctx.toast(next === 'action' ? '已切换为自绘动作图标' : '已切换为游戏原图');
      });
    }

    // 图形渲染模式（重启生效）: 默认硬件加速; 可选关闭 GPU 光栅化 / --disable-gpu 兼容模式
    AppSettingsGpu.bindEvents(ctx);

    els.settingsOpenOverlay.addEventListener('click', async () => {
      if (!window.wwDesktop) {
        AppShell.alertDialog('悬浮窗只在桌面程序中可用');
        return;
      }
      if (ctx.getOverlayVisible()) {
        await window.wwDesktop.hideOverlay();
        ctx.setOverlayVisible(false);
      } else {
        const ok = await ctx.pushAxisToOverlay(null);
        ctx.setOverlayVisible(!!ok);
      }
      ctx.syncOverlayButton();
      ctx.updateStatusBar();
      els.settingsOpenOverlay.textContent = ctx.getOverlayVisible() ? '隐藏悬浮窗' : '显示悬浮窗';
    });

    els.settingsResetPosition.addEventListener('click', async () => {
      if (!window.wwDesktop || typeof window.wwDesktop.resetOverlayPosition !== 'function') {
        ctx.toast('仅桌面程序可用');
        return;
      }
      await window.wwDesktop.resetOverlayPosition();
      ctx.toast('悬浮窗位置已重置到屏幕中央');
    });

    els.settingsLock.addEventListener('click', async () => {
      if (!window.wwDesktop || typeof window.wwDesktop.setOverlayEditing !== 'function') {
        ctx.toast('仅桌面程序可用');
        return;
      }
      if (!ctx.getOverlayVisible()) {
        ctx.toast('悬浮窗未显示，请先点「显示悬浮窗」');
        return;
      }
      const next = !ctx.getOverlayEditing();
      await window.wwDesktop.setOverlayEditing(next);
      ctx.setOverlayEditing(next);
      ctx.syncOverlayLockButton();
      ctx.toast(next ? '悬浮窗已解锁，可拖动 / 调节' : '悬浮窗已锁定（鼠标穿透）');
    });

    // 播放模式: 只读监听开关（默认开启）
    AppSettingsInput.bindGameCompatibility(renderInputFollowStatus, ctx.toast);

    els.setInputFollow.addEventListener('change', async () => {      if (!window.wwDesktop || typeof window.wwDesktop.setInputFollow !== 'function') {
        els.setInputFollow.checked = false;
        ctx.toast('仅桌面程序可用');
        return;
      }

      const want = els.setInputFollow.checked;
      try {
        const status = await window.wwDesktop.setInputFollow(want);
        renderInputFollowStatus(status);
        if (typeof ctx.refreshPlayMode === 'function') ctx.refreshPlayMode();
        if (want && status && !status.available) {
          ctx.toast('原生监听不可用，已退回计时播放的安全模式');
        } else {
          ctx.toast(want ? '已开启只读监听（不拦截按键）' : '已关闭监听，回到安全模式');
        }
      } catch (err) {
        els.setInputFollow.checked = !want;
        ctx.toast('设置失败: ' + err.message);
      }
    });

    // 播放模式: 鼠标点游戏队伍栏切人（只读坐标）
    if (els.setMouseSwitch) {
      els.setMouseSwitch.addEventListener('change', () => {
        saveMouseSwitch({ enabled: els.setMouseSwitch.checked });
      });

      const bindPercent = (el, key) => {
        if (!el) return;
        el.addEventListener('change', () => {
          const value = Number(el.value);
          if (!Number.isFinite(value)) {
            renderInputFollowStatus(null);
            return;
          }
          saveMouseSwitch({ [key]: value / 100 });
        });
      };
      bindPercent(els.setMouseX, 'x');
      bindPercent(els.setMouseY, 'y');
      bindPercent(els.setMouseGap, 'gap');
      bindPercent(els.setMouseRadius, 'radius');

      if (els.mouseSwitchTest) {
        els.mouseSwitchTest.addEventListener('click', async () => {
          if (!window.wwDesktop || typeof window.wwDesktop.testMouseSwitch !== 'function') {
            ctx.toast('仅桌面程序可用');
            return;
          }
          try {
            const result = await window.wwDesktop.testMouseSwitch();
            ctx.toast(result.slot
              ? `当前鼠标命中 ${result.slot} 号位（${result.x}, ${result.y}）`
              : `当前鼠标未命中队伍栏（${result.x}, ${result.y}）`);
          } catch (err) {
            ctx.toast('测试失败: ' + err.message);
          }
        });
      }
    }

    AppSettingsInput.bindEvents();
    AppSettingsHotkey.bindEvents();
    bindAxisOverrideEvents();
    AppUpdate.bindEvents();
  }

  return {
    init,
    bindEvents,
    refreshSettingsPage,
    closeGamepadPanel,
    renderThemeForm,
    refreshAboutVersion,
    renderInputFollowStatus,
    syncAxisOverrideForm,
    endKeyCapture,
    isCapturing
  };
})();
