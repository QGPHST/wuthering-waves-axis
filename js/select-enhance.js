/* ============================================================
 * 鸣潮可视化排轴器 · 主题化下拉选择
 *
 * 原生 <select> 的展开列表由操作系统绘制，无法跟随主题（白底 + 蓝色高亮），
 * 本模块把每个 select 包装成「按钮 + 主题化菜单」：
 *   - 原生 select 继续作为数据源（value / options / change 事件都不变）
 *   - 菜单使用主题变量（--bg-pop / --ink / --accent-soft / --shadow），换主题即时生效
 *   - 支持动态 options、disabled、键盘操作、点击外部 / 滚动关闭
 *
 * 用法: ThemedSelect.init()  // 主窗口启动时调用一次
 * 新增的动态 select 会被 MutationObserver 自动接管。
 * ============================================================ */

const ThemedSelect = (function () {
  'use strict';

  let seq = 0;
  let active = null;     // 当前打开的实例
  let observer = null;
  const instances = new Set();
  let languageBound = false;

  // 选项文案始终以中文原文为键：先缓存原文，再按当前语言翻译，
  // 避免「英文状态下重建菜单 → 切回中文无法还原」
  function translatedLabel(raw) {
    const zh = String(raw == null ? '' : raw);
    try {
      if (typeof I18n !== 'undefined' && I18n.getLang() === 'en') return I18n.t(zh);
    } catch (err) { /* 忽略 */ }
    return zh;
  }

  // 动态区域（如步骤面板）会反复替换 <select>：旧菜单挂在 body 下，
  // 若不在 select 被移除时清理，菜单及其事件闭包会一直滞留。
  function pruneDetached() {
    instances.forEach(state => {
      if (state.select.isConnected) return;
      state.destroy();
      instances.delete(state);
    });
  }

  // 语言切换只注册一个文档级监听，避免每个下拉各挂一份闭包。
  function bindLanguage() {
    if (languageBound || typeof document === 'undefined') return;
    languageBound = true;
    document.addEventListener('ww:language-changed', () => {
      pruneDetached();
      instances.forEach(state => {
        state.rebuild();
        if (!state.menu.hidden) state.positionMenu();
      });
    });
  }

  function enhanceAll(root) {
    const scope = root && root.querySelectorAll ? root : document;
    const list = Array.from(scope.querySelectorAll('select')).filter(el => !el.dataset.tsel);
    list.forEach(enhance);
    return list.length;
  }

  function enhance(select) {
    if (!select || select.dataset.tsel) return null;
    bindLanguage();
    select.dataset.tsel = '1';

    const id = 'tsel-' + (++seq);
    const wrapper = document.createElement('div');
    wrapper.className = 'tsel';

    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'tsel-trigger';
    trigger.setAttribute('role', 'combobox');
    trigger.setAttribute('aria-haspopup', 'listbox');
    trigger.setAttribute('aria-expanded', 'false');
    trigger.setAttribute('aria-controls', id);
    if (select.title) trigger.title = select.title;

    const labelText = document.createElement('span');
    labelText.className = 'tsel-label';

    const arrow = document.createElement('span');
    arrow.className = 'tsel-arrow';
    arrow.setAttribute('aria-hidden', 'true');
    arrow.textContent = '▾';

    trigger.appendChild(labelText);
    trigger.appendChild(arrow);

    const menu = document.createElement('div');
    menu.className = 'tsel-menu';
    menu.id = id;
    menu.setAttribute('role', 'listbox');
    menu.hidden = true;

    const state = { select, wrapper, trigger, menu, labelText, highlight: -1 };

    // 原生 select 保留在 DOM 里作为数据源，但视觉隐藏
    select.parentNode.insertBefore(wrapper, select);
    wrapper.appendChild(select);
    wrapper.appendChild(trigger);
    document.body.appendChild(menu);
    select.classList.add('tsel-native');

    /* ---------- 数据同步 ---------- */

    function optionLabel(option) {
      if (!option) return '';
      if (!option.dataset.tselZh) {
        option.dataset.tselZh = String(option.textContent || option.label || '').trim();
      }
      return translatedLabel(option.dataset.tselZh);
    }

    function syncTrigger() {
      const option = select.options[select.selectedIndex] || null;
      labelText.textContent = optionLabel(option) || '—';
      trigger.disabled = !!select.disabled;
      wrapper.classList.toggle('disabled', !!select.disabled);
      if (select.title) trigger.title = select.title;
    }

    function rebuild() {
      menu.textContent = '';
      Array.from(select.options).forEach((option, index) => {
        const item = document.createElement('div');
        item.className = 'tsel-option' + (option.selected ? ' selected' : '');
        item.setAttribute('role', 'option');
        item.dataset.index = String(index);
        item.setAttribute('aria-selected', option.selected ? 'true' : 'false');

        const text = document.createElement('span');
        text.textContent = optionLabel(option);
        const check = document.createElement('span');
        check.className = 'tsel-check';
        check.textContent = '✓';
        item.appendChild(text);
        item.appendChild(check);

        item.addEventListener('mouseenter', () => {
          state.highlight = index;
          paintHighlight();
        });
        item.addEventListener('click', () => choose(index));
        menu.appendChild(item);
      });

      syncTrigger();
    }

    function paintHighlight() {
      menu.querySelectorAll('.tsel-option').forEach(item => {
        item.classList.toggle('active', Number(item.dataset.index) === state.highlight);
      });
    }

    function choose(index) {
      if (!Number.isInteger(index)) return;
      if (index < 0 || index >= select.options.length) return;
      select.selectedIndex = index;
      syncTrigger();
      close();
      trigger.focus();
      select.dispatchEvent(new Event('change', { bubbles: true }));
    }

    /* ---------- 打开 / 关闭 ---------- */

    function positionMenu() {
      const rect = trigger.getBoundingClientRect();
      menu.style.minWidth = Math.max(120, Math.round(rect.width)) + 'px';
      menu.style.left = Math.round(rect.left) + 'px';
      menu.style.top = Math.round(rect.bottom + 4) + 'px';
      menu.style.fontSize = getComputedStyle(trigger).fontSize;
      // 下方空间不足时翻到上方
      const height = menu.offsetHeight;
      if (rect.bottom + 4 + height > window.innerHeight - 8) {
        menu.style.top = Math.max(8, Math.round(rect.top - 4 - height)) + 'px';
      }
    }

    function open() {
      if (select.disabled) return;
      if (active && active !== state) active.close();
      active = state;
      rebuild();
      state.highlight = select.selectedIndex;
      paintHighlight();
      menu.hidden = false;
      wrapper.classList.add('open');
      trigger.setAttribute('aria-expanded', 'true');
      positionMenu();
      const current = menu.querySelector('.tsel-option.active');
      if (current && current.scrollIntoView) current.scrollIntoView({ block: 'nearest' });
      document.addEventListener('pointerdown', onOutside, true);
      window.addEventListener('scroll', onScroll, true);
      window.addEventListener('resize', close);
    }

    function close() {
      if (menu.hidden) return;
      menu.hidden = true;
      wrapper.classList.remove('open');
      trigger.setAttribute('aria-expanded', 'false');
      document.removeEventListener('pointerdown', onOutside, true);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', close);
      if (active === state) active = null;
    }

    function onOutside(e) {
      if (wrapper.contains(e.target) || menu.contains(e.target)) return;
      close();
    }

    function onScroll(e) {
      if (menu.contains(e.target)) return;
      close();
    }

    function move(delta) {
      if (menu.hidden) return;
      const total = select.options.length;
      if (!total) return;
      let next = state.highlight + delta;
      if (next < 0) next = total - 1;
      if (next >= total) next = 0;
      state.highlight = next;
      paintHighlight();
      const current = menu.querySelector('.tsel-option.active');
      if (current && current.scrollIntoView) current.scrollIntoView({ block: 'nearest' });
    }

    /* ---------- 事件 ---------- */

    trigger.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (menu.hidden) open();
      else close();
    });

    trigger.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (menu.hidden) {
          open();
          return;
        }
        move(e.key === 'ArrowDown' ? 1 : -1);
        return;
      }
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        if (menu.hidden) open();
        else choose(state.highlight);
        return;
      }
      if (e.key === 'Escape' && !menu.hidden) {
        e.preventDefault();
        e.stopPropagation();
        close();
      }
      if (e.key === 'Tab') close();
    });

    // 点 label 文字也能打开（原生 select 被隐藏后 label for 不再可见）
    if (select.id) {
      const label = document.querySelector('label[for="' + select.id + '"]');
      if (label) {
        label.addEventListener('click', (e) => {
          if (select.disabled) return;
          e.preventDefault();
          open();
        });
      }
    }

    // 原生 select 的 value 是程序赋值（不触发 change），需要同步按钮文字
    try {
      const desc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
      if (desc && desc.get && desc.set) {
        Object.defineProperty(select, 'value', {
          configurable: true,
          get() { return desc.get.call(select); },
          set(next) {
            desc.set.call(select, next);
            syncTrigger();
          }
        });
      }
    } catch (err) { /* 极端环境不支持时退回 MutationObserver 同步 */ }

    const mo = new MutationObserver(() => {
      rebuild();
      if (!menu.hidden) positionMenu();
    });
    mo.observe(select, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['disabled', 'title']
    });

    state.rebuild = rebuild;
    state.positionMenu = positionMenu;
    state.close = close;
    state.destroy = () => {
      close();
      mo.disconnect();
      menu.remove();
      if (active === state) active = null;
    };
    instances.add(state);
    rebuild();
    return state;
  }

  function init() {
    if (typeof document === 'undefined') return 0;
    bindLanguage();
    const count = enhanceAll(document);
    if (!observer && document.body) {
      observer = new MutationObserver(records => {
        let removed = false;
        records.forEach(record => {
          if (record.removedNodes && record.removedNodes.length) removed = true;
          record.addedNodes.forEach(node => {
            if (node.nodeType !== 1) return;
            if (node.matches && node.matches('select')) enhance(node);
            if (node.querySelectorAll) enhanceAll(node);
          });
        });
        if (removed) pruneDetached();
      });
      observer.observe(document.body, { childList: true, subtree: true });
    }
    return count;
  }

  return { init, enhanceAll, enhance };
})();
