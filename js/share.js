/* ============================================================
 * 鸣潮可视化排轴器 · 分享链接编解码
 *
 * v3 分享负载: 启动轴 / 循环轴分开编码
 *   { v:3, t:[队伍], u:[启动轴], s:[循环轴], x/y:[附加字段], g:{轴级设置},
 *     V:[变量], C:[条件], L:循环轮数, l:循环开关 }
 * v2 旧链接: 不含 v4 字段与完整设置
 * v1 旧链接: { v:1, t, s } → 全部视为循环轴（启动轴为空）
 * 压缩思路: 字段名简写 + 编号映射 + base64
 * ============================================================ */

const Share = (function () {

  const PROTOCOL = 'wuthering-axis:';
  const VERSION = 3;

  // 动作 → 字母编号（q = 声骸, Q = 共鸣解放; 保持旧链接可解析）
  const ACTION_CODES = {
    normal: 'n', heavy: 'h', dodge: 'd', jump: 'j', resonance: 'E', assist: 'A', echo: 'q', ultimate: 'Q'
  };
  const ACTION_DECODES = Object.fromEntries(
    Object.entries(ACTION_CODES).map(([k, v]) => [v, k])
  );

  function compactSteps(steps, charIndex) {
    return (Array.isArray(steps) ? steps : []).map(s => {
      const keyInput = s.input || (Array.isArray(s.inputs) && s.inputs.length ? s.inputs : null);
      const flat = s && typeof StepModel !== 'undefined' ? StepModel.flatten(s) : s;

      if (s.type === 'switch') {
        const comp = ['S', charIndex[s.to]];
        if (keyInput) comp.push(keyInput);
        return comp;
      }
      if (s.type === 'note') {
        const comp = ['N', s.text];
        if (keyInput) comp.push(keyInput);
        return comp;
      }
      const charIdx = charIndex[s.charId] ?? null;
      const actionCode = ACTION_CODES[s.action] || s.action;
      const comp = ['K', charIdx, actionCode];
      if (keyInput) comp.push(keyInput);
      // 形态键同时写进紧凑步骤（下标 4）：旧版只读下标 3 会自然忽略，
      // 新版本即使附加字段被中间工具丢弃也能恢复图标。
      if (flat && typeof flat.variant === 'string' && /^[a-z0-9-]{1,40}$/.test(flat.variant)) {
        comp[4] = flat.variant;
      }
      return comp;
    });
  }

  // 附加字段（可选, 旧链接没有）: 与步骤同下标的提示 / 重击阈值 / 注释推进
  function extraSteps(steps, charIndex) {
    return (Array.isArray(steps) ? steps : []).map(s => {
      const item = {};
      const flat = s && typeof StepModel !== 'undefined' ? StepModel.flatten(s) : s;
      // 换队后仍可能有队外技能。仅在没有槽位可编码时随附原始 ID，切人必须使用槽位。
      if (s?.type === 'skill' && charIndex[s.charId] === undefined) item.c = s.charId;
      if (s && typeof s.hint === 'string' && s.hint) item.h = s.hint.slice(0, 60);
      if (s && s.type === 'skill' && typeof flat.variant === 'string' && flat.variant) item.k = flat.variant;
      if (s && s.type === 'skill' && Number.isFinite(s.holdMs) && s.holdMs > 0) item.m = s.holdMs;
      if (s && s.type === 'note' && s.advance === 'auto') item.a = 1;
      if (s && Number.isFinite(s.duration) && s.duration >= 0 && s.duration <= 60) item.d = s.duration;
      if (s && typeof s.anchor === 'string' && s.anchor) item.p = s.anchor;
      if (s && s.condition !== undefined) item.q = s.condition;
      if (s && s.setVar !== undefined) item.v = s.setVar;
      return Object.keys(item).length ? item : 0;
    });
  }

  function decodeSteps(compSteps, extras, charIds) {
    const steps = (Array.isArray(compSteps) ? compSteps : []).map((comp, i) => {
      const type = comp[0];
      // 切人压缩为 ['S', idx, input?]，技能压缩为 ['K', idx, action, input?]
      const keyInput = type === 'K' ? comp[3]
        : ((type === 'S' || type === 'N') ? comp[2] : undefined);
      const withInput = step => {
        if (Array.isArray(keyInput)) step.inputs = keyInput.slice(0, 3);
        else if (typeof keyInput === 'string') step.input = keyInput;
        return step;
      };

      if (type === 'S') {
        return withInput({ type: 'switch', to: charIds[comp[1]] });
      }
      if (type === 'N') {
        return withInput({ type: 'note', text: comp[1] });
      }
      if (type === 'K') {
        return withInput({
          type: 'skill',
          charId: comp[1] === null ? extras?.[i]?.c : charIds[comp[1]],
          action: ACTION_DECODES[comp[2]] || comp[2]
        });
      }
      throw new Error('未知的分享步骤类型');
    });

    // 可选附加字段: 与步骤下标对齐；紧凑步骤下标 4 的形态键作为无附加字段时的兜底
    const list = Array.isArray(extras) ? extras : [];
    steps.forEach((step, i) => {
      if (!step || !Array.isArray(compSteps) || !Array.isArray(compSteps[i])) return;
      const inlineVariant = step.type === 'skill' ? compSteps[i][4] : '';
      if (typeof inlineVariant === 'string' && /^[a-z0-9-]{1,40}$/.test(inlineVariant)) {
        step.variant = inlineVariant;
      }
      const extra = list[i];
      if (!extra || typeof extra !== 'object') return;
      if (typeof extra.h === 'string') step.hint = extra.h.slice(0, 60);
      if (typeof extra.k === 'string' && /^[a-z0-9-]{1,40}$/.test(extra.k)) step.variant = extra.k;
      if (Number.isFinite(extra.m)) step.holdMs = extra.m;
      if (extra.a === 1) step.advance = 'auto';
      if (Number.isFinite(extra.d) && extra.d >= 0 && extra.d <= 60) step.duration = extra.d;
      if (typeof extra.p === 'string' && extra.p) step.anchor = extra.p;
      if (extra.q !== undefined) step.condition = extra.q;
      if (extra.v !== undefined) step.setVar = extra.v;
    });
    return steps;
  }

  function encodeAxis(axisData) {
    const team = axisData.team || [];
    const charIndex = Object.create(null);
    team.forEach((id, i) => { charIndex[id] = i; });

    // 兼容仍只传 steps 的旧调用: 一律进循环轴
    const startupSteps = Array.isArray(axisData.startupSteps) ? axisData.startupSteps : [];
    const loopSteps = Array.isArray(axisData.loopSteps)
      ? axisData.loopSteps
      : (Array.isArray(axisData.steps) ? axisData.steps : []);

    const startupCompact = compactSteps(startupSteps, charIndex);
    const payload = {
      v: VERSION,
      t: team,                                   // 角色ID数组
      u: startupCompact,                         // 启动轴（只打一遍）
      s: compactSteps(loopSteps, charIndex)      // 循环轴（循环播放）
    };

    const startupExtras = extraSteps(startupSteps, charIndex);
    if (startupExtras.some(Boolean)) payload.y = startupExtras;

    const loopExtras = extraSteps(loopSteps, charIndex);
    if (loopExtras.some(Boolean)) payload.x = loopExtras;

    // 轴级播放覆盖（可选）
    const settings = axisData.settings && typeof axisData.settings === 'object' ? axisData.settings : {};
    const playSettings = {};
    if (Number.isFinite(settings.timeoutSec)) playSettings.to = settings.timeoutSec;
    if (typeof settings.ignoreMismatch === 'boolean') playSettings.ig = settings.ignoreMismatch;
    if (typeof settings.advanceOnMismatch === 'boolean') playSettings.av = settings.advanceOnMismatch;
    if (typeof CharacterModes !== 'undefined' && settings.characterModes) {
      const modes = CharacterModes.normalize(settings.characterModes);
      if (Object.keys(modes).length) playSettings.cm = modes;
    }
    if (Number.isFinite(settings.scale)) playSettings.sc = settings.scale;
    if (Number.isFinite(settings.pointerRatio)) playSettings.pr = settings.pointerRatio;
    if (Object.keys(playSettings).length) payload.g = playSettings;

    // 图标风格随链接保存，导入方按分享者的风格显示，避免同一按键换一套图标
    const iconStyle = axisData.iconStyle === 'action' || axisData.iconStyle === 'game'
      ? axisData.iconStyle
      : (typeof getIconStyle === 'function' ? getIconStyle() : '');
    if (iconStyle === 'action' || iconStyle === 'game') payload.i = iconStyle;

    // v4 元数据（v3 起）
    if (axisData.variables && typeof axisData.variables === 'object') payload.V = axisData.variables;
    if (Array.isArray(axisData.conditions) && axisData.conditions.length) payload.C = axisData.conditions;
    if (Number.isFinite(axisData.loopCount)) payload.L = axisData.loopCount;
    payload.l = axisData.loop !== false;

    // JSON → base64 (用 encodeURIComponent 处理中文)
    const json = JSON.stringify(payload);
    return btoa(unescape(encodeURIComponent(json)));
  }

  function decodeAxis(b64) {
    try {
      let json;
      try {
        json = decodeURIComponent(escape(atob(b64)));
      } catch {
        // 可能是不含中文,直接 atob
        json = atob(b64);
      }
      const payload = JSON.parse(json);
      if (!payload || ![1, 2, VERSION].includes(payload.v)) return null;

      const team = Array.isArray(payload.t) ? payload.t : [];
      // v1 只有 s（循环轴）, v2 增加 u（启动轴）
      const loopSteps = decodeSteps(payload.s, payload.x, team);
      const startupSteps = payload.v >= 2 ? decodeSteps(payload.u, payload.y, team) : [];

      const settings = {};
      if (payload.g && typeof payload.g === 'object') {
        if (Number.isFinite(payload.g.to)) settings.timeoutSec = payload.g.to;
        if (typeof payload.g.ig === 'boolean') settings.ignoreMismatch = payload.g.ig;
        if (typeof payload.g.av === 'boolean') settings.advanceOnMismatch = payload.g.av;
        if (typeof CharacterModes !== 'undefined' && payload.g.cm) {
          const modes = CharacterModes.normalize(payload.g.cm);
          if (Object.keys(modes).length) settings.characterModes = modes;
        }
        if (Number.isFinite(payload.g.sc)) settings.scale = payload.g.sc;
        if (Number.isFinite(payload.g.pr)) settings.pointerRatio = payload.g.pr;
      }

      const result = { team, startupSteps, loopSteps, settings, shareVersion: payload.v };
      if (payload.i === 'game' || payload.i === 'action') result.iconStyle = payload.i;
      if (payload.v >= 3) {
        if (payload.V && typeof payload.V === 'object') result.variables = payload.V;
        if (Array.isArray(payload.C)) result.conditions = payload.C;
        if (Number.isFinite(payload.L)) result.loopCount = payload.L;
        result.loop = payload.l !== false;
      }
      return result;
    } catch (e) {
      console.warn('[Share] 解码失败:', e);
      return null;
    }
  }

  function buildShareUrl(axisData) {
    return PROTOCOL + encodeAxis(axisData);
  }

  function tryImportFromUrl() {
    const hash = location.hash || '';
    const match = hash.match(/wuthering-axis:([A-Za-z0-9+/=]+)/);
    if (match) {
      const data = decodeAxis(match[1]);
      if (data) {
        location.hash = ''; // 清掉 hash
        return data;
      }
    }
    return null;
  }

  return {
    encodeAxis, decodeAxis,
    buildShareUrl, tryImportFromUrl,
    PROTOCOL, VERSION
  };
})();
