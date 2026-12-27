/* WWAxis S7 · 六位分享码
 * 字母表与 S1/S2 一致；crypto.randomBytes(6)，256 可被 32 整除，取模无偏。
 * ============================================================ */

'use strict';

const crypto = require('crypto');

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 6;
const CODE_RE = new RegExp('^[' + ALPHABET + ']{' + CODE_LENGTH + '}$');

function normalizeCode(raw) {
  if (typeof raw !== 'string') return '';
  const value = raw.trim().toUpperCase();
  return CODE_RE.test(value) ? value : '';
}

function generateCode() {
  const bytes = crypto.randomBytes(CODE_LENGTH);
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i += 1) {
    code += ALPHABET[bytes[i] % ALPHABET.length];
  }
  return code;
}

module.exports = { ALPHABET, CODE_LENGTH, CODE_RE, normalizeCode, generateCode };
