'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const yaml = require('js-yaml');
const Signature = require('../desktop/update/signature');
const { setupFileName } = require('../desktop/update/constants');

function signRelease(dir, version, privatePem, publicKey) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Invalid release version');
  const filename = setupFileName(version);
  const data = fs.readFileSync(path.join(dir, filename));
  const sha512 = crypto.createHash('sha512').update(data).digest('base64');
  const sha256 = crypto.createHash('sha256').update(data).digest('hex');
  const candidate = { version, filename, size: data.length, sha512 };
  const manifest = path.join(dir, 'latest.yml');
  const original = fs.readFileSync(manifest, 'utf8');
  const info = yaml.load(original);
  const file = info.files?.[0];
  if (info.version !== version || info.files?.length !== 1 || file?.url !== filename ||
      file.size !== data.length || file.sha512 !== sha512 || info.path !== filename ||
      info.sha512 !== sha512 || Object.hasOwn(info, 'wwaxisSignature')) {
    throw new Error('Installer and unsigned manifest must match');
  }
  if (!privatePem) throw new Error('Missing WWAXIS_UPDATE_PRIVATE_KEY');
  const key = crypto.createPrivateKey(privatePem);
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('Expected Ed25519');
  const signature = crypto.sign(null, Signature.message(candidate), key).toString('base64');
  if (!Signature.verify(candidate, signature, publicKey)) throw new Error('Update public key mismatch');
  const signed = 'wwaxisSignature: "' + signature + '"\n' + original;
  if (yaml.load(signed).wwaxisSignature !== signature) throw new Error('Invalid signed manifest');
  fs.writeFileSync(path.join(dir, filename + '.sha256'), sha256 + '  ' + filename + '\n', { flag: 'wx' });
  fs.writeFileSync(manifest, signed);
}

if (require.main === module) signRelease(process.argv[2], process.argv[3], process.env.WWAXIS_UPDATE_PRIVATE_KEY);
module.exports = { signRelease };
