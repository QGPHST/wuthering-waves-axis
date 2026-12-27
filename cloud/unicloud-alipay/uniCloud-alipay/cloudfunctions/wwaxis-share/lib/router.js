/* WWAxis S7 · URL 化路径解析
 *
 * 支付宝云网关可能传入完整路径 /v1/shares/ABC234、根路径 /v1/shares/、
 * 或去掉前缀后的相对路径 /ABC234。三种都接受，但只认单段码。
 * ============================================================ */

'use strict';

const SHARES_PREFIX = '/v1/shares';

function relativePath(event) {
  let path = event && typeof event.path === 'string' ? event.path : '/';
  path = path.split('?')[0];
  if (!path) return '';
  if (path === 'v1/shares') return '';
  if (path.indexOf(SHARES_PREFIX) === 0) {
    const rest = path.slice(SHARES_PREFIX.length);
    if (rest === '' || rest === '/') return '';
    return rest.charAt(0) === '/' ? rest : null;
  }
  return path;
}

function parse(event) {
  const rel = relativePath(event);
  if (rel === null) return null;
  if (rel === '' || rel === '/') return { code: '' };
  const normalized = rel.charAt(0) === '/' ? rel : '/' + rel;
  const match = /^\/([^/]+)$/.exec(normalized);
  if (!match) return null;
  return { code: match[1] };
}

module.exports = { SHARES_PREFIX, relativePath, parse };
