/* ============================================================
 * Electron 集成测试 · 推荐轴报告与轴文件往返
 *
 * 覆盖 1.1.0 推荐轴（任务 E）接线:
 *   - 页面按依赖顺序加载 rotation-* 模块与报告样式
 *   - 一键生成后报告可见、默认折叠、可键盘收起
 *   - 摘要显示策略 / 评分 / 两段模拟时长，正文含分项得分与冷却校验
 *   - 导出预设轴再导入后动作、形态、长按与提示一致，且不含 report
 *   - 再次生成与失败路径不写报告到轴文件
 *
 * 返工 D 追加（可读性）:
 *   - 820×560 与 1180×760 × 深浅主题 × 中英文，展开后滚到底
 *   - 断言最后一行有实际尺寸、完整位于正文与外层可视区、命中测试落在报告内
 *   - 断言无横向溢出、报告不覆盖时间轴且时间轴仍可命中、Esc 能收起
 *   - 展开状态下动态缩放窗口后重新测量
 *   - 窄窗深浅主题滚到底截图与坐标写入 .screenshots/rotation-report/
 *
 * 运行: npm run test:e2e:rotation-report 或 electron tests/e2e/rotation-report.test.js
 * 说明: 使用临时 userData 与队伍存档，不读取个人样例、不改动仓库文件。
 * ============================================================ */

'use strict';

const electronModule = require('electron');
if (typeof electronModule === 'string' || !electronModule.app) {
  console.error('✗ 这个测试必须在 Electron 主进程里跑（npm test 会自动处理）');
  process.exit(1);
}

const { app, BrowserWindow } = electronModule;
const path = require('path');
const fs = require('fs');
const os = require('os');

const ROOT = path.resolve(__dirname, '..', '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'wwaxis-rotation-e2e-'));
const SHOTS = path.join(ROOT, '.screenshots', 'rotation-report');
app.commandLine.appendSwitch('force-device-scale-factor', '1');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.setPath('userData', path.join(TMP, 'userData'));

let pass = 0;
let fail = 0;
const pageErrors = [];
const geometry = [];

function check(name, cond, detail) {
  if (cond) {
    pass += 1;
    console.log('  \u2713 ' + name);
  } else {
    fail += 1;
    console.log('  \u2717 ' + name + (detail ? ' \u2192 ' + detail : ''));
  }
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function waitFor(win, script, timeout = 15000) {
  const started = Date.now();
  let last = null;
  while (Date.now() - started < timeout) {
    try {
      last = await win.webContents.executeJavaScript(script);
      if (last) return last;
    } catch (err) {
      last = err.message;
    }
    await sleep(120);
  }
  return last;
}

const exec = (win, script) => win.webContents.executeJavaScript(script);

const TEAM = ['carlotta', 'zhezhi', 'shorekeeper'];
const SIZES = [[820, 560], [1180, 760]];
const THEMES = [['light', 'mist'], ['dark', 'midnight']];
const LANGS = ['zh', 'en'];

// 展开报告 → 滚到底 → 等布局稳定 → 量取外层 / 正文 / 最后一行的实际几何
// 展开与收起都会整块重绘，测量前必须重新取节点，否则量到的是已脱离文档的旧节点
const MEASURE = `(async () => {
  const raf = () => new Promise(resolve => requestAnimationFrame(() => resolve()));
  const settle = async () => {
    await raf();
    await raf();
    await new Promise(resolve => setTimeout(resolve, 140));
  };
  const grab = () => {
    const node = document.getElementById('rotation-report');
    return { host: node, head: node.querySelector('.rot-report-head'), body: document.getElementById('rotation-report-body') };
  };
  let parts = grab();
  if (parts.head.getAttribute('aria-expanded') !== 'true') parts.head.click();
  await settle();
  parts = grab();
  const host = parts.host;
  const head = parts.head;
  const body = parts.body;
  body.scrollTop = body.scrollHeight;
  await settle();
  const outer = host.getBoundingClientRect();
  const bodyRect = body.getBoundingClientRect();
  const last = body.lastElementChild;
  const lastRect = last ? last.getBoundingClientRect() : null;
  const timeline = document.getElementById('timeline-container');
  const tlRect = timeline.getBoundingClientRect();
  const doc = document.documentElement;
  const hit = lastRect
    ? document.elementFromPoint(lastRect.left + lastRect.width / 2, lastRect.top + lastRect.height / 2)
    : null;
  const tlHit = document.elementFromPoint(tlRect.left + tlRect.width / 2, tlRect.top + tlRect.height / 2);
  const round = value => Math.round(value * 10) / 10;
  return {
    expanded: head.getAttribute('aria-expanded'),
    outer: { top: round(outer.top), bottom: round(outer.bottom), height: round(outer.height), width: round(outer.width) },
    body: {
      top: round(bodyRect.top), bottom: round(bodyRect.bottom), height: round(bodyRect.height),
      clientHeight: body.clientHeight, scrollHeight: body.scrollHeight, scrollTop: body.scrollTop,
      clientWidth: body.clientWidth, scrollWidth: body.scrollWidth
    },
    last: lastRect ? {
      top: round(lastRect.top), bottom: round(lastRect.bottom),
      left: round(lastRect.left), right: round(lastRect.right),
      width: round(lastRect.width), height: round(lastRect.height),
      text: (last.textContent || '').trim().slice(0, 30)
    } : null,
    hitInsideReport: !!(hit && host.contains(hit)),
    hitTag: hit ? hit.tagName : null,
    timeline: { top: round(tlRect.top), bottom: round(tlRect.bottom), height: round(tlRect.height) },
    timelineHit: !!(tlHit && timeline.contains(tlHit)),
    outerScrollWidth: host.scrollWidth,
    outerClientWidth: host.clientWidth,
    docScrollWidth: doc.scrollWidth,
    docClientWidth: doc.clientWidth,
    viewport: { width: window.innerWidth, height: window.innerHeight }
  };
})()`;

const COLLAPSE = `(() => {
  document.querySelector('#rotation-report .rot-report-head')
    .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  return true;
})()`;

// 收起会重绘，状态必须重新从文档里读
const READ_STATE = `(() => {
  const head = document.querySelector('#rotation-report .rot-report-head');
  return { aria: head.getAttribute('aria-expanded'), hidden: document.getElementById('rotation-report-body').hidden };
})()`;

function readable(metrics) {
  if (!metrics || !metrics.last) return { ok: false, why: '没有最后一行' };
  const insideBody = metrics.last.top >= metrics.body.top - 0.5 && metrics.last.bottom <= metrics.body.bottom + 0.5;
  const insideOuter = metrics.last.top >= metrics.outer.top - 0.5 && metrics.last.bottom <= metrics.outer.bottom + 0.5;
  const sized = metrics.last.width > 0 && metrics.last.height > 0;
  const expanded = metrics.expanded === 'true';
  return {
    ok: sized && insideBody && insideOuter && metrics.hitInsideReport && expanded,
    why: JSON.stringify({
      expanded, sized, insideBody, insideOuter, hit: metrics.hitInsideReport, last: metrics.last
    })
  };
}

async function measure(win, label) {
  const metrics = await exec(win, MEASURE);
  geometry.push(Object.assign({ scenario: label }, metrics));
  return metrics;
}

async function shot(win, name) {
  try {
    fs.mkdirSync(SHOTS, { recursive: true });
    const image = await win.webContents.capturePage();
    if (image.isEmpty()) throw new Error('窗口尚无画面');
    const file = path.join(SHOTS, name);
    fs.writeFileSync(file, image.toPNG());
    console.log('  · 截图 ' + file);
    return file;
  } catch (err) {
    console.log('  ! 截图失败 ' + name + ' ' + err.message);
    return null;
  }
}

async function main() {
  const win = new BrowserWindow({
    width: 1180, height: 760, useContentSize: true, frame: false, show: true,
    backgroundColor: '#f4f6fa',
    webPreferences: { contextIsolation: true, sandbox: true, spellcheck: false, backgroundThrottling: false }
  });
  win.webContents.on('console-message', event => {
    const level = event && event.level;
    const message = event && event.message ? event.message : String(event);
    if ((level === 'error' || level === 3) && !/frame-ancestors/.test(message)) pageErrors.push(message);
  });
  await win.loadFile(path.join(ROOT, 'index.html'));
  const booted = await waitFor(win, "typeof AppRoster !== 'undefined' && typeof Recommend !== 'undefined' && " +
    "typeof RotationReport !== 'undefined' && typeof AxisFile !== 'undefined'");
  check('页面按顺序加载推荐轴与报告模块', booted === true, String(booted));

  const styles = await exec(win, `(() => Array.from(document.styleSheets).map(sheet => sheet.href || ''))()`);
  check('报告样式随页面加载', styles.some(href => /rotation-report\.css/.test(href)), JSON.stringify(styles));

  await exec(win, `(() => {
    localStorage.clear();
    localStorage.setItem('wwaxis-first-run-v1', '1');
    localStorage.setItem('wuthering_axis_teams_v1', JSON.stringify({
      activeId: 'rotation-e2e',
      teams: [{ id: 'rotation-e2e', name: '珂折守', members: ${JSON.stringify(TEAM)} }]
    }));
    localStorage.setItem('wuthering_axis_team_axes_v1', JSON.stringify({}));
  })()`);
  const loaded = new Promise(resolve => win.webContents.once('did-finish-load', resolve));
  win.webContents.reload();
  await loaded;
  await waitFor(win, "typeof RotationReport !== 'undefined' && " +
    "document.querySelectorAll('#team-slots .team-slot').length === 3");
  await sleep(400);

  const before = await exec(win, `(() => ({
    startup: Timeline.getStartupSteps().length,
    loop: Timeline.getLoopSteps().length,
    panel: !!document.getElementById('rotation-report')
  }))()`);
  check('初始轴为空且没有报告体', before.startup === 0 && before.loop === 0 && before.panel === false,
    JSON.stringify(before));

  await exec(win, `document.getElementById('btn-generate').click()`);
  const appeared = await waitFor(win, `(() => {
    const node = document.getElementById('rotation-report');
    return !!node && !node.hidden && node.dataset.state === 'current';
  })()`);
  check('生成后报告可见且状态为当前轴', appeared === true);

  const collapsed = await exec(win, `(() => {
    const node = document.getElementById('rotation-report');
    const head = node && node.querySelector('.rot-report-head');
    const body = document.getElementById('rotation-report-body');
    return {
      head: head && head.tagName,
      aria: head && head.getAttribute('aria-expanded'),
      bodyHidden: body && body.hidden,
      summary: head && head.querySelector('.rot-report-summary') ? head.querySelector('.rot-report-summary').textContent : '',
      startup: Timeline.getStartupSteps().length,
      loop: Timeline.getLoopSteps().length,
      beforeTimeline: node.compareDocumentPosition(document.getElementById('timeline-container'))
    };
  })()`);
  check('报告默认折叠并使用原生按钮 / aria-expanded',
    collapsed.head === 'BUTTON' && collapsed.aria === 'false' && collapsed.bodyHidden === true,
    JSON.stringify(collapsed));
  check('摘要显示策略、评分与两段模拟时长',
    /策略/.test(collapsed.summary) && /评分/.test(collapsed.summary) && /模拟/.test(collapsed.summary),
    collapsed.summary);
  check('生成写入启动与循环两段', collapsed.startup > 0 && collapsed.loop > 0);

  await exec(win, `document.querySelector('#rotation-report .rot-report-head').click()`);
  await sleep(150);
  const expanded = await exec(win, `(() => {
    const head = document.querySelector('#rotation-report .rot-report-head');
    const body = document.getElementById('rotation-report-body');
    return { aria: head.getAttribute('aria-expanded'), hidden: body.hidden, text: body.textContent };
  })()`);
  check('点击摘要可展开报告', expanded.aria === 'true' && expanded.hidden === false);
  check('展开后含出场顺序、分项得分、冷却校验与模拟时长声明',
    /出场顺序/.test(expanded.text) && /分项得分/.test(expanded.text) &&
    /冷却与切人校验/.test(expanded.text) && /本地模拟估算，非实战测量值/.test(expanded.text));

  await exec(win, `document.querySelector('#rotation-report .rot-report-head').dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  await sleep(120);
  const escaped = await exec(win, `(() => ({
    aria: document.querySelector('#rotation-report .rot-report-head').getAttribute('aria-expanded'),
    hidden: document.getElementById('rotation-report-body').hidden
  }))()`);
  check('Esc 收起报告', escaped.aria === 'false' && escaped.hidden === true, JSON.stringify(escaped));

  /* ---------- 返工 D：真实窗口下的可读性 ---------- */

  console.log('\n可读性：尺寸 × 主题 × 语言');

  for (const [width, height] of SIZES) {
    for (const [themeName, preset] of THEMES) {
      for (const lang of LANGS) {
        const label = width + '×' + height + ' · ' + themeName + ' · ' + lang;
        win.setContentSize(width, height);
        await sleep(200);
        await exec(win, `(() => {
          Theme.apply({ preset: '${preset}' });
          if (typeof AppLanguage !== 'undefined' && AppLanguage.setLang) AppLanguage.setLang('${lang}');
          else I18n.setLang('${lang}');
        })()`);
        await sleep(350);

        const metrics = await measure(win, label);
        const verdict = readable(metrics);
        check(label + ' 最后一行可读（尺寸 / 正文内 / 外层内 / 命中报告）', verdict.ok,
          verdict.why + ' outer=' + JSON.stringify(metrics.outer) + ' body=' + JSON.stringify(metrics.body));
        check(label + ' 无横向溢出',
          metrics.outerScrollWidth <= metrics.outerClientWidth + 1 &&
          metrics.body.scrollWidth <= metrics.body.clientWidth + 1 &&
          metrics.docScrollWidth <= metrics.docClientWidth + 1,
          JSON.stringify({
            outer: [metrics.outerScrollWidth, metrics.outerClientWidth],
            body: [metrics.body.scrollWidth, metrics.body.clientWidth],
            doc: [metrics.docScrollWidth, metrics.docClientWidth]
          }));
        check(label + ' 时间轴仍可操作且未被报告覆盖',
          metrics.timeline.height > 0 && metrics.timelineHit && metrics.outer.bottom <= metrics.timeline.top + 0.5,
          JSON.stringify({ timeline: metrics.timeline, hit: metrics.timelineHit, outerBottom: metrics.outer.bottom }));

        if (width === 820 && lang === 'zh') {
          await shot(win, 'narrow-' + themeName + '-zh-scrolled.png');
        }

        const afterEsc = await exec(win, COLLAPSE);
        await sleep(140);
        const escState = await exec(win, READ_STATE);
        check(label + ' Esc 能收起', afterEsc === true && escState.aria === 'false' && escState.hidden === true,
          JSON.stringify(escState));
      }
    }
  }

  console.log('\n可读性：展开后动态缩放');

  await exec(win, `(() => {
    Theme.apply({ preset: 'mist' });
    if (typeof AppLanguage !== 'undefined' && AppLanguage.setLang) AppLanguage.setLang('zh');
    else I18n.setLang('zh');
    const head = document.querySelector('#rotation-report .rot-report-head');
    if (head.getAttribute('aria-expanded') !== 'true') head.click();
  })()`);
  await sleep(300);

  for (const [width, height] of [[1180, 760], [820, 560], [1180, 760], [820, 560]]) {
    win.setContentSize(width, height);
    await sleep(250);
    const metrics = await measure(win, 'resize→' + width + '×' + height);
    const verdict = readable(metrics);
    check('展开后缩放到 ' + width + '×' + height + ' 最后一行仍可读', verdict.ok,
      verdict.why + ' outer=' + JSON.stringify(metrics.outer) + ' body=' + JSON.stringify(metrics.body));
    check('展开后缩放到 ' + width + '×' + height + ' 时间轴仍可操作',
      metrics.timeline.height > 0 && metrics.timelineHit && metrics.outer.bottom <= metrics.timeline.top + 0.5,
      JSON.stringify({ timeline: metrics.timeline, hit: metrics.timelineHit }));
  }

  /* ---------- 原有接线检查 ---------- */

  console.log('\n轴文件往返与重新生成');

  win.setContentSize(1180, 760);
  await sleep(200);

  const exported = await exec(win, `(() => {
    const team = ${JSON.stringify(TEAM)};
    const startup = Timeline.getStartupSteps(), loop = Timeline.getLoopSteps();
    const file = AxisFile.create({ team, startupSteps: startup, loopSteps: loop });
    const text = AxisFile.serialize(file);
    const parsed = AxisFile.parse(text);
    // 按键由 AxisFile 按动作与队伍槽位自动补全，比较时核对动作、形态、长按与提示
    const sig = list => list.map(step => [step.type, step.to || step.charId || '', step.action || '',
      step.variant || '', step.holdMs || 0, step.hint || '']);
    return {
      hasReport: Object.prototype.hasOwnProperty.call(file, 'report'),
      textHasReport: /"report"\\s*:/.test(text),
      ok: parsed.ok,
      startupEqual: JSON.stringify(sig(parsed.axis.startupSteps)) === JSON.stringify(sig(startup)),
      loopEqual: JSON.stringify(sig(parsed.axis.loopSteps)) === JSON.stringify(sig(loop)),
      reportStillShown: !!document.getElementById('rotation-report').querySelector('.rot-report-head')
    };
  })()`);
  check('导出文件不含 report 且再次导入动作一致',
    !exported.hasReport && !exported.textHasReport && exported.ok &&
    exported.startupEqual && exported.loopEqual,
    JSON.stringify(exported));
  check('导出后报告仍留在页面上（不写入轴文件）', exported.reportStillShown === true);

  const stored = await exec(win, `(() => {
    const raw = JSON.parse(localStorage.getItem('wuthering_axis_team_axes_v1') || '{}');
    return Object.keys(raw).some(key => raw[key] && raw[key].report);
  })()`);
  check('本地队伍轴存档不含报告字段', stored === false);

  await exec(win, `document.getElementById('btn-generate').click()`);
  await sleep(600);
  const regenerated = await exec(win, `(() => {
    const node = document.getElementById('rotation-report');
    return { state: node && node.dataset.state, hidden: node && node.hidden,
      head: !!node.querySelector('.rot-report-head'), startup: Timeline.getStartupSteps().length };
  })()`);
  check('再次生成保持报告可见且为当前轴',
    regenerated.state === 'current' && regenerated.hidden === false && regenerated.head &&
    regenerated.startup > 0, JSON.stringify(regenerated));

  const preset = await exec(win, `(() => {
    const result = Recommend.generateRotation(['augusta', 'iuno', 'shorekeeper']);
    return result.error ? { error: result.error } : {
      order: result.report.order.join('>'), score: result.report.score,
      startup: result.report.startupTime, loop: result.report.loopTime
    };
  })()`);
  check('页面内生成重点队伍并返回合规报告',
    !preset.error && preset.startup <= 30 && preset.loop <= 30, JSON.stringify(preset));

  check('页面无脚本错误', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));

  try {
    fs.mkdirSync(SHOTS, { recursive: true });
    fs.writeFileSync(path.join(SHOTS, 'geometry.json'), JSON.stringify(geometry, null, 2));
  } catch (err) {
    console.log('  ! 坐标写入失败 ' + err.message);
  }

  console.log('\n' + '-'.repeat(56));
  console.log(`推荐轴报告页面检查: ${pass + fail} 项 · 通过 ${pass} · 失败 ${fail}`);
  console.log('-'.repeat(56));
  win.destroy();
  app.exit(fail ? 1 : 0);
}

app.whenReady().then(main).catch(err => {
  console.error('✗ 推荐轴报告页面检查失败:', err);
  app.exit(1);
});
