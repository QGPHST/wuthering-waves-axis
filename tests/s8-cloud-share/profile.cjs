'use strict';

const { createHash } = require('node:crypto');
const { CODE_RE, buildEnvelope } = require('../../desktop/cloud-share/protocol');
const { createHttpsTransport } = require('../../desktop/cloud-share/transport');
const deadline = Date.parse('2026-12-29T00:00:00+08:00');
const digest = text => createHash('sha256').update(text).digest('hex');
const approvedOrigin = '380e6d06bf58eaa6ed37518bd4910ad7c9469860aa68438726a171819905f326';
const approvedSample = 'a5bce2fe138e6c65d5b7b17b53c464bf38b5fcc034b2199bad500e1bce88744f';

function profile(baseUrl, payload, code, now = Date.now, network = createHttpsTransport()) {
  if (typeof baseUrl !== 'string' || digest(baseUrl) !== approvedOrigin ||
      digest(payload) !== approvedSample || (code !== null && !CODE_RE.test(code)) ||
      now() >= deadline) throw Error('S8 验收地址、授权期限或样本不符合要求');
  return restrictRequests(baseUrl, payload, code, now, network);
}

function restrictRequests(baseUrl, payload, code, now, network) {
  const create = code === null;
  const statuses = [];
  let requests = 0;
  const transport = {
    async request(options) {
      const valid = create
        ? options.method === 'POST' && options.body === buildEnvelope(payload)
        : options.method === 'GET' && !options.body;
      if (!valid || options.url !== baseUrl + '/v1/shares' + (create ? '' : '/' + code) ||
          now() >= deadline || ++requests > (create ? 1 : 2)) throw Error('S8 请求已阻止');
      const result = await network.request(options);
      statuses.push(result.status);
      if (!create && result.status === 200 && JSON.parse(result.body.toString()).payload !== payload) {
        throw Error('S8 云端合成样本不一致');
      }
      return result;
    }
  };
  return { options: { baseUrl, transport }, statuses, count: () => requests };
}
module.exports = { profile, deadline, restrictRequests };
