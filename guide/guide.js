/* ============================================================
 * WWAxis 使用文档 · 轻量交互
 * 主题 / 搜索过滤 / 目录高亮 / 窄窗侧栏 / 键盘快捷键
 * 无外部依赖，不读取主程序存储，只使用本页 localStorage。
 * ============================================================ */

(function () {
  'use strict';

  const root = document.documentElement;
  const body = document.body;
  const search = document.getElementById('search');
  const searchCount = document.getElementById('search-count');
  const noResults = document.getElementById('no-results');
  const themeBtn = document.getElementById('theme-btn');
  const topBtn = document.getElementById('top-btn');
  const menuBtn = document.getElementById('menu-btn');
  const tocLinks = Array.from(document.querySelectorAll('#toc a'));
  const sections = Array.from(document.querySelectorAll('.doc-section'));
  const params = new URLSearchParams(location.search);
  const bg = params.get('bg') || '';

  function luminance(hex) {
    const m = /^#([0-9a-f]{6})$/i.exec(String(hex || ''));
    if (!m) return 0.8;
    const n = parseInt(m[1], 16);
    return (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  }

  function readStored() {
    try {
      const value = localStorage.getItem('wwaxis_guide_theme');
      return value === 'dark' || value === 'light' ? value : '';
    } catch (err) {
      return '';
    }
  }

  function initialTheme() {
    const stored = readStored();
    if (stored) return stored;
    if (bg) return luminance(bg) < 0.46 ? 'dark' : 'light';
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }

  function applyTheme(theme) {
    root.setAttribute('data-theme', theme);
    if (themeBtn) themeBtn.textContent = theme === 'dark' ? '切换浅色' : '切换深色';
  }

  let theme = initialTheme();
  applyTheme(theme);

  if (themeBtn) {
    themeBtn.addEventListener('click', () => {
      theme = theme === 'dark' ? 'light' : 'dark';
      applyTheme(theme);
      try { localStorage.setItem('wwaxis_guide_theme', theme); } catch (err) { /* 忽略 */ }
    });
  }

  /* ---------- 搜索过滤 ---------- */

  const normalized = sections.map(section => ({
    section,
    text: section.textContent.replace(/\s+/g, ' ').toLowerCase()
  }));

  function filter(query) {
    const value = String(query || '').trim().toLowerCase();
    body.classList.toggle('searching', !!value);
    let matches = 0;
    normalized.forEach(item => {
      const hit = !value || item.text.includes(value);
      item.section.classList.toggle('match', hit);
      if (hit) matches += 1;
    });
    groups.forEach(item => {
      item.group.hidden = !!value && !item.section.classList.contains('match');
    });
    scheduleHighlight();
    if (noResults) noResults.classList.toggle('active', !!value && matches === 0);
    if (searchCount) {
      searchCount.textContent = value
        ? (matches ? '匹配 ' + matches + ' 个章节' : '没有匹配章节')
        : '';
    }
    if (value && matches) {
      const first = normalized.find(item => item.section.classList.contains('match'));
      if (first) first.section.scrollIntoView({ block: 'start', behavior: 'smooth' });
    }
  }

  if (search) {
    search.addEventListener('input', () => filter(search.value));
    search.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        search.value = '';
        filter('');
        search.blur();
      }
    });
  }

  document.addEventListener('keydown', event => {
    const typing = event.target && (event.target.tagName === 'INPUT' || event.target.tagName === 'TEXTAREA');
    if (typing) return;
    if (event.key === '/' && search) {
      event.preventDefault();
      search.focus();
      search.select();
    } else if (event.key === 'Escape') {
      body.classList.remove('nav-open');
    }
  });

  /* ---------- 按正文层级生成目录 ---------- */

  const groups = tocLinks.map(link => {
    const section = document.getElementById(link.hash.slice(1));
    const group = document.createElement('div');
    group.className = 'toc-group';
    link.replaceWith(group);
    group.append(link);
    const headings = Array.from(section.querySelectorAll('h3'));
    const children = [];
    function navigate() {
      body.classList.remove('nav-open');
      expand(true);
      scheduleHighlight();
    }
    link.addEventListener('click', navigate);
    if (!headings.length) return { group, section, link, children, expand: () => {} };

    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'toc-toggle';
    const list = document.createElement('div');
    list.className = 'toc-children';
    list.id = 'toc-' + section.id;
    toggle.setAttribute('aria-controls', list.id);
    function expand(open) {
      if (!headings.length) return;
      list.hidden = !open;
      toggle.setAttribute('aria-expanded', String(open));
      toggle.setAttribute('aria-label', (open ? '收起' : '展开') + link.textContent + '子目录');
    }
    expand(false);
    toggle.addEventListener('click', () => expand(list.hidden));
    group.append(toggle, list);
    headings.forEach((heading, index) => {
      if (!heading.id) heading.id = section.id + '-sub-' + (index + 1);
      const child = document.createElement('a');
      child.href = '#' + heading.id;
      child.textContent = heading.textContent.trim();
      child.addEventListener('click', navigate);
      list.append(child);
      children.push({ heading, child });
    });
    return { group, section, link, children, expand };
  });

  const sidebar = document.getElementById('sidebar');
  const header = document.querySelector('.doc-head');
  let current;
  let active;
  let frame = 0;

  function highlight() {
    frame = 0;
    const visible = groups.filter(item => !item.group.hidden);
    const headerBottom = header.getBoundingClientRect().bottom;
    const line = headerBottom + 32;
    const bottom = window.scrollY + window.innerHeight >= root.scrollHeight - 1;
    const next = visible.findLast(item => item.section.getBoundingClientRect().top <= line) || visible[0];
    let target = next;
    if (bottom && window.scrollY > 0) {
      target = visible.find(item => item.link.hash === location.hash && item.section.getBoundingClientRect().top >= headerBottom)
        || visible.at(-1);
    }
    if (current !== target) {
      current?.link.classList.remove('active');
      current = target;
      current?.link.classList.add('active');
      current?.expand(true);
    }
    const sub = current?.children.findLast(item => item.heading.getBoundingClientRect().top <= line);
    const pinned = bottom && current?.children.find(item =>
      item.child.hash === location.hash && item.heading.getBoundingClientRect().top >= headerBottom);
    const selected = (pinned || sub)?.child || current?.link;
    if (active === selected) return;
    active?.removeAttribute('aria-current');
    active = selected;
    if (!active) return;
    active.setAttribute('aria-current', 'location');
    const row = active.offsetHeight ? active : current.link;
    const rect = row.getBoundingClientRect();
    if (rect.top < 0) sidebar.scrollTop += rect.top - 8;
    else if (rect.bottom > sidebar.clientHeight) sidebar.scrollTop += rect.bottom - sidebar.clientHeight + 8;
  }

  function scheduleHighlight() {
    if (!frame) frame = requestAnimationFrame(highlight);
  }
  window.addEventListener('scroll', scheduleHighlight, { passive: true });
  window.addEventListener('resize', scheduleHighlight);
  window.addEventListener('hashchange', scheduleHighlight);
  // 标题换行时同步更新目录跳转、搜索定位和当前章节高亮。
  function syncHeaderHeight() {
    root.style.scrollPaddingTop = header.offsetHeight + 'px';
    scheduleHighlight();
  }
  syncHeaderHeight();
  new ResizeObserver(syncHeaderHeight).observe(header);

  /* ---------- 窄窗侧栏 / 回到顶部 ---------- */

  if (menuBtn) {
    menuBtn.addEventListener('click', () => body.classList.toggle('nav-open'));
  }

  document.addEventListener('click', event => {
    if (!body.classList.contains('nav-open')) return;
    if (event.target.closest('#sidebar') || event.target.closest('#menu-btn')) return;
    body.classList.remove('nav-open');
  });

  if (topBtn) {
    topBtn.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));
  }

  if (location.hash) {
    const target = document.getElementById(location.hash.slice(1));
    if (target) target.scrollIntoView({ block: 'start' });
  }
})();
