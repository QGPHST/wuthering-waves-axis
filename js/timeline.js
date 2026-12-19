/* ============================================================
 * 鸣潮可视化排轴器 · 排轴核心（状态 / CRUD / 撤销 / 多选）
 *
 *   启动轴 startupSteps : 只打第一遍，不循环
 *   循环轴 loopSteps    : 循环播放
 * 编辑动作（插入/删除/排序）只作用于「当前编辑段」。
 *
 * 渲染层已拆到 js/timeline-render.js（1.1.1 结构收尾）:
 *   本模块只维护步骤数据与视图参数，render() 委托给渲染层。
 * ============================================================ */

const Timeline = (function () {
  'use strict';

  const SEGMENTS = ['startup', 'loop'];
  const SEGMENT_LABEL = { startup: '启动轴', loop: '循环轴' };
  const MAX_STEPS = 200;

  // 双段步骤
  let segments = { startup: [], loop: [] };
  let active = 'loop';
  let stepsChangeListeners = [];

  // 视图模式: flat 扁平 / time 时间轴
  let viewMode = 'flat';

  // 时间轴比例: 每秒像素（Ctrl+滚轮缩放, 20–120）
  const PPS_KEY = 'wwaxis_timeline_pps';
  const PPS_MIN = 20;
  const PPS_MAX = 120;
  let pxPerSec = readPxPerSec();

  // 撤销 / 重做（上限 50 步, 只存在内存里, 不写入 .wwaxis）
  const HISTORY_LIMIT = 50;
  let history = [];
  let historyIndex = -1;
  let historyLock = false;

  // 多选（键: segment:index）
  let selection = new Set();

  function readPxPerSec() {
    try {
      const raw = localStorage.getItem(PPS_KEY);
      if (raw !== null) {
        const value = Number(raw);
        if (Number.isFinite(value)) return Math.min(PPS_MAX, Math.max(PPS_MIN, value));
      }
    } catch (err) { /* 隐私模式忽略 */ }
    return 40;
  }

  /* ---------- 状态管理 ---------- */

  function current() { return segments[active]; }

  function getSteps() { return current().slice(); }
  function getStartupSteps() { return segments.startup.slice(); }
  function getLoopSteps() { return segments.loop.slice(); }
  function getAllSteps() { return segments.startup.concat(segments.loop); }
  function getActive() { return active; }

  function setActive(segment) {
    if (!SEGMENTS.includes(segment) || segment === active) return active;
    active = segment;
    emitChange(true);
    return active;
  }

  // 整体装载（导入 / 载入轴库 / 草稿）
  function load(data, options) {
    const source = data && typeof data === 'object' ? data : {};
    segments = {
      startup: Array.isArray(source.startupSteps) ? source.startupSteps.slice() : [],
      loop: Array.isArray(source.loopSteps) ? source.loopSteps.slice() : []
    };
    if (options && SEGMENTS.includes(options.active)) active = options.active;
    else if (!segments.loop.length && segments.startup.length) active = 'startup';
    else active = 'loop';

    selection.clear();
    resetHistory();
    emitChange();
  }

  function setSteps(newSteps) {
    setSegmentSteps(active, newSteps);
  }

  // 指定段整体替换（导入 / 一键生成循环轴）
  function setSegmentSteps(segment, newSteps) {
    if (!SEGMENTS.includes(segment)) return;
    segments[segment] = Array.isArray(newSteps) ? newSteps.slice() : [];
    selection.clear();
    recordHistory();
    emitChange();
  }

  function clear() {
    segments = { startup: [], loop: [] };
    active = 'loop';
    selection.clear();
    recordHistory();
    emitChange();
  }

  // 从启动轴第 index 步起整段拆到循环轴（index = 0 表示启动轴全部转循环）
  function splitStartupAt(index) {
    const at = Number(index);
    if (!Number.isInteger(at) || at < 0 || at >= segments.startup.length) {
      return { ok: false, moved: 0 };
    }
    const overflow = segments.startup.length - at + segments.loop.length - MAX_STEPS;
    if (overflow > 0) return { ok: false, moved: 0, overflow };
    const tail = segments.startup.slice(at);
    segments.startup = segments.startup.slice(0, at);
    segments.loop = tail.concat(segments.loop);
    selection.clear();
    active = 'loop';
    recordHistory();
    emitChange();
    return { ok: true, moved: tail.length };
  }

  function onChange(fn) {
    stepsChangeListeners.push(fn);
  }

  function emitChange(viewOnly = false) {
    const payload = {
      viewOnly,
      active,
      startupSteps: segments.startup,
      loopSteps: segments.loop,
      canUndo: canUndo(),
      canRedo: canRedo(),
      selection: getSelection()
    };
    stepsChangeListeners.forEach(fn => fn(payload));
  }

  /* ---------- 撤销 / 重做 ---------- */

  function cloneSteps(list) {
    return JSON.parse(JSON.stringify(list || []));
  }

  // 历史快照: 每段单独序列化, 未变化的段复用上一份字符串（结构共享）;
  // 去重只比较字符串, 避免每次操作克隆整棵步骤对象并多次 stringify
  function historySnapshot(prev) {
    const startup = JSON.stringify(segments.startup || []);
    const loop = JSON.stringify(segments.loop || []);
    return {
      startup: prev && prev.startup === startup ? prev.startup : startup,
      loop: prev && prev.loop === loop ? prev.loop : loop,
      active
    };
  }

  function resetHistory() {
    history = [historySnapshot(null)];
    historyIndex = 0;
  }

  // 记录「操作完成后」的状态: history[historyIndex] 始终等于当前文档状态
  function recordHistory() {
    if (historyLock) return;
    if (historyIndex < 0) {
      history = [];
      historyIndex = -1;
    }
    const prev = history[historyIndex] || null;
    const snap = historySnapshot(prev);
    if (prev && prev.startup === snap.startup && prev.loop === snap.loop && prev.active === snap.active) return;

    history = history.slice(0, historyIndex + 1);
    history.push(snap);
    if (history.length > HISTORY_LIMIT + 1) history.shift();
    historyIndex = history.length - 1;
  }

  function canUndo() {
    return historyIndex > 0;
  }

  function canRedo() {
    return historyIndex >= 0 && historyIndex < history.length - 1;
  }

  function applySnapshot(snap) {
    historyLock = true;
    segments = {
      startup: JSON.parse(snap.startup || '[]'),
      loop: JSON.parse(snap.loop || '[]')
    };
    active = SEGMENTS.includes(snap.active) ? snap.active : 'loop';
    selection.clear();
    emitChange();
    historyLock = false;
  }

  function undo() {
    if (!canUndo()) return false;
    historyIndex -= 1;
    applySnapshot(history[historyIndex]);
    return true;
  }

  function redo() {
    if (!canRedo()) return false;
    historyIndex += 1;
    applySnapshot(history[historyIndex]);
    return true;
  }

  /* ---------- 多选 ---------- */

  function keyOf(segment, index) {
    return segment + ':' + index;
  }

  function isValidRef(segment, index) {
    return SEGMENTS.includes(segment) &&
      Number.isInteger(index) && index >= 0 && index < segments[segment].length;
  }

  function getSelection() {
    return Array.from(selection).map(key => {
      const cut = key.indexOf(':');
      return { segment: key.slice(0, cut), index: Number(key.slice(cut + 1)) };
    }).filter(ref => isValidRef(ref.segment, ref.index));
  }

  function emitSelection() {
    if (typeof document !== 'undefined' && document.dispatchEvent) {
      document.dispatchEvent(new CustomEvent('ww:selection-changed', {
        detail: { selection: getSelection() }
      }));
    }
  }

  function toggleSelection(segment, index) {
    if (!isValidRef(segment, index)) return [];
    const key = keyOf(segment, index);
    if (selection.has(key)) selection.delete(key);
    else selection.add(key);
    paintSelection();
    emitSelection();
    return getSelection();
  }

  function clearSelection() {
    if (!selection.size) return;
    selection.clear();
    paintSelection();
    emitSelection();
  }

  // 多选高亮直接打在现有 DOM 上, 不需要整条时间轴重建
  function paintSelection() {
    if (typeof document === 'undefined' || !document.querySelectorAll) return;
    document.querySelectorAll('.tl-step').forEach(el => {
      const index = Number(el.dataset.index);
      el.classList.toggle('selected', selection.has(keyOf(el.dataset.segment, index)));
    });
  }

  // 批量删除（同一次操作只记一条撤销）
  function removeSelected() {
    const refs = getSelection();
    if (!refs.length) return 0;

    const grouped = {};
    refs.forEach(ref => {
      (grouped[ref.segment] = grouped[ref.segment] || []).push(ref.index);
    });
    Object.keys(grouped).forEach(segment => {
      grouped[segment].sort((a, b) => b - a).forEach(index => {
        segments[segment].splice(index, 1);
      });
    });

    selection.clear();
    recordHistory();
    emitChange();
    return refs.length;
  }

  // 复制所选到另一段末尾（生成新 id, 不改变原步骤）
  function copySelected(targetSegment) {
    const refs = getSelection();
    if (!refs.length || !SEGMENTS.includes(targetSegment)) return 0;

    let added = 0;
    refs.sort((a, b) => a.segment === b.segment ? a.index - b.index : 0).forEach(ref => {
      const step = segments[ref.segment][ref.index];
      if (!step || segments[targetSegment].length >= MAX_STEPS) return;
      segments[targetSegment].push(Object.assign({}, cloneSteps([step])[0], { id: genStepId() }));
      added += 1;
    });
    if (!added) return 0;

    selection.clear();
    recordHistory();
    emitChange();
    return added;
  }

  // 移动所选到另一段末尾
  function moveSelected(targetSegment) {
    const refs = getSelection();
    if (!refs.length || !SEGMENTS.includes(targetSegment)) return 0;

    const crossCount = refs.filter(ref => ref.segment !== targetSegment).length;
    if (segments[targetSegment].length + crossCount > MAX_STEPS) return 0;

    const picked = [];
    const grouped = {};
    refs.forEach(ref => {
      (grouped[ref.segment] = grouped[ref.segment] || []).push(ref.index);
    });
    Object.keys(grouped).forEach(segment => {
      grouped[segment].sort((a, b) => b - a).forEach(index => {
        const [step] = segments[segment].splice(index, 1);
        if (!step) return;
        if (segment === targetSegment) picked.unshift(step);
        else picked.push(step);
      });
    });
    picked.forEach(step => segments[targetSegment].push(step));

    active = targetSegment;
    selection.clear();
    recordHistory();
    emitChange();
    return picked.length;
  }


  /* ---------- CRUD（作用于当前编辑段） ---------- */

  function genStepId() {
    return 'step_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
  }

  function insertStep(index, stepData) {
    const list = current();
    if (list.length >= MAX_STEPS) return null;
    if (index < 0) index = 0;
    if (index > list.length) index = list.length;

    const step = Object.assign({ id: genStepId() }, stepData);
    list.splice(index, 0, step);
    selection.clear();
    recordHistory();
    emitChange();
    return step;
  }

  function appendStep(stepData) {
    return insertStep(current().length, stepData);
  }

  // 追加并做上限校验: 达到上限返回 null, 由调用方提示用户
  function appendSafe(stepData) {
    if (current().length >= MAX_STEPS) return null;
    return appendStep(stepData);
  }

  function removeStep(index) {
    const list = current();
    if (index < 0 || index >= list.length) return null;
    const removed = list.splice(index, 1)[0];
    selection.clear();
    recordHistory();
    emitChange();
    return removed;
  }

  function moveStep(fromIndex, toIndex) {
    const list = current();
    if (fromIndex === toIndex || fromIndex < 0 || fromIndex >= list.length) return;
    if (toIndex < 0) toIndex = 0;
    if (toIndex > list.length) toIndex = list.length;

    const [item] = list.splice(fromIndex, 1);
    const insertAt = toIndex > fromIndex ? toIndex - 1 : toIndex;
    list.splice(insertAt, 0, item);
    selection.clear();
    recordHistory();
    emitChange();
  }

  // 跨段拖动: 从一段移到另一段
  function relocateStep(fromSegment, fromIndex, toSegment, toIndex) {
    if (!SEGMENTS.includes(fromSegment) || !SEGMENTS.includes(toSegment)) return false;
    const from = segments[fromSegment];
    if (fromIndex < 0 || fromIndex >= from.length) return false;
    if (fromSegment !== toSegment && segments[toSegment].length >= MAX_STEPS) return false;

    const [item] = from.splice(fromIndex, 1);
    const to = segments[toSegment];
    let insertAt = toIndex;
    if (fromSegment === toSegment && insertAt > fromIndex) insertAt -= 1;
    insertAt = Math.max(0, Math.min(insertAt, to.length));
    to.splice(insertAt, 0, item);

    active = toSegment;
    selection.clear();
    recordHistory();
    emitChange();
    return true;
  }

  /* ---------- 渲染（委托 timeline-render.js） ---------- */

  function render(container) {
    if (typeof TimelineRender !== 'undefined') TimelineRender.render(container);
  }

  // 点击耗时徽章: 改本步占用时间（安全计时模式按这个时间推进）
  async function editStepDuration(segment, index) {
    if (typeof AppShell === 'undefined' || !AppShell.promptDialog) return;
    const list = segment === 'startup' ? getStartupSteps() : getLoopSteps();
    const step = list[index];
    if (!step) return;

    const current = TimelineRender.stepDurationOf(step, null);
    const text = await AppShell.promptDialog(
      '本步耗时（秒，0.1 – 60）。安全计时模式按这个时间自动推进，总时长也会同步更新。',
      current.toFixed(1),
      { title: '步骤耗时', placeholder: '例如 0.5' }
    );
    if (text === null) return;

    const value = Number(String(text).trim().replace(/s$/i, ''));
    if (!Number.isFinite(value) || value < 0.1 || value > 60) {
      AppShell.toast('耗时需要填 0.1 – 60 之间的数字（秒）');
      return;
    }

    const rounded = Math.round(value * 10) / 10;
    const latest = segment === 'startup' ? getStartupSteps() : getLoopSteps();
    const at = latest.indexOf(step);
    if (at < 0) {
      if (typeof AppShell !== 'undefined' && AppShell.toast) AppShell.toast('步骤已变化，请重新操作');
      return;
    }
    const target = latest[at];
    latest[at] = Object.assign({}, target, { duration: rounded });
    setSegmentSteps(segment, latest);
    AppShell.toast(`本步耗时已设为 ${rounded.toFixed(1)}s`);
  }

  /* ---------- 工具方法 ---------- */

  function insertSkillStep(index, charId, action) {
    return insertStep(index, {
      type: 'skill',
      charId,
      action
    });
  }

  function insertSwitchStep(index, toCharId) {
    return insertStep(index, {
      type: 'switch',
      to: toCharId
    });
  }

  function insertNoteStep(index, text) {
    return insertStep(index, {
      type: 'note',
      text
    });
  }

  /* ---------- 视图模式 ---------- */

  function setViewMode(mode) {
    viewMode = (mode === 'time') ? 'time' : 'flat';
  }

  function getViewMode() { return viewMode; }

  // 时间轴比例（每秒像素）: Ctrl+滚轮缩放, 记住上次设置
  function setPxPerSec(value) {
    const next = Math.round(Math.min(PPS_MAX, Math.max(PPS_MIN, Number(value) || pxPerSec)));
    if (next === pxPerSec) return pxPerSec;
    pxPerSec = next;
    try { localStorage.setItem(PPS_KEY, String(next)); } catch (err) { /* 隐私模式忽略 */ }
    return pxPerSec;
  }

  function getPxPerSec() { return pxPerSec; }

  // 模块初始即建立一条空历史, 未调用 load() 时也能正常撤销
  resetHistory();

  // 渲染层读写状态的桥（渲染层未加载时仍可做纯数据操作）
  if (typeof TimelineRender !== 'undefined') {
    TimelineRender.init({
      state: () => ({ segments, active, selection, viewMode, pxPerSec }),
      keyOf,
      setActive,
      removeStep,
      toggleSelection,
      clearSelection,
      insertStep,
      moveStep,
      relocateStep,
      editStepDuration,
      getTeam: () => App.getTeam()
    });
  }

  return {
    // 状态
    getSteps, getStartupSteps, getLoopSteps, getAllSteps,
    getActive, setActive,
    load, setSteps, setSegmentSteps, clear,
    splitStartupAt,
    onChange,
    // CRUD
    insertStep, appendStep, appendSafe, removeStep, moveStep, relocateStep,
    insertSkillStep, insertSwitchStep, insertNoteStep,
    // 撤销 / 重做 / 多选
    undo, redo, canUndo, canRedo,
    toggleSelection, clearSelection, getSelection,
    removeSelected, copySelected, moveSelected,
    // 渲染
    render,
    setViewMode, getViewMode,
    setPxPerSec, getPxPerSec,
    // 常量
    SEGMENTS, SEGMENT_LABEL, MAX_STEPS
  };
})();
