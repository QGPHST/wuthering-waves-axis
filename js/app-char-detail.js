/* ============================================================
 * 鸣潮可视化排轴器 · 角色详情弹窗
 *
 * 从 app-roster.js 拆出:
 *   角色详情（头像 / 机制 / 技能卡）
 *   技能卡点击 → 追加到当前编辑段
 *   加入 / 移出队伍
 *
 * 依赖: CHARACTERS / Timeline / AppRoster（加入移出）/ AppShell
 * 注入: main.js 通过 init(bridge) 提供 els / getTeam / setTeam /
 *       onTeamChanged / openModal / closeModal / toast
 * ============================================================ */

const AppCharDetail = (function () {
  'use strict';

  let ctx = null;
  let detailCharId = null;

  const DETAIL_SKILLS = [
    { action: 'normal',    label: '普攻',     key: 'LMB' },
    { action: 'heavy',     label: '重击',     key: 'LMB 长按' },
    { action: 'dodge',     label: '闪避',     key: 'Shift / 右键' },
    { action: 'jump',      label: '跳跃',     key: 'Space' },
    { action: 'resonance', label: '共鸣技能', key: 'E' },
    { action: 'echo',      label: '声骸技能', key: 'Q' },
    { action: 'ultimate',  label: '共鸣解放', key: 'R' }
  ];

  function actionKeyText(action) {
    const row = DETAIL_SKILLS.find(item => item.action === action);
    return row ? row.key : '';
  }

  // 双键兼容形态同时显示两个按键（如共鸣技能（普攻）→ E / LMB）
  function extraKeyText(extra) {
    const actions = Array.isArray(extra.actions) && extra.actions.length ? extra.actions : [extra.action];
    return actions.map(action => actionKeyText(action)).filter(Boolean).join(' / ');
  }

  function init(bridge) {
    ctx = bridge;
  }

  function team() { return ctx.getTeam(); }

  function segmentName() {
    return Timeline.getActive() === 'startup' ? '启动轴 ×1' : '循环轴 ↻';
  }

  function iconHTML(src, fallback) {
    if (!src) return `<span>${esc(fallback)}</span>`;
    return `
      <img src="${esc(src)}" alt="" decoding="async" data-img-fallback="hide-show-next">
      <span style="display:none">${esc(fallback)}</span>
    `;
  }

  // 缺图回退的首字母：英文模式取英文标签首字母，避免出现中文「共 / 延 / 固」
  function fallbackInitial(label) {
    const text = typeof I18n !== 'undefined' ? I18n.translate(label) : label;
    return (text || label || '?').trim()[0] || '?';
  }

  function open(charId) {
    const char = getChar(charId);
    if (!char) return false;
    detailCharId = charId;
    render();
    ctx.openModal(ctx.els.modalChar);
    return true;
  }

  function render() {
    const char = getChar(detailCharId);
    if (!char) return;

    const els = ctx.els;
    const color = ELEMENT_COLOR[char.element];
    const inTeam = team().includes(char.id);
    els.charDetailTitle.textContent = char.name;

    const skillCards = DETAIL_SKILLS.map(row => {
      const iconSrc = resolveSkillIcon(char.id, row.action);
      const rowLabel = typeof actionLabelFor === 'function' ? actionLabelFor(char.id, row.action) : row.label;
      return `
        <div class="cd-skill" data-action="${row.action}">
          <div class="cd-skill-icon${row.action === 'heavy' ? ' is-heavy' : ''}" style="background:${color}22;border-color:${color}66">
            ${iconHTML(iconSrc, fallbackInitial(rowLabel))}
          </div>
          <div class="cd-skill-info">
            <div class="cd-skill-name">${rowLabel}</div>
            <div class="cd-skill-key">${row.key}</div>
          </div>
          <span class="cd-skill-add">＋ 加入轴</span>
        </div>
      `;
    }).join('');

    // 角色专属多形态招式（如赞妮的强化普攻 / 共鸣解放二段）：与标准卡片一样可点击加入轴
    const extraRows = typeof getCharacterExtraIcons === 'function'
      ? getCharacterExtraIcons(char.id) : [];
    const extraCards = extraRows.map(row => `
        <div class="cd-skill cd-extra-skill" data-action="${esc(row.action)}" data-variant="${esc(row.key)}" title="${esc(row.label)}">
          <div class="cd-skill-icon" style="background:${color}18;border-color:${color}44">
            ${iconHTML(row.src, fallbackInitial(row.label))}
          </div>
          <div class="cd-skill-info">
            <div class="cd-skill-name">${esc(row.label)}</div>
            <div class="cd-skill-key">${esc(extraKeyText(row))}</div>
          </div>
          <span class="cd-skill-add">＋ 加入轴</span>
        </div>
      `).join('');
    const extraSection = extraCards
      ? `<div class="cd-section">其他图标</div>
      <div class="cd-skills cd-extra-skills">${extraCards}</div>`
      : '';

    const marks = (char.marks || []).map(m => `<span class="cd-mark">${esc(m)}</span>`).join('');
    const notes = (char.notes || []).map(n => `<li>${esc(n)}</li>`).join('');
    const kit = char.kit;
    const kitHTML = kit
      ? `<div class="cd-section">机制</div>
         <div class="cd-kit">
           ${kit.resonance ? `<div class="cd-kit-row"><span class="cd-kit-label">共鸣技能</span><span class="cd-kit-text">${esc(kit.resonance)}</span></div>` : ''}
           ${kit.lib && kit.lib !== '—' ? `<div class="cd-kit-row"><span class="cd-kit-label">共鸣解放</span><span class="cd-kit-text">${esc(kit.lib)}</span></div>` : ''}
           <div class="cd-kit-row"><span class="cd-kit-label">延奏</span><span class="cd-kit-text">${esc(kit.outro)}</span></div>
           ${kit.core ? `<div class="cd-kit-row"><span class="cd-kit-label">核心</span><span class="cd-kit-text">${esc(kit.core)}</span></div>` : ''}
         </div>`
      : '<div class="cd-section">机制</div><div class="cd-kit-empty">机制数据待补充</div>';

    els.charDetailBody.innerHTML = `
      <div class="cd-header">
        <div class="cd-avatar" style="background:${color}">
          ${iconHTML(getAvatarPath(char.id), char.name[0])}
        </div>
        <div class="cd-headinfo">
          <div class="cd-name">
            ${esc(char.name)}
            <span class="char-rarity r${esc(char.rarity)}" title="${esc(char.rarity)} 星"><i class="rarity-star" aria-hidden="true"></i>${esc(char.rarity)}</span>
          </div>
          <div class="cd-tags">
            <span style="color:${elementInkColor(char.element)}">${esc(ELEMENT_LABEL[char.element])}</span>
            · ${esc(WEAPON_LABEL[char.weapon] || char.weapon)}
            · ${esc(char.role_label || ROLE_LABEL[char.role] || '辅助')}
          </div>
          ${marks ? `<div class="cd-marks">${marks}</div>` : ''}
        </div>
        <button class="btn ${inTeam ? 'ghost danger' : 'primary'}" id="cd-team-btn">
          ${inTeam ? '✓ 移出队伍' : '＋ 加入队伍'}
        </button>
      </div>

      <div class="cd-section">技能 / 普攻 (点击卡片追加到「${esc(segmentName())}」)</div>
      <div class="cd-skills">${skillCards}</div>

      ${extraSection}

      ${notes ? `<div class="cd-section">定位 / 备注</div><ul class="cd-list">${notes}</ul>` : ''}
      ${kitHTML}

      <div class="cd-status" id="cd-status"></div>
    `;

    // 技能卡 → 追加到轴（专属招式卡带 data-variant，沿用其基础动作的按键与模拟口径）
    els.charDetailBody.querySelectorAll('.cd-skill').forEach(card => {
      card.addEventListener('click', () => {
        addSkill(char.id, card.dataset.action, card.dataset.variant || '');
      });
    });

    // 加入 / 移出队伍
    const teamBtn = document.getElementById('cd-team-btn');
    teamBtn.addEventListener('click', () => {
      AppRoster.toggleChar(char.id);
      render();
    });
  }

  function close() {
    if (!ctx) return;
    detailCharId = null;
    if (ctx.els.charDetailBody) ctx.els.charDetailBody.innerHTML = '';
    ctx.closeModal(ctx.els.modalChar);
  }

  function addSkill(charId, action, variant) {
    const char = getChar(charId);
    const list = team();
    let joinedTeam = false;
    const extra = variant && typeof getExtraSkillIcon === 'function'
      ? getExtraSkillIcon(charId, variant) : null;
    const baseAction = extra ? extra.action : action;
    const step = { type: 'skill', charId, action: baseAction };
    if (extra) step.variant = extra.key;

    if (!list.includes(charId)) {
      if (list.length >= 3) {
        AppShell.alertDialog('队伍已满（固定3人）\n请先在左侧点角色右侧的 ✓ 移出一名角色');
        return;
      }
      list.push(charId);
      joinedTeam = true;
      ctx.setTeam(list);
      ctx.onTeamChanged();
    }

    // 上限校验统一走 Timeline.appendSafe
    if (!Timeline.appendSafe(step)) {
      AppShell.alertDialog(typeof I18n !== 'undefined'
        ? I18n.t('当前段最多 {n} 步', { n: Timeline.MAX_STEPS })
        : `当前段最多 ${Timeline.MAX_STEPS} 步`);
      return;
    }
    if (joinedTeam) render();

    const label = extra
      ? extra.label
      : (typeof actionLabelFor === 'function' ? actionLabelFor(charId, baseAction) : (ACTION_LABEL[baseAction] || baseAction));
    const status = document.getElementById('cd-status');
    if (status) {
      status.classList.add('on');
      status.textContent = `✅ 已追加到${segmentName()}: ${char.name} · ${label}（本段 ${Timeline.getSteps().length} 步）`;
    }

    const card = extra
      ? ctx.els.charDetailBody.querySelector(`.cd-skill[data-variant="${extra.key}"]`)
      : ctx.els.charDetailBody.querySelector(`.cd-skill[data-action="${baseAction}"]:not([data-variant])`);
    if (card) {
      card.classList.add('added');
      setTimeout(() => card.classList.remove('added'), 450);
    }
  }

  function bindEvents() {
    const els = ctx.els;
    if (!els.modalChar || !els.modalCharClose) return;
    els.modalCharClose.addEventListener('click', close);
    els.modalChar.addEventListener('click', (e) => {
      if (e.target === els.modalChar) close();
    });
  }

  return {
    init,
    bindEvents,
    open,
    render,
    close
  };
})();
