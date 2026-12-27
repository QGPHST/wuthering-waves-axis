/* WWAxis S7 · uniCloud 支付宝云 · HTTP 与集成响应工具
 *
 * 只处理 URL 化事件的原始请求与响应，不访问数据库。
 * 所有响应统一 no-store；错误体只含 { error }。
 * ============================================================ */

'use strict';

const { TextDecoder } = require('util');

// S1：POST 原始 UTF-8 信封最大 128 KiB
const MAX_ENVELOPE_BYTES = 128 * 1024;

const BASE_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer'
};

class HttpError extends Error {
  constructor(status, code, retryAfterSec) {
    super(code);
    this.status = status;
    this.code = code;
    this.retryAfterSec = retryAfterSec || 0;
  }
}

const invalid = () => new HttpError(400, 'INVALID');
const notFound = () => new HttpError(404, 'NOT_FOUND');
const tooLarge = () => new HttpError(413, 'TOO_LARGE');
const rateLimited = retryAfterSec => new HttpError(429, 'RATE_LIMITED', retryAfterSec);

// 阿里云 / 支付宝云 URL 化集成响应结构
function composed(statusCode, body, extraHeaders) {
  return {
    mpserverlessComposedResponse: true,
    isBase64Encoded: false,
    statusCode,
    headers: Object.assign({}, BASE_HEADERS, extraHeaders || {}),
    body: JSON.stringify(body)
  };
}

function json(body, statusCode) {
  return composed(statusCode || 200, body);
}

function error(code, statusCode, extraHeaders) {
  return composed(statusCode, { error: code }, extraHeaders);
}

function lowerHeaders(headers) {
  const out = {};
  if (!headers || typeof headers !== 'object') return out;
  Object.keys(headers).forEach(key => {
    out[String(key).toLowerCase()] = headers[key];
  });
  return out;
}

function hasJsonContentType(headers) {
  const value = String(lowerHeaders(headers)['content-type'] || '')
    .toLowerCase()
    .replace(/\s+/g, '');
  return /^application\/json(?:;|$)/.test(value);
}

// 按实际字节读取，不依赖 Content-Length；网关可能以 Base64 传 body
function readBody(event) {
  const raw = event && typeof event.body === 'string' ? event.body : '';
  const encoded = event && (event.isBase64Encoded === true || event.isBase64Encoded === 'true');
  const bytes = encoded ? Buffer.from(raw, 'base64') : Buffer.from(raw, 'utf8');
  if (bytes.length > MAX_ENVELOPE_BYTES) throw tooLarge();
  return bytes;
}

// 严格 UTF-8 + JSON；任何异常都视为 INVALID
function parseJsonBytes(bytes) {
  if (!bytes || !bytes.length) throw invalid();
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch (err) {
    throw invalid();
  }
  try {
    return JSON.parse(text);
  } catch (err) {
    throw invalid();
  }
}

module.exports = {
  MAX_ENVELOPE_BYTES,
  BASE_HEADERS,
  HttpError,
  invalid,
  notFound,
  tooLarge,
  rateLimited,
  composed,
  json,
  error,
  lowerHeaders,
  hasJsonContentType,
  readBody,
  parseJsonBytes
};
