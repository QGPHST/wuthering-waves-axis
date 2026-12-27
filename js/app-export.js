/* ============================================================
 * 鸣潮可视化排轴器 · 导出（文本 / 图片）
 *
 * 双段轴导出:
 *   启动轴 ×1 只打一遍
 *   循环轴 ↻ 循环播放
 * 图片按「启动 → 循环」顺序排布, 卡片带阶段角标。
 * ============================================================ */

const AppExport = (function () {
  'use strict';

  function teamNames(team) {
    return (team || []).map(id => (getChar(id) ? getChar(id).name : id)).filter(Boolean);
  }

  function allSteps(data) {
    return (data.startupSteps || []).concat(data.loopSteps || []);
  }

  function stepLine(step, index, prevChar, shifted) {
    const num = String(index + 1).padStart(2, '0');
    if (step.type === 'switch') {
      const name = getChar(step.to)?.name || step.to;
      return { text: `${num}. ➡️ 切换 → ${name}`, prev: step.to };
    }
    if (step.type === 'note') {
      return { text: `${num}. 💬 ${step.text || '---'}`, prev: prevChar };
    }
    const char = getChar(step.charId);
    const action = (typeof stepActionLabel === 'function' ? stepActionLabel(step) : '') ||
      ACTION_LABEL[step.action] || step.action;
    const mark = shifted ? '🔄' : '  ';
    return {
      text: `${num}. ${mark} ${char ? char.name : step.charId} · ${action}`,
      prev: step.charId
    };
  }

  /* ---------- 文本 ---------- */

  function exportAsText(data) {
    const startup = data.startupSteps || [];
    const loop = data.loopSteps || [];
    const steps = allSteps(data);
    if (!steps.length) { AppShell.alertDialog('当前轴是空的'); return; }

    const names = teamNames(data.team);
    let txt = '【鸣潮排轴】' + (data.name ? ' ' + data.name : '') + '\n';
    txt += `队伍: ${names.join(' · ')}\n`;
    txt += `启动轴: ${startup.length} 步（只打一遍）\n`;
    txt += `循环轴: ${loop.length} 步（循环播放）\n`;
    txt += `导出时间: ${new Date().toLocaleString()}\n`;
    txt += '--------------------------------\n';

    let index = 0;
    let prev = null;

    const writeSection = (title, list) => {
      if (!list.length) return;
      txt += `\n【${title}】\n`;
      list.forEach(step => {
        const line = stepLine(step, index, prev, prev && prev !== step.charId);
        txt += line.text + '\n';
        prev = line.prev;
        index += 1;
      });
    };

    writeSection('启动轴 ×1', startup);
    writeSection('循环轴 ↻', loop);

    if (!loop.length) {
      txt += '\n（没有循环轴，播放会在启动轴结束后停止）\n';
    }

    const blob = new Blob([txt], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `排轴_${names.join('·')}_${Date.now()}.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  /* ---------- 图片 ---------- */

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  function drawBadge(ctx, text, x, y, color) {
    ctx.font = '10px "Microsoft YaHei", sans-serif';
    const tw = ctx.measureText(text).width + 12;
    ctx.fillStyle = 'rgba(34,38,64,0.9)';
    roundRect(ctx, x, y - 10, tw, 15, 7);
    ctx.fill();
    ctx.strokeStyle = color + '88';
    ctx.lineWidth = 1;
    roundRect(ctx, x, y - 10, tw, 15, 7);
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.fillText(text, x + 6, y + 1);
    return x + tw + 4;
  }

  function drawStepOnCanvas(ctx, step, snap, x, y, w, h, num, phase) {
    snap = snap || {};

    // 卡片底
    ctx.fillStyle = step.type === 'note' ? '#161927' : '#222640';
    roundRect(ctx, x, y, w, h, 8);
    ctx.fill();

    // 边框
    let borderColor = '#3a3f5c';
    if (step.type === 'switch') {
      borderColor = '#6c5ce7';
      ctx.setLineDash([5, 4]);
    } else if (step.type === 'skill') {
      const c = getChar(step.charId);
      borderColor = ELEMENT_COLOR[c?.element] || '#9090a0';
    }
    ctx.strokeStyle = borderColor;
    ctx.lineWidth = 1.5;
    roundRect(ctx, x, y, w, h, 8);
    ctx.stroke();
    ctx.setLineDash([]);

    // 序号
    ctx.fillStyle = '#606580';
    ctx.font = '10px "Microsoft YaHei", sans-serif';
    ctx.fillText(String(num).padStart(2, '0'), x + w - 20, y + 16);

    // 内容
    if (step.type === 'switch') {
      ctx.fillStyle = '#a29bfe';
      ctx.font = 'bold 11px "Microsoft YaHei", sans-serif';
      ctx.fillText('切换 →', x + 12, y + 26);
      ctx.fillStyle = '#e8e8f0';
      ctx.font = 'bold 15px "Microsoft YaHei", sans-serif';
      ctx.fillText(getChar(step.to)?.name || step.to, x + 12, y + 52);
    } else if (step.type === 'note') {
      ctx.fillStyle = '#9095b0';
      ctx.font = 'italic 11px "Microsoft YaHei", sans-serif';
      const txt = String(step.text || '---').slice(0, 12);
      ctx.fillText(txt, x + 12, y + 42);
    } else {
      const char = getChar(step.charId);
      const color = ELEMENT_COLOR[char?.element] || '#9090a0';

      // 元素色条
      ctx.fillStyle = color;
      roundRect(ctx, x + 12, y + 14, 4, 46, 2);
      ctx.fill();

      // 名字
      ctx.fillStyle = '#e8e8f0';
      ctx.font = 'bold 15px "Microsoft YaHei", sans-serif';
      ctx.fillText(char?.name || '未知', x + 24, y + 30);

      // 技能
      ctx.fillStyle = '#9095b0';
      ctx.font = '12px "Microsoft YaHei", sans-serif';
      ctx.fillText((typeof stepActionLabel === 'function' ? stepActionLabel(step) : '') ||
        ACTION_LABEL[step.action] || step.action, x + 24, y + 50);

      // 元素
      ctx.fillStyle = color;
      ctx.font = '10px "Microsoft YaHei", sans-serif';
      ctx.fillText(ELEMENT_LABEL[char?.element] || '', x + 24, y + 66);
    }

    // 阶段角标: 启动 ×1 / 循环 ↻
    if (phase) {
      const label = phase === 'startup' ? '启动 ×1' : '循环 ↻';
      ctx.fillStyle = phase === 'startup' ? 'rgba(255,203,107,0.85)' : 'rgba(179,168,255,0.85)';
      ctx.font = '9px "Microsoft YaHei", sans-serif';
      ctx.fillText(label, x + 10, y + h - 7);
    }

    // 徽章 (卡片下方一行)
    let bx = x;
    const by = y + h + 14;

    if (snap.effect) {
      const color = ELEMENT_COLOR[snap.effect.key] || '#9090a0';
      bx = drawBadge(ctx, `${snap.effect.name}×${snap.effect.next}`, bx, by, color);
    }
    if (snap.triggered) {
      bx = drawBadge(ctx, '💥满层', bx, by, '#ff6b35');
    }
    if (snap.variationFull === true) {
      bx = drawBadge(ctx, '✅满变奏', bx, by, '#2ed573');
    } else if (snap.variationFull === false) {
      drawBadge(ctx, '⚠未满', bx, by, '#ffcb6b');
    }
  }

  function exportAsImage(data) {
    const startup = data.startupSteps || [];
    const loop = data.loopSteps || [];
    const steps = allSteps(data);
    const teamIds = data.team || [];
    if (!steps.length) { AppShell.alertDialog('当前轴是空的'); return; }

    const sim = Simulator.simulate(steps, teamIds, CharacterModes.current());

    const PAD = 32;
    const BLOCK_W = 132;
    const BLOCK_H = 78;
    const BADGE_H = 20;
    const GAP = 14;
    const HEADER_H = 112;

    // 自动换行: 画布最大宽 1600
    const maxCols = Math.max(1, Math.floor((1600 - PAD * 2 + GAP) / (BLOCK_W + GAP)));
    const cols = Math.min(steps.length, maxCols);
    const rows = Math.ceil(steps.length / cols);

    const warnLines = Math.min(sim.warnings.length, 2);
    const warnH = warnLines ? 16 + warnLines * 18 : 0;

    const width = Math.max(760, PAD * 2 + cols * (BLOCK_W + GAP) - GAP);
    const height = HEADER_H + rows * (BLOCK_H + BADGE_H + GAP) + warnH + PAD;

    // 长轴导出降到 1x, 避免 200 步时 3200×2400 级画布造成 ~30MB 峰值
    const dpr = steps.length > 120 ? 1 : 2;
    const canvas = document.createElement('canvas');
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);

    // 背景
    ctx.fillStyle = '#0d0f1a';
    ctx.fillRect(0, 0, width, height);

    // 标题
    ctx.fillStyle = '#e8e8f0';
    ctx.font = 'bold 22px "Microsoft YaHei", sans-serif';
    ctx.fillText(data.name || '鸣潮排轴', PAD, 46);

    // 队伍
    let tx = PAD;
    ctx.font = '14px "Microsoft YaHei", sans-serif';
    teamIds.forEach(id => {
      const c = getChar(id);
      if (!c) return;
      ctx.fillStyle = ELEMENT_COLOR[c.element];
      ctx.fillText(c.name, tx, 74);
      tx += ctx.measureText(c.name).width + 6;
      ctx.font = '11px "Microsoft YaHei", sans-serif';
      ctx.fillStyle = '#9095b0';
      ctx.fillText(ELEMENT_LABEL[c.element], tx, 74);
      tx += ctx.measureText(ELEMENT_LABEL[c.element]).width + 18;
      ctx.font = '14px "Microsoft YaHei", sans-serif';
    });

    // 右上角统计
    ctx.fillStyle = '#9095b0';
    ctx.font = '13px "Microsoft YaHei", sans-serif';
    const stat = `总时长 ${sim.totalTime.toFixed(1)}s · 启动 ${startup.length} 步 ×1 · 循环 ${loop.length} 步 ↻`;
    ctx.fillText(stat, width - PAD - ctx.measureText(stat).width, 46);

    // 启动 / 循环 图例
    ctx.font = '11px "Microsoft YaHei", sans-serif';
    ctx.fillStyle = 'rgba(255,203,107,0.9)';
    ctx.fillText('■ 启动轴（只打一遍）', PAD, 96);
    ctx.fillStyle = 'rgba(179,168,255,0.9)';
    ctx.fillText('■ 循环轴（循环播放）', PAD + 160, 96);

    // 步骤块
    steps.forEach((s, i) => {
      const phase = i < startup.length ? 'startup' : 'loop';
      const col = i % cols;
      const row = Math.floor(i / cols);
      const x = PAD + col * (BLOCK_W + GAP);
      const y = HEADER_H + row * (BLOCK_H + BADGE_H + GAP);
      drawStepOnCanvas(ctx, s, sim.snapshots[i], x, y, BLOCK_W, BLOCK_H, i + 1, phase);
    });

    // 警告
    if (warnLines) {
      ctx.font = '12px "Microsoft YaHei", sans-serif';
      ctx.fillStyle = '#ffcb6b';
      const baseY = height - PAD + 6 - warnLines * 18;
      sim.warnings.slice(0, warnLines).forEach((w, k) => {
        ctx.fillText('⚠ ' + w.msg, PAD, baseY + k * 18);
      });
    }

    // 下载
    canvas.toBlob(blob => {
      // 编码完成后立即释放画布 backing store, 不等 GC
      canvas.width = 0;
      canvas.height = 0;
      if (!blob) { AppShell.alertDialog('图片生成失败'); return; }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `鸣潮排轴_${teamNames(teamIds).join('·')}_${Date.now()}.png`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 'image/png');
  }

  return { exportAsText, exportAsImage, allSteps };
})();
