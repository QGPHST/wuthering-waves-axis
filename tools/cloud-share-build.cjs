'use strict';

// 只在 electron-builder 构建进程读取。源码、用户设置与运行时环境均不能改变已打包目标。
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { approvedOrigin } = require('../desktop/cloud-share/protocol');

function releaseConfig() {
  const file = path.join(os.homedir(), '.wwaxis-build', 'cloud-origin.txt');
  const raw = process.env.WWAXIS_CLOUD_ORIGIN ||
    (!process.env.CI && fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim() : '');
  const origin = approvedOrigin(raw);
  if (!origin) throw Error('正式构建需要已核准的 WWAXIS_CLOUD_ORIGIN，请检查构建环境或本机配置');
  const legacyTargets = process.argv.slice(2).some(arg => /(?:^|=)(?:portable|nsis)(?=$|,)/i.test(arg));
  if (legacyTargets) throw Error('Legacy Windows executable target is disabled; use the project trusted Windows build entry');
  const cfg = { ...require('../package.json').build };
  delete cfg.portable;
  delete cfg.nsis;
  return { ...cfg, extraMetadata: { wwaxisCloudOrigin: origin } };
}

module.exports = releaseConfig;
