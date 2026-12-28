/* Skydive 文本交接。只读取当前轴快照，不控制游戏、键鼠或外部应用。 */
const Skydive = (function () {
  'use strict';

  const DEFAULT_ROUNDS = 3;
  let ctx, modal, task, strategy, finisher, plan, status, copy, save;

  const strategies = {
    strict: { label: '严格执行', limit: 1 },
    flexible: { label: '灵活执行', limit: 2 },
    fast: { label: '快速执行', limit: 3 }
  };

  function instructions(mode, allowFinisher) {
    const rules = [
      '执行策略：' + mode.label + '。先核对队伍、模态与键位，等我确认开始。只在鸣潮窗口有焦点时操作。未确认替换角色时不要套用旧轴。',
      '失焦、看不清、操作不受支持、我叫停或遇到手动暂停时立即停止。不要购买、消耗结晶波片、复活、领奖、重开或操作其他应用。',
      '启动轴一次，再按所列轮次执行循环轴。核对在场角色，必要时用队伍切人键。末列是参考耗时，长按另标。+ 为组合键，/ 为任选其一。LMB、RMB、MMB 为鼠标左、右、中键。'
    ];
    if (mode.limit === 1) {
      rules.push('按原步号逐步执行。角色或技能状态不符、动作效果无法确认时，立即停止并询问。');
    } else {
      rules.push(
        '预读下一组，同组普攻按次数连续衔接，每组最多' + mode.limit + '次。组内不逐键确认或播报，动作耗时不重复等待，不追赶漏按。危险信号立即打断。',
        mode.limit === 3
          ? '组间只快速扫视血量和目标，切人、长动画结束、受击恢复时重点核对。'
          : '每组结束检查角色、血量、目标和技能状态，条件明确就继续。',
        '低血量或即将受击时优先闪避或拉开。丢失目标时按明确的敌人方向箭头寻找，确认目标再攻击。脱险后从最近可执行步接续。',
        '共鸣解放未就绪时先跳过。若我指定优先释放，有安全目标时补一小组普攻再检查一次。仍未就绪则下次自然出手时复查，不空等。',
        '长动画或受击失控时暂停推进步号。恢复后只补一次明确失败且仍可用的关键动作。效果不明不盲补，后续依赖不明则停下询问。',
        '切人未成功时恢复控制后只重试一次。仍未切成时不要在错误角色上执行后续组，无法安全衔接就停下。'
      );
    }
    rules.push(
      allowFinisher
        ? '仅在敌方亮圈和 F 提示都明确对应处决时按一次 F。拾取、对话、领奖或含义不明时不按。'
        : '未授权处决，不额外按 F 交互。',
      '3/3、1/1 或暂时无敌人只表示阶段进度。新波 0/1 出现时继续同场挑战，不重置轮次。明确显示挑战完成或最终结算才报告成功。失败、倒地、轮次用尽或无法判断就停止并报告，不推测命中或攻击频率。'
    );
    return rules;
  }

  // 只折叠相邻且完全一致的基础普攻。条件、变量写入和原始步号间隙都是边界。
  function groupRows(rows, limit) {
    const lines = [];
    for (let i = 0; i < rows.length;) {
      const first = rows[i];
      let count = 1;
      while (first.simple && count < limit) {
        const next = rows[i + count];
        if (!next?.simple || next.number !== first.number + count ||
            next.action !== first.action || next.ms !== first.ms) break;
        count++;
      }
      const span = count === 1 ? '' : '–' + (first.number + count - 1);
      const repeat = count === 1 ? '' : ' ×' + count + '（每次 ' + first.ms + 'ms）';
      lines.push(first.number + span + '. ' + first.action + repeat + ' | ' + first.ms * count + 'ms');
      i += count;
    }
    return lines.join('\n');
  }
  let snapshot = null;
  let revision = 0;

  // 仅使用内置角色和动作表。导入数据中的轴名、角色包名称、注释和批注不拼入指令。
  function build(axis, daily, heavyMs, keymap, options = {}) {
    const mode = Object.hasOwn(strategies, options.strategy) ? strategies[options.strategy] : strategies.flexible;
    const modes = CharacterModes.normalize(axis.settings.characterModes, axis.team);
    const variables = AxisV4.normalizeVariables(axis.variables);
    const member = id => {
      const slot = axis.team.indexOf(id);
      const char = BASE_CHARACTERS.find(c => c.id === id);
      if (!id || slot < 0 || !char) throw Error('请先确认队伍，当前仅支持内置角色。');
      return (slot + 1) + '号 ' + char.name;
    };
    const key = step => {
      const label = AppSettingsInput.stepKeyLabel(step, axis.team, keymap);
      if (!label) throw Error('存在未绑定的操作，请检查键位。');
      return label;
    };
    const team = axis.team.map(id => {
      if (!id) return '空位';
      const mode = CharacterModes.list(id).find(m => m.id === modes[id]);
      return member(id) + (mode ? '（' + mode.label + '）' : '') + ' 切人键 ' + key({ type: 'switch', to: id });
    });
    let hasAction = false;
    function section(steps) {
      const rows = [];
      steps.forEach((step, i) => {
        if (!AxisV4.evaluate(step.condition, variables, axis.conditions)) return;
        const ms = Math.round(step.duration * 1000);
        let action;
        if (step.type === 'note') {
          action = step.advance === 'auto' ? '等待，不按键' : '暂停，等我确认后继续';
        } else if (step.type === 'switch') {
          action = '切换至 ' + member(step.to) + ' | ' + key(step);
          hasAction = true;
        } else {
          action = member(step.charId) + ' · ' + stepActionLabel(step);
          if (step.action === 'assist') action += ' | 随切人触发，不另按键';
          else {
            action += ' | ' + key(step);
            hasAction = true;
            if (step.action === 'heavy') {
              const hold = step.holdMs || heavyMs;
              action += hold ? ' 长按至少 ' + hold + 'ms' : ' 长按';
            }
          }
        }
        const simple = step.type === 'skill' && step.action === 'normal' && !step.variant &&
          !step.holdMs && !step.condition && !step.setVar && !step.anchor && !step.hint;
        rows.push({ number: i + 1, action, ms, simple });
        AxisV4.applySetVar(variables, step.setVar);
      });
      return groupRows(rows, mode.limit);
    }

    const lines = [
      'WWAxis · 鸣潮 · 键鼠方案',
      daily ? '请完成我指定的一项日常委托。先确认委托名称，按任务追踪前往目标，战斗时使用下方轴。委托完成即停止。'
        : '请仅协助我完成当前一场战斗，战斗结束即停止。',
      '队伍：' + team.join('；'),
      ...instructions(mode, options.finisher === true)
    ];
    const startup = section(axis.startupSteps);
    if (startup) lines.push('\n【启动轴 ×1】', startup);
    const rounds = axis.loop ? axis.loopCount || DEFAULT_ROUNDS : 1;
    const blocks = [];
    if (axis.loopSteps.length) {
      if (axis.loop && !axis.loopCount) lines.push('原轴为无限循环，本次最多 ' + rounds + ' 轮。');
      for (let round = 1; round <= rounds; round++) {
        const body = section(axis.loopSteps);
        if (!body) break;
        const previous = blocks[blocks.length - 1];
        if (previous && previous.body === body) previous.end = round;
        else blocks.push({ start: round, end: round, body });
      }
    }
    for (const { start, end, body } of blocks) {
      lines.push('\n【循环轴 第 ' + (start === end ? start : start + '–' + end) + ' 轮】', body);
    }
    if (!hasAction) throw Error('当前轴没有可执行的键鼠步骤。');
    lines.push('\n【计划结束】');
    return lines.join('\n');
  }

  function bind(bridge) {
    ctx = bridge;
    modal = ctx.els.modalSkydive;
    task = document.getElementById('skydive-task');
    strategy = document.getElementById('skydive-strategy');
    finisher = document.getElementById('skydive-finisher');
    plan = document.getElementById('skydive-plan');
    status = document.getElementById('skydive-status');
    copy = document.getElementById('skydive-copy');
    save = document.getElementById('skydive-save');
    modal.querySelector('.modal-close').addEventListener('click', () => ctx.closeModal(modal));
    modal.addEventListener('click', e => { if (e.target === modal) ctx.closeModal(modal); });
    for (const control of [task, strategy, finisher]) control.addEventListener('change', render);
    copy.addEventListener('click', async () => {
      const token = revision;
      try {
        await navigator.clipboard.writeText(plan.value);
        if (token === revision) status.textContent = I18n.t('指令已复制，请粘贴到 Skydive。');
      } catch {
        if (token !== revision || !modal.classList.contains('on')) return;
        plan.focus();
        plan.select();
        status.textContent = I18n.t('请按 Ctrl+C 手动复制。');
      }
    });
    save.addEventListener('click', () => {
      const file = new Blob([plan.value], { type: 'text/plain;charset=utf-8' });
      const link = document.createElement('a');
      link.href = URL.createObjectURL(file);
      link.download = 'WWAxis-Skydive-' + Date.now() + '.txt';
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    });
  }

  function render() {
    revision++;
    status.textContent = '';
    try {
      plan.value = build(snapshot.axis, task.value === 'daily', snapshot.heavyMs, snapshot.keymap, {
        strategy: strategy.value, finisher: finisher.checked
      });
    } catch (error) {
      plan.value = '';
      status.textContent = I18n.t(error.message);
    }
    plan.scrollTop = 0;
    copy.disabled = save.disabled = !plan.value;
  }

  async function open(axis) {
    if (!axis) return;
    if (!axis.startupSteps.length && !axis.loopSteps.length) return AppShell.alertDialog('当前轴是空的');
    const token = ++revision;
    let heavyMs = 300;
    const desktop = window.wwDesktop;
    let keymap = null;
    if (desktop) {
      try {
        const [play, bindings] = await Promise.all([desktop.getPlayOptions(), desktop.getKeymap()]);
        if (!Number.isFinite(play?.heavyHoldMs) || !bindings) throw Error('settings');
        heavyMs = play.heavyHoldMs;
        keymap = bindings;
      } catch {
        return ctx.toast(I18n.t('无法读取按键设置，请稍后重试。'));
      }
    }
    if (token !== revision) return;
    snapshot = { axis, heavyMs, keymap };
    task.value = 'battle';
    strategy.value = 'flexible';
    finisher.checked = false;
    render();
    ctx.openModal(modal);
  }

  return { bind, open, build };
})();
