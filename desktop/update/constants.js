/* ============================================================
 * 应用内更新 · 固定官方源与安装身份常量
 *
 * 正式更新只认 QGPHST/wuthering-waves-axis 的公开 GitHub Releases。
 * 安装身份依据 NSIS 模板写入的 InstallLocation：
 *   INSTALL_REGISTRY_KEY = Software\<APP_GUID>
 *   APP_GUID = UUID.v5(appId, 50e065bc-3134-11e6-9bab-38c9862bdaf3)
 * ============================================================ */

'use strict';

const OWNER = 'QGPHST';
const REPO = 'wuthering-waves-axis';
const CHANNEL = 'latest';

const APP_ID = 'com.wutheringwavestool.axis';
const APP_GUID = '48aefec2-6db2-5bef-a9c0-e8adb5f955b7';

const RELEASES_PAGE = `https://github.com/${OWNER}/${REPO}/releases`;
const RELEASES_PREFIX = `/${OWNER}/${REPO}/releases`;

// 用户范围与机器范围：NSIS multiUser / installer 模板写入 InstallLocation 的位置
const INSTALL_REGISTRY_KEYS = [
  `HKCU\\Software\\${APP_GUID}`,
  `HKLM\\Software\\${APP_GUID}`
];

const ERROR_CODES = [
  'network',
  'manifest',
  'integrity',
  'unsupported',
  'busy',
  'save',
  'backup',
  'install'
];

function setupFileName(version) {
  return `WWAxis-${version}-setup.exe`;
}

function portableFileName(version) {
  return `WWAxis-${version}-portable.exe`;
}

function releaseTagUrl(tag) {
  return `${RELEASES_PAGE}/tag/${encodeURIComponent(tag)}`;
}

function releaseDownloadUrl(tag, fileName) {
  return `${RELEASES_PAGE}/download/${encodeURIComponent(tag)}/${encodeURIComponent(fileName)}`;
}

// 仅允许官方 GitHub Releases 页面 / 下载链接（防止旧 IPC 打开任意地址）
function isOfficialReleaseUrl(value) {
  const raw = String(value == null ? '' : value).trim();
  if (!raw) return false;
  let url;
  try {
    url = new URL(raw);
  } catch (err) {
    return false;
  }
  if (url.protocol !== 'https:' || url.username || url.password) return false;
  if (url.hostname.toLowerCase() !== 'github.com') return false;
  if (url.port) return false;
  const pathname = url.pathname.replace(/\/+$/, '');
  if (!pathname.startsWith(RELEASES_PREFIX)) return false;
  if (pathname.includes('..')) return false;
  return true;
}

function isValidErrorCode(code) {
  return typeof code === 'string' && ERROR_CODES.includes(code);
}

module.exports = {
  OWNER,
  REPO,
  CHANNEL,
  APP_ID,
  APP_GUID,
  RELEASES_PAGE,
  RELEASES_PREFIX,
  INSTALL_REGISTRY_KEYS,
  ERROR_CODES,
  setupFileName,
  portableFileName,
  releaseTagUrl,
  releaseDownloadUrl,
  isOfficialReleaseUrl,
  isValidErrorCode
};
