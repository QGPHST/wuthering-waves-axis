/* 编辑页与经典全屏共用同一次模拟结果。目标轴长按段判定：启动轴、循环轴各自 ≤ 目标，不累加。 */
const TimelineSummary = (function () {
  'use strict';

  // 启动轴、循环轴各自的目标时长（秒）
  let target = 30;

  const SEG_KEYS = {
    startup: ['启动 {n} 步 ×1 · {time}s / {target}s', '启动 {n} 步 ×1 · {time}s / {target}s（超出）'],
    loop: ['循环 {n} 步 ↻ · {time}s / {target}s', '循环 {n} 步 ↻ · {time}s / {target}s（超出）']
  };

  function isOver(seconds) {
    return seconds > target + 1e-8;
  }

  function segmentLabel(segment, n, seconds) {
    const keys = SEG_KEYS[segment] || SEG_KEYS.loop;
    return I18n.t(keys[isOver(seconds) ? 1 : 0], { n, time: seconds.toFixed(1), target });
  }

  function totalLabel(seconds) {
    return I18n.t('总时长 {time}s', { time: seconds.toFixed(1) });
  }

  function splitSeconds(sim, segments) {
    const split = sim.snapshots[segments.startup.length - 1]?.end || 0;
    return { startup: split, loop: sim.totalTime - split };
  }

  function paintTotal(container) {
    const chip = container.querySelector('.sum-chip[data-total]');
    const label = chip && chip.querySelector('.sum-total');
    if (!label) return;
    const text = totalLabel(Number(chip.dataset.total) || 0);
    if (label.textContent !== text) label.textContent = text;
  }

  function paintSeg(chip, seconds) {
    chip.classList.toggle('over', isOver(seconds));
    const text = segmentLabel(chip.dataset.seg, Number(chip.dataset.n) || 0, seconds);
    if (chip.textContent !== text) chip.textContent = text;
  }

  // delta 只用于分轨拖动预览：按 dataset 基准临时加减，不写回 dataset
  function updateTarget(container, nextTarget, delta = 0, segment = '') {
    if (Number.isFinite(nextTarget) && nextTarget > 0) target = nextTarget;
    if (!container) return;
    const chip = container.querySelector('.sum-chip[data-total]');
    if (!chip) return;
    const label = chip.querySelector('.sum-total');
    if (label) {
      const text = totalLabel((Number(chip.dataset.total) || 0) + delta);
      if (label.textContent !== text) label.textContent = text;
    }
    ['startup', 'loop'].forEach(seg => {
      const el = container.querySelector('.sum-chip.seg[data-seg="' + seg + '"]');
      if (!el) return;
      const seconds = (Number(el.dataset.sec) || 0) + (delta && seg === segment ? delta : 0);
      paintSeg(el, seconds);
    });
  }

  function summaryKey(sim, segments) {
    const startup = segments.startup.length;
    const stacks = Object.keys(sim.stacks || {}).filter(key => sim.stacks[key])
      .map(key => key + ':' + sim.stacks[key]);
    const triggered = Object.keys(sim.triggeredCount || {})
      .map(name => name + ':' + sim.triggeredCount[name]);
    const warnings = (sim.warnings || []).length;
    return JSON.stringify([startup, segments.loop.length, stacks, triggered, warnings]);
  }

  function warnTitle(sim) {
    const warnings = sim.warnings || [];
    const first = warnings[0] || {};
    return [I18n.t('查看 {n} 条警告', { n: warnings.length }), first.label, first.msg].filter(Boolean).join(' · ');
  }

  // 时长短变化时复用摘要 DOM，仅更新总时长 / 分段用时 / 警告标题；结构变化返回 false 触发重建
  function refresh(el, sim, segments) {
    if (!el || el.dataset.sumKey !== summaryKey(sim, segments)) return false;
    const total = el.querySelector('.sum-chip[data-total]');
    if (!total) return false;
    total.dataset.total = String(sim.totalTime);
    const seconds = splitSeconds(sim, segments);
    for (const segment of ['startup', 'loop']) {
      const chip = el.querySelector('.sum-chip.seg[data-seg="' + segment + '"]');
      if (!chip) return false;
      chip.dataset.sec = String(seconds[segment]);
      chip.dataset.n = String(segments[segment].length);
      paintSeg(chip, seconds[segment]);
    }
    paintTotal(el);
    const warn = el.querySelector('.sum-warn');
    if (warn) {
      const title = warnTitle(sim);
      if (warn.title !== title) {
        warn.title = title;
        warn.setAttribute('aria-label', I18n.t('查看 {n} 条警告', { n: sim.warnings.length }));
      }
      const count = warn.querySelector('b');
      const text = String(sim.warnings.length);
      if (count && count.textContent !== text) count.textContent = text;
    }
    return true;
  }

  function segChip(segment, seconds, n) {
    const over = isOver(seconds) ? ' over' : '';
    return `<span class="sum-chip seg${over}" data-seg="${segment}" data-n="${n}" data-sec="${seconds}">${segmentLabel(segment, n, seconds)}</span>`;
  }

  function build(sim, segments) {
    const el = document.createElement('div');
    el.className = 'tl-summary';
    el.dataset.sumKey = summaryKey(sim, segments);
    const seconds = splitSeconds(sim, segments);
    const chips = [
      `<span class="sum-chip info" data-total="${sim.totalTime}" title="${I18n.t('启动轴与循环轴各自对比目标轴长，互不累加')}"><span class="ui-ico" data-ui="timer"></span><span class="sum-total">${totalLabel(sim.totalTime)}</span></span>`,
      segChip('startup', seconds.startup, segments.startup.length),
      segChip('loop', seconds.loop, segments.loop.length)
    ];

    Object.keys(sim.stacks).forEach(elKey => {
      const n = sim.stacks[elKey]; if (!n) return;
      const ae = getAnomalyEffect(elKey); if (!ae) return;
      const line = ELEMENT_COLOR[elKey] || ELEMENT_COLOR.neutral;
      chips.push(`<span class="sum-chip" style="color:${elementInkColor(elKey)};border-color:${line}66">${ae.name} ×${n}</span>`);
    });

    Object.keys(sim.triggeredCount).forEach(name => {
      chips.push(`<span class="sum-chip" style="color:var(--fusion)"><span class="ui-ico" data-ui="bolt"></span>${name} 触发 ×${sim.triggeredCount[name]}</span>`);
    });

    el.innerHTML = chips.join('');

    // 警告收敛为「图标 + 数量」: 点击切到右侧警告页
    const warnCount = sim.warnings.length;
    if (warnCount) {
      const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'sum-warn';
      btn.title = warnTitle(sim);
      btn.setAttribute('aria-label', I18n.t('查看 {n} 条警告', { n: warnCount }));
      btn.innerHTML = `<span class="ui-ico" data-ui="warning"></span><b>${warnCount}</b>`;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (typeof AppStepPanel !== 'undefined' && AppStepPanel.setInspectorTab) {
          AppStepPanel.setInspectorTab('warnings');
          const panel = document.getElementById('panel-warnings');
          if (panel) panel.scrollTop = 0;
        }
      });
      el.appendChild(btn);
    }
    return el;
  }


  return { build, refresh, updateTarget, segmentLabel };
})();
