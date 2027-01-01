'use strict';

const path = require('path').win32;
const { spawn } = require('child_process');

// The bridge is executable code. Verify its entire existing path before loading,
// not inside the bridge alone. The ancestor checks run top-down; after each
// accepted ancestor, an ordinary SID cannot replace its existing descendants.
const TRUSTED = new Set([
  'S-1-5-18', 'S-1-5-32-544',
  'S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464'
]);
function demand(ok) {
  if (!ok) throw new Error('安全更新路径未建立，未启动安装器');
}
function sid(buffer, offset, end) {
  demand(offset >= 0 && offset + 8 <= end && end <= buffer.length && buffer[offset] === 1);
  const n = buffer[offset + 1];
  demand(n <= 15 && offset + 8 + 4 * n <= end);
  let out = 'S-1-' + buffer.readUIntBE(offset + 2, 6);
  for (let i = 0; i < n; i++) out += '-' + buffer.readUInt32LE(offset + 8 + 4 * i);
  return out;
}
function protectedAcl(buffer, root, internalImage) {
  demand(buffer.length >= 20 && buffer[0] === 1);
  const control = buffer.readUInt16LE(2);
  demand((control & 0x8004) === 0x8004); // self-relative + DACL present
  // Match the native protected-file check before spawning the bridge.
  if (internalImage) demand((control & 0x1000) !== 0); // SE_DACL_PROTECTED
  const owner = buffer.readUInt32LE(4);
  const acl = buffer.readUInt32LE(16);
  demand(owner >= 20 && TRUSTED.has(sid(buffer, owner, buffer.length)));
  demand(acl >= 20 && acl + 8 <= buffer.length);
  const end = acl + buffer.readUInt16LE(acl + 2);
  demand(end >= acl + 8 && end <= buffer.length);
  const count = buffer.readUInt16LE(acl + 4);
  const imageTrustees = internalImage ? new Set(['S-1-5-18', 'S-1-5-32-544']) : null;
  if (internalImage) demand(count === 2 && sid(buffer, owner, buffer.length) === 'S-1-5-32-544');
  // WRITE_DATA, APPEND_DATA, WRITE_EA, DELETE_CHILD, WRITE_ATTRIBUTES,
  // DELETE, WRITE_DAC, WRITE_OWNER, GENERIC_WRITE/ALL, MAXIMUM_ALLOWED.
  // Root may permit creating a sibling directory but must not permit deleting
  // existing children or changing their inherited acceptance boundary.
  const harmless = root ? 0xa01200af : 0xa01200a9;
  let offset = acl + 8;
  for (let i = 0; i < count; i++) {
    demand(offset + 8 <= end);
    const type = buffer[offset];
    const flags = buffer[offset + 1];
    demand((flags & ~0x1f) === 0);
    const next = offset + buffer.readUInt16LE(offset + 2);
    demand(next >= offset + 16 && next <= end && (type === 0 || type === 1));
    const trustee = sid(buffer, offset + 8, next);
    if (internalImage) {
      demand(type === 0 && flags === 0 && buffer.readUInt32LE(offset + 4) === 0x1f01ff);
      demand(imageTrustees.delete(trustee));
    } else if (type === 0 && !(flags & 0x08) && !TRUSTED.has(trustee)) {
      demand((buffer.readUInt32LE(offset + 4) & ~harmless) === 0);
    }
    offset = next;
  }
}

function systemPathsAndPreflight(exePath) {
  const ffi = require('../gamepad/native').loadKoffi();
  demand(ffi.ok);
  const kernel = ffi.koffi.load('kernel32.dll');
  const advapi = ffi.koffi.load('advapi32.dll');
  // x64 Windows HANDLE and intptr_t are both pointer-width. Use integer
  // bindings exclusively so INVALID_HANDLE_VALUE can be checked without
  // dereferencing an opaque pointer.
  const open = kernel.func('int64_t CreateFileW(const wchar_t *, uint32_t, uint32_t, void *, uint32_t, uint32_t, int64_t)');
  const close = kernel.func('int CloseHandle(int64_t)');
  const info = kernel.func('int GetFileInformationByHandle(int64_t, void *)');
  const infoEx = kernel.func('int GetFileInformationByHandleEx(int64_t, uint32_t, void *, uint32_t)');
  const fileType = kernel.func('uint32_t GetFileType(int64_t)');
  const finalPath = kernel.func('uint32_t GetFinalPathNameByHandleW(int64_t, void *, uint32_t, uint32_t)');
  const volume = kernel.func('int GetVolumeInformationByHandleW(int64_t, void *, uint32_t, void *, void *, void *, void *, uint32_t)');
  const getDriveType = kernel.func('uint32_t GetDriveTypeW(const wchar_t *)');
  const getSecurity = advapi.func('int GetKernelObjectSecurity(int64_t, uint32_t, void *, uint32_t, void *)');
  const systemDir = kernel.func('uint32_t GetSystemDirectoryW(void *, uint32_t)');
  const sysBuffer = Buffer.alloc(32768 * 2);
  const len = systemDir(sysBuffer, sysBuffer.length / 2);
  demand(len > 0 && len < sysBuffer.length / 2);
  const system = sysBuffer.toString('utf16le', 0, len * 2);
  demand(/^[A-Za-z]:\\/.test(exePath) && path.normalize(exePath) === exePath &&
    path.basename(exePath).toLowerCase() === 'wwaxis.exe');
  demand(!exePath.slice(2).includes(':'));
  const appDir = path.dirname(exePath);
  const identity = require('./identity');
  const key = 'HKLM\\Software\\' + require('./constants').APP_GUID;
  const location = identity.readRegistryValue(key, 'InstallLocation', identity.normalizeWinPath(appDir));
  demand(identity.normalizeWinPath(location) === identity.normalizeWinPath(appDir));
  const helper = path.join(appDir, 'resources', 'trusted-launch', 'wwaxis-update-bridge.exe');
  const root = path.parse(helper).root;
  demand(getDriveType(root) === 3);
  const handles = [];
  const release = () => {
    while (handles.length) close(handles.pop());
  };
  function check(item, directory, isRoot) {
    const handle = open(item, directory ? 0x20080 : 0x80000000,
      directory ? 3 : 1, null, 3, 0x02200000, 0);
    demand(handle !== -1 && handle !== -1n && handle !== 0 && handle !== 0n);
    handles.push(handle);
    const fileInfo = Buffer.alloc(52);
    demand(info(handle, fileInfo));
    const flags = fileInfo.readUInt32LE(0);
    demand(fileType(handle) === 1 && !(flags & 0x1440) && !!(flags & 0x10) === directory);
    if (directory) {
      const caseInfo = Buffer.alloc(4);
      demand(infoEx(handle, 23, caseInfo, caseInfo.length) && caseInfo.readUInt32LE(0) === 0);
    } else demand(fileInfo.readUInt32LE(40) === 1);
    const canonical = Buffer.alloc(32768 * 2);
    const n = finalPath(handle, canonical, canonical.length / 2, 0);
    demand(n > 0 && n < canonical.length / 2);
    const actual = canonical.toString('utf16le', 0, n * 2);
    demand(actual.toLowerCase() === (String.fromCharCode(92, 92, 63, 92) + item).toLowerCase());
    const fsName = Buffer.alloc(64), volumeFlags = Buffer.alloc(4);
    demand(volume(handle, null, 0, null, null, volumeFlags, fsName, fsName.length / 2));
    demand((volumeFlags.readUInt32LE(0) & 8) !== 0 && fsName.toString('utf16le').split('\0')[0] === 'NTFS');
    const needed = Buffer.alloc(4);
    getSecurity(handle, 5, null, 0, needed);
    const bytes = needed.readUInt32LE(0);
    demand(bytes >= 20 && bytes <= 65536);
    const buffer = Buffer.alloc(bytes);
    demand(getSecurity(handle, 5, buffer, bytes, needed));
    protectedAcl(buffer, isRoot, !directory);
  }
  try {
    check(root, true, true);
    let current = root;
    const parts = helper.slice(root.length).split('\\');
    for (let i = 0; i < parts.length; i++) {
      current = path.join(current, parts[i]);
      check(current, i < parts.length - 1, false);
    }
    check(exePath, false, false);
  } catch (err) {
    release();
    throw err;
  }
  return { helper, system, release };
}

function launchProtectedInstaller({ file, candidate, canCommit }) {
  const hash = Buffer.from(candidate.sha512, 'base64');
  demand(hash.length === 64 && hash.toString('base64') === candidate.sha512 &&
    Number.isSafeInteger(candidate.size) && candidate.size > 0 && candidate.verified === true &&
    /^WWAxis-\d+\.\d+\.\d+-setup\.exe$/.test(candidate.filename) &&
    path.basename(file) === candidate.filename);
  const { helper, system, release } = systemPathsAndPreflight(process.execPath);
  return new Promise((resolve, reject) => {
    let child;
    try { child = spawn(helper, [file, String(candidate.size), hash.toString('hex'), String(process.pid)], {
      cwd: path.dirname(helper), windowsHide: true, detached: true,
      env: { SystemRoot: path.dirname(system), WINDIR: path.dirname(system), PATH: system },
      stdio: ['pipe', 'pipe', 'ignore']
    }); } catch (err) { release(); reject(err); return; }
    let ready = false, committed = false, settled = false, output = '';
    let timer = setTimeout(() => fail('安全更新暂存超时'), 180000);
    function fail(message, knownRefusal = false) {
      if (settled) return;
      settled = true;
      release();
      clearTimeout(timer);
      if (!committed) {
        child.stdin.destroy();
        // Never terminate a helper after committing: installer acceptance
        // could already have occurred. There is no unsafe retry/fallback.
      }
      child.stdout.destroy();
      child.unref();
      const error = new Error(message);
      error.handoffUnknown = committed && !knownRefusal;
      reject(error);
    }
    child.on('error', () => fail('安全更新组件无法启动'));
    child.stdin.on('error', () => fail('安全更新交接失败'));
    child.stdout.on('error', () => fail('安全更新交接失败'));
    // The process may exit before its final stdout line has been drained.
    child.on('close', () => fail('安全更新安装器未确认启动'));
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', data => {
      if (settled) return;
      output += data;
      if (output.length > 128) return fail('安全更新交接响应无效');
      let index;
      while ((index = output.indexOf('\n')) !== -1) {
        const line = output.slice(0, index).replace(/\r$/, '');
        output = output.slice(index + 1);
        if (!ready && line === 'READY') {
          ready = true;
          if (!canCommit()) return fail('安装状态已变化，未启动安装器');
          committed = true;
          clearTimeout(timer);
          timer = setTimeout(() => fail('安全更新执行结果未确认'), 30000);
          child.stdin.end('GO\n');
        } else if (line === 'REFUSED') {
          return fail('安全更新安装器已拒绝启动', true);
        } else if (committed && line === 'ACCEPTED') {
          settled = true;
          clearTimeout(timer);
          release();
          child.stdout.destroy();
          child.unref();
          resolve(true);
          return;
        } else return fail('安全更新交接响应无效');
      }
    });
  });
}
module.exports = { launchProtectedInstaller };
