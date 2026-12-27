'use strict';

const assert = require('node:assert/strict');
const { profile, deadline, restrictRequests } = require('../s8-cloud-share/profile.cjs');
const { createCloudShareService } = require('../../desktop/cloud-share/service');
const { buildEnvelope } = require('../../desktop/cloud-share/protocol');
const base = 'https://example.invalid';
const payload = 'synthetic';
const code = 'ABC234';
const url = base + '/v1/shares';

async function main() {
  const production = createCloudShareService();
  assert.deepEqual(await production.getStatus(), { configured: false });
  assert.equal((await production.create(payload)).error, 'NOT_CONFIGURED');
  assert.equal((await production.get(code)).error, 'NOT_CONFIGURED');
  assert.throws(() => profile(undefined, payload, null));
  assert.throws(() => profile(base, payload, null));
  assert.equal(deadline, Date.parse('2026-12-28T16:00:00Z'));
  let time = deadline - 1;
  let calls = 0;
  const network = {
    async request({ method }) {
      calls++;
      return { status: method === 'GET' ? 200 : 201, body: Buffer.from(JSON.stringify({ payload })) };
    }
  };
  const guard = key => restrictRequests(base, payload, key, () => time, network).options.transport;
  const post = guard(null);
  const valid = { method: 'POST', url, body: buildEnvelope(payload) };
  const query = { method: 'GET', url: url + '/' + code };
  await assert.rejects(post.request(query));
  await assert.rejects(post.request({ ...valid, body: buildEnvelope('other') }));
  await assert.rejects(post.request({ ...valid, url: url + '/' }));
  assert.equal(calls, 0);
  await post.request(valid);
  await assert.rejects(post.request(valid));
  const get = guard(code);
  await assert.rejects(get.request(valid));
  await assert.rejects(get.request({ ...query, url: url + '/ABC235' }));
  await get.request(query);
  await get.request(query);
  await assert.rejects(get.request(query));
  await assert.rejects(restrictRequests(base, 'other', code, () => time, network).options.transport.request(query));
  assert.equal(calls, 4);
  time = deadline;
  await assert.rejects(guard(null).request(valid));
  await assert.rejects(guard(code).request(query));
  assert.equal(calls, 4);
  console.log('✓ S8 默认离线、地址与样本约束、请求限额、响应一致性及到期停用');
}
main().catch(err => { console.error(err); process.exitCode = 1; });
