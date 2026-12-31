'use strict';

const path = require('node:path');
const fs = require('node:fs');
const { randomUUID } = require('node:crypto');

// One unresolved recording per desktop profile. Never replace a previous result.
function createRecordRecovery(userData, io = fs) {
  const file = path.join(userData, 'pending-recording.json');
  const staging = file + '.tmp';
  let pending = null;
  let committed = null;
  let committedKey = null;
  let bytes = null;
  let unreadable = false;
  let residue = null;
  let deferred = null;

  function identity(name) {
    const stat = io.lstatSync?.(name, { bigint: true });
    if (!stat?.isFile() || !stat.ino) return null;
    return String(stat.dev) + '/' + String(stat.ino);
  }

  function finishDeferred() {
    if (!deferred) return;
    const { dir, held, name, key } = deferred;
    if (io.existsSync(held)) {
      if (!key || identity(held) !== key || identity(name) !== key) throw Error('cleanup conflict');
      io.unlinkSync(held);
    }
    io.rmdirSync(dir);
    deferred = null;
  }

  // A shared pathname can be rebound between checking it and unlinking it.
  // Claim it first, then verify the claimed object in a private directory.
  function removeOwned(name, key, expected) {
    finishDeferred();
    if (!io.mkdtempSync) {
      // In-memory adapters do not expose file identities or directories.
      io.unlinkSync(name);
      return;
    }
    if (!key) throw Error('unknown recovery identity');
    const dir = io.mkdtempSync(path.join(userData, '.record-cleanup-'));
    const held = path.join(dir, path.basename(name));
    try {
      io.renameSync(name, held);
      try {
        if (identity(held) !== key || !Buffer.from(io.readFileSync(held)).equals(Buffer.from(expected))) {
          throw Error('recovery changed during cleanup');
        }
        io.unlinkSync(held);
      } catch (error) {
        // Restore without replacing anything that appeared at the original
        // path. If that slot is taken, preserve the claimed file in place.
        io.linkSync(held, name);
        // Do not accumulate extra links/directories during persistent errors.
        deferred = { dir, held, name, key: identity(held) };
        finishDeferred();
        throw error;
      }
    } finally {
      if (!deferred && io.existsSync(dir)) {
        try { io.rmdirSync(dir); } catch { /* Never remove a non-empty directory. */ }
      }
    }
  }

  function removeAlias() {
    if (committed !== file || !io.existsSync(staging)) return;
    const key = identity(file);
    if (key && key === committedKey && key === identity(staging) && io.readFileSync(file, 'utf8') === bytes) {
      removeOwned(staging, key, bytes);
    }
  }

  function clearPartial() {
    if (!residue) return;
    const { name, key } = residue;
    if (io.existsSync(name)) {
      if (key && key !== identity(name)) return;
      // ENOSPC can split a UTF-8 character. Compare the byte prefix.
      const partial = Buffer.from(io.readFileSync(name));
      if (!Buffer.from(bytes).subarray(0, partial.length).equals(partial)) return;
      removeOwned(name, key, partial);
    }
    residue = null;
  }

  function intact() {
    try {
      const other = committed === file ? staging : file;
      return !!committed && !io.existsSync(other) &&
        identity(committed) === committedKey && io.readFileSync(committed, 'utf8') === bytes;
    } catch { return false; }
  }

  function load() {
    try {
      const present = [file, staging].filter(p => io.existsSync(p));
      if (!present.length) return;
      if (present.length === 2) {
        const key = identity(file);
        if (!key || key !== identity(staging)) throw Error('ambiguous recovery');
      }
      committedKey = identity(present[0]);
      if (io.lstatSync && !committedKey) throw Error('not a regular recovery file');
      const raw = io.readFileSync(present[0], 'utf8');
      const value = JSON.parse(raw);
      if (typeof value?.recoveryId !== 'string' || !value.recoveryId ||
          !Number.isSafeInteger(value.sessionId) || !Array.isArray(value.team) ||
          !Array.isArray(value.steps) || !value.steps.length) throw Error('invalid recovery');
      // A complete staging file after interruption is recoverable in place.
      committed = present[0];
      bytes = raw;
      pending = value;
      try { removeAlias(); } catch { /* Retry before quit. */ }
    } catch {
      unreadable = true;
    }
  }
  load();

  function persist() {
    if (!pending) return true;
    try { finishDeferred(); } catch { return false; }
    if (committed) {
      try { removeAlias(); } catch { return false; }
      return intact();
    }
    // 同卷硬链接原子发布且不替换目标。简化文件系统仅使用独占创建。
    const source = typeof io.linkSync === 'function' ? staging : file;
    try {
      clearPartial();
      if (io.existsSync(file) || io.existsSync(staging)) return false;
      bytes = JSON.stringify(pending);
      const fd = io.openSync(source, 'wx', 0o600);
      try {
        const stat = io.fstatSync?.(fd, { bigint: true });
        residue = { name: source, key: stat?.ino ? String(stat.dev) + '/' + String(stat.ino) : null };
        io.writeFileSync(fd, bytes, 'utf8');
        io.fsyncSync(fd);
      } finally { io.closeSync(fd); }
      if (residue.key && identity(source) !== residue.key) throw Error('staging changed');
      if (io.readFileSync(source, 'utf8') !== bytes) throw Error('incomplete write');
      if (source === staging) {
        io.linkSync(staging, file);
      }
      committed = file;
      committedKey = residue.key;
      residue = null;
      removeAlias();
      return intact();
    } catch {
      try { clearPartial(); } catch { /* Retry only our own partial file. */ }
      return false;
    }
  }

  function peek() {
    if (unreadable) return { unreadable: true };
    return pending && { ...pending, persisted: intact() };
  }

  function capture(result, target) {
    if (pending || unreadable) throw Error('已有未处理的录制结果');
    pending = { recoveryId: randomUUID(), sessionId: result.sessionId,
      created: Date.now(), target, team: result.team, steps: result.steps };
    persist();
    return { ...result, ...peek() };
  }

  function resolve(id, action) {
    if (!pending || pending.recoveryId !== id ||
        !['saved', 'exported', 'discard'].includes(action)) return false;
    try {
      finishDeferred();
      clearPartial();
      removeAlias();
      if (committed && intact()) removeOwned(committed, committedKey, bytes);
      else if (committed && action === 'saved') return false;
      // An explicit export/discard settles memory only. Preserve foreign bytes
      // and block new captures while an unidentified file occupies the slot.
      unreadable = io.existsSync(file) || io.existsSync(staging);
    } catch { return false; }
    pending = null;
    residue = null;
    committed = null;
    committedKey = null;
    bytes = null;
    return true;
  }

  return { capture, peek, persist, resolve, busy: () => unreadable || !!pending };
}

module.exports = { createRecordRecovery };
