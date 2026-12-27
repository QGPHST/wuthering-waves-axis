/* ============================================================
 * 鸣潮可视化排轴器 · 设置 · 手柄绑定与测试面板（CSP-4）
 * 挂载: AppSettingsGamepad.mount(container, adapter) → { unmount, refresh }
 *       AppSettingsGamepad.unmount() 卸载当前实例
 * 适配器（由主 Agent CSP-5 注入，本模块不直接访问 IPC / 存储）:
 *   getState() / save(patch) / selectDevice(sessionId) / startTest() /
 *   stopTest() / subscribe(fn) → 取消订阅函数；可选 rescan()
 * 只读测试：测试与捕获只调用适配器，不触碰轴、录制或系统按键。
 * ============================================================ */
const AppSettingsGamepad = (function () {
  'use strict';
  const Model = GamepadSettingsModel, TEXT = Model.TEXT, esc = Model.escapeHtml;
  let active = null;
  function getLang() {
    if (typeof I18n !== 'undefined' && I18n && typeof I18n.getLang === 'function') return I18n.getLang() === 'en' ? 'en' : 'zh';
    if (typeof document !== 'undefined' && document.documentElement && document.documentElement.lang === 'en') return 'en';
    return 'zh';
  }
  function createInstance(container, adapter) {
    const adapterRef = adapter && typeof adapter.getState === 'function' ? adapter : null;
    const dom = {}, listeners = [], root = document.createElement('div');
    root.className = 'gp-settings'; root.dataset.gp = 'root';
    let alive = true, opSeq = 0, testSeq = 0, langName = getLang();
    let rawState = { available: !!adapterRef, browser: !adapterRef, settings: {}, devices: [] };
    let state = Model.normalizeAdapterState(rawState), settings = state.settings;
    let capture = null, testOpen = false, testStarting = false, testState = Model.createTestState();
    let subscribed = false, unsubscribe = null, rescanning = false, advError = '';
    let lastMessage = { text: '', tone: '' }, deviceOptionsKey = '', keycapKey = '', io = null;
    function t(key, vars) {
      const pair = TEXT[key] || [key, key];
      let text = pair[langName === 'en' ? 1 : 0];
      if (vars) Object.keys(vars).forEach(name => { text = text.split('{' + name + '}').join(String(vars[name])); });
      return text;
    }
    const currentFamily = () => state.devices.find(d => state.selectedId
      ? d.sessionId === state.selectedId : settings.device === 'auto' || d.family === settings.device)?.family || '';
    const legendOpts = () => ({ legend: settings.legend, family: currentFamily(), lang: langName });
    const message = (key, tone, vars) => { lastMessage = { text: t(key, vars), tone: tone || '' }; render(); };
    function on(target, type, fn, opts) {
      if (!target || typeof target.addEventListener !== 'function') return;
      target.addEventListener(type, fn, opts); listeners.push([target, type, fn, opts]);
    }
    /* ---------- 模板与缓存 ---------- */
    function template() {
      const seg = (group, value, label) => `<button type="button" class="gp-seg-btn" data-gp="${group}" data-value="${value}">${label}</button>`;
      const rows = Model.ACTIONS.map(action => `<div class="gp-bind" data-bind-row="${action.id}"><span class="gp-bind-name">${Model.actionLabel(action.id, langName)}</span>` +
        `<button type="button" class="gp-bind-btn" data-gp="bind" data-action="${action.id}">—</button>` +
        `<button type="button" class="gp-clear" data-gp="clear-bind" data-action="${action.id}" title="${t('clear')}" aria-label="${t('clear')}">×</button>` +
        `<span class="gp-bind-warn" data-gp="bind-warn" hidden>${t('conflictShort')}</span></div>`).join('');
      const trig = code => `<div class="gp-trigger" data-gp="trigger-${code}"><span class="gp-trigger-name" data-gp="trigger-name">${code.toUpperCase()}</span>` +
        `<div class="gp-trigger-bar"><i data-gp="trigger-fill"></i><em data-gp="trigger-press"></em><em data-gp="trigger-release"></em></div>` +
        `<span class="gp-trigger-val" data-gp="trigger-val">0%</span></div>`;
      return `<div class="gp-head"><span class="gp-head-title">${t('title')}</span><span class="gp-pill" data-gp="status"></span></div><div class="gp-note" data-gp="status-detail"></div>` +
        `<div class="gp-block"><div class="gp-row"><span class="gp-label">${t('sourceLabel')}</span><div class="gp-seg" role="group" aria-label="${t('sourceLabel')}">` +
        `${seg('source', 'keyboard', t('sourceKeyboard'))}${seg('source', 'gamepad', t('sourceGamepad'))}${seg('source', 'auto', t('sourceAuto'))}${seg('source', 'mixed', t('sourceMixed'))}</div></div>` +
        `<div class="gp-note" data-gp="source-note"></div><div class="gp-row"><span class="gp-label">${t('legendLabel')}</span><div class="gp-seg" role="group" aria-label="${t('legendLabel')}">` +
        `${seg('legend', 'auto', t('legendAuto'))}${seg('legend', 'xbox', 'Xbox')}${seg('legend', 'playstation', 'PlayStation')}</div></div><div class="gp-note">${t('legendNote')}</div></div>` +
        `<div class="gp-block"><div class="gp-row"><span class="gp-label">${t('deviceLabel')}</span><div class="gp-inline">` +
        `<select class="gp-select" data-gp="device-select" aria-label="${t('deviceLabel')}"></select>` +
        `<button type="button" class="btn ghost gp-mini" data-gp="rescan">${t('rescan')}</button></div></div></div>` +
        `<div class="gp-block"><div class="gp-block-head"><span class="gp-block-title">${t('bindTitle')}</span>` +
        `<button type="button" class="btn ghost gp-mini" data-gp="reset-bindings">${t('resetBindings')}</button></div>` +
        `<div class="gp-bind-list">${rows}</div><div class="gp-note" data-gp="bind-note"></div><div class="gp-note gp-danger" data-gp="conflicts" hidden></div></div>` +
        `<div class="gp-block"><div class="gp-block-head"><span class="gp-block-title">${t('testTitle')}</span>` +
        `<button type="button" class="btn ghost gp-mini" data-gp="test-toggle">${t('testOpen')}</button></div>` +
        `<div class="gp-test" data-gp="test-panel" hidden><div class="gp-test-notice">${t('testNotice')}</div><div class="gp-test-live">` +
        `<div class="gp-test-line"><span class="gp-test-k">${t('testPressed')}</span><b data-gp="test-pressed">${t('testNone')}</b></div>` +
        `<div class="gp-test-line"><span class="gp-test-k">${t('testResult')}</span><b data-gp="test-result">${t('testNone')}</b></div></div>` +
        `<div class="gp-keycaps" data-gp="keycaps"></div><div class="gp-triggers">${trig('lt')}${trig('rt')}</div></div><div class="gp-note" data-gp="test-note"></div></div>` +
        `<div class="gp-block"><div class="gp-block-head"><span class="gp-block-title">${t('advTitle')}</span></div><div class="gp-adv">` +
        `<label>${t('advPress')}<input type="number" data-gp="press" min="0.10" max="0.95" step="0.05"></label>` +
        `<label>${t('advRelease')}<input type="number" data-gp="release" min="0.05" max="0.90" step="0.05"></label>` +
        `<label>${t('advChord')}<span class="gp-unit"><input type="number" data-gp="chordMs" min="20" max="300" step="10"> ms</span></label></div>` +
        `<div class="gp-note gp-danger" data-gp="adv-error" hidden></div><div class="gp-note">${t('advHeavy')}</div></div>` +
        `<div class="gp-note gp-status" data-gp="status-msg" role="status" aria-live="polite" hidden></div>`;
    }
    function cacheDom() {
      const skip = ['bind', 'clear-bind', 'bind-warn', 'trigger-name', 'trigger-fill', 'trigger-press', 'trigger-release', 'trigger-val'];
      root.querySelectorAll('[data-gp]').forEach(el => {
        if (skip.includes(el.dataset.gp)) return;
        dom[el.dataset.gp.replace(/-([a-z])/g, (m, ch) => ch.toUpperCase())] = el;
      });
      dom.sourceBtns = Array.from(root.querySelectorAll('[data-gp="source"]'));
      dom.legendBtns = Array.from(root.querySelectorAll('[data-gp="legend"]'));
      dom.bindRows = {};
      root.querySelectorAll('[data-bind-row]').forEach(row => {
        const rowEl = row;
        dom.bindRows[rowEl.dataset.bindRow] = { btn: rowEl.querySelector('[data-gp="bind"]'), clear: rowEl.querySelector('[data-gp="clear-bind"]'), warn: rowEl.querySelector('[data-gp="bind-warn"]') };
      });
      dom.triggerLt = root.querySelector('[data-gp="trigger-lt"]'); dom.triggerRt = root.querySelector('[data-gp="trigger-rt"]');
      dom.keycaps = root.querySelector('[data-gp="keycaps"]'); dom.keyEls = {}; keycapKey = '';
      dom.msg = dom.statusMsg;
    }
    function buildDom() { root.innerHTML = template(); cacheDom(); }
    /* ---------- 渲染 ---------- */
    function renderStatus() {
      const summary = Model.deviceSummary(state, langName), key = summary.tone === 'ok' ? 'statusOk' : summary.tone === 'warn' ? 'statusWarn' : summary.tone === 'error' ? 'statusError' : 'statusMuted';
      dom.status.textContent = t(key); dom.status.className = 'gp-pill gp-pill-' + summary.tone; dom.statusDetail.textContent = summary.text;
    }
    function renderSeg() {
      const canUse = !!adapterRef && state.available && !state.browser;
      dom.sourceBtns.forEach(btn => {
        const onBtn = settings.source === btn.dataset.value;
        btn.classList.toggle('is-active', onBtn); btn.setAttribute('aria-pressed', onBtn ? 'true' : 'false');
        btn.disabled = btn.dataset.value !== 'keyboard' && !canUse;
      });
      dom.legendBtns.forEach(btn => { const onBtn = settings.legend === btn.dataset.value; btn.classList.toggle('is-active', onBtn); btn.setAttribute('aria-pressed', onBtn ? 'true' : 'false'); });
      dom.sourceNote.textContent = t('source' + settings.source.charAt(0).toUpperCase() + settings.source.slice(1) + 'Note');
    }
    function renderDevices() {
      const canUse = !!adapterRef && state.available && !state.browser;
      dom.rescan.disabled = !canUse || rescanning; dom.rescan.textContent = rescanning ? t('rescanning') : t('rescan');
      dom.deviceSelect.disabled = !canUse;
      const optionKey = [langName, state.selectedId, state.devices.map(d => d.sessionId + ':' + d.name + ':' + d.family).join('|')].join('#');
      if (optionKey !== deviceOptionsKey) {
        deviceOptionsKey = optionKey;
        const counts = {}, seen = {}, options = [`<option value="">${esc(t('deviceAuto'))}</option>`];
        state.devices.forEach(d => { counts[d.name] = (counts[d.name] || 0) + 1; });
        state.devices.forEach(d => {
          seen[d.name] = (seen[d.name] || 0) + 1;
          const suffix = counts[d.name] > 1 ? ' #' + seen[d.name] : '';
          const family = d.family === 'playstation' ? t('familyPlaystation') : d.family === 'xbox' ? t('familyXbox') : t('familyUnknown');
          options.push(`<option value="${esc(d.sessionId)}">${esc(d.name + suffix + ' · ' + family)}</option>`);
        });
        dom.deviceSelect.innerHTML = options.join('');
      }
      dom.deviceSelect.value = state.devices.some(d => d.sessionId === state.selectedId) ? state.selectedId : '';
    }
    function renderBindings() {
      const opts = legendOpts(), conflictSet = Model.conflictActionSet(settings.bindings);
      const canCapture = !!adapterRef && state.available && !state.browser && state.devices.length > 0 && !state.busy && !testStarting;
      Model.ACTIONS.forEach(action => {
        const ref = dom.bindRows[action.id], value = Model.getBinding(settings.bindings, action.id), capturing = !!capture && capture.action === action.id;
        ref.btn.textContent = capturing ? (capture.pending ? Model.bindingLabel(capture.pending, opts) + ' + …' : t('capturing')) : Model.bindingLabel(value, opts);
        ref.btn.classList.toggle('is-capturing', capturing); ref.btn.classList.toggle('is-empty', !value && !capturing);
        ref.btn.classList.toggle('is-conflict', conflictSet.has(action.id));
        ref.btn.disabled = !capturing && !canCapture; ref.btn.setAttribute('aria-pressed', capturing ? 'true' : 'false');
        ref.clear.disabled = capturing || !value; ref.warn.hidden = !conflictSet.has(action.id);
      });
      const conflicts = Model.detectConflicts(settings.bindings);
      dom.conflicts.hidden = conflicts.length === 0;
      dom.conflicts.textContent = conflicts.map(item => item[langName]).join(langName === 'en' ? '; ' : '；');
      dom.bindNote.textContent = capture ? t('captureHint') : t('bindHint');
      dom.resetBindings.disabled = !!capture;
    }
    function renderKeycaps() {
      const family = currentFamily(), resolved = Model.resolveLegend(settings.legend, family);
      const glyphs = typeof GamepadGlyphs !== 'undefined' && GamepadGlyphs && typeof GamepadGlyphs.render === 'function';
      const key = resolved + '|' + langName + '|' + (glyphs ? 'g' : 't');
      if (key !== keycapKey) {
        keycapKey = key;
        dom.keycaps.innerHTML = Model.KEYCAP_ORDER.map(code => {
          const label = Model.codeLabel(code, settings.legend, family), svg = glyphs ? GamepadGlyphs.render({ family: resolved, binding: code }) : '';
          return `<span class="gp-test-key${svg ? ' has-glyph' : ''}" data-code="${code}" data-label="${esc(label)}" title="${esc(label)}">${svg || esc(label)}</span>`;
        }).join('');
        dom.keyEls = {};
        dom.keycaps.querySelectorAll('[data-code]').forEach(el => { dom.keyEls[el.dataset.code] = el; });
      }
      const pressed = new Set(testState.pressed);
      Model.KEYCAP_ORDER.forEach(code => {
        const el = dom.keyEls[code]; if (!el) return;
        const down = pressed.has(code);
        el.classList.toggle('is-down', down);
        const glyph = el.querySelector('.gp-glyph'); if (glyph) glyph.classList.toggle('is-current', down);
      });
    }
    function renderTest() {
      const canStart = !!adapterRef && state.available && !state.browser && state.devices.length > 0 && !state.busy && !testStarting;
      dom.testToggle.textContent = testOpen ? t('testClose') : (testStarting ? t('testStarting') : t('testOpen'));
      dom.testToggle.disabled = !testOpen && !testStarting && !canStart; dom.testPanel.hidden = !testOpen;
      let note = '';
      if (!adapterRef || state.browser) note = t('noAdapter');
      else if (!state.available) note = Model.deviceSummary(state, langName).text;
      else if (state.busy && !testOpen) note = t(state.recording ? 'busyRecord' : 'busyPlay');
      else if (!state.devices.length && !testOpen) note = t('noDeviceTest');
      else if (!testOpen) note = t('testHint');
      dom.testNote.textContent = note;
      if (!testOpen) return;
      renderKeycaps();
      const view = Model.testView(testState, settings, langName, currentFamily());
      dom.testPressed.textContent = view.pressedText; dom.testResult.textContent = view.resultText;
      [['lt', dom.triggerLt], ['rt', dom.triggerRt]].forEach(([code, box]) => {
        const trig = view.triggers[code];
        box.querySelector('[data-gp="trigger-name"]').textContent = trig.name;
        box.querySelector('[data-gp="trigger-fill"]').style.width = trig.percent + '%';
        box.querySelector('[data-gp="trigger-val"]').textContent = trig.percent + '%';
        box.querySelector('[data-gp="trigger-press"]').style.left = trig.pressLeft + '%';
        box.querySelector('[data-gp="trigger-release"]').style.left = trig.releaseLeft + '%';
        box.classList.toggle('is-down', trig.down); box.title = trig.name + ' ' + trig.percent + '%';
      });
    }
    function renderAdvanced() {
      dom.press.value = String(settings.press); dom.release.value = String(settings.release); dom.chordMs.value = String(settings.chordMs);
      dom.press.disabled = dom.release.disabled = dom.chordMs.disabled = !adapterRef; dom.advError.hidden = !advError; dom.advError.textContent = advError || '';
    }
    function render() {
      if (!alive) return;
      renderStatus(); renderSeg(); renderDevices(); renderBindings(); renderTest(); renderAdvanced();
      dom.msg.hidden = !lastMessage.text; dom.msg.textContent = lastMessage.text || '';
      dom.msg.className = 'gp-note gp-status' + (lastMessage.tone ? ' is-' + lastMessage.tone : '');
    }
    /* ---------- 适配器状态 ---------- */
    function applyPayload(raw, opts) {
      const o = opts || {};
      rawState = raw && typeof raw === 'object' ? raw : {};
      const next = Model.normalizeAdapterState(rawState);
      state = next;
      settings = (!capture && !testOpen && !o.keepLocalSettings) ? next.settings : Model.normalize(settings);
      if (next.disconnected || (next.selectedId && !next.devices.some(d => d.sessionId === next.selectedId))) {
        if (capture) cancelCapture(true);
        if (testOpen || testStarting) closeTest(true);
      }
      if (testOpen && Array.isArray(next.pressed)) testState.pressed = next.pressed.slice();
    }
    function handleCaptureEvent(ev) {
      if (!capture || !ev || typeof ev !== 'object') return;
      const code = String(ev.code == null ? '' : ev.code).toLowerCase();
      if (ev.type === 'down') {
        const res = Model.captureDown({ pending: capture.pending }, code);
        capture.pending = res.state.pending;
        if (res.error) lastMessage = { text: Model.captureErrorText(res.error, langName), tone: 'error' };
        else if (res.binding) finishCapture(res.binding);
      } else if (ev.type === 'up') {
        const res = Model.captureUp({ pending: capture.pending }, code);
        capture.pending = res.state.pending;
        if (res.binding) finishCapture(res.binding);
      }
    }
    function onPatch(patch) {
      if (!alive || !patch || typeof patch !== 'object') return;
      const prevPressed = testState.pressed.slice(), prevState = state;
      rawState = Model.mergePatch(rawState, patch);
      const next = Model.normalizeAdapterState(rawState);
      state = next;
      if (!capture && !testOpen && !testStarting) settings = next.settings;
      const events = Model.deriveEvents(patch, prevPressed);
      if (capture) events.forEach(handleCaptureEvent);
      if (testOpen || capture) {
        if (Array.isArray(patch.pressed)) testState.pressed = next.pressed.slice();
        else events.forEach(ev => { testState = Model.reduceTestEvent(testState, ev, settings); });
        if (patch.triggers && typeof patch.triggers === 'object') {
          ['lt', 'rt'].forEach(code => {
            const value = next.triggers[code], has = testState.pressed.includes(code);
            testState.triggers[code] = value;
            testState.triggerDown[code] = Model.applyHysteresis(testState.triggerDown[code], value, settings.press, settings.release);
            if (testState.triggerDown[code] && !has) testState.pressed.push(code);
            if (!testState.triggerDown[code] && has) testState.pressed = testState.pressed.filter(item => item !== code);
          });
        }
      }
      if (next.disconnected || (prevState.selectedId && next.selectedId && !next.devices.some(d => d.sessionId === next.selectedId))) {
        if (capture) cancelCapture(true);
        if (testOpen || testStarting) closeTest(true);
        lastMessage = { text: t('deviceLost'), tone: 'warn' };
      }
      render();
    }
    function ensureSubscribed() {
      if (!alive || !adapterRef || subscribed || typeof adapterRef.subscribe !== 'function') return;
      try { const off = adapterRef.subscribe(onPatch); if (typeof off === 'function') { unsubscribe = off; subscribed = true; } } catch (err) { /* 适配器未提供流式更新时忽略 */ }
    }
    function releaseSub() {
      if (unsubscribe) { try { unsubscribe(); } catch (err) { /* 忽略取消订阅失败 */ } }
      unsubscribe = null; subscribed = false;
    }
    async function refresh() {
      if (!alive || !adapterRef) { render(); return; }
      const seq = ++opSeq;
      try {
        const raw = await adapterRef.getState();
        if (!alive || seq !== opSeq) return;
        applyPayload(raw); render();
      } catch (err) { if (!alive || seq !== opSeq) return; message('loadFail', 'error', { msg: (err && err.message) || String(err || '') }); }
    }
    async function commit(next, okKey) {
      const prev = settings, patch = Model.buildPatch(prev, next);
      if (!patch) { render(); return true; }
      settings = next; advError = ''; render();
      try {
        if (!adapterRef || typeof adapterRef.save !== 'function') throw new Error(t('noAdapter'));
        const res = await adapterRef.save(patch);
        if (!alive) return false;
        if (Model.looksLikeState(res)) {
          const merged = res.state && typeof res.state === 'object' ? res.state : res;
          if (merged.settings || merged.gamepad) {
            applyPayload(Object.assign({}, rawState, merged), { keepLocalSettings: !!capture || testOpen });
            if (!capture && !testOpen) settings = state.settings;
          }
        }
        if (okKey) lastMessage = { text: t(okKey), tone: 'ok' };
        render(); return true;
      } catch (err) {
        if (!alive) return false;
        settings = prev; lastMessage = { text: t('saveFail', { msg: (err && err.message) || String(err || '') }), tone: 'error' };
        render(); return false;
      }
    }
    /* ---------- 测试与捕获 ---------- */
    function stopTestStream() {
      testSeq += 1; testState = Model.createTestState(); releaseSub();
      state.testing = false; rawState.testing = false;
      if (adapterRef && typeof adapterRef.stopTest === 'function') {
        try { const pending = adapterRef.stopTest(); if (pending && typeof pending.catch === 'function') pending.catch(() => {}); } catch (err) { /* 忽略停止测试失败 */ }
      }
    }
    function closeTest(silent) {
      if (!testOpen && !testStarting && !capture) return;
      capture = null; testOpen = false; testStarting = false; stopTestStream();
      ensureSubscribed();
      if (!silent) lastMessage = { text: t('testClosed'), tone: '' };
      render();
    }
    async function openTest() {
      if (testOpen || testStarting) return;
      if (!adapterRef) { message('noAdapter', 'error'); return; }
      if (!state.available || state.browser) { message('unavailable', 'error'); return; }
      if (state.busy) { message(state.recording ? 'busyRecord' : 'busyPlay', 'warn'); return; }
      if (!state.devices.length) { message('noDeviceTest', 'warn'); return; }
      const token = ++testSeq; testStarting = true; render();
      try {
        if (typeof adapterRef.startTest === 'function') {
          const res = await adapterRef.startTest();
          if (!alive || token !== testSeq) return;
          if (res && res.ok === false) throw new Error(res.error || t('startFail'));
          if (Model.looksLikeState(res)) applyPayload(Object.assign({}, rawState, res), { keepLocalSettings: true });
          else state.testing = true;
        } else state.testing = true;
      } catch (err) { if (!alive || token !== testSeq) return; testStarting = false; message('startFail', 'error', { msg: (err && err.message) || String(err || '') }); return; }
      testStarting = false; testOpen = true; testState = Model.createTestState();
      ensureSubscribed(); lastMessage = { text: '', tone: '' }; render();
    }
    async function startCapture(actionId) {
      if (capture && capture.action === actionId) { cancelCapture(); return; }
      if (capture) cancelCapture(true);
      if (!adapterRef) { message('noAdapter', 'error'); return; }
      if (!state.available || state.browser) { message('unavailable', 'error'); return; }
      if (!state.devices.length) { message('noDeviceCapture', 'warn'); return; }
      if (state.busy && !testOpen) { message(state.recording ? 'busyRecord' : 'busyPlay', 'warn'); return; }
      let startedTest = false;
      if (!testOpen) {
        const token = ++testSeq; testStarting = true; render();
        try {
          if (typeof adapterRef.startTest === 'function') {
            const res = await adapterRef.startTest();
            if (!alive || token !== testSeq) return;
            if (res && res.ok === false) throw new Error(res.error || t('startFail'));
            if (Model.looksLikeState(res)) applyPayload(Object.assign({}, rawState, res), { keepLocalSettings: true });
            else state.testing = true;
          }
        } catch (err) { if (!alive || token !== testSeq) return; testStarting = false; message('captureFail', 'error', { msg: (err && err.message) || String(err || '') }); return; }
        testStarting = false; startedTest = true; testState = Model.createTestState();
      }
      capture = { action: actionId, pending: '', startedTest };
      ensureSubscribed(); lastMessage = { text: t('capturing'), tone: 'info' }; render();
    }
    function cancelCapture(silent) {
      if (!capture) return;
      const startedTest = capture.startedTest;
      capture = null;
      if (startedTest && !testOpen) { stopTestStream(); ensureSubscribed(); }
      if (!silent) lastMessage = { text: t('captureCancelled'), tone: '' };
      render();
    }
    function finishCapture(binding) {
      const current = capture;
      if (!current) return;
      capture = null;
      if (current.startedTest && !testOpen) { stopTestStream(); ensureSubscribed(); }
      const next = Model.normalize(Object.assign({}, settings, { bindings: Model.setBinding(settings.bindings, current.action, binding) }));
      const label = Model.bindingLabel(binding, legendOpts());
      commit(next).then(ok => {
        if (!alive || !ok) return;
        const conflict = Model.conflictActionSet(next.bindings).has(current.action);
        lastMessage = { text: t(conflict ? 'boundConflict' : 'bound', { label }), tone: conflict ? 'warn' : 'ok' };
        render();
      });
    }
    async function rescan() {
      if (!adapterRef || rescanning) return;
      rescanning = true;
      const seq = ++opSeq; render();
      try {
        if (typeof adapterRef.rescan === 'function') await adapterRef.rescan();
        const raw = await adapterRef.getState();
        if (!alive || seq !== opSeq) return;
        applyPayload(raw, { keepLocalSettings: !!capture || testOpen });
        rescanning = false; lastMessage = { text: t('rescanned'), tone: 'ok' };
      } catch (err) {
        if (!alive || seq !== opSeq) return;
        rescanning = false; lastMessage = { text: t('rescanFail', { msg: (err && err.message) || String(err || '') }), tone: 'error' };
      }
      render();
    }
    async function selectDevice(sessionId) {
      if (!adapterRef) return;
      const device = state.devices.find(item => item.sessionId === sessionId) || null;
      const pref = device ? (device.family === 'playstation' ? 'playstation' : device.family === 'xbox' ? 'xbox' : 'unknown') : 'auto';
      const seq = ++opSeq;
      try {
        const res = typeof adapterRef.selectDevice === 'function' ? await adapterRef.selectDevice(sessionId || '') : null;
        if (!alive || seq !== opSeq) return;
        if (Model.looksLikeState(res)) applyPayload(Object.assign({}, rawState, res), { keepLocalSettings: true });
        else { state.selectedId = sessionId || ''; rawState.selectedId = sessionId || ''; }
        render();
      } catch (err) { if (!alive || seq !== opSeq) return; message('saveFail', 'error', { msg: (err && err.message) || String(err || '') }); return; }
      await commit(Model.normalize(Object.assign({}, settings, { device: pref })));
    }
    /* ---------- 事件 ---------- */
    function onRootClick(event) {
      const target = event.target && event.target.closest ? event.target : null;
      if (!target) return;
      const seg = target.closest('[data-gp="source"], [data-gp="legend"]'), bindBtn = target.closest('[data-gp="bind"]');
      if (capture && (!bindBtn || bindBtn.dataset.action !== capture.action)) cancelCapture(true);
      if (seg) {
        commit(Model.normalize(Object.assign({}, settings, seg.dataset.gp === 'source' ? { source: seg.dataset.value } : { legend: seg.dataset.value })));
        return;
      }
      if (bindBtn) { startCapture(bindBtn.dataset.action); return; }
      const clearBtn = target.closest('[data-gp="clear-bind"]');
      if (clearBtn) {
        commit(Model.normalize(Object.assign({}, settings, { bindings: Model.setBinding(settings.bindings, clearBtn.dataset.action, '') })), 'clearDone');
        return;
      }
      if (target.closest('[data-gp="reset-bindings"]')) {
        commit(Model.normalize(Object.assign({}, settings, { bindings: Model.defaultBindings() })), 'resetDone'); return;
      }
      if (target.closest('[data-gp="rescan"]')) { rescan(); return; }
      if (target.closest('[data-gp="test-toggle"]')) { if (testOpen || testStarting) closeTest(); else openTest(); }
    }
    function onRootChange(event) {
      const el = event.target;
      if (!el || !el.dataset) return;
      if (el.dataset.gp === 'device-select') { selectDevice(el.value || ''); return; }
      if (el.dataset.gp !== 'press' && el.dataset.gp !== 'release' && el.dataset.gp !== 'chordMs') return;
      const raw = Object.assign({}, settings, {
        press: el.dataset.gp === 'press' ? Number(el.value) : settings.press,
        release: el.dataset.gp === 'release' ? Number(el.value) : settings.release,
        chordMs: el.dataset.gp === 'chordMs' ? Number(el.value) : settings.chordMs
      });
      const checked = Model.validate(raw);
      if (!checked.ok) {
        const first = checked.errors[0];
        advError = langName === 'en' ? first.en : first.zh; renderAdvanced(); return;
      }
      advError = ''; commit(Model.normalize(raw));
    }
    function onKeydown(event) {
      if (event.key !== 'Escape') return;
      if (capture) { event.preventDefault(); event.stopPropagation(); cancelCapture(); }
      else if (testOpen || testStarting) { event.preventDefault(); event.stopPropagation(); closeTest(); }
    }
    function onBlur() {
      if (!alive) return;
      const wasActive = !!(capture || testOpen || testStarting);
      if (capture) cancelCapture(true);
      if (testOpen || testStarting) closeTest(true);
      releaseSub();
      if (wasActive) lastMessage = { text: t('pausedOnBlur'), tone: '' };
      render();
    }
    function onFocus() {
      if (!alive || !adapterRef || !root.getClientRects().length) return;
      ensureSubscribed(); refresh();
    }
    function onVisibility() { if (document.hidden) onBlur(); else onFocus(); }
    function onLanguage() {
      if (!alive) return;
      const next = getLang();
      if (next === langName) return;
      langName = next;
      if (capture) cancelCapture(true);
      buildDom(); render();
    }
    function start() {
      container.appendChild(root); buildDom();
      on(root, 'click', onRootClick); on(root, 'change', onRootChange);
      on(document, 'keydown', onKeydown, true); on(document, 'ww:language-changed', onLanguage);
      on(window, 'blur', onBlur); on(window, 'focus', onFocus); on(document, 'visibilitychange', onVisibility);
      if (typeof IntersectionObserver === 'function') {
        try {
          io = new IntersectionObserver(entries => entries.forEach(entry => { if (!entry.isIntersecting) onBlur(); else onFocus(); }));
          io.observe(root);
        } catch (err) { io = null; }
      }
      ensureSubscribed(); render(); refresh();
    }
    function destroy() {
      if (!alive) return;
      alive = false; opSeq += 1; testSeq += 1; releaseSub();
      if (io) { try { io.disconnect(); } catch (err) { /* 忽略观察器回收失败 */ } io = null; }
      listeners.splice(0).forEach(([target, type, fn, opts]) => { try { target.removeEventListener(type, fn, opts); } catch (err) { /* 忽略解绑失败 */ } });
      if (adapterRef && typeof adapterRef.stopTest === 'function') {
        try { const pending = adapterRef.stopTest(); if (pending && typeof pending.catch === 'function') pending.catch(() => {}); } catch (err) { /* 忽略停止测试失败 */ }
      }
      capture = null; testOpen = false; testStarting = false;
      if (root.parentNode) root.parentNode.removeChild(root);
    }
    return { start, destroy, refresh, root };
  }
  function mount(container, adapter) {
    if (!container || typeof container.appendChild !== 'function' || typeof document === 'undefined') return null;
    unmount();
    const instance = createInstance(container, adapter);
    active = instance; instance.start();
    return { unmount: () => instance.destroy(), refresh: () => instance.refresh(), root: instance.root };
  }
  function unmount() {
    if (!active) return;
    const instance = active; active = null; instance.destroy();
  }
  return { mount, unmount, text: TEXT, __internals: { getLang } };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = AppSettingsGamepad;
