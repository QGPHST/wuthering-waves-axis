/* ============================================================
 * 鸣潮可视化排轴器 · 界面语言
 *
 * 中文 / English 切换:
 *   - 文案表在 js/i18n.js（EN 映射 + t()）
 *   - 选择结果写入 overlay-settings.json（app.language），悬浮窗同步
 *   - 浏览器模式回退到 localStorage
 * ============================================================ */

const AppLanguage = (function () {
  'use strict';

  let ctx = null;
  let booted = false;

  async function init(bridge) {
    ctx = bridge;
    I18n.init();
    syncSelect();

    // 桌面程序以设置文件为准（可能是另一台机器同步来的备份）
    if (window.wwDesktop && typeof window.wwDesktop.getLanguage === 'function') {
      try {
        const res = await window.wwDesktop.getLanguage();
        if (res && res.language && res.language !== I18n.getLang()) {
          I18n.setLang(res.language, { silent: true });
          syncSelect();
        }
      } catch (err) {
        console.warn('[i18n] 读取语言失败:', err.message);
      }
    }

    document.addEventListener('ww:language-changed', onChanged);
    booted = true;
    // 首屏可能在语言初始化前已渲染；统一重建一次动态列表（头像首字 / 角色名）
    refreshDynamic();
    // initModules 里后面的模块尚未初始化时，等本轮同步初始化结束后再补一次
    Promise.resolve().then(refreshDynamic);
  }

  function syncSelect() {
    const el = ctx && ctx.els ? ctx.els.setLanguage : null;
    if (el) el.value = I18n.getLang();
  }

  function onChanged(e) {
    const lang = (e.detail && e.detail.lang) || I18n.getLang();
    syncSelect();
    refreshDynamic();

    if (window.wwDesktop && typeof window.wwDesktop.setLanguage === 'function') {
      window.wwDesktop.setLanguage(lang).catch(err => {
        console.warn('[i18n] 保存语言失败:', err.message);
      });
    }
    if (booted && ctx && ctx.toast) {
      ctx.toast(lang === 'en' ? 'Language: English' : '界面语言：中文');
    }
  }

  // 语言切换后重建动态列表：头像回退首字 / 角色名 / 技能卡都会取当前语言
  function refreshDynamic() {
    const safe = fn => { try { fn(); } catch (err) { /* 模块尚未初始化时跳过 */ } };
    if (typeof AppRoster !== 'undefined') {
      safe(() => AppRoster.renderCategorySwitch && AppRoster.renderCategorySwitch());
      safe(() => AppRoster.renderCharList && AppRoster.renderCharList());
      safe(() => AppRoster.refreshChainStatus && AppRoster.refreshChainStatus());
    }
    if (typeof AppTeamBar !== 'undefined') safe(() => AppTeamBar.render && AppTeamBar.render());
    if (typeof AppSkillsPanel !== 'undefined') safe(() => AppSkillsPanel.render && AppSkillsPanel.render());
    if (typeof AppStepPanel !== 'undefined') safe(() => AppStepPanel.renderInspector && AppStepPanel.renderInspector());
    if (typeof Timeline !== 'undefined') {
      safe(() => {
        if (Timeline.render && ctx && ctx.els && ctx.els.timelineContainer) {
          Timeline.render(ctx.els.timelineContainer);
        }
      });
    }
    if (typeof AppCharDetail !== 'undefined') {
      safe(() => {
        if (ctx && ctx.els && ctx.els.modalChar && ctx.els.modalChar.classList.contains('on')) {
          AppCharDetail.render();
        }
      });
    }
    // 动态重建会生成新的中文文本节点；这里补一次整页翻译，避免依赖观察器时序
    if (I18n.getLang() === 'en') safe(() => I18n.apply(document.body));
  }

  function setLang(lang) {
    I18n.setLang(lang);
    syncSelect();
  }

  function bindEvents() {
    const el = ctx && ctx.els ? ctx.els.setLanguage : null;
    if (!el) return;
    el.addEventListener('change', () => setLang(el.value));
  }

  function refresh() {
    I18n.apply(document.body);
    syncSelect();
  }

  return { init, bindEvents, refresh, setLang, syncSelect };
})();
