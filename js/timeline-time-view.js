/* ============================================================
 * 鸣潮可视化排轴器 · 工作区时间轴视图（UI-03）
 *
 * 时间关系与卡片几何共用同一套映射:
 *   - 每步宽度 = max(时长 × px/s, 最小可读宽度)
 *   - 卡片起点、刻度、虚拟占位、定位与拖拽落点全部读取同一份 layout.items
 *   - 短步被撑宽时，其内部时间仍线性映射到卡片宽度（刻度不会与卡片错位）
 *
 * 仅用于工作区/经典内嵌时间轴的 time 模式；其它视图仍走原卡片渲染。
 * ============================================================ */

const TimelineTimeView = (function () {
  'use strict';

  const MIN_BLOCK_W = 104;
  const BLOCK_GAP = 4;
  const BLOCK_HEIGHT = 80;
  const TICK_STEPS = [1, 2, 5, 10, 15, 30, 60];

  const t = (key, params) => (typeof I18n !== 'undefined' && I18n.t ? I18n.t(key, params) : key);
  const baseTips = new WeakMap();

  function normalizeDuration(value) {
    const n = typeof value === 'string' && value.trim() ? Number(value) : value;
    return Number.isFinite(n) && n >= 0 ? n : 0.5;
  }

  // 纯坐标计算: 返回 items / ticks / totalWidth 与 time→px 映射。
  // 传入 reuse 时复用同一批 items / ticks 对象，供原地刷新降低分配。
  function layout(durations, pxPerSec, reuse) {
    const pps = Number(pxPerSec) > 0 ? Number(pxPerSec) : 40;
    const items = reuse && Array.isArray(reuse.items) ? reuse.items : [];
    const list = Array.isArray(durations) ? durations : [];
    let time = 0;
    let x = 0;
    for (let index = 0; index < list.length; index += 1) {
      const duration = normalizeDuration(list[index]);
      const width = Math.max(duration * pps, MIN_BLOCK_W);
      const item = items[index] || (items[index] = {});
      item.index = index;
      item.start = time;
      item.end = time + duration;
      item.duration = duration;
      item.x = x;
      item.width = width;
      time += duration;
      x += width + BLOCK_GAP;
    }
    items.length = list.length;
    const contentWidth = items.length ? x - BLOCK_GAP : 0;
    const totalTime = time;

    function xForTime(target) {
      const sec = Number(target);
      if (!Number.isFinite(sec) || sec <= 0) return 0;
      if (!items.length) return sec * pps;
      if (sec <= totalTime + 1e-9) {
        let lo = 0;
        let hi = items.length - 1;
        while (lo < hi) {
          const mid = (lo + hi + 1) >> 1;
          if (items[mid].start <= sec + 1e-9) lo = mid;
          else hi = mid - 1;
        }
        const item = items[lo];
        const span = item.end - item.start;
        const ratio = span > 1e-9 ? Math.min(1, Math.max(0, (sec - item.start) / span)) : 0;
        return item.x + ratio * item.width;
      }
      return contentWidth + (sec - totalTime) * pps;
    }

    // 刻度依据实际显示密度抽稀：短步撑宽后仍能显示 0 秒与后续刻度
    const avgPps = totalTime > 0 && contentWidth > 0 ? contentWidth / totalTime : pps;
    const rawStep = 120 / Math.max(avgPps, 1);
    const tickStep = TICK_STEPS.find(step => step >= rawStep) || 60;
    const spanEnd = Math.max(totalTime, 5);
    const ticks = reuse && Array.isArray(reuse.ticks) ? reuse.ticks : [];
    let tickCount = 0;
    let lastTickXSeen = 0;
    for (let sec = 0; sec <= spanEnd + 1e-9; sec += tickStep) {
      const rounded = Math.round(sec * 10) / 10;
      const left = xForTime(rounded);
      // 连续极短步会拉高平均密度，长步内部仍需留足标签宽度。
      if (!tickCount || left - lastTickXSeen >= 48) {
        const tick = ticks[tickCount] || (ticks[tickCount] = {});
        tick.sec = rounded;
        tick.x = left;
        lastTickXSeen = left;
        tickCount += 1;
      }
    }
    ticks.length = tickCount;
    const lastTickX = ticks.length ? ticks[ticks.length - 1].x : 0;
    const totalWidth = Math.max(contentWidth, lastTickX + 32);

    if (reuse) {
      reuse.items = items;
      reuse.ticks = ticks;
    }
    return {
      items,
      ticks,
      totalTime,
      contentWidth,
      totalWidth,
      tickStep,
      pxPerSec: pps,
      minWidth: MIN_BLOCK_W,
      gap: BLOCK_GAP,
      height: BLOCK_HEIGHT,
      xForTime
    };
  }

  function buildRuler(layoutInfo) {
    const ruler = document.createElement('div');
    ruler.className = 'time-ruler';
    ruler.style.width = layoutInfo.totalWidth + 'px';
    layoutInfo.ticks.forEach(tickInfo => {
      const tick = document.createElement('div');
      tick.className = 'time-tick';
      if (tickInfo.sec === 0) tick.classList.add('at-start');
      tick.style.left = tickInfo.x + 'px';
      tick.textContent = tickInfo.sec + 's';
      ruler.appendChild(tick);
    });
    return ruler;
  }

  function applyPosition(card, item, layoutInfo) {
    card.classList.add('time-block');
    Object.assign(card.style, {
      position: 'absolute',
      left: item.x + 'px',
      top: '0',
      width: item.width + 'px',
      height: layoutInfo.height + 'px',
      marginRight: '0',
      flexShrink: '0'
    });
    return card;
  }

  // DOM 路径: 普通长度的时间轴一次渲染全部卡片，坐标与虚拟路径相同
  function renderStatic(opts) {
    const layoutInfo = layout(opts.durations, opts.pxPerSec);
    opts.stage.appendChild(buildRuler(layoutInfo));
    const track = document.createElement('div');
    track.className = 'time-track';
    track.style.width = layoutInfo.totalWidth + 'px';
    track.style.height = layoutInfo.height + 'px';
    layoutInfo.items.forEach(item => {
      const card = applyPosition(opts.createCard(item.index, item.duration), item, layoutInfo);
      track.appendChild(card);
    });
    opts.stage.appendChild(track);
    return layoutInfo;
  }

  // 同一份轴重绘时保留双向滚动。贴右编辑末步时跟随新的内容宽度。
  function savePosition(container, documentId) {
    const track = container.querySelector('.time-track');
    if (!track || track.dataset.documentId !== String(documentId)) return null;
    const left = container.scrollLeft;
    return { left, top: container.scrollTop,
      end: left > 0 && container.scrollWidth - container.clientWidth - left <= 2 };
  }

  function restorePosition(container, documentId, position) {
    const track = container.querySelector('.time-track');
    if (track) track.dataset.documentId = String(documentId);
    container.scrollLeft = position?.end ? container.scrollWidth : position?.left || 0;
    container.scrollTop = position?.top || 0;
  }

  function syncCursor(container, segment, index) {
    if (!container) return;
    container.querySelector('.time-block.current')?.classList.remove('current');
    container.querySelector(`.time-block[data-segment="${segment}"][data-index="${index}"]`)?.classList.add('current');
  }

  /* ---------- 时间卡片 DOM ---------- */

  function actionLabelOf(charId, action) {
    return t(typeof actionLabelFor === 'function' ? actionLabelFor(charId, action) : (ACTION_LABEL[action] || action));
  }

  function statusOf(snap) {
    if (!snap) return { count: 0, text: '', tone: '', detail: '' };
    const parts = [];
    if (snap.effect) {
      const name = t(snap.effect.name || '');
      parts.push(`${name || snap.effect.name} ×${snap.effect.next}`);
    }
    if (snap.triggered) parts.push(t('满层触发'));
    if (snap.variationFull === true) parts.push(t('满变奏'));
    else if (snap.variationFull === false) parts.push(t('未满'));
    const tone = snap.variationFull === false ? 'warn'
      : (snap.variationFull === true ? 'ok' : (snap.triggered ? 'burst' : ''));
    return {
      count: parts.length,
      text: parts.length ? '✦' + parts.length : '',
      tone,
      detail: parts.join(' · ')
    };
  }

  function createCard(options) {
    const { step, index, segment, snap, team, selected } = options;
    const el = document.createElement('div');
    el.className = 'tl-step time-block';
    el.dataset.index = String(index);
    el.dataset.segment = segment;
    el.dataset.type = step.type || 'skill';
    el.dataset.stepIndex = String(index + 1);
    if (step.id) el.dataset.stepId = step.id;
    if (selected) el.classList.add('selected');
    el.setAttribute('draggable', 'true');

    const isNote = step.type === 'note';
    const isSwitch = step.type === 'switch';
    const duration = snap && Number.isFinite(snap.duration) ? snap.duration
      : (Number.isFinite(step.duration) ? step.duration : 0.5);

    let actionText = '';
    let subText = '';
    let titleText = '';
    let initial = '?';
    let faceSrc = '';
    let keyLabel = '';
    let color = ELEMENT_COLOR.neutral;

    if (isNote) {
      actionText = step.text || t('注释');
      titleText = actionText;
      initial = '注';
      color = '#8b7cf6';
      el.classList.add('note');
      if (step.advance !== 'auto') keyLabel = 'F10';
    } else if (isSwitch) {
      const char = typeof getChar === 'function' ? getChar(step.to) : null;
      const name = char ? char.name : (step.to || t('未知'));
      actionText = t('切换');
      subText = name;
      titleText = `${t('切换')} → ${name}`;
      initial = name[0] || '?';
      faceSrc = char && step.to ? getAvatarPath(step.to) : '';
      color = char ? (ELEMENT_COLOR[char.element] || ELEMENT_COLOR.neutral) : ELEMENT_COLOR.neutral;
      el.classList.add('switched');
    } else {
      const char = typeof getChar === 'function' ? getChar(step.charId) : null;
      const name = char ? char.name : (step.charId || t('未知'));
      const actionKey = step.action || 'normal';
      const variant = typeof StepModel !== 'undefined' ? StepModel.flatten(step).variant : step.variant;
      const extra = typeof getExtraSkillIcon === 'function'
        ? getExtraSkillIcon(step.charId, variant) : null;
      actionText = extra ? t(extra.label) : actionLabelOf(step.charId, actionKey);
      subText = name;
      titleText = `${name} · ${actionText}`;
      initial = name[0] || '?';
      faceSrc = char && step.charId ? getAvatarPath(step.charId) : '';
      color = char ? (ELEMENT_COLOR[char.element] || ELEMENT_COLOR.neutral) : ELEMENT_COLOR.neutral;
    }
    try {
      if ((!isNote || step.advance !== 'auto') && typeof AppSettingsInput !== 'undefined' && AppSettingsInput.stepKeyLabel) {
        keyLabel = AppSettingsInput.stepKeyLabel(step, team) || keyLabel;
      }
    } catch (err) { /* 键位不可用时保留默认文本 */ }

    const status = statusOf(snap);
    const hintText = step.hint || (step.params && step.params.hint) || '';
    const titleParts = [String(index + 1), titleText, keyLabel, duration.toFixed(1) + 's',
      hintText, status.detail].filter(Boolean);
    const tip = titleParts.join(' · ');
    baseTips.set(el, tip);
    el.dataset.tip = tip;
    el.setAttribute('aria-label', tip);

    const top = document.createElement('div');
    top.className = 'time-top';
    const idx = document.createElement('span');
    idx.className = 'time-index';
    idx.textContent = String(index + 1);
    const flags = document.createElement('span');
    flags.className = 'time-flags';
    if (status.count) {
      const chip = document.createElement('span');
      chip.className = 'step-badge time-status' + (status.tone ? ' ' + status.tone : '');
      chip.textContent = status.text;
      chip.dataset.tip = status.detail;
      chip.setAttribute('aria-label', status.detail);
      flags.appendChild(chip);
    }
    const durEl = document.createElement('button');
    durEl.type = 'button';
    durEl.className = 'step-dur';
    durEl.textContent = duration.toFixed(1) + 's';
    durEl.dataset.tip = t('点击修改本步耗时（秒）');
    top.append(idx, flags, durEl);

    const main = document.createElement('div');
    main.className = 'time-main';
    const icon = document.createElement('span');
    icon.className = 'time-icon';
    const avatar = document.createElement('span');
    avatar.className = 'step-avatar';
    avatar.dataset.initial = initial;
    avatar.style.background = color;
    if (faceSrc) {
      const img = document.createElement('img');
      img.src = faceSrc;
      img.alt = '';
      img.draggable = false;
      img.loading = 'lazy';
      img.decoding = 'async';
      img.dataset.imgFallback = 'remove';
      avatar.appendChild(img);
    }
    icon.appendChild(avatar);

    const textBox = document.createElement('span');
    textBox.className = 'time-text';
    const actionEl = document.createElement('span');
    actionEl.className = 'time-action';
    actionEl.textContent = actionText;
    const sub = document.createElement('span');
    sub.className = 'time-sub';
    if (keyLabel) {
      const kc = document.createElement('span');
      kc.className = 'time-keycap';
      kc.textContent = keyLabel;
      kc.dataset.tip = keyLabel;
      if (isNote || keyLabel.length > 2) main.classList.add('wide-key');
      sub.appendChild(kc);
    }
    if (!isNote) {
      const charEl = document.createElement('span');
      charEl.className = 'time-char';
      charEl.textContent = subText;
      sub.appendChild(charEl);
    }
    textBox.append(actionEl, sub);
    main.append(icon, textBox);
    el.append(top, main);
    if (typeof GamepadEditor !== 'undefined' && GamepadEditor && typeof GamepadEditor.decorateStep === 'function') {
      GamepadEditor.decorateStep(el, step, team);
    }
    return el;
  }

  return {
    MIN_BLOCK_W,
    BLOCK_GAP,
    BLOCK_HEIGHT,
    layout,
    buildRuler,
    applyPosition,
    savePosition,
    restorePosition,
    syncCursor,
    renderStatic,
    createCard,
    statusOf,
    baseTips
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = TimelineTimeView;
