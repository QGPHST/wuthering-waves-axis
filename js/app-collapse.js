/* ============================================================
 * 鸣潮可视化排轴器 · 设置页分区折叠
 *
 * 把每个 .settings-section 的内容包进可动画的 body：
 *   h3 可点击 / 回车切换，grid-template-rows 0fr ↔ 1fr，
 *   折叠状态存 localStorage，切换主题或语言不影响。
 * ============================================================ */

const AppCollapse = (function () {
  'use strict';

  const STORAGE_KEY = 'wwaxis_settings_collapsed_v1';

  function readCollapsed() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
      return Array.isArray(raw) ? raw.filter(key => typeof key === 'string') : [];
    } catch (err) {
      return [];
    }
  }

  function writeCollapsed(list) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(list.slice(0, 32)));
    } catch (err) { /* 隐私模式忽略 */ }
  }

  function sectionKey(title, index) {
    const text = String(title.textContent || '').replace(/\s+/g, ' ').trim();
    return text ? text.slice(0, 40) : 'section-' + index;
  }

  function setCollapsed(section, title, key, collapsed, persist) {
    section.classList.toggle('collapsed', !!collapsed);
    title.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
    if (persist) {
      const list = readCollapsed().filter(item => item !== key);
      if (collapsed) list.push(key);
      writeCollapsed(list);
    }
  }

  function setup(section, index, collapsedKeys) {
    if (section.dataset.collapseReady) return null;
    const title = section.querySelector('h3');
    if (!title) return null;

    section.dataset.collapseReady = '1';
    const key = sectionKey(title, index);

    // 内容包进 body / inner，以便做高度动画
    const body = document.createElement('div');
    body.className = 'settings-section-body';
    const inner = document.createElement('div');
    inner.className = 'settings-section-inner';
    while (title.nextSibling) inner.appendChild(title.nextSibling);
    body.appendChild(inner);
    section.appendChild(body);

    const chevron = document.createElement('span');
    chevron.className = 'section-chevron';
    chevron.setAttribute('aria-hidden', 'true');
    chevron.textContent = '▾';
    title.appendChild(chevron);

    title.classList.add('section-toggle');
    title.setAttribute('role', 'button');
    title.setAttribute('tabindex', '0');

    const toggle = () => {
      setCollapsed(section, title, key, !section.classList.contains('collapsed'), true);
    };
    title.addEventListener('click', toggle);
    title.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        toggle();
      }
    });

    // 首次渲染直接恢复状态，不播放动画
    const collapsed = collapsedKeys.includes(key);
    setCollapsed(section, title, key, collapsed, false);
    if (collapsed) {
      section.classList.add('no-collapse-anim');
      requestAnimationFrame(() => section.classList.remove('no-collapse-anim'));
    }
    return { section, title, key };
  }

  function init() {
    if (typeof document === 'undefined') return 0;
    const collapsedKeys = readCollapsed();
    const sections = Array.from(document.querySelectorAll('.settings-section'));
    sections.forEach((section, index) => setup(section, index, collapsedKeys));
    return sections.length;
  }

  return { init, readCollapsed };
})();
