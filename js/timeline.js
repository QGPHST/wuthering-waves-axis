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

  // 视图模式: lanes 分轨 / flat 扁平 / time 时间轴
  let viewMode = 'flat';
  let documentId = 0;

  // 时间轴比例: 每秒像素（Ctrl+滚轮缩放, 20–120）
  const PPS_KEY = 'wwaxis_timeline_pps';
  const PPS_MIN = 20;
  const PPS_MAX = 120;
  let pxPerSec = readPxPerSec();
  // 步骤内容版本号: 供警告 / 模拟缓存判断是否需要重新计算（纯视图 / 选区变化不递增）
  let revision = 0;

  // 撤销 / 重做（上限 50 步, 只存在内存里, 不写入 .wwaxis）
  const HISTORY_LIMIT = 50;
  let history = [];
  let historyIndex = -1;
  let historyLock = false;
  // 当前选中的对象用于跟踪插入、删除和重排。历史记录里仍只存段内索引。
  const focused = { startup: null, loop: null };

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
  function getRevision() { return revision; }
  function getDocumentId() { return documentId; }

  // 按段读取最新位置，切段、改时长、撤销后无需维护第二份步骤状态。
  function getLanes(segment = active, team = App.getTeam()) {
    if (!SEGMENTS.includes(segment)) throw new RangeError('未知轴段 ' + segment);
    return TimelineLanes.project(segment, segments[segment], team);
  }

  function setActive(segment) {
    if (!SEGMENTS.includes(segment) || segment === active) return active;
    active = segment;
    // 切段只更新当前快照的编辑位置，下一次撤销就能回到操作前的段。
    history[historyIndex].active = active;
    emitChange(true);
    return active;
  }

  // 整体装载（导入 / 载入轴库 / 草稿）
  function load(data, options) {
    documentId++;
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
  function setSegmentSteps(segment, newSteps, options) {
    if (!SEGMENTS.includes(segment)) return;
    const index = cursorIndex(segment);
    segments[segment] = Array.isArray(newSteps) ? newSteps.slice() : [];
    if (options?.preserveCursor) focused[segment] = segments[segment][index] || null;
    selection.clear();
    recordHistory();
    emitChange();
  }

  function clear() {
    documentId++;
    segments = { startup: [], loop: [] };
    active = 'loop';
    selection.clear();
    recordHistory();
    emitChange();
  }

  // 从启动轴第 index 步起整段拆到循环轴（index = 0 表示启动轴全部转循环）
  function splitStartupAt(index) {
    const at = Number(index);
    if (!Number.isInteger(at) || at < 0 || at >= segments.startup.length) return { ok: false, moved: 0 };
    const overflow = segments.startup.length - at + segments.loop.length - MAX_STEPS;
    if (overflow > 0) return { ok: false, moved: 0, overflow };
    const tail = segments.startup.slice(at);
    segments.startup = segments.startup.slice(0, at);
    segments.loop = tail.concat(segments.loop);
    selection.clear(); active = 'loop'; recordHistory(); emitChange();
    return { ok: true, moved: tail.length };
  }

  function onChange(fn) {
    stepsChangeListeners.push(fn);
  }

  function emitChange(viewOnly = false) {
    if (!viewOnly) revision += 1;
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
      cursor: { startup: -1, loop: -1 },
      active
    };
  }

  // 单步指针只附在内存快照上，单击、切段都不创建历史或写入草稿。
  function cursorIndex(segment = active) {
    const index = history[historyIndex]?.cursor[segment];
    return isValidRef(segment, index) ? index : -1;
  }

  function setCursor(segment, index) {
    if (!SEGMENTS.includes(segment)) return;
    history[historyIndex].cursor[segment] = isValidRef(segment, index) ? index : -1;
    focused[segment] = segments[segment][cursorIndex(segment)] || null;
  }

  function restoreFocus() {
    for (const segment of SEGMENTS) focused[segment] = segments[segment][cursorIndex(segment)] || null;
  }

  function resetHistory() {
    history = [historySnapshot(null)];
    historyIndex = 0;
    restoreFocus();
  }

  // 记录「操作完成后」的状态: history[historyIndex] 始终等于当前文档状态
  function recordHistory(nextIndex) {
    if (historyLock) return;
    if (historyIndex < 0) {
      history = [];
      historyIndex = -1;
    }
    const prev = history[historyIndex] || null;
    const snap = historySnapshot(prev);
    for (const segment of SEGMENTS) {
      const ref = focused[segment];
      const index = cursorIndex(segment);
      if (ref) snap.cursor[segment] = segments[segment][index] === ref ? index : segments[segment].indexOf(ref);
      if (snap.cursor[segment] < 0) focused[segment] = null;
    }
    // 单步移动、删除的落点只写入新快照，撤销时仍能恢复操作前的选区。
    if (Number.isInteger(nextIndex)) {
      snap.cursor[active] = nextIndex;
      focused[active] = current()[nextIndex] || null;
    } else if (prev && prev.startup === snap.startup && prev.loop === snap.loop && prev.active === snap.active) {
      prev.cursor = snap.cursor;
      return;
    }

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
    restoreFocus();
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

  // 一次性设置选区（框选提交用）：统一校验、去重、按段与索引排序；
  // 实际变化时只绘制一次、派发一次选区事件，不写历史 / 草稿 / 步骤。
  function setSelection(refs) {
    const next = new Set();
    (Array.isArray(refs) ? refs : []).forEach(ref => {
      if (ref && isValidRef(ref.segment, Number(ref.index))) next.add(keyOf(ref.segment, Number(ref.index)));
    });
    const order = key => SEGMENTS.indexOf(key.slice(0, key.indexOf(':'))) * 1e6 + Number(key.slice(key.indexOf(':') + 1));
    const ordered = Array.from(next).sort((a, b) => order(a) - order(b));
    if (ordered.length === selection.size && ordered.every(key => selection.has(key))) return getSelection();
    selection = new Set(ordered); paintSelection(); emitSelection();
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
    refs.forEach(ref => { (grouped[ref.segment] = grouped[ref.segment] || []).push(ref.index); });
    Object.keys(grouped).forEach(segment => {
      grouped[segment].sort((a, b) => b - a).forEach(index => { segments[segment].splice(index, 1); });
    });
    selection.clear(); recordHistory(); emitChange();
    return refs.length;
  }

  // 批量原地修改选区（原子）：updater(step) 返回新步骤对象；返回原对象表示跳过，返回 false 取消整批。
  // 一次历史与通知，保留选区 / 指针 / 另一段与其余参数。
  function updateSelected(updater, options) {
    if (typeof updater !== 'function') return { ok: false, reason: 'updater' };
    const opts = options && typeof options === 'object' ? options : {};
    const refs = orderedSelection();
    if (!refs.length) return { ok: false, reason: 'empty' };
    if (opts.expectedDocumentId !== undefined && opts.expectedDocumentId !== documentId) return { ok: false, reason: 'stale' };
    const changes = [];
    for (const ref of refs) {
      const current = segments[ref.segment][ref.index];
      if (!current) return { ok: false, reason: 'stale' };
      const next = updater(current, ref);
      if (next === false) return { ok: false, reason: 'target' };
      if (next && next !== current) changes.push({ ref, current, next });
    }
    if (!changes.length) return { ok: true, changed: false, count: 0 };
    const copies = { startup: segments.startup.slice(), loop: segments.loop.slice() };
    changes.forEach(({ ref, current, next }) => {
      copies[ref.segment][ref.index] = next;
      if (focused[ref.segment] === current) focused[ref.segment] = next;
    });
    segments = copies;
    recordHistory(); emitChange();
    return { ok: true, changed: true, count: changes.length };
  }

  // 选区按「启动轴 → 循环轴、段内索引升序」排序，批量结果不依赖点击顺序
  function orderedSelection() {
    return getSelection().sort((a, b) =>
      SEGMENTS.indexOf(a.segment) - SEGMENTS.indexOf(b.segment) || a.index - b.index);
  }

  // 复制所选到目标段末尾（整批校验容量；生成新 id，不改变原步骤）
  function copySelected(targetSegment) {
    if (!SEGMENTS.includes(targetSegment)) return 0;
    const refs = orderedSelection();
    const steps = refs.map(ref => segments[ref.segment][ref.index]).filter(Boolean);
    if (!steps.length || segments[targetSegment].length + steps.length > MAX_STEPS) return 0;
    steps.forEach(step => {
      segments[targetSegment].push(Object.assign({}, cloneSteps([step])[0], { id: genStepId() }));
    });
    selection.clear(); recordHistory(); emitChange();
    return steps.length;
  }

  // 移动所选到目标段末尾（只按跨段步数校验容量，失败保持全部状态）
  function moveSelected(targetSegment) {
    if (!SEGMENTS.includes(targetSegment)) return 0;
    const refs = orderedSelection();
    if (!refs.length) return 0;
    const crossCount = refs.filter(ref => ref.segment !== targetSegment).length;
    if (segments[targetSegment].length + crossCount > MAX_STEPS) return 0;
    const picked = refs.map(ref => segments[ref.segment][ref.index]);
    const grouped = {};
    refs.forEach(ref => { (grouped[ref.segment] = grouped[ref.segment] || []).push(ref.index); });
    Object.keys(grouped).forEach(segment => {
      grouped[segment].sort((a, b) => b - a).forEach(index => segments[segment].splice(index, 1));
    });
    picked.forEach(step => segments[targetSegment].push(step));
    active = targetSegment; selection.clear(); recordHistory(); emitChange();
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
    selection.clear(); recordHistory(); emitChange();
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
    if (!isValidRef(active, index)) return null;
    const selected = index === cursorIndex();
    const removed = list.splice(index, 1)[0];
    selection.clear();
    recordHistory(selected ? Math.min(index, list.length - 1) : undefined);
    emitChange();
    return removed;
  }

  function moveStep(fromIndex, toIndex) {
    const list = current();
    if (!isValidRef(active, fromIndex) || !Number.isInteger(toIndex) || toIndex < 0 || toIndex > list.length) return false;
    const insertAt = toIndex > fromIndex ? toIndex - 1 : toIndex;
    if (insertAt === fromIndex) return false;
    const [item] = list.splice(fromIndex, 1);
    list.splice(insertAt, 0, item);
    selection.clear(); recordHistory(insertAt); emitChange();
    return true;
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
    active = toSegment; selection.clear(); recordHistory(); emitChange();
    return true;
  }

  /* ---------- 渲染（委托 timeline-render.js） ---------- */

  function render(container) {
    if (typeof TimelineRender !== 'undefined') TimelineRender.render(container);
  }

  // 编辑条、耗时徽章和右键菜单共用同一写入路径。v4 的 params 优先于顶层字段。
  function setStepDuration(segment, index, seconds) {
    if (!isValidRef(segment, index) || !Number.isFinite(seconds) || seconds < 0.1 || seconds > 60) return false;
    const list = segments[segment].slice();
    const step = list[index];
    const duration = Math.round(seconds * 10) / 10;
    if (duration === Simulator.stepDuration(step)) return false;
    const next = { ...step, duration };
    if (step.params && typeof step.params === 'object') next.params = { ...step.params, duration };
    list[index] = next;
    setSegmentSteps(segment, list, { preserveCursor: true });
    return true;
  }

  // 原地替换技能形态：只改目标步骤的 variant，保留选区 / 指针 / 另一段与其余参数，一次历史与通知
  function setStepVariant(segment, index, variant, options) {
    const opts = options && typeof options === 'object' ? options : {};
    if (!isValidRef(segment, index)) return { ok: false, reason: 'index' };
    if (opts.expectedDocumentId !== undefined && opts.expectedDocumentId !== documentId) return { ok: false, reason: 'stale' };
    const list = segments[segment], current = list[index];
    if (opts.expectedStep !== undefined && current !== opts.expectedStep) return { ok: false, reason: 'stale' };
    const result = StepVariant.edit(current, variant);
    if (!result.ok) return result;
    if (!result.changed) return { ok: true, changed: false, segment, index, step: current };
    const nextList = list.slice(); nextList[index] = result.step; segments[segment] = nextList;
    if (focused[segment] === current || cursorIndex(segment) === index) focused[segment] = result.step;
    recordHistory(); emitChange();
    return { ok: true, changed: true, segment, index, step: result.step };
  }

  async function editStepDuration(segment, index) {
    if (typeof AppShell === 'undefined' || !AppShell.promptDialog) return;
    const list = segment === 'startup' ? getStartupSteps() : getLoopSteps();
    const step = list[index];
    if (!step) return;
    const current = Simulator.stepDuration(step);
    const text = await AppShell.promptDialog(
      '本步耗时（秒，0.1 – 60）。安全计时模式按这个时间自动推进，总时长也会同步更新。',
      current.toFixed(1), { title: '步骤耗时', placeholder: '例如 0.5' }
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
    if (!setStepDuration(segment, at, value)) return;
    AppShell.toast(`本步耗时已设为 ${rounded.toFixed(1)}s`);
    return { segment, index: at };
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
    viewMode = ['time', 'lanes', 'keys'].includes(mode) ? mode : 'flat';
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
      state: () => ({ segments, active, selection, viewMode, pxPerSec, documentId }),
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
    getActive, getRevision, getDocumentId, setActive, getLanes, cursorIndex, setCursor,
    load, setSteps, setSegmentSteps, clear,
    splitStartupAt,
    onChange,
    // CRUD
    insertStep, appendStep, appendSafe, removeStep, moveStep, relocateStep,
    setStepDuration, setStepVariant, editStepDuration,
    insertSkillStep, insertSwitchStep, insertNoteStep,
    // 撤销 / 重做 / 多选
    undo, redo, canUndo, canRedo,
    toggleSelection, setSelection, clearSelection, getSelection,
    removeSelected, updateSelected, copySelected, moveSelected,
    // 渲染
    render,
    setViewMode, getViewMode,
    setPxPerSec, getPxPerSec,
    // 常量
    SEGMENTS, SEGMENT_LABEL, MAX_STEPS
  };
})();
