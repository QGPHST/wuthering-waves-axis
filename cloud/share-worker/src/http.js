/* HTTP 基础工具：统一响应头、受限读取请求体、错误类型。 */

export const MAX_ENVELOPE_BYTES = 128 * 1024;

const BASE_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer'
};

// 业务错误：由 index 统一映射为 { error } 响应，不向客户端泄露细节
export class HttpError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

export const invalid = () => new HttpError(400, 'INVALID');
export const notFound = () => new HttpError(404, 'NOT_FOUND');
export const tooLarge = () => new HttpError(413, 'TOO_LARGE');

export function jsonResponse(body, status = 200, extra = {}) {
  return new Response(JSON.stringify(body), { status, headers: { ...BASE_HEADERS, ...extra } });
}

export function errorResponse(code, status, extra = {}) {
  return jsonResponse({ error: code }, status, extra);
}

// 只接受 application/json（可带 charset 参数）
export function hasJsonContentType(request) {
  const value = (request.headers.get('content-type') || '').toLowerCase().trim();
  return /^application\/json(?:;|$)/.test(value.replace(/\s+/g, ''));
}

// 按实际读取字节截断，不依赖 Content-Length
export async function readBodyLimited(request, limit = MAX_ENVELOPE_BYTES) {
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > limit) throw tooLarge();
  if (!request.body) return new Uint8Array(0);

  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) {
        try { await reader.cancel(); } catch { /* 连接可能已断开 */ }
        throw tooLarge();
      }
      chunks.push(value);
    }
  } finally {
    try { reader.releaseLock(); } catch { /* 已释放 */ }
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

// UTF-8 严格解码 + JSON 解析；任何异常都视为 INVALID
export function parseJsonBytes(bytes) {
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw invalid();
  }
  try {
    return JSON.parse(text);
  } catch {
    throw invalid();
  }
}
