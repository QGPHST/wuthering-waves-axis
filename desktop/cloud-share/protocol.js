/* ============================================================
 * 云端分享 · 协议常量与校验（S3）
 *
 * 只处理 S1 约定的云端码信封，与分享 v3、.wwaxis v4 各自独立：
 *   POST /v1/shares      {"schema":1,"payload":"<Share.encodeAxis>"}
 *   201                  {"schema":1,"code":"ABC234","expiresAt":"<UTC ISO 8601>"}
 *   GET  /v1/shares/CODE 200 同上并带 payload
 *
 * 该文件不做网络 I/O，可被主进程与单测直接 require。
 * ============================================================ */

'use strict';

const { URL } = require('node:url');

// 传输信封版本，与分享 v3 / 文件 v4 无关
const SCHEMA = 1;
// 当前 Share.encodeAxis 输出为 v3；旧链接不会通过云端上传
const SHARE_VERSION = 3;

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 6;
const CODE_RE = new RegExp('^[' + CODE_ALPHABET + ']{' + CODE_LENGTH + '}$');

// 渲染层可见的错误枚举：客户端错误 + 服务端约定错误
const ERRORS = Object.freeze({
  NOT_CONFIGURED: 'NOT_CONFIGURED',
  NETWORK: 'NETWORK',
  TIMEOUT: 'TIMEOUT',
  BAD_RESPONSE: 'BAD_RESPONSE',
  INVALID: 'INVALID',
  NOT_FOUND: 'NOT_FOUND',
  TOO_LARGE: 'TOO_LARGE',
  RATE_LIMITED: 'RATE_LIMITED',
  UNAVAILABLE: 'UNAVAILABLE'
});

// 服务端 HTTP 状态 → 约定错误；其余状态（含 3xx 跳转）一律按 BAD_RESPONSE
const STATUS_ERRORS = Object.freeze({
  400: ERRORS.INVALID,
  404: ERRORS.NOT_FOUND,
  413: ERRORS.TOO_LARGE,
  429: ERRORS.RATE_LIMITED,
  503: ERRORS.UNAVAILABLE
});

const LIMITS = Object.freeze({
  requestBytes: 128 * 1024,      // POST 原始 UTF-8 请求体上限
  responseBytes: 132 * 1024,     // GET 响应上限（POST 同样按此防御）
  timeoutMs: 10 * 1000,          // 单次请求总超时
  retryAfterMaxSec: 3600,        // Retry-After 上限，避免离谱倒计时
  expirySkewMs: 5 * 60 * 1000    // 容忍客户端与服务器的轻微时钟偏差
});

// 构建时写入独立包的元数据。源码默认离线，运行时忽略环境变量和用户设置。
function approvedOrigin(raw) {
  if (!raw || normalizeBaseUrl(raw) !== raw) return '';
  const hash = require('node:crypto').createHash('sha256').update(raw).digest('hex');
  return hash === '380e6d06bf58eaa6ed37518bd4910ad7c9469860aa68438726a171819905f326' ? raw : '';
}
const PRODUCTION_BASE_URL = approvedOrigin(require('../../package.json').wwaxisCloudOrigin);

const ISO_UTC_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?Z$/;
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

class TransportError extends Error {
  constructor(code) {
    super('cloud-share transport: ' + code);
    this.name = 'TransportError';
    this.code = code;
  }
}

// 只接受 https://host[:port] 形式的固定源；拒绝凭据、查询串、路径和片段
function normalizeBaseUrl(value) {
  if (typeof value !== 'string') return '';
  const raw = value.trim();
  if (!raw) return '';
  let url;
  try {
    url = new URL(raw);
  } catch (err) {
    return '';
  }
  if (url.protocol !== 'https:') return '';
  if (!url.hostname) return '';
  if (url.username || url.password) return '';
  if (url.search || url.hash) return '';
  if (url.pathname !== '/' && url.pathname !== '') return '';
  return url.origin;
}

// 去首尾空格、转大写；只接受 6 位指定字母表
function normalizeCode(value) {
  if (typeof value !== 'string') return '';
  const code = value.trim().toUpperCase();
  return CODE_RE.test(code) ? code : '';
}

// 严格 Base64（标准字母表 + 正确补位），解码后不得超过 maxBytes
function decodeBase64(value, maxBytes) {
  if (typeof value !== 'string' || !value) return null;
  if (value.length % 4 !== 0) return null;
  if (!BASE64_RE.test(value)) return null;
  const buf = Buffer.from(value, 'base64');
  if (!buf.length || (maxBytes && buf.length > maxBytes)) return null;
  return buf;
}

// 上传前校验 Share.encodeAxis 输出：Base64 → UTF-8 → JSON → v3 → 两段步骤
function validatePayload(payload, maxBytes) {
  const buf = decodeBase64(payload, maxBytes);
  if (!buf) return null;
  try {
    const data = JSON.parse(buf.toString('utf8'));
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
    if (data.v !== SHARE_VERSION) return null;
    if (!Array.isArray(data.t) || !Array.isArray(data.s)) return null;
    if (data.u !== undefined && !Array.isArray(data.u)) return null;
    return data;
  } catch (err) {
    return null;
  }
}

function buildEnvelope(payload) {
  return JSON.stringify({ schema: SCHEMA, payload });
}

function headerValue(headers, name) {
  if (!headers || typeof headers !== 'object') return '';
  const wanted = name.toLowerCase();
  const keys = Object.keys(headers);
  for (let i = 0; i < keys.length; i += 1) {
    if (keys[i].toLowerCase() !== wanted) continue;
    const value = headers[keys[i]];
    return Array.isArray(value) ? String(value[0] == null ? '' : value[0]) : String(value == null ? '' : value);
  }
  return '';
}

function isJsonMediaType(headers) {
  return headerValue(headers, 'content-type').split(';')[0].trim().toLowerCase() === 'application/json';
}

// Retry-After 只接受秒数；非法 / 缺失返回 0（渲染层据此隐藏倒计时）
function parseRetryAfter(headers) {
  const raw = headerValue(headers, 'retry-after').trim();
  if (!/^\d{1,6}$/.test(raw)) return 0;
  const seconds = Number(raw);
  if (!Number.isFinite(seconds) || seconds <= 0) return 0;
  return Math.min(seconds, LIMITS.retryAfterMaxSec);
}

// 严格 UTC ISO 8601；用回写分量比对拒绝 2 月 30 日这类滚动日期
function parseIsoUtc(value) {
  if (typeof value !== 'string') return NaN;
  const m = ISO_UTC_RE.exec(value);
  if (!m) return NaN;
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return NaN;
  const d = new Date(ms);
  if (d.getUTCFullYear() !== Number(m[1]) ||
      d.getUTCMonth() + 1 !== Number(m[2]) ||
      d.getUTCDate() !== Number(m[3]) ||
      d.getUTCHours() !== Number(m[4]) ||
      d.getUTCMinutes() !== Number(m[5]) ||
      d.getUTCSeconds() !== Number(m[6])) {
    return NaN;
  }
  return ms;
}

// 校验成功响应对象；GET 额外校验 payload 可解码且为当前分享 v3
function readShareObject(json, options) {
  if (!json || typeof json !== 'object' || Array.isArray(json)) return null;
  if (json.schema !== SCHEMA) return null;

  const code = normalizeCode(json.code);
  if (!code) return null;
  if (options.expectedCode && code !== options.expectedCode) return null;

  const expiresAt = parseIsoUtc(json.expiresAt);
  if (!Number.isFinite(expiresAt)) return null;
  if (expiresAt < options.now - LIMITS.expirySkewMs) return null;

  const result = { code, expiresAt: json.expiresAt };
  if (options.withPayload) {
    if (!validatePayload(json.payload, options.maxPayloadBytes)) return null;
    result.payload = json.payload;
  }
  return result;
}

function failure(error, retryAfterSec) {
  const result = { ok: false, error };
  if (retryAfterSec > 0) result.retryAfterSec = retryAfterSec;
  return result;
}

module.exports = {
  SCHEMA,
  SHARE_VERSION,
  CODE_ALPHABET,
  CODE_LENGTH,
  CODE_RE,
  ERRORS,
  STATUS_ERRORS,
  LIMITS,
  PRODUCTION_BASE_URL,
  approvedOrigin,
  TransportError,
  normalizeBaseUrl,
  normalizeCode,
  decodeBase64,
  validatePayload,
  buildEnvelope,
  isJsonMediaType,
  parseRetryAfter,
  parseIsoUtc,
  readShareObject,
  failure
};
