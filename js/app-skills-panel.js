/* ============================================================
 * 鸣潮可视化排轴器 · 技能面板（轴尾快捷区）
 *
 * 从 app-roster.js 拆出，负责「当前队伍每个角色的技能卡」：
 *   点击 / 拖拽 → 追加到当前编辑段（启动轴 / 循环轴）
 *   切人弹窗、注释步骤入口
 *
 * 依赖: Timeline / AxisFile / data 层、AppShell.alertDialog / promptDialog
 * 注入: main.js 通过 init(bridge) 提供 els / getTeam / openModal / closeModal / toast
 * ============================================================ */

const AppSkillsPanel = (function () {
  'use strict';

  let ctx = null;

  function init(bridge) {
    ctx = bridge;
  }

  function team() {
    return ctx.getTeam();
  }

  function segmentName() {
    return Timeline.getActive() === 'startup' ? '启动轴 ×1' : '循环轴 ↻';
  }

  /* ---------- 技能面板 ---------- */

  function render() {
    const els = ctx.els;
    const selected = team();

    if (!selected.length) {
      els.skillsPanel.innerHTML = '<div class="empty">先在左侧选择至少一个角色</div>';
      return;
    }

    els.skillsPanel.innerHTML = '';

    // 当前编辑段提示: 点击/拖拽都会追加到这里
    const segHint = document.createElement('div');
    segHint.className = 'skills-seg-hint';
    segHint.innerHTML = `追加到 <b>${segmentName()}</b>`;
    els.skillsPanel.appendChild(segHint);

    // 对每个选中的角色,显示其技能 + 一个切换角色按钮
    selected.forEach(charId => {
      const char = getChar(charId);
      if (!char) return;
      const color = ELEMENT_COLOR[char.element] || ELEMENT_COLOR.neutral;
      const ink = elementInkColor(char.element);

      // 角色标题
      const title = document.createElement('div');
      title.style.cssText = `
        font-size:12px;font-weight:600;color:${ink};
        padding:10px 6px 6px;border-top:1px solid var(--border);
        margin-top:8px;width:100%
      `;
      title.textContent = `${char.name} · ${ELEMENT_LABEL[char.element]}`;
      els.skillsPanel.appendChild(title);

      const grid = document.createElement('div');
      grid.className = 'skills-grid';

      // 切换角色卡: 切人键默认绑定队伍槽位 1 / 2 / 3
      const switchSlot = selected.indexOf(charId) + 1;
      const switchKey = AxisFile.formatInputLabel(
        AxisFile.defaultInput({ type: 'switch', to: charId }, selected)
      ) || String(switchSlot);
      grid.appendChild(createSkillCard({
        label: `切换到 ${char.name}`,
        subLabel: `切人键 ${switchKey} · 角色切换`,
        iconBg: 'var(--accent)',
        iconText: '切',
        iconSrc: ACTION_ICON_PATH.switch,
        isSwitch: true,
        dragPayload: { type: 'switch', to: charId }
      }));

      // 共鸣技能 E
      grid.appendChild(createSkillCard({
        label: '共鸣技能 (E)',
        subLabel: getSkillCdLabel(char.skills.resonance),
        iconBg: color,
        iconText: 'E',
        iconSrc: resolveSkillIcon(charId, 'resonance'),
        dragPayload: { type: 'skill', charId, action: 'resonance' }
      }));

      // 声骸技能 Q
      grid.appendChild(createSkillCard({
        label: '声骸技能 (Q)',
        subLabel: '声骸主动技能',
        iconBg: color,
        iconText: 'Q',
        iconSrc: resolveSkillIcon(charId, 'echo'),
        dragPayload: { type: 'skill', charId, action: 'echo' }
      }));

      // 协奏技能
      grid.appendChild(createSkillCard({
        label: '协奏技能',
        subLabel: getSkillCdLabel(char.skills.assist),
        iconBg: color,
        iconText: '协',
        iconSrc: resolveSkillIcon(charId, 'assist'),
        dragPayload: { type: 'skill', charId, action: 'assist' }
      }));

      // 共鸣解放 R
      grid.appendChild(createSkillCard({
        label: '共鸣解放 (R)',
        subLabel: getSkillCdLabel(char.skills.ultimate),
        iconBg: color,
        iconText: 'R',
        iconSrc: resolveSkillIcon(charId, 'ultimate'),
        dragPayload: { type: 'skill', charId, action: 'ultimate' }
      }));

      // 闪避（通用按键: Shift 或鼠标右键）
      grid.appendChild(createSkillCard({
        label: '闪避 (Shift / 右键)',
        subLabel: '通用动作',
        iconBg: color,
        iconText: '闪',
        iconSrc: resolveSkillIcon(charId, 'dodge'),
        dragPayload: { type: 'skill', charId, action: 'dodge' }
      }));

      // 跳跃（通用按键: 空格）
      grid.appendChild(createSkillCard({
        label: '跳跃 (Space)',
        subLabel: '通用动作',
        iconBg: color,
        iconText: '跳',
        iconSrc: resolveSkillIcon(charId, 'jump'),
        dragPayload: { type: 'skill', charId, action: 'jump' }
      }));

      els.skillsPanel.appendChild(grid);
    });
  }

  function createSkillCard({ label, subLabel, iconBg, iconText, iconSrc, isSwitch, dragPayload }) {
    const el = document.createElement('div');
    el.className = 'skill-card' + (isSwitch ? ' sk-switch' : '');
    el.draggable = true;
    el.innerHTML = `
      <div class="sk-icon" style="background:${iconBg}">
        ${iconSrc ? `<img src="${iconSrc}" alt="" loading="lazy" decoding="async" data-img-fallback="remove">` : ''}
        <span>${iconText}</span>
      </div>
      <div class="sk-info">
        <div class="sk-name">${esc(label)}</div>
        <div class="sk-cd">${esc(subLabel)}</div>
      </div>
    `;

    el.addEventListener('dragstart', (e) => {
      el.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'copy';
      e.dataTransfer.setData('text/plain', JSON.stringify({
        source: 'skill-card',
        payload: dragPayload
      }));
    });
    el.addEventListener('dragend', () => el.classList.remove('dragging'));

    // 点击 = 追加到当前编辑段末尾（上限校验统一由 appendSafe 处理）
    el.addEventListener('click', () => {
      if (!Timeline.appendSafe(dragPayload)) {
        AppShell.alertDialog(`当前段已达上限 ${Timeline.MAX_STEPS} 步`);
        return;
      }
      ctx.els.timelineContainer.scrollLeft = ctx.els.timelineContainer.scrollWidth;
    });

    return el;
  }

  /* ---------- 切人 / 注释入口 ---------- */

  function openChooseChar() {
    const selected = team();
    const els = ctx.els;
    if (!selected.length) {
      AppShell.alertDialog('请先在左侧选择队伍角色');
      return;
    }

    els.chooseTitle.textContent = `选择要切入的角色（追加到${segmentName()}）`;
    els.chooseList.innerHTML = '';

    selected.forEach(id => {
      const char = getChar(id);
      if (!char) return;
      const item = document.createElement('button');
      item.className = 'choose-item';
      item.type = 'button';
      item.innerHTML = `<img src="${esc(getAvatarPath(id))}" alt="${esc(char.name)}">
        <div><div>${esc(char.name)}</div><small>${esc(ELEMENT_LABEL[char.element] || '')} · 切人键 ${selected.indexOf(id) + 1}</small></div>`;
      item.addEventListener('click', () => {
        if (!Timeline.appendSafe({ type: 'switch', to: id })) {
          ctx.toast(typeof I18n !== 'undefined'
            ? I18n.t('每段最多 {n} 步', { n: Timeline.MAX_STEPS })
            : `每段最多 ${Timeline.MAX_STEPS} 步`);
          return;
        }
        ctx.closeModal(els.modalChoose);
        ctx.toast(`已添加切人步骤：${char.name}`);
      });
      els.chooseList.appendChild(item);
    });

    ctx.openModal(els.modalChoose);
  }

  async function addNoteStep() {
    const text = await AppShell.promptDialog('注释内容（例如：等变奏条满 / 开大前攒能量）', '', {
      title: '添加注释',
      placeholder: '输入注释文字'
    });
    if (!text || !text.trim()) return;
    if (!Timeline.appendSafe({ type: 'note', text: text.trim() })) {
      ctx.toast(typeof I18n !== 'undefined'
        ? I18n.t('每段最多 {n} 步', { n: Timeline.MAX_STEPS })
        : `每段最多 ${Timeline.MAX_STEPS} 步`);
      return;
    }
    ctx.toast(`已添加注释步骤到${segmentName()}`);
  }

  /* ---------- 事件 ---------- */

  function bindEvents() {
    const els = ctx.els;
    if (els.btnAddSwitch) els.btnAddSwitch.addEventListener('click', openChooseChar);
    if (els.btnAddNote) els.btnAddNote.addEventListener('click', addNoteStep);
    if (els.modalChooseClose) {
      els.modalChooseClose.addEventListener('click', () => ctx.closeModal(els.modalChoose));
    }
    if (els.modalChoose) {
      els.modalChoose.addEventListener('click', (e) => {
        if (e.target === els.modalChoose) ctx.closeModal(els.modalChoose);
      });
    }
  }

  return {
    init,
    bindEvents,
    render
  };
})();
