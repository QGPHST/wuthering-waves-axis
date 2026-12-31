'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const { TextDecoder } = require('node:util');

const KINDS = ['setup', 'portable', 'unpacked'];
const META = ['revision', 'buildId', 'version', 'tag', 'policyVersion'];
const FORMAT = 'synthetic-v1';
const LIMIT = 1024 * 1024;
const TAG = 'wwaxis-synthetic-full-tree';
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const encode = value => Buffer.from(JSON.stringify(value), 'utf8');
const exact = (value, keys) => !!value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const sorted = rows => [...rows].sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
const isHash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const sameMeta = (a, b) => META.every(k => a[k] === b[k]);
const meta = value => !!value && typeof value.revision === 'string' && /^[a-f0-9]{40}$/.test(value.revision) &&
  typeof value.buildId === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value.buildId) &&
  typeof value.version === 'string' && /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(value.version) &&
  value.tag === 'v' + value.version && typeof value.policyVersion === 'string' && /^[A-Za-z0-9._-]{1,32}$/.test(value.policyVersion);
const pathSafe = p => typeof p === 'string' && p.length <= 512 && p.split('/').every(s =>
  s && s !== '.' && s !== '..' && !/[. ]$/.test(s) &&
  !/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]|conin\$|conout\$)(?:\.|$)/i.test(s)) &&
  !/[\\:\x00-\x1f<>"|?*]/.test(p);
const allowedFile = p => !p.startsWith('@container/') && !/(?:^|\/)(?:tests?|fixtures?|test-output[^/]*|coverage|\.github|native|isolated-profile|recording-helper|helper|\.env)(?:\/|$)/i.test(p) &&
  !/recordinghelper|recording-helper|wwaxis-recording-helper/i.test(p);
const envelope = kind => '@container/' + kind;
const sameRow = (a, b) => a.path === b.path && a.size === b.size && a.sha256 === b.sha256 &&
  a.type === b.type && a.buildId === b.buildId;
const equalRows = (a, b) => a.length === b.length && a.every((row, i) => sameRow(row, b[i]));
function rowsValid(rows, kind, buildId, actual) {
  if (!Array.isArray(rows) || !rows.length || rows.length > 4096) return false;
  const seen = new Set(), files = new Set();
  let total = 0;
  for (const row of rows) {
    if (!exact(row, actual ? ['path','content','type','buildId'] : ['path','size','sha256','type','buildId']) ||
      !pathSafe(row.path) || row.buildId !== buildId || seen.has(row.path.toLowerCase())) return false;
    seen.add(row.path.toLowerCase());
    if (row.type === 'file') {
      if (!allowedFile(row.path)) return false;
      files.add(row.path.toLowerCase());
    } else if (row.type !== 'envelope' || kind === 'unpacked' || row.path !== envelope(kind)) return false;
    if (actual ? typeof row.content !== 'string' : !Number.isSafeInteger(row.size) || row.size < 0 || !isHash(row.sha256)) return false;
    total += actual ? Buffer.byteLength(row.content) : row.size;
    if (!Number.isSafeInteger(total) || total > LIMIT) return false;
  }
  // No file may simultaneously be its own ancestor directory.
  if ([...seen].some(p => p.split('/').slice(0,-1).some((_,i) => seen.has(p.split('/').slice(0,i+1).join('/'))))) return false;
  return ['wwaxis.exe','ffmpeg.dll','resources/app.asar'].every(p => files.has(p)) &&
    [...files].some(p => p.startsWith('resources/app.asar.unpacked/')) &&
    [...files].some(p => p.startsWith('resources/runtime/'));
}
function parseSynthetic(buffer) {
  if (!Buffer.isBuffer(buffer) || !buffer.length || buffer.length > LIMIT) throw Error('invalid-buffer');
  const data = JSON.parse(new TextDecoder('utf-8', { fatal:true }).decode(buffer));
  // Synthetic fixtures alone have deterministic wire encoding. Reject duplicate
  // JSON keys, trailing data and ambiguous encodings rather than normalizing them.
  if (!encode(data).equals(buffer)) throw Error('noncanonical-synthetic');
  return data;
}
function auditPayloads(input = {}) {
  const out = { installable:false, elevationAllowed:false, reason:'', format:FORMAT, proofSource:TAG };
  const reject = reason => ({ ...out, reason });
  if (!input || input.format !== FORMAT) return reject('unsupported-format');
  if (!meta(input) || !isHash(input.expectedPin) ||
    !exact(input.expected,[...META,'trees']) || !sameMeta(input,input.expected) ||
    !exact(input.expected.trees,KINDS) || sha(encode(input.expected)) !== input.expectedPin)
    return reject('invalid-external-baseline');
  for (const k of KINDS) if (!rowsValid(input.expected.trees[k],k,input.buildId,false)) return reject('invalid-expected-manifest');
  const core = sorted(input.expected.trees.unpacked);
  for (const k of ['setup','portable']) {
    if (!equalRows(sorted(input.expected.trees[k].filter(row => row.type === 'file')),core)) return reject('inconsistent-expected-build');
  }
  const trees = {}, assets = {};
  for (const k of KINDS) {
    let data;
    try { data = parseSynthetic(input[k]); } catch { return reject('unsupported-or-malformed-container'); }
    if (!exact(data,[...META,'kind','elevation','extraction','files']) ||
      data.kind !== k || !sameMeta(input,data) || data.elevation !== false || data.extraction !== 'complete')
      return reject('untrusted-container');
    if (!rowsValid(data.files,k,input.buildId,true)) return reject('invalid-entry');
    const actual = sorted(data.files.map(row => ({
      path:row.path, type:row.type, buildId:row.buildId,
      size:Buffer.byteLength(row.content), sha256:sha(Buffer.from(row.content))
    })));
    if (!equalRows(actual,sorted(input.expected.trees[k]))) return reject('payload-mismatch');
    const exterior = { size:input[k].length, sha256:sha(input[k]) };
    trees[k] = { ...exterior, manifest:actual, manifestSha256:sha(encode(actual)) };
    if (k !== 'unpacked') assets['WWAxis-'+input.version+'-'+k+'.exe'] = exterior;
  }
  return { ...out, ...Object.fromEntries(META.map(k => [k,input[k]])), expectedPin:input.expectedPin,
    installable:true, reason:'verified-synthetic-public', assets, trees };
}
function readFixture(file) {
  if (typeof file !== 'string' || !file) throw Error('missing-fixture');
  const before = fs.lstatSync(file);
  if (!before.isFile() || before.isSymbolicLink() || before.size > LIMIT) throw Error('unsafe-fixture');
  // Read-only fixture; no executable launch, archive extraction or path walking.
  const fd = fs.openSync(file,'r');
  try {
    const opened = fs.fstatSync(fd);
    if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino || opened.size !== before.size) throw Error('fixture-changed');
    const bytes = Buffer.alloc(opened.size);
    if (fs.readSync(fd,bytes,0,bytes.length,0)!==bytes.length) throw Error('fixture-short-read');
    const after = fs.fstatSync(fd);
    if (after.size !== opened.size || after.mtimeMs !== opened.mtimeMs || after.ctimeMs !== opened.ctimeMs) throw Error('fixture-changed');
    return bytes;
  } finally { fs.closeSync(fd); }
}
function auditFixtureFiles(options = {}) {
  if (options.format !== FORMAT) return { installable:false, elevationAllowed:false, reason:'unsupported-format' };
  try {
    const expected = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(readFixture(options.baseline)));
    const input = { ...Object.fromEntries(META.map(k => [k,expected[k]])), format:options.format, expected, expectedPin:options['expected-pin'] };
    for (const k of KINDS) input[k] = readFixture(options[k]);
    return auditPayloads(input);
  } catch { return { installable:false, elevationAllowed:false, reason:'fixture-read-failed' }; }
}
function runCli(argv) {
  const allowed = ['format','setup','portable','unpacked','baseline','expected-pin'];
  const options = Object.create(null);
  for(let i=0;i<argv.length;i+=2) {
    const key=argv[i].slice(2);
    if(!argv[i].startsWith('--') || !allowed.includes(key) || Object.hasOwn(options,key) ||
        !argv[i+1] || argv[i+1].startsWith('--')) { console.error('invalid-arguments'); return 2; }
    options[key]=argv[i+1];
  }
  if(!allowed.every(k=>Object.hasOwn(options,k))) { console.error('missing-arguments'); return 2; }
  const result=auditFixtureFiles(options);
  if(result.installable!==true) { console.error(result.reason); return 1; }
  console.log(JSON.stringify(result));
  return 0;
}
module.exports = { auditPayloads, auditFixtureFiles, runCli };
if (require.main === module) process.exitCode = runCli(process.argv.slice(2));
