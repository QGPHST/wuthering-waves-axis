/* WWAxis 1.1.0 S4 · 云端分享 / 导入预览（渐进增强 #modal-share、#modal-import）
 * 依赖：Share / AxisFile / I18n / window.wwDesktop.cloudShare（可选）/ Api（仅旧本机码）。
 * 中文原文即 I18n key；本文件自带 EN 词典并注册到 I18n.EN，主 Agent 可迁移至公共语言包。 */
const AppCloudShare = (function () {
  'use strict';
  const EN = {
    '分享当前轴': 'Share current axis', '导入轴': 'Import axis', '分享轴': 'Shared axis', '未选择角色': 'No characters selected', '缺少角色包': 'Character pack missing', '{slot} 号位': 'Slot {slot}', '启动轴': 'Startup', '只打一遍': 'Played once', '循环轴': 'Loop', '循环播放': 'Loops', '不循环': 'No loop', '循环 {n} 轮': '{n} loop(s)', '{n} 步': '{n} steps', '缺少角色包：{ids}。确认后会保留原槽位和全部步骤。': 'Missing character packs: {ids}. Slots and all steps will be kept after confirming.', '云端分享': 'Cloud sharing', '6 位 · 30 天': '6 chars · 30 days', '不可用': 'Unavailable', '正在检查云端分享服务…': 'Checking cloud sharing…', '当前版本未提供云端分享功能。你仍可使用离线链接或 .wwaxis 文件。': 'Cloud sharing is not available in this version. Offline links and .wwaxis files still work.', '云端分享服务尚未配置。你仍可使用离线链接或 .wwaxis 文件。': 'Cloud sharing is not configured. Offline links and .wwaxis files still work.', '无法读取云端分享配置。你仍可使用离线链接或 .wwaxis 文件。': 'Could not read cloud sharing configuration. Offline links and .wwaxis files still work.', '把整条轴上传到云端并生成 6 位分享码，对方在 30 天内凭码导入。': 'Upload the whole axis to create a 6-character code others can import within 30 days.', '云端分享码 · 30 天内有效 · 无需登录': 'Cloud code · valid 30 days · no sign-in required', '上传当前轴并生成云端码': 'Upload this axis and create a cloud code', '确认上传': 'Confirm upload', '取消': 'Cancel', '确认上传当前轴？': 'Upload the current axis?', '将上传：{team} · 启动轴 {startup} 步 / 循环轴 {loop} 步（含批注、条件、键位与图标风格）。': 'Will upload: {team} · startup {startup} steps / loop {loop} steps (including notes, conditions, key bindings and icon style).', '隐私提示：上传内容包含整条轴（队伍、步骤、键位、批注、条件与变量等），由第三方云服务保存 30 天。任何持码者都可读取，请勿上传敏感信息；可改用离线链接或 .wwaxis 文件。': 'Privacy: the upload contains the whole axis (team, steps, key bindings, notes, conditions, variables and more) and is stored by a third-party cloud service for 30 days. Anyone with the code can read it, so do not upload sensitive information. Use an offline link or .wwaxis file instead when needed.', '正在上传并生成分享码…': 'Uploading and creating a code…', '云端分享码': 'Cloud share code', '有效期至 {time}': 'Valid until {time}', '剩余约 {n} 天': 'About {n} day(s) left', '已过期，请重新生成': 'Expired — create a new code', '复制分享码': 'Copy code', '复制完整分享文案': 'Copy full share text', '重新生成': 'Create new code', '已复制分享码': 'Share code copied', '已复制分享文案': 'Share text copied', '已复制旧本机码': 'Legacy local code copied', '复制失败，请手动选择文本复制': 'Copy failed. Please select and copy the text manually.', '【WWAxis 云端分享码】{code}\n{team} · 启动轴 {startup} 步 · 循环轴 {loop} 步\n有效期至 {time}\n在 WWAxis 打开「导入轴 → 云端分享码」输入此码。': '[WWAxis cloud share code] {code}\n{team} · Startup {startup} steps · Loop {loop} steps\nValid until {time}\nOpen "Import axis → Cloud share code" in WWAxis and enter this code.', '网络异常，无法连接云端分享服务。请检查网络，或改用离线链接 / .wwaxis 文件。': 'Network error: could not reach the cloud sharing service. Check your connection, or use an offline link / .wwaxis file.', '云端分享服务响应超时。请稍后重试，或改用离线链接 / .wwaxis 文件。': 'The cloud sharing service timed out. Try again later, or use an offline link / .wwaxis file.', '云端分享服务暂时不可用。请稍后重试，或改用离线链接 / .wwaxis 文件。': 'The cloud sharing service is temporarily unavailable. Try again later, or use an offline link / .wwaxis file.', '云端返回了异常结果，请稍后重试或改用离线链接 / .wwaxis 文件。': 'The cloud returned an unexpected response. Try again later, or use an offline link / .wwaxis file.', '分享码不存在或已过期（有效期 30 天）。': 'The code does not exist or has expired (valid for 30 days).', '分享码格式无效。请输入 6 位字母和数字（不含 0、O、1、I）。': 'Invalid code. Enter 6 letters/digits (no 0, O, 1 or I).', '轴数据超过云端分享上限，请改用 .wwaxis 文件。': 'This axis exceeds the cloud sharing limit. Please use a .wwaxis file instead.', '轴内容可能无法完整通过云端分享，请改用 .wwaxis 文件。': 'Some axis data might not survive cloud sharing. Please use a .wwaxis file instead.', '轴数据校验失败：{msg}': 'Axis validation failed: {msg}', '云端分享数据无法解析或版本不受支持，请让分享者改用 .wwaxis 文件。': 'The shared cloud data cannot be decoded or its version is unsupported. Ask the sender to use a .wwaxis file.', '请求过于频繁，请在 {n} 秒后重试。': 'Too many requests. Try again in {n} s.', '请求过于频繁，请稍后重试。': 'Too many requests. Try again later.', '{n} 秒后可重试': 'Retry in {n} s', '重新上传': 'Upload again', '云端分享服务未配置。请使用离线链接或 .wwaxis 文件。': 'Cloud sharing is not configured. Use an offline link or a .wwaxis file.', '离线分享': 'Offline sharing', '无需联网': 'No network needed', '无需联网，始终可用；哈希链接包含启动轴与循环轴。': 'No network needed and always available. The hash link includes both startup and loop axes.', '生成离线链接': 'Create offline link', '导出 .wwaxis 文件': 'Export .wwaxis file', '复制离线链接': 'Copy offline link', '离线链接已生成（包含启动轴与循环轴）': 'Offline link created (includes startup and loop axes).', '离线链接': 'Offline link', '旧本机码（仅原后端）': 'Legacy local code (old backend only)', '旧本机码仅由原本机后端生成和读取，不能跨设备，也不能作为云端分享码。': 'Legacy local codes are created and read only by the old local backend. They do not work across devices and are not cloud share codes.', '生成旧本机码': 'Create legacy code', '正在连接旧本机后端…': 'Connecting to legacy local backend…', '旧本机后端未连接。请在同一后端环境重试，或改用离线链接 / .wwaxis 文件。': 'The legacy local backend is offline. Retry in the same backend environment, or use an offline link / .wwaxis file.', '旧本机码生成失败：{msg}': 'Could not create legacy code: {msg}', '旧本机码': 'Legacy local code', '复制旧本机码': 'Copy legacy code', '把 .wwaxis 文件拖到这里': 'Drop a .wwaxis file here', '也可以选择文件；导入前会先预览': 'Or choose a file; you will preview it before importing', '选择轴文件': 'Choose axis file', '或通过分享码 / 链接导入': 'Or import with a share code / link', '仅原后端': 'Old backend only', '输入 6 位云端分享码（字母 + 数字，不含 0 / O / 1 / I）。': 'Enter the 6-character cloud code (letters + digits, no 0 / O / 1 / I).', '例如 ABC234': 'e.g. ABC234', '查询并预览': 'Fetch & preview', '查询中…': 'Fetching…', '旧本机码由原本机后端生成，只能在同一后端环境读取，不能跨设备。': 'Legacy local codes are created by the old local backend and can only be read in the same backend environment.', '查询旧本机码': 'Fetch local code', '此环境未启用云端分享桥接，无法查询云端码。请使用 .wwaxis 文件、离线链接或旧本机码。': 'Cloud sharing bridge is unavailable here. Use a .wwaxis file, an offline link or a legacy local code.', '云端分享服务尚未配置，暂时无法查询云端码。请使用 .wwaxis 文件、离线链接或旧本机码。': 'Cloud sharing is not configured. Use a .wwaxis file, an offline link or a legacy local code.', '正在检查云端分享配置…': 'Checking cloud sharing configuration…', '导入前只会先解析并预览，不会修改当前轴；点击「确认导入」后才会替换当前编辑器内容。云端码由第三方云服务保存 30 天且任何持码者可读，请勿分享敏感信息；离线链接与 .wwaxis 文件不经过云端。': 'Importing only parses and previews first; the current axis is untouched until you click "Confirm import". Cloud codes are stored by a third-party cloud service for 30 days and readable by anyone with the code, so do not share sensitive information; offline links and .wwaxis files stay local.', '离线链接 / JSON / Base64': 'Offline link / JSON / Base64', 'wuthering-axis:... / .wwaxis JSON / Base64': 'wuthering-axis:... / .wwaxis JSON / Base64', '解析并预览': 'Parse & preview', '导入预览': 'Import preview', '来源：云端码 {code}': 'Source: cloud code {code}', '来源：旧本机码 {code}': 'Source: legacy local code {code}', '来源：离线链接': 'Source: offline link', '来源：轴文件': 'Source: axis file', '来源：JSON 文本': 'Source: JSON text', '确认后将替换当前编辑器中的轴；取消预览不会修改任何内容。': 'Confirming replaces the axis in the editor; cancelling the preview changes nothing.', '确认导入': 'Confirm import', '正在导入…': 'Importing…', '取消预览': 'Cancel preview', '6 位分享码请使用上方「云端分享码」或「旧本机码」入口。': 'Use the "Cloud share code" or "Legacy local code" tab above for 6-character codes.', '分享数据解析失败，请检查链接或 JSON 格式。': 'Could not parse the shared data. Check the link or JSON format.', '请输入要导入的链接、JSON 或 Base64。': 'Enter a link, JSON or Base64 to import.', '导入失败：{msg}': 'Import failed: {msg}', '仅支持 .wwaxis 或 .json 轴文件。': 'Only .wwaxis or .json axis files are supported.', '文件超过 {n}KB 上限。': 'The file exceeds the {n}KB limit.', '读取失败：{msg}': 'Read failed: {msg}', '导入失败': 'Import failed', '关闭': 'Close'
  };
  const ACTIONS = ['share-cloud-start', 'share-cloud-confirm', 'share-cloud-cancel', 'share-cloud-reset', 'share-cloud-retry', 'share-copy-code', 'share-copy-text', 'share-link', 'share-copy-link', 'share-export', 'share-legacy', 'share-copy-local', 'import-pick-file', 'import-confirm', 'import-cancel', 'cloud-query', 'local-query', 'text-preview'];
  const RETRYABLE = ['NETWORK', 'TIMEOUT', 'UNAVAILABLE', 'BAD_RESPONSE', 'RATE_LIMITED'], CLOUD_MAX = 128 * 1024;
  const ERR = {
    NOT_CONFIGURED: '云端分享服务尚未配置。你仍可使用离线链接或 .wwaxis 文件。', MISSING_BRIDGE: '当前版本未提供云端分享功能。你仍可使用离线链接或 .wwaxis 文件。', STATUS_ERROR: '无法读取云端分享配置。你仍可使用离线链接或 .wwaxis 文件。',
    NETWORK: '网络异常，无法连接云端分享服务。请检查网络，或改用离线链接 / .wwaxis 文件。', TIMEOUT: '云端分享服务响应超时。请稍后重试，或改用离线链接 / .wwaxis 文件。', UNAVAILABLE: '云端分享服务暂时不可用。请稍后重试，或改用离线链接 / .wwaxis 文件。',
    NOT_FOUND: '分享码不存在或已过期（有效期 30 天）。', BAD_CODE: '分享码格式无效。请输入 6 位字母和数字（不含 0、O、1、I）。', INVALID: '分享码格式无效。请输入 6 位字母和数字（不含 0、O、1、I）。',
    TOO_LARGE: '轴数据超过云端分享上限，请改用 .wwaxis 文件。', LOSSY: '轴内容可能无法完整通过云端分享，请改用 .wwaxis 文件。', DECODE: '云端分享数据无法解析或版本不受支持，请让分享者改用 .wwaxis 文件。',
    TEXT_DECODE: '分享数据解析失败，请检查链接或 JSON 格式。', TEXT_EMPTY: '请输入要导入的链接、JSON 或 Base64。', TEXT_CODE_HINT: '6 位分享码请使用上方「云端分享码」或「旧本机码」入口。',
    OFFLINE_BACKEND: '旧本机后端未连接。请在同一后端环境重试，或改用离线链接 / .wwaxis 文件。', FILE_TYPE: '仅支持 .wwaxis 或 .json 轴文件。', FETCH_FAILED: '网络异常，无法连接云端分享服务。请检查网络，或改用离线链接 / .wwaxis 文件。'
  };
  let ctx = null, els = null, bound = false, tick = null, session = 0, S = null, I = null;

  function t(key, params) {
    const lang = typeof I18n !== 'undefined' && I18n.getLang ? I18n.getLang() : 'zh';
    let text = lang === 'en' ? (EN[key] || key) : key;
    if (params) Object.keys(params).forEach(k => { text = text.split('{' + k + '}').join(String(params[k])); });
    return text;
  }
  function el(tag, cls, text) { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function div(cls, text) { return el('div', cls, text); }
  function ico(name) { const n = el('span', 'ui-ico'); n.dataset.ui = name; n.setAttribute('aria-hidden', 'true'); return n; }
  function btn(text, cls, action) { const b = el('button', 'btn' + (cls ? ' ' + cls : ''), text); b.type = 'button'; if (action) b.dataset.csAction = action; return b; }
  function add(parent) { for (let i = 1; i < arguments.length; i++) if (arguments[i]) parent.append(arguments[i]); return parent; }
  function clear(n) { while (n && n.firstChild) n.removeChild(n.firstChild); }
  function q(root, sel) { return root && root.querySelector ? root.querySelector(sel) : null; }
  function mark(n, value) { n.dataset.cs = value; return n; }
  function bridge() { try { const cs = window.wwDesktop && window.wwDesktop.cloudShare; return cs && typeof cs === 'object' ? cs : null; } catch (e) { return null; } }
  function normCode(v) { return String(v == null ? '' : v).trim().toUpperCase().replace(/\s+/g, ''); }
  function validCode(v) { return /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/.test(v); }
  function byteSize(text) { try { if (typeof Blob === 'function') return new Blob([text]).size; if (typeof TextEncoder === 'function') return new TextEncoder().encode(text).length; } catch (e) { /* fallback */ } return String(text).length; }
  function pad2(n) { return String(n).padStart(2, '0'); }
  function formatExpiry(iso) {
    const ms = typeof iso === 'string' ? Date.parse(iso) : NaN, d = new Date(ms); if (!Number.isFinite(ms)) return '';
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }
  function expired(iso) { return Number.isFinite(Date.parse(iso || '')) && Date.parse(iso) <= Date.now(); }
  function daysLeft(iso) { const ms = Date.parse(iso); return Number.isFinite(ms) ? Math.max(0, Math.ceil((ms - Date.now()) / 86400000)) : 0; }
  function remainSec(err) { return err && err.retryUntil ? Math.max(0, Math.ceil((err.retryUntil - Date.now()) / 1000)) : 0; }
  function makeError(code, info) {
    const x = info || {}, err = { code: code || 'BAD_RESPONSE', detail: x.detail || '' };
    if (err.code === 'RATE_LIMITED') err.retryUntil = Date.now() + Math.min(300, Math.max(1, Number(x.retryAfterSec || x.retrySec) || 30)) * 1000; return err;
  }
  function errorText(err) {
    if (!err) return ''; const n = remainSec(err);
    if (err.code === 'RATE_LIMITED') return t(n > 0 ? '请求过于频繁，请在 {n} 秒后重试。' : '请求过于频繁，请稍后重试。', { n: n });
    if (err.code === 'VALIDATION') return t('轴数据校验失败：{msg}', { msg: err.detail || '' });
    if (err.code === 'FILE_TOO_LARGE') return t('文件超过 {n}KB 上限。', { n: Math.round((typeof AxisFile !== 'undefined' ? AxisFile.MAX_BYTES : 524288) / 1024) });
    if (err.code === 'FILE_READ') return t('读取失败：{msg}', { msg: err.detail || '' });
    if (err.code === 'IMPORT_FAILED') return t('导入失败：{msg}', { msg: err.detail || t('导入失败') });
    return t(ERR[err.code] || '云端返回了异常结果，请稍后重试或改用离线链接 / .wwaxis 文件。');
  }
  function charInfo(id) {
    let c = null; try { if (typeof getChar === 'function') c = getChar(id); } catch (e) { c = null; }
    if (!c && typeof CHARACTERS !== 'undefined' && Array.isArray(CHARACTERS)) c = CHARACTERS.find(x => x && x.id === id) || null;
    const raw = c && c.name ? c.name : String(id || '—'); return { id: id, name: typeof I18n !== 'undefined' && I18n.t ? I18n.t(raw) : raw, char: c };
  }
  function avatarNode(id, name) {
    const box = el('span', 'cs-avatar'); try { const c = typeof getChar === 'function' ? getChar(id) : null; if (c && c.element && typeof elementInkColor === 'function') box.style.setProperty('--cs-char-color', elementInkColor(c.element)); } catch (e) { /* 装饰 */ }
    const img = document.createElement('img'); img.alt = ''; img.draggable = false; img.src = ((ctx && ctx.avatarBase) || 'assets/avatars/') + encodeURIComponent(id) + '.png'; img.addEventListener('error', () => { if (img.parentNode) img.parentNode.removeChild(img); }, { once: true });
    return add(box, img, el('span', 'cs-avatar-fallback', name ? name[0] : '?'));
  }
  function loadingRow(text) { return add(div('cs-loading'), el('span', 'cs-spinner'), el('span', '', text)); }
  function alertBox(text, kind, cs) {
    const s = el('span', '', text); if (cs) s.dataset.cs = cs; return add(div('cs-alert' + (kind ? ' ' + kind : '')), ico(kind === 'error' ? 'warning' : 'info'), s);
  }
  function privacyNode(soft) {
    return add(div('cs-privacy' + (soft ? ' cs-privacy--soft' : '')), ico(soft ? 'info' : 'lock'), el('span', '', soft ? t('导入前只会先解析并预览，不会修改当前轴；点击「确认导入」后才会替换当前编辑器内容。云端码由第三方云服务保存 30 天且任何持码者可读，请勿分享敏感信息；离线链接与 .wwaxis 文件不经过云端。') : t('隐私提示：上传内容包含整条轴（队伍、步骤、键位、批注、条件与变量等），由第三方云服务保存 30 天。任何持码者都可读取，请勿上传敏感信息；可改用离线链接或 .wwaxis 文件。')));
  }
  function focusAction(root, action) { if (root && typeof requestAnimationFrame === 'function') requestAnimationFrame(() => { const n = q(root, '[data-cs-action="' + action + '"]') || q(root, '[data-cs="' + action + '"]'); if (n && !n.disabled) n.focus({ preventScroll: true }); }); }
  function setModalTitle(modal, key) { const h = q(modal, '.modal-header h2'); if (h) { const ic = q(h, '.ui-ico'); clear(h); if (ic) h.append(ic); h.append(document.createTextNode(t(key))); } const c = q(modal, '.modal-close'); if (c) c.setAttribute('aria-label', t('关闭')); }
  async function copyText(text) {
    if (!text) return false;
    try { if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') { await navigator.clipboard.writeText(text); return true; } } catch (e) { /* fallback */ }
    try { const ta = document.createElement('textarea'); ta.value = text; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0'; document.body.appendChild(ta); ta.select(); const ok = document.execCommand('copy'); document.body.removeChild(ta); return !!ok; } catch (e) { return false; }
  }
  function buildOfflineLink(axis) {
    if (ctx && typeof ctx.buildOfflineLink === 'function') { try { const link = ctx.buildOfflineLink(axis); if (link) return link; } catch (e) { /* fallback */ } }
    try { return Share.buildShareUrl({ team: axis.team, startupSteps: axis.startupSteps, loopSteps: axis.loopSteps, settings: axis.settings, variables: axis.variables, conditions: axis.conditions, loopCount: axis.loopCount, loop: axis.loop, iconStyle: axis.iconStyle || (typeof getIconStyle === 'function' ? getIconStyle() : '') }); } catch (e) { return ''; }
  }
  function counts(axis) { return { startup: Array.isArray(axis.startupSteps) ? axis.startupSteps.length : 0, loop: Array.isArray(axis.loopSteps) ? axis.loopSteps.length : (Array.isArray(axis.steps) ? axis.steps.length : 0) }; }
  function encodePayload(axis) {
    try {
      const src = Object.assign({}, axis); if (!src.iconStyle && ctx && typeof ctx.getIconStyle === 'function') src.iconStyle = ctx.getIconStyle();
      const payload = Share.encodeAxis(src); if (typeof payload !== 'string' || !payload) return { ok: false, error: 'INVALID' };
      if (byteSize(JSON.stringify({ schema: 1, payload: payload })) > CLOUD_MAX) return { ok: false, error: 'TOO_LARGE' };
      const dec = Share.decodeAxis(payload), a = counts(axis), b = dec ? counts(dec) : { startup: -1, loop: -1 }, teamOk = dec && Array.isArray(dec.team) && dec.team.join('\u0000') === (axis.team || []).join('\u0000');
      if (!dec || !teamOk || a.startup !== b.startup || a.loop !== b.loop) return { ok: false, error: 'LOSSY' };
      return { ok: true, payload: payload };
    } catch (e) { return { ok: false, error: 'INVALID', detail: e && e.message }; }
  }
  function buildShareText(state) {
    const c = counts(state.axis || {}), team = ((state.axis || {}).team || []).map(id => charInfo(id).name).join(' / ');
    return t('【WWAxis 云端分享码】{code}\n{team} · 启动轴 {startup} 步 · 循环轴 {loop} 步\n有效期至 {time}\n在 WWAxis 打开「导入轴 → 云端分享码」输入此码。', { code: state.code, team: team, startup: c.startup, loop: c.loop, time: formatExpiry(state.expiresAt) });
  }
  function summaryNode(data, missing, compact) {
    const src = data && typeof data === 'object' ? data : {}, team = Array.isArray(src.team) ? src.team.slice(0, 3) : [], miss = Array.isArray(missing) ? missing : [];
    const root = mark(div('cs-summary' + (compact ? ' cs-summary--compact' : '')), 'summary'), head = div('cs-summary-head'), name = div('cs-axis-name', src.name || t('分享轴'));
    name.dataset.i18nSkip = '1'; head.append(name);
    if (src.loop === false) head.append(el('span', 'cs-pill', t('不循环')));
    else if (Number.isFinite(src.loopCount) && src.loopCount > 0) head.append(el('span', 'cs-pill', t('循环 {n} 轮', { n: src.loopCount })));
    const teamEl = div('cs-team'); if (!team.length) teamEl.append(div('cs-char', t('未选择角色')));
    team.forEach((id, i) => { const info = charInfo(id), isMiss = miss.includes(id), chip = div('cs-char' + (isMiss ? ' cs-char--missing' : '')), txt = div('cs-char-info');
      add(txt, div('cs-char-name', info.name), div('cs-char-meta', isMiss ? t('缺少角色包') : t('{slot} 号位', { slot: i + 1 }))); add(chip, avatarNode(id, info.name), txt); teamEl.append(chip); });
    const stats = div('cs-stats'), c = counts(src);
    const stat = (label, sub, n, cls, ic) => { const box = div('cs-stat ' + cls), body = div('cs-stat-body'); add(body, div('cs-stat-label', label), div('cs-stat-sub', sub)); return add(box, ico(ic), body, div('cs-stat-val', t('{n} 步', { n: n }))); };
    add(stats, stat(t('启动轴'), t('只打一遍'), c.startup, 'cs-stat--startup', 'play'), stat(t('循环轴'), t('循环播放'), c.loop, 'cs-stat--loop', 'refresh'));
    add(root, head, teamEl, stats);
    if (miss.length) { const w = div('cs-alert warn'); add(w, ico('warning'), el('span', '', t('缺少角色包：{ids}。确认后会保留原槽位和全部步骤。', { ids: miss.join(', ') }))); root.append(w); }
    return root;
  }

  function isShareLive(token) { return !!S && S.session === token && !!els && !!els.modalShare && els.modalShare.classList.contains('on'); }
  function shareBody() { return els && els.modalShare ? q(els.modalShare, '.modal-body') : null; }
  function offlineReason(code) { return code === 'NOT_CONFIGURED' ? t('云端分享服务尚未配置。你仍可使用离线链接或 .wwaxis 文件。') : code === 'STATUS_ERROR' ? t('无法读取云端分享配置。你仍可使用离线链接或 .wwaxis 文件。') : t('当前版本未提供云端分享功能。你仍可使用离线链接或 .wwaxis 文件。'); }
  function codeTicket() {
    const wrap = mark(div('cs-ticket'), 'share-ticket'), dead = expired(S.expiresAt), code = mark(div('cs-code' + (dead ? ' cs-code--expired' : '')), 'cloud-code');
    wrap.append(div('cs-ticket-kicker', t('云端分享码 · 30 天内有效 · 无需登录'))); code.setAttribute('role', 'status'); code.setAttribute('aria-label', t('云端分享码') + ' ' + S.code);
    String(S.code).split('').forEach(ch => code.append(el('span', 'cs-code-char', ch))); wrap.append(code);
    wrap.append(mark(div('cs-code-meta', dead ? t('已过期，请重新生成') : t('有效期至 {time}', { time: formatExpiry(S.expiresAt) }) + ' · ' + t('剩余约 {n} 天', { n: daysLeft(S.expiresAt) })), 'cloud-expiry'));
    if (dead) wrap.append(alertBox(t('已过期，请重新生成'), 'warn'));
    const act = div('cs-actions cs-ticket-actions'), c1 = btn(t('复制分享码'), 'primary', 'share-copy-code'), c2 = btn(t('复制完整分享文案'), '', 'share-copy-text');
    if (dead) { c1.disabled = true; c2.disabled = true; }
    add(act, c1, c2, btn(t('重新生成'), 'ghost', 'share-cloud-reset')); wrap.append(act); return wrap;
  }
  function cloudCard() {
    const card = mark(el('section', 'cs-cloud'), 'cloud-panel'); card.dataset.state = S.status !== 'ready' ? S.status : S.phase;
    const head = div('cs-cloud-head'), title = mark(div('cs-cloud-title'), 'cloud-title'), body = mark(div('cs-cloud-body'), 'cloud-body'); add(title, ico('share'), el('span', '', t('云端分享')));
    add(head, title, el('span', 'cs-pill', S.status === 'loading' ? t('正在检查云端分享服务…') : S.status !== 'ready' ? t('不可用') : t('6 位 · 30 天'))); add(card, head, body);
    if (S.status === 'loading') { body.append(loadingRow(t('正在检查云端分享服务…'))); return card; }
    if (S.status !== 'ready') { body.append(alertBox(offlineReason(S.offlineCode), 'warn')); return card; }
    if (S.phase === 'done') { body.append(codeTicket()); return card; }
    const privacy = mark(privacyNode(), 'share-privacy'), act = div('cs-actions');
    if (S.phase === 'idle') { act.append(btn(t('上传当前轴并生成云端码'), 'primary', 'share-cloud-start')); add(body, el('p', 'cs-note', t('把整条轴上传到云端并生成 6 位分享码，对方在 30 天内凭码导入。')), privacy, act); }
    else if (S.phase === 'confirm') {
      const c = counts(S.axis), names = (S.axis.team || []).map(id => charInfo(id).name).join(' / '), box = div('cs-confirm'), titleEl = div('cs-confirm-title');
      add(titleEl, ico('lock'), el('span', '', t('确认上传当前轴？'))); add(act, btn(t('确认上传'), 'primary', 'share-cloud-confirm'), btn(t('取消'), 'ghost', 'share-cloud-cancel'));
      add(box, titleEl, el('p', 'cs-note', t('将上传：{team} · 启动轴 {startup} 步 / 循环轴 {loop} 步（含批注、条件、键位与图标风格）。', { team: names, startup: c.startup, loop: c.loop })), privacy, act); body.append(box);
    } else if (S.phase === 'uploading') body.append(privacy, mark(loadingRow(t('正在上传并生成分享码…')), 'share-loading'));
    else if (S.phase === 'error') {
      const err = S.error || makeError('BAD_RESPONSE'); body.append(mark(alertBox(errorText(err), 'error', 'share-error-text'), 'share-error'), privacy);
      if (RETRYABLE.includes(err.code)) { const left = remainSec(err), retry = btn(left > 0 ? t('{n} 秒后可重试', { n: left }) : t('重新上传'), 'primary', 'share-cloud-retry'); if (left > 0) retry.disabled = true; const row = div('cs-actions'); row.append(retry); body.append(row); }
    }
    return card;
  }
  function offlineCard() {
    const card = mark(el('section', 'cs-offline'), 'offline-panel'), head = div('cs-section-head'), title = div('cs-section-title'), act = div('cs-actions');
    add(title, ico('file-text'), el('span', '', t('离线分享'))); add(head, title, el('span', 'cs-pill', t('无需联网'))); add(act, btn(t('生成离线链接'), '', 'share-link'), btn(t('导出 .wwaxis 文件'), 'ghost', 'share-export'));
    add(card, head, el('p', 'cs-note', t('无需联网，始终可用；哈希链接包含启动轴与循环轴。')), act);
    if (S.link) {
      const box = div('cs-link-box'), lh = div('cs-link-head'), out = document.createElement('textarea'); add(lh, el('span', 'cs-link-label', t('离线链接')), btn(t('复制离线链接'), 'ghost cs-btn-sm', 'share-copy-link'));
      out.className = 'cs-link-output'; out.id = 'share-output'; out.readOnly = true; out.rows = 2; out.dataset.cs = 'link-output'; out.value = S.link; add(box, lh, out); card.append(box);
    }
    return card;
  }
  function legacyShareCard() {
    const details = document.createElement('details'), summary = document.createElement('summary'), body = div('cs-legacy-body'), local = S.local || { busy: false, code: '', error: null };
    details.className = 'cs-legacy'; details.dataset.cs = 'legacy-share'; details.open = !!S.localOpen; add(summary, ico('lock'), el('span', '', t('旧本机码（仅原后端）'))); details.append(summary);
    details.addEventListener('toggle', () => { if (S) S.localOpen = details.open; }); body.append(el('p', 'cs-note', t('旧本机码仅由原本机后端生成和读取，不能跨设备，也不能作为云端分享码。')));
    const act = div('cs-actions'); act.append(local.busy ? loadingRow(t('正在连接旧本机后端…')) : btn(t('生成旧本机码'), 'ghost', 'share-legacy')); body.append(act);
    if (local.error) body.append(alertBox(errorText(local.error), 'error', 'local-share-error'));
    if (local.code) { const row = div('cs-legacy-result'); add(row, el('span', 'cs-legacy-label', t('旧本机码')), el('code', 'cs-legacy-code', local.code), btn(t('复制旧本机码'), 'ghost cs-btn-sm', 'share-copy-local')); body.append(row); }
    details.append(body); return details;
  }
  function renderShare(focus) {
    const body = shareBody(); if (!body || !S) return; setModalTitle(els.modalShare, '分享当前轴');
    clear(body); const root = mark(div('cs-root cs-share'), 'share-root');
    add(root, summaryNode(S.axis, [], false), cloudCard(), offlineCard(), legacyShareCard()); body.append(root); if (focus) focusAction(root, focus);
  }
  async function loadShareStatus(token) {
    const cs = bridge();
    if (!cs || typeof cs.getStatus !== 'function') { if (S && S.session === token) { S.status = 'offline'; S.offlineCode = 'MISSING_BRIDGE'; if (isShareLive(token)) renderShare(); } return; }
    try {
      const res = await Promise.resolve(cs.getStatus()); if (!S || S.session !== token || !isShareLive(token)) return;
      if (res && res.configured === true) S.status = 'ready'; else { S.status = 'offline'; S.offlineCode = res && res.configured === false ? 'NOT_CONFIGURED' : 'STATUS_ERROR'; }
      renderShare();
    } catch (e) { if (S && S.session === token && isShareLive(token)) { S.status = 'offline'; S.offlineCode = 'STATUS_ERROR'; renderShare(); } }
  }
  function openShare(axis) {
    if (!ctx || !els || !els.modalShare || !shareBody() || !axis) return false;
    resetSession(); const token = ++session;
    S = { session: token, axis: axis, status: 'loading', phase: 'idle', error: null, code: '', expiresAt: '', link: '', local: { busy: false, code: '', error: null }, localOpen: false };
    const box = q(els.modalShare, '.modal'); els.modalShare.classList.add('cs-enhanced');
    if (box) { box.classList.add('cs-modal'); box.style.removeProperty('width'); }
    renderShare(); ctx.openModal(els.modalShare); loadShareStatus(token); return true;
  }
  function failShare(err) {
    if (!S) return; S.error = err; S.phase = 'error';
    if (err && err.code === 'NOT_CONFIGURED') { S.status = 'offline'; S.offlineCode = 'NOT_CONFIGURED'; }
    if (err && err.retryUntil) startTick(); renderShare('share-cloud-retry');
  }
  async function createCloudShare() {
    if (!S || S.phase === 'uploading') return;
    const cs = bridge(); if (!cs || typeof cs.create !== 'function') { failShare(makeError('NOT_CONFIGURED')); return; }
    const encoded = encodePayload(S.axis); if (!encoded.ok) { failShare(makeError(encoded.error, { detail: encoded.detail })); return; }
    const token = S.session; S.phase = 'uploading'; S.error = null; renderShare();
    try {
      const res = await Promise.resolve(cs.create(encoded.payload)); if (!isShareLive(token)) return;
      if (!res || res.ok !== true) { failShare(makeError(res && res.error ? res.error : 'BAD_RESPONSE', res || {})); return; }
      const code = normCode(res.code); if (!validCode(code) || typeof res.expiresAt !== 'string' || !Number.isFinite(Date.parse(res.expiresAt))) { failShare(makeError('BAD_RESPONSE')); return; }
      S.phase = 'done'; S.code = code; S.expiresAt = res.expiresAt; S.error = null; stopTick(); renderShare('share-copy-code');
    } catch (err) { if (isShareLive(token)) failShare(makeError(err && /^[A-Z_]+$/.test(String(err.code || '')) ? err.code : 'NETWORK', { retryAfterSec: err && err.retryAfterSec })); }
  }
  async function createLegacyShare() {
    if (!S || S.local.busy) return;
    const token = S.session, state = S, local = S.local; local.busy = true; local.error = null; local.code = ''; S.localOpen = true; renderShare(); const live = () => S === state && S.session === token && isShareLive(token);
    try {
      const api = typeof Api !== 'undefined' ? Api : null; if (!api || typeof api.check !== 'function' || typeof api.createShare !== 'function') { local.error = makeError('UNAVAILABLE'); return; }
      const online = await api.check(); if (!live()) return; if (ctx.updateBackendStatus) ctx.updateBackendStatus(!!online); if (!online) { local.error = makeError('OFFLINE_BACKEND'); return; }
      const code = normCode(await api.createShare(Object.assign({}, S.axis, { iconStyle: ctx && typeof ctx.getIconStyle === 'function' ? ctx.getIconStyle() : '' })));
      if (!live()) return; if (!validCode(code)) { local.error = makeError('BAD_RESPONSE'); return; } local.code = code;
    } catch (err) { if (live()) local.error = makeError('FETCH_FAILED', { detail: err && err.message }); }
    finally { if (live()) { local.busy = false; renderShare(); } }
  }
  async function runShareAction(action) {
    if (!S) return;
    if (action === 'share-cloud-start') { if (S.status !== 'ready' || S.phase === 'uploading') return; S.phase = 'confirm'; S.error = null; renderShare('share-cloud-confirm'); }
    else if (action === 'share-cloud-confirm') { if (S.phase === 'confirm') createCloudShare(); }
    else if (action === 'share-cloud-cancel') { if (S.phase === 'confirm') { S.phase = 'idle'; S.error = null; renderShare('share-cloud-start'); } }
    else if (action === 'share-cloud-reset') { if (S.phase === 'uploading') return; S.phase = 'idle'; S.code = ''; S.expiresAt = ''; S.error = null; stopTick(); renderShare('share-cloud-start'); }
    else if (action === 'share-cloud-retry') { const err = S.error; if (err && (remainSec(err) > 0 || !RETRYABLE.includes(err.code))) return; S.phase = 'confirm'; S.error = null; stopTick(); renderShare('share-cloud-confirm'); }
    else if (action.startsWith('share-copy-')) {
      let text = '';
      if (action === 'share-copy-code') { if (S.phase !== 'done' || expired(S.expiresAt)) return; text = S.code; }
      else if (action === 'share-copy-text') { if (S.phase !== 'done' || expired(S.expiresAt)) return; text = buildShareText(S); }
      else if (action === 'share-copy-link') text = S.link; else if (action === 'share-copy-local') text = S.local && S.local.code;
      if (!text) return;
      const ok = await copyText(text), msg = action === 'share-copy-code' ? '已复制分享码' : action === 'share-copy-text' ? '已复制分享文案' : action === 'share-copy-local' ? '已复制旧本机码' : '离线链接已生成（包含启动轴与循环轴）';
      if (ctx && ctx.toast) ctx.toast(ok ? t(msg) : t('复制失败，请手动选择文本复制'));
    } else if (action === 'share-link') { S.link = buildOfflineLink(S.axis); renderShare('share-copy-link'); if (S.link && ctx && ctx.toast) ctx.toast(t('离线链接已生成（包含启动轴与循环轴）')); }
    else if (action === 'share-export') { if (ctx && typeof ctx.exportAxisFile === 'function') { try { await Promise.resolve(ctx.exportAxisFile(S.axis)); } catch (e) { /* 对话框自行提示 */ } } }
    else if (action === 'share-legacy') createLegacyShare();
  }

  function isImportLive(token) { return !!I && I.session === token && !!els && !!els.modalImport && els.modalImport.classList.contains('on'); }
  function importBody() { return els && els.modalImport ? q(els.modalImport, '.modal-body') : null; }
  function cloudOfflineText(code) { return code === 'NOT_CONFIGURED' ? t('云端分享服务尚未配置，暂时无法查询云端码。请使用 .wwaxis 文件、离线链接或旧本机码。') : t('此环境未启用云端分享桥接，无法查询云端码。请使用 .wwaxis 文件、离线链接或旧本机码。'); }
  function sourceLabel(p) { return p.source === 'cloud' ? t('来源：云端码 {code}', { code: p.code }) : p.source === 'local' ? t('来源：旧本机码 {code}', { code: p.code }) : p.source === 'file' ? t('来源：轴文件') : p.source === 'text' ? t('来源：JSON 文本') : t('来源：离线链接'); }
  function previewNode() {
    const p = I && I.preview; if (!p) return null;
    const card = mark(el('section', 'cs-preview'), 'import-preview'), head = div('cs-preview-head'), title = div('cs-section-title');
    add(title, ico('import'), el('span', '', t('导入预览'))); add(head, title, el('span', 'cs-source-pill', sourceLabel(p)));
    card.append(head, summaryNode(p.display, p.missing, true), el('p', 'cs-note', t('确认后将替换当前编辑器中的轴；取消预览不会修改任何内容。'))); if (I.previewError) card.append(alertBox(errorText(I.previewError), 'error', 'preview-error'));
    const act = div('cs-actions cs-preview-actions'), confirm = btn(I.applying ? t('正在导入…') : t('确认导入'), 'primary', 'import-confirm'), cancel = btn(t('取消预览'), 'ghost', 'import-cancel'); if (I.applying) { confirm.disabled = true; cancel.disabled = true; }
    add(act, confirm, cancel); card.append(act); return card;
  }
  function codePanel() {
    const cloud = I.tab === 'cloud', panel = el('section', 'cs-code-panel ' + (cloud ? 'cs-code-panel--cloud' : 'cs-code-panel--local'));
    panel.dataset.csPanel = cloud ? 'cloud' : 'local'; panel.setAttribute('role', 'tabpanel');
    if (cloud) { if (I.cloudStatus === 'loading') panel.append(loadingRow(t('正在检查云端分享配置…'))); else if (I.cloudStatus !== 'ready') panel.append(alertBox(cloudOfflineText(I.offlineCode), 'warn')); else panel.append(el('p', 'cs-note', t('输入 6 位云端分享码（字母 + 数字，不含 0 / O / 1 / I）。'))); }
    else panel.append(el('p', 'cs-note', t('旧本机码由原本机后端生成，只能在同一后端环境读取，不能跨设备。')));
    const row = div('cs-code-row'), input = document.createElement('input');
    input.className = 'cs-code-input'; input.type = 'text'; input.maxLength = 6; input.autocomplete = 'off'; input.spellcheck = false; input.placeholder = t('例如 ABC234');
    input.dataset.cs = cloud ? 'cloud-input' : 'local-input'; input.value = cloud ? I.cloudCode : I.localCode; input.setAttribute('aria-label', cloud ? t('云端分享码') : t('旧本机码'));
    const busy = cloud ? I.cloudBusy : I.localBusy, err = cloud ? I.cloudError : I.localError, left = remainSec(err), disabled = busy || (cloud && I.cloudStatus !== 'ready');
    input.disabled = disabled; const query = btn(busy ? t('查询中…') : left > 0 ? t('{n} 秒后可重试', { n: left }) : cloud ? t('查询并预览') : t('查询旧本机码'), 'primary cs-query-btn', cloud ? 'cloud-query' : 'local-query');
    query.disabled = disabled || left > 0; if (busy) query.prepend(el('span', 'cs-spinner cs-spinner--btn')); add(row, input, query); panel.append(row);
    if (err) panel.append(mark(alertBox(errorText(err), 'error', cloud ? 'cloud-error-text' : 'local-error-text'), cloud ? 'cloud-error' : 'local-error'));
    return panel;
  }
  function tabsNode() {
    const bar = div('cs-tabs'); bar.setAttribute('role', 'tablist');
    [['cloud', t('云端分享码'), t('6 位 · 30 天')], ['local', t('旧本机码'), t('仅原后端')]].forEach(def => {
      const b = el('button', 'cs-tab' + (I.tab === def[0] ? ' on' : '')); b.type = 'button'; b.dataset.csTab = def[0]; b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', I.tab === def[0] ? 'true' : 'false'); add(b, el('span', '', def[1]), el('small', '', def[2])); bar.append(b);
    }); return bar;
  }
  function fileDropNode() {
    const drop = mark(div('cs-drop'), 'import-drop'), iconWrap = div('cs-drop-icon'), txt = div('cs-drop-text'), input = document.createElement('input'); iconWrap.append(ico('file-text'));
    add(txt, el('strong', '', t('把 .wwaxis 文件拖到这里')), el('small', '', t('也可以选择文件；导入前会先预览'))); input.type = 'file'; input.accept = '.wwaxis,.json'; input.hidden = true; input.dataset.cs = 'file-input';
    add(drop, iconWrap, txt, btn(t('选择轴文件'), 'ghost cs-btn-sm', 'import-pick-file'), input); if (I.fileError) drop.append(mark(alertBox(errorText(I.fileError), 'error', 'file-error-text'), 'file-error')); return drop;
  }
  function renderImport(focus) {
    const body = importBody(); if (!body || !I) return; setModalTitle(els.modalImport, '导入轴'); clear(body);
    const root = mark(div('cs-root cs-import'), 'import-root'), preview = previewNode(), textBox = div('cs-text-box'), ta = document.createElement('textarea'), act = div('cs-actions cs-text-actions'), parse = btn(t('解析并预览'), 'primary', 'text-preview');
    root.append(fileDropNode(), privacyNode(true), div('cs-divider', t('或通过分享码 / 链接导入')), tabsNode(), codePanel()); if (preview) root.append(preview);
    textBox.append(div('cs-divider cs-divider--left', t('离线链接 / JSON / Base64')));
    ta.className = 'cs-textarea'; ta.id = 'import-input'; ta.rows = 2; ta.spellcheck = false; ta.placeholder = t('wuthering-axis:... / .wwaxis JSON / Base64'); ta.dataset.cs = 'text-input'; ta.value = I.text || '';
    textBox.append(ta); if (I.textError) textBox.append(mark(alertBox(errorText(I.textError), 'error', 'text-error-text'), 'text-error'));
    parse.id = 'import-confirm'; act.append(parse); textBox.append(act); root.append(textBox); body.append(root); if (focus) focusAction(root, focus);
  }
  function openImport() {
    if (!ctx || !els || !els.modalImport || !importBody()) return false;
    resetSession(); const token = ++session, cs = bridge(), box = q(els.modalImport, '.modal');
    I = { session: token, tab: 'cloud', cloudStatus: cs && typeof cs.getStatus === 'function' ? 'loading' : 'offline', offlineCode: cs && typeof cs.getStatus === 'function' ? '' : 'MISSING_BRIDGE',
      cloudCode: '', localCode: '', text: '', cloudBusy: false, localBusy: false, cloudError: null, localError: null, textError: null, fileError: null, preview: null, previewError: null, applying: false, querySeq: 0 };
    els.modalImport.classList.add('cs-enhanced'); if (box) { box.classList.add('cs-modal'); box.style.removeProperty('width'); }
    const old = q(els.modalImport, '#import-input'); if (old) old.value = '';
    renderImport(); ctx.openModal(els.modalImport); if (I.cloudStatus === 'loading') loadImportStatus(token, cs); return true;
  }
  async function loadImportStatus(token, cs) {
    try {
      const res = await Promise.resolve(cs.getStatus()); if (!I || I.session !== token || !isImportLive(token)) return;
      if (res && res.configured === true) I.cloudStatus = 'ready'; else { I.cloudStatus = 'offline'; I.offlineCode = res && res.configured === false ? 'NOT_CONFIGURED' : 'STATUS_ERROR'; }
      renderImport(I.tab === 'cloud' ? 'cloud-input' : undefined);
    } catch (e) { if (I && I.session === token && isImportLive(token)) { I.cloudStatus = 'offline'; I.offlineCode = 'STATUS_ERROR'; renderImport(); } }
  }
  function previewDecoded(data, source, code) {
    if (!data || typeof data !== 'object') return { error: makeError('DECODE') };
    const max = typeof AxisFile !== 'undefined' ? AxisFile.MAX_STEPS : 200;
    if ([data.startupSteps, data.loopSteps, data.steps].some(list => Array.isArray(list) && list.length > max)) return { error: makeError('VALIDATION', { detail: t('{n} 步', { n: max }) }) };
    if (typeof AxisFile === 'undefined' || typeof AxisFile.validate !== 'function') return { error: makeError('DECODE') };
    const check = AxisFile.validate(Object.assign({}, data, { format: AxisFile.FORMAT, version: AxisFile.VERSION, name: data.name || '分享轴' }), { allowMissing: true, legacyKeys: data.shareVersion < 3 });
    if (!check.ok) return { error: makeError('VALIDATION', { detail: (check.errors || []).slice(0, 3).join('；') }) };
    return { preview: { source: source, code: code || '', display: data, applyData: data, missing: check.missing || [] } };
  }
  function handleCloudResponse(res, code) {
    if (res && res.ok === false) { I.cloudError = makeError(res.error || 'BAD_RESPONSE', { retryAfterSec: res.retryAfterSec }); if (I.cloudError.retryUntil) startTick(); return; }
    if (!res || res.ok !== true || typeof res.payload !== 'string' || !res.payload || !res.code || normCode(res.code) !== code) { I.cloudError = makeError('BAD_RESPONSE'); return; }
    if (typeof res.expiresAt !== 'string' || !Number.isFinite(Date.parse(res.expiresAt))) { I.cloudError = makeError('BAD_RESPONSE'); return; }
    if (Date.parse(res.expiresAt) <= Date.now()) { I.cloudError = makeError('NOT_FOUND'); return; }
    let decoded = null; try { decoded = typeof Share !== 'undefined' && Share.decodeAxis ? Share.decodeAxis(res.payload) : null; } catch (e) { decoded = null; }
    if (decoded && decoded.shareVersion !== 3) { I.cloudError = makeError('DECODE'); return; }
    const out = previewDecoded(decoded, 'cloud', code);
    if (out.error) I.cloudError = out.error; else I.preview = out.preview;
  }
  function queryCloud() {
    if (!I || I.cloudBusy) return;
    const input = q(els.modalImport, '[data-cs="cloud-input"]'), code = normCode(input ? input.value : I.cloudCode);
    I.cloudCode = code; I.cloudError = null; I.preview = null; I.previewError = null;
    if (!validCode(code)) { I.cloudError = makeError('BAD_CODE'); renderImport('cloud-input'); return; }
    const cs = bridge(); if (I.cloudStatus !== 'ready' || !cs || typeof cs.get !== 'function') { I.cloudError = makeError(I.cloudStatus !== 'ready' ? (I.offlineCode || 'NOT_CONFIGURED') : 'BAD_RESPONSE'); renderImport('cloud-input'); return; }
    const token = I.session, seq = ++I.querySeq; I.cloudBusy = true; renderImport();
    const live = () => I && I.session === token && I.querySeq === seq && isImportLive(token);
    Promise.resolve().then(() => cs.get(code)).then(res => {
      if (!live()) return; I.cloudBusy = false; handleCloudResponse(res, code); renderImport(I.preview ? 'import-confirm' : 'cloud-input');
    }).catch(err => {
      if (!live()) return;
      I.cloudBusy = false; I.cloudError = makeError(err && err.code && /^[A-Z_]+$/.test(String(err.code)) ? err.code : 'NETWORK', { retryAfterSec: err && err.retryAfterSec });
      if (I.cloudError.retryUntil) startTick(); renderImport('cloud-input');
    });
  }
  function queryLocal() {
    if (!I || I.localBusy) return;
    const input = q(els.modalImport, '[data-cs="local-input"]'), code = normCode(input ? input.value : I.localCode), token = I.session, seq = ++I.querySeq;
    const live = () => I && I.session === token && I.querySeq === seq && isImportLive(token);
    I.localCode = code; I.localError = null; I.preview = null; I.previewError = null;
    if (!validCode(code)) { I.localError = makeError('BAD_CODE'); renderImport('local-input'); return; }
    I.localBusy = true; renderImport();
    (async () => {
      try {
        const api = typeof Api !== 'undefined' ? Api : null; if (!api || typeof api.check !== 'function' || typeof api.getShare !== 'function') { if (live()) { I.localBusy = false; I.localError = makeError('UNAVAILABLE'); renderImport(); } return; }
        const online = await api.check(); if (!live()) return; if (ctx.updateBackendStatus) ctx.updateBackendStatus(!!online);
        if (!online) { I.localBusy = false; I.localError = makeError('OFFLINE_BACKEND'); renderImport('local-input'); return; }
        const data = await api.getShare(code); if (!live()) return; I.localBusy = false;
        const out = previewDecoded(data, 'local', code); if (out.error) I.localError = out.error; else I.preview = out.preview; renderImport(I.preview ? 'import-confirm' : 'local-input');
      } catch (err) {
        if (!live()) return; I.localBusy = false; const msg = String(err && err.message || '');
        I.localError = makeError(/timeout/i.test(msg) ? 'TIMEOUT' : /不存在|失效|not found|404/i.test(msg) ? 'NOT_FOUND' : 'NETWORK', { detail: msg }); renderImport('local-input');
      }
    })();
  }
  function previewFromText() {
    if (!I) return;
    const input = q(els.modalImport, '[data-cs="text-input"]'), raw = String(input ? input.value : I.text || '').trim();
    I.text = raw; I.textError = null; I.preview = null; I.previewError = null;
    if (!raw) { I.textError = makeError('TEXT_EMPTY'); renderImport('text-input'); return; }
    if (raw.startsWith('{')) {
      let result = null; try { result = typeof AxisFile !== 'undefined' && AxisFile.parse ? AxisFile.parse(raw, { allowMissing: true }) : null; } catch (e) { result = null; }
      if (!result || !result.ok) { I.textError = makeError('VALIDATION', { detail: (result && result.errors || []).slice(0, 3).join('；') }); renderImport('text-input'); return; }
      I.preview = { source: 'text', code: '', display: result.axis, applyData: result.axis, missing: (result.missing || []).slice() }; renderImport('import-confirm'); return;
    }
    if (/^[A-Za-z0-9]{6}$/.test(raw) && !raw.includes(':')) { I.textError = makeError('TEXT_CODE_HINT'); renderImport('text-input'); return; }
    const marked = raw.match(/wuthering-axis:([A-Za-z0-9+/=]+)/), b64 = marked ? marked[1] : raw.replace(/\s+/g, ''), data = typeof Share !== 'undefined' && Share.decodeAxis ? Share.decodeAxis(b64) : null;
    if (!data) { I.textError = makeError('TEXT_DECODE'); renderImport('text-input'); return; }
    const out = previewDecoded(data, 'link', ''); if (out.error) { I.textError = out.error; renderImport('text-input'); return; }
    I.preview = out.preview; renderImport('import-confirm');
  }
  function previewFileText(text, name, token) {
    if (!I || I.session !== token || !isImportLive(token)) return;
    if (name && !/\.(wwaxis|json)$/i.test(name)) { I.fileError = makeError('FILE_TYPE'); renderImport(); return; }
    if (byteSize(text) > (typeof AxisFile !== 'undefined' ? AxisFile.MAX_BYTES : 524288)) { I.fileError = makeError('FILE_TOO_LARGE'); renderImport(); return; }
    let result = null; try { result = typeof AxisFile !== 'undefined' && AxisFile.parse ? AxisFile.parse(text, { allowMissing: true }) : null; } catch (e) { result = null; }
    if (!result || !result.ok) { I.fileError = makeError('VALIDATION', { detail: (result && result.errors || []).slice(0, 3).join('；') }); renderImport(); return; }
    I.preview = { source: 'file', code: '', display: result.axis, applyData: result.axis, missing: (result.missing || []).slice() }; renderImport('import-confirm');
  }
  function readTextFile(file) {
    if (file && typeof file.text === 'function') return file.text();
    return new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result || '')); reader.onerror = () => reject(new Error('file read')); reader.readAsText(file); });
  }
  async function previewFileObject(file) {
    if (!I || !file) return;
    const token = I.session; I.fileError = null; I.preview = null; I.previewError = null;
    if (file.name && !/\.(wwaxis|json)$/i.test(file.name)) { I.fileError = makeError('FILE_TYPE'); renderImport(); return; }
    if (Number.isFinite(file.size) && file.size > (typeof AxisFile !== 'undefined' ? AxisFile.MAX_BYTES : 524288)) { I.fileError = makeError('FILE_TOO_LARGE'); renderImport(); return; }
    try {
      const text = await readTextFile(file); if (!I || I.session !== token || !isImportLive(token)) return;
      previewFileText(text, file.name || 'axis.wwaxis', token);
    } catch (err) { if (I && I.session === token && isImportLive(token)) { I.fileError = makeError('FILE_READ', { detail: err && err.message }); renderImport(); } }
  }
  function pickImportFile() {
    const desktop = window.wwDesktop;
    if (desktop && typeof desktop.importAxisFile === 'function') {
      const token = I ? I.session : 0;
      Promise.resolve().then(() => desktop.importAxisFile()).then(res => {
        if (!I || I.session !== token || !isImportLive(token) || !res || res.canceled) return;
        if (!res.ok) { I.fileError = makeError('FILE_READ', { detail: res.error || '' }); renderImport(); return; }
        previewFileText(String(res.text || ''), res.fileName || 'axis.wwaxis', token);
      }).catch(err => { if (I && I.session === token && isImportLive(token)) { I.fileError = makeError('FILE_READ', { detail: err && err.message }); renderImport(); } });
      return;
    }
    const input = q(els.modalImport, '[data-cs="file-input"]'); if (input) input.click();
  }
  function switchImportTab(tab) {
    if (!I || !['cloud', 'local'].includes(tab) || I.tab === tab) return;
    I.tab = tab; I.querySeq += 1; I.cloudBusy = false; I.localBusy = false; I.cloudError = null; I.localError = null; I.preview = null; I.previewError = null; stopTick();
    renderImport(tab === 'cloud' ? 'cloud-input' : 'local-input');
  }
  function cancelPreview() { if (!I || I.applying) return; I.preview = null; I.previewError = null; renderImport(I.tab === 'cloud' ? 'cloud-input' : 'local-input'); }
  async function confirmPreview() {
    if (!I || !I.preview || I.applying) return;
    const token = I.session, data = I.preview.applyData, hasMissing = !!(I.preview.missing && I.preview.missing.length); I.applying = true; I.previewError = null; renderImport();
    let ok = false;
    try { ok = await Promise.resolve(ctx.applyImportedData(data, { confirmedMissing: hasMissing })); } catch (err) {
      if (I && I.session === token) { I.applying = false; I.previewError = makeError('IMPORT_FAILED', { detail: err && err.message }); renderImport('import-confirm'); } return;
    }
    if (!I || I.session !== token || !isImportLive(token)) return; I.applying = false; if (!ok) renderImport('import-confirm');
  }

  function onShareClick(e) {
    const target = e.target && e.target.closest ? e.target.closest('[data-cs-action]') : null;
    if (!target || target.disabled || !S || !ACTIONS.includes(target.dataset.csAction)) return;
    e.preventDefault(); runShareAction(target.dataset.csAction);
  }
  function onImportClick(e) {
    if (!I) return;
    const tab = e.target && e.target.closest ? e.target.closest('[data-cs-tab]') : null;
    if (tab) { e.preventDefault(); switchImportTab(tab.dataset.csTab); return; }
    const target = e.target && e.target.closest ? e.target.closest('[data-cs-action]') : null;
    if (!target || target.disabled || !ACTIONS.includes(target.dataset.csAction)) return;
    e.preventDefault(); const action = target.dataset.csAction;
    if (action === 'import-pick-file') pickImportFile(); else if (action === 'import-confirm') confirmPreview(); else if (action === 'import-cancel') cancelPreview();
    else if (action === 'cloud-query') queryCloud(); else if (action === 'local-query') queryLocal(); else if (action === 'text-preview') previewFromText();
  }
  function onImportEvent(e) {
    if (!I || !e.target || !e.target.dataset) return;
    const cs = e.target.dataset.cs;
    if (cs === 'file-input') { if (e.type !== 'change') return; const file = e.target.files && e.target.files[0]; e.target.value = ''; if (file) previewFileObject(file); }
    else if (cs === 'cloud-input') I.cloudCode = e.target.value; else if (cs === 'local-input') I.localCode = e.target.value; else if (cs === 'text-input') I.text = e.target.value;
  }
  function onImportKeydown(e) {
    if (!I || e.key !== 'Enter') return;
    const cs = e.target && e.target.dataset ? e.target.dataset.cs : '';
    if (cs === 'cloud-input') { e.preventDefault(); queryCloud(); } else if (cs === 'local-input') { e.preventDefault(); queryLocal(); }
    else if (cs === 'text-input' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); previewFromText(); }
  }
  function dropTarget() { return els && els.modalImport ? q(els.modalImport, '[data-cs="import-drop"]') : null; }
  function onDragOver(e) { if (!I || !isImportLive(I.session) || !e.dataTransfer || !Array.from(e.dataTransfer.types || []).includes('Files')) return; e.preventDefault(); const d = dropTarget(); if (d) d.classList.add('dragover'); }
  function onDragLeave(e) { const d = dropTarget(); if (d && !d.contains(e.relatedTarget)) d.classList.remove('dragover'); }
  function onWindowDrop(e) {
    if (!I || !isImportLive(I.session)) return;
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]; if (!file) return;
    e.preventDefault(); e.stopPropagation(); if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
    const d = dropTarget(); if (d) d.classList.remove('dragover'); previewFileObject(file);
  }
  function onLanguageChanged() {
    if (S && isShareLive(S.session)) renderShare();
    if (I && isImportLive(I.session)) { const a = document.activeElement, cs = a && a.dataset ? a.dataset.cs : ''; renderImport(cs === 'cloud-input' ? 'cloud-input' : cs === 'local-input' ? 'local-input' : undefined); }
  }
  function tickHandler() {
    tick = null;
    const err = S?.error || I?.cloudError, left = remainSec(err);
    if (!err?.retryUntil) return;
    if (!left) { err.retryUntil = 0; return S ? renderShare('share-cloud-retry') : renderImport('cloud-input'); }
    const text = S ? q(els.modalShare, '[data-cs="share-error-text"]') : q(els.modalImport, '[data-cs="cloud-error-text"]');
    const button = S ? q(els.modalShare, '[data-cs-action="share-cloud-retry"]') : q(els.modalImport, '[data-cs-action="cloud-query"]');
    if (text) text.textContent = t('请求过于频繁，请在 {n} 秒后重试。', { n: left });
    if (button) button.textContent = t('{n} 秒后可重试', { n: left });
    startTick();
  }
  // 按绝对截止时间对齐秒边界，避免早到几毫秒后再多等整秒。
  const startTick = (ms = (S?.error || I?.cloudError).retryUntil - Date.now()) =>
    tick ??= setTimeout(tickHandler, (Math.max(1, ms) % 1000 || 1000) + 10);
  function stopTick() { clearTimeout(tick); tick = null; }
  function resetSession() { session++; stopTick(); S = null; I = null; }
  function closeShare() { if (els && els.modalShare && ctx && ctx.closeModal) ctx.closeModal(els.modalShare); } function closeImport() { if (els && els.modalImport && ctx && ctx.closeModal) ctx.closeModal(els.modalImport); }
  function bindEvents() {
    if (bound || !els) return; bound = true;
    if (typeof MutationObserver === 'function') {
      const observer = new MutationObserver(() => { if (S && els.modalShare && !els.modalShare.classList.contains('on')) resetSession(); else if (I && els.modalImport && !els.modalImport.classList.contains('on')) resetSession(); });
      if (els.modalShare) observer.observe(els.modalShare, { attributes: true, attributeFilter: ['class'] });
      if (els.modalImport) observer.observe(els.modalImport, { attributes: true, attributeFilter: ['class'] });
    }
    if (els.modalShareClose) els.modalShareClose.addEventListener('click', closeShare);
    if (els.modalShare) els.modalShare.addEventListener('click', e => { if (e.target === els.modalShare) closeShare(); else onShareClick(e); });
    if (els.modalImportClose) els.modalImportClose.addEventListener('click', closeImport);
    if (els.modalImport) {
      els.modalImport.addEventListener('click', e => { if (e.target === els.modalImport) closeImport(); else onImportClick(e); });
      els.modalImport.addEventListener('input', onImportEvent); els.modalImport.addEventListener('change', onImportEvent); els.modalImport.addEventListener('keydown', onImportKeydown);
      els.modalImport.addEventListener('dragover', onDragOver); els.modalImport.addEventListener('dragleave', onDragLeave);
    }
    window.addEventListener('dragover', onDragOver); window.addEventListener('drop', onWindowDrop, true); document.addEventListener('ww:language-changed', onLanguageChanged);
  }
  function init(bridgeCtx) {
    ctx = bridgeCtx || {}; els = ctx.els || {};
    if (typeof I18n !== 'undefined' && I18n.EN) Object.assign(I18n.EN, EN);
    bindEvents(); return true;
  }

  if (typeof I18n !== 'undefined' && I18n.EN) Object.assign(I18n.EN, EN);
  return { init, bindEvents, openShare, openImport, t, EN, normCode, validCode, errorText, formatExpiry, buildShareText, _debug: () => ({ share: S, import: I, session: session }) };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = AppCloudShare;