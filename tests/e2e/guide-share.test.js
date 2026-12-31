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
// 条件等待：只等待真实布局完成，超时仍失败，不用固定延时掩盖时序问题。
async function waitForLayout(label, probe, timeout = 5000) {
  const started = Date.now();
  let last = null;
  while (Date.now() - started < timeout) {
    last = await probe();
    if (last) return last;
    await wait(50);
  }
  throw new Error('等待布局更新超时（' + timeout + 'ms）: ' + label + ' · 最后状态: ' + JSON.stringify(last));
}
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
  const overlayJump = await doc(`(() => {
    const head = document.querySelector('.doc-head').getBoundingClientRect();
    const heading = document.querySelector('#overlay h3:nth-of-type(2)').getBoundingClientRect();
    return {
      active: document.querySelector('#toc-overlay a[aria-current]')?.textContent,
      highlighted: document.querySelectorAll('#toc a[aria-current]').length === 1,
      gap: heading.top - head.bottom,
      visible: heading.top >= head.bottom && heading.bottom <= window.innerHeight
    };
  })()`);
  check(overlayJump.active === '三种布局' && overlayJump.highlighted &&
    Math.abs(overlayJump.gap - 20) < 2 && overlayJump.visible, '跳转并突出悬浮窗的三种布局');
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
  /* ---------- 边界回归：吸顶标题栏与滚动定位 ---------- */
  const viewState = () => doc(`(() => {
    const head = document.querySelector('.doc-head').getBoundingClientRect();
    return {
      innerWidth: window.innerWidth,
      headTop: head.top,
      headHeight: head.height,
      scrollY: window.scrollY,
      scrollPaddingTop: parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop),
      headOffsetHeight: head.height ? document.querySelector('.doc-head').offsetHeight : 0,
      inlineScrollPadding: document.documentElement.style.scrollPaddingTop,
      observerCount: window.__guideHeadResize ? window.__guideHeadResize.count : 0,
      observerHeight: window.__guideHeadResize ? window.__guideHeadResize.height : 0
    };
  })()`);
  const targetState = selector => doc(`(() => {
    const head = document.querySelector('.doc-head').getBoundingClientRect();
    const target = document.querySelector(${JSON.stringify(selector)});
    const box = target.getBoundingClientRect();
    const hit = document.elementFromPoint(box.left + Math.min(120, box.width / 2), box.top + Math.min(box.height / 2, 10));
    const current = document.querySelectorAll('#toc a[aria-current]');
    return {
      scrollY: window.scrollY,
      maxScroll: document.documentElement.scrollHeight - window.innerHeight,
      innerHeight: window.innerHeight,
      headTop: head.top,
      headBottom: head.bottom,
      top: box.top,
      bottom: box.bottom,
      gap: box.top - head.bottom,
      active: current[0]?.textContent?.trim() || '',
      activeCount: current.length,
      uncovered: !!hit && (hit === target || target.contains(hit) || hit.contains(target))
    };
  })()`);
  const settleScroll = async () => {
    let last = await doc('window.scrollY');
    for (let i = 0; i < 60; i++) {
      await wait(60);
      const now = await doc('window.scrollY');
      if (Math.abs(now - last) < 0.5) return now;
      last = now;
    }
    return last;
  };
  const wide = await viewState();
  // 测试侧 ResizeObserver 仅用于确认窄窗布局变化真的触发了观察回调；不参与产品布局。
  await doc(`(() => {
    window.__guideHeadResize = { count: 0, height: 0, width: 0 };
    if (typeof ResizeObserver !== 'function') return false;
    const observer = new ResizeObserver(entries => {
      const rect = entries[0].contentRect;
      window.__guideHeadResize = { count: window.__guideHeadResize.count + 1, height: rect.height, width: rect.width };
    });
    observer.observe(document.querySelector('.doc-head'));
    window.__guideHeadResizeObserver = observer;
    return true;
  })()`);
  const observerBase = await waitForLayout('测试用 ResizeObserver 初始化', async () => {
    const value = await doc('window.__guideHeadResize ? window.__guideHeadResize.count : 0');
    return value > 0 ? value : null;
  }, 2000);
  win.show();
  win.focus();
  if (typeof win.webContents.setBackgroundThrottling === 'function') {
    win.webContents.setBackgroundThrottling(false);
  }
  const [minWidth, minHeight] = win.getMinimumSize();
  win.setMinimumSize(400, 400);
  const [restoreWidth, restoreHeight] = win.getContentSize();
  win.setContentSize(520, restoreHeight);
  const narrow = await waitForLayout('窄窗标题换行与滚动内边距同步', async () => {
    const state = await viewState();
    return state.innerWidth === 520 &&
      state.headHeight > wide.headHeight + 1 &&
      Math.abs(state.scrollPaddingTop - state.headHeight) < 1 &&
      state.observerCount > observerBase ? state : null;
  });
  console.log('  窗口几何: ' + JSON.stringify({
    wide: { width: wide.innerWidth, headHeight: wide.headHeight, scrollPaddingTop: wide.scrollPaddingTop },
    narrow: {
      width: narrow.innerWidth, headHeight: narrow.headHeight, scrollPaddingTop: narrow.scrollPaddingTop,
      headOffsetHeight: narrow.headOffsetHeight, inlineScrollPadding: narrow.inlineScrollPadding,
      observerCount: narrow.observerCount, observerHeight: narrow.observerHeight
    }
  }));
  check(Math.abs(wide.headTop) < 0.5 && Math.abs(wide.scrollPaddingTop - wide.headHeight) < 1 &&
    narrow.innerWidth === 520 && narrow.headHeight > wide.headHeight + 1 &&
    Math.abs(narrow.scrollPaddingTop - narrow.headHeight) < 1 &&
    narrow.observerCount > observerBase,
    '窗口缩窄标题换行后按实际标题栏高度重算滚动内边距');
  await doc("document.querySelector('#menu-btn').click()");
  await wait(220);
  const menuOpen = await doc("document.body.classList.contains('nav-open')");
  await doc("document.querySelectorAll('#toc-overlay a')[1].click()");
  await wait(250);
  const narrowJump = await targetState('#overlay h3:nth-of-type(2)');
  const navClosed = await doc("!document.body.classList.contains('nav-open')");
  console.log('  窄窗跳转: ' + JSON.stringify({ gap: narrowJump.gap, top: narrowJump.top, headBottom: narrowJump.headBottom, active: narrowJump.active }));
  check(menuOpen && navClosed && narrowJump.active === '三种布局' && narrowJump.activeCount === 1 &&
    Math.abs(narrowJump.gap - 20) < 2, '窄窗标题换行后目录跳转仍定位在标题栏下方 20px 且高亮正确');
  check(narrowJump.uncovered && narrowJump.top >= narrowJump.headBottom && narrowJump.bottom <= narrowJump.innerHeight,
    '跳转后章节标题未被常驻标题栏遮挡');
  win.setContentSize(restoreWidth, restoreHeight);
  win.setMinimumSize(minWidth, minHeight);
  const restored = await waitForLayout('窗口恢复后吸顶栏与滚动内边距重新对齐', async () => {
    const state = await viewState();
    return Math.abs(state.headHeight - wide.headHeight) < 0.5 && Math.abs(state.headTop) < 0.5 &&
      Math.abs(state.scrollPaddingTop - state.headHeight) < 1 ? state : null;
  });
  check(Math.abs(restored.headHeight - wide.headHeight) < 0.5 && Math.abs(restored.headTop) < 0.5 &&
    Math.abs(restored.scrollPaddingTop - restored.headHeight) < 1,
    '窗口尺寸恢复后吸顶栏高度与滚动内边距重新对齐');
  await doc("document.querySelector('#toc a[href=\"#settings\"]').click()");
  await wait(250);
  const topAccess = await doc(`(() => {
    const btn = document.querySelector('#top-btn');
    const box = btn.getBoundingClientRect();
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    return {
      scrollY: window.scrollY,
      headTop: document.querySelector('.doc-head').getBoundingClientRect().top,
      inside: box.top >= 0 && box.bottom <= window.innerHeight && box.left >= 0 && box.right <= window.innerWidth,
      hitSelf: !!hit && (hit === btn || btn.contains(hit))
    };
  })()`);
  check(topAccess.scrollY > 1000 && Math.abs(topAccess.headTop) < 0.5 && topAccess.inside && topAccess.hitSelf,
    '滚动到正文深处后顶部按钮仍可访问');
  await doc("document.querySelector('#top-btn').click()");
  await settleScroll();
  const afterTop = await doc("({ scrollY: window.scrollY, active: document.querySelector('#toc a[aria-current]')?.textContent || '' })");
  check(afterTop.scrollY === 0 && afterTop.active === '快速开始', '回到顶部按钮能正常工作');
  await doc(`(() => {
    const input = document.querySelector('#search');
    input.value = 'Skydive';
    input.dispatchEvent(new Event('input'));
  })()`);
  await settleScroll();
  const searchGeo = await doc(`(() => {
    const first = document.querySelector('.doc-section.match');
    const head = document.querySelector('.doc-head').getBoundingClientRect();
    const h2 = first.querySelector('h2').getBoundingClientRect();
    return {
      id: first.id,
      scrollY: window.scrollY,
      gap: h2.top - head.bottom,
      visible: h2.top >= head.bottom && h2.top < window.innerHeight
    };
  })()`);
  console.log('  搜索定位: ' + JSON.stringify(searchGeo));
  check(searchGeo.id === 'files-share' && searchGeo.scrollY > 0 && Math.abs(searchGeo.gap - 20) < 2 && searchGeo.visible,
    '搜索结果定位不会被标题栏遮挡');
  await doc(`(() => {
    const input = document.querySelector('#search');
    input.value = '';
    input.dispatchEvent(new Event('input'));
    input.blur();
  })()`);
  await wait(150);
  await doc("document.querySelector('#toc a[href=\"#faq\"]').click()");
  await wait(220);
  await doc("Array.from(document.querySelectorAll('#toc-faq a')).at(-1).click()");
  await wait(250);
  const bottomJump = await targetState('#faq-sub-8');
  const bottomReached = bottomJump.scrollY >= bottomJump.maxScroll - 1;
  const bottomAligned = Math.abs(bottomJump.gap - 20) < 2;
  const bottomVisible = bottomJump.uncovered && bottomJump.top >= bottomJump.headBottom && bottomJump.bottom <= bottomJump.innerHeight;
  console.log('  底部章节: ' + JSON.stringify({ scrollY: bottomJump.scrollY, maxScroll: bottomJump.maxScroll, gap: bottomJump.gap, top: bottomJump.top, headBottom: bottomJump.headBottom, bottomReached, bottomAligned, bottomVisible, active: bottomJump.active }));
  check(bottomJump.active === '数据在哪里？' && bottomJump.activeCount === 1 &&
    (bottomReached ? bottomVisible : bottomAligned), '页面底部章节按实际可滚动范围保持可见且高亮正确');
  console.log('使用文档与分享显示: ' + count + ' 项 · 通过 ' + count + ' · 失败 0');
}
setTimeout(() => app.exit(1), 30000).unref();
app.whenReady().then(run).then(() => app.exit(0), e => { console.error(e); app.exit(1); });
