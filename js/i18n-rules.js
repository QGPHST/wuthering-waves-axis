/* ============================================================
 * 鸣潮可视化排轴器 · 中英组合文案规则
 *
 * 渲染模板里带变量（角色名 / 步数 / 槽位）的句子无法整句命中，
 * 这里用正则匹配中文原文并返回英文结果；原文仍保存在 DOM 里，
 * 切回中文时由 I18n 还原。
 *
 * 依赖: js/i18n.js 的 I18n.translate（调用时才会用到，加载阶段不访问）
 * 加载顺序: i18n-rules.js → i18n.js
 * ============================================================ */

const I18N_RULES = (function () {
  'use strict';

  function tr(value) {
    return typeof I18n !== 'undefined' ? I18n.translate(value) : value;
  }

  function nameList(value) {
    return String(value || '')
      .split('、')
      .map(name => tr(name.trim()))
      .join(', ');
  }

  return [
    [/^技能 \/ 普攻 \(点击卡片追加到「(.+)」\)$/,
      (m, seg) => `Skills / Basic Attacks (click a card to append to "${tr(seg)}")`],
    [/^(.+) · 第 (\d+) 步$/, (m, phase, n) => `${tr(phase)} · Step ${n}`],
    [/^第 (\d+) 步$/, (m, n) => `Step ${n}`],
    [/^共 (\d+) 条$/, (m, n) => `${n} items`],
    [/^已选 (\d+) 步$/, (m, n) => `${n} selected`],
    [/^★(\d) 星$/, (m, n) => `${n}★`],
    [/^(\d+) 号位（切人键 (\d+)） · 点击移出队伍$/,
      (m, slot, key) => `Slot ${slot} (switch key ${key}) · click to remove`],
    [/^(\d+) 号位$/, (m, slot) => `Slot ${slot}`],
    [/^切换到 (.+) · 切人键 (\d+) · 角色切换$/,
      (m, name, key) => `Switch to ${tr(name)} · Switch key ${key} · Character switch`],
    [/^切换到 (.+)$/, (m, name) => `Switch to ${tr(name)}`],
    [/^切到 (.+) · 切人键 (\d+)$/, (m, name, key) => `Switch to ${tr(name)} · switch key ${key}`],
    [/^已添加切人步骤：(.+)$/, (m, name) => `Added switch step: ${tr(name)}`],
    [/^(.+) 已经在队伍里$/, (m, name) => `${tr(name)} is already in the team`],
    [/^已把 (.+) 加入 (\d+) 号位$/, (m, name, slot) => `Added ${tr(name)} to slot ${slot}`],
    [/^已把 (.+) 放到 (\d+) 号位$/, (m, name, slot) => `Moved ${tr(name)} to slot ${slot}`],
    [/^本步重击需按住 (\d+)ms$/, (m, n) => `This step's Heavy Attack requires a ${n}ms hold`],
    [/^本步按键已改为 (.+)（不影响全局键位）$/, (m, key) => `This step now uses ${tr(key)} (global bindings unchanged)`],
    [/^已添加容错键 (.+)$/, (m, key) => `Added fallback key ${tr(key)}`],
    [/^已追加到(.+): (.+) · (.+)（本段 (\d+) 步）$/,
      (m, seg, name, action, n) => `Added to ${tr(seg)}: ${tr(name)} · ${tr(action)} (${n} steps in this segment)`],
    [/^当前队伍：(.+)。推荐以下角色补入空槽位：$/,
      (m, names) => `Current team: ${names}. Recommended characters for the empty slot:`],
    [/^已选 (.+)，推荐以下角色补位：$/,
      (m, names) => `Selected ${names}. Recommended characters to fill the team:`],
    [/^吃(.+?)(气动|导电|热熔|冷凝|湮灭|衍射)增伤$/,
      (m, name, el) => `Benefits from ${tr(name)}'s ${tr(el)} DMG amplification`],
    [/^契合(.+)延奏（(.+)）$/, (m, name, type) => `Synergizes with ${tr(name)}'s Outro (${tr(type)})`],
    [/^吃(.+)全伤加深$/, (m, name) => `Benefits from ${tr(name)}'s All DMG amplification`],
    [/^延奏给(气动|导电|热熔|冷凝|湮灭|衍射)增伤$/,
      (m, el) => `Outro grants ${tr(el)} DMG amplification`],
    [/^延奏契合(.+)$/, (m, type) => `Outro synergizes with ${tr(type)}`],
    [/^新增(光噪|风蚀|电磁|聚爆|霜渐|虚湮)$/, (m, effect) => `Adds ${tr(effect)}`],
    [/^(.+) 可施加(.+)$/, (m, names, effect) => `${nameList(names)} can apply ${tr(effect)}`],
    [/^响应角色：(.+)$/, (m, names) => `Responders: ${nameList(names)}`],
    [/^持有者：(.+)$/, (m, names) => `Holders: ${nameList(names)}`],
    [/^缺少可响应「(.+)」的角色$/, (m, name) => `No character can respond to "${tr(name)}"`],
    [/^缺少可触发「(.+)」的角色$/, (m, name) => `No character can trigger "${tr(name)}"`],
    [/^队伍里没有能施加(.+)的角色$/, (m, effect) => `No character in the team can apply ${tr(effect)}`],
    [/^可施加 · 上限(\d+)$/, (m, n) => `Can apply · cap ${n}`],
    [/^可响应：(.+)$/, (m, names) => `Can respond: ${nameList(names)}`],
    [/^(.+)（其他切人角色按游戏机制响应）$/, (m, names) => `${nameList(names)} (other switch characters respond by game rules)`],
    [/^• (.+)$/, (m, text) => `• ${tr(text)}`],
    [/^切换 (\d+)$/, (m, n) => `Switch ${n}`],
    [/^队伍第 (\d+) 位$/, (m, n) => `Team slot ${n}`],
    [/^(.+)（点=追加到末尾，拖=插入任意位置）$/, (m, sub) => `${tr(sub)} (click = append, drag = insert anywhere)`],
    [/^总时长 (.+)$/, (m, value) => `Total ${value}`],
    [/^启动 (\d+) 步 ×1$/, (m, n) => `Startup ${n} steps ×1`],
    [/^循环 (\d+) 步 ↻$/, (m, n) => `Loop ${n} steps ↻`],
    [/^(\d+) 步 · (.+) · 只打一遍$/, (m, n, dur) => `${n} steps · ${dur} · runs once`],
    [/^(\d+) 步 · (.+) · 循环播放$/, (m, n, dur) => `${n} steps · ${dur} · loops`],
    [/^切人键 (\d+) · 角色切换$/, (m, n) => `Switch key ${n} · Character switch`],
    [/^(.+) \(([A-Z])\)$/, (m, label, key) => `${tr(label)} (${key})`],
    [/^闪避 \(Shift \/ 右键\)$/, () => 'Dodge (Shift / RMB)'],
    [/^跳跃 \(Space\)$/, () => 'Jump (Space)'],
    [/^已保存 (\d+) \/ (\d+) 只队伍$/, (m, a, b) => `Saved ${a} / ${b} teams`],
    [/^已保存 (.+)$/, (m, value) => `Saved ${value}`],
    [/^启动 (\d+) ×1 · 循环 (\d+) ↻ · (.+) · (\d+) 人$/,
      (m, s, l, dur, n) => `Startup ${s} ×1 · Loop ${l} ↻ · ${dur} · ${n} members`],
    [/^启动轴 (\d+) 步 · (.+) ×1$/, (m, n, dur) => `Startup ${n} steps · ${dur} ×1`],
    [/^循环轴 (\d+) 步 · (.+) ↻$/, (m, n, dur) => `Loop ${n} steps · ${dur} ↻`],
    [/^(.+) ×(\d+)$/, (m, label, n) => `${tr(label)} ×${n}`],
    [/^切换 → (.+)$/, (m, name) => `Switch → ${tr(name)}`],
    [/^· (.+) · (.+)$/, (m, a, b) => `· ${tr(a)} · ${tr(b)}`],
    [/^· (.+)$/, (m, a) => `· ${tr(a)}`],
    [/^轴文件目录：(.*)（共 (\d+) 个文件）$/, (m, dir, n) => `Axis folder: ${dir} (${n} file${n === '1' ? '' : 's'})`],
    [/^已加载 (\d+) \/ (\d+) 个角色包；同 ID 覆盖内置角色，新 ID 追加。 当前：(.+)（内置）$/,
      (m, a, b, name) => `Loaded ${a} / ${b} character packs; same IDs override built-ins, new IDs are appended. Current: ${name} (built-in)`],
    [/^Saved (\d+) \/ (\d+) 只队伍$/, (m, a, b) => `Saved ${a} / ${b} teams`],
    [/^总轴长 (.+) \/ 目标 (.+)（超出）$/, (m, used, target) => `Total ${used} / target ${target} (over)`],
    [/^当前队伍：(.*)（(.*)）$/, (m, name, members) => `Current team: ${tr(name)} (${members})`],
    [/^全局当前：(.*)。当前轴跟随全局。$/, (m, detail) => `Global: ${tr(detail)}. The current axis follows global.`],
    [/^清单格式：(.*)$/, (m, rest) => `Manifest format: ${rest.replace('更新内容', 'release notes')}`],
    [/^(\d+) 人$/, (m, n) => `${n} members`],
    [/^切出 (.+) \(同奏持有者\) 前未放共鸣解放\(R\),放完再切人可让后续切人响应同奏$/,
      (m, name) => `Switching out of ${tr(name)} (Unison holder) before casting Resonance Liberation (R); cast R before switching to let later switches respond to Unison.`],
    [/^第 (\d+) 步切出 (.+) \(同奏持有者\) 前未放共鸣解放\(R\),放完再切人可让后续切人响应同奏$/,
      (m, n, name) => `Step ${n}: switching out of ${tr(name)} (Unison holder) before casting Resonance Liberation (R); cast R before switching to let later switches respond to Unison`],
    [/^偏谐互斥: 队伍同时有震谐\((.+)\)与集谐\((.+)\),同一敌人只能存在一种偏移$/,
      (m, a, b) => `Tune exclusivity: the team has both Tune Strain (${a}) and Tune Rupture (${b}); only one can exist on the same target`],
    [/^已切换到空队伍「(.+)」，轴已清空$/, (m, name) => `Switched to the empty team "${tr(name)}"; the axis was cleared`],
    [/^已切换到队伍「(.+)」$/, (m, name) => `Switched to team "${tr(name)}"`],
    [/^已删除队伍「(.+)」$/, (m, name) => `Deleted team "${tr(name)}"`],
    [/^原队伍及排轴已保留为「(.+)」$/, (m, name) => `Original team and axis kept as "${name}"`],
    [/^队伍已满，已跳过「(.+)」以保留原轴$/, (m, name) => `Team limit reached. Skipped "${name}" to preserve its axis.`],
    [/^已保存队伍「(.+)」$/, (m, name) => `Saved team "${tr(name)}"`],
    [/^删除队伍「(.+)」\?$/, (m, name) => `Delete team "${tr(name)}"?`],
    [/^最多保存 (\d+) 只队伍，请先删除不用的队伍$/, (m, n) => `Up to ${n} teams; delete an unused team first`],
    [/^已删除所选 (\d+) 步$/, (m, n) => `Deleted ${n} selected steps`],
    [/^(.+) · (.+)$/, (m, a, b) => {
      const ta = tr(a);
      const tb = tr(b);
      return ta === a && tb === b ? m : `${ta} · ${tb}`;
    }]
  ];
})();
