/* S5 合成夹具：全部经仓库真实 Share.encodeAxis / AxisFile 生成，不含任何用户数据。
 * 供单测、Worker 联调与 Electron 双客户端测试共用。 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..', '..');
const SAMPLES = path.join(__dirname, 'samples');
const TEAM = ['yinlin', 'changli', 'jiyan'];
const CJK = '鸣潮排轴批注';

/* ---------- 真实模块装载 ---------- */

function makeShare() {
  const sandbox = {
    console: { log() {}, warn() {} },
    btoa, atob, TextEncoder, TextDecoder,
    // 让编码器写入角色模态与图标风格，与真实页面一致
    CharacterModes: { normalize: raw => (raw && typeof raw === 'object' ? { ...raw } : {}) },
    getIconStyle: () => 'game'
  };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', 'share.js'), 'utf8') +
    '\n;globalThis.__Share = Share;', sandbox, { filename: 'js/share.js' });
  return sandbox.__Share;
}

function makeAxisFile() {
  const sandbox = {
    console,
    Blob,
    getChar(id) { return TEAM.includes(id) ? { id, name: id } : null; }
  };
  vm.createContext(sandbox);
  ['data/constants.js', 'js/step-model.js', 'js/axis-v4.js'].forEach(rel => {
    vm.runInContext(fs.readFileSync(path.join(ROOT, rel), 'utf8'), sandbox, { filename: rel });
  });
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', 'axis-file.js'), 'utf8') +
    '\n;globalThis.__AxisFile = AxisFile;', sandbox, { filename: 'js/axis-file.js' });
  return sandbox.__AxisFile;
}

const Share = makeShare();
const AxisFile = makeAxisFile();

/* ---------- 轴构造 ---------- */

function skill(charId, action, extra) {
  return Object.assign({ type: 'skill', charId, action }, extra || {});
}
function swap(to, extra) {
  return Object.assign({ type: 'switch', to }, extra || {});
}

function basicAxis() {
  return {
    name: '合成 · 双段往返',
    team: TEAM.slice(),
    startupSteps: [
      swap('changli', { hint: '先手切长离' }),
      skill('jiyan', 'echo', { hint: '开场声骸〈测试〉', input: 'Digit2' })
    ],
    loopSteps: [
      skill('yinlin', 'resonance', { hint: '中文批注：叠层', variant: 'enhanced-resonance1' }),
      skill('yinlin', 'heavy', { holdMs: 450, hint: '长按重击' }),
      swap('changli', { hint: '等变奏', inputs: ['KeyE', 'KeyQ'] }),
      { type: 'note', text: '等冷却 · 特殊字符 <script>alert(1)</script> "引号" \\反斜杠', advance: 'auto', hint: '看 CD' },
      skill('jiyan', 'ultimate', { duration: 2.8, hint: '大招收尾', anchor: '循环起点', condition: 'ready', setVar: { name: 'burst', value: true } })
    ],
    settings: {
      timeoutSec: 5, ignoreMismatch: true, advanceOnMismatch: false,
      characterModes: { aemeath: 'fusion', denia: 'jixie', xin: 'concert' },
      scale: 1.1, pointerRatio: 0.3
    },
    iconStyle: 'game',
    variables: { ready: true, stacks: 3, note: '中文变量' },
    conditions: [{ name: 'ready', var: 'stacks', op: 'gte', value: 3 }],
    loopCount: 4,
    loop: true
  };
}

function emptyAxis() {
  return { name: '合成 · 空轴', team: [], startupSteps: [], loopSteps: [], loop: true, iconStyle: 'game' };
}

function oneStepAxis() {
  return {
    name: '合成 · 单步', team: ['yinlin'], startupSteps: [], loopSteps: [skill('yinlin', 'normal')], iconStyle: 'action'
  };
}

function longAxis(total = 200) {
  const actions = ['normal', 'resonance', 'echo', 'ultimate', 'heavy'];
  const loopSteps = Array.from({ length: total }, (_, i) => skill(
    TEAM[i % TEAM.length], actions[i % actions.length],
    {
      hint: CJK + '·第' + (i + 1) + '步',
      // 只给已登记形态的角色写 variant，导入时不会被正常化丢弃
      ...(i % 3 === 2 && i % 5 === 3 ? { variant: 'enhanced-ultimate' } : {})
    }
  ));
  return {
    name: '合成 · 长轴 ' + total + ' 步',
    team: TEAM.slice(),
    startupSteps: [swap('yinlin'), skill('yinlin', 'resonance', { hint: '启动一步' })],
    loopSteps,
    settings: { characterModes: { aemeath: 'zhenxie' } },
    iconStyle: 'game',
    variables: { ready: false },
    conditions: [],
    loopCount: 0,
    loop: true
  };
}

// 六名可独立选择共鸣模态的角色，各自一条最小轴
function modeAxes() {
  return [
    ['aemeath', 'fusion'], ['denia', 'jixie'], ['lynas', 'zhenxie'],
    ['anna', 'hengxie'], ['xin', 'electro'], ['luosela', 'echo']
  ].map(([id, mode]) => ({
    name: '合成 · 模态 ' + id,
    team: [id], startupSteps: [], loopSteps: [skill(id, 'resonance')],
    settings: { characterModes: { [id]: mode } }, iconStyle: 'game', loop: true
  }));
}

function dualKeyAxis() {
  return {
    name: '合成 · 双键与换图', team: ['yinlin'], startupSteps: [],
    loopSteps: [
      skill('yinlin', 'normal', { inputs: ['KeyQ', 'KeyE'], hint: '双键' }),
      skill('yinlin', 'heavy', { input: 'Ctrl+KeyR', variant: 'enhanced-normal1', hint: '右键换图' }),
      skill('yinlin', 'dodge', { input: 'Mouse2' }),
      { type: 'note', text: '组合键注释', inputs: ['ShiftLeft', 'KeyE'] }
    ],
    iconStyle: 'action', loop: true
  };
}

function missingPackAxis() {
  return {
    name: '合成 · 缺包', team: ['yinlin'], startupSteps: [swap('yinlin')],
    loopSteps: [skill('yinlin', 'resonance'), skill('custom-pack-x', 'normal', { hint: '未安装角色' })],
    iconStyle: 'game', loop: true
  };
}

function specialTextAxis() {
  return {
    name: '合成 · 特殊文本', team: ['yinlin'], startupSteps: [],
    loopSteps: [
      { type: 'note', text: '换行\n制表\t表情🎮中文〈〉「」' },
      { type: 'note', text: '<img src=x onerror=alert(1)>', hint: '脚本样式批注' }
    ],
    iconStyle: 'game', loop: false
  };
}

function encode(axis) { return Share.encodeAxis(axis); }
function decode(base64) { return Share.decodeAxis(base64); }
function envelopeBytes(payload) {
  return Buffer.byteLength(JSON.stringify({ schema: 1, payload }), 'utf8');
}

// 128 KiB 边界：两段各 200 条中文注释，长度可调
function notesAxis(length) {
  const text = CJK.repeat(Math.ceil(length / CJK.length)).slice(0, length);
  const notes = n => Array.from({ length: n }, () => ({ type: 'note', text }));
  return {
    name: '合成 · 边界', team: ['yinlin'], startupSteps: notes(200), loopSteps: notes(200),
    iconStyle: 'game', loop: true
  };
}

function boundaryAxes() {
  let fit = 0;
  for (let length = 40; length <= 200; length += 1) {
    if (envelopeBytes(encode(notesAxis(length))) <= 128 * 1024) fit = length;
  }
  const okAxis = notesAxis(fit);
  const okPayload = encode(okAxis);
  const overAxis = notesAxis(200);
  const overPayload = encode(overAxis);
  return { fitLength: fit, okAxis, okPayload, overAxis, overPayload };
}

function oldPayloads() {
  const v1 = Buffer.from(JSON.stringify({
    v: 1, t: ['yinlin'],
    s: [['K', 0, 'E'], ['N', '旧版注释'], ['S', 0]]
  }), 'utf8').toString('base64');
  const v2 = Buffer.from(JSON.stringify({
    v: 2, t: ['yinlin', 'changli'],
    u: [['S', 1]],
    s: [['K', 0, 'q', 'Digit2'], ['K', 1, 'Q']],
    x: [{ h: '旧版批注' }, 0],
    g: { to: 5, ig: true }
  }), 'utf8').toString('base64');
  return { v1, v2 };
}

/* ---------- 样本文件 ---------- */

function loadJson(name) {
  return JSON.parse(fs.readFileSync(path.join(SAMPLES, name), 'utf8'));
}
function loadPayload(name) {
  return fs.readFileSync(path.join(SAMPLES, name), 'utf8').trim();
}

module.exports = {
  ROOT, SAMPLES, TEAM, CJK,
  Share, AxisFile,
  basicAxis, emptyAxis, oneStepAxis, longAxis, modeAxes, dualKeyAxis,
  missingPackAxis, specialTextAxis, notesAxis, boundaryAxes, oldPayloads,
  encode, decode, envelopeBytes, loadJson, loadPayload
};
