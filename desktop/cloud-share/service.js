/* ============================================================
 * 云端分享 · 主进程业务服务（S3）
 *
 * 固定 HTTPS 源 + 固定路径，仅提供 S1 的三个方法：
 *   getStatus()      只读本地配置，不联网
 *   create(payload)  POST /v1/shares
 *   get(code)        GET  /v1/shares/{CODE}
 *
 * 结果只返回约定枚举；不记录轴内容、分享码或请求细节。
 * 测试通过 options.transport / options.baseUrl 注入替身，
 * 产品路径只使用 protocol.js 里的固定常量。
 * ============================================================ */

'use strict';

const Protocol = require('./protocol');
const { createHttpsTransport } = require('./transport');

const USER_AGENT = 'WWAxis-CloudShare/1.1.0';
const SHARES_PATH = '/v1/shares';

function createCloudShareService(options = {}) {
  const rawBaseUrl = options.baseUrl !== undefined ? options.baseUrl : Protocol.PRODUCTION_BASE_URL;
  const baseUrl = Protocol.normalizeBaseUrl(rawBaseUrl);
  const configured = !!baseUrl;
  const transport = options.transport && typeof options.transport.request === 'function'
    ? options.transport
    : createHttpsTransport();
  const now = typeof options.now === 'function' ? options.now : Date.now;
  const limits = Object.assign({}, Protocol.LIMITS, options.limits || {});

  function requestHeaders(method) {
    const headers = {
      Accept: 'application/json',
      'User-Agent': USER_AGENT
    };
    if (method === 'POST') headers['Content-Type'] = 'application/json; charset=utf-8';
    return headers;
  }

  // 只透出约定的传输错误；未知异常不得把内部信息带回渲染层
  function mapTransportError(err) {
    const code = err && err.code;
    if (code === Protocol.ERRORS.TIMEOUT ||
        code === Protocol.ERRORS.NETWORK ||
        code === Protocol.ERRORS.BAD_RESPONSE) {
      return code;
    }
    return Protocol.ERRORS.NETWORK;
  }

  async function send(method, pathname, body) {
    let timer = null;
    try {
      const response = await Promise.race([
        transport.request({
          method,
          url: baseUrl + pathname,
          headers: requestHeaders(method),
          body,
          timeoutMs: limits.timeoutMs,
          maxResponseBytes: limits.responseBytes
        }),
        new Promise((resolve, reject) => {
          // 服务层再兜一层总超时，防止传输替身或底层实现漏掉 deadline
          timer = setTimeout(() => reject(new Protocol.TransportError(Protocol.ERRORS.TIMEOUT)), limits.timeoutMs);
        })
      ]);
      return { response };
    } catch (err) {
      return { failure: Protocol.failure(mapTransportError(err)) };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function toBuffer(response) {
    const body = response && response.body;
    if (Buffer.isBuffer(body)) return body;
    if (typeof body === 'string') return Buffer.from(body, 'utf8');
    if (body == null) return Buffer.alloc(0);
    return null;
  }

  function handleResponse(response, expectedStatus, expectedCode, withPayload) {
    if (!response || typeof response !== 'object') return Protocol.failure(Protocol.ERRORS.BAD_RESPONSE);

    const status = Number(response.status);
    if (!Number.isFinite(status)) return Protocol.failure(Protocol.ERRORS.BAD_RESPONSE);

    const serverError = Protocol.STATUS_ERRORS[status];
    if (serverError) {
      const retryAfterSec = serverError === Protocol.ERRORS.RATE_LIMITED
        ? Protocol.parseRetryAfter(response.headers)
        : 0;
      return Protocol.failure(serverError, retryAfterSec);
    }

    // 只接受明确的成功状态；3xx 跳转与其余状态都视为协议异常，绝不跟随
    if (status !== expectedStatus) return Protocol.failure(Protocol.ERRORS.BAD_RESPONSE);
    if (!Protocol.isJsonMediaType(response.headers)) return Protocol.failure(Protocol.ERRORS.BAD_RESPONSE);

    const bytes = toBuffer(response);
    if (!bytes || !bytes.length || bytes.length > limits.responseBytes) {
      return Protocol.failure(Protocol.ERRORS.BAD_RESPONSE);
    }

    let json;
    try {
      json = JSON.parse(bytes.toString('utf8'));
    } catch (err) {
      return Protocol.failure(Protocol.ERRORS.BAD_RESPONSE);
    }

    const share = Protocol.readShareObject(json, {
      now: now(),
      expectedCode,
      withPayload,
      maxPayloadBytes: limits.requestBytes
    });
    if (!share) return Protocol.failure(Protocol.ERRORS.BAD_RESPONSE);

    return Object.assign({ ok: true }, share);
  }

  async function create(payload) {
    if (!configured) return Protocol.failure(Protocol.ERRORS.NOT_CONFIGURED);
    if (typeof payload !== 'string') return Protocol.failure(Protocol.ERRORS.INVALID);
    if (payload.length > limits.requestBytes) return Protocol.failure(Protocol.ERRORS.TOO_LARGE);

    const body = Protocol.buildEnvelope(payload);
    if (Buffer.byteLength(body, 'utf8') > limits.requestBytes) {
      return Protocol.failure(Protocol.ERRORS.TOO_LARGE);
    }

    if (!Protocol.validatePayload(payload, limits.requestBytes)) {
      return Protocol.failure(Protocol.ERRORS.INVALID);
    }

    const sent = await send('POST', SHARES_PATH, body);
    if (sent.failure) return sent.failure;
    return handleResponse(sent.response, 201, '', false);
  }

  async function get(codeValue) {
    if (!configured) return Protocol.failure(Protocol.ERRORS.NOT_CONFIGURED);

    const code = Protocol.normalizeCode(codeValue);
    if (!code) return Protocol.failure(Protocol.ERRORS.INVALID);

    const sent = await send('GET', SHARES_PATH + '/' + code, '');
    if (sent.failure) return sent.failure;
    return handleResponse(sent.response, 200, code, true);
  }

  function getStatus() {
    return Promise.resolve({ configured });
  }

  return { getStatus, create, get };
}

module.exports = { createCloudShareService };
