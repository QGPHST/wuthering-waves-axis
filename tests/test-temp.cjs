'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');

const project = path.resolve(__dirname, '..');
const ttl = 72 * 3600 * 1000;
const owner = 'wwaxis-tests-v1';
const marker = 'owner.json';
const defaultReport = message => console.warn('[test-temp] ' + message);

function regularDirectory(dir) {
  const st = fs.lstatSync(dir);
  return st.isDirectory() && !st.isSymbolicLink();
}

function active(pid) {
  try { process.kill(pid, 0); return true; }
  catch (err) { return err.code !== 'ESRCH'; }
}

function* files(dir) {
  for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, item.name);
    if (item.isSymbolicLink()) throw Error('拒绝链接 ' + file);
    if (item.isDirectory()) yield* files(file);
    else if (item.isFile()) yield file;
  }
}

function createPool(base = os.tmpdir(), evidence = path.join(project, 'dist', 'test-failures'), report = defaultReport) {
  const root = path.join(fs.realpathSync(base), owner);
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  if (!regularDirectory(root)) throw Error('测试根目录不安全');
  function inspect(dir) {
    const name = path.basename(dir);
    if (path.dirname(dir) !== root || !/^run-[a-z0-9]{6}$/i.test(name) ||
        !regularDirectory(root) || !regularDirectory(dir)) return;
    const file = path.join(dir, marker);
    if (!fs.lstatSync(file, { throwIfNoEntry: false })?.isFile()) return;
    const meta = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (meta.owner !== owner || meta.name !== name || !Number.isSafeInteger(meta.pid) ||
        meta.pid < 1 || ('child' in meta && (!Number.isSafeInteger(meta.child) || meta.child < 1)) || !Number.isFinite(meta.started) || meta.started <= 0) return;
    return meta;
  }

  function remove(dir) {
    if (!inspect(dir)) throw Error('拒绝清理未登记目录');
    // 不跟随目录链接。先清内容，最后移除标记，文件被占用时下次仍能识别。
    for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
      if (item.name === marker) continue;
      const file = path.join(dir, item.name);
      if (item.isSymbolicLink()) fs.unlinkSync(file);
      else fs.rmSync(file, { recursive: true, force: true, maxRetries: 4, retryDelay: 120 });
    }
    fs.unlinkSync(path.join(dir, marker));
    fs.rmdirSync(dir);
  }

  function sweep(now = Date.now()) {
    let count = 0;
    for (const name of fs.readdirSync(root)) {
      const dir = path.join(root, name);
      try {
        const meta = inspect(dir);
        if (!meta || now - meta.started <= ttl || active(meta.pid) ||
            (meta.child && active(meta.child))) continue;
        // 对中断的长测，最后一次写入之后也留足 72 小时。
        if (now - fs.statSync(dir).mtimeMs <= ttl) continue;
        let recent = false;
        for (const file of files(dir)) {
          if (now - fs.statSync(file).mtimeMs <= ttl) { recent = true; break; }
        }
        if (recent) continue;
        remove(dir);
        count++;
      } catch (err) { report('跳过 ' + name + ' ' + err.message); }
    }
    return count;
  }

  function begin(label) {
    const dir = fs.mkdtempSync(path.join(root, 'run-'));
    const name = path.basename(dir);
    const meta = { owner, name, pid: process.pid, started: Date.now(), label };
    const save = () => fs.writeFileSync(path.join(dir, marker), JSON.stringify(meta));
    save();
    const work = path.join(dir, 'tmp');
    fs.mkdirSync(work);
    return { dir, work, meta, attach(pid) { meta.child = pid; save(); } };
  }

  function finish(job, code) {
    const meta = inspect(job.dir);
    if (!meta || meta.pid !== process.pid || meta.started !== job.meta.started) throw Error('测试目录登记不匹配');
    if (code !== 0) {
      const folder = path.join(evidence, meta.started + '-' + meta.name);
      fs.mkdirSync(folder, { recursive: true });
      fs.writeFileSync(path.join(folder, 'result.json'), JSON.stringify({ ...meta, code }, null, 2));
      for (const file of files(job.dir)) {
        const rel = path.relative(job.dir, file);
        if (rel !== 'output.log' && !/\.(png|jpe?g|webp|log)$|screenshots\.json$/i.test(file)) continue;
        if (/(^|[\\/])(Cache|Code Cache|GPUCache|Network|Local Storage|Session Storage|IndexedDB)([\\/]|$)/i.test(rel)) continue;
        const dest = path.join(folder, rel);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.copyFileSync(file, dest);
      }
      report('失败证据 ' + folder);
    }
    remove(job.dir);
  }
  return { root, begin, finish, sweep, report };
}

let shared;
async function run(command, args, label, pool) {
  if (!pool && !shared) {
    shared = createPool();
    const count = shared.sweep();
    if (count) shared.report('清理过期测试目录 ' + count);
  }
  pool ||= shared;
  const { report } = pool;
  const job = pool.begin(label || args[0]);
  const env = { ...process.env, TEMP: job.work, TMP: job.work, TMPDIR: job.work };
  delete env.ELECTRON_RUN_AS_NODE;
  // Electron 若在最后一个窗口关闭时提前退出，退出码可能为 0。S4 还须完成全部截图。
  const requireCompletion = path.resolve(project, args[0]) === path.join(__dirname, 's4-cloud-share', 'run.test.js');
  const completion = path.join(job.work, 's4-complete');
  if (requireCompletion) env.WWAXIS_S4_COMPLETION = '1';
  const log = fs.openSync(path.join(job.dir, 'output.log'), 'wx');
  let logFailed = false;
  function write(chunk) {
    if (logFailed) return;
    try { fs.writeSync(log, chunk); }
    catch (err) { logFailed = true; report('日志写入失败 ' + err.message); }
  }
  if (command !== process.execPath && args[0].endsWith('.test.js')) {
    args = [path.join(__dirname, 'electron-test.cjs'), ...args];
  }
  let code = 1;
  try {
    code = await new Promise((resolve, reject) => {
      const child = spawn(command, args, { cwd: project, env, stdio: ['inherit', 'pipe', 'pipe'] });
      if (child.pid) {
        try { job.attach(child.pid); }
        catch (err) { report('无法记录子进程 ' + err.message); }
      }
      for (const key of ['stdout', 'stderr']) {
        child[key].on('data', write);
        child[key].pipe(process[key], { end: false });
      }
      child.once('error', reject);
      child.once('close', (status, signal) => {
        if (signal || status !== 0) {
          const reason = signal ? 'signal ' + signal : 'exit ' + status;
          const message = (label || args[0]) + ' ' + reason;
          write(message + '\n');
          report(message);
        }
        if (requireCompletion && status === 0 && !fs.existsSync(completion)) {
          const msg = 'S4 未完成全部检查和截图，按失败处理';
          write(msg + '\n');
          report(msg);
          resolve(1);
          return;
        }
        resolve(status ?? 1);
      });
    });
  } catch (err) {
    write(err.stack + '\n');
    console.error(err.message);
  } finally {
    fs.closeSync(log);
    try { pool.finish(job, code); }
    catch (err) { report('保留临时目录 ' + job.dir + ' ' + err.message); }
  }
  return code;
}

module.exports = { createPool, run };
if (require.main === module) {
  const [mode, file, ...args] = process.argv.slice(2);
  if (mode === 'clean') console.log('已清理过期测试目录 ' + createPool().sweep());
  else {
    if (!file || !['node', 'electron'].includes(mode)) throw Error('需要 node 或 electron 和测试路径');
    const electron = mode === 'electron';
    run(electron ? require('electron') : process.execPath, [file, ...args], file)
      .then(code => { process.exitCode = code; });
  }
}
