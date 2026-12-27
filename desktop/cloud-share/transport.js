/* ============================================================
 * 云端分享 · 默认 HTTPS 传输（S3）
 *
 * 只负责一次请求：固定 HTTPS、无 Cookie、不跟随跳转、不重试、
 * 限制响应字节并在超时 / 超限时销毁请求，返回原始状态与响应体。
 * 不做状态码解释，交给 service.js 统一分类。
 * ============================================================ */

'use strict';

const https = require('node:https');
const { URL } = require('node:url');
const Protocol = require('./protocol');

// 明确 Content-Length，避免 Node 对 req.write 使用分块编码；GET 不声明
function requestHeaders(options) {
  const headers = Object.assign({}, options.headers || {});
  if (options.body) headers['Content-Length'] = Buffer.byteLength(options.body);
  return headers;
}

function requestTimeout(options) {
  return Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
    ? options.timeoutMs
    : Protocol.LIMITS.timeoutMs;
}

function createHttpsTransport() {
  return {
    request(options) {
      return new Promise((resolve, reject) => {
        let settled = false;
        let timer = null;

        const finish = (fn, value) => {
          if (settled) return;
          settled = true;
          if (timer) clearTimeout(timer);
          fn(value);
        };
        const fail = code => finish(reject, new Protocol.TransportError(code));

        let url;
        try {
          url = new URL(options.url);
        } catch (err) {
          fail(Protocol.ERRORS.BAD_RESPONSE);
          return;
        }
        // 双保险：即使上层拼错地址，也绝不发往明文 HTTP
        if (url.protocol !== 'https:' || url.username || url.password) {
          fail(Protocol.ERRORS.BAD_RESPONSE);
          return;
        }

        const req = https.request({
          protocol: 'https:',
          hostname: url.hostname,
          port: url.port ? Number(url.port) : 443,
          path: url.pathname + url.search,
          method: options.method,
          headers: requestHeaders(options),
          agent: false
        }, res => {
          const maxBytes = Number.isFinite(options.maxResponseBytes)
            ? options.maxResponseBytes
            : Protocol.LIMITS.responseBytes;
          const chunks = [];
          let size = 0;

          res.on('data', chunk => {
            if (settled) return;
            size += chunk.length;
            if (size > maxBytes) {
              // 先释放响应与请求，避免继续占用连接和内存
              res.destroy();
              req.destroy();
              fail(Protocol.ERRORS.BAD_RESPONSE);
              return;
            }
            chunks.push(chunk);
          });

          res.on('end', () => {
            finish(resolve, {
              status: res.statusCode || 0,
              headers: res.headers || {},
              body: Buffer.concat(chunks)
            });
          });

          res.on('error', () => fail(Protocol.ERRORS.NETWORK));
          res.on('aborted', () => fail(Protocol.ERRORS.NETWORK));
          res.on('close', () => {
            if (!res.complete) fail(Protocol.ERRORS.NETWORK);
          });
        });

        req.on('error', err => {
          fail(err && err.code === 'ETIMEDOUT' ? Protocol.ERRORS.TIMEOUT : Protocol.ERRORS.NETWORK);
        });

        // 总超时覆盖 DNS / 连接 / 响应读取全过程
        timer = setTimeout(() => {
          req.destroy();
          fail(Protocol.ERRORS.TIMEOUT);
        }, requestTimeout(options));

        if (options.body) req.write(options.body);
        req.end();
      });
    }
  };
}

module.exports = { createHttpsTransport };
