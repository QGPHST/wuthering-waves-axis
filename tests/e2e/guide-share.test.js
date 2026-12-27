'use strict';
const { app, BrowserWindow, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wwaxis-guide-'));
app.setPath('userData', tmp);
process.env.WW_AXIS_DATA_DIR = path.join(tmp, 'data');
const guide = require('../../desktop/guide-window');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
let count = 0;
function check(value, label) {
  assert.ok(value, label);
  count++;
  console.log('  ✓ ' + label);
}
async function ready(win, selector) {
  for (let i = 0; i < 120; i++) {
    if (!win.webContents.isLoading() && await win.webContents.executeJavaScript(
      '!!document.querySelector(' + JSON.stringify(selector) + ')')) return;
    await wait(50);
  }
  throw Error(selector);
}
async function run() {
  const main = new BrowserWindow({ show: false, width: 1180, height: 760, webPreferences: { sandbox: true } });
  const js = code => main.webContents.executeJavaScript(code);
  const load = async () => {
    await main.loadFile(path.join(root, 'index.html'));
    await ready(main, '.char-item');
  };
  await load();
  check(await js("document.querySelectorAll('.firstrun-steps li').length === 4 && document.querySelector('.firstrun-safety').textContent.includes('手柄')"), '首次使用四步与只读说明');
  const version = require('../../package.json').version;
  check(await js("document.querySelector('meta[name=wwaxis-version]').content") === version, '静态版本与应用一致');
  const banner = () => js("AppGuide.syncStarBanner().then(()=>document.querySelector('#star-banner').hidden)");
  check(!await banner(), '静态页初次显示 Star');
  await js("document.querySelector('#star-close').click()");
  await ready(main, '#modal-firstrun.on');
  check(await js("!localStorage.getItem('wwaxis-first-run-v1')"), '全新配置仍显示首次使用');
  await js("document.querySelector('#firstrun-start').click()");
  check(await js("localStorage.getItem('wwaxis-first-run-v1') === '1'"), '确认引导后保存完成标记');
  await wait(700);
  check(await banner(), '延迟后仍保持关闭');
  await load();
  await wait(600);
  check(await js("!document.querySelector('#modal-firstrun.on')"), '确认后重启不重复弹引导');
  check(await banner(), '同版本刷新保留关闭状态');
  await js("localStorage.setItem('wwaxis_star_dismissed_version','0.0.1')");
  check(!await banner(), '版本变化重新显示');
  const imported = await js(`(async () => {
    document.querySelector('#firstrun-start').click();
    setIconStyle('action');
    const data = Share.decodeAxis(Share.encodeAxis({
      team:['zani','sanhua','shorekeeper'], iconStyle:'game', startupSteps:[],
      loopSteps:[{type:'skill',charId:'zani',action:'normal',variant:'enhanced-normal1'}]
    }));
    return await AppAxisIO.applyImportedData(data) && getIconStyle()==='game' &&
      Timeline.getSteps()[0].variant==='enhanced-normal1';
  })()`);
  check(imported, '分享导入同步图标风格并保留形态');
  const opened = [];
  shell.openExternal = async url => { opened.push(url); };
  const win = guide.open({ bg: '#121212' });
  await ready(win, '#toc a');
  const doc = code => win.webContents.executeJavaScript(code);
  check(guide.open() === win, '使用文档窗口单例');
  check(await doc("typeof require==='undefined' && !window.wwDesktop && document.documentElement.dataset.theme==='dark'"), '深色主题和隔离页面');
  check(await doc("document.querySelectorAll('#toc a').length === 12 && document.querySelectorAll('.doc-section').length === 12"), '完整目录与章节');
  check(await doc(`(() => {
    const input=document.querySelector('#search');
    input.value='手柄';
    input.dispatchEvent(new Event('input'));
    const hits=document.querySelectorAll('.doc-section.match').length;
    input.focus();
    input.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
    return hits>0 && hits<12 && input.value==='';
  })()`), '检索及 Esc 清空');
  await doc("window.open('https://github.com/QGPHST/wuthering-waves-axis-other','_blank');true");
  await doc("document.querySelector('a[target=_blank]').click()");
  await wait(250);
  check(opened.length===1 && opened[0]===guide.STAR_URL, '仅允许项目仓库链接');
  console.log('使用文档与分享显示: ' + count + ' 项 · 通过 ' + count + ' · 失败 0');
}
setTimeout(() => app.exit(1), 30000).unref();
app.whenReady().then(run).then(() => app.exit(0), e => { console.error(e); app.exit(1); });
