#!/usr/bin/env node
/* ============================================================
 * WWAxis 1.1.0 · U6 更新产物离线校验器
 *
 * 两种模式（均不联网、不打包、不触碰真实 Release / 凭据）:
 *
 *   node tools/verify-update-artifacts.mjs ref
 *       校验发布引用：事件、严格稳定标签、标签提交 / 检出 SHA、
 *       package.json、package-lock.json 根版本与发布说明。
 *       输出 version / tag / publish / sha，可写入 GITHUB_OUTPUT。
 *
 *   node tools/verify-update-artifacts.mjs artifacts --dist dist --version X.Y.Z
 *       校验 dist 内的安装包、便携版、源码包、latest.yml、
 *       setup.exe.blockmap、release-notes.md，以及可选的
 *       win-unpacked/resources（app-update.yml 与 app.asar 运行时依赖）。
 *       输出全部制品的 SHA-256 对照表。
 *
 * 依赖：js-yaml（安全 YAML 解析，JSON_SCHEMA，禁止正则代替 YAML）；
 *       @electron/asar（仅 --unpacked 运行时依赖检查需要）。
 * ============================================================ */

import Signature from '../desktop/update/signature.js';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

export const OFFICIAL_REPO = Object.freeze({ owner: 'QGPHST', repo: 'wuthering-waves-axis' });
export const OFFICIAL_REPOSITORY = OFFICIAL_REPO.owner + '/' + OFFICIAL_REPO.repo;
export const VERIFY_WORKFLOW_PATH = '.github/workflows/release.yml';
export const RELEASE_FILES_ARTIFACT = 'release-files';
export const STABLE_VERSION_RE = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;
export const STABLE_TAG_RE = /^v(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;
export const SHA512_BASE64_RE = /^[A-Za-z0-9+/]{86}==$/;
export const UPDATER_RUNTIME_MODULES = Object.freeze(['electron-updater', 'builder-util-runtime']);

const SAFE_FILE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const BLOCKMAP_CHECKSUM_RE = /^[A-Za-z0-9+/]{24}$/;
const CACHE_DIR_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/;
const SHA1_RE = /^[0-9a-f]{40}$/;
const MAX_LATEST_BYTES = 64 * 1024;
const MAX_YAML_BYTES = 32 * 1024;
const MAX_NOTES_BYTES = 1024 * 1024;
const MAX_BLOCKMAP_COMPRESSED_BYTES = 16 * 1024 * 1024;
const MAX_BLOCKMAP_JSON_BYTES = 64 * 1024 * 1024;
const MAX_BLOCKMAP_CHUNK_BYTES = 32 * 1024 * 1024;
const LATEST_ALLOWED_KEYS = new Set([
  'version', 'files', 'path', 'sha512', 'releaseDate',
  'wwaxisSignature', 'releaseName', 'releaseNotes', 'isAdminRightsRequired', 'stagingPercentage'
]);
const LATEST_FILE_ALLOWED_KEYS = new Set(['url', 'sha512', 'size']);
const APP_UPDATE_ALLOWED_KEYS = new Set(['owner', 'repo', 'provider', 'updaterCacheDirName']);
const BLOCKMAP_ALLOWED_KEYS = new Set(['version', 'files']);
const BLOCKMAP_FILE_ALLOWED_KEYS = new Set(['name', 'offset', 'checksums', 'sizes']);

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function createReport() {
  const report = { ok: true, errors: [], warnings: [] };
  report.fail = (code, message) => {
    report.ok = false;
    report.errors.push({ code, message });
  };
  report.warn = (code, message) => {
    report.warnings.push({ code, message });
  };
  return report;
}

function codedError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

function sha256Hex(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

let yamlEnginePromise = null;
function loadYamlEngine() {
  if (!yamlEnginePromise) {
    yamlEnginePromise = import('js-yaml').then(mod => {
      const yaml = mod.default || mod;
      if (!yaml || typeof yaml.load !== 'function' || !yaml.JSON_SCHEMA) {
        throw new Error('js-yaml 接口不可用');
      }
      return yaml;
    });
  }
  return yamlEnginePromise;
}

// 仅允许 JSON_SCHEMA（null / bool / 数字 / 字符串 / 数组 / 对象），
// 拒绝自定义标签、重复键与超长输入；解析失败一律返回明确错误。
export async function parseYamlSafe(text, filename, options = {}) {
  if (typeof text !== 'string') throw codedError('yaml_invalid', 'YAML 内容必须是字符串');
  if (Buffer.byteLength(text, 'utf8') > (options.maxBytes || MAX_YAML_BYTES)) {
    throw codedError('yaml_too_large', (filename || 'YAML') + ' 超过安全大小上限');
  }
  let yaml;
  try {
    yaml = await loadYamlEngine();
  } catch (err) {
    throw codedError('yaml_parser_missing', '缺少安全的 YAML 解析依赖 js-yaml，请安装项目 devDependencies');
  }
  try {
    return yaml.load(text, { schema: yaml.JSON_SCHEMA, filename });
  } catch (err) {
    throw codedError('yaml_invalid', (filename || 'YAML') + ' 不是合法 YAML: ' + (err && err.message ? err.message : '未知错误'));
  }
}

export function isSafeArtifactName(name) {
  return typeof name === 'string' && name.length > 0 && name.length <= 128 &&
    SAFE_FILE_RE.test(name) && !name.includes('..');
}

function finishLatest(report, info) {
  return { ok: report.ok, errors: report.errors, warnings: report.warnings, info };
}

export async function validateLatestManifest(text, options = {}) {
  const report = createReport();
  const version = typeof options.version === 'string' ? options.version : '';
  const setupName = `WWAxis-${version}-setup.exe`;
  const portableName = `WWAxis-${version}-portable.exe`;
  let doc = null;
  try {
    doc = await parseYamlSafe(typeof text === 'string' ? text : String(text), 'latest.yml', { maxBytes: MAX_LATEST_BYTES });
  } catch (err) {
    const code = err.code === 'yaml_invalid' ? 'latest_yaml_invalid' : (err.code || 'latest_yaml_invalid');
    report.fail(code, err.message);
    return finishLatest(report, null);
  }
  if (!isPlainObject(doc)) {
    report.fail('latest_not_object', 'latest.yml 顶层必须是映射');
    return finishLatest(report, null);
  }
  Object.keys(doc).forEach(key => {
    if (!LATEST_ALLOWED_KEYS.has(key)) report.fail('latest_unknown_field', 'latest.yml 含未知字段: ' + key);
  });
  if (typeof doc.version !== 'string' || !STABLE_VERSION_RE.test(doc.version) || doc.version !== version) {
    report.fail('latest_version_mismatch', `latest.yml 版本 ${JSON.stringify(doc.version)} 不是期望的稳定版本 ${version}`);
  }
  if (!Array.isArray(doc.files) || doc.files.length !== 1) {
    const urls = Array.isArray(doc.files)
      ? doc.files.map(item => (isPlainObject(item) && typeof item.url === 'string') ? item.url : '?')
      : [];
    if (urls.includes(portableName)) report.fail('latest_portable_selected', 'latest.yml 的 files 指向便携版');
    report.fail('latest_files_count', 'latest.yml 的 files 必须且只能包含一个安装包');
  }
  let entry = null;
  if (Array.isArray(doc.files) && doc.files.length === 1) {
    entry = doc.files[0];
    if (!isPlainObject(entry)) {
      report.fail('latest_file_invalid', 'latest.yml 的 files[0] 不是对象');
    } else {
      Object.keys(entry).forEach(key => {
        if (!LATEST_FILE_ALLOWED_KEYS.has(key)) {
          report.fail('latest_file_unknown_field', 'latest.yml 的 files[0] 含未知字段: ' + key);
        }
      });
      const url = typeof entry.url === 'string' ? entry.url : '';
      if (!url) {
        report.fail('latest_file_url_invalid', 'latest.yml 缺少 files[0].url');
      } else if (url === portableName) {
        report.fail('latest_portable_selected', 'latest.yml 指向便携版 ' + portableName);
      } else if (!isSafeArtifactName(url)) {
        report.fail('latest_file_url_invalid', 'latest.yml 的安装包路径不安全: ' + JSON.stringify(url));
      } else if (url !== setupName) {
        report.fail('latest_wrong_file', `latest.yml 指向 ${url}，期望 ${setupName}`);
      }
      if (typeof entry.sha512 !== 'string' || !SHA512_BASE64_RE.test(entry.sha512)) {
        report.fail('latest_sha512_invalid', 'latest.yml 的 files[0].sha512 不是合法 SHA-512 base64');
      } else if (typeof options.setupSha512 === 'string' && entry.sha512 !== options.setupSha512) {
        report.fail('latest_sha512_mismatch', 'latest.yml 的 files[0].sha512 与安装包实际哈希不一致');
      }
      if (!Number.isInteger(entry.size) || entry.size <= 0) {
        report.fail('latest_size_invalid', 'latest.yml 的 files[0].size 缺失或非法');
      } else if (Number.isInteger(options.setupSize) && entry.size !== options.setupSize) {
        report.fail('latest_size_mismatch', `latest.yml 的文件大小 ${entry.size} 与安装包实际大小 ${options.setupSize} 不一致`);
      }
    }
  }
  if (typeof doc.path !== 'string' || doc.path !== setupName) {
    report.fail(doc.path === portableName ? 'latest_portable_selected' : 'latest_path_mismatch',
      `latest.yml 兼容字段 path 必须为 ${setupName}`);
  } else if (isPlainObject(entry) && typeof entry.url === 'string' && doc.path !== entry.url) {
    report.fail('latest_path_mismatch', 'latest.yml 的 path 与 files[0].url 不一致');
  }
  if (typeof doc.sha512 !== 'string' || !SHA512_BASE64_RE.test(doc.sha512)) {
    report.fail('latest_sha512_invalid', 'latest.yml 兼容字段 sha512 不是合法 SHA-512 base64');
  } else if (isPlainObject(entry) && typeof entry.sha512 === 'string' && doc.sha512 !== entry.sha512) {
    report.fail('latest_sha512_mismatch', 'latest.yml 的顶层 sha512 与 files[0].sha512 不一致');
  }
  if (typeof doc.releaseDate !== 'string' || !doc.releaseDate.trim() ||
    doc.releaseDate.length > 64 || Number.isNaN(Date.parse(doc.releaseDate))) {
    report.fail('latest_release_date_invalid', 'latest.yml 缺少合法的 releaseDate');
  }
  if (doc.releaseName !== undefined && typeof doc.releaseName !== 'string') {
    report.fail('latest_unknown_field', 'latest.yml 的 releaseName 必须是字符串');
  }
  if (doc.releaseNotes !== undefined && typeof doc.releaseNotes !== 'string') {
    report.fail('latest_unknown_field', 'latest.yml 的 releaseNotes 必须是字符串');
  }
  if (doc.isAdminRightsRequired !== undefined && typeof doc.isAdminRightsRequired !== 'boolean') {
    report.fail('latest_unknown_field', 'latest.yml 的 isAdminRightsRequired 必须是布尔值');
  }
  if (doc.stagingPercentage !== undefined &&
    (!Number.isInteger(doc.stagingPercentage) || doc.stagingPercentage < 1 || doc.stagingPercentage > 100)) {
    report.fail('latest_unknown_field', 'latest.yml 的 stagingPercentage 必须是 1–100 的整数');
  }
  if (doc.wwaxisSignature === undefined) {
    if (options.requireSignature === true) report.fail('signature_missing', '更新清单缺少 wwaxisSignature 签名');
  } else if (report.ok && !Signature.verify({
    version: doc.version, filename: doc.path, size: entry.size, sha512: doc.sha512
  }, doc.wwaxisSignature)) report.fail('signature_invalid', '更新签名验证失败');
  const info = report.ok
    ? { version: doc.version, path: doc.path, sha512: doc.sha512, size: entry.size, releaseDate: doc.releaseDate }
    : null;
  return finishLatest(report, info);
}

function finishBlockmap(report, info) {
  return { ok: report.ok, errors: report.errors, warnings: report.warnings, info };
}

export function validateBlockmap(buffer, options = {}) {
  const report = createReport();
  const input = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || []);
  if (input.length === 0) {
    report.fail('blockmap_empty', 'blockmap 为空');
    return finishBlockmap(report, null);
  }
  if (input.length > MAX_BLOCKMAP_COMPRESSED_BYTES) {
    report.fail('blockmap_too_large', 'blockmap 压缩体积超过安全上限');
    return finishBlockmap(report, null);
  }
  let raw;
  try {
    raw = zlib.gunzipSync(input, { maxOutputLength: MAX_BLOCKMAP_JSON_BYTES });
  } catch (err) {
    report.fail('blockmap_invalid_gzip', 'blockmap 不是合法 gzip: ' + (err && err.message ? err.message : '未知错误'));
    return finishBlockmap(report, null);
  }
  let doc;
  try {
    doc = JSON.parse(raw.toString('utf8'));
  } catch (err) {
    report.fail('blockmap_invalid_json', 'blockmap 解压后不是合法 JSON: ' + err.message);
    return finishBlockmap(report, null);
  }
  if (!isPlainObject(doc)) {
    report.fail('blockmap_invalid_json', 'blockmap 顶层必须是对象');
    return finishBlockmap(report, null);
  }
  Object.keys(doc).forEach(key => {
    if (!BLOCKMAP_ALLOWED_KEYS.has(key)) report.fail('blockmap_unknown_field', 'blockmap 含未知字段: ' + key);
  });
  if (String(doc.version) !== '2') report.fail('blockmap_version', 'blockmap version 必须为 2');
  if (!Array.isArray(doc.files) || doc.files.length !== 1) {
    report.fail('blockmap_files_count', 'blockmap 必须且只能包含一个文件条目');
    return finishBlockmap(report, null);
  }
  const file = doc.files[0];
  if (!isPlainObject(file)) {
    report.fail('blockmap_file_invalid', 'blockmap files[0] 不是对象');
    return finishBlockmap(report, null);
  }
  Object.keys(file).forEach(key => {
    if (!BLOCKMAP_FILE_ALLOWED_KEYS.has(key)) report.fail('blockmap_unknown_field', 'blockmap 文件条目含未知字段: ' + key);
  });
  if (file.name !== 'file') report.fail('blockmap_file_name', 'blockmap 文件条目 name 必须为 "file"');
  if (file.offset !== 0) report.fail('blockmap_offset', 'blockmap 文件条目 offset 必须为 0');
  const checksums = Array.isArray(file.checksums) ? file.checksums : null;
  const sizes = Array.isArray(file.sizes) ? file.sizes : null;
  if (!checksums || !sizes || checksums.length === 0 || checksums.length !== sizes.length) {
    report.fail('blockmap_arrays', 'blockmap checksums / sizes 必须为非空且等长数组');
    return finishBlockmap(report, null);
  }
  let sum = 0;
  for (let i = 0; i < checksums.length; i += 1) {
    const checksum = checksums[i];
    const size = sizes[i];
    if (typeof checksum !== 'string' || !BLOCKMAP_CHECKSUM_RE.test(checksum)) {
      report.fail('blockmap_checksum_invalid', `blockmap checksums[${i}] 不是合法的 18 字节 blake2b base64`);
      break;
    }
    if (!Number.isInteger(size) || size <= 0 || size > MAX_BLOCKMAP_CHUNK_BYTES) {
      report.fail('blockmap_size_invalid', `blockmap sizes[${i}] 不是合法分块大小`);
      break;
    }
    sum += size;
  }
  if (Number.isInteger(options.setupSize) && sum !== options.setupSize) {
    report.fail('blockmap_size_mismatch', `blockmap 分块总大小 ${sum} 与安装包实际大小 ${options.setupSize} 不一致`);
  }
  const info = report.ok ? { blockCount: sizes.length, size: sum, version: '2' } : null;
  return finishBlockmap(report, info);
}

function finishAppUpdate(report, info) {
  return { ok: report.ok, errors: report.errors, warnings: report.warnings, info };
}

export async function validateAppUpdateYaml(text, options = {}) {
  const report = createReport();
  const repo = options.repo || OFFICIAL_REPO;
  let doc = null;
  try {
    doc = await parseYamlSafe(typeof text === 'string' ? text : String(text), 'app-update.yml', { maxBytes: MAX_LATEST_BYTES });
  } catch (err) {
    report.fail(err.code || 'update_source_yaml_invalid', err.message);
    return finishAppUpdate(report, null);
  }
  if (!isPlainObject(doc)) {
    report.fail('update_source_invalid', 'app-update.yml 顶层必须是映射');
    return finishAppUpdate(report, null);
  }
  Object.keys(doc).forEach(key => {
    if (!APP_UPDATE_ALLOWED_KEYS.has(key)) {
      report.fail('update_source_unknown_field', 'app-update.yml 含未知字段: ' + key);
    }
  });
  if (doc.provider !== 'github') {
    report.fail('update_source_provider', 'app-update.yml 的更新源 provider 必须为 github');
  }
  if (doc.owner !== repo.owner || doc.repo !== repo.repo) {
    report.fail('update_source_repo_mismatch',
      `app-update.yml 指向 ${JSON.stringify(doc.owner)}/${JSON.stringify(doc.repo)}，期望 ${repo.owner}/${repo.repo}`);
  }
  if (typeof doc.updaterCacheDirName !== 'string' || !CACHE_DIR_RE.test(doc.updaterCacheDirName) ||
    doc.updaterCacheDirName.includes('..')) {
    report.fail('update_source_cache_dir', 'app-update.yml 的 updaterCacheDirName 缺失或非法');
  }
  const info = report.ok
    ? { provider: 'github', owner: doc.owner, repo: doc.repo, updaterCacheDirName: doc.updaterCacheDirName }
    : null;
  return finishAppUpdate(report, info);
}

function ensureRegularFile(filePath, report, missingCode, emptyCode, label) {
  let stat;
  try {
    stat = fs.lstatSync(filePath);
  } catch (err) {
    report.fail(missingCode, `缺少${label}: ${path.basename(filePath)}`);
    return null;
  }
  if (stat.isSymbolicLink() || !stat.isFile()) {
    report.fail(missingCode, `${label}不是普通文件: ${path.basename(filePath)}`);
    return null;
  }
  if (stat.size <= 0) {
    report.fail(emptyCode, `${label}为空: ${path.basename(filePath)}`);
    return null;
  }
  return stat;
}

function hashArtifact(filePath) {
  return new Promise((resolve, reject) => {
    const sha256 = crypto.createHash('sha256');
    const sha512 = crypto.createHash('sha512');
    let size = 0;
    const stream = fs.createReadStream(filePath);
    stream.on('data', chunk => {
      size += chunk.length;
      sha256.update(chunk);
      sha512.update(chunk);
    });
    stream.on('error', reject);
    stream.on('end', () => resolve({ size, sha256: sha256.digest('hex'), sha512: sha512.digest('base64') }));
  });
}

function readZipMagic(filePath) {
  let fd = null;
  try {
    fd = fs.openSync(filePath, 'r');
    const head = Buffer.alloc(4);
    const bytes = fs.readSync(fd, head, 0, 4, 0);
    if (bytes !== 4 || head[0] !== 0x50 || head[1] !== 0x4b) return false;
    return (head[2] === 0x03 && head[3] === 0x04) ||
      (head[2] === 0x05 && head[3] === 0x06) ||
      (head[2] === 0x06 && head[3] === 0x06);
  } catch (err) {
    return false;
  } finally {
    if (fd !== null) {
      try { fs.closeSync(fd); } catch (err) { /* 忽略关闭失败 */ }
    }
  }
}

export function formatArtifactsSummary(result) {
  const lines = [];
  const label = result.tag || (result.version ? `v${result.version}` : '');
  lines.push('', `### WWAxis 发布产物校验 ${label}`.trimEnd(), '');
  if (result.ok) lines.push('结论：全部通过');
  else lines.push('结论：校验失败（' + result.errors.length + ' 项错误）');
  lines.push('', '| 文件 | 大小 (bytes) | SHA-256 |', '| --- | ---: | --- |');
  result.artifacts.forEach(item => {
    lines.push(`| ${item.name} | ${item.size} | \`${item.sha256}\` |`);
  });
  if (result.latest) {
    lines.push('', `latest.yml → version \`${result.latest.version}\` · path \`${result.latest.path}\` · ` +
      `size ${result.latest.size} · sha512 \`${result.latest.sha512}\``);
  }
  if (result.blockmap) {
    lines.push(`blockmap → ${result.blockmap.blockCount} 块 · 覆盖 ${result.blockmap.size} bytes`);
  }
  if (result.commit) {
    lines.push(`提交 \`${result.commit}\` · 仓库 \`${result.repository}\``);
  }
  if (result.errors.length) {
    lines.push('', '校验错误：');
    result.errors.forEach(item => lines.push(`- ${item.code}: ${item.message}`));
  }
  if (result.warnings.length) {
    lines.push('', '警告：');
    result.warnings.forEach(item => lines.push(`- ${item.code}: ${item.message}`));
  }
  return lines.join('\n') + '\n';
}

export async function verifyArtifacts(options = {}) {
  const report = createReport();
  const distDir = options.distDir ? path.resolve(String(options.distDir)) : '';
  const version = typeof options.version === 'string' ? options.version.trim() : '';
  const tag = options.tag ? String(options.tag) : (version ? `v${version}` : '');
  const repo = isPlainObject(options.repo) ? options.repo : OFFICIAL_REPO;
  const commit = typeof options.commit === 'string' && options.commit ? options.commit.trim() : '';
  const artifacts = [];
  let latestInfo = null;
  let blockmapInfo = null;
  let notesInfo = null;
  let runtimeInfo = null;

  const finalize = () => {
    const result = {
      ok: report.ok,
      version,
      tag,
      commit: commit || null,
      repository: repo.owner + '/' + repo.repo,
      distDir,
      errors: report.errors,
      warnings: report.warnings,
      artifacts,
      latest: latestInfo,
      blockmap: blockmapInfo,
      notes: notesInfo,
      runtime: runtimeInfo
    };
    if (options.summaryPath) {
      try {
        fs.appendFileSync(path.resolve(String(options.summaryPath)), formatArtifactsSummary(result), 'utf8');
      } catch (err) {
        result.ok = false;
        result.errors.push({ code: 'summary_write_failed', message: '无法写入校验摘要: ' + err.message });
      }
    }
    return result;
  };

  if (!distDir) {
    report.fail('dist_missing', '需要 --dist 指定产物目录');
    return finalize();
  }
  if (!STABLE_VERSION_RE.test(version)) {
    report.fail('version_invalid', `版本号 ${JSON.stringify(version)} 不是严格稳定版本 x.y.z`);
    return finalize();
  }
  if (tag !== `v${version}`) {
    report.fail('tag_mismatch', `标签 ${JSON.stringify(tag)} 与版本 ${version} 不一致`);
  }
  if (repo.owner !== OFFICIAL_REPO.owner || repo.repo !== OFFICIAL_REPO.repo) {
    report.fail('unexpected_repository', `更新源必须为 ${OFFICIAL_REPOSITORY}，实际 ${repo.owner}/${repo.repo}`);
  }
  if (commit && !SHA1_RE.test(commit)) {
    report.fail('commit_invalid', '提交 SHA 必须是 40 位小写十六进制');
  }
  let distStat = null;
  try { distStat = fs.lstatSync(distDir); } catch (err) { distStat = null; }
  if (!distStat || distStat.isSymbolicLink() || !distStat.isDirectory()) {
    report.fail('dist_missing', '产物目录不存在或不是普通目录: ' + distDir);
    return finalize();
  }

  const setupName = `WWAxis-${version}-setup.exe`;
  const blockmapName = `${setupName}.blockmap`;
  const portableName = `WWAxis-${version}-portable.exe`;
  const sourceName = `WWAxis-${version}-source.zip`;

  /* ---------- 发布说明 ---------- */
  const notesFile = options.notesPath
    ? path.resolve(String(options.notesPath))
    : path.join(distDir, 'release-notes.md');
  const notesStat = ensureRegularFile(notesFile, report, 'missing_notes', 'notes_empty', '发布说明');
  if (notesStat) {
    if (notesStat.size > MAX_NOTES_BYTES) {
      report.fail('notes_too_large', '发布说明超过 1 MB 上限');
    } else {
      const notesBuf = fs.readFileSync(notesFile);
      if (!notesBuf.toString('utf8').trim()) report.fail('notes_empty', '发布说明只有空白字符');
      if (notesBuf.includes(0)) report.fail('notes_invalid', '发布说明包含 NUL 字节');
      if (options.notesSource) {
        const sourcePath = path.resolve(String(options.notesSource));
        try {
          const sourceBuf = fs.readFileSync(sourcePath);
          if (!sourceBuf.equals(notesBuf)) {
            report.fail('notes_mismatch', 'release-notes.md 与发布说明源文件不一致');
          }
        } catch (err) {
          report.fail('notes_source_missing', '无法读取发布说明源文件: ' + sourcePath);
        }
      }
      artifacts.push({ name: 'release-notes.md', role: 'notes', size: notesBuf.length, sha256: sha256Hex(notesBuf) });
      notesInfo = {
        path: notesFile, size: notesBuf.length, sha256: sha256Hex(notesBuf),
        sourceChecked: !!options.notesSource
      };
    }
  }

  /* ---------- 安装包 ---------- */
  const setupPath = path.join(distDir, setupName);
  const setupStat = ensureRegularFile(setupPath, report, 'missing_setup', 'empty_setup', '安装包');
  let setupHash = null;
  if (setupStat) {
    setupHash = await hashArtifact(setupPath);
    artifacts.push({ name: setupName, role: 'setup', size: setupHash.size, sha256: setupHash.sha256 });
  }

  /* ---------- 便携版（仅发布附件，禁止被 latest.yml 选中） ---------- */
  const portablePath = path.join(distDir, portableName);
  const portableStat = ensureRegularFile(portablePath, report, 'missing_portable', 'empty_portable', '便携版');
  if (portableStat) {
    const portableHash = await hashArtifact(portablePath);
    artifacts.push({ name: portableName, role: 'portable', size: portableHash.size, sha256: portableHash.sha256 });
  }

  /* ---------- 源码包（结构与排除项由工作流进一步检查） ---------- */
  const sourcePath = path.join(distDir, sourceName);
  const sourceStat = ensureRegularFile(sourcePath, report, 'missing_source', 'empty_source', '源码包');
  if (sourceStat) {
    if (!readZipMagic(sourcePath)) report.fail('source_not_zip', '源码包不是合法 ZIP 文件头');
    const sourceHash = await hashArtifact(sourcePath);
    artifacts.push({ name: sourceName, role: 'source', size: sourceHash.size, sha256: sourceHash.sha256 });
  }

  /* ---------- 更新清单 latest.yml ---------- */
  const latestPath = path.join(distDir, 'latest.yml');
  const latestStat = ensureRegularFile(latestPath, report, 'missing_latest', 'empty_latest', '更新清单 latest.yml');
  if (latestStat) {
    const latestBuf = fs.readFileSync(latestPath);
    if (latestBuf.length > MAX_LATEST_BYTES) {
      report.fail('latest_too_large', 'latest.yml 超过 64 KB 上限');
    } else {
      const latestResult = await validateLatestManifest(latestBuf.toString('utf8'), {
        version,
        setupSize: setupHash ? setupHash.size : undefined,
        setupSha512: setupHash ? setupHash.sha512 : undefined,
        requireSignature: options.requireSignature === true
      });
      latestResult.errors.forEach(item => report.fail(item.code, item.message));
      latestResult.warnings.forEach(item => report.warn(item.code, item.message));
      latestInfo = latestResult.info;
    }
    artifacts.push({ name: 'latest.yml', role: 'latest', size: latestBuf.length, sha256: sha256Hex(latestBuf) });
  }

  /* ---------- NSIS 差分 blockmap ---------- */
  const blockmapPath = path.join(distDir, blockmapName);
  const blockmapStat = ensureRegularFile(blockmapPath, report, 'missing_blockmap', 'empty_blockmap', 'blockmap');
  if (blockmapStat) {
    const blockmapBuf = fs.readFileSync(blockmapPath);
    const blockmapResult = validateBlockmap(blockmapBuf, {
      setupSize: setupHash ? setupHash.size : undefined
    });
    blockmapResult.errors.forEach(item => report.fail(item.code, item.message));
    blockmapInfo = blockmapResult.info;
    artifacts.push({ name: blockmapName, role: 'blockmap', size: blockmapBuf.length, sha256: sha256Hex(blockmapBuf) });
  }

  /* ---------- 可选：产物目录文件集合必须与预期完全一致 ---------- */
  if (Array.isArray(options.expectedFiles)) {
    let entries = [];
    try {
      entries = fs.readdirSync(distDir, { withFileTypes: true });
    } catch (err) {
      entries = [];
    }
    const present = entries.filter(item => item.isFile()).map(item => item.name).sort();
    const expected = [...new Set(options.expectedFiles.map(String))].sort();
    expected.forEach(name => {
      if (!present.includes(name)) report.fail('expected_file_missing', '产物目录缺少预期文件: ' + name);
    });
    present.forEach(name => {
      if (!expected.includes(name)) report.fail('unexpected_file', '产物目录包含未预期文件: ' + name);
    });
  }

  /* ---------- 可选：win-unpacked 运行时配置与 app.asar ---------- */
  if (options.unpackedDir) {
    const unpacked = path.resolve(String(options.unpackedDir));
    const resources = path.join(unpacked, 'resources');
    const appUpdatePath = path.join(resources, 'app-update.yml');
    const asarPath = path.join(resources, 'app.asar');
    const appUpdateStat = ensureRegularFile(appUpdatePath, report,
      'missing_app_update_yml', 'empty_app_update_yml', 'app-update.yml');
    let sourceInfo = null;
    if (appUpdateStat) {
      const text = fs.readFileSync(appUpdatePath, 'utf8');
      const sourceResult = await validateAppUpdateYaml(text, { repo });
      sourceResult.errors.forEach(item => report.fail(item.code, item.message));
      sourceResult.warnings.forEach(item => report.warn(item.code, item.message));
      sourceInfo = sourceResult.info;
    }
    const asarStat = ensureRegularFile(asarPath, report, 'missing_app_asar', 'empty_app_asar', 'app.asar');
    const modules = {};
    let listChecked = false;
    if (asarStat) {
      try {
        const asarMod = await import('@electron/asar');
        const asar = asarMod.default || asarMod;
        if (!asar || typeof asar.listPackage !== 'function') throw new Error('@electron/asar 接口不可用');
        // Public 1.1.0 builds must not ship the local privileged test bundle.
        const transport = asar.extractFile(asarPath, path.join('desktop', 'recording-helper-transport.js'));
        if (fs.existsSync(path.join(unpacked, 'recording-helper')) ||
            !transport.toString().includes('const RELEASE = Object.freeze({ protocol: 1, enabled: false });')) {
          report.fail('unbound_helper', '禁止在公开包中启用未绑定的录制辅助进程');
        }
        for (const file of ['desktop/update/signature.js', 'desktop/auto-update.js',
          'desktop/update/engine.js', 'desktop/recording-helper-transport.js']) {
          const source = fs.readFileSync(new URL('../' + file, import.meta.url));
          if (!asar.extractFile(asarPath, path.normalize(file)).equals(source)) {
            report.fail('runtime_mismatch', file + ' 与发布源码不一致');
          }
        }
        const list = asar.listPackage(asarPath);
        const entries = new Set(list.map(entry => {
          const normalized = String(entry).replace(/\\/g, '/');
          return normalized.startsWith('/') ? normalized : '/' + normalized;
        }));
        UPDATER_RUNTIME_MODULES.forEach(name => {
          const marker = `/node_modules/${name}/package.json`;
          const present = entries.has(marker);
          modules[name] = present;
          if (!present) {
            report.fail('runtime_updater_missing',
              `app.asar 缺少运行时依赖 ${name}/package.json（请把 electron-updater 放入 dependencies）`);
          }
        });
        listChecked = true;
      } catch (err) {
        if (err && err.code === 'ERR_MODULE_NOT_FOUND') {
          report.fail('asar_parser_missing', '缺少 @electron/asar 依赖，无法检查 app.asar 运行时模块');
        } else {
          report.fail('asar_invalid', '无法读取 app.asar: ' + (err && err.message ? err.message : '未知错误'));
        }
      }
    }
    runtimeInfo = { unpackedDir: unpacked, appUpdate: sourceInfo, modules, listChecked };
  }

  return finalize();
}

/* ============================================================
 * 发布引用校验（ref 模式）
 * ============================================================ */

export function evaluateReleaseRef(input = {}) {
  const report = createReport();
  const eventName = typeof input.eventName === 'string' ? input.eventName : '';
  const ref = typeof input.ref === 'string' ? input.ref : '';
  const refType = typeof input.refType === 'string' ? input.refType : '';
  const refName = typeof input.refName === 'string' ? input.refName : '';
  const sha = typeof input.sha === 'string' ? input.sha.trim() : '';
  const repository = typeof input.repository === 'string' ? input.repository : '';
  const deleted = input.deleted === true || input.deleted === 'true';
  const pkgVersion = typeof input.packageVersion === 'string' ? input.packageVersion : '';
  const lockVersion = typeof input.lockVersion === 'string' ? input.lockVersion : '';
  const lockRootVersion = typeof input.lockRootVersion === 'string' ? input.lockRootVersion : '';
  const notesExists = input.notesExists === true;
  const notesSize = Number.isFinite(input.notesSize) ? input.notesSize : 0;
  const headSha = typeof input.headSha === 'string' ? input.headSha.trim() : '';
  const tagCommit = typeof input.tagCommit === 'string' ? input.tagCommit.trim() : '';

  let version = '';
  let tag = '';
  let mode = 'blocked';
  let publish = false;
  const manual = eventName === 'workflow_dispatch';

  if (!manual && eventName !== 'push') {
    report.fail('event_not_allowed', '只有推送严格稳定标签才允许发布，其他事件一律拒绝');
  } else if (manual) {
    if (!STABLE_VERSION_RE.test(pkgVersion)) {
      report.fail('version_invalid', `package.json 版本 ${JSON.stringify(pkgVersion)} 不是严格稳定版本 x.y.z`);
    }
    version = STABLE_VERSION_RE.test(pkgVersion) ? pkgVersion : '';
    tag = version ? `v${version}` : '';
    if (sha && !SHA1_RE.test(sha)) report.fail('sha_invalid', 'GITHUB_SHA 必须是 40 位小写十六进制');
    if (sha && headSha !== sha) {
      report.fail('checkout_sha_mismatch', `检出提交 ${headSha || '(空)'} 与触发提交 ${sha} 不一致`);
    }
    if (lockVersion !== pkgVersion || lockRootVersion !== pkgVersion) {
      report.fail('lockfile_mismatch',
        `package-lock.json 版本 (${lockVersion || '?'} / ${lockRootVersion || '?'}) 与 package.json ${pkgVersion || '?'} 不一致`);
    }
    if (!notesExists || notesSize <= 0) {
      report.fail('release_notes_missing', `.github/release-notes/${pkgVersion || '<version>'}.md 不存在或为空`);
    }
    if (report.ok) mode = 'dry-run';
  } else {
    if (deleted) report.fail('tag_deleted', '标签删除事件不得构建或发布');
    const tagMatch = STABLE_TAG_RE.exec(refName);
    if (!tagMatch) {
      report.fail('tag_not_stable', `标签 ${JSON.stringify(refName)} 不是严格稳定版本 v主版本.次版本.修订号`);
    }
    if (refType !== 'tag' || !refName || ref !== `refs/tags/${refName}`) {
      report.fail('not_tag_push', `引用 ${JSON.stringify(ref)}（${refType || '?'}）不是标签推送`);
    }
    if (tagMatch) {
      version = `${Number(tagMatch[1])}.${Number(tagMatch[2])}.${Number(tagMatch[3])}`;
      tag = refName;
      if (!STABLE_VERSION_RE.test(version)) report.fail('version_invalid', '标签版本不合法');
      if (pkgVersion !== version) {
        report.fail('version_mismatch', `package.json 版本 ${JSON.stringify(pkgVersion)} 与标签 ${refName} 不一致`);
      }
      if (lockVersion !== version || lockRootVersion !== version) {
        report.fail('lockfile_mismatch',
          `package-lock.json 版本 (${lockVersion || '?'} / ${lockRootVersion || '?'}) 与标签版本 ${version} 不一致`);
      }
      if (!notesExists || notesSize <= 0) {
        report.fail('release_notes_missing', `.github/release-notes/${version}.md 不存在或为空`);
      }
    } else {
      version = STABLE_VERSION_RE.test(pkgVersion) ? pkgVersion : '';
      tag = refName && !/[^A-Za-z0-9._-]/.test(refName) ? refName : '';
    }
    if (!SHA1_RE.test(sha)) report.fail('sha_invalid', 'GITHUB_SHA 缺失或不是 40 位小写十六进制');
    if (sha && headSha !== sha) {
      report.fail('checkout_sha_mismatch', `检出提交 ${headSha || '(空)'} 与触发提交 ${sha} 不一致`);
    }
    if (sha && tagCommit !== sha) {
      report.fail('tag_commit_mismatch', `标签 ${refName || '?'} 指向 ${tagCommit || '(无法解析)'}，不是检出提交 ${sha}`);
    }
  }

  if (!repository) {
    report.fail('repository_missing', 'GITHUB_REPOSITORY 缺失');
  } else if (repository !== OFFICIAL_REPOSITORY) {
    report.warn('repository_not_official', `仓库 ${repository} 不是 ${OFFICIAL_REPOSITORY}，只做验证构建，不发布`);
  }
  const repositoryOk = repository === OFFICIAL_REPOSITORY;
  if (report.ok) {
    if (manual) {
      mode = 'dry-run';
      publish = false;
    } else if (repositoryOk) {
      mode = 'publish';
      publish = true;
    } else {
      mode = 'dry-run';
      publish = false;
    }
  }

  let reason = 'blocked';
  if (!report.ok) reason = report.errors[0].code;
  else if (publish) reason = 'stable_tag_verified';
  else if (manual) reason = 'manual_dispatch_build_only';
  else if (!repositoryOk) reason = 'repository_not_official';
  else reason = 'build_only';

  return {
    ok: report.ok,
    mode,
    publish,
    reason,
    version,
    tag,
    sha,
    repository,
    officialRepository: OFFICIAL_REPOSITORY,
    errors: report.errors,
    warnings: report.warnings
  };
}

function gitOutput(root, args) {
  try {
    return execFileSync('git', args, {
      cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 4 * 1024 * 1024
    }).trim();
  } catch (err) {
    return '';
  }
}

function readJsonOrNull(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (err) {
    return null;
  }
}

export function collectReleaseRefContext(rootDir, env = process.env) {
  const root = path.resolve(rootDir || '.');
  const pkg = readJsonOrNull(path.join(root, 'package.json')) || {};
  const lock = readJsonOrNull(path.join(root, 'package-lock.json')) || {};
  const version = typeof pkg.version === 'string' ? pkg.version : '';
  let notesExists = false;
  let notesSize = 0;
  if (STABLE_VERSION_RE.test(version)) {
    const notesPath = path.join(root, '.github', 'release-notes', `${version}.md`);
    try {
      const stat = fs.lstatSync(notesPath);
      notesExists = stat.isFile() && !stat.isSymbolicLink();
      notesSize = notesExists ? stat.size : 0;
    } catch (err) {
      notesExists = false;
      notesSize = 0;
    }
  }
  const eventName = String(env.EVENT_NAME || env.GITHUB_EVENT_NAME || '');
  const refName = String(env.REF_NAME || env.GITHUB_REF_NAME || '');
  const sha = String(env.SHA || env.GITHUB_SHA || '').trim();
  const headSha = gitOutput(root, ['rev-parse', 'HEAD']);
  let tagCommit = '';
  if (eventName === 'push' && refName && /^[A-Za-z0-9._-]+$/.test(refName)) {
    tagCommit = gitOutput(root, ['rev-parse', '--verify', `refs/tags/${refName}^{commit}`]);
  }
  const lockRoot = lock && lock.packages && lock.packages[''];
  return {
    eventName,
    deleted: String(env.EVENT_DELETED || env.GITHUB_EVENT_DELETED || '') === 'true',
    ref: String(env.REF || env.GITHUB_REF || ''),
    refType: String(env.REF_TYPE || env.GITHUB_REF_TYPE || ''),
    refName,
    sha,
    repository: String(env.REPOSITORY || env.GITHUB_REPOSITORY || ''),
    headSha,
    tagCommit,
    packageVersion: version,
    lockVersion: lock && typeof lock.version === 'string' ? lock.version : '',
    lockRootVersion: lockRoot && typeof lockRoot.version === 'string' ? lockRoot.version : '',
    notesExists,
    notesSize
  };
}

/* ============================================================
 * 正式发布输入校验（publish 模式）
 *
 * 正式签名/发布工作流只允许在稳定标签引用上手动派发，并且必须
 * 绑定「验证构建工作流」某次成功运行及其 release-files 附件的
 * Run/Artifact 身份与 SHA-256 摘要；任何一项无法证明即拒绝。
 * ============================================================ */

export function evaluatePublishInputs(input = {}) {
  const report = createReport();
  const eventName = typeof input.eventName === 'string' ? input.eventName : '';
  const ref = typeof input.ref === 'string' ? input.ref : '';
  const refType = typeof input.refType === 'string' ? input.refType : '';
  const refName = typeof input.refName === 'string' ? input.refName : '';
  const sha = typeof input.sha === 'string' ? input.sha.trim() : '';
  const repository = typeof input.repository === 'string' ? input.repository : '';
  const tag = typeof input.tag === 'string' ? input.tag.trim() : '';
  const runId = typeof input.runId === 'string' ? input.runId.trim() : '';
  const artifactId = typeof input.artifactId === 'string' ? input.artifactId.trim() : '';
  const artifactSha256 = typeof input.artifactSha256 === 'string' ? input.artifactSha256.trim() : '';
  const run = isPlainObject(input.run) ? input.run : null;
  const artifact = isPlainObject(input.artifact) ? input.artifact : null;
  const pkgVersion = typeof input.packageVersion === 'string' ? input.packageVersion : '';
  const lockVersion = typeof input.lockVersion === 'string' ? input.lockVersion : '';
  const lockRootVersion = typeof input.lockRootVersion === 'string' ? input.lockRootVersion : '';
  const notesExists = input.notesExists === true;
  const notesSize = Number.isFinite(input.notesSize) ? input.notesSize : 0;
  const headSha = typeof input.headSha === 'string' ? input.headSha.trim() : '';
  const tagCommit = typeof input.tagCommit === 'string' ? input.tagCommit.trim() : '';

  let version = '';
  if (eventName !== 'workflow_dispatch') {
    report.fail('event_not_allowed', '正式发布只允许 workflow_dispatch 手动派发，拒绝事件 ' + JSON.stringify(eventName));
  }
  if (repository !== OFFICIAL_REPOSITORY) {
    report.fail('repository_not_official', `仓库 ${JSON.stringify(repository)} 不是 ${OFFICIAL_REPOSITORY}`);
  }
  const tagMatch = STABLE_TAG_RE.exec(tag);
  if (!tagMatch) {
    report.fail('tag_not_stable', `标签 ${JSON.stringify(tag)} 不是严格稳定版本 v主版本.次版本.修订号`);
  } else {
    version = `${Number(tagMatch[1])}.${Number(tagMatch[2])}.${Number(tagMatch[3])}`;
    if (!STABLE_VERSION_RE.test(version)) report.fail('version_invalid', '标签版本不合法');
  }
  if (!tag || refType !== 'tag' || refName !== tag || ref !== `refs/tags/${tag}`) {
    report.fail('not_tag_dispatch', `派发引用 ${JSON.stringify(ref)}（${refType || '?'}）必须恰好是 refs/tags/${tag || '<tag>'}，不接受分支或其它引用`);
  }
  if (!SHA1_RE.test(sha)) report.fail('sha_invalid', 'GITHUB_SHA 缺失或不是 40 位小写十六进制');
  if (sha && headSha !== sha) report.fail('checkout_sha_mismatch', `检出提交 ${headSha || '(空)'} 与派发提交 ${sha} 不一致`);
  if (sha && tagCommit !== sha) report.fail('tag_commit_mismatch', `标签 ${tag || '?'} 指向 ${tagCommit || '(无法解析)'}，不是派发提交 ${sha}`);
  if (!STABLE_VERSION_RE.test(pkgVersion)) {
    report.fail('version_invalid', `package.json 版本 ${JSON.stringify(pkgVersion)} 不是严格稳定版本 x.y.z`);
  } else if (version && pkgVersion !== version) {
    report.fail('version_mismatch', `package.json 版本 ${JSON.stringify(pkgVersion)} 与标签 ${tag} 不一致`);
  }
  if (lockVersion !== version || lockRootVersion !== version) {
    report.fail('lockfile_mismatch',
      `package-lock.json 版本 (${lockVersion || '?'} / ${lockRootVersion || '?'}) 与标签版本 ${version || '?'} 不一致`);
  }
  if (!notesExists || notesSize <= 0) {
    report.fail('release_notes_missing', `.github/release-notes/${version || '<version>'}.md 不存在或为空`);
  }
  if (!/^\d{1,20}$/.test(runId)) report.fail('run_id_invalid', 'run_id 必须是纯数字运行编号');
  if (!/^\d{1,20}$/.test(artifactId)) report.fail('artifact_id_invalid', 'artifact_id 必须是纯数字附件编号');
  if (!/^[0-9a-f]{64}$/.test(artifactSha256)) {
    report.fail('artifact_digest_invalid', 'artifact_sha256 必须是 64 位小写十六进制 SHA-256');
  }

  if (!run) {
    report.fail('run_missing', '无法读取验证运行信息（run JSON 缺失或不是对象）');
  } else {
    if (String(run.id) !== runId) report.fail('run_id_mismatch', `验证运行 id ${JSON.stringify(run.id)} 与输入 ${runId || '(空)'} 不一致`);
    if (run.path !== VERIFY_WORKFLOW_PATH) {
      report.fail('run_workflow_mismatch', `验证运行工作流为 ${JSON.stringify(run.path)}，期望 ${VERIFY_WORKFLOW_PATH}`);
    }
    if (run.event !== 'workflow_dispatch') report.fail('run_event_mismatch', `验证运行事件为 ${JSON.stringify(run.event)}，期望 workflow_dispatch`);
    if (run.status !== 'completed' || run.conclusion !== 'success') {
      report.fail('run_not_successful', `验证运行状态 ${JSON.stringify(run.status)}/${JSON.stringify(run.conclusion)} 不是成功完成`);
    }
    if (run.head_sha !== sha) report.fail('run_commit_mismatch', `验证运行提交 ${JSON.stringify(run.head_sha)} 与派发提交 ${sha || '(空)'} 不一致`);
    if (!isPlainObject(run.repository) || run.repository.full_name !== OFFICIAL_REPOSITORY) {
      report.fail('run_repository_mismatch', '验证运行不属于官方仓库');
    }
    if (!isPlainObject(run.head_repository) || run.head_repository.full_name !== OFFICIAL_REPOSITORY) {
      report.fail('run_repository_mismatch', '验证运行的头仓库不是官方仓库');
    }
    if (!Number.isInteger(run.run_attempt) || run.run_attempt < 1) report.fail('run_attempt_invalid', '验证运行缺少合法 attempt');
  }

  if (!artifact) {
    report.fail('artifact_missing', '无法读取验证附件信息（artifact JSON 缺失或不是对象）');
  } else {
    if (String(artifact.id) !== artifactId) report.fail('artifact_id_mismatch', `附件 id ${JSON.stringify(artifact.id)} 与输入 ${artifactId || '(空)'} 不一致`);
    if (artifact.name !== RELEASE_FILES_ARTIFACT) report.fail('artifact_name_mismatch', `附件名 ${JSON.stringify(artifact.name)} 不是 ${RELEASE_FILES_ARTIFACT}`);
    if (artifact.expired !== false) report.fail('artifact_expired', '附件已过期或状态未知');
    if (!Number.isInteger(artifact.size_in_bytes) || artifact.size_in_bytes <= 0) report.fail('artifact_size_invalid', '附件大小缺失或非法');
    if (artifact.digest !== 'sha256:' + artifactSha256) {
      report.fail('artifact_digest_mismatch', `附件摘要 ${JSON.stringify(artifact.digest)} 与输入 ${'sha256:' + artifactSha256} 不一致`);
    }
    const wf = isPlainObject(artifact.workflow_run) ? artifact.workflow_run : null;
    if (!wf) {
      report.fail('artifact_run_missing', '附件未绑定到任何运行');
    } else {
      if (String(wf.id) !== runId) report.fail('artifact_run_mismatch', `附件所属运行 ${JSON.stringify(wf.id)} 与输入 ${runId || '(空)'} 不一致`);
      if (wf.head_sha !== sha) report.fail('artifact_commit_mismatch', `附件所属提交 ${JSON.stringify(wf.head_sha)} 与派发提交 ${sha || '(空)'} 不一致`);
      if (isPlainObject(run) && isPlainObject(run.repository) && wf.repository_id !== undefined &&
          wf.repository_id !== run.repository.id) report.fail('artifact_repository_mismatch', '附件仓库与验证运行仓库不一致');
      if (isPlainObject(run) && isPlainObject(run.head_repository) && wf.head_repository_id !== undefined &&
          wf.head_repository_id !== run.head_repository.id) report.fail('artifact_repository_mismatch', '附件头仓库与验证运行头仓库不一致');
    }
    const expectedUrl = `https://api.github.com/repos/${OFFICIAL_REPOSITORY}/actions/artifacts/${artifactId}/zip`;
    if (artifact.archive_download_url !== expectedUrl) {
      report.fail('artifact_download_url', `附件下载地址 ${JSON.stringify(artifact.archive_download_url)} 不是固定官方地址`);
    }
  }

  const ok = report.ok;
  return {
    ok,
    mode: ok ? 'release-publish' : 'blocked',
    reason: ok ? 'pinned_artifact_verified' : (report.errors[0] ? report.errors[0].code : 'blocked'),
    version: ok ? version : '',
    tag: ok ? tag : '',
    sha: ok ? sha : '',
    runId: ok ? runId : '',
    artifactId: ok ? artifactId : '',
    artifactSha256: ok ? artifactSha256 : '',
    repository,
    officialRepository: OFFICIAL_REPOSITORY,
    errors: report.errors,
    warnings: report.warnings
  };
}

export function collectPublishContext(rootDir, env = process.env, files = {}) {
  const root = path.resolve(rootDir || '.');
  const pkg = readJsonOrNull(path.join(root, 'package.json')) || {};
  const lock = readJsonOrNull(path.join(root, 'package-lock.json')) || {};
  const version = typeof pkg.version === 'string' ? pkg.version : '';
  let notesExists = false;
  let notesSize = 0;
  if (STABLE_VERSION_RE.test(version)) {
    const notesPath = path.join(root, '.github', 'release-notes', `${version}.md`);
    try {
      const stat = fs.lstatSync(notesPath);
      notesExists = stat.isFile() && !stat.isSymbolicLink();
      notesSize = notesExists ? stat.size : 0;
    } catch (err) {
      notesExists = false;
      notesSize = 0;
    }
  }
  const tag = String(env.TAG_INPUT || env.TAG || '').trim();
  const tagCommit = STABLE_TAG_RE.test(tag)
    ? gitOutput(root, ['rev-parse', '--verify', `refs/tags/${tag}^{commit}`])
    : '';
  const lockRoot = lock && lock.packages && lock.packages[''];
  return {
    eventName: String(env.EVENT_NAME || env.GITHUB_EVENT_NAME || ''),
    ref: String(env.REF || env.GITHUB_REF || ''),
    refType: String(env.REF_TYPE || env.GITHUB_REF_TYPE || ''),
    refName: String(env.REF_NAME || env.GITHUB_REF_NAME || ''),
    sha: String(env.SHA || env.GITHUB_SHA || '').trim(),
    repository: String(env.REPOSITORY || env.GITHUB_REPOSITORY || ''),
    tag,
    runId: String(env.RUN_ID || '').trim(),
    artifactId: String(env.ARTIFACT_ID || '').trim(),
    artifactSha256: String(env.ARTIFACT_SHA256 || '').trim(),
    run: files.runJson ? readJsonOrNull(files.runJson) : null,
    artifact: files.artifactJson ? readJsonOrNull(files.artifactJson) : null,
    packageVersion: version,
    lockVersion: lock && typeof lock.version === 'string' ? lock.version : '',
    lockRootVersion: lockRoot && typeof lockRoot.version === 'string' ? lockRoot.version : '',
    notesExists,
    notesSize,
    headSha: gitOutput(root, ['rev-parse', 'HEAD']),
    tagCommit
  };
}

/* ============================================================
 * CLI
 * ============================================================ */

function safeLine(value) {
  return String(value == null ? '' : value).replace(/[\r\n]+/g, ' ').trim();
}

function parseRepoArg(value) {
  if (!value) return OFFICIAL_REPO;
  if (value === OFFICIAL_REPOSITORY) return OFFICIAL_REPO;
  const parts = String(value).split('/');
  if (parts.length === 2) return { owner: parts[0], repo: parts[1] };
  return { owner: '', repo: String(value) };
}

const USAGE = `用法:
  node tools/verify-update-artifacts.mjs ref [--root 目录] [--output GITHUB_OUTPUT] [--json]
  node tools/verify-update-artifacts.mjs artifacts --dist dist --version X.Y.Z [--tag vX.Y.Z]
       [--commit 40位SHA] [--repo QGPHST/wuthering-waves-axis] [--unpacked dist/win-unpacked]
       [--notes 文件] [--notes-source .github/release-notes/X.Y.Z.md]
       [--require-signature] [--expected-files a.exe,b.exe] [--summary 文件] [--json]
  node tools/verify-update-artifacts.mjs publish --root 目录 --tag vX.Y.Z --run-id N
       --artifact-id M --artifact-sha256 64位HEX --run-json run.json --artifact-json artifact.json
       [--output GITHUB_OUTPUT] [--json]

ref 模式读取环境变量: EVENT_NAME EVENT_DELETED REF REF_TYPE REF_NAME SHA REPOSITORY
（也兼容标准 GITHUB_EVENT_NAME / GITHUB_REF / GITHUB_REF_TYPE / GITHUB_REF_NAME / GITHUB_SHA / GITHUB_REPOSITORY）
publish 模式校验正式发布派发输入：仅 workflow_dispatch 于 refs/tags/<tag>、标签提交一致、
验证运行与 release-files 附件身份/摘要固定绑定，任何一项无法证明即拒绝。`;

function printArtifactsResult(result) {
  console.log(`WWAxis 更新产物校验 · 版本 ${result.version || '?'} · 标签 ${result.tag || '?'}`);
  if (result.artifacts.length) {
    console.log('\n文件                                  大小 (bytes)   SHA-256');
    result.artifacts.forEach(item => {
      console.log(`${item.name.padEnd(36)} ${String(item.size).padStart(13)}   ${item.sha256}`);
    });
  }
  if (result.latest) {
    console.log(`\nlatest.yml: version=${result.latest.version} path=${result.latest.path} ` +
      `size=${result.latest.size} sha512=${result.latest.sha512}`);
  }
  if (result.blockmap) {
    console.log(`blockmap: version=${result.blockmap.version} blocks=${result.blockmap.blockCount} size=${result.blockmap.size}`);
  }
  if (result.runtime) {
    console.log(`runtime: app-update=${result.runtime.appUpdate ? 'ok' : 'invalid'} ` +
      `modules=${JSON.stringify(result.runtime.modules)}`);
  }
  result.warnings.forEach(item => console.warn(`! ${item.code}: ${item.message}`));
  result.errors.forEach(item => console.error(`✗ ${item.code}: ${item.message}`));
  console.log(result.ok ? '\n✓ 更新产物全部通过校验' : `\n✗ 更新产物校验失败（${result.errors.length} 项错误）`);
}

async function runCli(argv) {
  const parsed = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      dist: { type: 'string' },
      version: { type: 'string' },
      tag: { type: 'string' },
      commit: { type: 'string' },
      repo: { type: 'string' },
      unpacked: { type: 'string' },
      notes: { type: 'string' },
      'notes-source': { type: 'string' },
      'require-signature': { type: 'boolean', default: false },
      'expected-files': { type: 'string' },
      'run-id': { type: 'string' },
      'artifact-id': { type: 'string' },
      'artifact-sha256': { type: 'string' },
      'run-json': { type: 'string' },
      'artifact-json': { type: 'string' },
      summary: { type: 'string' },
      root: { type: 'string' },
      output: { type: 'string' },
      json: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false }
    }
  });
  const values = parsed.values;
  if (values.help) {
    console.log(USAGE);
    return 0;
  }
  const mode = parsed.positionals[0] || 'artifacts';
  if (mode === 'ref') {
    const ctx = collectReleaseRefContext(values.root || '.', process.env);
    const result = evaluateReleaseRef(ctx);
    if (values.output) {
      const lines = [
        `version=${safeLine(result.version)}`,
        `tag=${safeLine(result.tag)}`,
        `publish=${result.publish ? 'true' : 'false'}`,
        `sha=${safeLine(result.sha)}`,
        `mode=${safeLine(result.mode)}`,
        `ok=${result.ok ? 'true' : 'false'}`
      ];
      fs.appendFileSync(values.output, lines.join('\n') + '\n');
    }
    if (values.json) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      console.log(`发布引用校验: ok=${result.ok} mode=${result.mode} publish=${result.publish} ` +
        `version=${result.version || '?'} tag=${result.tag || '?'} reason=${result.reason}`);
      result.warnings.forEach(item => console.warn(`! ${item.code}: ${item.message}`));
      result.errors.forEach(item => console.error(`✗ ${item.code}: ${item.message}`));
    }
    return result.ok ? 0 : 1;
  }
  if (mode === 'publish') {
    const ctx = collectPublishContext(values.root || '.', process.env, {
      runJson: values['run-json'],
      artifactJson: values['artifact-json']
    });
    if (typeof values.tag === 'string' && values.tag.trim()) ctx.tag = values.tag.trim();
    if (typeof values['run-id'] === 'string') ctx.runId = values['run-id'].trim();
    if (typeof values['artifact-id'] === 'string') ctx.artifactId = values['artifact-id'].trim();
    if (typeof values['artifact-sha256'] === 'string') ctx.artifactSha256 = values['artifact-sha256'].trim();
    const result = evaluatePublishInputs(ctx);
    if (values.output) {
      const lines = [
        `version=${safeLine(result.version)}`,
        `tag=${safeLine(result.tag)}`,
        `sha=${safeLine(result.sha)}`,
        `run_id=${safeLine(result.runId)}`,
        `artifact_id=${safeLine(result.artifactId)}`,
        `artifact_sha256=${safeLine(result.artifactSha256)}`,
        `mode=${safeLine(result.mode)}`,
        `ok=${result.ok ? 'true' : 'false'}`
      ];
      fs.appendFileSync(values.output, lines.join('\n') + '\n');
    }
    if (values.json) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      console.log(`正式发布输入校验: ok=${result.ok} mode=${result.mode} tag=${result.tag || '?'} ` +
        `sha=${result.sha || '?'} run=${result.runId || '?'} artifact=${result.artifactId || '?'} reason=${result.reason}`);
      result.warnings.forEach(item => console.warn(`! ${item.code}: ${item.message}`));
      result.errors.forEach(item => console.error(`✗ ${item.code}: ${item.message}`));
    }
    return result.ok ? 0 : 1;
  }
  if (mode !== 'artifacts') {
    console.error('未知模式: ' + mode);
    console.error(USAGE);
    return 2;
  }
  let version = typeof values.version === 'string' ? values.version.trim() : '';
  const tag = typeof values.tag === 'string' ? values.tag.trim() : '';
  if (!version && STABLE_TAG_RE.test(tag)) version = tag.slice(1);
  const result = await verifyArtifacts({
    distDir: values.dist || '',
    version,
    tag: tag || undefined,
    commit: values.commit,
    repo: parseRepoArg(values.repo),
    unpackedDir: values.unpacked,
    notesPath: values.notes,
    notesSource: values['notes-source'],
    requireSignature: values['require-signature'] === true,
    expectedFiles: typeof values['expected-files'] === 'string'
      ? values['expected-files'].split(',').map(item => item.trim()).filter(Boolean)
      : undefined,
    summaryPath: values.summary
  });
  if (values.json) console.log(JSON.stringify(result, null, 2));
  else printArtifactsResult(result);
  return result.ok ? 0 : 1;
}

const invokedDirectly = process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (invokedDirectly) {
  runCli(process.argv.slice(2)).then(code => {
    process.exitCode = code;
  }).catch(err => {
    console.error('✗ 校验器异常: ' + (err && err.stack ? err.stack : err));
    process.exitCode = 2;
  });
}