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
  const profile = await js(`(() => {
    AppShell.showPage('about');
    const open = window.open;
    let args;
    try {
      window.open = (...values) => { args = values; };
      const button = document.getElementById('bilibili-open');
      if (button.offsetWidth) button.click();
      return args;
    } finally { window.open = open; }
  })()`);
  check(profile?.[0] === 'https://space.bilibili.com/442026030' && profile[1] === '_blank' &&
    profile[2] === 'noopener,noreferrer', '关闭 Star 后仍可在浏览器独立打开 B 站主页');
  await js("AppShell.showPage('editor')");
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
  const handoff = await js(`(async () => {
    const q = selector => document.querySelector(selector);
    const before = JSON.stringify(Timeline.getSteps());
    q('#btn-export-menu').click();
    q('[data-export=skydive]').click();
    const preview = q('#skydive-plan');
    const original = preview.value;
    const task = q('#skydive-task');
    task.value = 'daily';
    task.dispatchEvent(new Event('change'));
    const strategy = q('#skydive-strategy');
    const finish = q('#skydive-finisher');
    strategy.value = 'strict';
    strategy.dispatchEvent(new Event('change'));
    const strict = preview.value;
    strategy.value = 'fast';
    strategy.dispatchEvent(new Event('change'));
    finish.click();
    const daily = preview.value;
    let clipboard = '', saved = '';
    const oldClick = HTMLAnchorElement.prototype.click;
    const oldClip = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    const oldUrl = URL.createObjectURL;
    try {
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
        writeText: async value => { clipboard = value; }
      } });
      HTMLAnchorElement.prototype.click = () => {};
      URL.createObjectURL = blob => { saved = blob.text(); return 'blob:mock'; };
      q('#skydive-copy').click();
      q('#skydive-save').click();
      saved = await saved;
      navigator.clipboard.writeText = async () => { throw Error('denied'); };
      q('#skydive-copy').click();
      await Promise.resolve();
    } finally {
      HTMLAnchorElement.prototype.click = oldClick;
      if (oldClip) Object.defineProperty(navigator, 'clipboard', oldClip);
      else delete navigator.clipboard;
      URL.createObjectURL = oldUrl;
    }
    const fallback = preview.selectionEnd === daily.length && preview.selectionStart === 0;
    q('#modal-skydive .modal-close').click();
    q('[data-export=skydive]').click();
    const reset = !finish.checked && strategy.value === 'flexible' && task.value === 'battle' &&
      preview.value === original;
    q('#modal-skydive .modal-close').click();
    return { original, strict, daily, reset, fallback, copied: clipboard === daily, saved: saved === daily,
      closed: !q('#modal-skydive.on'), unchanged: JSON.stringify(Timeline.getSteps()) === before };
  })()`);
  check(handoff.original.includes('当前一场战斗') && handoff.original.includes('强化普攻') &&
    handoff.original.includes('LMB'), '文件菜单打开当前战斗，保留赞妮技能形态与实际按键');
  check(handoff.daily.includes('一项日常委托') && handoff.daily.endsWith('【计划结束】'), '日常委托范围与结束标记');
  check(handoff.original.includes('灵活执行') && handoff.original.includes('未授权处决') &&
    handoff.strict.includes('严格执行') && handoff.strict.includes('一项日常委托'), '默认灵活，切到严格保留任务范围');
  check(handoff.daily.includes('快速执行') && handoff.daily.includes('敌方亮圈') &&
    !handoff.daily.includes('未授权处决') && handoff.reset, '处决仅授权本次，重新打开恢复默认值');
  check(handoff.copied && handoff.saved && handoff.fallback, '复制、文本保存一致且剪贴板拒绝后可手动复制');
  check(handoff.closed && handoff.unchanged, '关闭交接不改动编辑内容');
  const plans = await js(`(() => {
    const data = {
      team: ['aemeath', '', 'zani'], settings: { characterModes: { aemeath: 'fusion' } },
      name: 'UNTRUSTED', variables: { ready: false },
      startupSteps: [
        { type: 'note', text: 'UNTRUSTED', setVar: { name: 'ready', value: true } },
        { type: 'switch', to: 'zani' }
      ],
      loopSteps: [
        { type: 'skill', charId: 'zani', action: 'heavy', holdMs: 510, duration: 0.7,
          input: 'Ctrl+KeyE', hint: 'UNTRUSTED', condition: { var: 'ready', op: 'truthy' },
          setVar: { name: 'ready', value: false } },
        { type: 'skill', charId: 'zani', action: 'dodge' }
      ]
    };
    const build = options => Skydive.build(AxisFile.create({ ...data, ...options }), false, 300);
    const failed = spec => { try { build(spec); return false; } catch { return true; } };
    return { text: build({}), once: build({ loop: false }), fixed: build({loopCount: 5}),
      missing: failed({team: ['missing-pack']}), empty: failed({startupSteps: [], loopSteps: []}),
      long: build({loopSteps: Array(200).fill(data.loopSteps[1])}) };
  })()`);
  check(plans.text.includes('聚爆') && plans.text.includes('3号 赞妮 | 3'), '模态和空槽后的切人键');
  check(!plans.text.includes('UNTRUSTED') && plans.text.includes('暂停'), '不引入轴名或自由文本指令');
  check(plans.text.includes('Ctrl+E 长按至少 510ms | 700ms') && plans.text.includes('Shift / RMB'), '区分组合、备选键、长按与耗时');
  check(plans.text.includes('2–3') && plans.text.split('Ctrl+E').length === 2 &&
    plans.fixed.includes('2–5') && !plans.once.includes('第 2'), '跨段变量、轮次条件和无限循环上限');
  check(plans.missing && plans.empty && plans.long.includes('200.'), '拒绝缺包与空计划，200 步不截断');
  const grouped = await js(`(() => {
    const hit = { type:'skill', charId:'zani', action:'normal', duration:0.2 };
    const series = [hit, hit, hit, hit, hit, hit, hit];
    function make(steps, strategy) {
      const axis = AxisFile.create({ team:['zani','sanhua'], startupSteps:steps, loopSteps:[hit] });
      const frozen = JSON.stringify(axis);
      const text = Skydive.build(axis, false, 300, null, {strategy});
      if (JSON.stringify(axis) !== frozen) throw Error('mutated snapshot');
      return text;
    }
    const boundary = [
      {...hit,charId:'sanhua'}, {...hit,variant:'enhanced-normal1'}, {...hit,duration:0.4},
      {...hit,input:'KeyJ'}, {...hit,holdMs:300}, {...hit,hint:'UNTRUSTED'}, {...hit,anchor:'test'},
      {...hit,setVar:{name:'ok',value:true}}, {...hit,condition:{var:'off',op:'truthy'}},
      {type:'note',advance:'manual'}, {type:'switch',to:'sanhua'}, {...hit,action:'heavy'}
    ];
    return { blocked: boundary.map(mid => !make([hit,mid,hit],'fast').includes(' ×2') &&
        !make([hit,mid,hit],'fast').includes(' ×3')),
      strict:make(series,'strict'), flexible:make(series,'flexible'), fast:make(series,'fast'),
      long:make(Array(200).fill(hit),'fast') };
  })()`);
  check(!grouped.strict.includes(' ×2') && grouped.strict.includes('7. 1号') &&
    grouped.strict.includes('立即停止并询问'), '严格执行保留单步及状态不符时暂停');
  check(grouped.flexible.includes('1–2.') && grouped.flexible.includes('每次 200ms） | 400ms') &&
    grouped.flexible.includes('5–6.') && grouped.flexible.includes('7. 1号'), '灵活模式两次一组，保留各步耗时与尾步');
  check(grouped.fast.includes('1–3.') && grouped.fast.includes('4–6.') &&
    grouped.fast.includes('每次 200ms） | 600ms') && grouped.fast.includes('7. 1号') &&
    grouped.long.includes('199–200.'), '快速模式三次一组，段落和 200 步末尾均正确');
  check(grouped.blocked.every(Boolean), '角色、形态、耗时、按键、长按、批注、锚点、变量、跳步、手动暂停、切人和重击阻断分组');
  check([grouped.flexible, grouped.fast].every(t => ['低血量','重试一次','不盲补','共鸣解放未就绪','0/1','最终结算','轮次用尽'].every(s => t.includes(s))),
    '灵活和快速均保留异常处理、后续波次和结束条件');
  check([grouped.strict, grouped.flexible, grouped.fast].every(t => t.includes('失焦') && t.includes('不重置轮次') &&
    t.includes('不要购买、消耗结晶波片、复活、领奖、重开')), '三种策略都保留任务边界');
  const opened = [];
  shell.openExternal = async url => { opened.push(url); };
  const win = guide.open({ bg: '#121212' });
  await ready(win, '#toc a');
  const doc = code => win.webContents.executeJavaScript(code);
  check(guide.open() === win, '使用文档窗口单例');
  check(await doc("typeof require==='undefined' && !window.wwDesktop && document.documentElement.dataset.theme==='dark'"), '深色主题和隔离页面');
  check(await doc("document.querySelectorAll('#toc .toc-group > a').length === 12 && document.querySelectorAll('.doc-section').length === 12"), '完整目录与章节');
  check(await doc(`Array.from(document.querySelectorAll('.doc-section')).every(section=>{
    const headings=Array.from(section.querySelectorAll('h3'));
    const group=document.querySelector('#toc a[href="#'+section.id+'"]').parentElement;
    const children=Array.from(group.querySelectorAll('.toc-children a'));
    return !!group.querySelector('button')===!!headings.length && children.length===headings.length &&
      children.every((a,i)=>document.getElementById(a.hash.slice(1))===headings[i] && a.textContent===headings[i].textContent.trim());
  })`), '各章子标题、顺序与锚点对应，无小节的章节不显示箭头');
  await doc("document.querySelector('#toc a[href=\"#overlay\"]').click()");
  await ready(win, '#toc-overlay:not([hidden])');
  await doc("document.querySelectorAll('#toc-overlay a')[1].click()");
  await ready(win, '#toc-overlay a[aria-current]');
  check(await doc("document.querySelector('#toc-overlay a[aria-current]').textContent==='三种布局' && Math.abs(document.querySelector('#overlay h3:nth-of-type(2)').getBoundingClientRect().top-20)<2"), '跳转并突出悬浮窗的三种布局');
  await doc("document.querySelector('[aria-controls=toc-overlay]').click();window.scrollBy(0,10)");
  await wait(80);
  check(await doc("document.querySelector('#toc-overlay').hidden && document.querySelector('[aria-controls=toc-overlay]').getAttribute('aria-expanded')==='false'"), '手动折叠后同章滚动保持收起');
  await doc("document.querySelector('[aria-controls=toc-overlay]').click();document.querySelector('#overlay h3:last-of-type').scrollIntoView()");
  await wait(120);
  check(await doc("document.querySelector('#toc-overlay a[aria-current]')?.textContent==='播放'"), '滚动正文同步子目录高亮');
  check(await doc(`(() => {
    const input=document.querySelector('#search');
    input.value='手柄';
    input.dispatchEvent(new Event('input'));
    const hits=document.querySelectorAll('.doc-section.match').length;
    const listed=document.querySelectorAll('#toc .toc-group:not([hidden])').length;
    input.focus();
    input.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
    return hits>0 && hits<12 && hits===listed && input.value==='' && !document.querySelector('#toc .toc-group[hidden]');
  })()`), '检索及 Esc 清空');
  await doc("window.open('https://github.com/QGPHST/wuthering-waves-axis-other','_blank');true");
  await doc("document.querySelector('a[target=_blank]').click()");
  await wait(250);
  check(opened.length===1 && opened[0]===guide.STAR_URL, '仅允许项目仓库链接');
  console.log('使用文档与分享显示: ' + count + ' 项 · 通过 ' + count + ' · 失败 0');
}
setTimeout(() => app.exit(1), 30000).unref();
app.whenReady().then(run).then(() => app.exit(0), e => { console.error(e); app.exit(1); });
