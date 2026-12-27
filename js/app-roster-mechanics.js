/* ============================================================
 * 鸣潮可视化排轴器 · 队伍机制概览
 *
 * 从 js/app-roster.js 拆出（1.1.1 结构收尾）:
 *   队伍元素分布 / 异常效应覆盖 / 偏谐体系 / 同奏 / 骇破 / 变奏提示
 *
 * 判定口径统一来自 data/mechanics.js 的 teamMechanics。
 * ============================================================ */

const AppRosterMechanics = (function () {
  'use strict';

  let ctx = null;

  function init(bridge) {
    ctx = bridge;
  }

  function render() {
    const els = ctx.els;
    const selected = ctx.getTeam();
    if (!selected.length) {
      els.chainStatus.innerHTML = '<div style="color:var(--ink-mute)">选择角色后显示效应概览</div>';
      return;
    }

    const modes = CharacterModes.current();
    const chars = selected.map(id => CharacterModes.effective(getChar(id), modes)).filter(Boolean);
    const mech = teamMechanics(chars);

    // 统计元素分布
    const counts = {};
    chars.forEach(c => { counts[c.element] = (counts[c.element] || 0) + 1; });

    let html = '<div style="margin-bottom:8px;font-weight:600">队伍元素:</div>';
    Object.entries(counts).forEach(([el, cnt]) => {
      const line = ELEMENT_COLOR[el] || ELEMENT_COLOR.neutral;
      const ink = elementInkColor(el);
      html += `<span class="chain-element" style="background:${line}22;color:${ink};border:1px solid ${line}99">${ELEMENT_LABEL[el]} ×${cnt}</span> `;
    });

    // 6 种异常效应覆盖网格 (可视化队伍能打哪些 DoT)
    html += '<div style="margin-top:14px;font-weight:600;font-size:11px">异常效应覆盖:</div>';
    html += '<div class="effect-grid">';
    Object.keys(ANOMALY_EFFECTS).forEach(elKey => {
      const ae = ANOMALY_EFFECTS[elKey];
      const holders = mech.anomalies[elKey] ? mech.anomalies[elKey].holders : [];
      const covered = holders.length > 0;
      const line = ELEMENT_COLOR[elKey] || ELEMENT_COLOR.neutral;
      const ink = elementInkColor(elKey);
      const tip = covered
        ? holders.map(c => c.name).join('、') + ' 可施加' + ae.name
        : '队伍里没有能施加' + ae.name + '的角色';
      html += `<div class="effect-cell ${covered ? 'covered' : ''}" title="${tip}"
        style="${covered ? `color:${ink};border-color:${line}66` : ''}">
        ${ae.name}<small>${covered ? '可施加 · 上限' + ae.maxStack : '未覆盖'}</small>
      </div>`;
    });
    html += '</div>';

    // 互斥只看主动附加的偏移，响应卡片仍列出能响应干涉的队员。
    const zhenxieHolders = mech.zhenxie;
    const jixieHolders = mech.jixie;
    const branchCard = (branch, holders) => {
      const on = holders.length > 0;
      return `<div class="mech-card ${on ? 'on' : 'off'}">
        <div class="mech-card-head"><b>${branch.name}</b><span class="mech-state">${on ? '已组成' : '未组成'}</span></div>
        <small>${branch.desc}</small>
        <em>${on ? '响应角色：' + holders.map(c => c.name).join('、') : '缺少可响应「' + branch.name + '」的角色'}</em>
      </div>`;
    };
    html += `<div class="mech-section">
      <div class="mech-title">偏谐体系<span class="mech-sub">震谐 / 集谐互斥</span></div>
      <div class="mech-grid">
        ${branchCard(RESONANCE_BRANCHES.zhenxie, zhenxieHolders)}
        ${branchCard(RESONANCE_BRANCHES.jixie, jixieHolders)}
        ${mech.hengxie.length ? branchCard(RESONANCE_BRANCHES.hengxie, mech.hengxie) : ''}
      </div>
      ${mech.offsets.zhenxie.length && mech.offsets.jixie.length
        ? '<div class="mech-note danger">⚠️ 震谐与集谐互斥，同一敌人身上只能存在一个</div>'
        : ''}
    </div>`;

    // 同奏机制: 持有者(获得同奏) 与 可响应角色分开统计
    const concertHolders = mech.concert.holders;
    const concertResponders = mech.concert.responders;
    const concertOn = concertHolders.length > 0;
    let concertState = '未组成';
    if (concertOn) concertState = '已组成';
    else if (concertResponders.length) concertState = '缺少同奏持有者';
    html += `<div class="mech-section">
      <div class="mech-title">同奏机制</div>
      <div class="mech-grid">
        <div class="mech-card ${concertOn ? 'on' : 'off'}">
          <div class="mech-card-head"><b>${CONCERT_SYSTEM.name}</b><span class="mech-state">${concertState}</span></div>
          <small>${CONCERT_SYSTEM.desc}</small>
          <em>持有者：${concertHolders.length ? concertHolders.map(c => c.name).join('、') : '无'}</em>
          <em>可响应：${concertResponders.length
            ? concertResponders.map(c => c.name).join('、') + '（其他切人角色按游戏机制响应）'
            : '任意切人角色'}</em>
        </div>
      </div>
    </div>`;

    // 骇破标记
    const hackHolders = mech.hack;
    const hackOn = hackHolders.length > 0;
    html += `<div class="mech-section">
      <div class="mech-title">骇破标记</div>
      <div class="mech-grid">
        <div class="mech-card ${hackOn ? 'on' : 'off'}">
          <div class="mech-card-head"><b>${HACK_SYSTEM.name}</b><span class="mech-state">${hackOn ? '已组成' : '未组成'}</span></div>
          <small>${HACK_SYSTEM.desc}</small>
          <em>${hackOn ? '响应角色：' + hackHolders.map(c => c.name).join('、') : '缺少可触发「骇破」的角色'}</em>
        </div>
      </div>
    </div>`;

    // 变奏提示
    html += '<div style="margin-top:14px;font-weight:600;font-size:11px">变奏条提示:</div>';
    const hasOutput = chars.some(c => c.role === 'output');
    if (hasOutput) {
      html += '<div style="font-size:11px;color:var(--ink-dim);margin-top:3px">⚠️ 有输出角色,建议循环里卡着变奏条切人<br>满变奏切换 → 协奏技能威力大幅加强</div>';
    } else {
      html += '<div style="font-size:11px;color:var(--ink-dim);margin-top:3px">协奏技能正常释放,注意给队友充能</div>';
    }

    els.chainStatus.innerHTML = html;
  }

  return { init, render };
})();
