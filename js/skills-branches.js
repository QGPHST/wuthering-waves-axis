/* ============================================================
 * 鸣潮可视化排轴器 · 工作区技能栏多形态分支弹层（1.1.0）
 *
 * 数据驱动：角色在 CHARACTER_EXTRA_ICONS 登记合法 [素材键, 名称, 基础动作] 后，
 * 对应基础技能卡自动获得分支入口，不包含任何角色专属判断。
 * 交互：悬停 / 键盘 ↑ 在主卡上方展开弹层；点击主卡插入基础技能；点击或拖拽分支项插入对应形态。
 * 共享层只维护唯一弹层节点与一次性全局监听，开关 / 切换时清理定时器与选中态。
 * ============================================================ */

const SkillsBranches = (function () {
  'use strict';

  const MENU_ID = 'skill-branch-menu';
  const OPEN_DELAY = 60;
  const CLOSE_DELAY = 180;
  const MENU_GAP = 13;
  const VIEW_MARGIN = 8;
  const defs = new WeakMap();
  const state = {
    el: null, trigger: null, def: null, items: [], options: [],
    openTimer: 0, closeTimer: 0, dragging: null, suppressHover: false, bound: false
  };

  function t(key, params) {
    return typeof I18n !== 'undefined' ? I18n.t(key, params) : key;
  }

  function clearTimer(name) {
    if (!state[name]) return;
    clearTimeout(state[name]);
    state[name] = 0;
  }

  function clearTimers() {
    clearTimer('openTimer');
    clearTimer('closeTimer');
  }

  function setExpanded(trigger, on) {
    if (trigger && trigger.setAttribute) trigger.setAttribute('aria-expanded', on ? 'true' : 'false');
  }

  function optionList(def) {
    const list = [{
      kind: 'base', action: def.action, label: def.label || def.action || '',
      src: def.iconSrc || '', fallback: def.iconText || (def.label || '?').slice(0, 1)
    }];
    (def.variants || []).forEach(variant => {
      list.push({
        kind: 'variant', action: variant.action, key: variant.key,
        label: variant.label || variant.key, src: variant.src || '',
        fallback: (variant.label || variant.key || '?').slice(0, 1)
      });
    });
    return list;
  }

  function payloadFor(def, option) {
    if (option.kind === 'base') {
      return def.payload || { type: 'skill', charId: def.charId, action: def.action };
    }
    return { type: 'skill', charId: def.charId, action: option.action, variant: option.key };
  }

  function ensureMenu() {
    if (state.el && state.el.isConnected) return state.el;
    const el = document.createElement('div');
    el.id = MENU_ID;
    el.className = 'skill-branch-menu';
    el.setAttribute('role', 'menu');
    el.hidden = true;
    el.addEventListener('pointerenter', () => {
      clearTimers();
    });
    el.addEventListener('pointerleave', () => scheduleClose());
    document.body.appendChild(el);
    state.el = el;
    return el;
  }

  function positionMenu(trigger) {
    const menu = state.el;
    if (!menu || !trigger) return;
    const list = menu.firstElementChild;
    list.style.maxHeight = '';
    menu.classList.remove('is-scroll');
    const rect = trigger.getBoundingClientRect();
    const width = menu.offsetWidth;
    const vw = window.innerWidth || document.documentElement.clientWidth || 0;
    const center = rect.left + rect.width / 2;
    let left = Math.round(center - width / 2);
    left = Math.max(VIEW_MARGIN, Math.min(vw - width - VIEW_MARGIN, left));
    // 优先在角色与插入提示之间平移，仍放不下时才上移一行。
    const head = trigger.closest('.c2-bar')?.querySelector('.c2-skills-head');
    let gap = MENU_GAP;
    if (head) {
      const modes = head.querySelector('.character-modes');
      const boundary = modes || head.firstElementChild;
      const minLeft = Math.max(Math.ceil(boundary.getBoundingClientRect().right) + (modes ? 8 : 0), center - width + 18);
      const maxLeft = Math.min(Math.floor(head.lastElementChild.getBoundingClientRect().left) - width, center - 18);
      if (minLeft <= maxLeft) left = Math.max(minLeft, Math.min(maxLeft, left));
      else gap = Math.ceil(rect.top - head.getBoundingClientRect().top + 8);
    }
    menu.style.setProperty('--branch-gap', gap + 'px');
    // 上方放不下时在弹层内滚动，避免遮挡或漏项
    const available = Math.max(100, Math.floor(rect.top - gap - VIEW_MARGIN));
    if (menu.offsetHeight > available) {
      menu.classList.add('is-scroll');
      list.style.maxHeight = (available - (menu.offsetHeight - list.offsetHeight)) + 'px';
    }
    let top = Math.round(rect.top - menu.offsetHeight - gap);
    if (top < VIEW_MARGIN) top = VIEW_MARGIN;
    menu.style.left = left + 'px';
    menu.style.top = top + 'px';
    const arrow = Math.max(18, Math.min(width - 18, Math.round(center - left)));
    menu.style.setProperty('--branch-arrow', arrow + 'px');
  }

  function focusItem(index) {
    if (!state.items.length) return;
    const total = state.items.length;
    const item = state.items[((index % total) + total) % total];
    try { item.focus({ preventScroll: true }); } catch (err) { item.focus(); }
    if (state.el.classList.contains('is-scroll')) item.scrollIntoView({ block: 'nearest' });
  }

  function close(options) {
    const trigger = state.trigger;
    const active = document.activeElement;
    const focusInMenu = !!(state.el && active && state.el.contains(active));
    clearTimers();
    if (state.dragging) {
      state.dragging.classList.remove('dragging');
      state.dragging = null;
    }
    if (trigger) setExpanded(trigger, false);
    if (state.el) {
      state.el.hidden = true;
      state.el.classList.remove('is-scroll');
      state.el.replaceChildren();
    }
    state.trigger = null;
    state.def = null;
    state.items = [];
    state.options = [];
    if (options && options.restoreFocus && trigger && trigger.isConnected && (focusInMenu || active === trigger)) {
      try { trigger.focus({ preventScroll: true }); } catch (err) { trigger.focus(); }
    }
  }

  function openMenu(trigger, focusMode) {
    const def = defs.get(trigger);
    if (!trigger.isConnected || !def || !def.variants || !def.variants.length) return;
    // 延迟悬停回调也需要复核遮挡层，避免在抽屉或对话框后重新弹出。
    if (document.querySelector('.ae-step-menu.on, .modal-overlay.on, #character-drawer-root.on')) return;
    if (state.trigger === trigger && state.el && !state.el.hidden) {
      if (focusMode === 'first') focusItem(0);
      return;
    }
    clearTimers();
    if (state.trigger && state.trigger !== trigger) setExpanded(state.trigger, false);
    const menu = ensureMenu();
    state.trigger = trigger;
    state.def = def;
    state.options = optionList(def);
    state.items = state.options.map((option, index) => createItem(def, option, index));
    menu.setAttribute('aria-label', t('技能分支'));
    const list = document.createElement('div');
    list.className = 'skill-branch-list';
    list.append(...state.items);
    menu.replaceChildren(list);
    if (typeof I18n !== 'undefined' && typeof I18n.apply === 'function') I18n.apply(menu);
    menu.hidden = false;
    setExpanded(trigger, true);
    positionMenu(trigger);
    if (focusMode === 'first') focusItem(0);
    else if (focusMode === 'last') focusItem(state.items.length - 1);
  }

  function createItem(def, option, index) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.draggable = true;
    btn.className = 'skill-branch-item' + (option.kind === 'base' ? ' is-base' : '');
    btn.setAttribute('role', 'menuitem');
    btn.tabIndex = -1;
    btn.dataset.branchIndex = String(index);
    btn.dataset.branchKind = option.kind;
    btn.dataset.branchAction = option.action;
    if (option.kind === 'variant') btn.dataset.branchVariant = option.key;
    const iconBg = def.iconBg || 'var(--bg-hover)';
    btn.innerHTML =
      '<span class="branch-icon" style="background:' + esc(iconBg) + '">' +
      (option.src ? '<img src="' + esc(option.src) + '" alt="" draggable="false" loading="lazy" decoding="async" data-img-fallback="remove">' : '') +
      '<span>' + esc(option.fallback) + '</span></span>' +
      '<span class="branch-name">' + esc(option.label) + '</span>';
    btn.title = option.label;
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!state.dragging && state.items[index] === btn) choose(index);
    });
    btn.addEventListener('dragstart', (e) => startDrag(e, btn, payloadFor(def, option)));
    btn.addEventListener('dragend', () => endItemDrag(btn));
    return btn;
  }

  function choose(index) {
    const def = state.def;
    const option = state.options[index];
    if (!def || !option) return;
    const payload = payloadFor(def, option);
    const onPick = def.onPick;
    // 选择后技能栏会重建，指针未移动前不让新卡片立刻重新展开
    state.suppressHover = true;
    close();
    if (typeof onPick === 'function') onPick(payload);
  }

  function startDrag(e, source, payload) {
    state.dragging = source;
    clearTimers();
    source.classList.add('dragging');
    // 其他监听器取消原生 dragstart 时，浏览器不会再发送 dragend。
    setTimeout(() => { if (e.defaultPrevented) endItemDrag(source); }, 0);
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'copy';
      e.dataTransfer.setData('text/plain', JSON.stringify({ source: 'skill-card', payload }));
    }
  }

  function endItemDrag(btn) {
    if (state.dragging === btn) close();
  }

  function scheduleOpen(trigger) {
    if (state.dragging || state.suppressHover || !defs.has(trigger)) return;
    if (document.querySelector('.ae-step-menu.on, .modal-overlay.on, #character-drawer-root.on')) return;
    clearTimer('closeTimer');
    if (state.trigger === trigger) return;
    clearTimer('openTimer');
    if (state.trigger) {
      openMenu(trigger);
      return;
    }
    state.openTimer = setTimeout(() => {
      state.openTimer = 0;
      if (!state.dragging) openMenu(trigger);
    }, OPEN_DELAY);
  }

  function focusInMenu() {
    const active = document.activeElement;
    return !!(state.el && active && state.el.contains(active));
  }

  function scheduleClose() {
    clearTimer('openTimer');
    if (state.dragging || !state.trigger) return;
    if (focusInMenu()) return;
    if (state.closeTimer) return;
    state.closeTimer = setTimeout(() => {
      state.closeTimer = 0;
      if (state.dragging || focusInMenu()) return;
      close();
    }, CLOSE_DELAY);
  }

  function stopKey(e) {
    e.preventDefault();
    e.stopPropagation();
    if (e.stopImmediatePropagation) e.stopImmediatePropagation();
  }

  function moveFocus(key) {
    const items = state.items;
    if (!items.length) return;
    let index = items.indexOf(document.activeElement);
    if (index < 0) index = 0;
    const cur = items[index].getBoundingClientRect();
    const pick = (accept, fallback) => {
      let best = fallback;
      let score = Infinity;
      items.forEach((item, i) => {
        if (i === index) return;
        const r = item.getBoundingClientRect();
        if (!accept(r)) return;
        const dist = Math.abs((r.left + r.width / 2) - (cur.left + cur.width / 2)) +
          Math.abs((r.top + r.height / 2) - (cur.top + cur.height / 2));
        if (dist < score) { score = dist; best = i; }
      });
      return best;
    };
    let target = index;
    if (key === 'ArrowRight') target = pick(r => r.left >= cur.right - 1, index + 1 < items.length ? index + 1 : 0);
    else if (key === 'ArrowLeft') target = pick(r => r.right <= cur.left + 1, index > 0 ? index - 1 : items.length - 1);
    else if (key === 'ArrowDown') target = pick(r => r.top >= cur.bottom - 1, index + 1 < items.length ? index + 1 : 0);
    else if (key === 'ArrowUp') target = pick(r => r.bottom <= cur.top + 1, index > 0 ? index - 1 : items.length - 1);
    focusItem(target);
  }

  function activateFocused() {
    const index = state.items.indexOf(document.activeElement);
    if (index >= 0) state.items[index].click();
  }

  function onKeyDown(e) {
    if (e.isComposing || e.keyCode === 229) return;
    const key = e.key;
    if (key === 'Escape') clearTimer('openTimer');
    if (state.trigger && key === 'Escape') {
      stopKey(e);
      close({ restoreFocus: true });
      return;
    }
    if (!state.trigger) {
      const trigger = e.target && e.target.closest ? e.target.closest('.skill-card.sk-branch') : null;
      if (!trigger || !defs.has(trigger)) return;
      if (key === 'ArrowUp') {
        stopKey(e);
        openMenu(trigger, 'first');
        return;
      }
      if (key === 'Enter' || key === ' ') {
        stopKey(e);
        if (!e.repeat) trigger.click();
      }
      return;
    }
    if (state.el && e.target && state.el.contains(e.target)) {
      if (key === 'Tab') { close(); return; }
      stopKey(e);
      if (key === 'ArrowLeft' || key === 'ArrowRight' || key === 'ArrowUp' || key === 'ArrowDown') {
        moveFocus(key);
      } else if (key === 'Home') {
        focusItem(0);
      } else if (key === 'End') {
        focusItem(state.items.length - 1);
      } else if ((key === 'Enter' || key === ' ') && !e.repeat) {
        activateFocused();
      }
      return;
    }
    const trigger = e.target && e.target.closest ? e.target.closest('.skill-card.sk-branch') : null;
    if (trigger && trigger === state.trigger) {
      if (key === 'ArrowDown' || key === 'ArrowUp') {
        stopKey(e);
        focusItem(key === 'ArrowDown' ? 0 : state.items.length - 1);
      } else if (key === 'Enter' || key === ' ') {
        stopKey(e);
        if (!e.repeat) trigger.click();
      }
    }
  }

  function onPointerDown(e) {
    state.suppressHover = false;
    if (!state.trigger) return;
    const target = e.target;
    if (state.el && target && state.el.contains(target)) return;
    if (state.trigger && target && state.trigger.contains(target)) return;
    close();
  }

  function onFocusIn(e) {
    if (!state.trigger) return;
    const target = e.target;
    if (!target) return;
    if (state.el && state.el.contains(target)) return;
    if (state.trigger && state.trigger.contains(target)) return;
    close();
  }

  function onScroll(e) {
    if (!state.trigger || state.dragging) return;
    if (state.el && state.el.contains(e.target)) return;
    close();
  }

  function onClickOutside(e) {
    if (!state.trigger) return;
    const target = e.target;
    if (state.el && target && state.el.contains(target)) return;
    if (state.trigger && target && state.trigger.contains(target)) return;
    close();
  }

  function bindGlobal() {
    if (state.bound) return;
    state.bound = true;
    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('pointermove', () => { state.suppressHover = false; }, true);
    document.addEventListener('click', onClickOutside, true);
    document.addEventListener('focusin', onFocusIn, true);
    document.addEventListener('scroll', onScroll, true);
    window.addEventListener('blur', () => close());
    window.addEventListener('resize', () => close());
  }

  function createCard(def) {
    const variants = Array.isArray(def.variants) ? def.variants.slice() : [];
    const el = document.createElement('div');
    const extra = def.extraClass ? ' ' + def.extraClass : '';
    el.className = 'skill-card c2-card' + (def.isSwitch ? ' sk-switch' : '') + extra +
      (variants.length ? ' sk-branch' : '');
    if (def.action) {
      el.dataset.c2Action = def.action;
      el.dataset.action = def.action;
    }
    if (def.charId) el.dataset.charId = def.charId;
    if (variants.length) el.dataset.branchCount = String(variants.length);
    const keyLabel = def.keyLabel ? String(def.keyLabel) : '';
    const cdText = def.cdText ? String(def.cdText) : '';
    const cdHtml = (keyLabel ? '<kbd>' + esc(keyLabel) + '</kbd>' : '') +
      (keyLabel && cdText ? ' ' : '') +
      (cdText ? '<span class="sk-cd-text">' + esc(cdText) + '</span>' : '');
    el.innerHTML =
      '<div class="sk-icon" style="background:' + esc(def.iconBg || 'var(--bg-hover)') + '">' +
      (def.iconSrc ? '<img src="' + esc(def.iconSrc) + '" alt="" draggable="false" loading="lazy" decoding="async" data-img-fallback="remove">' : '') +
      '<span>' + esc(def.iconText || '') + '</span></div>' +
      '<div class="sk-info"><div class="sk-name">' + esc(def.label || '') + '</div>' +
      '<div class="sk-cd">' + cdHtml + '</div></div>';
    const nameEl = el.querySelector('.sk-name');
    const cdEl = el.querySelector('.sk-cd');
    const nameText = nameEl ? (nameEl.textContent || '').trim() : '';
    const cdLine = cdEl ? (cdEl.textContent || '').trim() : '';
    el.title = cdLine ? nameText + ' · ' + cdLine : nameText;

    if (def.payload && !def.isNote) {
      el.draggable = true;
      el.addEventListener('dragstart', (e) => {
        close();
        startDrag(e, el, def.payload);
      });
      el.addEventListener('dragend', () => endItemDrag(el));
    } else {
      el.draggable = false;
    }
    el.addEventListener('click', () => {
      const onPick = def.onPick;
      const payload = def.payload;
      // 点击主卡后技能栏重建时，避免静止指针触发新卡的 pointerenter 再次展开
      state.suppressHover = true;
      close();
      if (typeof onPick === 'function') onPick(payload);
    });
    if (variants.length) {
      defs.set(el, Object.assign({}, def, { variants }));
      el.tabIndex = 0;
      el.setAttribute('role', 'button');
      el.setAttribute('aria-haspopup', 'menu');
      el.setAttribute('aria-expanded', 'false');
      el.setAttribute('aria-controls', MENU_ID);
      el.addEventListener('pointerenter', (e) => {
        if (e.pointerType === 'touch') return;
        scheduleOpen(el);
      });
      el.addEventListener('pointerleave', () => scheduleClose());
    }
    return el;
  }

  bindGlobal();
  return { createCard, close, isOpen: () => !!state.trigger };
})();
