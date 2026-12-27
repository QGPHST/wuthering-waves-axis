/* ============================================================
 * 鸣潮可视化排轴器 · 中英双语（i18n）
 *
 * 文案全部集中在本文件:
 *   EN       中文原文 → 英文译文（界面骨架按原文文本节点匹配）
 *   t(key)   动态文案: 代码里写中文 key，切到英文时自动替换
 *
 * 用法:
 *   I18n.init()                  启动时读取语言（localStorage 兜底）
 *   I18n.setLang('en')           切换语言并立即重绘文案
 *   I18n.apply(root)             对动态生成的新节点补一次翻译
 *
 * 主窗口语言写入 overlay-settings.json（app.language），
 * 悬浮窗通过 overlay:language 推送同步；浏览器模式用 localStorage。
 * ============================================================ */

const I18n = (function () {
  'use strict';

  const LANGS = ['zh', 'en'];
  const LANG_LABEL = { zh: '中文', en: 'English' };
  const STORAGE_KEY = 'wwaxis_lang';

  let lang = 'zh';
  const TEXT_ORIGIN = new WeakMap();
  const ATTR_ORIGIN = new WeakMap();
  const ATTRS = ['placeholder', 'title', 'aria-label', 'data-tip'];
  let observer = null;
  let pendingRoots = new Set();
  let scheduled = false;
  let applyDepth = 0;
  let titleZh = '';

  // 中文原文 → 英文
  // 静态界面文案在 data/i18n-en-base.js；动态数据只在首次需要英文时合并
  const EN = Object.assign({}, typeof I18N_EN_BASE !== 'undefined' ? I18N_EN_BASE : {});
  let dataMerged = false;

  /* ---------- 合并角色 / 机制 / 动态界面字典 ----------
   * data/i18n-en.js 由英文角色档案生成，单独维护，避免 i18n.js 膨胀
   * 中文模式不合并, 首次切英文 / 读取 EN 时再惰性构建
   */
  function mergeData() {
    if (dataMerged) return;
    dataMerged = true;
    if (typeof I18N_EN_NAMES === 'undefined') return;

    // 中文角色名 → 英文名（角色详情 / 列表 / 轴卡片直接按文本节点翻译）
    if (typeof CHARACTERS !== 'undefined' && Array.isArray(CHARACTERS)) {
      CHARACTERS.forEach(c => {
        const en = c && c.id ? I18N_EN_NAMES[c.id] : '';
        if (en && c.name) {
          EN[c.name] = en;
          // 头像缺图时的单字回退（列表 / 队伍 / 轴卡片）
          if (c.name.length > 1 && !EN[c.name[0]]) EN[c.name[0]] = en[0];
        }
      });
    }

    [I18N_EN_NOTES, I18N_EN_MARKS, I18N_EN_ROLES, I18N_EN_MECH, I18N_EN_UI]
      .forEach(dict => Object.assign(EN, dict || {}));

    // 悬浮窗只加载精简词典（无 I18N_EN_KITS），主窗口保留技能摘要翻译
    if (typeof I18N_EN_KITS !== 'undefined' && I18N_EN_KITS) {
      Object.keys(I18N_EN_KITS).forEach(id => {
        const zh = (typeof CHARACTER_KITS !== 'undefined' && CHARACTER_KITS[id]) || null;
        const en = I18N_EN_KITS[id] || {};
        if (!zh) return;
        ['resonance', 'lib', 'outro', 'core'].forEach(key => {
          if (zh[key] && en[key]) EN[zh[key]] = en[key];
        });
      });
    }
  }

  // 导出只读代理: 首次访问 I18n.EN 时才惰性合并, 中文模式不构建完整词典
  const EN_PUBLIC = new Proxy(EN, {
    get(target, prop, receiver) { mergeData(); return Reflect.get(target, prop, receiver); },
    has(target, prop) { mergeData(); return Reflect.has(target, prop); },
    ownKeys(target) { mergeData(); return Reflect.ownKeys(target); },
    getOwnPropertyDescriptor(target, prop) {
      mergeData();
      return Reflect.getOwnPropertyDescriptor(target, prop);
    }
  });

  function hasStorage() {
    try {
      return typeof localStorage !== 'undefined';
    } catch (err) {
      return false;
    }
  }

  function normalizeLang(value) {
    return LANGS.includes(value) ? value : 'zh';
  }

  function getLang() {
    return lang;
  }

  function t(key, params) {
    if (lang === 'en') mergeData();
    const text = lang === 'en' ? (EN[key] || key) : key;
    if (!params) return text;
    return Object.keys(params).reduce(
      (out, name) => out.split('{' + name + '}').join(String(params[name])),
      text
    );
  }

  function translate(value) {
    if (lang === 'zh' || !value) return value;
    mergeData();
    const raw = value.trim();
    if (!raw) return value;
    // 模板字符串常在行内元素之间换行；先折叠空白再做整句 / 规则匹配
    const normalized = raw.replace(/\s+/g, ' ');
    const lead = /^\s/.test(value) ? ' ' : '';
    const tail = /\s$/.test(value) ? ' ' : '';
    const wrap = text => lead + text + tail;

    const hit = EN[normalized];
    if (hit) return wrap(hit);
    const rules = typeof I18N_RULES !== 'undefined' ? I18N_RULES : [];
    for (let i = 0; i < rules.length; i += 1) {
      const match = normalized.match(rules[i][0]);
      if (match) return wrap(rules[i][1].apply(null, match));
    }
    return value;
  }

  function applyAttrs(root, doc) {
    const list = root.querySelectorAll ? [root].concat(Array.from(root.querySelectorAll('*'))) : [root];
    list.forEach(el => {
      if (!el || !el.getAttribute) return;
      ATTRS.forEach(attr => {
        if (!el.hasAttribute(attr)) return;
        let store = ATTR_ORIGIN.get(el);
        if (!store) {
          store = {};
          ATTR_ORIGIN.set(el, store);
        }
        const current = el.getAttribute(attr);
        const prev = store[attr];
        // 应用代码动态改了 title / placeholder 时, 当前值不再等于上次译文,
        // 视为新的原文, 避免被缓存里的旧原文覆盖回去
        const source = prev && current === prev.output ? prev.source : current;
        const output = translate(source);
        store[attr] = { source, output };
        if (current !== output) el.setAttribute(attr, output);
      });
    });
  }

  function apply(root) {
    if (typeof document === 'undefined') return 0;
    const target = root && root.nodeType === 1 ? root : document.body;
    if (!target) return 0;

    // 翻译自身会触发 characterData 变更；先断开观察器，避免微任务自循环
    if (observer) observer.disconnect();
    applyDepth += 1;
    try {
      const doc = target.ownerDocument || document;
      const view = doc.defaultView || { NodeFilter: null };
      if (!doc.createTreeWalker) return 0;

      const showText = (view.NodeFilter && view.NodeFilter.SHOW_TEXT) || 4;
      const accept = (view.NodeFilter && view.NodeFilter.FILTER_ACCEPT) || 1;
      const reject = (view.NodeFilter && view.NodeFilter.FILTER_REJECT) || 2;

      const walker = doc.createTreeWalker(target, showText, {
        acceptNode(node) {
          const parent = node.parentNode;
          if (!parent) return reject;
          const tag = (parent.tagName || '').toUpperCase();
          if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'TEXTAREA') return reject;
          if (parent.closest && parent.closest('[data-i18n-skip]')) return reject;
          return accept;
        }
      });

      const nodes = [];
      while (walker.nextNode()) nodes.push(walker.currentNode);
      nodes.forEach(node => {
        const current = node.nodeValue;
        const prev = TEXT_ORIGIN.get(node);
        const source = prev && current === prev.output ? prev.source : current;
        const output = translate(source);
        TEXT_ORIGIN.set(node, { source, output });
        if (current !== output) node.nodeValue = output;
      });

      applyAttrs(target, doc);
      return nodes.length;
    } finally {
      applyDepth -= 1;
      attach();
    }
  }

  // 渲染模块每次重建 DOM 后自动补翻译；切回中文时再由 setLang 统一还原
  function queueApply(node) {
    if (lang !== 'en') return;
    const el = node && node.nodeType === 3 ? node.parentNode : node;
    if (!el || el.nodeType !== 1) return;
    pendingRoots.add(el);
    if (scheduled) return;
    scheduled = true;
    const flush = () => {
      scheduled = false;
      const roots = Array.from(pendingRoots);
      pendingRoots = new Set();
      roots.forEach(root => { if (root.isConnected) apply(root); });
    };
    // 用微任务而不是 setTimeout：窗口失焦时定时器会被节流，动态面板会迟迟不翻译
    if (typeof queueMicrotask === 'function') queueMicrotask(flush);
    else Promise.resolve().then(flush);
  }

  const OBSERVE_OPTS = { childList: true, subtree: true, characterData: true };

  function attach() {
    // 中文模式不挂载观察器: 动态渲染不再触发任何整树扫描
    if (lang !== 'en') return;
    if (!observer || typeof document === 'undefined' || !document.body) return;
    observer.observe(document.body, OBSERVE_OPTS);
  }

  function watch(force) {
    if (lang !== 'en') {
      if (observer) {
        observer.disconnect();
        observer = null;
      }
      return;
    }
    if (typeof document === 'undefined' || !document.body) return;
    if (typeof MutationObserver === 'undefined') return;
    if (observer && force) {
      observer.disconnect();
      observer = null;
    }
    if (!observer) {
      observer = new MutationObserver(records => {
        if (lang !== 'en' || applyDepth > 0) return;
        records.forEach(record => {
          if (record.type === 'characterData') queueApply(record.target);
          else record.addedNodes.forEach(node => queueApply(node));
        });
      });
    }
    attach();
  }

  function applyTitle() {
    if (typeof document === 'undefined') return;
    if (!titleZh) titleZh = document.title;
    document.title = lang === 'en' ? (EN[titleZh] || titleZh) : titleZh;
  }

  function setLang(next, options) {
    const value = normalizeLang(next);
    const changed = value !== lang;
    // 启动时同步宿主语言且与当前一致: 无需再遍历整棵 DOM
    if (!changed && options && options.silent === true) return lang;
    lang = value;
    if (lang === 'en') mergeData();

    if (hasStorage()) {
      try { localStorage.setItem(STORAGE_KEY, lang); } catch (err) { /* 隐私模式忽略 */ }
    }
    if (typeof document !== 'undefined' && document.documentElement) {
      document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN';
    }
    apply(typeof document !== 'undefined' ? document.body : null);
    applyTitle();
    watch();

    if (changed && (!options || options.silent !== true) &&
      typeof document !== 'undefined' && document.dispatchEvent) {
      document.dispatchEvent(new CustomEvent('ww:language-changed', {
        detail: { lang }
      }));
    }
    return lang;
  }

  function init() {
    const previous = lang;
    let saved = 'zh';
    if (hasStorage()) {
      try { saved = localStorage.getItem(STORAGE_KEY) || 'zh'; } catch (err) { saved = 'zh'; }
    }
    lang = normalizeLang(saved);
    if (typeof document !== 'undefined') {
      // 启动时的语言也要同步到 <html lang>：英文排版样式与角色名 getter 都依赖它
      if (document.documentElement) {
        document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN';
      }
      // 首次打开时 HTML 已是中文，无需为全页每个节点建立翻译缓存。
      if (lang === 'en' || previous !== lang) apply(document.body);
      applyTitle();
      watch();
    }
    return lang;
  }

  return {
    LANGS,
    LANG_LABEL,
    EN: EN_PUBLIC,
    t,
    getLang,
    setLang,
    init,
    apply,
    translate
  };
})();

// Node（主进程 / 单测）可直接 require
if (typeof module !== 'undefined' && module.exports) module.exports = I18n;
