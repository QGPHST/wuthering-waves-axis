'use strict';
// Deterministic WWAXPAY1 resource encoder. No archive executable or ambient
// extraction tool is needed at runtime; each file is bounded and create-new.
const fs = require('node:fs');
const path = require('node:path');
const MAX_BYTES = 0x60000000;
const MAX_COUNT = 100000;
const [input, output, extra] = process.argv.slice(2);
if (!input || !output || extra) throw Error('usage: pack-trusted-payload.cjs <app-directory> <output-bin>');
const inputPath = path.resolve(input), outputPath = path.resolve(output);
if (!fs.lstatSync(inputPath).isDirectory() || fs.lstatSync(inputPath).isSymbolicLink())
  throw Error('expected real input directory');
// Compare the physical input root and existing output parent, not a lexical
// path alias. On Windows a different-volume relative result is absolute, not
// a path beginning with "..". Keep the same-tree rejection and create-new fd.
const root = fs.realpathSync.native(inputPath);
const outputParent = fs.realpathSync.native(path.dirname(outputPath));
if (!fs.lstatSync(outputParent).isDirectory()) throw Error('expected real output parent directory');
const dest = path.join(outputParent, path.basename(outputPath));
const relToInput = path.relative(root, dest);
const outsideInput = path.isAbsolute(relToInput) || relToInput === '..' ||
  relToInput.startsWith('..' + path.sep);
if (!relToInput || !outsideInput) throw Error('output must be outside input tree');
const files = [];
const nodes = new Map();
function validateComponent(name) {
  if (!name || name === '.' || name === '..' || name.length > 255 ||
      /[<>:"\\|?*~\x00-\x1f\x7f]/.test(name) || /[ .]$/.test(name) ||
      /^(?:CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|COM[0-9¹²³]|LPT[0-9¹²³])(?:\.|$)/i.test(name))
    throw Error('invalid embedded payload component');
}
function walk(dir, prefix = '') {
  for (const item of fs.readdirSync(dir).sort()) {
    validateComponent(item);
    const rel = prefix + item;
    const fio = path.join(dir,item);
    const st = fs.lstatSync(fio);
    const key = rel.toUpperCase();
    if (nodes.has(key)) throw Error('colliding embedded payload entry');
    nodes.set(key,rel);
    if (st.isSymbolicLink()) throw Error('links are not embedded');
    if (st.isDirectory()) { walk(fio, rel+'/'); continue; }
    if (!st.isFile() || !Number.isSafeInteger(st.size) || st.size < 0)
      throw Error('unsupported embedded payload entry');
    const p = Buffer.from(rel,'utf8');
    if (p.length > 2048 || p.toString('utf8') !== rel) throw Error('invalid payload path encoding');
    files.push({ fio, p, size: st.size });
  }
}
walk(root);
if (!files.length || files.length > MAX_COUNT) throw Error('invalid embedded payload count');
let bytes = 12;
for (const f of files) {
  bytes += 12 + f.p.length + f.size;
  if (bytes > MAX_BYTES) throw Error('embedded payload too large');
}
const fd = fs.openSync(dest,'wx');
const block = Buffer.allocUnsafe(1024*1024);
function write(b) {
  for (let i=0;i<b.length;) {
    const n = fs.writeSync(fd,b,i,b.length-i);
    if (n <= 0) throw Error('payload write failed');
    i += n;
  }
}
try {
  const head = Buffer.alloc(12);
  head.write('WWAXPAY1','ascii');
  head.writeUInt32LE(files.length,8);
  write(head);
  for (const f of files) {
    const sub = Buffer.alloc(12);
    sub.writeUInt32LE(f.p.length);
    sub.writeBigUInt64LE(BigInt(f.size),4);
    write(sub); write(f.p);
    const read = fs.openSync(f.fio,'r');
    try {
      if (!fs.fstatSync(read).isFile() || fs.fstatSync(read).size !== f.size) throw Error('payload source changed');
      let remaining = f.size;
      while (remaining) {
        const n = fs.readSync(read,block,0,Math.min(block.length,remaining),null);
        if (!n) throw Error('truncated payload input');
        write(block.subarray(0,n)); remaining -= n;
      }
      if (fs.readSync(read,block,0,1,null) !== 0) throw Error('payload source expanded');
    } finally { fs.closeSync(read); }
  }
  if (fs.fstatSync(fd).size !== bytes) throw Error('payload size mismatch');
} finally { fs.closeSync(fd); }
console.log('embedded payload:', files.length, 'files,', bytes, 'bytes');
