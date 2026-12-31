'use strict';

const crypto = require('node:crypto');

// Pin the maintainer's Ed25519 public key (base64 SPKI DER) before tagging.
const PUBLIC_KEY = 'MCowBQYDK2VwAyEA1HDeRVr6jkjAvxCpcbA3PANWSn9tRro5qK27UTd0/Tk=';

function message({ version, filename, size, sha512 }) {
  return Buffer.from(JSON.stringify(['WWAxis/windows-x64/setup/v1', version, filename, size, sha512]));
}

function verify(candidate, signature, key = PUBLIC_KEY) {
  if (typeof signature !== 'string' || !/^[A-Za-z0-9+/]{86}==$/.test(signature)) return false;
  try {
    const publicKey = crypto.createPublicKey({ key: Buffer.from(key, 'base64'), format: 'der', type: 'spki' });
    return publicKey.asymmetricKeyType === 'ed25519' &&
      crypto.verify(null, message(candidate), publicKey, Buffer.from(signature, 'base64'));
  } catch {
    return false;
  }
}

module.exports = { message, verify };
