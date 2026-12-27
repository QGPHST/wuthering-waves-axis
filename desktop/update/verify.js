/* ============================================================
 * 应用内更新 · 下载文件完整性校验
 *
 * 只核对文件内容是否与清单 SHA-512 一致（发现损坏 / 篡改），
 * 不能独立证明发布者身份；发布者身份仍需代码签名或发布渠道保护。
 * ============================================================ */

'use strict';

const crypto = require('crypto');
const fs = require('fs');

function hashFileSha512(filePath) {
  return new Promise((resolve, reject) => {
    if (typeof filePath !== 'string' || !filePath) {
      reject(new Error('缺少待校验文件路径'));
      return;
    }
    const hash = crypto.createHash('sha512');
    const stream = fs.createReadStream(filePath);
    stream.on('error', reject);
    stream.on('data', chunk => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('base64')));
  });
}

async function verifyFileSha512(filePath, expectedSha512) {
  if (typeof expectedSha512 !== 'string' || !expectedSha512) return false;
  const actual = await hashFileSha512(filePath);
  return actual === expectedSha512;
}

function removeFileQuietly(filePath) {
  if (typeof filePath !== 'string' || !filePath) return;
  try {
    fs.unlinkSync(filePath);
  } catch (err) {
    /* 忽略清理失败 */
  }
}

module.exports = {
  hashFileSha512,
  verifyFileSha512,
  removeFileQuietly
};
