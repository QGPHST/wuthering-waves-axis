'use strict';

// 只构建本地验收目录包。生产配置文件和普通构建流程均不写入测试地址。
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { build, Platform, Arch } = require('electron-builder');
const { profile } = require('../s8-cloud-share/profile.cjs');
const { Share, loadJson, loadPayload } = require('../cloud-share/fixtures.cjs');
const origin = process.env.S9_BASE_URL;
delete process.env.S9_BASE_URL;
profile(origin, loadPayload('payload-long-200.txt'), null);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wwaxis-s9-'));
console.log('S9-LAB', dir);
const stage = path.join(dir, 'stage');
const lab = path.join(stage, 'lab');
fs.mkdirSync(lab, { recursive: true });
fs.cpSync('desktop', path.join(stage, 'desktop'), { recursive: true });
for (const tag of ['out', 'back']) {
  const axis = loadJson('axis-long-200.json');
  // S5 原合成轴的模态属于队外角色，编辑器会按队伍过滤。这里显式换入爱弥斯。
  axis.team[0] = 'aemeath';
  for (const step of [...axis.startupSteps, ...axis.loopSteps]) {
    if (step.charId === 'yinlin') step.charId = 'aemeath';
    if (step.to === 'yinlin') step.to = 'aemeath';
  }
  axis.loopSteps[0].hint = 'S9-' + tag + '·第1步';
  axis.settings.characterModes.aemeath = tag === 'out' ? 'zhenxie' : 'fusion';
  const payload = Share.encodeAxis(axis);
  if (Share.decodeAxis(payload).settings.characterModes.aemeath !== axis.settings.characterModes.aemeath) throw Error('模态样本无效');
  fs.writeFileSync(path.join(lab, tag + '.json'), JSON.stringify({ axis, payload }));
}
fs.copyFileSync('tests/s9-cloud-share/entry.cjs', path.join(lab, 'entry.cjs'));
fs.copyFileSync('tests/cloud-share/samples/axis-basic.json', path.join(lab, 'basic.json'));
const pkg = require('../../package.json');
const files = pkg.build.files.filter(item => item !== 'desktop/**/*');
files.push({ from: stage, to: '.', filter: ['desktop/**/*', 'lab/**/*'] });
build({
  targets: Platform.WINDOWS.createTarget(['dir'], Arch.x64),
  publish: 'never',
  config: {
    ...pkg.build, extends: null, files, appId: 'local.wwaxis.s9lab', productName: 'WWAxisS9Lab',
    directories: { output: path.join(dir, 'build') }, extraMetadata: { wwaxisCloudOrigin: origin, main: 'lab/entry.cjs', name: 'wwaxis-s9-lab', productName: 'WWAxisS9Lab' },
    electronDist: path.resolve('node_modules/electron/dist'), publish: null
  }
}).catch(err => { console.error(err.message); process.exitCode = 1; });
