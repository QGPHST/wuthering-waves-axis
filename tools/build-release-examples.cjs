'use strict';

/* RC-3 发行示例生成器（只写 examples/release/1.1.0）。
 * 所有轴由真实 AxisFile / Share 生成，内容为合成教学演示，不含个人轴。 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { loadRuntime } = require('./release-examples-runtime.cjs');

const OUT = path.join(__dirname, '..', 'examples', 'release', '1.1.0');
const CREATED = Date.UTC(2026, 11, 27, 0, 0, 0);
const COMPAT = 'WWAxis 1.1.0+ / .wwaxis v4';

const { AxisFile, Share, getChar } = loadRuntime();

const note = text => ({ type: 'note', text, advance: 'auto' });
const skill = (charId, action, extra) => Object.assign({ type: 'skill', charId, action }, extra || {});
const variant = (charId, key, action, extra) => skill(charId, action, Object.assign({ variant: key }, extra || {}));
const swap = (to, extra) => Object.assign({ type: 'switch', to }, extra || {});

const examples = [
  {
    file: '01-basic-rotation.wwaxis',
    id: 'basic-rotation',
    name: '教学 01 · 基础三人轮切',
    team: ['yinlin', 'changli', 'jiyan'],
    scenario: '基础三人轮切',
    difficulty: '入门',
    modes: {},
    tags: ['基础', '轮切', '启动与循环'],
    summary: '吟霖铺协同、长离过渡、忌炎重击收尾的三人轮切节奏。',
    requirements: '队伍含吟霖 / 长离 / 忌炎；无需特定武器或声骸；循环段演示 1 轮。',
    instructions: [
      '打开「导入轴」选择文件，确认队伍后再播放；不会自动覆盖当前队伍。',
      '先看启动段，再以 0.5x–1.0x 速度跟练循环段。',
      '这是合成教学示例，不代表实战最优输出；请按自身练度调整。'
    ],
    startupSteps: [
      note('教学 01：先手吟霖铺协同，再切长离、忌炎。'),
      skill('yinlin', 'echo', { hint: '声骸起手（Q）' }),
      skill('yinlin', 'resonance', { hint: '共鸣技能（E）' }),
      swap('changli', { hint: '切长离' }),
      skill('changli', 'resonance', { hint: '共鸣技能' }),
      skill('changli', 'heavy', { hint: '心眼重击' }),
      swap('jiyan', { hint: '切忌炎' }),
      skill('jiyan', 'ultimate', { hint: '共鸣解放（R）' }),
      skill('jiyan', 'heavy', { hint: '破阵窗口重击' }),
      note('启动段结束，进入循环段。')
    ],
    loopSteps: [
      swap('yinlin'),
      skill('yinlin', 'echo'),
      skill('yinlin', 'resonance'),
      swap('changli'),
      skill('changli', 'resonance'),
      skill('changli', 'heavy'),
      swap('jiyan'),
      skill('jiyan', 'resonance'),
      skill('jiyan', 'heavy'),
      note('循环回到吟霖；若未满变奏，步骤卡会提示。')
    ]
  },
  {
    file: '02-startup-loop.wwaxis',
    id: 'startup-loop',
    name: '教学 02 · 启动轴与循环轴',
    team: ['mornye', 'aemeath', 'denia'],
    scenario: '启动轴与循环轴',
    difficulty: '进阶',
    modes: { aemeath: 'fusion', denia: 'jixie' },
    tags: ['启动轴', '循环轴', '聚爆', '集谐'],
    summary: '莫宁铺增伤，爱弥斯聚爆形态爆发，达妮娅集谐收尾的两段式演示。',
    requirements: '队伍含莫宁 / 爱弥斯 / 达妮娅；爱弥斯选聚爆、达妮娅选集谐；循环段 1 轮。',
    instructions: [
      '导入后先确认爱弥斯为聚爆、达妮娅为集谐模态。',
      '启动段包含形态切换与解放二段，循环段只保留主干。',
      '合成教学示例，未经过游戏实测，不作为伤害最优轴。'
    ],
    startupSteps: [
      note('教学 02：莫宁铺增伤，爱弥斯聚爆爆发，达妮娅集谐收尾。'),
      skill('mornye', 'echo'),
      skill('mornye', 'resonance'),
      skill('mornye', 'ultimate', { hint: '全队增伤' }),
      swap('aemeath'),
      skill('aemeath', 'echo'),
      variant('aemeath', 'form-switch1', 'resonance', { hint: '切换形态 1' }),
      variant('aemeath', 'combo-thrust-fusion', 'resonance', { hint: '合击·兵装融合' }),
      variant('aemeath', 'enhanced-heavy1', 'heavy'),
      variant('aemeath', 'enhanced-heavy2', 'heavy'),
      variant('aemeath', 'ultimate2', 'ultimate', { hint: '解放二段' }),
      swap('denia'),
      variant('denia', 'enhanced-resonance1', 'resonance'),
      variant('denia', 'enhanced-resonance2', 'resonance'),
      variant('denia', 'ultimate2', 'ultimate'),
      note('启动段结束；循环段演示 1 轮。')
    ],
    loopSteps: [
      swap('mornye'),
      skill('mornye', 'resonance'),
      swap('aemeath'),
      variant('aemeath', 'form-switch1', 'resonance'),
      variant('aemeath', 'combo-thrust-fusion', 'resonance'),
      variant('aemeath', 'enhanced-heavy1', 'heavy'),
      variant('aemeath', 'enhanced-heavy2', 'heavy'),
      swap('denia'),
      variant('denia', 'enhanced-resonance1', 'resonance'),
      variant('denia', 'ultimate2', 'ultimate'),
      note('循环结束；下一轮从莫宁开始。')
    ]
  },
  {
    file: '03-multiform.wwaxis',
    id: 'multiform',
    name: '教学 03 · 多形态与多模态',
    team: ['aemeath', 'mornye', 'anna'],
    scenario: '多形态技能与共鸣模态',
    difficulty: '进阶',
    modes: { aemeath: 'fusion', anna: 'hengxie' },
    tags: ['多形态', '多模态', '聚爆', '恒谐'],
    summary: '爱弥斯双形态、安娜恒谐/震谐切换与莫宁增伤的组合演示。',
    requirements: '队伍含爱弥斯 / 莫宁 / 安娜；爱弥斯选聚爆、安娜选恒谐；循环段 1 轮。',
    instructions: [
      '注意形态切换步骤的图标会随形态键变化。',
      '安娜的恒谐/震谐是轴级模态，不是战斗中的形态切换。',
      '合成教学示例，未经过游戏实测；不构成抽卡或配队建议。'
    ],
    startupSteps: [
      note('教学 03：多形态演示；形态切换后技能图标会变化。'),
      variant('aemeath', 'form-switch1', 'resonance'),
      variant('aemeath', 'form-switch2', 'resonance'),
      variant('aemeath', 'combo-thrust-fusion', 'resonance'),
      variant('aemeath', 'enhanced-heavy1', 'heavy'),
      variant('aemeath', 'enhanced-heavy2', 'heavy'),
      variant('aemeath', 'ultimate2', 'ultimate'),
      swap('mornye'),
      skill('mornye', 'resonance'),
      swap('anna'),
      variant('anna', 'form-switch', 'resonance'),
      variant('anna', 'enhanced-resonance', 'resonance'),
      variant('anna', 'normal4', 'normal'),
      variant('anna', 'ultimate2', 'ultimate'),
      note('启动段结束。')
    ],
    loopSteps: [
      swap('aemeath'),
      variant('aemeath', 'combo-thrust-fusion', 'resonance'),
      variant('aemeath', 'enhanced-heavy1', 'heavy'),
      swap('anna'),
      variant('anna', 'second-normal', 'normal'),
      variant('anna', 'ultimate2', 'ultimate'),
      swap('mornye'),
      variant('mornye', 'enhanced-heavy1', 'heavy'),
      note('循环结束；注意形态与模态不是同一概念。')
    ]
  },
  {
    file: '04-concert.wwaxis',
    id: 'concert-mode',
    name: '教学 04 · 同奏模态轮切',
    team: ['xin', 'suoming', 'jinhsi'],
    scenario: '共鸣模态角色（同奏）',
    difficulty: '进阶',
    modes: { xin: 'concert' },
    tags: ['同奏', '共鸣模态', '轮切'],
    summary: '心开启同奏，锁暝与今汐响应同奏的三人轮切演示。',
    requirements: '队伍含心 / 锁暝 / 今汐；心选择同奏模态；循环段 1 轮。',
    instructions: [
      '导入后确认心为同奏模态；电磁模态会改变机制标记。',
      '同奏依赖切人响应，按步骤顺序练习切人节奏。',
      '合成教学示例，未经过游戏实测。'
    ],
    startupSteps: [
      note('教学 04：同奏体系；心先开同奏，锁暝与今汐响应。'),
      skill('xin', 'echo'),
      variant('xin', 'form-switch1', 'resonance'),
      variant('xin', 'enhanced-resonance1', 'resonance'),
      variant('xin', 'enhanced-resonance', 'ultimate', { hint: '强化共鸣解放' }),
      swap('suoming'),
      variant('suoming', 'enhanced-resonance1', 'resonance'),
      variant('suoming', 'enhanced-resonance2', 'resonance'),
      skill('suoming', 'ultimate'),
      swap('jinhsi'),
      variant('jinhsi', 'enhanced-resonance1', 'resonance'),
      variant('jinhsi', 'enhanced-resonance2', 'resonance'),
      skill('jinhsi', 'ultimate'),
      note('启动段结束。')
    ],
    loopSteps: [
      swap('xin'),
      variant('xin', 'normal2', 'normal'),
      variant('xin', 'enhanced-heavy1', 'heavy'),
      variant('xin', 'form-switch2', 'ultimate'),
      swap('suoming'),
      variant('suoming', 'enhanced-resonance1', 'resonance'),
      swap('jinhsi'),
      variant('jinhsi', 'enhanced-resonance1', 'resonance'),
      variant('jinhsi', 'enhanced-resonance3', 'resonance'),
      skill('jinhsi', 'ultimate'),
      note('循环结束；同奏增益需在切人后响应。')
    ]
  },
  {
    file: '05-hold-combo.wwaxis',
    id: 'hold-combo',
    name: '教学 05 · 长按与组合键',
    team: ['changli', 'yinlin', 'verina'],
    scenario: '长按与组合操作',
    difficulty: '入门',
    modes: {},
    tags: ['长按', '组合键', '手柄跟练'],
    summary: '长按重击、Ctrl 组合键与双键任一的输入教学。',
    requirements: '队伍含长离 / 吟霖 / 维里奈；键盘或鼠标；循环段 1 轮。',
    gamepadNote: '手柄用户可在「设置 → 手柄绑定」把重击/共鸣技能映射到同一动作；本轴不包含手柄专用按键。',
    instructions: [
      '长按步骤会显示 holdMs；组合键步骤会显示 Ctrl+E。',
      '双键步骤表示任一键都可触发，不是要求同时按。',
      '只演示输入形式，不代表实战循环或最优操作。'
    ],
    startupSteps: [
      note('教学 05：长按与组合键；仅演示输入，不代表实战循环。'),
      skill('changli', 'resonance'),
      skill('changli', 'heavy', { holdMs: 600, hint: '长按重击 600ms' }),
      swap('yinlin'),
      skill('yinlin', 'resonance', { input: 'Ctrl+KeyE', hint: '组合键 Ctrl+E' }),
      skill('yinlin', 'echo', { inputs: ['KeyQ', 'KeyE'], hint: '双键任一' }),
      swap('verina'),
      skill('verina', 'resonance'),
      skill('verina', 'ultimate'),
      note('启动段结束。')
    ],
    loopSteps: [
      swap('changli'),
      skill('changli', 'heavy', { holdMs: 600 }),
      swap('yinlin'),
      skill('yinlin', 'resonance', { input: 'Ctrl+KeyE' }),
      swap('verina'),
      skill('verina', 'echo'),
      note('循环结束；手柄用户可在设置中绑定同一动作。')
    ]
  }
];

function sha256(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

function buildOne(item) {
  const axis = AxisFile.create({
    version: 4,
    name: item.name,
    team: item.team,
    startupSteps: item.startupSteps,
    loopSteps: item.loopSteps,
    loop: true,
    variables: {},
    conditions: [],
    loopCount: 1,
    created: CREATED,
    author: 'WWAxis 教学示例',
    settings: item.modes && Object.keys(item.modes).length
      ? { characterModes: item.modes }
      : {}
  });
  const text = AxisFile.serialize(axis);
  const parsed = AxisFile.parse(text);
  if (!parsed.ok) throw new Error(item.file + ' 生成后校验失败: ' + parsed.errors.join('；'));
  const share = Share.encodeAxis(Object.assign({}, axis, { iconStyle: 'game' }));
  const filePath = path.join(OUT, item.file);
  fs.writeFileSync(filePath, text, 'utf8');

  return {
    file: item.file,
    id: item.id,
    name: item.name,
    scenario: item.scenario,
    difficulty: item.difficulty,
    team: axis.team.slice(),
    teamName: axis.team.map(id => (getChar(id) || {}).name || id).join(' / '),
    characters: axis.team.map(id => (getChar(id) || {}).name || id),
    modes: axis.settings.characterModes || {},
    startupSteps: axis.startupSteps.length,
    loopSteps: axis.loopSteps.length,
    loop: axis.loop,
    loopCount: axis.loopCount,
    tags: item.tags.slice(),
    summary: item.summary,
    instructions: item.instructions.slice(),
    requirements: item.requirements,
    ...(item.gamepadNote ? { gamepadNote: item.gamepadNote } : {}),
    source: {
      type: 'synthetic-teaching',
      author: 'WWAxis contributors',
      license: 'LicenseRef-MITNC-1.0',
      gameVerified: false,
      note: '为操作教学专门编写；不含个人轴、第三方作者轴或游戏美术资源。'
    },
    gameVerified: false,
    compatibility: COMPAT,
    bytes: Buffer.byteLength(text, 'utf8'),
    sha256: sha256(text),
    shareBytes: Buffer.byteLength(share, 'utf8'),
    shareMaxBytes: 128 * 1024
  };
}

function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const built = examples.map(buildOne);
  const manifest = {
    format: 'wwaxis-release-examples',
    formatVersion: 1,
    appVersion: '1.1.0',
    compatibility: COMPAT,
    generatedAt: new Date(CREATED).toISOString(),
    generator: 'tools/build-release-examples.cjs',
    license: 'LicenseRef-MITNC-1.0',
    disclaimer: '合成教学示例，非实战最优轴；未经游戏实测；仅用于熟悉操作与输入形式。',
    distribution: {
      autoImport: false,
      writesUserData: false,
      readOnly: true,
      note: '示例目录只读；用户必须主动选择文件导入，不得自动覆盖队伍、个人轴库或草稿。'
    },
    examples: built
  };
  fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  console.log('generated ' + built.length + ' examples in ' + OUT);
  built.forEach(item => console.log('  ' + item.file + '  ' + item.bytes + ' B  share=' + item.shareBytes + ' B'));
}

main();
