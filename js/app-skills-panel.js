/* ============================================================
 * 鸣潮可视化排轴器 · 技能面板（轴尾快捷区 / 统一工作区底栏）
 *
 * 经典布局: 当前队伍每个角色一行技能卡，点击/拖拽追加到当前段末尾。
 * 统一工作区（1.1.0 C2）: 只显示当前角色的一行技能（切人/E/Q/R/普攻/重击/闪避/跳跃/注释 + 角色专属多形态招式），
 *   点击插入到明确选中步骤之后（无选中追加段尾），拖拽沿用 skill-card 载荷。
 *   角色专属招式来自 CHARACTER_EXTRA_ICONS（第三列为共用的基础动作/按键），由 getCharacterExtraIcons 统一生成。
 *   插入接口 AppSkillsPanel.insertAction(payload, { segment, index }) 供 B2 落点调用；
 *   选中接口 AppSkillsPanel.selectCharacter(charId) 供 B2 分轨头像调用。
 *
 * 依赖: Timeline / AxisFile / data 层、AppShell.alertDialog / promptDialog
 * 注入: main.js 通过 init(bridge) 提供 els / getTeam / openModal / closeModal / toast
 * ============================================================ */

const AppSkillsPanel = (function () {
  'use strict';

  let ctx = null;
  let selectedCharId = '';
  let lastRenderKey = '';

  function init(bridge) {
    ctx = bridge;
  }

  function team() {
    return ctx && typeof ctx.getTeam === 'function' ? ctx.getTeam() : [];
  }

  function t(key, params) {
    return typeof I18n !== 'undefined' ? I18n.t(key, params) : key;
  }

  function isStudio() {
    return typeof AppEditorLayout !== 'undefined' &&
      typeof AppEditorLayout.isStudio === 'function' && AppEditorLayout.isStudio();
  }

  function segmentName(segment) {
    return (segment || Timeline.getActive()) === 'startup' ? '启动轴 ×1' : '循环轴 ↻';
  }

  function segmentSteps(segment) {
    return segment === 'startup' ? Timeline.getStartupSteps() : Timeline.getLoopSteps();
  }

  function getInsertAfterIndex(segment) {
    return AppStepPanel.getInsertAfterIndex(segment);
  }

  function notifyLimit() {
    const message = t('当前段已达上限 {n} 步', { n: Timeline.MAX_STEPS });
    if (ctx && typeof ctx.toast === 'function') ctx.toast(message);
    else if (typeof AppShell !== 'undefined' && typeof AppShell.toast === 'function') AppShell.toast(message);
  }

  /* ---------- 渲染 ---------- */

  function renderKey(selected, studio) {
    const list = selected.slice(0, 3);
    if (studio && typeof SkillsPanelModel !== 'undefined') {
      selectedCharId = SkillsPanelModel.resolveSelectedChar(selectedCharId, list);
    }
    const lang = typeof I18n !== 'undefined' ? I18n.getLang() : 'zh';
    const keyVer = typeof AppSettingsInput !== 'undefined' && AppSettingsInput.getKeymapVersion
      ? AppSettingsInput.getKeymapVersion() : 0;
    const icon = typeof getIconStyle === 'function' ? getIconStyle() : '';
    const pack = typeof CharacterPacks !== 'undefined' && CharacterPacks.getRevision
      ? CharacterPacks.getRevision() : 0;
    const segment = Timeline.getActive();
    const index = studio ? getInsertAfterIndex(segment) : -1;
    return JSON.stringify([studio, list, studio ? selectedCharId : '', segment, index, lang, keyVer, icon, pack, CharacterModes.current()]);
  }

  function appendModes(parent, char) {
    const choices = CharacterModes.list(char.id);
    if (!choices.length) return;
    const group = document.createElement('span');
    group.className = 'character-modes';
    group.dataset.modeChar = char.id;
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', char.name + ' · ' + t('模态切换'));
    const active = CharacterModes.current()[char.id];
    for (const choice of choices) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.mode = choice.id;
      button.textContent = t(choice.label);
      button.setAttribute('aria-pressed', String(active === choice.id));
      button.addEventListener('click', () => {
        App.setCharacterMode(char.id, choice.id);
        ctx.els.skillsPanel.querySelector('[data-mode-char="' + char.id + '"] [data-mode="' + choice.id + '"]')?.focus({ preventScroll: true });
      });
      group.appendChild(button);
    }
    parent.appendChild(group);
  }

  function render() {
    if (!ctx || !ctx.els || !ctx.els.skillsPanel) return;
    if (typeof SkillsBranches !== 'undefined') SkillsBranches.close();
    const panel = ctx.els.skillsPanel;
    const selected = team();
    const studio = isStudio();
    const key = renderKey(selected, studio);
    if (key === lastRenderKey) {
      if (studio) TimelineLaneView.syncCharacter(selectedCharId);
      return;
    }
    lastRenderKey = key;
    if (studio) {
      renderStudio(panel, selected);
      TimelineLaneView.syncCharacter(selectedCharId);
      return;
    }
    panel.classList.remove('c2-bar');
    renderClassic(panel, selected);
  }

  function renderClassic(panel, selected) {
    if (!selected.length) {
      panel.innerHTML = '<div class="empty">打开角色列表或点击空槽位添加角色</div>';
      return;
    }

    panel.innerHTML = '';
    const segHint = document.createElement('div');
    segHint.className = 'skills-seg-hint';
    segHint.innerHTML = `追加到 <b>${segmentName()}</b>`;
    panel.appendChild(segHint);

    selected.forEach(charId => {
      const char = getChar(charId);
      if (!char) return;
      const color = ELEMENT_COLOR[char.element] || ELEMENT_COLOR.neutral;
      const ink = elementInkColor(char.element);

      const title = document.createElement('div');
      title.className = 'skills-character';
      title.style.color = ink;
      title.textContent = `${char.name} · ${ELEMENT_LABEL[char.element]}`;
      appendModes(title, char);
      panel.appendChild(title);

      const grid = document.createElement('div');
      grid.className = 'skills-grid';
      const defs = [
        { action: 'switch', label: `切换到 ${char.name}`, subLabel: `切人键 ${switchKeyOf(selected, charId)} · 角色切换`,
          iconBg: 'var(--accent)', iconText: '切', iconSrc: ACTION_ICON_PATH.switch, isSwitch: true,
          dragPayload: { type: 'switch', to: charId } },
        { action: 'resonance', label: (typeof actionLabelFor === 'function' ? actionLabelFor(charId, 'resonance') : '共鸣技能') + ' (E)', subLabel: getSkillCdLabel(char.skills.resonance),
          iconText: 'E', iconSrc: resolveSkillIcon(charId, 'resonance'),
          dragPayload: { type: 'skill', charId, action: 'resonance' } },
        { action: 'echo', label: '声骸技能 (Q)', subLabel: '声骸主动技能',
          iconText: 'Q', iconSrc: resolveSkillIcon(charId, 'echo'),
          dragPayload: { type: 'skill', charId, action: 'echo' } },
        { action: 'ultimate', label: '共鸣解放 (R)', subLabel: getSkillCdLabel(char.skills.ultimate),
          iconText: 'R', iconSrc: resolveSkillIcon(charId, 'ultimate'),
          dragPayload: { type: 'skill', charId, action: 'ultimate' } },
        { action: 'normal', label: '普攻', subLabel: '普通攻击', iconText: '普', extraClass: 'studio-attack',
          iconSrc: resolveSkillIcon(charId, 'normal'), dragPayload: { type: 'skill', charId, action: 'normal' } },
        { action: 'heavy', label: '重击', subLabel: '蓄力重击', iconText: '重', extraClass: 'studio-attack',
          iconSrc: resolveSkillIcon(charId, 'heavy'), dragPayload: { type: 'skill', charId, action: 'heavy' } },
        { action: 'dodge', label: '闪避 (Shift / 右键)', subLabel: '通用动作', iconText: '闪',
          iconSrc: resolveSkillIcon(charId, 'dodge'), dragPayload: { type: 'skill', charId, action: 'dodge' } },
        { action: 'jump', label: '跳跃 (Space)', subLabel: '通用动作', iconText: '跳',
          iconSrc: resolveSkillIcon(charId, 'jump'), dragPayload: { type: 'skill', charId, action: 'jump' } }
      ].concat(extraDefsFor(char, selected));
      defs.forEach(def => {
        grid.appendChild(createSkillCard(Object.assign({ iconBg: color, charId }, def, {
          onClick: () => activateClassic(def.dragPayload)
        })));
      });
      panel.appendChild(grid);
    });
  }

  // 角色专属多形态招式（同按键多图标）：基础动作决定键位 / 时长 / 模拟口径
  function extraDefsFor(char, selected) {
    if (typeof getCharacterExtraIcons !== 'function') return [];
    const color = ELEMENT_COLOR[char.element] || ELEMENT_COLOR.neutral;
    return getCharacterExtraIcons(char.id).map(extra => {
      const actions = Array.isArray(extra.actions) && extra.actions.length ? extra.actions : [extra.action];
      const subLabel = actions.map(action => {
        const keyLabel = AppSettingsInput.stepKeyLabel(
          { type: 'skill', charId: char.id, action, variant: extra.key }, selected
        ) || '';
        const baseLabel = t(ACTION_LABEL[action] || action);
        return baseLabel + (keyLabel ? ' · ' + keyLabel : '');
      }).join(' / ');
      return {
        action: extra.action,
        variant: extra.key,
        label: t(extra.label),
        subLabel,
        iconBg: color,
        iconText: extra.label[0],
        iconSrc: extra.src,
        extraClass: 'sk-extra',
        dragPayload: { type: 'skill', charId: char.id, action: extra.action, variant: extra.key }
      };
    });
  }

  function switchKeyOf(selected, charId) {
    const slot = selected.indexOf(charId) + 1;
    return AppSettingsInput.stepKeyLabel({ type: 'switch', to: charId }, selected) || String(slot);
  }

  function renderStudio(panel, selected) {
    const list = selected.slice(0, 3);
    selectedCharId = SkillsPanelModel.resolveSelectedChar(selectedCharId, list);
    panel.classList.add('c2-bar');

    if (!list.length) {
      panel.innerHTML = `<div class="c2-empty skills-empty">
        <span class="c2-empty-text">${esc(t('队伍为空：点击空槽或打开角色抽屉添加角色'))}</span>
        <button type="button" class="btn outline c2-pick-team" data-c2-action="pick-team">${esc(t('选择角色'))}</button>
      </div>`;
      return;
    }

    const char = selectedCharId ? getChar(selectedCharId) : null;
    const segment = Timeline.getActive();
    const selectedIndex = getInsertAfterIndex(segment);
    const hintText = selectedIndex >= 0
      ? t('插入第 {n} 步后', { n: selectedIndex + 1 })
      : t('追加到段尾');
    const head = document.createElement('div');
    head.className = 'c2-skills-head';

    if (!char) {
      const title = document.createElement('div');
      title.className = 'skills-character c2-character';
      title.textContent = selectedCharId;
      const hint = document.createElement('div');
      hint.className = 'c2-insert-hint';
      hint.textContent = hintText;
      head.append(title, hint);
      const placeholder = document.createElement('div');
      placeholder.className = 'c2-missing-placeholder';
      placeholder.textContent = t('角色包未加载，保留槽位（{id}）', { id: selectedCharId });
      panel.replaceChildren(head, placeholder);
      return;
    }

    const color = ELEMENT_COLOR[char.element] || ELEMENT_COLOR.neutral;
    const ink = elementInkColor(char.element);
    const title = document.createElement('div');
    title.className = 'skills-character c2-character';
    title.style.color = ink;
    title.textContent = `${char.name} · ${ELEMENT_LABEL[char.element]}`;
    const hint = document.createElement('div');
    hint.className = 'c2-insert-hint' + (selectedIndex >= 0 ? ' is-selected' : '');
    hint.dataset.c2Hint = selectedIndex >= 0 ? 'after' : 'append';
    hint.dataset.insertIndex = selectedIndex >= 0 ? String(selectedIndex + 1) : '';
    hint.textContent = `${hintText} · ${segmentName(segment)}`;
    head.append(title);
    appendModes(head, char);
    head.append(hint);

    const grid = document.createElement('div');
    grid.className = 'skills-grid c2-grid';
    const keyLabel = switchKeyOf(list, char.id);
    const keyOf = action => AppSettingsInput.stepKeyLabel({ type: 'skill', charId: char.id, action }, list);
    const heavyKey = keyOf('heavy');
    const cards = [
      {
        action: 'switch', label: `切换到 ${char.name}`, keyLabel, cdText: '',
        iconBg: 'var(--accent)', iconText: '切', iconSrc: ACTION_ICON_PATH.switch, isSwitch: true,
        dragPayload: { type: 'switch', to: char.id }
      },
      {
        action: 'resonance', label: typeof actionLabelFor === 'function' ? actionLabelFor(char.id, 'resonance') : '共鸣技能', keyLabel: keyOf('resonance'),
        cdText: getSkillCdLabel(char.skills.resonance),
        iconBg: color, iconText: 'E', iconSrc: resolveSkillIcon(char.id, 'resonance'),
        dragPayload: { type: 'skill', charId: char.id, action: 'resonance' }
      },
      {
        action: 'echo', label: '声骸技能', keyLabel: keyOf('echo'), cdText: '',
        iconBg: color, iconText: 'Q', iconSrc: resolveSkillIcon(char.id, 'echo'),
        dragPayload: { type: 'skill', charId: char.id, action: 'echo' }
      },
      {
        action: 'ultimate', label: '共鸣解放', keyLabel: keyOf('ultimate'),
        cdText: getSkillCdLabel(char.skills.ultimate),
        iconBg: color, iconText: 'R', iconSrc: resolveSkillIcon(char.id, 'ultimate'),
        dragPayload: { type: 'skill', charId: char.id, action: 'ultimate' }
      },
      {
        action: 'normal', label: '普攻', keyLabel: keyOf('normal'), cdText: '',
        iconBg: color, iconText: '普', iconSrc: resolveSkillIcon(char.id, 'normal'), extraClass: 'studio-attack',
        dragPayload: { type: 'skill', charId: char.id, action: 'normal' }
      },
      {
        action: 'heavy', label: '重击', keyLabel: heavyKey ? t('长按') + ' ' + heavyKey : '', cdText: '',
        iconBg: color, iconText: '重', iconSrc: resolveSkillIcon(char.id, 'heavy'), extraClass: 'studio-attack',
        dragPayload: { type: 'skill', charId: char.id, action: 'heavy' }
      },
      {
        action: 'dodge', label: '闪避', keyLabel: keyOf('dodge'), cdText: '',
        iconBg: color, iconText: '闪', iconSrc: resolveSkillIcon(char.id, 'dodge'),
        dragPayload: { type: 'skill', charId: char.id, action: 'dodge' }
      },
      {
        action: 'jump', label: '跳跃', keyLabel: keyOf('jump'), cdText: '',
        iconBg: color, iconText: '跳', iconSrc: resolveSkillIcon(char.id, 'jump'),
        dragPayload: { type: 'skill', charId: char.id, action: 'jump' }
      },
      {
        action: 'note', label: '注释', keyLabel: '', cdText: '添加说明',
        iconBg: 'var(--ink-dim)', iconText: '注', iconSrc: ACTION_ICON_PATH.note,
        extraClass: 'sk-note', isNote: true
      }
    ];

    // 同基础动作的多个图标合并为一张主卡片的分支选项，顺序沿用基础卡原序
    const extras = typeof getCharacterExtraIcons === 'function' ? getCharacterExtraIcons(char.id) : [];
    const groups = SkillsPanelModel.groupSkillBranches(cards, extras);
    grid.style.setProperty('--skill-count', String(Math.max(1, groups.length)));
    groups.forEach(group => {
      const base = group.base;
      grid.appendChild(SkillsBranches.createCard(Object.assign({}, base, {
        charId: char.id,
        payload: base.dragPayload,
        variants: group.variants,
        onPick: (payload) => {
          if (base.isNote) requestNoteInsert();
          else insertAction(payload);
        }
      })));
    });

    panel.replaceChildren(head, grid);
  }

  function createSkillCard(options) {
    const el = document.createElement('div');
    const extra = options.extraClass ? ' ' + options.extraClass : '';
    el.className = 'skill-card' + (options.isSwitch ? ' sk-switch' : '') + extra;
    if (options.action) {
      el.dataset.c2Action = options.action;
      el.dataset.action = options.action;
    }
    if (options.variant) {
      el.dataset.c2Variant = options.variant;
      el.dataset.variant = options.variant;
    }
    if (options.charId) el.dataset.charId = options.charId;
    el.title = `${options.label} · ${options.subLabel}`;
    el.innerHTML = `
      <div class="sk-icon" style="background:${options.iconBg}">
        ${options.iconSrc ? `<img src="${esc(options.iconSrc)}" alt="" loading="lazy" decoding="async" data-img-fallback="remove">` : ''}
        <span>${esc(options.iconText)}</span>
      </div>
      <div class="sk-info">
        <div class="sk-name">${esc(options.label)}</div>
        <div class="sk-cd">${esc(options.subLabel)}</div>
      </div>`;

    const payload = options.dragPayload;
    if (payload && !options.isNote) {
      el.draggable = true;
      el.addEventListener('dragstart', (e) => {
        el.classList.add('dragging');
        e.dataTransfer.effectAllowed = 'copy';
        e.dataTransfer.setData('text/plain', JSON.stringify({
          source: 'skill-card',
          payload
        }));
      });
      el.addEventListener('dragend', () => el.classList.remove('dragging'));
    } else {
      el.draggable = false;
    }
    if (typeof options.onClick === 'function') el.addEventListener('click', options.onClick);
    return el;
  }

  /* ---------- C2 插入 / 选择接口 ---------- */

  function selectCharacter(charId) {
    const list = team();
    if (typeof charId !== 'string' || !charId || !list.includes(charId)) return false;
    selectedCharId = charId;
    if (isStudio()) render();
    return true;
  }

  function insertAction(payload, options) {
    const stepData = SkillsPanelModel.normalizePayload(payload);
    if (!stepData) return false;
    const opts = options && typeof options === 'object' ? options : {};
    const segment = opts.segment === undefined ? Timeline.getActive() : opts.segment;
    if (!SkillsPanelModel.isSegment(segment)) return false;
    const steps = segmentSteps(segment);
    const explicit = Object.prototype.hasOwnProperty.call(opts, 'index') &&
      opts.index !== undefined && opts.index !== null;
    const selectedIndex = explicit ? -1 : getInsertAfterIndex(segment);
    const plan = SkillsPanelModel.resolveInsertPosition({
      segment,
      segmentLength: steps.length,
      maxSteps: Timeline.MAX_STEPS,
      explicitIndex: explicit ? opts.index : undefined,
      selectedIndex
    });
    if (!plan.ok) {
      if (plan.reason === 'limit') notifyLimit();
      return false;
    }
    if (Timeline.getActive() !== plan.segment) Timeline.setActive(plan.segment);
    if (Timeline.getActive() !== plan.segment) return false;
    const inserted = Timeline.insertStep(plan.index, stepData);
    if (!inserted) return false;
    AppStepPanel.selectInsertedStep(plan.segment, plan.index);
    return true;
  }

  async function requestNoteInsert() {
    const segment = Timeline.getActive();
    if (!SkillsPanelModel.isSegment(segment)) return false;
    const plan = SkillsPanelModel.resolveInsertPosition({
      segment,
      segmentLength: segmentSteps(segment).length,
      maxSteps: Timeline.MAX_STEPS,
      selectedIndex: getInsertAfterIndex(segment)
    });
    if (!plan.ok) {
      if (plan.reason === 'limit') notifyLimit();
      return false;
    }
    if (typeof AppShell === 'undefined' || typeof AppShell.promptDialog !== 'function') return false;
    const targetChar = selectedCharId;
    const text = await AppShell.promptDialog('注释内容（例如：等变奏条满 / 开大前攒能量）', '', {
      title: '添加注释',
      placeholder: '输入注释文字'
    });
    const value = typeof text === 'string' ? text.trim() : '';
    if (!value) return false; // 取消 / 空白不写入
    // 提交时再核对目标段与队伍
    if (Timeline.getActive() !== plan.segment) return false;
    if (targetChar && (!team().includes(targetChar) || selectedCharId !== targetChar)) {
      if (ctx && typeof ctx.toast === 'function') ctx.toast(t('队伍已变化，未添加注释'));
      return false;
    }
    const ok = insertAction({ type: 'note', text: value }, { segment: plan.segment, index: plan.index });
    if (ok && ctx && typeof ctx.toast === 'function') {
      ctx.toast(`已添加注释步骤到${segmentName(plan.segment)}`);
    }
    return ok;
  }

  function activateClassic(payload) {
    if (!Timeline.appendSafe(payload)) {
      AppShell.alertDialog(`当前段已达上限 ${Timeline.MAX_STEPS} 步`);
      return false;
    }
    if (ctx.els.timelineContainer) ctx.els.timelineContainer.scrollLeft = ctx.els.timelineContainer.scrollWidth;
    return true;
  }

  /* ---------- 切人 / 注释入口 ---------- */

  function openChooseChar() {
    const selected = team();
    const els = ctx.els;
    if (!selected.length) {
      AppShell.alertDialog('请先在左侧选择队伍角色');
      return;
    }

    const index = isStudio() ? getInsertAfterIndex(Timeline.getActive()) : -1;
    els.chooseTitle.textContent = index < 0 ? `选择要切入的角色（追加到${segmentName()}）`
      : t('插入第 {n} 步后', { n: index + 1 }) + ' · ' + segmentName();
    els.chooseList.innerHTML = '';

    selected.forEach(id => {
      const char = getChar(id);
      if (!char) return;
      const item = document.createElement('button');
      item.className = 'choose-item';
      item.type = 'button';
      item.innerHTML = `<img src="${esc(getAvatarPath(id))}" alt="${esc(char.name)}">
        <div><div>${esc(char.name)}</div><small>${esc(ELEMENT_LABEL[char.element] || '')} · 切人键 ${esc(switchKeyOf(selected, id))}</small></div>`;
      item.addEventListener('click', () => {
        if (isStudio()) {
          if (!insertAction({ type: 'switch', to: id })) return;
        } else if (!Timeline.appendSafe({ type: 'switch', to: id })) {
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
    if (isStudio()) {
      await requestNoteInsert();
      return;
    }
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
    // 工作区 / 经典布局切换后重绘为对应形态（单行当前角色 / 队伍多行）
    const editor = document.querySelector('.page-editor');
    if (editor && typeof MutationObserver === 'function') {
      const observer = new MutationObserver(() => render());
      observer.observe(editor, { attributes: true, attributeFilter: ['data-layout'] });
    }
    if (els.skillsPanel) {
      els.skillsPanel.addEventListener('click', (e) => {
        if (!e.target || !e.target.closest) return;
        if (!e.target.closest('[data-c2-action="pick-team"]')) return;
        if (typeof AppCharacterDrawer !== 'undefined' && typeof AppCharacterDrawer.open === 'function') {
          AppCharacterDrawer.open();
        } else if (ctx.toast) {
          ctx.toast('点击上方空槽选择角色');
        }
      });
    }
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
    render,
    selectCharacter,
    insertAction,
    getSelectedCharacter: () => selectedCharId
  };
})();
