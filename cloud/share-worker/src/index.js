/* WWAxis 云端分享 Worker
 * POST /v1/shares        {"schema":1,"payload":"<Share.encodeAxis 输出>"} → 201
 * GET  /v1/shares/:code  200 {schema,code,expiresAt,payload} / 404
 * 其余路径与错误统一 { error }；全部响应 no-store。 */

import {
  errorResponse, hasJsonContentType, HttpError, invalid, jsonResponse, notFound,
  parseJsonBytes, readBodyLimited
} from './http.js';
import { generateCode, normalizeCode } from './codes.js';
import { readPayloadField } from './validate.js';
import { readConfig } from './config.js';
import { takeToken } from './limits.js';
import { cleanupExpired, findShare, insertShare } from './store.js';

const DAY_MS = 86400000;
const INSERT_ATTEMPTS = 8;

function rateLimited(retryAfterSec) {
  return errorResponse('RATE_LIMITED', 429, { 'retry-after': String(retryAfterSec) });
}

async function handleCreate(request, env) {
  const now = Date.now();
  const cfg = readConfig(env);

  const gate = await takeToken(env, request, 'create', now, cfg);
  if (!gate.allowed) return rateLimited(gate.retryAfterSec);

  if (!hasJsonContentType(request)) throw invalid();
  const data = parseJsonBytes(await readBodyLimited(request));
  const payload = readPayloadField(data);

  const expiresAt = now + cfg.ttlDays * DAY_MS;
  for (let attempt = 0; attempt < INSERT_ATTEMPTS; attempt += 1) {
    const code = generateCode();
    if (await insertShare(env, code, payload, now, expiresAt)) {
      return jsonResponse({ schema: 1, code, expiresAt: new Date(expiresAt).toISOString() }, 201);
    }
  }
  // 连续碰撞视为基础设施异常，不覆盖既有记录
  throw new Error('code collision');
}

async function handleGet(request, env, rawCode) {
  const now = Date.now();
  const cfg = readConfig(env);

  // 无效码同样计数，连续探测会被限速
  const gate = await takeToken(env, request, 'get', now, cfg);
  if (!gate.allowed) return rateLimited(gate.retryAfterSec);

  const code = normalizeCode(rawCode);
  if (!code) throw notFound();

  const row = await findShare(env, code);
  if (!row) throw notFound();
  const expiresAt = Number(row.expires_at);
  if (!Number.isFinite(expiresAt) || expiresAt <= now) throw notFound();

  return jsonResponse({
    schema: 1,
    code,
    expiresAt: new Date(expiresAt).toISOString(),
    payload: row.payload
  });
}

async function runCleanup(env) {
  const cfg = readConfig(env);
  await cleanupExpired(env, Date.now(), cfg.retentionDays);
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    try {
      if (pathname === '/v1/shares') {
        if (request.method !== 'POST') throw notFound();
        return await handleCreate(request, env);
      }
      const match = /^\/v1\/shares\/([^/]*)$/.exec(pathname);
      if (match) {
        if (request.method !== 'GET') throw notFound();
        return await handleGet(request, env, match[1]);
      }
      throw notFound();
    } catch (err) {
      if (err instanceof HttpError) return errorResponse(err.code, err.status);
      // D1 / 随机源等内部故障：统一 503，不回显细节与请求内容
      return errorResponse('UNAVAILABLE', 503);
    }
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(runCleanup(env));
  }
};
