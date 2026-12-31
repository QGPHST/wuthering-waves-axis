'use strict';

// Read-only Windows process/token inspection. Never holds a privileged process handle.
const { loadKoffi } = require('./gamepad/native');
const path = require('node:path').win32;
const TITLES = ['鸣潮', '鳴潮', 'Wuthering Waves'];
const MAX_WINDOWS = 96;

function isGameWindow(windowClass, title) {
  return windowClass === 'UnrealWindow' && typeof title === 'string' && title.length >= 1 && title.length <= 64 &&
    TITLES.includes(title.replace(/ +$/, ''));
}

function collectCandidates({ next, visible, title, pidOf, describe }) {
  const results = [], seen = new Set();
  let hwnd = 0n;
  for (let n = 0; ; n++) {
    hwnd = next(hwnd);
    if (!hwnd) return results;
    if (n >= MAX_WINDOWS) return null;
    if (!visible(hwnd) || !isGameWindow('UnrealWindow', title(hwnd))) continue;
    const pid = pidOf(hwnd);
    if (!pid) return null;
    if (seen.has(pid)) continue;
    const desc = describe(pid, true);
    if (!desc || pidOf(hwnd) !== pid) return null;
    seen.add(pid);
    results.push(desc);
  }
}

let cachedReader;

function nativeReader() {
  if (cachedReader) return cachedReader;
  const { koffi } = loadKoffi();
  const user = koffi.load('user32.dll');
  const kernel = koffi.load('kernel32.dll');
  const security = koffi.load('advapi32.dll');
  const find = user.func('uintptr_t FindWindowExW(uintptr_t, uintptr_t, str16, str16)');
  const foreground = user.func('uintptr_t GetForegroundWindow()');
  const readClass = user.func('int GetClassNameW(uintptr_t, void *, int)');
  const readTitle = user.func('int GetWindowTextW(uintptr_t, void *, int)');
  const windowPid = user.func('uint32_t GetWindowThreadProcessId(uintptr_t, void *)');
  const visible = user.func('int IsWindowVisible(uintptr_t)');
  const open = kernel.func('uintptr_t OpenProcess(uint32_t, int, uint32_t)');
  const close = kernel.func('int CloseHandle(uintptr_t)');
  const image = kernel.func('int QueryFullProcessImageNameW(uintptr_t, uint32_t, void *, void *)');
  const times = kernel.func('int GetProcessTimes(uintptr_t, void *, void *, void *, void *)');
  const session = kernel.func('int ProcessIdToSessionId(uint32_t, void *)');
  const openToken = security.func('int OpenProcessToken(uintptr_t, uint32_t, void *)');
  const tokenInfo = security.func('int GetTokenInformation(uintptr_t, uint32_t, void *, uint32_t, void *)');
  const validSid = security.func('int IsValidSid(void *)');
  const subCount = security.func('void *GetSidSubAuthorityCount(void *)');
  const subAuthority = security.func('void *GetSidSubAuthority(void *, uint32_t)');
  // Explicit bigint avoids truncating HANDLE values; x64 is checked by inspect().
  const hasHandle = v => v !== 0 && v !== 0n;
  function integrity(handle) {
    const token = Buffer.alloc(8);
    if (!openToken(handle, 0x8, token)) return null; // TOKEN_QUERY
    const t = token.readBigUInt64LE();
    try {
      const buffer = Buffer.alloc(256);
      const written = Buffer.alloc(4);
      if (!tokenInfo(t, 25, buffer, buffer.length, written)) return null; // TokenIntegrityLevel
      const sid = koffi.decode(buffer, 'void *');
      if (!sid || !validSid(sid)) return null;
      const count = koffi.decode(subCount(sid), 'uint8_t');
      if (!count || count > 15) return null;
      return koffi.decode(subAuthority(sid, count - 1), 'uint32_t');
    } finally { close(t); }
  }
  function describe(pid, identify, includeIntegrity = true) {
    if (!pid) return null;
    const handle = open(0x1000, 0, pid); // PROCESS_QUERY_LIMITED_INFORMATION
    if (!hasHandle(handle)) return null;
    try {
      const out = Buffer.alloc(4);
      if (!session(pid, out)) return null;
      const result = { pid, session: out.readUInt32LE(), integrity: includeIntegrity ? integrity(handle) : null };
      if (!identify) return result;
      const size = Buffer.alloc(4);
      const name = Buffer.alloc(2048 * 2);
      size.writeUInt32LE(name.length / 2);
      if (!image(handle, 0, name, size)) return null;
      result.image = name.toString('utf16le', 0, size.readUInt32LE() * 2);
      const created = Buffer.alloc(8);
      if (!times(handle, created, Buffer.alloc(8), Buffer.alloc(8), Buffer.alloc(8))) return null;
      result.created = created.readBigUInt64LE().toString(16);
      return result;
    } finally { close(handle); }
  }
  function pidOf(hwnd) {
    const out = Buffer.alloc(4);
    return windowPid(hwnd, out) ? out.readUInt32LE() : 0;
  }
  function titleOf(hwnd) {
    const text = Buffer.alloc(256);
    const count = readTitle(hwnd, text, 128);
    return count > 0 && count < 127 ? text.toString('utf16le', 0, count * 2) : null;
  }
  cachedReader = {
    foregroundTarget() {
      const hwnd = foreground();
      if (!hasHandle(hwnd) || !visible(hwnd)) return null;
      const text = Buffer.alloc(256);
      const name = text.toString('utf16le', 0, readClass(hwnd, text, 128) * 2);
      if (!isGameWindow(name, titleOf(hwnd))) return null;
      const pid = pidOf(hwnd);
      const target = describe(pid, true, false);
      return pidOf(hwnd) === pid && BigInt(foreground()) === BigInt(hwnd) ? target : null;
    },
    self: () => describe(process.pid, false),
    candidates() {
      // Enumerate only the Unreal class; inspect no process for unrelated titles.
      return collectCandidates({
        next: hwnd => find(0n, hwnd, 'UnrealWindow', null),
        visible, title: titleOf, pidOf, describe
      });
    }
  };
  return cachedReader;
}

function hasGameImage(image) {
  if (typeof image !== 'string' || !path.isAbsolute(image)) return false;
  const match = /(?:^|\\)client\\binaries\\win64\\client-win64-shipping\.exe$/i;
  return match.test(path.normalize(image));
}

function inspect({ platform = process.platform, arch = process.arch, reader, targetId: requestedId } = {}) {
  const answer = (status, reason, targetId) => Object.assign(
    { status, reason, canAuthorize: false }, targetId ? { targetId } : {}
  );
  if (platform !== 'win32' || arch !== 'x64') return answer('unsupported', 'platform');
  try {
    const api = reader || nativeReader();
    const candidates = api.candidates();
    if (!Array.isArray(candidates)) return answer('unknown', 'target-query-failed');
    if (!candidates.length) return answer('unknown', 'target-not-found');
    if (candidates.length !== 1) return answer('unknown', 'multiple-targets');
    const target = candidates[0];
    if (!hasGameImage(target.image) || !Number.isSafeInteger(target.pid) ||
        target.pid <= 0 || !/^[0-9a-f]{1,16}$/.test(target.created || '')) {
      return answer('unknown', 'target-identity');
    }
    const self = api.self();
    if (!self || !Number.isInteger(self.session) || !Number.isInteger(target.session) ||
        self.session !== target.session) return answer('unknown', 'target-session');
    if (!Number.isInteger(self.integrity) || !Number.isInteger(target.integrity) ||
        self.integrity < 0x2000 || self.integrity >= 0x4000 ||
        target.integrity < 0x2000 || target.integrity >= 0x4000) {
      return answer('unknown', 'integrity-unavailable');
    }
    const targetId = target.pid + ':' + target.created;
    if (requestedId && requestedId !== targetId) return answer('unknown', 'target-changed');
    return target.integrity > self.integrity
      ? answer('needsElevation', 'higher-integrity', targetId)
      : answer('compatible', 'supported-integrity', targetId);
  } catch {
    return answer('unknown', 'inspection-failed');
  }
}

function isTargetForeground(targetId, { platform = process.platform, arch = process.arch, reader } = {}) {
  if (platform !== 'win32' || arch !== 'x64' ||
      typeof targetId !== 'string' || !/^[1-9][0-9]*:[0-9a-f]{1,16}$/.test(targetId)) return false;
  try {
    const target = (reader || nativeReader()).foregroundTarget();
    return !!target && hasGameImage(target.image) && (target.pid + ':' + target.created === targetId);
  } catch {
    return false;
  }
}

async function createElevatedTransport() {
  // No publisher-pinned executable is installed in an ACL-protected location.
  // Do not execute scripts, Electron, or binaries from a portable/dev directory.
  throw Object.assign(new Error('Trusted recording helper is not available.'), { code: 'helper-unavailable' });
}

module.exports = { inspect, probeGamePermission: inspect, isTargetForeground, createElevatedTransport, isGameWindow, collectCandidates };
