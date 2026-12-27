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

  /* ---------- 目录高亮 ---------- */

  if ('IntersectionObserver' in window) {
    const byId = new Map(tocLinks.map(link => [link.getAttribute('href').slice(1), link]));
    const observer = new IntersectionObserver(entries => {
      entries.forEach(entry => {
        if (!entry.isIntersecting) return;
        tocLinks.forEach(link => link.classList.remove('active'));
        const link = byId.get(entry.target.id);
        if (link) link.classList.add('active');
      });
    }, { rootMargin: '-18% 0px -72% 0px', threshold: 0 });
    sections.forEach(section => observer.observe(section));
  }

  tocLinks.forEach(link => {
    link.addEventListener('click', () => body.classList.remove('nav-open'));
  });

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
