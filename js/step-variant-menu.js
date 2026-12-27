/* ============================================================
 * 鸣潮可视化排轴器 · 步骤右键「更换图标」子面板（1.1.0）
 *
 * 数据来自 StepVariant.menu（复用 SkillsPanelModel 分组与 CHARACTER_EXTRA_ICONS），
 * 不包含角色专属判断。面板挂在 body，默认紧邻主菜单右侧，靠边翻转 / 上下避让 /
 * 内部滚动；点击只回调形态键，由上层调用 Timeline.setStepVariant 原地替换。
 * 全局键盘与清理由本模块与 app-axis-editor-tools 协同：子面板打开时独享 Esc 第一层。
 * ============================================================ */

const StepVariantMenu = (function () {
  'use strict';

  const MENU_ID = 'step-variant-submenu';
  const GAP = 6;
  const MARGIN = 8;

  let el = null;
  let list = null;
  let anchor = null;
  let config = null;
  let items = [];
  let isOpen = false;

  function t(key) {
    return typeof I18n !== 'undefined' ? I18n.t(key) : key;
  }

  // 主菜单每次打开时调用：缺角色数据、切人 / 注释 / 未知动作、无合法变体均返回 null
  function inspect(step) {
    if (typeof StepVariant === 'undefined' || !step || typeof step !== 'object') return null;
    if (typeof getChar === 'function' && typeof step.charId === 'string' && step.charId && !getChar(step.charId)) {
      return null;
    }
    return StepVariant.menu(step);
  }

  function ensureEl() {
    if (el && el.isConnected) return el;
    el = document.createElement('div');
    el.id = MENU_ID;
    el.className = 'step-variant-menu';
    el.setAttribute('role', 'menu');
    el.hidden = true;
    list = document.createElement('div');
    list.className = 'step-variant-list';
    el.appendChild(list);
    document.body.appendChild(el);
    return el;
  }

  function rowsOf(info, currentOverride) {
    const char = typeof getChar === 'function' ? getChar(info.charId) : null;
    const color = char ? (ELEMENT_COLOR[char.element] || ELEMENT_COLOR.neutral) : ELEMENT_COLOR.neutral;
    const rawBase = typeof actionLabelFor === 'function'
      ? actionLabelFor(info.charId, info.action)
      : ((typeof ACTION_LABEL !== 'undefined' && ACTION_LABEL[info.action]) || info.action);
    const baseLabel = t(rawBase);
    const baseSrc = typeof resolveSkillIcon === 'function' ? (resolveSkillIcon(info.charId, info.action) || '') : '';
    const currentKey = currentOverride === undefined ? info.currentVariant : currentOverride;
    return info.options.map(option => {
      if (option.kind === 'base') {
        return {
          key: '', kind: 'base', action: info.action, label: baseLabel,
          src: baseSrc, fallback: (rawBase || '?').slice(0, 1), color,
          current: currentKey === ''
        };
      }
      const raw = option.label || option.key;
      return {
        key: option.key, kind: 'variant', action: option.action, label: t(raw),
        src: option.src || '', fallback: (raw || '?').slice(0, 1), color,
        current: currentKey === option.key
      };
    });
  }

  function createItem(row, index) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'skill-branch-item step-variant-item' + (row.kind === 'base' ? ' is-base' : '') +
      (row.current ? ' is-current' : '');
    btn.draggable = false;
    btn.tabIndex = -1;
    btn.dataset.variantKey = row.key;
    btn.dataset.variantKind = row.kind;
    if (row.kind === 'variant') btn.dataset.variant = row.key;
    btn.setAttribute('role', 'menuitemradio');
    btn.setAttribute('aria-checked', row.current ? 'true' : 'false');
    btn.setAttribute('aria-label', row.label);
    btn.title = row.label;

    const icon = document.createElement('span');
    icon.className = 'branch-icon';
    icon.style.background = row.color;
    if (row.src) {
      const img = document.createElement('img');
      img.src = row.src;
      img.alt = '';
      img.draggable = false;
      img.decoding = 'async';
      img.dataset.imgFallback = 'remove';
      icon.appendChild(img);
    }
    const initial = document.createElement('span');
    initial.textContent = row.fallback;
    icon.appendChild(initial);
    const name = document.createElement('span');
    name.className = 'branch-name';
    name.textContent = row.label;
    const check = document.createElement('span');
    check.className = 'step-variant-check';
    check.setAttribute('aria-hidden', 'true');
    btn.append(icon, name, check);

    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!isOpen || items[index] !== btn) return;
      const pick = config && config.onPick;
      const key = row.key;
      close();
      if (typeof pick === 'function') pick(key, row);
    });
    return btn;
  }

  function position(menu, btn, mainMenu) {
    const anchorRect = btn.getBoundingClientRect();
    const mainRect = mainMenu && mainMenu.getBoundingClientRect
      ? mainMenu.getBoundingClientRect() : anchorRect;
    const vw = window.innerWidth || document.documentElement.clientWidth || 0;
    const vh = window.innerHeight || document.documentElement.clientHeight || 0;
    const natural = menu.offsetWidth;
    const rightX = mainRect.right + GAP;
    const spaceRight = vw - MARGIN - rightX;
    const spaceLeft = mainRect.left - GAP - MARGIN;
    const useRight = spaceRight >= natural || spaceRight >= spaceLeft;
    btn.classList.toggle('opens-left', !useRight);
    if ((useRight ? spaceRight : spaceLeft) < natural) {
      const avail = Math.max(112, Math.min(natural, useRight ? spaceRight : spaceLeft, vw - 2 * MARGIN));
      menu.style.maxWidth = Math.floor(avail) + 'px';
    }
    const width = menu.offsetWidth;
    let left = useRight ? rightX : mainRect.left - GAP - width;
    left = Math.max(MARGIN, Math.min(vw - width - MARGIN, left));

    const maxH = Math.max(48, vh - 2 * MARGIN);
    if (menu.offsetHeight > maxH) {
      menu.classList.add('is-scroll');
      const chrome = Math.max(0, menu.offsetHeight - list.offsetHeight);
      list.style.maxHeight = Math.max(48, maxH - chrome) + 'px';
    }
    const height = menu.offsetHeight;
    let top = mainRect.top;
    if (top + height > vh - MARGIN) top = vh - height - MARGIN;
    top = Math.max(MARGIN, Math.min(top, vh - height - MARGIN));
    menu.style.left = Math.round(left) + 'px';
    menu.style.top = Math.round(top) + 'px';
  }

  function focusItem(index) {
    if (!items.length) return;
    const total = items.length;
    const item = items[((index % total) + total) % total];
    try { item.focus({ preventScroll: true }); } catch (err) { item.focus(); }
    if (el && el.classList.contains('is-scroll')) item.scrollIntoView({ block: 'nearest' });
  }

  function open(nextConfig) {
    if (!nextConfig || !nextConfig.anchor || !nextConfig.step) return false;
    const info = nextConfig.info || inspect(nextConfig.step);
    if (!info) return false;
    close();
    const menu = ensureEl();
    config = Object.assign({}, nextConfig, { info });
    anchor = nextConfig.anchor;
    const rows = rowsOf(info, nextConfig.currentVariant);
    items = rows.map((row, index) => createItem(row, index));
    list.replaceChildren(...items);
    list.scrollTop = 0;
    list.style.maxHeight = '';
    menu.classList.remove('is-scroll');
    menu.style.maxWidth = '';
    menu.setAttribute('aria-label', nextConfig.menuLabel || t('更换图标'));
    menu.hidden = false;
    isOpen = true;
    if (anchor.setAttribute) anchor.setAttribute('aria-expanded', 'true');
    position(menu, anchor, nextConfig.mainMenu || (anchor.closest ? anchor.closest('.ae-step-menu') : null));
    const current = Math.max(0, rows.findIndex(row => row.current));
    focusItem(current);
    return true;
  }

  function close(options) {
    const hadAnchor = anchor;
    if (hadAnchor) {
      hadAnchor.setAttribute('aria-expanded', 'false');
      hadAnchor.classList.remove('opens-left');
    }
    if (el) {
      el.hidden = true;
      el.classList.remove('is-scroll');
      el.style.left = '';
      el.style.top = '';
      el.style.maxWidth = '';
      if (list) {
        list.replaceChildren();
        list.style.maxHeight = '';
        list.scrollTop = 0;
      }
    }
    isOpen = false;
    config = null;
    anchor = null;
    items = [];
    if (options && options.restoreFocus && hadAnchor && hadAnchor.isConnected) {
      try { hadAnchor.focus({ preventScroll: true }); } catch (err) { hadAnchor.focus(); }
    }
  }

  function contains(node) {
    return !!(isOpen && el && node && (node === el || el.contains(node)));
  }

  function moveFocus(key) {
    const curIndex = items.indexOf(document.activeElement);
    if (curIndex < 0) { focusItem(0); return; }
    if (key === 'Home') { focusItem(0); return; }
    if (key === 'End') { focusItem(items.length - 1); return; }
    const cur = items[curIndex].getBoundingClientRect();
    let target = curIndex;
    let best = Infinity;
    items.forEach((item, index) => {
      if (index === curIndex) return;
      const r = item.getBoundingClientRect();
      const dx = r.left - cur.left;
      const dy = r.top - cur.top;
      let ok = false;
      if (key === 'ArrowRight') ok = dx > 1 && Math.abs(dy) < cur.height / 2;
      else if (key === 'ArrowLeft') ok = dx < -1 && Math.abs(dy) < cur.height / 2;
      else if (key === 'ArrowDown') ok = dy > 1 && Math.abs(dx) < cur.width / 2;
      else if (key === 'ArrowUp') ok = dy < -1 && Math.abs(dx) < cur.width / 2;
      if (!ok) return;
      const dist = Math.abs(dx) + Math.abs(dy);
      if (dist < best) { best = dist; target = index; }
    });
    if (target === curIndex) {
      const total = items.length;
      target = (key === 'ArrowRight' || key === 'ArrowDown')
        ? (curIndex + 1) % total : (curIndex - 1 + total) % total;
    }
    focusItem(target);
  }

  function stopKey(e) {
    e.preventDefault();
    e.stopPropagation();
    if (e.stopImmediatePropagation) e.stopImmediatePropagation();
  }

  function onKeyDown(e) {
    if (!isOpen || e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
    const target = e.target;
    if (target && target !== document.body && el && !el.contains(target) &&
        /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName || '')) return;
    const key = e.key;
    if (key === 'Escape' || key === 'Tab') {
      stopKey(e);
      close({ restoreFocus: true });
      return;
    }
    if (key === 'ArrowRight' || key === 'ArrowLeft' || key === 'ArrowUp' || key === 'ArrowDown' || key === 'Home' || key === 'End') {
      stopKey(e);
      moveFocus(key);
      return;
    }
    if ((key === 'Enter' || key === ' ') && !e.repeat) {
      stopKey(e);
      const index = items.indexOf(document.activeElement);
      if (index >= 0) items[index].click();
    }
  }

  document.addEventListener('keydown', onKeyDown, true);
  document.addEventListener('focusin', (e) => {
    if (!isOpen) return;
    const target = e.target;
    if (target && (el && el.contains(target) ||
        (config && config.mainMenu && config.mainMenu.contains(target)))) return;
    const dismiss = config && config.onDismiss;
    close();
    if (typeof dismiss === 'function') dismiss();
  }, true);

  return { inspect, open, close, contains, isOpen: () => isOpen };
})();
