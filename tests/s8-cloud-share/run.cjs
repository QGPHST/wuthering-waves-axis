'use strict';

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { profile } = require('./profile.cjs');
const payload = fs.readFileSync(path.join(__dirname, '../cloud-share/samples/payload-long-200.txt'), 'utf8').trim();
profile(process.env.S8_BASE_URL, payload, null);
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 's8-'));
try {
  for (const mode of ['create', 'import']) {
    const child = spawnSync(require('electron'), [path.join(__dirname, 'client.cjs'), mode, temp], {
      stdio: 'inherit', timeout: 65000
    });
    if (child.status !== 0) {
      process.exitCode = 1;
      break;
    }
  }
} finally {
  fs.rmSync(temp, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 });
}
