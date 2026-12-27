/* 六位分享码：32 字符字母表 + 安全随机源，拒绝易混淆字符。 */

export const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 6;

const CODE_RE = new RegExp(`^[${ALPHABET}]{${CODE_LENGTH}}$`);

// 输入去首尾空格并转大写；不合法返回空串（调用方按 404 处理，避免探测）
export function normalizeCode(raw) {
  if (typeof raw !== 'string') return '';
  const value = raw.trim().toUpperCase();
  return CODE_RE.test(value) ? value : '';
}

// 随机源注入便于测试；256 可被 32 整除，取模无偏
export function generateCode(randomBytes) {
  const bytes = new Uint8Array(CODE_LENGTH);
  if (randomBytes) randomBytes(bytes);
  else crypto.getRandomValues(bytes);
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i += 1) code += ALPHABET[bytes[i] % ALPHABET.length];
  return code;
}
