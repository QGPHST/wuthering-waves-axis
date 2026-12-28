/* ============================================================
 * 鸣潮可视化排轴器 · 使用文档入口与关于页 Star 提示
 *
 * 主窗口侧只做 UI：
 *   - 主页和编辑轴顶栏的「使用文档」按桌面桥打开独立小窗，浏览器模式回退新标签页
 *   - 关于页 Star 横幅按版本记忆关闭状态
 * 真正的窗口创建与外部链接在 desktop/guide-window.js 与 app-links-ipc.js。
 * ============================================================ */

const AppGuide = (function () {
  'use strict';

  const STAR_KEY = 'wwaxis_star_dismissed_version';
  const STAR_URL = 'https://github.com/QGPHST/wuthering-waves-axis';
  let els = null;
  let toastFn = null;
  let knownVersion = '';
  let closed = false;

  function cache() {
    if (els) return els;
    els = {
      editorGuide: document.getElementById('editor-guide'),
      homeGuide: document.getElementById('home-guide'),
      starBanner: document.getElementById('star-banner'),
      bilibiliOpen: document.getElementById('bilibili-open'),
      starOpen: document.getElementById('star-open'),
      starClose: document.getElementById('star-close'),
      version: document.getElementById('update-current-version')
    };
    return els;
  }

  function openGuide() {
    const bridge = window.wwDesktop;
    if (bridge && typeof bridge.openGuide === 'function') {
      Promise.resolve(bridge.openGuide()).catch(() => {
        if (toastFn) toastFn('无法打开使用文档，请检查安装目录中的 guide 文件夹');
      });
      return;
    }
    window.open('guide/index.html', '_blank', 'noopener');
  }

  async function currentVersion() {
    if (knownVersion) return knownVersion;
    const bridge = window.wwDesktop;
    if (bridge && typeof bridge.getAppVersion === 'function') {
      try {
        const result = await bridge.getAppVersion();
        if (result && result.ok && result.version) {
          knownVersion = String(result.version);
          return knownVersion;
        }
      } catch (err) { /* 回退到关于页快照 */ }
    }
    const el = cache().version;
    const value = el ? el.textContent.trim() : '';
    knownVersion = value && value !== '—' ? value.replace(/^v/, '') :
      document.querySelector('meta[name="wwaxis-version"]')?.content || '';
    return knownVersion;
  }

  async function syncStarBanner() {
    const banner = cache().starBanner;
    if (!banner || closed) return;
    let dismissed = '';
    try { dismissed = localStorage.getItem(STAR_KEY) || ''; } catch (err) { /* 隐私模式忽略 */ }
    const version = await currentVersion();
    banner.hidden = closed || (!!version && dismissed === version);
  }

  async function dismissStar() {
    const banner = cache().starBanner;
    if (!banner) return;
    closed = true;
    banner.hidden = true;
    const version = await currentVersion();
    try { localStorage.setItem(STAR_KEY, version || 'unknown'); } catch (err) { /* 隐私模式忽略 */ }
  }

  async function openBilibili() {
    const bridge = window.wwDesktop;
    if (!bridge) {
      window.open('https://space.bilibili.com/442026030', '_blank', 'noopener,noreferrer');
      return;
    }
    try {
      if ((await bridge.openBilibili())?.ok) return;
    } catch (err) { /* 桌面桥不可用 */ }
    if (toastFn) toastFn('无法打开 B 站主页，请稍后重试');
  }

  function openStar() {
    const bridge = window.wwDesktop;
    if (bridge && typeof bridge.openStar === 'function') {
      Promise.resolve(bridge.openStar()).catch(() => {});
      return;
    }
    window.open(STAR_URL, '_blank', 'noopener');
  }

  function init(options) {
    const opts = options && typeof options === 'object' ? options : {};
    toastFn = typeof opts.toast === 'function' ? opts.toast : null;
    const refs = cache();
    if (refs.editorGuide) refs.editorGuide.addEventListener('click', openGuide);
    if (refs.homeGuide) refs.homeGuide.addEventListener('click', openGuide);
    if (refs.bilibiliOpen) refs.bilibiliOpen.addEventListener('click', openBilibili);
    if (refs.starOpen) refs.starOpen.addEventListener('click', openStar);
    if (refs.starClose) refs.starClose.addEventListener('click', dismissStar);
  }

  return { init, syncStarBanner, openGuide };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = AppGuide;
