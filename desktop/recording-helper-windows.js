'use strict';

// Windows-specific protected-install gate and fixed UAC/pipe primitives.
// Never invoked by the ordinary listener. No shell, scripts, arbitrary CLI,
// credentials or renderer-provided executable paths.
const { loadKoffi } = require('./gamepad/native');
const path = require('node:path').win32;
const crypto = require('node:crypto');

const INVALID = 0xffffffffffffffffn;
const WAIT_TIMEOUT = 258;
const SECURITY_INFORMATION = 7; // OWNER | GROUP | DACL
const GENERIC_READ = 0x80000000;
const GENERIC_WRITE = 0x40000000;
const FILE_SHARE_READ = 1;
const OPEN_EXISTING = 3;
const MAXIMUM_ALLOWED = 0x02000000;
const ALTER_TREE = 0x000d0040; // DELETE | WRITE_DAC | WRITE_OWNER | DELETE_CHILD
const ALTER_FILE = 0x000d0116; // owner/ACL/delete, write/append/EA/attributes

function failure(code) { return Object.assign(new Error(code), { code }); }

function selectPhysicalFs({ electronVersion = process.versions.electron, load = require } = {}) {
  // Electron patches node:fs to treat app.asar as a virtual directory.
  // The protected digest is of the physical archive bytes, never its VFS.
  try {
    const fs = load(electronVersion ? 'original-fs' : 'node:fs');
    if (!fs || !['existsSync','readdirSync','statSync','readFileSync','openSync','readSync','closeSync']
      .every(name => typeof fs[name] === 'function')) throw failure('raw-fs-unavailable');
    return fs;
  } catch { throw failure('raw-fs-unavailable'); }
}

function verifyPhysicalDigest(fs, file, expected, readReason, mismatchReason) {
  let actual;
  try {
    const descriptor = fs.openSync(file,'r');
    try {
      const hash = crypto.createHash('sha256'), block = Buffer.alloc(128*1024);
      for (;;) {
        const count = fs.readSync(descriptor,block,0,block.length,null);
        if (!count) { actual = hash.digest('hex'); break; }
        hash.update(block.subarray(0,count));
      }
    } finally { fs.closeSync(descriptor); }
  } catch { throw failure(readReason); }
  if (actual !== expected) throw failure(mismatchReason);
}

function isSingleFileHelperLayout(entries) {
  const expected = new Set(['WWAxisRecordingHelper.exe', 'release.json']);
  return entries.length === expected.size && entries.every(entry =>
    entry.isFile() && expected.delete(entry.name)) && expected.size === 0;
}

function isSafeParentLaunch(parent, argv, execArgv, env) {
  // Local protected candidate qualification supports only a plain GUI launch.
  // No externally supplied app/Chromium switches, inspector or Node loaders.
  if (!Array.isArray(argv) || argv.length !== 1 || typeof argv[0] !== 'string' ||
      !path.isAbsolute(argv[0]) || path.resolve(argv[0]).toLowerCase() !== parent.toLowerCase() ||
      !Array.isArray(execArgv) || execArgv.length !== 0 || !env) return false;
  const denied = /^(?:NODE_OPTIONS|NODE_PATH|NODE_INSPECT[^ ]*|NODE_CHANNEL_[^ ]*|ELECTRON_RUN_AS_NODE|ELECTRON_NO_ASAR|ELECTRON_OVERRIDE_DIST_PATH|ELECTRON_[^ ]*(?:INSPECT|REMOTE_DEBUG)[^ ]*|VSCODE_INSPECTOR_OPTIONS)$/i;
  return !Object.keys(env).some(key => denied.test(key));
}

function createWindowsApi() {
  if (process.platform !== 'win32' || process.arch !== 'x64') throw failure('unsupported');
  const loaded = loadKoffi();
  if (!loaded.ok) throw failure('native-unavailable');
  const { koffi } = loaded;
  const kernel = koffi.load('kernel32.dll');
  const security = koffi.load('advapi32.dll');
  const shell = koffi.load('shell32.dll');

  const close = kernel.func('int CloseHandle(uintptr_t)');
  const currentProcess = kernel.func('uintptr_t GetCurrentProcess()');
  const getError = kernel.func('uint32_t GetLastError()');
  const getPid = kernel.func('uint32_t GetProcessId(uintptr_t)');
  const getTimes = kernel.func('int GetProcessTimes(uintptr_t, void *, void *, void *, void *)');
  const queryImage = kernel.func('int QueryFullProcessImageNameW(uintptr_t, uint32_t, void *, void *)');
  const wait = kernel.func('uint32_t WaitForSingleObject(uintptr_t,uint32_t)');
  const attributes = kernel.func('uint32_t GetFileAttributesW(str16)');
  const getFileSecurity = security.func('int GetFileSecurityW(str16,uint32_t,void *,uint32_t,void *)');
  const openToken = security.func('int OpenProcessToken(uintptr_t,uint32_t,void *)');
  const duplicateToken = security.func('int DuplicateToken(uintptr_t,int,void *)');
  const accessCheck = security.func('int AccessCheck(void *,uintptr_t,uint32_t,void *,void *,void *,void *,void *)');
  const folderPath = shell.func('int SHGetFolderPathW(uintptr_t,int,uintptr_t,uint32_t,void *)');

  const createFile = kernel.func('uintptr_t CreateFileW(str16,uint32_t,uint32_t,void *,uint32_t,uint32_t,uintptr_t)');
  const getPipeServerPid = kernel.func('int GetNamedPipeServerProcessId(uintptr_t,void *)');
  const peek = kernel.func('int PeekNamedPipe(uintptr_t,void *,uint32_t,void *,void *,void *)');
  const read = kernel.func('int ReadFile(uintptr_t,void *,uint32_t,void *,void *)');
  const write = kernel.func('int WriteFile(uintptr_t,void *,uint32_t,void *,void *)');
  const executeInfo = koffi.struct('WWAxisHelperShellExecuteInfoW', {
    cbSize: 'uint32_t', fMask: 'uint32_t', hwnd: 'uintptr_t',
    lpVerb: 'str16', lpFile: 'str16', lpParameters: 'str16', lpDirectory: 'str16',
    nShow: 'int', hInstApp: 'uintptr_t', lpIDList: 'uintptr_t', lpClass: 'str16',
    hkeyClass: 'uintptr_t', dwHotKey: 'uint32_t', hIcon: 'uintptr_t', hProcess: 'uintptr_t'
  });
  const execute = shell.func('int ShellExecuteExW(_Inout_ WWAxisHelperShellExecuteInfoW *)');
  const asBig = handle => BigInt.asUintN(64,BigInt(handle));
  const valid = handle => asBig(handle) !== 0n && asBig(handle) !== INVALID;
  const safeClose = handle => { if (handle != null && valid(handle)) close(handle); };

  function programFiles() {
    // CSIDL_PROGRAM_FILES: ask Windows for the registered folder, not an
    // environment variable or a caller-supplied path. Use caller-owned buffer.
    const buffer = Buffer.alloc(520);
    if (folderPath(0n, 0x26, 0n, 0, buffer) !== 0) throw failure('program-files-unavailable');
    const value=buffer.toString('utf16le').split('\0')[0];
    if (!path.isAbsolute(value)) throw failure('program-files-unavailable');
    return path.normalize(value);
  }
  function effectiveRights(file, token) {
    const size = Buffer.alloc(4);
    getFileSecurity(file, SECURITY_INFORMATION, null, 0, size);
    const required = size.readUInt32LE();
    if (!required || required > 64 * 1024) return null;
    const descriptor = Buffer.alloc(required);
    if (!getFileSecurity(file, SECURITY_INFORMATION, descriptor, required, size)) return null;
    const mapping = Buffer.alloc(16);
    for (const [i,mask] of [0x120089,0x120116,0x1200a0,0x1f01ff].entries()) mapping.writeUInt32LE(mask, i*4);
    const privileges = Buffer.alloc(1024), count = Buffer.alloc(4);
    count.writeUInt32LE(privileges.length);
    const granted = Buffer.alloc(4), allowed = Buffer.alloc(4);
    if (!accessCheck(descriptor, token, MAXIMUM_ALLOWED, mapping, privileges, count, granted, allowed) ||
      !allowed.readUInt32LE()) return null;
    return granted.readUInt32LE();
  }

  function protectedPaths(root, files) {
    // Check all path segments; any reparse point or ability to replace a path
    // with current token prevents use. Do not inspect unrelated filesystem data.
    const original = Buffer.alloc(8), impersonation = Buffer.alloc(8);
    if (!openToken(currentProcess(), 0x000a, original)) return false; // QUERY | DUPLICATE
    const token = original.readBigUInt64LE();
    let duplicate;
    try {
      if (!duplicateToken(token, 2, impersonation)) return false; // SecurityImpersonation
      duplicate = impersonation.readBigUInt64LE();
      const assessed = new Set();
      for (const file of files) {
        let item = path.resolve(file);
        for (;;) {
          if (!assessed.has(item.toLowerCase())) {
            const stat = attributes(item);
            if (stat === 0xffffffff || (stat & 0x400) !== 0) return false; // reparse points
            const rights = effectiveRights(item, duplicate);
            const withinRoot = item.toLowerCase() === root.toLowerCase() ||
              item.toLowerCase().startsWith(root.toLowerCase() + path.sep);
            if (rights == null || (rights & (withinRoot ? ALTER_TREE | ALTER_FILE : ALTER_TREE))) return false;
            assessed.add(item.toLowerCase());
          }
          const parent = path.dirname(item);
          if (parent === item) break;
          item = parent;
        }
      }
      return true;
    } finally { safeClose(duplicate); safeClose(token); }
  }

  function processIdentity(handle = currentProcess()) {
    const created = Buffer.alloc(8);
    const name = Buffer.alloc(65536), count = Buffer.alloc(4);
    count.writeUInt32LE(name.length / 2);
    if (!getTimes(handle, created, Buffer.alloc(8), Buffer.alloc(8), Buffer.alloc(8)) ||
        !queryImage(handle, 0, name, count)) throw failure('process-identity');
    return { pid: getPid(handle), created: created.readBigUInt64LE().toString(16),
      image: name.toString('utf16le', 0, count.readUInt32LE() * 2) };
  }

  function verifyInstall(release, retainLock = false) {
    if (!release || release.enabled !== true || release.protocol !== 1)
      throw failure('helper-unavailable');
    const root = path.join(programFiles(), 'WWAxis');
    const parent = path.join(root, 'WWAxis.exe');
    const archive = path.join(root, 'resources', 'app.asar');
    const helper = path.join(root, 'recording-helper', 'WWAxisRecordingHelper.exe');
    const manifest = path.join(root, 'recording-helper', 'release.json');
    if (path.resolve(process.execPath).toLowerCase() !== parent.toLowerCase() ||
        path.resolve(process.resourcesPath || '.').toLowerCase() !== path.join(root, 'resources').toLowerCase())
      throw failure('unprotected-install');
    const fs = selectPhysicalFs();
    const protectedFiles=[parent,archive,helper,manifest];
    // Reject unsafe ancestors before any directory traversal. NativeAOT is a
    // single executable; it needs no adjacent runtime, DLLs or configuration.
    if (!protectedPaths(root, protectedFiles)) throw failure('unprotected-install');
    const helperDirectory = path.dirname(helper);
    const entries = fs.readdirSync(helperDirectory, { withFileTypes: true });
    if (!isSingleFileHelperLayout(entries)) throw failure('unprotected-runtime');
    // The release's Electron native dependencies (including Koffi) must
    // also be inside the protected tree, without writable or reparse children.
    const unpacked=path.join(root,'resources','app.asar.unpacked');
    if (!fs.existsSync(unpacked)) throw failure('unprotected-runtime');
    const directories=[unpacked];
    while (directories.length) {
      const directory=directories.pop();
      const flags=attributes(directory);
      if (flags===0xffffffff || (flags&0x400) || !(flags&0x10)) throw failure('unprotected-runtime');
      protectedFiles.push(directory);
      for (const entry of fs.readdirSync(directory,{withFileTypes:true})) {
        const item=path.join(directory,entry.name);
        const itemFlags=attributes(item);
        if (itemFlags===0xffffffff || (itemFlags&0x400)) throw failure('unprotected-runtime');
        if (itemFlags&0x10) directories.push(item);
        else protectedFiles.push(item);
        if (protectedFiles.length+directories.length>4096) throw failure('runtime-size');
      }
    }
    for (const entry of fs.readdirSync(root,{withFileTypes:true})) {
      if (/\.(?:exe|dll)$/i.test(entry.name)) protectedFiles.push(path.join(root,entry.name));
    }
    if (!protectedPaths(root, protectedFiles)) throw failure('unprotected-install');
    if (!isSafeParentLaunch(parent, process.argv, process.execArgv, process.env))
      throw failure('unsafe-parent-launch');
    // The independent release manifest is installed and verified by the trusted
    // machine installer; it is never generated from the executable at runtime.
    let stat, manifestText;
    try {
      stat = fs.statSync(manifest);
      if (!stat.isFile()) throw failure('manifest-invalid');
      if (stat.size > 4096) throw failure('manifest-size');
      manifestText = fs.readFileSync(manifest, 'utf8');
    } catch (err) {
      if (['manifest-invalid','manifest-size'].includes(err.code)) throw err;
      throw failure('manifest-read-failed');
    }
    let pins;
    try { pins = JSON.parse(manifestText); } catch { throw failure('manifest-invalid'); }
    if (!pins || pins.protocol !== 1 ||
        !['helperSha256','parentExeSha256','parentAsarSha256'].every(key => /^[a-f0-9]{64}$/.test(pins[key] || '')))
      throw failure('manifest-invalid');
    verifyPhysicalDigest(fs,parent,pins.parentExeSha256,'parent-read-failed','parent-digest-mismatch');
    verifyPhysicalDigest(fs,archive,pins.parentAsarSha256,'archive-read-failed','archive-digest-mismatch');
    // Retain a file handle with only read sharing across hash and UAC launch.
    const handle = createFile(helper, GENERIC_READ, FILE_SHARE_READ, null, OPEN_EXISTING, 0x80, 0n);
    if (!valid(handle)) throw failure('helper-lock-failed');
    try {
      let stat;
      try { stat = fs.statSync(helper); } catch { throw failure('helper-read-failed'); }
      if (!stat.isFile() || stat.size < 1 || stat.size > 256*1024*1024) throw failure('helper-size');
      verifyPhysicalDigest(fs,helper,pins.helperSha256,'helper-read-failed','helper-digest-mismatch');
      if (retainLock) return { helper, parent, root, close: () => safeClose(handle) };
      safeClose(handle);
      return { helper, parent, root };
    } catch (error) { safeClose(handle); throw error; }
  }

  // Standard user consent only: ShellExecuteExW runas of the fixed verified
  // helper. Arguments are produced/validated by the transport, never renderer input.
  function launch(install, argv) {
    const info = { cbSize: koffi.sizeof(executeInfo), fMask: 0x40 | 0x100 | 0x400,
      hwnd: 0n, lpVerb: 'runas', lpFile: install.helper, lpParameters: argv, lpDirectory: path.dirname(install.helper),
      nShow: 0, hInstApp: 0n, lpIDList: 0n, lpClass: null, hkeyClass:0n, dwHotKey:0, hIcon:0n, hProcess:0n };
    if (!execute(info)) throw failure(getError() === 1223 ? 'denied' : 'launch-failed');
    const handle = info.hProcess;
    if (!valid(handle)) throw failure('launch-unverified');
    try {
      const identity = processIdentity(handle);
      if (!identity.pid || path.resolve(identity.image).toLowerCase() !== install.helper.toLowerCase())
        throw failure('launch-unverified');
      return { handle, pid: identity.pid, created: identity.created };
    } catch (error) { safeClose(handle); throw error; }
  }

  function connect(name, peer) {
    if (!/^\\\\\.\\pipe\\WWAxisRecording-[a-f0-9]{32}$/.test(name)) throw failure('pipe-name');
    if (wait(peer.handle, 0) !== WAIT_TIMEOUT) throw failure('helper-exited');
    const handle = createFile(name, (GENERIC_READ | GENERIC_WRITE) >>> 0, 0, null, OPEN_EXISTING, 0x00110000, 0n);
    if (!valid(handle)) return null;
    const pid = Buffer.alloc(4);
    if (!getPipeServerPid(handle, pid) || pid.readUInt32LE() !== peer.pid ||
        wait(peer.handle, 0) !== WAIT_TIMEOUT) {
      safeClose(handle);
      throw failure('pipe-peer-mismatch');
    }
    let closed = false;
    return {
      read() {
        if (closed || wait(peer.handle, 0) !== WAIT_TIMEOUT) throw failure('helper-exited');
        const available = Buffer.alloc(4);
        if (!peek(handle, null, 0, null, available, null)) throw failure('pipe-disconnected');
        const bytes = available.readUInt32LE();
        if (!bytes) return null;
        if (bytes > 65536) throw failure('pipe-overflow');
        const chunk = Buffer.alloc(Math.min(bytes, 8192)), size = Buffer.alloc(4);
        if (!read(handle, chunk, chunk.length, size, null)) throw failure('pipe-disconnected');
        return chunk.subarray(0, size.readUInt32LE());
      },
      write(frame) {
        if (closed || !Buffer.isBuffer(frame) || frame.length !== 26 ||
            wait(peer.handle, 0) !== WAIT_TIMEOUT) throw failure('pipe-write');
        const size = Buffer.alloc(4);
        if (!write(handle, frame, frame.length, size, null) || size.readUInt32LE() !== frame.length)
          throw failure('pipe-write');
      },
      close() { if (!closed) { closed = true; safeClose(handle); } }
    };
  }

  return { verifyInstall, checkPathProtection:protectedPaths, processIdentity, launch, connect, closeProcess: peer => safeClose(peer?.handle) };
}

module.exports = { createWindowsApi, isSingleFileHelperLayout, isSafeParentLaunch, selectPhysicalFs, verifyPhysicalDigest };
