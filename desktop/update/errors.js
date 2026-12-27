/* ============================================================
 * 应用内更新 · 错误归类
 *
 * 对外只暴露统一错误码:
 *   network / manifest / integrity / unsupported / busy / save / backup / install
 * ============================================================ */

'use strict';

const MANIFEST_CODES = new Set([
  'ERR_UPDATE_MANIFEST',
  'ERR_UPDATER_INVALID_UPDATE_INFO',
  'ERR_UPDATER_INVALID_VERSION',
  'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND',
  'ERR_UPDATER_NO_FILES_PROVIDED',
  'ERR_UPDATER_NO_CHECKSUM',
  'ERR_UPDATER_NO_PUBLISHED_VERSIONS',
  'ERR_UPDATER_INVALID_RELEASE_FEED',
  'ERR_UPDATER_INVALID_PROVIDER_CONFIGURATION',
  'ERR_UPDATER_WEB_INSTALLER_DISABLED'
]);

function errorMessage(err, fallback) {
  let text = '';
  if (err && typeof err.message === 'string') text = err.message;
  else if (typeof err === 'string') text = err;
  else if (err) text = String(err);
  text = text.trim();
  if (!text) text = fallback || '未知错误';
  return text.length > 500 ? text.slice(0, 500) : text;
}

function isCancellation(err) {
  if (!err) return false;
  return err.name === 'CancellationError' ||
    err.code === 'ERR_UPDATER_CANCELLATION' ||
    err.message === 'cancelled';
}

function isChecksumError(err) {
  if (!err) return false;
  if (err.code === 'ERR_CHECKSUM_MISMATCH' || err.code === 'ERR_UPDATER_INVALID_SIGNATURE') {
    return true;
  }
  const message = typeof err.message === 'string' ? err.message.toLowerCase() : '';
  return message.includes('checksum mismatch') ||
    message.includes('sha512') ||
    message.includes('not signed by the application owner');
}

function statusOf(err) {
  if (!err) return 0;
  if (typeof err.statusCode === 'number') return err.statusCode;
  const message = typeof err.message === 'string' ? err.message : '';
  const match = message.match(/\b(?:HttpError:\s*)?([45]\d\d)\b/);
  return match ? Number(match[1]) : 0;
}

function classifyCheckError(err) {
  if (err && err.code === 'ERR_UPDATE_MANIFEST') return 'manifest';
  if (isChecksumError(err)) return 'integrity';
  const status = statusOf(err);
  if (status === 404) return 'manifest';
  if (status >= 400) return 'network';
  if (err && MANIFEST_CODES.has(err.code)) return 'manifest';
  const message = err && typeof err.message === 'string' ? err.message : '';
  if (/Cannot find latest\.yml|Channel file not found|No published versions/i.test(message)) {
    return 'manifest';
  }
  return 'network';
}

function classifyDownloadError(err) {
  if (isChecksumError(err)) return 'integrity';
  if (err && (err.code === 'ERR_UPDATE_MANIFEST' || MANIFEST_CODES.has(err.code))) {
    return 'manifest';
  }
  return 'network';
}

module.exports = {
  errorMessage,
  isCancellation,
  classifyCheckError,
  classifyDownloadError
};
