/* ============================================================
 * Electron 集成测试 · 录制返工回归（R2 目标文档保护）
 *
 * 真实主窗口 + 真实 registerAllIpc（倒计时注入 0 仅加速测试），
 * 输入监听使用只读桩喂入标准化事件。
 * 覆盖：同阵容不同文档、不同阵容、手工修改原轴、轴库载入、导入、
 * 非内容视图操作、取消重开、空录制、关闭准备、重复 done、过期 sessionId。
 * ============================================================ */

'use strict';

const electronModule = require('electron');
if (typeof electronModule === 'string' || !electronModule.app) {
  console.error('这个测试必须在 Electron 主进程里运行。');
  process.exit(1);
}
const { app } = electronModule;
const fs = require('fs');
const os = require('os');
const path = require('path');
const { once } = require('events');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'wwaxis-rec2-'));
const SHOT_DIR = process.env.RECORDING_REWORK_SHOT_DIR
  ? path.resolve(process.env.RECORDING_REWORK_SHOT_DIR) : '';
const OUT_DIR = process.env.RECORDING_REWORK_OUT_DIR
  ? path.resolve(process.env.RECORDING_REWORK_OUT_DIR) : '';
app.setPath('userData', path.join(TMP, 'userData'));
process.env.WW_AXIS_DATA_DIR = path.join(TMP, 'data');

let pass = 0;
let fail = 0;
function check(name, cond, detail) {
  if (cond) {
    pass += 1;
    console.log('  ✓ ' + name);
  } else {
    fail += 1;
    console.log('  ✗ ' + name + (detail ? ' → ' + detail : ''));
  }
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function waitFor(fn, name, timeout = 6000) {
  const end = Date.now() + timeout;
  let last = null;
  while (Date.now() < end) {
    try {
      last = await fn();
      if (last) return last;
    } catch (err) { last = err.message; }
    await sleep(40);
  }
  throw new Error('等待超时: ' + name + (last ? ' (' + JSON.stringify(last) + ')' : ''));
}

const TEAM = ['yinlin', 'changli', 'jiyan'];
const skill = (charId, action, duration) => ({ type: 'skill', charId, action, duration });
const switchStep = to => ({ type: 'switch', to, duration: 0.5 });

async function run() {
  const Windows = require('../../desktop/window-manager');
  const Settings = require('../../desktop/settings');
  const InputMonitor = require('../../desktop/input-monitor');
  const RecordIpc = require('../../desktop/ipc/record-ipc');
  const { createGamepadService } = require('../../desktop/gamepad/service');
  const { createRuntimeController } = require('../../desktop/runtime-controller');
  const registerAll = require('../../desktop/ipc/register-all');

  const backend = await require('../../server/server').createAppServer({ port: 0 });
  let hookCb = null;
  let hookRunning = false;
  InputMonitor.available = () => true;
  InputMonitor.status = () => ({ running: hookRunning, available: true, backend: 'uiohook-napi' });
  InputMonitor.prepareStart = () => InputMonitor.status().available && (!hookRunning || typeof hookCb === 'function');
  InputMonitor.start = cb => {
    hookCb = cb;
    hookRunning = true;
    return true;
  };
  InputMonitor.stop = () => { hookRunning = false; hookCb = null; };
  const fakeSdl = {
    init: () => true, quit() {}, poll() {}, listIds: () => [],
    describeId: () => ({ type: 0, name: 'none' }), open: id => id, close() {},
    isConnected: () => false, readButton: () => false, readAxis: () => 0
  };
  const service = createGamepadService({ loadNative: () => ({ ok: true, sdl: fakeSdl }) });
  Settings.init();
  Windows.init(backend.port);
  const sendToOverlay = (channel, payload) => {
    const win = Windows.getOverlayWindow();
    if (!win || win.isDestroyed() || win.webContents.isLoading()) return;
    win.webContents.send(channel, payload);
  };
  const controller = createRuntimeController({ Settings, Windows, service, sendToOverlay });
  controller.initRuntime();
  const dataGuard = require('../../desktop/update-data').createDataGuard({
    userDataDir: app.getPath('userData'), storeDir: backend.storeDir, appVersion: app.getVersion(),
    port: backend.port, originalPort: backend.port
  });
  registerAll({
    app, backend, controller, sendToOverlay, dataGuard,
    recordOptions: { countdownMs: 0 }
  });

  const mainWin = Windows.createMainWindow();
  const mainJs = code => mainWin.webContents.executeJavaScript(code);
  const overlayJs = code => Windows.getOverlayWindow().webContents.executeJavaScript(code);
  const snap = () => RecordIpc.getSnapshot();
  const waitPhase = phase => waitFor(
    () => (snap() && snap().phase === phase ? snap() : null), 'phase=' + phase, 6000);
  const shot = async name => {
    if (!SHOT_DIR) return;
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    fs.writeFileSync(path.join(SHOT_DIR, name), (await mainWin.webContents.capturePage()).toPNG());
  };

  const resetDoc = async (team, startupSteps, loopSteps, active) => {
    const result = await mainJs(`(() => {
      App.applyTeam(${JSON.stringify(team)});
      Timeline.load(${JSON.stringify({ startupSteps, loopSteps })}, {
        active: ${JSON.stringify(active || (loopSteps.length ? 'loop' : 'startup'))}
      });
      return { docId: Timeline.getDocumentId(), revision: Timeline.getRevision() };
    })()`);
    await sleep(160);
    return result;
  };
  const readState = () => mainJs(`(() => ({
    docId: Timeline.getDocumentId(),
    revision: Timeline.getRevision(),
    startup: Timeline.getStartupSteps(),
    loop: Timeline.getLoopSteps(),
    team: App.getTeam(),
    phase: AppRecorder.getPhase(),
    label: document.getElementById('ae-record').textContent.trim(),
    toast: document.getElementById('status-toast').textContent,
    doneCount: window.__doneLog.length
  }))()`);
  const clearToast = () => mainJs("document.getElementById('status-toast').textContent = ''; true");
  const feed = async event => { hookCb(event); await sleep(55); };
  const tap = async code => {
    await feed({ type: 'keydown', code });
    await feed({ type: 'keyup', code });
  };
  const openPrepare = async () => {
    await mainJs("document.getElementById('ae-record').click(); true");
    await waitFor(() => mainJs("document.getElementById('modal-record').classList.contains('on')"), '打开录制弹窗');
    await mainJs("document.getElementById('record-start').click(); true");
    await waitFor(async () => {
      if (await mainJs("document.getElementById('modal-ui-dialog').classList.contains('on')")) {
        await mainJs("document.getElementById('ui-dialog-ok').click(); true");
        return false;
      }
      return snap().phase === 'preparing';
    }, '进入录制准备');
    // R8-D2：等待渲染层 prepare() 完成（recordTarget 已绑定且准备提示已显示）后再允许启动/停止录制，
    // 避免主进程 record:done 早于 recordTarget 赋值时被 onDone 忽略（空录制提示竞态）。
    await waitFor(() => mainJs("document.getElementById('status-toast').textContent.includes('录制悬浮窗已打开')"),
      '录制准备提示就绪');
    return snap();
  };
  const startRecording = async () => {
    const result = await mainJs('wwDesktop.getRecordStatus().then(s => wwDesktop.recordStart(s.sessionId))');
    if (!result || !result.ok) throw new Error('启动录制失败: ' + JSON.stringify(result));
    await waitPhase('recording');
    await waitFor(() => hookRunning && typeof hookCb === 'function', '输入监听启动');
    return snap();
  };
  const stopRecording = async () => {
    const beforeDone = await mainJs('window.__doneLog.length');
    const result = await mainJs('wwDesktop.getRecordStatus().then(s => wwDesktop.recordStop(s.sessionId))');
    await waitFor(() => snap().phase === 'idle' && Windows.getStatus().visible === false, '停止并恢复', 8000);
    await waitFor(() => mainJs(`window.__doneLog.length > ${beforeDone}`), 'record:done 推送');
    await sleep(360);
    return result;
  };

  // A mismatched result must survive "later" and block a new recording.
  // Explicitly discard only this test's verified synthetic result through the UI.
  const settleProtectedResult = async name => {
    const before = await readState();
    const readPending = () => mainJs('wwDesktop.getRecordRecovery()');
    const modalOn = id => mainJs(`document.getElementById(${JSON.stringify(id)}).classList.contains('on')`);
    const click = id => mainJs(`document.getElementById(${JSON.stringify(id)}).click(); true`);
    await waitFor(() => modalOn('modal-record-recovery'), name + ' 显示恢复弹窗');
    const pending = await readPending();
    const done = await mainJs('window.__doneLog.at(-1)');
    if (!pending?.persisted || !done?.recoveryId || pending.recoveryId !== done.recoveryId ||
        pending.sessionId !== done.sessionId || !pending.target?.token ||
        pending.target.token !== done.target?.token || !pending.steps.length ||
        JSON.stringify(pending.steps) !== JSON.stringify(done.steps)) {
      throw Error(name + ': 未确认独立恢复副本与本次测试录制相符，拒绝处理');
    }
    await click('record-recovery-keep');
    await waitFor(async () => !await modalOn('modal-record-recovery'), name + ' 稍后处理');
    await click('ae-record');
    await waitFor(() => modalOn('modal-record-recovery'), name + ' 重开前保留恢复项');
    const retained = await readPending();
    check(name + ' 未处理时保留同一副本且不准开始新录制',
      retained?.recoveryId === pending.recoveryId && retained.persisted &&
      JSON.stringify(retained.steps) === JSON.stringify(pending.steps) && !await modalOn('modal-record'));
    if (retained?.recoveryId !== pending.recoveryId) throw Error(name + ': 恢复身份变化，拒绝放弃');
    await click('record-recovery-discard');
    await waitFor(() => modalOn('modal-ui-dialog'), name + ' 放弃前二次确认');
    await click('ui-dialog-ok');
    await waitFor(async () => (await readPending()) === null && !await modalOn('modal-record-recovery'),
      name + ' 显式放弃本次模拟录制');
    const after = await readState();
    check(name + ' 显式处理不修改当前文档',
      before.docId === after.docId && before.revision === after.revision &&
      JSON.stringify([before.team, before.startup, before.loop]) === JSON.stringify([after.team, after.startup, after.loop]));
  };

  let guardEvidence = null;
  try {
    await once(mainWin.webContents, 'did-finish-load');
    await waitFor(() => mainJs("typeof App !== 'undefined' && !!document.querySelector('.char-item')"), '主窗口载入', 15000);
    await sleep(500);
    if (await mainJs("!!document.getElementById('firstrun-start')")) {
      await mainJs("document.getElementById('firstrun-start').click(); true");
      await sleep(400);
    }
    await mainJs(`(() => {
      window.__doneLog = [];
      wwDesktop.onRecordDone(r => window.__doneLog.push(r));
      App.applyTeam(['yinlin', 'changli', 'jiyan']);
      Timeline.load({
        startupSteps: [{ type: 'skill', charId: 'yinlin', action: 'resonance', duration: 1.2 }],
        loopSteps: [{ type: 'switch', to: 'changli', duration: 0.5 }]
      }, { active: 'loop' });
      AppAxisEditor.open();
      return true;
    })()`);
    await sleep(300);
    guardEvidence = { verifiedAt: new Date().toISOString(), scenarios: {} };

    /* ---------- 1. 正常录制 ---------- */
    console.log('\n1. 正常录制生成轴');
    await resetDoc(TEAM, [skill('yinlin', 'resonance', 1.2)], [switchStep('changli')]);
    const normalTarget = await readState();
    await clearToast();
    await openPrepare();
    await startRecording();
    await tap('KeyE');
    await tap('KeyQ');
    await stopRecording();
    const normalAfter = await readState();
    const normalDone = await mainJs('window.__doneLog.at(-1)');
    check('正常录制成功后替换为目标文档的新轴并携带 sessionId',
      normalAfter.startup.length === 2 && normalAfter.loop.length === 0 &&
      normalAfter.toast.includes('已生成 2 步') && normalAfter.label === '记录操作' &&
      Number.isFinite(normalDone.sessionId) && normalDone.sessionId > 0 &&
      normalAfter.docId > normalTarget.docId,
      JSON.stringify({ after: normalAfter, done: normalDone }));
    guardEvidence.scenarios.normal = {
      target: normalTarget, after: { docId: normalAfter.docId, startup: normalAfter.startup.length, loop: normalAfter.loop.length },
      sessionId: normalDone.sessionId, toast: normalAfter.toast
    };
    const round1SessionId = normalDone.sessionId;

    /* ---------- 2. 重复完成通知 ---------- */
    console.log('\n2. 重复完成通知');
    await clearToast();
    const beforeDuplicate = await readState();
    await mainJs("document.getElementById('status-toast').textContent = 'dup-check'; true");
    mainWin.webContents.send('record:done', normalDone);
    await sleep(300);
    const afterDuplicate = await readState();
    check('重复完成通知被忽略，不重复生成轴也不改动提示',
      afterDuplicate.docId === beforeDuplicate.docId &&
      JSON.stringify(afterDuplicate.startup) === JSON.stringify(beforeDuplicate.startup) &&
      afterDuplicate.toast === 'dup-check' && afterDuplicate.phase === 'idle' &&
      afterDuplicate.startup.length === 2,
      JSON.stringify({ beforeDuplicate, afterDuplicate }));
    guardEvidence.scenarios.duplicateDone = {
      beforeDoc: beforeDuplicate.docId, afterDoc: afterDuplicate.docId,
      steps: afterDuplicate.startup.length, toast: afterDuplicate.toast
    };

    /* ---------- 3. 相同队伍、不同文档 ---------- */
    console.log('\n3. 相同阵容不同文档保护');
    await resetDoc(TEAM, [skill('yinlin', 'resonance', 1.2)], [switchStep('changli')]);
    const sameTeamTarget = await readState();
    await clearToast();
    await openPrepare();
    await startRecording();
    await tap('KeyE');
    const protectedSameTeam = await mainJs(`(() => {
      Timeline.load({ startupSteps: [], loopSteps: [{ type: 'note', text: 'protected' }] }, { active: 'loop' });
      return [Timeline.getDocumentId(), Timeline.getLoopSteps().length];
    })()`);
    await sleep(120);
    await stopRecording();
    const sameTeamAfter = await readState();
    check('相同阵容切换文档后录制结果不覆盖新文档并明确提示',
      sameTeamAfter.docId === protectedSameTeam[0] && sameTeamAfter.startup.length === 0 &&
      sameTeamAfter.loop.length === 1 && sameTeamAfter.loop[0].text === 'protected' &&
      sameTeamAfter.toast.includes('当前轴已切换') &&
      sameTeamAfter.toast.includes('未写入新轴') && sameTeamAfter.label === '记录操作',
      JSON.stringify({ target: sameTeamTarget, protectedSameTeam, after: sameTeamAfter }));
    guardEvidence.scenarios.sameTeamDifferentDocument = {
      targetDocId: sameTeamTarget.docId, protectedDocId: protectedSameTeam[0],
      afterDocId: sameTeamAfter.docId, startup: sameTeamAfter.startup.length,
      loop: sameTeamAfter.loop.map(s => s.text), toast: sameTeamAfter.toast
    };
    await shot('13-document-guard-toast.png');

    await settleProtectedResult('同阵容异文档');

    /* ---------- 4. 不同队伍、不同文档 ---------- */
    console.log('\n4. 不同阵容不同文档保护');
    await resetDoc(TEAM, [skill('yinlin', 'resonance', 1.2)], [switchStep('changli')]);
    await clearToast();
    await openPrepare();
    await startRecording();
    await tap('KeyE');
    const protectedOtherTeam = await mainJs(`(() => {
      App.applyTeam(['camellya', 'sanhua', 'shorekeeper']);
      Timeline.load({ startupSteps: [], loopSteps: [{ type: 'note', text: 'protected-team' }] }, { active: 'loop' });
      return [Timeline.getDocumentId(), Timeline.getLoopSteps().length];
    })()`);
    await sleep(120);
    await stopRecording();
    const otherTeamAfter = await readState();
    check('不同阵容且切换文档时保留新文档并提示队伍已切换',
      otherTeamAfter.docId === protectedOtherTeam[0] && otherTeamAfter.startup.length === 0 &&
      otherTeamAfter.loop.length === 1 && otherTeamAfter.loop[0].text === 'protected-team' &&
      otherTeamAfter.toast.includes('队伍已切换') &&
      otherTeamAfter.toast.includes('未写入当前轴'),
      JSON.stringify({ protectedOtherTeam, after: otherTeamAfter }));
    guardEvidence.scenarios.differentTeamDifferentDocument = {
      protectedDocId: protectedOtherTeam[0], afterDocId: otherTeamAfter.docId,
      team: otherTeamAfter.team, toast: otherTeamAfter.toast
    };

    await settleProtectedResult('异阵容异文档');

    /* ---------- 5. 录制期间手动修改原轴步骤 ---------- */
    console.log('\n5. 录制期间手动修改原轴步骤');
    await resetDoc(TEAM, [skill('yinlin', 'resonance', 1.2)], [switchStep('changli')]);
    const editTarget = await readState();
    await clearToast();
    await openPrepare();
    await startRecording();
    await tap('KeyE');
    const editResult = await mainJs(`(() => {
      const changed = Timeline.setStepDuration('startup', 0, 2.5);
      return {
        changed,
        docId: Timeline.getDocumentId(),
        revision: Timeline.getRevision(),
        duration: Timeline.getStartupSteps()[0].duration
      };
    })()`);
    await sleep(140);
    await stopRecording();
    const editAfter = await readState();
    check('录制期间原轴被编辑后不静默覆盖并保留编辑结果',
      editResult.changed === true && editAfter.docId === editTarget.docId &&
      editAfter.startup.length === 1 && editAfter.startup[0].duration === 2.5 &&
      editAfter.loop.length === 1 && editAfter.loop[0].to === 'changli' &&
      editAfter.toast.includes('已被修改') && editAfter.toast.includes('未覆盖当前轴'),
      JSON.stringify({ editTarget, editResult, after: editAfter }));
    guardEvidence.scenarios.manualEdit = {
      targetDocId: editTarget.docId, targetRevision: editTarget.revision,
      afterDocId: editAfter.docId, afterRevision: editResult.revision,
      duration: editAfter.startup[0].duration, toast: editAfter.toast
    };

    await settleProtectedResult('手工编辑');

    /* ---------- 6. 录制期间从轴库载入其他轴 ---------- */
    console.log('\n6. 录制期间从轴库载入其他轴');
    await resetDoc(TEAM, [skill('yinlin', 'resonance', 1.2)], [switchStep('changli')]);
    await clearToast();
    await openPrepare();
    await startRecording();
    await tap('KeyE');
    const libraryLoaded = await mainJs(`(() => {
      const axis = AppAxisFile.loadAxisIntoEditor({
        name: '库轴', team: ['yinlin', 'changli', 'jiyan'],
        startupSteps: [{ type: 'skill', charId: 'yinlin', action: 'echo', duration: 0.7, input: 'KeyQ' }],
        loopSteps: [{ type: 'note', text: '库轴循环', duration: 0.5 }],
        loop: true, settings: {}, variables: {}, conditions: [], loopCount: 0
      });
      return { ok: !!axis, docId: Timeline.getDocumentId(), startup: Timeline.getStartupSteps(), loop: Timeline.getLoopSteps() };
    })()`);
    await sleep(120);
    await stopRecording();
    const libraryAfter = await readState();
    check('录制期间从轴库载入其他轴后不覆盖已载入轴并提示',
      libraryLoaded.ok && libraryAfter.docId === libraryLoaded.docId &&
      libraryAfter.startup.length === 1 && libraryAfter.startup[0].action === 'echo' &&
      libraryAfter.loop.length === 1 && libraryAfter.loop[0].text === '库轴循环' &&
      libraryAfter.toast.includes('当前轴已切换') && libraryAfter.toast.includes('未写入新轴'),
      JSON.stringify({ libraryLoaded, after: libraryAfter }));
    guardEvidence.scenarios.libraryLoad = {
      loadedDocId: libraryLoaded.docId, afterDocId: libraryAfter.docId,
      startupAction: libraryAfter.startup[0] && libraryAfter.startup[0].action,
      toast: libraryAfter.toast
    };

    await settleProtectedResult('轴库载入');

    /* ---------- 7. 录制期间导入其他轴 ---------- */
    console.log('\n7. 录制期间导入其他轴');
    await resetDoc(TEAM, [skill('yinlin', 'resonance', 1.2)], [switchStep('changli')]);
    await clearToast();
    await openPrepare();
    await startRecording();
    await tap('KeyE');
    await mainJs(`(() => {
      const axis = AxisFile.create({
        name: '导入轴', team: ['yinlin', 'changli', 'jiyan'],
        startupSteps: [{ type: 'skill', charId: 'yinlin', action: 'ultimate', duration: 1.1, input: 'KeyR' }],
        loopSteps: [{ type: 'note', text: '导入轴循环', duration: 0.5 }],
        loop: true
      });
      AppAxisFile.importAxisFromText(AxisFile.serialize(axis), 'rework-import.wwaxis');
      return true;
    })()`);
    await waitFor(() => mainJs("document.getElementById('modal-ui-dialog').classList.contains('on')"), '导入提示弹窗');
    await mainJs("document.getElementById('ui-dialog-ok').click(); true");
    await sleep(180);
    const importedDoc = await mainJs('({ docId: Timeline.getDocumentId(), startup: Timeline.getStartupSteps(), loop: Timeline.getLoopSteps() })');
    await stopRecording();
    const importAfter = await readState();
    check('录制期间导入其他轴后不覆盖已导入轴并提示',
      importAfter.docId === importedDoc.docId && importAfter.startup.length === 1 &&
      importAfter.startup[0].action === 'ultimate' &&
      importAfter.loop.length === 1 && importAfter.loop[0].text === '导入轴循环' &&
      importAfter.toast.includes('当前轴已切换'),
      JSON.stringify({ importedDoc, after: importAfter }));
    guardEvidence.scenarios.importAxis = {
      importedDocId: importedDoc.docId, afterDocId: importAfter.docId,
      startupAction: importAfter.startup[0] && importAfter.startup[0].action,
      toast: importAfter.toast
    };

    await settleProtectedResult('导入文档');

    /* ---------- 8. 仅视图切换 / 滚动 / 窗口缩放不应误判 ---------- */
    console.log('\n8. 视图 / 滚动 / 窗口缩放非内容操作');
    await resetDoc(TEAM, [skill('yinlin', 'resonance', 1.2)], [switchStep('changli')]);
    const viewTarget = await readState();
    await clearToast();
    await openPrepare();
    await startRecording();
    await tap('KeyE');
    await mainJs(`(() => {
      Timeline.setViewMode('keys');
      AppAxisEditor.renderInline(document.getElementById('timeline-container'));
      Timeline.setActive('startup');
      Timeline.setActive('loop');
      Timeline.setPxPerSec(60);
      Timeline.toggleSelection('loop', 0);
      Timeline.clearSelection();
      const c = document.getElementById('timeline-container');
      if (c) { c.scrollLeft = 240; c.scrollTop = 80; }
      window.dispatchEvent(new Event('resize'));
      return true;
    })()`);
    mainWin.setSize(1000, 700);
    await sleep(220);
    mainWin.setSize(1180, 760);
    await sleep(220);
    const viewMid = await mainJs('({ revision: Timeline.getRevision(), docId: Timeline.getDocumentId() })');
    check('视图切换 / 滚动 / 窗口缩放不改变 Timeline 编辑版本',
      viewMid.revision === viewTarget.revision && viewMid.docId === viewTarget.docId,
      JSON.stringify({ target: viewTarget, mid: viewMid }));
    await stopRecording();
    const viewAfter = await readState();
    check('仅视图操作期间录制的轴可正常生成',
      viewAfter.startup.length === 1 && viewAfter.loop.length === 0 &&
      viewAfter.toast.includes('已生成 1 步'),
      JSON.stringify({ viewTarget, viewMid, viewAfter }));
    guardEvidence.scenarios.nonContentOperations = {
      targetDocId: viewTarget.docId, targetRevision: viewTarget.revision,
      midDocId: viewMid.docId, midRevision: viewMid.revision,
      startup: viewAfter.startup.length, toast: viewAfter.toast
    };

    /* ---------- 9. 取消后重新开始录制（含目标文档更新） ---------- */
    console.log('\n9. 取消后重新开始录制');
    await resetDoc(TEAM, [skill('yinlin', 'resonance', 1.2)], [switchStep('changli')]);
    const cancelTarget = await readState();
    await clearToast();
    await openPrepare();
    await overlayJs("document.getElementById('record-prep-cancel').click(); true");
    await waitFor(() => snap().phase === 'idle' && Windows.getStatus().visible === false, '取消准备');
    await sleep(120);
    const cancelMid = await readState();
    check('取消准备不修改原轴并回到空闲',
      cancelMid.docId === cancelTarget.docId && cancelMid.startup.length === 1 &&
      cancelMid.loop.length === 1 && cancelMid.phase === 'idle' && cancelMid.label === '记录操作');
    const newDoc = await resetDoc(TEAM, [skill('yinlin', 'echo', 1.0)], []);
    await clearToast();
    await openPrepare();
    await startRecording();
    await tap('KeyE');
    await tap('KeyQ');
    await stopRecording();
    const restartAfter = await readState();
    check('取消后重新开始录制可写入新的目标文档',
      restartAfter.startup.length === 2 && restartAfter.loop.length === 0 &&
      restartAfter.toast.includes('已生成 2 步'),
      JSON.stringify({ cancelTarget, newDoc, restartAfter }));
    guardEvidence.scenarios.cancelRestart = {
      cancelTargetDocId: cancelTarget.docId, afterCancelDocId: cancelMid.docId,
      newDocId: newDoc.docId, appliedStartup: restartAfter.startup.length
    };

    /* ---------- 10. 空录制不覆盖并清理目标 ---------- */
    console.log('\n10. 空录制与目标清理');
    await resetDoc(TEAM, [skill('yinlin', 'resonance', 1.2)], [switchStep('changli')]);
    const emptyTarget = await readState();
    await clearToast();
    await openPrepare();
    await startRecording();
    await stopRecording();
    const emptyAfter = await readState();
    check('空录制不覆盖原轴并提示没有记录到操作',
      emptyAfter.docId === emptyTarget.docId && emptyAfter.startup.length === 1 &&
      emptyAfter.loop.length === 1 && emptyAfter.toast.includes('没有记录到操作'),
      JSON.stringify({ emptyTarget, emptyAfter }));
    guardEvidence.scenarios.emptyRecording = {
      targetDocId: emptyTarget.docId, afterDocId: emptyAfter.docId,
      startup: emptyAfter.startup.length, toast: emptyAfter.toast
    };

    /* ---------- 11. 准备阶段关闭悬浮窗清理目标 ---------- */
    console.log('\n11. 关闭准备悬浮窗清理目标');
    await resetDoc(TEAM, [skill('yinlin', 'resonance', 1.2)], [switchStep('changli')]);
    const closeTarget = await readState();
    await clearToast();
    await openPrepare();
    await overlayJs("document.getElementById('btn-overlay-close').click(); true");
    await waitFor(() => snap().phase === 'idle' && Windows.getStatus().visible === false, '关闭准备悬浮窗');
    await sleep(140);
    const closeAfter = await readState();
    check('准备阶段关闭悬浮窗取消录制且不改轴、不产生 done',
      closeAfter.docId === closeTarget.docId && closeAfter.phase === 'idle' &&
      closeAfter.startup.length === 1 && closeAfter.loop.length === 1 &&
      closeAfter.doneCount === closeTarget.doneCount, JSON.stringify({ closeTarget, closeAfter }));
    guardEvidence.scenarios.closePrepare = {
      targetDocId: closeTarget.docId, afterDocId: closeAfter.docId,
      doneDelta: closeAfter.doneCount - closeTarget.doneCount
    };

    /* ---------- 12. 过期 sessionId 完成通知不污染新一轮 ---------- */
    console.log('\n12. 过期 sessionId 完成通知');
    await resetDoc(TEAM, [skill('yinlin', 'resonance', 1.2)], [switchStep('changli')]);
    await clearToast();
    await openPrepare();
    const newRound = await startRecording();
    await tap('KeyE');
    const beforeStale = await readState();
    for (const sessionId of [undefined, null, 0, String(newRound.sessionId), -1, 1.5]) {
      mainWin.webContents.send('record:done', {
        ok: true, sessionId, team: TEAM, steps: [skill('yinlin', 'echo', 1.0)]
      });
    }
    mainWin.webContents.send('record:done', {
      ok: true, reason: 'manual', sessionId: round1SessionId,
      team: TEAM, count: 1, elapsedMs: 100,
      steps: [skill('yinlin', 'echo', 1.0)]
    });
    await sleep(260);
    const afterStale = await readState();
    const mainPhaseAfterStale = snap().phase;
    check('过期 sessionId 完成通知被忽略，不结束当前录制也不写轴',
      newRound.sessionId !== round1SessionId &&
      afterStale.phase === 'recording' && mainPhaseAfterStale === 'recording' &&
      afterStale.docId === beforeStale.docId &&
      JSON.stringify(afterStale.startup) === JSON.stringify(beforeStale.startup) &&
      afterStale.label === '停止记录',
      JSON.stringify({ round1SessionId, newSession: newRound.sessionId, afterStale, mainPhaseAfterStale }));
    await tap('KeyQ');
    await stopRecording();
    const staleThenFinish = await readState();
    check('忽略过期通知后当前新一轮录制仍可正常生成轴',
      staleThenFinish.startup.length === 2 && staleThenFinish.loop.length === 0 &&
      staleThenFinish.toast.includes('已生成 2 步') && staleThenFinish.label === '记录操作',
      JSON.stringify(staleThenFinish));
    guardEvidence.scenarios.staleSessionDone = {
      oldSessionId: round1SessionId, newSessionId: newRound.sessionId,
      phaseAfterStale: afterStale.phase, mainPhaseAfterStale,
      finalStartup: staleThenFinish.startup.length, toast: staleThenFinish.toast
    };

    if (OUT_DIR) {
      fs.mkdirSync(OUT_DIR, { recursive: true });
      fs.writeFileSync(path.join(OUT_DIR, 'document-guard.json'),
        JSON.stringify(guardEvidence, null, 2));
    }
    console.log(`\n录制返工 R2 E2E: ${pass + fail} 项 · 通过 ${pass} · 失败 ${fail}`);
    if (fail) process.exitCode = 1;
  } finally {
    try { Windows.closeOverlay(); } catch (err) { /* 忽略 */ }
    try { controller.dispose(); } catch (err) { /* 忽略 */ }
    try { if (mainWin && !mainWin.isDestroyed()) mainWin.destroy(); } catch (err) { /* 忽略 */ }
    try { backend.server.close(); } catch (err) { /* 忽略 */ }
  }
}

setTimeout(() => { console.error('录制返工 E2E 总超时'); app.exit(1); }, 120000).unref();
app.whenReady().then(run).then(() => app.exit(process.exitCode || 0), err => {
  console.error(err);
  app.exit(1);
});
