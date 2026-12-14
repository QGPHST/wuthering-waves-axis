/* ============================================================
 * 鸣潮可视化排轴器 · 按键捕获
 *
 * 把浏览器 KeyboardEvent / MouseEvent 转成轴文件键名：
 *   KeyE / Digit1 / F10 / Mouse0 / Ctrl+KeyE ...
 * 设置弹窗（全局键位）与步骤详情（单步覆盖）共用。
 * ============================================================ */

const InputCapture = (function () {
  'use strict';

  const MODIFIER_KEY_CODES = new Set([
    'ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight', 'AltLeft', 'AltRight'
  ]);

  const MOUSE_INPUT = { 0: 'Mouse0', 1: 'Mouse1', 2: 'Mouse2', 3: 'Mouse3', 4: 'Mouse4' };

  function withModifier(e, code) {
    if (e.ctrlKey) return 'Ctrl+' + code;
    if (e.shiftKey) return 'Shift+' + code;
    if (e.altKey) return 'Alt+' + code;
    return code;
  }

  function fromKeyboard(e) {
    if (!e || MODIFIER_KEY_CODES.has(e.code)) return null;
    const spec = withModifier(e, e.code);
    return AxisFile.isInput(spec) ? spec : null;
  }

  function fromMouse(e) {
    if (!e) return null;
    const base = MOUSE_INPUT[e.button];
    if (!base) return null;
    const spec = withModifier(e, base);
    return AxisFile.isInput(spec) ? spec : null;
  }

  return { fromKeyboard, fromMouse, MOUSE_INPUT, MODIFIER_KEY_CODES };
})();
