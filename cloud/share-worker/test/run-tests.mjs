#!/usr/bin/env node
/* S2 测试入口：先单测，再本地 workerd + D1 集成测试。 */

import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

function run(file, label) {
  return new Promise(resolve => {
    console.log('\n' + '='.repeat(56));
    console.log('▶ ' + label);
    console.log('='.repeat(56));
    const child = spawn(process.execPath, [path.join(HERE, file)], { stdio: 'inherit' });
    child.on('close', code => resolve(code == null ? 1 : code));
  });
}

const unit = await run('unit.test.mjs', 'S2 单测 · 码 / 校验 / 信封 / 路由 / 限频');
const integration = await run('integration.test.mjs', 'S2 集成 · 本地 Workers 运行时 + 本地 D1');

if (unit === 0 && integration === 0) {
  console.log('\n✔ S2 全部测试通过');
  process.exit(0);
}
console.log('\n✘ S2 测试失败（单测 ' + unit + ' / 集成 ' + integration + '）');
process.exit(1);
