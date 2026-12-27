/* 测试夹具：直接调用仓库 js/share.js 的 Share.encodeAxis，确保云端链路收的是真实负载。 */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, '..', '..', '..');

let Share = null;

function loadShare() {
  if (Share) return Share;
  const sandbox = { console: { log() {}, warn() {} }, btoa, atob, TextEncoder, TextDecoder };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', 'share.js'), 'utf8') +
    '\n;globalThis.__Share = Share;', sandbox, { filename: 'js/share.js' });
  Share = sandbox.__Share;
  return Share;
}

export function makeAxis() {
  return {
    team: ['yinlin', 'changli', 'jiyan'],
    startupSteps: [
      { type: 'skill', charId: 'yinlin', action: 'resonance', hint: '开场叠层' },
      { type: 'switch', to: 'changli' }
    ],
    loopSteps: [
      { type: 'skill', charId: 'yinlin', action: 'heavy', holdMs: 450, hint: '需先叠层', variant: 'aemeath-fusion' },
      { type: 'switch', to: 'changli', hint: '等变奏' },
      { type: 'note', text: '等冷却', advance: 'auto', hint: '看 CD' },
      { type: 'skill', charId: 'jiyan', action: 'echo', duration: 1.2, condition: 'ready', anchor: '循环起点' }
    ],
    settings: { timeoutSec: 5, ignoreMismatch: true, advanceOnMismatch: false, scale: 1.1, pointerRatio: 0.3 },
    iconStyle: 'game',
    variables: { ready: true, stacks: 3 },
    conditions: [{ name: 'ready', var: 'stacks', op: 'gte', value: 3 }],
    loopCount: 4,
    loop: true
  };
}

export function makeSharePayload() {
  return loadShare().encodeAxis(makeAxis());
}
