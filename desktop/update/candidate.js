/* ============================================================
 * 应用内更新 · 候选版本校验
 *
 * 只接受稳定版 x.y.z（拒绝预发布 / build 后缀 / 降级 / 同版本），
 * 校验标签、安装包名、清单大小与 SHA-512，并固定到官方仓库标签路径。
 * 不信任清单里的任意 URL：文件只能是 WWAxis-<version>-setup.exe。
 * ============================================================ */

'use strict';

const Updater = require('../updater');
const Constants = require('./constants');

const STABLE_RE = /^v?(\d{1,6})\.(\d{1,6})\.(\d{1,6})$/;
const SUFFIX_RE = /^v?\d{1,6}\.\d{1,6}\.\d{1,6}[-+][0-9A-Za-z.-]+$/;
const FILENAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const SHA512_RE = /^[A-Za-z0-9+/]{86}==$/;
const MAX_NOTES_LENGTH = 20000;

function invalid(error) {
  return { status: 'invalid', error };
}

function normalizeStableVersion(raw) {
  const match = STABLE_RE.exec(raw);
  if (!match) return '';
  return [match[1], match[2], match[3]].map(part => String(Number(part))).join('.');
}

function sanitizeNotes(value) {
  let text = '';
  if (typeof value === 'string') {
    text = value;
  } else if (Array.isArray(value)) {
    text = value.map(item => {
      if (item && typeof item === 'object') return typeof item.note === 'string' ? item.note : '';
      return typeof item === 'string' ? item : '';
    }).filter(Boolean).join('\n\n');
  } else if (value && typeof value === 'object' && typeof value.note === 'string') {
    text = value.note;
  }
  if (!text) return '';
  text = text
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6])>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&amp;/gi, '&')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (text.length > MAX_NOTES_LENGTH) text = text.slice(0, MAX_NOTES_LENGTH);
  return text;
}

function validateFileEntry(file, expectedName) {
  if (!file || typeof file !== 'object') return invalid('更新清单的文件项无效');
  const url = typeof file.url === 'string' ? file.url.trim() : '';
  if (!url || !FILENAME_RE.test(url) || url.includes('..')) {
    return invalid('更新清单包含非法文件路径');
  }
  if (url !== expectedName) {
    return invalid('更新清单的安装包名与目标版本不一致');
  }
  if (typeof file.sha512 !== 'string' || !SHA512_RE.test(file.sha512)) {
    return invalid('更新清单的 SHA-512 校验值无效');
  }
  if (!Number.isInteger(file.size) || file.size <= 0) {
    return invalid('更新清单缺少有效的文件大小');
  }
  return null;
}

function validateUpdateInfo(info, options) {
  const opts = options && typeof options === 'object' ? options : {};
  const currentVersion = Updater.normalizeVersion(opts.currentVersion);
  if (!info || typeof info !== 'object') return invalid('更新清单为空或格式错误');

  const rawVersion = String(info.version == null ? '' : info.version).trim();
  if (!rawVersion) return invalid('更新清单缺少版本号');
  // 预发布 / build 元数据不属于稳定频道：静默过滤，不提示更新
  if (SUFFIX_RE.test(rawVersion)) return { status: 'none', reason: 'prerelease' };

  const version = normalizeStableVersion(rawVersion);
  if (!version) return invalid('更新版本号不是稳定版 x.y.z');

  if (Updater.compareVersions(version, currentVersion) <= 0) {
    return { status: 'none', reason: 'not-newer' };
  }

  const tag = typeof info.tag === 'string' ? info.tag.trim() : '';
  if (tag !== `v${version}` && tag !== version) {
    return invalid('更新标签与版本号不一致');
  }

  const expectedName = Constants.setupFileName(version);
  let files;
  if (Array.isArray(info.files) && info.files.length > 0) {
    files = info.files;
  } else if (info.path) {
    files = [{ url: info.path, sha512: info.sha512, size: info.size }];
  } else {
    return invalid('更新清单缺少安装包信息');
  }
  if (files.length !== 1) return invalid('更新清单必须且只能包含一个安装包');

  const fileError = validateFileEntry(files[0], expectedName);
  if (fileError) return fileError;

  const selected = files[0];
  if (info.path != null && String(info.path).trim() !== expectedName) {
    return invalid('更新清单 path 与目标安装包不一致');
  }
  if (info.sha512 != null && info.sha512 !== selected.sha512) {
    return invalid('更新清单 SHA-512 与安装包不一致');
  }

  const releaseDate = typeof info.releaseDate === 'string' && info.releaseDate.trim()
    ? info.releaseDate.trim().slice(0, 64)
    : null;
  const notes = sanitizeNotes(info.releaseNotes != null ? info.releaseNotes : info.releaseName);

  const candidate = {
    version,
    tag,
    filename: expectedName,
    sha512: selected.sha512,
    size: selected.size,
    releaseDate,
    notes,
    setupUrl: Constants.releaseDownloadUrl(tag, expectedName),
    portableUrl: Constants.releaseDownloadUrl(tag, Constants.portableFileName(version)),
    releaseUrl: Constants.releaseTagUrl(tag),
    releasesUrl: Constants.RELEASES_PAGE,
    verified: true
  };
  return { status: 'available', candidate };
}

module.exports = {
  STABLE_RE,
  SHA512_RE,
  sanitizeNotes,
  validateUpdateInfo
};
