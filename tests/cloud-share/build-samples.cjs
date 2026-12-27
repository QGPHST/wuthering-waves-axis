#!/usr/bin/env node
/* 生成 S5 可复用合成样本（真实 Share.encodeAxis / AxisFile 输出）。
 * 运行: node tests/cloud-share/build-samples.cjs
 * 生成物均在 tests/cloud-share/samples/，不含任何真实用户轴。 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const F = require('./fixtures.cjs');

const OUT = F.SAMPLES;
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

const manifest = [];
function write(name, content, meta) {
  const file = path.join(OUT, name);
  fs.writeFileSync(file, content);
  manifest.push(Object.assign({
    file: name,
    bytes: fs.statSync(file).size
  }, meta));
}
function writeAxis(name, axis, description) {
  const payload = F.encode(axis);
  const decoded = F.decode(payload);
  write(name + '.json', JSON.stringify(axis, null, 2), {
    kind: 'axis-json',
    description,
    startup: axis.startupSteps.length,
    loop: axis.loopSteps.length
  });
  write(name.replace(/^axis-/, 'payload-') + '.txt', payload, {
    kind: 'share-payload',
    description,
    startup: decoded.startupSteps.length,
    loop: decoded.loopSteps.length,
    payloadBytes: Buffer.byteLength(payload, 'utf8')
  });
  return payload;
}

const basic = F.basicAxis();
writeAxis('axis-basic', basic, '双段 + 中文批注 + 条件变量 + 形态 + 模态 + 图标风格');
write('basic.wwaxis', F.AxisFile.serialize(F.AxisFile.create(basic)), {
  kind: 'wwaxis-file', description: '.wwaxis v4 文件往返样本'
});

writeAxis('axis-empty', F.emptyAxis(), '两段 0 步的空轴');
writeAxis('axis-one', F.oneStepAxis(), '循环轴 1 步');

const long = F.longAxis(200);
writeAxis('axis-long-200', long, '循环轴 200 步 + 中文批注');
write('long-200.wwaxis', F.AxisFile.serialize(F.AxisFile.create(long)), {
  kind: 'wwaxis-file', description: '200 步 .wwaxis 文件'
});

const over = F.longAxis(201);
writeAxis('axis-over-201', over, '循环轴 201 步（超出云端与文件上限）');

const modes = F.modeAxes().map(axis => ({
  charId: axis.team[0],
  mode: axis.settings.characterModes[axis.team[0]],
  axis,
  payload: F.encode(axis)
}));
write('modes.json', JSON.stringify(modes, null, 2), {
  kind: 'mode-set', description: '六名角色共鸣模态各自一条最小轴'
});

writeAxis('axis-dual-key', F.dualKeyAxis(), '双键数组、Ctrl 组合、右键换图形态');
writeAxis('axis-missing-pack', F.missingPackAxis(), '含未安装角色 ID（队外技能）');
writeAxis('axis-special-text', F.specialTextAxis(), '换行 / 制表 / emoji / 脚本样式文本');

const old = F.oldPayloads();
write('payload-old-v1.txt', old.v1, { kind: 'legacy-payload', description: 'v1 旧分享负载' });
write('payload-old-v2.txt', old.v2, { kind: 'legacy-payload', description: 'v2 旧分享负载' });

const boundary = F.boundaryAxes();
writeAxis('axis-boundary-ok', boundary.okAxis,
  '128 KiB 边界内（每段 200 条中文注释，注释 ' + boundary.fitLength + ' 字）');
writeAxis('axis-boundary-over', boundary.overAxis, '超过 128 KiB 信封上限');
write('manifest.json', JSON.stringify({
  generator: 'tests/cloud-share/build-samples.cjs',
  note: '全部为合成数据，经真实 js/share.js 与 js/axis-file.js 生成',
  boundaryFitLength: boundary.fitLength,
  boundaryOkEnvelopeBytes: F.envelopeBytes(boundary.okPayload),
  boundaryOverEnvelopeBytes: F.envelopeBytes(boundary.overPayload),
  entries: manifest
}, null, 2), { kind: 'manifest', description: '样本清单' });

console.log('样本目录: ' + OUT);
console.log('条目: ' + manifest.length + ' · 边界内信封 ' +
  F.envelopeBytes(boundary.okPayload) + ' 字节 · 超限 ' + F.envelopeBytes(boundary.overPayload) + ' 字节');
