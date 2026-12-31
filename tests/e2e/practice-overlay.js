'use strict';

// 同时运行真实的主页面、透明悬浮窗与 AxisRuntime。输入只投递给状态机，不注册系统钩子。
module.exports = async function testPracticeOverlay({
  run, check, rt, Windows, progress, until, delay, send, team, mapping, hotkeys, updates
}) {
  const axis = {
    name: '跟练联测', team, variables: { phase: 0 },
    conditions: [{ name: 'ready', var: 'phase', op: 'eq', value: 1 }],
    startupSteps: [{ type: 'skill', charId: team[0], action: 'resonance', duration: 0.2 }],
    loopSteps: [
      { type: 'switch', to: team[1], params: { duration: 0.5, setVar: { name: 'phase', value: 1 } } },
      { type: 'note', condition: { var: 'phase', op: 'eq', value: 0 }, setVar: { name: 'phase', value: 0 } },
      { type: 'skill', charId: team[1], action: 'heavy',
        params: { duration: 2, holdMs: 180, hint: '等抬手', condition: 'ready' } },
      { type: 'skill', charId: team[1], action: 'dodge', duration: 0.4 }
    ],
    loop: true, loopCount: 2
  };
  await run(`(async () => {
    AppAxisIO.loadAxisIntoEditor(${JSON.stringify(axis)});
    await AppOverlay.pushAxisToOverlay(null);
    AppOverlay.setOverlayVisible(true);
  })()`);
  const win = Windows.getOverlayWindow();
  const read = text => win.webContents.executeJavaScript(text);
  // R8-D2：显式等待悬浮窗加载/渲染完成，并对慢启动 CI 放宽该窗口首次加载等待（原 8s 在 CI 偶发超时）；
  // 同时记录加载失败/渲染进程异常，便于区分慢启动与真实故障。业务断言与 5 步数量不变。
  let overlayFailure = null;
  const onFail = (_e, code, desc, url) => { overlayFailure = { code, desc, url }; };
  const onGone = (_e, details) => { overlayFailure = { gone: details.reason, exitCode: details.exitCode }; };
  win.webContents.on('did-fail-load', onFail);
  win.webContents.on('render-process-gone', onGone);
  try {
    await until(async () => {
      if (overlayFailure) throw new Error('悬浮窗加载失败: ' + JSON.stringify(overlayFailure));
      if (win.isDestroyed()) throw new Error('悬浮窗已销毁');
      if (win.webContents.isLoading()) return false;
      try {
        return await read('document.readyState === "complete" && document.querySelectorAll("#track .step").length === 5');
      } catch (_) {
        return false;
      }
    }, '悬浮窗未渲染测试轴', 20000);
  } finally {
    if (!win.isDestroyed()) {
      win.webContents.removeListener('did-fail-load', onFail);
      win.webContents.removeListener('render-process-gone', onGone);
    }
  }
  const hot = action => send('overlay:hotkey', { action });
  const key = code => {
    const type = code.startsWith('Mouse') ? 'mouse' : 'key';
    rt.feed({ type: type + 'down', code });
    rt.feed({ type: type + 'up', code });
  };
  const badges = () => read(`['play','lock','peek'].map(id => document.getElementById('oc-key-'+id).textContent)`);
  const custom = Object.values(hotkeys).join();
  check('主窗口发送的轴在悬浮窗保留具名条件、轮数与自定义切人键',
    rt.loopCount === 2 && rt.conditions[0]?.name === 'ready' && rt.loopSteps[0].input === mapping.switch[1] &&
    rt.loopSteps[2].holdMs === 180 && rt.loopSteps[3].inputs.join() === 'ShiftLeft,Mouse2');
  check('悬浮窗显示玩家自定义播放、锁定和临时隐藏快捷键', (await badges()).join() === custom, await badges());
  hot('toggle-play');
  await until(() => rt.state === 'running', '播放快捷键未启动');
  check('先执行启动轴首步', rt.phase === 'startup' && rt.index === 0);
  key('KeyE');
  await until(() => read('document.getElementById("phase-chip").dataset.phase === "loop"'), '未进入循环');
  key('Digit2');
  check('旧切人键不推进，自定义键仍有效', rt.phase === 'loop' && rt.index === 0);
  key('KeyV');
  await until(() => rt.index === 2, '切人后条件跳步失败');
  await until(() => read('document.getElementById("phase-progress").textContent === "3 / 4"'), '悬浮窗条件定位不符');
  const before = updates();
  const saved = rt.snapshot();
  const preview = await run(`(() => {
    testStart();
    return { key:q('.pr-now kbd').textContent, next:[...document.querySelectorAll('.pr-next kbd')].map(k => k.textContent) };
  })()`);
  check('预览共享自定义切人、条件跳步、重击与双键闪避',
    preview.key === 'V' && preview.next.length === 2 && preview.next[0].includes('长按') &&
    preview.next[1].includes('Shift') && preview.next[1].includes('RMB'), preview);
  await until(() => run('q("#practice-strip").dataset.index === "2"'), '预览未跳至重击');
  const held = await run(`(() => {
    click('#practice-toggle');
    const hint = q('.pr-hint').textContent;
    for (const mode of ['keys','flat','time','lanes']) {
      click('[data-mode="'+mode+'"]');
      if (!q('.pr-paused')) return '';
    }
    testExit();
    return hint;
  })()`);
  check('重击提示保留长按阈值与按键批注', held.includes('180ms') && held.includes('等抬手'), held);
  check('切换四种视图、暂停与退出页内预览不重载运行中的悬浮窗',
    updates() === before && JSON.stringify(saved) === JSON.stringify(rt.snapshot()) &&
    await read('document.getElementById("phase-progress").textContent === "3 / 4"'));
  hot('toggle-play');
  await until(() => rt.state === 'paused', '播放快捷键未暂停');
  hot('toggle-play');
  await until(() => rt.state === 'running', '播放快捷键未恢复');
  hot('toggle-lock');
  await until(() => !Windows.getStatus().editing, '快捷键未锁定');
  hot('toggle-peek');
  await until(() => read('document.getElementById("overlay-root").classList.contains("peek")'), '临时隐藏未生效');
  hot('toggle-peek');
  await until(() => read('!document.getElementById("overlay-root").classList.contains("peek")'), '恢复内容失败');
  check('悬浮窗可独立暂停、恢复、锁定和临时隐藏，键位不变',
    rt.index === 2 && rt.state === 'running' && (await badges()).join() === custom);

  for (const [round, dodge] of ['ShiftLeft', 'Mouse2'].entries()) {
    if (round) {
      key('KeyV');
      await until(() => rt.index === 2, '第二轮未切人');
    }
    key('Mouse0');
    await delay(220);
    check('第 ' + (round + 1) + ' 轮短按重击不推进', rt.index === 2);
    rt.feed({ type: 'mousedown', code: 'Mouse0' });
    await until(() => rt.index === 3, '重击长按未推进');
    rt.feed({ type: 'mouseup', code: 'Mouse0' });
    key(dodge);
    check(dodge + ' 闪避完成本轮', rt.loopDone === round + 1 &&
      (round ? rt.state === 'finished' : rt.state === 'running' && rt.index === 0));
  }
  await until(() => read('document.getElementById("phase-chip").dataset.phase === "finished"'), '悬浮窗未显示完成');
  check('启动只执行一次，循环两轮，每轮跳过条件不符的注释，不执行其变量写入',
    progress.filter(e => e.phaseChanged).length === 1 && progress.filter(e => e.loopRestart).length === 1 &&
    progress.filter(e => e.skipped).length === 2 && progress.filter(e => e.last).length === 2 &&
    Number(rt.variables.phase) === 1);
  progress.length = 0;
  const once = { ...axis, loop: false, startupSteps: [], loopSteps: [axis.loopSteps[3]] };
  await run(`AppAxisIO.loadAxisIntoEditor(${JSON.stringify(once)}); true`);
  await until(() => updates() > before && !rt.loop, '禁用循环未透传');
  rt.start();
  await until(() => rt.state === 'running', '单轮启动失败');
  key('Mouse2');
  await delay(130);
  check('禁用循环时执行一次即停，导入的轮数不覆盖开关', rt.state === 'finished' &&
    progress.length === 1 && !progress[0].loopRestart &&
    await read('document.getElementById("phase-chip").dataset.phase === "finished"'));

  // Simulate only published renderer events. No input hook or elevation.
  const compat = (status, gamepad = { source: 'keyboard', active: false }) => ({
    requested: true, gameCompatibility: true, compatibility: status, available: true,
    active: true, mode: 'input', gamepad
  });
  const state = (value, monitor) => send('axis:state', { ...rt.snapshot(), state: value, monitor });
  const pill = () => read("(() => { const el = document.getElementById('play-status'); return { text: el.textContent, tone: el.dataset.tone, passthrough: getComputedStyle(el).pointerEvents === 'none', mode: document.getElementById('overlay-root').dataset.mode }; })()");
  state('running', compat('starting'));
  await until(async () => (await pill()).text.includes('正在检查'), '兼容检查状态未显示');
  check('检查阶段不宣称正在识别输入', (await pill()).mode !== 'input');
  for (const [tag, label] of [['waitingFocus','切回鸣潮'], ['noEvents','尚未收到'], ['needsElevation','未启动'],
    ['unknown','无法确认'], ['unsupported','不支持'], ['backendError','读取失败'], ['disconnected','已断开']]) {
    send('axis:monitor', compat(tag));
    await until(async () => (await pill()).text.includes(label), '兼容界面未显示 ' + tag);
    const actual = await pill();
    check('兼容界面状态 ' + tag + ' 不抢占鼠标', actual.passthrough && actual.tone === (tag === 'noEvents' ? 'info' : 'warn'));
  }
  const mixed = compat('needsElevation', { source: 'mixed', active: true });
  send('axis:monitor', mixed);
  send('axis:warning', { kind: 'keyboard-compatibility', message: '不应被误呈现成按错' });
  await until(async () => (await pill()).text.includes('手柄仍可用'), '混合输入错误盖过了手柄');
  check('兼容键鼠未启动不影响手柄且不闪报按错', (await pill()).mode === 'input' && !(await pill()).text.includes('✕'));
  send('axis:monitor', compat('ready'));
  await until(async () => (await pill()).text.includes('兼容键鼠已就绪'), '就绪状态未显示');
  check('主进程确认就绪后才显示键鼠已就绪', (await pill()).mode === 'input');
  state('idle', compat('idle'));
  await until(async () => !(await pill()).text, '停止后的状态快照未清理提示');
  state('running', compat('off', { source: 'gamepad', active: true }));
  await until(async () => (await pill()).mode === 'input', '切换手柄未生效');
  check('切换手柄后不保留兼容键鼠提示', !(await pill()).text.includes('兼容键鼠'));
  state('idle', compat('off'));
};
