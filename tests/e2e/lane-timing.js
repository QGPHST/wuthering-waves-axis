'use strict';

// 通过 Chromium 输入路径验证拖动、捕获和取消，避免仅派发合成 dragstart 掩盖原生重排冲突。
module.exports = async function checkTiming(win, check) {
  const run = code => win.webContents.executeJavaScript(code);
  const send = (name, args) => win.webContents.debugger.sendCommand('Input.' + name, args);
  const saved = await run('({startupSteps: Timeline.getStartupSteps(), loopSteps: Timeline.getLoopSteps()})');
  const current = () => run(`(() => {
    const steps = Timeline.getSteps();
    return {
      times: Array.from(document.querySelectorAll('.lane-time'), el => el.textContent),
      badge: document.querySelector('.lane-shift')?.textContent,
      summary: document.querySelector('.tl-summary').textContent,
      interval: document.querySelector('.lane-current').textContent,
      previous: steps[1], duration: steps[2].duration, active: Timeline.cursorIndex(),
      undo: Timeline.canUndo(), redo: Timeline.canRedo(), count: steps.length,
      loop: Timeline.getLoopSteps(), revision: Timeline.getRevision()
    };
  })()`);
  let x, y;
  const mouse = (type, dx, modifiers = 0) => send('dispatchMouseEvent', {
    type, x: x + dx, y, modifiers, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1,
    clickCount: type === 'mouseMoved' ? 0 : 1
  });
  async function down(index, modifiers = 0) {
    const measured = await run(`(() => {
      const el = document.querySelector('.lane-step[data-index="${index}"]');
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return [Math.round(r.x + r.width / 2), Math.round(r.y + r.height / 2)];
    })()`);
    if (!measured) throw new Error('目标步骤未挂载: ' + index);
    [x, y] = measured;
    await mouse('mousePressed', 0, modifiers);
  }
  try {
    // 只让 Chromium 测试输入进入本窗口，避免桌面鼠标经过时混入另一组坐标。
    win.setIgnoreMouseEvents(true);
    await run(`(() => {
      const e = charId => ({type: 'skill', charId, action: 'resonance', duration: 1.6});
      Timeline.load({startupSteps: [
        {type: 'switch', to: 'shorekeeper', duration: 0.5},
        {...e('shorekeeper'), params: {duration: 1.6, hint: '保留'}},
        e('camellya'), {type: 'skill', charId: 'camellya', action: 'dodge', duration: 0.3}
      ], loopSteps: Timeline.getLoopSteps()}, {active: 'startup'});
    })()`);
    const before = await current();
    await down(2);
    await mouse('mouseMoved', -8);
    await mouse('mouseMoved', -16);
    const preview = await current();
    check('左拖预览 2.1 → 1.9 秒，后续刻度同步，松手前不写轴或历史',
      preview.times.join() === '0.0,0.5,1.9,3.5' && preview.badge?.includes('1.9s') &&
      preview.revision === before.revision && !preview.undo, JSON.stringify(preview.times));
    check('拖动时预览起止时间、启动段与总时长', preview.interval === '1.9s  →  3.5s' &&
      preview.summary.includes('3.8s') && preview.summary.includes('18.6s'), preview.summary);
    await mouse('mouseReleased', -16);
    const left = await current();
    check('只改前一步及 v4 耗时，保留 E 的时长、焦点、顺序、另一段与提示',
      left.previous.duration === 1.4 && left.previous.params.duration === 1.4 &&
      left.previous.params.hint === '保留' && left.duration === 1.6 && left.active === 2 &&
      left.count === 4 && !left.badge && left.revision === before.revision + 1 &&
      JSON.stringify(left.loop) === JSON.stringify(saved.loopSteps));
    await run('Timeline.undo()');
    const undo = await current();
    check('一轮拖动只需一次撤销', !undo.undo && undo.redo && undo.times[2] === '2.1');
    await down(2);
    await mouse('mouseMoved', 24);
    await send('dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await send('dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await mouse('mouseReleased', 24);
    const cancel = await current();
    check('Esc 取消恢复刻度并保留重做', !cancel.undo && cancel.redo && !cancel.badge &&
      cancel.times[2] === '2.1' && cancel.summary === undo.summary);
    await down(2);
    await mouse('mouseMoved', 16);
    await mouse('mouseReleased', 16);
    const right = await current();
    check('右拖延后至 2.3 秒，撤销和重做同步刻度', right.times.join() === '0.0,0.5,2.3,3.9' &&
      await run('Timeline.undo() && Timeline.redo()') && (await current()).times[2] === '2.3');
    await down(0);
    await mouse('mouseMoved', 24);
    await mouse('mouseReleased', 24);
    const first = await current();
    check('段首固定且不重排', first.times[0] === '0.0' && first.previous.params?.duration === 1.8);
    await down(1);
    await mouse('mouseReleased', 0);
    check('轻点仍选中步骤', (await current()).active === 1);
    await run(`document.querySelector('.lane-step[data-index="2"]').addEventListener('dragstart', e => {
      window.__reorder = JSON.parse(e.dataTransfer.getData('text/plain'));
      e.preventDefault();
      e.target.dispatchEvent(new DragEvent('dragend', { bubbles: true }));
    }, { once: true })`);
    await down(2, 1);
    await mouse('mouseMoved', 32, 1);
    await mouse('mouseReleased', 32, 1);
    check('Alt 拖动保留原生重排入口', await run(`window.__reorder?.type === 'reorder' &&
      window.__reorder.fromIndex === 2 && window.__reorder.fromSegment === 'startup'`));

    // 200 步虚拟分轨：只读快照与条件等待（不用固定延时、不重放输入）
    await run(`(() => {
      window.__laneA = {
        makeSteps() {
          return Array.from({length: 200}, () => ({
            type: 'skill', charId: 'camellya', action: 'normal', duration: 0.5
          }));
        },
        snapshot() {
          const box = document.getElementById('timeline-container');
          const track = box ? box.querySelector('.lane-track') : null;
          const el = track ? track.querySelector('.lane-step[data-index="199"]') : null;
          const column = track ? track.querySelector('.lane-column[data-index="199"]') : null;
          const curCol = track ? track.querySelector('.lane-column.current') : null;
          const loop = Timeline.getLoopSteps();
          const s198 = loop[198] || null;
          const s199 = loop[199] || null;
          let start199 = null;
          let norm198 = null;
          try {
            start199 = Number(Timeline.getLanes('loop').columns[199].start.toFixed(1));
          } catch (err) { start199 = null; }
          try {
            const normalized = s198 ? AxisFile.normalizeStep(s198, App.getTeam()) : null;
            norm198 = normalized ? normalized.duration : null;
          } catch (err) { norm198 = null; }
          let rect = null;
          let center = null;
          let visible = false;
          let hit = false;
          let hitClass = null;
          if (box && el) {
            const br = box.getBoundingClientRect();
            const r = el.getBoundingClientRect();
            rect = [r.left, r.top, r.width, r.height];
            const cx = Math.round(r.left + r.width / 2);
            const cy = Math.round(r.top + r.height / 2);
            center = [cx, cy];
            visible = r.width > 0 && r.height > 0 &&
              cx >= br.left && cx <= br.right && cy >= br.top && cy <= br.bottom;
            const h = document.elementFromPoint(cx, cy);
            hitClass = h ? (h.className || h.tagName) : null;
            hit = !!h && (h === el || el.contains(h));
          }
          const timeOf = col => col && col.querySelector('.lane-time') ? col.querySelector('.lane-time').textContent : null;
          const others = loop.every((s, i) => i === 198 ||
            (s.type === 'skill' && s.charId === 'camellya' && s.action === 'normal' &&
             s.duration === 0.5 && Object.keys(s).length === 4));
          return {
            active: Timeline.getActive(), cursor: Timeline.cursorIndex('loop'),
            startupLen: Timeline.getStartupSteps().length, loopLen: loop.length,
            trackSegment: track ? track.dataset.segment : null,
            trackLength: track ? track.dataset.length : null,
            cardMounted: !!el, columnMounted: !!column,
            currentIndex: curCol ? Number(curCol.dataset.index) : null,
            scrollLeft: box ? box.scrollLeft : null,
            rect, center, visible, hit, hitClass,
            time199: timeOf(column), currentTime: timeOf(curCol), start199,
            d198: s198 ? s198.duration : null,
            p198: s198 && s198.params && s198.params.duration != null ? s198.params.duration : null,
            s198Keys: s198 ? Object.keys(s198).sort().join(',') : null,
            s198Core: s198 ? [s198.type, s198.charId, s198.action].join('|') : null,
            norm198,
            d199: s199 ? s199.duration : null,
            s199Core: s199 ? [s199.type, s199.charId, s199.action].join('|') : null,
            others,
            canUndo: Timeline.canUndo(), canRedo: Timeline.canRedo(),
            badge: document.querySelector('.lane-shift') ? document.querySelector('.lane-shift').textContent : null,
            adjusting: box ? box.classList.contains('adjusting-time') : false
          };
        },
        waitStable(timeout) {
          return new Promise(resolve => {
            const deadline = performance.now() + (timeout || 2500);
            let prev = null;
            const tick = () => {
              const s = this.snapshot();
              const unmet = [];
              if (s.active !== 'loop') unmet.push('active=' + s.active);
              if (s.cursor !== 199) unmet.push('cursor=' + s.cursor);
              if (s.loopLen !== 200) unmet.push('loopLen=' + s.loopLen);
              if (s.trackSegment !== 'loop') unmet.push('segment=' + s.trackSegment);
              if (!s.cardMounted) unmet.push('cardMounted');
              if (!s.visible) unmet.push('notVisible');
              if (!s.hit) unmet.push('hit=' + s.hitClass);
              const sig = s.scrollLeft + '|' + (s.rect ? s.rect.join(',') : '');
              if (!unmet.length && prev === sig) {
                resolve({ ok: true, state: s });
                return;
              }
              prev = unmet.length ? null : sig;
              if (performance.now() >= deadline) {
                resolve({ ok: false, reason: unmet.join('; ') || 'scroll/rect not stable', state: s });
                return;
              }
              requestAnimationFrame(tick);
            };
            tick();
          });
        },
        waitFor(kind, timeout) {
          return new Promise(resolve => {
            const deadline = performance.now() + (timeout || 2500);
            const done = s => {
              if (kind === 'commit') {
                return s.d198 === 0.2 && s.norm198 === 0.2 && s.time199 === '99.2' &&
                  s.currentIndex === 199 && s.cardMounted && !s.adjusting && !s.badge;
              }
              if (kind === 'undo') {
                return s.d198 === 0.5 && s.norm198 === 0.5 && s.time199 === '99.5' &&
                  s.start199 === 99.5 && s.canUndo === false && s.canRedo === true;
              }
              if (kind === 'redo') {
                return s.d198 === 0.2 && s.norm198 === 0.2 && s.time199 === '99.2' &&
                  s.start199 === 99.2 && s.canUndo === true && s.canRedo === false;
              }
              return false;
            };
            const tick = () => {
              const s = this.snapshot();
              if (done(s)) { resolve({ ok: true, state: s }); return; }
              if (performance.now() >= deadline) {
                resolve({ ok: false, reason: kind + ' not reached', state: s });
                return;
              }
              requestAnimationFrame(tick);
            };
            tick();
          });
        }
      };
      return true;
    })()`);

    const trimState = s => s ? ({
      active: s.active, cursor: s.cursor, currentIndex: s.currentIndex,
      startupLen: s.startupLen, loopLen: s.loopLen, trackSegment: s.trackSegment,
      cardMounted: s.cardMounted, columnMounted: s.columnMounted, scrollLeft: s.scrollLeft,
      rect: s.rect, center: s.center, visible: s.visible, hit: s.hit, hitClass: s.hitClass,
      time199: s.time199, currentTime: s.currentTime, start199: s.start199,
      d198: s.d198, p198: s.p198, norm198: s.norm198, keys: s.s198Keys,
      d199: s.d199, others: s.others, canUndo: s.canUndo, canRedo: s.canRedo,
      badge: s.badge, adjusting: s.adjusting
    }) : null;

    async function verifyDrag(prefix, heading, ready, reason, beforeState) {
      check(prefix + '：' + heading,
        ready && beforeState.active === 'loop' && beforeState.cursor === 199 &&
        beforeState.startupLen === 0 && beforeState.loopLen === 200 &&
        beforeState.trackSegment === 'loop' && beforeState.cardMounted && beforeState.visible &&
        beforeState.hit && beforeState.time199 === '99.5' && beforeState.start199 === 99.5,
        JSON.stringify({ reason: reason || null, state: trimState(beforeState) }));
      await down(199);
      await mouse('mouseMoved', -24);
      await mouse('mouseReleased', -24);
      const committed = await run("window.__laneA.waitFor('commit', 2500)");
      const s = committed.state;
      check(prefix + '：拖后仍选中循环段索引 199，末步可见',
        committed.ok && s.active === 'loop' && s.cursor === 199 && s.currentIndex === 199 &&
        s.trackSegment === 'loop' && s.cardMounted && s.visible,
        JSON.stringify({ reason: committed.reason, state: trimState(s) }));
      check(prefix + '：索引 198 耗时 0.5 → 0.2，v4 字段约定保持',
        s.d198 === 0.2 && s.p198 === null && s.norm198 === 0.2 &&
        s.s198Keys === 'action,charId,duration,type' && s.s198Core === 'skill|camellya|normal',
        JSON.stringify({ reason: committed.reason, state: trimState(s) }));
      check(prefix + '：末步起点 99.5 → 99.2，末步耗时仍 0.5',
        s.time199 === '99.2' && s.currentTime === '99.2' && s.start199 === 99.2 &&
        s.d199 === 0.5 && s.s199Core === 'skill|camellya|normal',
        JSON.stringify({ reason: committed.reason, state: trimState(s) }));
      check(prefix + '：顺序、数量、启动段及其他步骤参数不变',
        committed.ok && s.loopLen === 200 && s.startupLen === 0 && s.others === true,
        JSON.stringify({ reason: committed.reason, state: trimState(s) }));
      const undoResult = await run('Timeline.undo()');
      const undone = await run("window.__laneA.waitFor('undo', 2500)");
      const u = undone.state;
      check(prefix + '：一次撤销恢复 0.5 秒与 99.5 起点，无额外历史，重做可用',
        undoResult === true && undone.ok && u.d198 === 0.5 && u.p198 === null && u.norm198 === 0.5 &&
        u.time199 === '99.5' && u.currentTime === '99.5' && u.start199 === 99.5 && u.d199 === 0.5 &&
        u.cursor === 199 && u.canUndo === false && u.canRedo === true,
        JSON.stringify({ undoResult, reason: undone.reason, state: trimState(u) }));
      const redoResult = await run('Timeline.redo()');
      const redone = await run("window.__laneA.waitFor('redo', 2500)");
      const rd = redone.state;
      check(prefix + '：重做恢复 0.2 秒与 99.2 起点',
        redoResult === true && redone.ok && rd.d198 === 0.2 && rd.norm198 === 0.2 &&
        rd.start199 === 99.2 && rd.time199 === '99.2' && rd.d199 === 0.5 &&
        rd.canUndo === true && rd.canRedo === false,
        JSON.stringify({ redoResult, reason: redone.reason, state: trimState(rd) }));
      await run('Timeline.undo()');
    }

    // 路径一 · 快速操作：载入并选中后立即按下拖动，不等待双帧稳定
    const fastInitial = await run(`(() => {
      Timeline.load({ loopSteps: window.__laneA.makeSteps() });
      AppStepPanel.setSelectedIndex(199);
      return window.__laneA.snapshot();
    })()`);
    await verifyDrag('快速操作', '刚载入时末步位于循环段、已挂载、可见可命中', true, '', fastInitial);

    // 路径二 · 稳定交互：等待末步挂载可见可命中，且滚动位置与矩形连续两帧稳定
    await run(`(() => {
      Timeline.load({ loopSteps: window.__laneA.makeSteps() });
      AppStepPanel.setSelectedIndex(199);
    })()`);
    const stable = await run('window.__laneA.waitStable(2500)');
    await verifyDrag('稳定交互', '末步位于循环段、已挂载、可见可命中且滚动位置与矩形连续两帧稳定',
      stable.ok, stable.reason, stable.state);

    // 拖动开始后实际改变滚动位置时，必须取消预览，松手也不能写入历史。
    const ready = await run('window.__laneA.waitStable(2500)');
    await down(199);
    await mouse('mouseMoved', -24);
    const scrolled = await run(`(async () => {
      const box = document.getElementById('timeline-container');
      const before = window.__laneA.snapshot();
      box.scrollLeft -= 16;
      const deadline = performance.now() + 2500;
      do {
        await new Promise(resolve => requestAnimationFrame(resolve));
      } while (box.classList.contains('adjusting-time') && performance.now() < deadline);
      const after = window.__laneA.snapshot();
      return before.adjusting && !!before.badge && before.scrollLeft !== after.scrollLeft &&
        !after.adjusting && !after.badge;
    })()`);
    await mouse('mouseReleased', -24);
    const cancelled = await run('window.__laneA.snapshot()');
    check('调时中实际滚动取消预览，松手不修改时长并保留重做',
      ready.ok && scrolled && cancelled.d198 === 0.5 && cancelled.time199 === '99.5' &&
      !cancelled.canUndo && cancelled.canRedo, JSON.stringify(trimState(cancelled)));
  } finally {
    try {
      await run(`(() => {
        const box = document.getElementById('timeline-container');
        if (box && typeof TimelineLaneTiming !== 'undefined') TimelineLaneTiming.cancel(box);
        delete window.__laneA;
        return true;
      })()`);
    } catch (err) { /* 页面关闭时忽略清理失败 */ }
    win.setIgnoreMouseEvents(false);
    await run('Timeline.load(' + JSON.stringify(saved) + ')');
  }
};
