'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.resolve(__dirname, '../../js/browser-file.js'), 'utf8');

function setup() {
  const files = new Map();
  const timers = [];
  const links = new Set();
  const clicks = [];
  const context = {
    Blob,
    URL: {
      createObjectURL(blob) {
        const url = 'blob:test-' + files.size;
        files.set(url, blob);
        return url;
      },
      revokeObjectURL(url) { assert.ok(files.delete(url)); }
    },
    setTimeout(fn, delay) { timers.push({ fn, delay }); },
    document: {
      body: { appendChild(link) { links.add(link); } },
      createElement(tag) {
        assert.equal(tag, 'a');
        return {
          click() {
            assert.ok(links.has(this));
            clicks.push([this.download, files.get(this.href)]);
          },
          remove() { links.delete(this); }
        };
      }
    }
  };
  const api = vm.runInNewContext(source + '\nBrowserFile', context);
  return { api, context, files, timers, links, clicks };
}

test('JSON、纯文本和 PNG 保留内容与文件名，独立延迟释放 URL', async () => {
  const { api, files, timers, links, clicks } = setup();
  const png = new Blob([Uint8Array.of(137, 80, 78, 71)], { type: 'image/png' });
  assert.equal(api.downloadText('{"轴":1}', '队伍.wwteam'), true);
  api.downloadText('轴\n练习', '练习.txt', 'text/plain;charset=utf-8');
  api.download(png, '图片.png');
  assert.equal(links.size, 0);
  assert.deepEqual(clicks.map(([name]) => name), ['队伍.wwteam', '练习.txt', '图片.png']);
  assert.equal(clicks[0][1].type, 'application/json;charset=utf-8');
  assert.equal(await clicks[0][1].text(), '{"轴":1}');
  assert.equal(clicks[1][1].type, 'text/plain;charset=utf-8');
  assert.equal(await clicks[1][1].text(), '轴\n练习');
  assert.equal(clicks[2][1], png);
  assert.equal(files.size, 3);
  assert.deepEqual(timers.map(t => t.delay), [1000, 1000, 1000]);
  for (const timer of timers) timer.fn();
  assert.equal(files.size, 0);
});

for (const phase of ['createElement', 'click']) {
  test(phase + ' 失败时继续向调用方报错并回收临时资源', () => {
    const { api, context, links, timers, files } = setup();
    const fail = () => { throw new Error('导出失败'); };
    const create = context.document.createElement;
    context.document.createElement = phase === 'click' ? tag => ({ ...create(tag), click: fail }) : fail;
    assert.throws(() => api.downloadText('内容', '导出.json'), /导出失败/);
    assert.equal(links.size, 0);
    timers[0].fn();
    assert.equal(files.size, 0);
  });
}

test('优先调用 text()，同步和异步异常均传给调用方', async () => {
  const { api } = setup();
  assert.equal(await api.readText(new Blob(['中文'])), '中文');
  await assert.rejects(api.readText({ text() { throw new Error('同步异常'); } }), /同步异常/);
  await assert.rejects(api.readText({ async text() { throw new Error('异步异常'); } }), /异步异常/);
});

test('旧浏览器通过 FileReader 读取中文、空文件并处理失败和中止', async () => {
  const { api, context } = setup();
  context.FileReader = class {
    readAsText(file) {
      this.result = file.content;
      this[file.event]();
    }
  };
  assert.equal(await api.readText({ event: 'onload', content: '双段轴' }), '双段轴');
  assert.equal(await api.readText({ event: 'onload', content: '' }), '');
  for (const event of ['onerror', 'onabort']) {
    await assert.rejects(api.readText({ event }), /文件读取失败/);
  }
});
