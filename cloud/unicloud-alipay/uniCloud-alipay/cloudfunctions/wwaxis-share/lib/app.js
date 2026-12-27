/* WWAxis S7 · 可测试的请求处理核心
 *
 * 路由、限频、信封校验、码生成、存取与错误映射都在这里；
 * index.js 只负责注入 uniCloud.database()。
 * ============================================================ */

'use strict';

const Http = require('./http');
const Codes = require('./codes');
const Config = require('./config');
const Router = require('./router');
const Validate = require('./validate');
const Store = require('./store');
const Limits = require('./limits');

const DAY_MS = 86400000;
const INSERT_ATTEMPTS = 8;

function isTimerEvent(event) {
  return !!event && event.Type === 'Timer';
}

function failure(err) {
  if (err instanceof Http.HttpError) {
    if (err.status === 429) {
      return Http.error('RATE_LIMITED', 429, { 'retry-after': String(err.retryAfterSec || 1) });
    }
    return Http.error(err.code, err.status);
  }
  // 不记录请求内容、分享码或原始 IP
  console.error('[wwaxis-share] internal error:', err && err.name);
  return Http.error('UNAVAILABLE', 503);
}

async function createShare(db, event, context, now, cfg) {
  const gate = await Limits.takeToken(db, {
    bucket: 'create',
    clientIp: context.CLIENTIP,
    nowMs: now,
    cfg
  });
  if (!gate.allowed) throw Http.rateLimited(gate.retryAfterSec);

  if (!Http.hasJsonContentType(event.headers)) throw Http.invalid();
  const data = Http.parseJsonBytes(Http.readBody(event));
  const payload = Validate.readPayloadField(data);

  const expiresAt = now + cfg.ttlDays * DAY_MS;
  for (let attempt = 0; attempt < INSERT_ATTEMPTS; attempt += 1) {
    const code = Codes.generateCode();
    if (await Store.insertShare(db, code, payload, now, expiresAt)) {
      return Http.json({
        schema: 1,
        code,
        expiresAt: new Date(expiresAt).toISOString()
      }, 201);
    }
  }
  // 连续碰撞视为基础设施异常，不覆盖既有记录
  throw new Error('code collision');
}

async function getShare(db, event, context, rawCode, now, cfg) {
  const gate = await Limits.takeToken(db, {
    bucket: 'get',
    clientIp: context.CLIENTIP,
    nowMs: now,
    cfg
  });
  if (!gate.allowed) throw Http.rateLimited(gate.retryAfterSec);

  const code = Codes.normalizeCode(rawCode);
  if (!code) throw Http.notFound();

  const row = await Store.findShare(db, code);
  const expiresAt = row ? Number(row.expires_at) : NaN;
  if (!row || !Number.isFinite(expiresAt) || expiresAt <= now) throw Http.notFound();
  if (typeof row.payload !== 'string' || !row.payload) throw Http.notFound();

  return Http.json({
    schema: 1,
    code,
    expiresAt: new Date(expiresAt).toISOString(),
    payload: row.payload
  }, 200);
}

async function handleHttp(db, event, context, options) {
  const opts = options || {};
  const cfg = Config.readConfig(opts.env || process.env);
  const now = typeof opts.now === 'number' ? opts.now : Date.now();
  const req = event || {};
  const ctx = context || {};

  try {
    const route = Router.parse(req);
    if (!route) throw Http.notFound();

    const method = String(req.httpMethod || '').toUpperCase();
    if (route.code) {
      if (method !== 'GET') throw Http.notFound();
      return await getShare(db, req, ctx, route.code, now, cfg);
    }
    if (method !== 'POST') throw Http.notFound();
    return await createShare(db, req, ctx, now, cfg);
  } catch (err) {
    return failure(err);
  }
}

async function runTimer(db, options) {
  const opts = options || {};
  const cfg = Config.readConfig(opts.env || process.env);
  const now = typeof opts.now === 'number' ? opts.now : Date.now();
  try {
    const result = await Store.cleanupExpired(db, now, cfg.retentionDays);
    return Object.assign({ ok: true }, result);
  } catch (err) {
    console.error('[wwaxis-share] cleanup failed:', err && err.name);
    return { ok: false };
  }
}

module.exports = { isTimerEvent, handleHttp, runTimer };
