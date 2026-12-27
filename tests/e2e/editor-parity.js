/* G2 在主窗口专用 userData 和临时轴目录内走真实编辑、存储与导入入口。 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');

module.exports = async function checkParity(win, { check, sleep, axisDir, reload, restorePack }) {
  console.log('\nG2 新旧入口、存档和缺包导入');
  const wc = win.webContents;
  const run = code => wc.executeJavaScript(code);
  const shots = process.env.G2_SCREENSHOT_DIR;
  const dbg = wc.debugger;
  const shot = async name => {
    if (!shots) return;
    fs.mkdirSync(shots, { recursive: true });
    const result = await dbg.sendCommand('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(shots, name + '.png'), Buffer.from(result.data, 'base64'));
  };

  await run(`(() => {
    AppShell.showPage('editor');
    document.querySelector('[data-editor-layout=studio]').click();
    AppTeams.switchTeam('sample');
    const chars = ['camellya', 'sanhua', 'shorekeeper'];
    const skill = (i, action) => ({ type:'skill', charId:chars[i], action });
    const swap = i => ({ type:'switch', to:chars[i] });
    Timeline.load({
      startupSteps: ['normal','resonance','echo','ultimate'].map(a => skill(2,a)),
      loopSteps: [swap(2), skill(2,'resonance'), skill(2,'ultimate'), swap(1),
        skill(1,'resonance'), skill(1,'ultimate'), swap(0), skill(0,'resonance'),
        skill(0,'echo'), skill(0,'ultimate')]
    }, { active:'loop' });
    document.querySelector('[data-mode=lanes]').click();
    document.querySelector('.lane-step[data-index="7"]').click();
    AppEditorLayout.showPanel('');
    const input = document.getElementById('ae-target-length');
    input.value = 30;
    input.dispatchEvent(new Event('change'));
  })()`);
  await sleep(shots ? 2300 : 350);
  dbg.attach('1.3');
  try {
    for (const [width, height] of [[1180,760], [820,560]]) {
      await dbg.sendCommand('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      for (const mode of ['classic', 'studio']) {
        await run(`document.querySelector('[data-editor-layout=${mode}]').click()`);
        await sleep(280);
        const info = await run(`(() => {
          const box = document.getElementById('timeline-container');
          return [innerWidth, innerHeight, Timeline.cursorIndex('loop'), Timeline.getStartupSteps().length,
            Timeline.getLoopSteps().length, box.querySelector('.sum-total')?.textContent,
            [...box.querySelectorAll('.sum-chip.seg')].map(el => el.textContent).join(' | '),
            document.querySelector('.page-editor').dataset.layout];
        })()`);
        check(width + ' ' + mode + ' 保留第八步选区、两段步数和时长统计',
          info.slice(0,5).join() === [width,height,7,4,10].join() && /^总时长 \d+\.\ds$/.test(info[5] || '') &&
          (info[6] || '').includes('/ 30s') && info[7] === mode,
          JSON.stringify(info));
        await shot('g2-' + mode + '-' + width);
        if (mode === 'classic' && width === 820) {
          const visible = await run(`(() => {
            const box = document.getElementById('timeline-container');
            const hit = el => {
              const r = el.getBoundingClientRect();
              return r.width > 0 && el.contains(document.elementFromPoint(r.left + r.width/2, r.top + r.height/2));
            };
            if (box.clientWidth < 300 || !hit(document.getElementById('btn-open-axis-editor'))) return false;
            for (const button of document.querySelectorAll('[data-editor-panel]')) {
              if (!hit(button)) return false;
              button.click();
              const panel = document.getElementById(button.getAttribute('aria-controls'));
              if (!panel.offsetWidth || box.clientWidth < 300 || !hit(button)) return false;
              button.click();
              if (panel.offsetWidth) return false;
            }
            return Timeline.cursorIndex('loop') === 7;
          })()`);
          check('经典小窗口复用可收起侧栏，两侧开合后时间轴至少 300px 且选区不变', visible);
        }
      }

      const unreachable = await run(`(() => {
        const bad = [];
        const test = sel => {
          const el = document.querySelector(sel);
          const r = el?.getBoundingClientRect();
          if (!r?.height || !el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))) bad.push(sel);
        };
        const click = sel => document.querySelector(sel).click();
        click('#studio-nav');
        test('#nav-rail #topbar-fps');
        click('#studio-nav');
        click('#btn-team-menu');
        ['#btn-team-list','#btn-open-team-manager','#btn-recommend','#btn-generate','#btn-clear-team'].forEach(test);
        click('#btn-team-menu');
        click('#btn-export-menu');
        ['#btn-lib','#btn-save-team-axis','#btn-import','[data-export=txt]','[data-export=img]',
          '[data-export=axis]','[data-export=axis-v3]','#btn-share','#btn-clear'].forEach(test);
        click('#btn-export-menu');
        return bad;
      })()`);
      check(width + ' 导航帧率、队伍与文件菜单各入口可命中', !unreachable.length, JSON.stringify(unreachable));
    }
  } finally {
    await dbg.sendCommand('Emulation.clearDeviceMetricsOverride');
    dbg.detach();
  }

  const stats = await run(`(() => {
    const click = sel => document.querySelector(sel).click();
    const target = n => {
      const input = document.getElementById('ae-target-length');
      input.value = n;
      input.dispatchEvent(new Event('change'));
    };
    const box = document.getElementById('timeline-container');
    const segs = () => [...box.querySelectorAll('.sum-chip.seg')].map(el => ({
      seg: el.dataset.seg, sec: Number(el.dataset.sec), over: el.classList.contains('over'),
      text: el.textContent
    }));
    const total = () => Number(box.querySelector('.sum-chip[data-total]').dataset.total);
    click('[data-mode=keys]');
    click('[data-mode=lanes]');
    target(5);
    click('[data-mode=keys]');
    const over = box.querySelector('.sum-chip.over')?.textContent.includes('5s');
    const times = [...box.querySelectorAll('.sum-chip.seg')].map(el => el.textContent);
    click('[data-editor-layout=classic]');
    const classicMode = Timeline.getViewMode();
    click('#btn-open-axis-editor');
    const returned = {
      layout: document.querySelector('.page-editor').dataset.layout,
      view: Timeline.getViewMode(),
      oldPanel: !!document.getElementById('axis-editor-overlay')
    };
    const again = !!box.querySelector('.sum-chip.over');
    target(30);
    const reset = !box.querySelector('.sum-chip.over');
    // 单段判定：目标小于总时长但两段都没超时不应标红
    const base = segs();
    const segTarget = Math.max(1, Math.ceil(Math.max(...base.map(s => s.sec))));
    target(segTarget);
    const split = {
      target: segTarget, total: total(),
      totalOver: !!box.querySelector('.sum-chip[data-total].over'),
      over: segs().filter(s => s.over).map(s => s.seg).join(),
      expected: segs().filter(s => s.sec > segTarget + 1e-8).map(s => s.seg).join(),
      labels: segs().map(s => s.text).join(' | ')
    };
    // 只超出一段时，仅该段标红
    const loopTarget = Math.max(1, Math.ceil(base.find(s => s.seg === 'loop').sec) - 1);
    target(loopTarget);
    const one = {
      target: loopTarget,
      over: segs().filter(s => s.over).map(s => s.seg).join(),
      expected: base.filter(s => s.sec > loopTarget + 1e-8).map(s => s.seg).join()
    };
    target(30);
    click('[data-editor-layout=classic]');
    const backClassic = document.querySelector('.page-editor').dataset.layout;
    click('[data-editor-layout=studio]');
    return { over, times, classicMode, returned, again, reset, split, one, backClassic };
  })()`);
  check('目标超限提示在按键谱缓存恢复和经典进工作区往返后同步，修改目标即时清除',
    stats.over && stats.classicMode === 'flat' && stats.returned.layout === 'studio' &&
    stats.returned.view === 'keys' && stats.returned.oldPanel === false &&
    stats.again && stats.reset && stats.backClassic === 'classic' &&
    stats.times.length === 2 && stats.times.every(t => /\d+\.\ds/.test(t)),
    JSON.stringify(stats));
  check('目标轴长按段判定：总时长超目标但两段都未超不标红，只有超出的段标红',
    stats.split.total > stats.split.target && !stats.split.totalOver &&
    stats.split.over === stats.split.expected && stats.split.over === '' &&
    stats.split.labels.includes('/ ' + stats.split.target + 's') &&
    stats.one.over === stats.one.expected && stats.one.expected.includes('loop') &&
    stats.one.over.includes('loop'),
    JSON.stringify({ split: stats.split, one: stats.one }));

  for (const version of [1,2,3]) {
    const legacy = await run(`(() => {
      const old = { format:'wwaxis', version:${version}, team:['yinlin','jiyan'], name:'旧轴' };
      const steps = [{ type:'switch', to:'jiyan' }, { type:'skill', charId:'jiyan', action:'resonance', duration:1.7 }];
      if (old.version < 3) old.steps = steps;
      else { old.startupSteps = [{ type:'note', text:'开场' }]; old.loopSteps = steps; }
      const ok = AppAxisIO.importAxisFromText(JSON.stringify(old),'旧轴');
      document.getElementById('ui-dialog-ok').click();
      const axis = AppAxisIO.currentAxisData();
      return ok && axis.version === 4 && axis.startupSteps.length === (old.version === 3 ? 1 : 0) &&
        axis.loopSteps[0].input === 'Digit2' && axis.loopSteps[1].duration === 1.7 &&
        axis.loopSteps[1].input === 'KeyE' && AxisFile.parse(AxisFile.serialize(axis)).ok;
    })()`);
    check('v' + version + ' 文件经编辑器导入再导出 v4 保留分段并补齐默认键', legacy);
  }

  const allMissing = await run(`(async () => {
    const source = {
      team: ['pack-first', 'pack-second', 'pack-third'],
      startupSteps: [{ type: 'switch', to: 'pack-third' }],
      loopSteps: [{ type: 'skill', action: 'echo', charId: 'pack-outside' }]
    };
    const decoded = Share.decodeAxis(Share.encodeAxis(source));
    const pending = AppAxisIO.applyImportedData(decoded);
    const message = document.getElementById('ui-dialog-message').textContent;
    document.getElementById('ui-dialog-ok').click();
    const accepted = await pending;
    const saved = AppAxisIO.currentAxisData();
    return accepted && source.team.every((id, i) => message.includes(id) && saved.team[i] === id) &&
      message.includes('pack-outside') && saved.startupSteps[0].input === 'Digit3' &&
      saved.loopSteps[0].charId === 'pack-outside' && saved.loopSteps[0].action === 'echo';
  })()`);
  check('整队缺包时仍能导入，保持三个槽位和队外技能 ID', allMissing);

  const before = fs.readdirSync(axisDir);
  const result = await run(`(async () => {
    const axis = {
      team: ['yinlin','custom-test','jiyan'], name:'G2', loop:false, loopCount:3,
      variables:{ ready:true }, conditions:[{ name:'ok', var:'ready', op:'truthy' }],
      startupSteps:[{ type:'switch', to:'custom-test', duration:0.4 }],
      loopSteps:[{ type:'skill', charId:'custom-test', action:'ultimate', input:'KeyQ',
        hint:'保持键位', duration:1.7, anchor:'intro', condition:'ok' }, { type:'switch', to:'jiyan' }]
    };
    const snapshot = () => JSON.stringify([App.getTeam(), Timeline.getStartupSteps(), Timeline.getLoopSteps()]);
    const original = snapshot();
    const url = Share.buildShareUrl(axis);
    AppAxisIO.openImportDialog();
    document.getElementById('import-input').value = url;
    const canceled = AppAxisIO.doImport();
    const prompt = document.getElementById('ui-dialog-message').textContent;
    document.getElementById('ui-dialog-cancel').click();
    const intact = !await canceled && original === snapshot();
    const accepting = AppAxisIO.doImport();
    document.getElementById('ui-dialog-ok').click();
    const accepted = await accepting;
    const imported = AppAxisIO.currentAxisData();
    const placeholder = document.querySelector('.team-slot[data-slot="1"]')?.textContent.includes('custom-test');
    await AppFiles.addCurrent();
    const saved = Storage.saveAxis(imported);
    Timeline.load({ startupSteps: [], loopSteps: [] });
    AppAxisIO.loadAxisIntoEditor(Storage.getAxisLib().find(item => item.id === saved.id));
    const library = AppAxisIO.currentAxisData();
    const pasted = AppAxisIO.importAxisFromText(AxisFile.serialize(library), 'G2');
    document.getElementById('ui-dialog-ok').click();
    const file = AppAxisIO.currentAxisData();
    const valid = snapshot();
    const invalid = await AppAxisIO.applyImportedData({ ...axis, startupSteps:[{ type:'switch', to:'not-in-team' }] });
    document.getElementById('ui-dialog-ok').click();
    return { prompt, intact, accepted, imported, placeholder, library, pasted, file,
      refused:!invalid && snapshot() === valid, url };
  })()`);
  const preserved = a => a?.team?.join() === 'yinlin,custom-test,jiyan' && a.loop === false &&
    a.variables.ready === true && a.conditions[0]?.name === 'ok' && a.loopCount === 3 &&
    a.startupSteps.length === 1 && a.startupSteps[0].to === 'custom-test' && a.startupSteps[0].input === 'Digit2' &&
    a.loopSteps.length === 2 && a.loopSteps[1].input === 'Digit3' && a.loopSteps[0].charId === 'custom-test' &&
    a.loopSteps[0].anchor === 'intro' && a.loopSteps[0].condition === 'ok' && a.loopSteps[0].duration === 1.7 &&
    a.loopSteps[0].input === 'KeyQ' && a.loopSteps[0].hint === '保持键位';
  check('缺包分享显示缺失 ID，取消不改轴', result.prompt.includes('custom-test') && result.intact, result.prompt);
  check('分享 v3 保留中间槽、切人键、技能、变量、条件、锚点和循环设置',
    result.accepted && result.placeholder && preserved(result.imported), JSON.stringify(result.imported));
  check('缺包轴经过本地轴库再次载入仍完整', preserved(result.library));
  check('缺包轴经 .wwaxis 文本回读仍完整', result.pasted && preserved(result.file));
  check('缺包不放行队外切人，拒绝后保持原轴', result.refused);
  const fileName = fs.readdirSync(axisDir).find(name => !before.includes(name) && name.endsWith('.wwaxis'));
  check('缺包轴通过文件管理写入隔离目录并回读', !!fileName &&
    preserved(JSON.parse(fs.readFileSync(path.join(axisDir, fileName), 'utf8'))));
  await sleep(500);
  await run(`location.hash = ${JSON.stringify(result.url)}`);
  await reload();
  await sleep(300);
  const fromUrl = await run(`(async () => {
    const prompt = document.querySelector('#modal-ui-dialog.on #ui-dialog-message')?.textContent;
    document.getElementById('ui-dialog-ok').click();
    await new Promise(resolve => setTimeout(resolve, 100));
    return { prompt, axis: AppAxisIO.currentAxisData() };
  })()`);
  check('URL 启动走相同缺包提示和校验', fromUrl.prompt?.includes('custom-test') && preserved(fromUrl.axis));
  restorePack();
  const restored = await run(`(async () => {
    await AppPacks.reload(false);
    return { name:document.querySelector('.team-slot[data-slot="1"]')?.textContent, axis:AppAxisIO.currentAxisData() };
  })()`);
  check('补回角色包原槽位即时恢复，导入的轴与键位不变', restored.name.includes('自定义测试') && preserved(restored.axis));
};
