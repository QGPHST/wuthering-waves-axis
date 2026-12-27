/* 页内预览只移动显示标记，绝不把播放进度写成编辑选区。 */
const AppPractice = (function () {
  'use strict';

  let session = null;
  let box, strip, startButton, pauseButton, stopButton;
  const t = (key, params) => I18n.t(key, params);
  const gated = '#timeline-container, #inspector, #editor-roster, #studio-search .ae-search, .studio-history';
  const position = el => [el.scrollLeft, el.scrollTop];

  function beforeViewChange() {
    if (!session) return;
    const mode = Timeline.getViewMode();
    const cursor = Timeline.cursorIndex(session.segment);
    if (mode === 'lanes') TimelineLaneView.syncCursor(box, cursor);
    if (mode === 'keys') TimelineKeysView.syncCursor(box, cursor);
    box.querySelector('.pr-current')?.classList.remove('pr-current');
    box.scrollTo(...session.positions.get(mode));
    TimelineVirtual.refresh();
  }

  function afterViewChange() {
    if (!session) return;
    const mode = Timeline.getViewMode();
    if (!session.positions.has(mode)) session.positions.set(mode, position(box));
    follow();
  }

  function follow() {
    const { entries, segment, at } = session;
    const { index } = entries[at];
    const mode = Timeline.getViewMode();
    if (mode === 'lanes') return TimelineLaneView.syncCursor(box, index);
    if (mode === 'keys') return TimelineKeysView.syncCursor(box, index);
    box.querySelector('.pr-current')?.classList.remove('pr-current');
    TimelineVirtual.reveal(segment, index);
    const el = box.querySelector(`.tl-step[data-segment="${segment}"][data-index="${index}"]`);
    if (el) {
      el.classList.add('pr-current');
      el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }

  function chip(step, current) {
    const id = step.type === 'switch' ? step.to : step.charId;
    const char = id && getChar(id);
    const chip = document.createElement('span');
    chip.className = 'pr-chip';
    if (char) {
      const img = document.createElement('img');
      img.src = getAvatarPath(id);
      img.dataset.imgFallback = 'remove';
      img.alt = char.name;
      chip.append(img);
    }
    const key = document.createElement('kbd');
    key.textContent = AppSettingsInput.stepKeyLabel(step, session.team) || t(ACTION_LABEL[step.action] || '注释');
    if (!current && step.action === 'heavy') key.textContent += ' · ' + t('长按');
    chip.title = AppStepEdit.describe(step) + ' · ' + key.textContent;
    chip.append(key);
    return chip;
  }

  function updateState() {
    const { player, entries, at, length, segment } = session;
    const paused = player.paused();
    strip.classList.toggle('pr-paused', paused);
    pauseButton.textContent = t(paused ? '继续' : '暂停');
    const state = t(paused ? '已暂停' : '预览中');
    strip.querySelector('.pr-status').textContent = [
      t(segment === 'startup' ? '启动轴' : '循环轴'), state, (entries[at].index + 1) + ' / ' + length
    ].join(' · ');
  }

  function showStep(at) {
    session.at = at;
    const { entries } = session;
    const { index, step, ms } = entries[at];
    strip.dataset.index = index;
    strip.querySelector('.pr-now').replaceChildren(chip(step, true));
    const name = strip.querySelector('strong');
    name.textContent = AppStepEdit.describe(step);
    name.title = name.textContent;
    const hold = step.action !== 'heavy' ? '' : step.holdMs
      ? t('长按 {ms}ms', { ms: step.holdMs }) : t('长按');
    const hint = strip.querySelector('.pr-hint');
    hint.textContent = [hold, step.hint].filter(Boolean).join(' · ');
    hint.title = hint.textContent;
    const next = entries.slice(at + 1, at + 4);
    strip.querySelector('.pr-next').replaceChildren(
      t(next.length ? '接下来' : '本段最后一步'), ...next.map(item => chip(item.step, false)));
    const fill = document.createElement('div');
    fill.style.animationDuration = ms + 'ms';
    strip.querySelector('.pr-meter').replaceChildren(fill);
    updateState();
    follow();
  }

  function setActive(active) {
    strip.hidden = !active;
    startButton.hidden = active;
    pauseButton.hidden = stopButton.hidden = !active;
    document.querySelector('.app').classList.toggle('pr-playing', active);
    document.querySelectorAll(gated).forEach(el => { el.inert = active; });
  }

  function stop() {
    if (!session) return;
    const { player, area, positions } = session;
    player.stop();
    const focus = document.activeElement === pauseButton || document.activeElement === stopButton;
    setActive(false);
    beforeViewChange();
    box.parentElement.scrollTo(...area);
    positions.clear();
    session = null;
    delete strip.dataset.index;
    strip.classList.remove('pr-paused');
    strip.querySelectorAll('.pr-now,.pr-next,.pr-meter,.pr-status,strong,.pr-hint').forEach(el => {
      el.replaceChildren();
      el.removeAttribute('title');
    });
    if (focus) startButton.focus({ preventScroll: true });
  }

  function start() {
    if (session || !document.querySelector('.page-editor.active[data-layout="studio"]')) return;
    if (AppRecorder.isRunning()) return AppShell.toast(t('请先停止记录操作'));
    if (AppStepPanel.isCapturing() || AppCharacterDrawer.isOpen() || AppDialogs.isOpen()) return;
    const axis = AppAxisIO.currentAxisData();
    if (!axis) return;
    const plan = Practice.plan(axis, Timeline.getActive());
    if (!plan.entries.length) {
      AppShell.toast(t(plan.length ? '当前段没有满足条件的步骤' : '当前段为空，请先添加步骤'));
      return;
    }
    const player = Practice.player(plan.entries, showStep, () => {
      stop();
      AppShell.toast(t('当前段预览结束'));
    });
    const positions = new Map([[Timeline.getViewMode(), position(box)]]);
    session = { ...plan, player, positions, area: position(box.parentElement) };
    setActive(true);
    player.start();
    pauseButton.focus({ preventScroll: true });
  }

  function toggle() {
    if (!session) return;
    session.player.toggle();
    updateState();
  }

  function onKey(e) {
    if (!session || e.defaultPrevented || e.isComposing || e.keyCode === 229 ||
        AppShortcuts.isTyping(e.target) || document.querySelector('.modal-overlay.on')) return;
    if (e.key === 'Escape' || (e.code === 'Space' && !e.ctrlKey && !e.altKey && !e.metaKey)) {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) (e.key === 'Escape' ? stop : toggle)();
    } else if (['Delete', 'Backspace'].includes(e.key) || (e.altKey && /^Arrow/.test(e.key)) ||
        ((e.ctrlKey || e.metaKey) && ['z', 'y'].includes(e.key.toLowerCase()))) {
      e.preventDefault();
      e.stopPropagation();
    }
  }

  function bindEvents() {
    box = document.getElementById('timeline-container');
    strip = document.getElementById('practice-strip');
    startButton = document.getElementById('practice-start');
    pauseButton = document.getElementById('practice-toggle');
    stopButton = document.getElementById('practice-stop');
    startButton.title = t('仅预览当前段，不采集输入');
    startButton.addEventListener('click', start);
    pauseButton.addEventListener('click', toggle);
    stopButton.addEventListener('click', stop);
    Timeline.onChange(stop);
    window.addEventListener('pagehide', stop);
    document.addEventListener('ww:team-changed', stop);
    document.addEventListener('ww:language-changed', stop);
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('click', e => {
      if (session && e.target.closest('.action-bar, [data-editor-panel], .segment-switch, #studio-nav')) stop();
    }, true);
  }

  return { bindEvents, stop, beforeViewChange, afterViewChange };
})();
