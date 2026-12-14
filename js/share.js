/* ============================================================
 * 鸣潮可视化排轴器 · 分享链接编解码
 *
 * v2 分享负载: 启动轴 / 循环轴分开编码
 *   { v:2, t:[队伍], u:[启动轴], s:[循环轴], x/y:[附加字段], g:{轴级设置} }
 * v1 旧链接: { v:1, t, s } → 全部视为循环轴（启动轴为空）
 * 压缩思路: 字段名简写 + 编号映射 + base64
 * ============================================================ */

const Share = (function () {

  const PROTOCOL = 'wuthering-axis:';
  const VERSION = 2;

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

      if (s.type === 'switch') {
        const comp = ['S', charIndex[s.to]];
        if (keyInput) comp.push(keyInput);
        return comp;
      }
      if (s.type === 'note') {
        return ['N', s.text];
      }
      const charIdx = charIndex[s.charId];
      const actionCode = ACTION_CODES[s.action] || s.action;
      const comp = ['K', charIdx, actionCode];
      if (keyInput) comp.push(keyInput);
      return comp;
    });
  }

  // 附加字段（可选, 旧链接没有）: 与步骤同下标的提示 / 重击阈值 / 注释推进
  function extraSteps(steps) {
    return (Array.isArray(steps) ? steps : []).map(s => {
      const item = {};
      if (s && typeof s.hint === 'string' && s.hint) item.h = s.hint.slice(0, 60);
      if (s && s.type === 'skill' && Number.isFinite(s.holdMs) && s.holdMs > 0) item.m = s.holdMs;
      if (s && s.type === 'note' && s.advance === 'auto') item.a = 1;
      return Object.keys(item).length ? item : 0;
    });
  }

  function decodeSteps(compSteps, extras, charIds) {
    const steps = (Array.isArray(compSteps) ? compSteps : []).map(comp => {
      const type = comp[0];
      // 切人压缩为 ['S', idx, input?]，技能压缩为 ['K', idx, action, input?]
      const keyInput = type === 'K' ? comp[3] : (type === 'S' ? comp[2] : undefined);
      const withInput = step => {
        if (Array.isArray(keyInput)) step.inputs = keyInput.slice(0, 3);
        else if (typeof keyInput === 'string') step.input = keyInput;
        return step;
      };

      if (type === 'S') {
        return withInput({ type: 'switch', to: charIds[comp[1]] });
      }
      if (type === 'N') {
        return { type: 'note', text: comp[1] };
      }
      if (type === 'K') {
        return withInput({
          type: 'skill',
          charId: charIds[comp[1]],
          action: ACTION_DECODES[comp[2]] || comp[2]
        });
      }
      return null;
    }).filter(Boolean);

    // 可选附加字段: 与步骤下标对齐
    const list = Array.isArray(extras) ? extras : [];
    steps.forEach((step, i) => {
      const extra = list[i];
      if (!step || !extra || typeof extra !== 'object') return;
      if (typeof extra.h === 'string') step.hint = extra.h.slice(0, 60);
      if (Number.isFinite(extra.m)) step.holdMs = extra.m;
      if (extra.a === 1) step.advance = 'auto';
    });
    return steps;
  }

  function encodeAxis(axisData) {
    const team = axisData.team || [];
    const charIndex = {};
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

    const startupExtras = extraSteps(startupSteps);
    if (startupExtras.some(Boolean)) payload.y = startupExtras;

    const loopExtras = extraSteps(loopSteps);
    if (loopExtras.some(Boolean)) payload.x = loopExtras;

    // 轴级播放覆盖（可选）
    const settings = axisData.settings && typeof axisData.settings === 'object' ? axisData.settings : {};
    const playSettings = {};
    if (Number.isFinite(settings.timeoutSec)) playSettings.to = settings.timeoutSec;
    if (typeof settings.ignoreMismatch === 'boolean') playSettings.ig = settings.ignoreMismatch;
    if (typeof settings.advanceOnMismatch === 'boolean') playSettings.av = settings.advanceOnMismatch;
    if (Object.keys(playSettings).length) payload.g = playSettings;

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
      if (!payload || (payload.v !== 1 && payload.v !== VERSION)) return null;

      const team = Array.isArray(payload.t) ? payload.t : [];
      // v1 只有 s（循环轴）, v2 增加 u（启动轴）
      const loopSteps = decodeSteps(payload.s, payload.x, team);
      const startupSteps = payload.v >= 2 ? decodeSteps(payload.u, payload.y, team) : [];

      const settings = {};
      if (payload.g && typeof payload.g === 'object') {
        if (Number.isFinite(payload.g.to)) settings.timeoutSec = payload.g.to;
        if (typeof payload.g.ig === 'boolean') settings.ignoreMismatch = payload.g.ig;
        if (typeof payload.g.av === 'boolean') settings.advanceOnMismatch = payload.g.av;
      }

      return { team, startupSteps, loopSteps, settings };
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
