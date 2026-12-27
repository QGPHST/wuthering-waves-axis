/* 当前段只读计时预览。输入为 AxisFile.create 产生的快照。 */
const Practice = (function () {
  'use strict';

  function plan(axis, segment) {
    const steps = segment === 'startup' ? axis.startupSteps : axis.loopSteps;
    const vars = AxisV4.normalizeVariables(axis.variables);
    const entries = [];
    // 和安全计时一样，条件未满足的步骤既不占时间也不写变量。
    steps.forEach((step, index) => {
      if (!AxisV4.evaluate(step.condition, vars, axis.conditions)) return;
      const ms = Math.round(Math.min(60, Math.max(0.1, step.duration)) * 1000);
      entries.push({ step, index, ms });
      AxisV4.applySetVar(vars, step.setVar);
    });
    return { segment, team: axis.team, length: steps.length, entries };
  }

  // 一个播放器最多持有一个计时器。暂停时保留本步剩余时长。
  function player(entries, onStep, onEnd, clock = {
    now: () => performance.now(),
    schedule: (fn, ms) => setTimeout(fn, ms),
    cancel: id => clearTimeout(id)
  }) {
    let index = -1;
    let timer = null;
    let deadline = 0;
    let remaining = 0;
    let stopped = false;

    function clear() {
      if (timer !== null) clock.cancel(timer);
      timer = null;
    }
    function stop() {
      stopped = true;
      clear();
    }
    function resume() {
      deadline = clock.now() + remaining;
      timer = clock.schedule(next, remaining);
    }
    function next() {
      if (stopped) return;
      timer = null;
      index++;
      if (index === entries.length) {
        stop();
        onEnd();
        return;
      }
      remaining = entries[index].ms;
      resume();
      onStep(index);
    }
    function start() {
      if (!stopped && index === -1) next();
    }
    function toggle() {
      if (stopped || index < 0) return;
      if (timer === null) resume();
      else {
        remaining = Math.max(0, deadline - clock.now());
        clear();
      }
    }
    return { start, toggle, stop, paused: () => timer === null };
  }

  return { plan, player };
})();
