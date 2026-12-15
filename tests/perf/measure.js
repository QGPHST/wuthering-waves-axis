/* ============================================================
 * 性能预算探针（Electron 主进程）
 *
 * 由 tests/perf/budget.mjs 启动:
 *   1. 打开主窗口, 记录首屏绘制时间（first-paint）
 *   2. 注入 200 步轴, 连续滚动 2 秒统计帧率
 *   3. 汇总各进程工作集内存
 *
 * 输出一行 PERF_RESULT {json} 供上层解析。
 * ============================================================ */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { app, BrowserWindow } = require('electron');

const STEPS = 200;
const FPS_WINDOW_MS = 2000;

// 基准使用独立 userData: 避免上一次基准留下的大草稿被启动时加载, 污染内存读数
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'wwaxis-perf-'));
app.setPath('userData', path.join(TMP, 'userData'));
process.env.WW_AXIS_DATA_DIR = path.join(TMP, 'data');

function readPaint(win) {
  return win.webContents.executeJavaScript(`
    new Promise(resolve => {
      const deadline = Date.now() + 3000;
      const check = () => {
        const entries = performance.getEntriesByType('paint');
        if (entries.length) {
          resolve(Object.fromEntries(entries.map(e => [e.name, Math.round(e.startTime)])));
          return;
        }
        if (Date.now() > deadline) { resolve({}); return; }
        requestAnimationFrame(check);
      };
      check();
    })
  `);
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    show: true,
    x: 40,
    y: 40,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // 基准测试期间不要因为窗口失焦而节流 rAF
      backgroundThrottling: false
    }
  });

  try {
    // 基准窗口置顶, 避免被 IDE / 终端遮挡后 Windows 触发遮挡节流
    win.setAlwaysOnTop(true, 'screen-saver');
    win.showInactive();
    const page = path.join(__dirname, '..', '..', 'index.html');
    const coldStart = Date.now();
    await win.loadFile(page);
    const coldLoadMs = Date.now() - coldStart;
    const coldPaint = await readPaint(win);

    // 预热一次再测: 新 profile 的首次加载包含字体 / 磁盘缓存冷启动,
    // 作为 coldFirstPaintMs 记录; 预算使用热加载后的 UI 首屏。
    const startedAt = Date.now();
    await win.loadFile(page);
    const loadMs = Date.now() - startedAt;
    const paint = await readPaint(win);

    // 注入 200 步并滚动 2 秒
    const scroll = await win.webContents.executeJavaScript(`
      new Promise(resolve => {
        const team = ['yinlin', 'changli', 'jiyan'];
        const actions = ['normal', 'heavy', 'resonance', 'echo', 'ultimate'];
        const steps = [];
        for (let i = 0; i < ${STEPS}; i += 1) {
          steps.push({ type: 'skill', charId: team[i % 3], action: actions[i % 5] });
        }
        Timeline.load({ startupSteps: [], loopSteps: steps }, { active: 'loop' });
        Timeline.render(document.getElementById('timeline-container'));

        // 预热 250ms: 让 200 步完成首次布局与图片解码,
        // 只统计稳态滚动帧率, 避免把冷启动帧算进预算
        setTimeout(() => {
          const box = document.getElementById('timeline-container');
          const started = performance.now();
          let frames = 0;
          const tick = now => {
            frames += 1;
            const max = Math.max(1, box.scrollWidth - box.clientWidth);
            box.scrollLeft = ((now - started) * 0.4) % max;
            if (now - started < ${FPS_WINDOW_MS}) requestAnimationFrame(tick);
            else resolve({ frames, ms: now - started, scrollWidth: box.scrollWidth });
          };
          requestAnimationFrame(tick);
        }, 250);
      })
    `);

    const fps = scroll.frames / (scroll.ms / 1000);
    // 等滚动产生的临时节点回收后再取内存, 避免把未 GC 的瞬时对象算作稳态占用
    try {
      win.webContents.debugger.attach('1.3');
      await win.webContents.debugger.sendCommand('HeapProfiler.enable');
      await win.webContents.debugger.sendCommand('HeapProfiler.collectGarbage');
      win.webContents.debugger.detach();
    } catch (err) { /* 调试器不可用时保持原读数 */ }
    await new Promise(resolve => setTimeout(resolve, 300));

    // 附加观测: DOM 节点 / 时间轴节点 / JS 堆（不参与预算, 用于定位内存来源）
    const dom = await win.webContents.executeJavaScript(`({
      nodes: document.querySelectorAll('*').length,
      timelineNodes: document.querySelectorAll('#timeline-container *').length,
      heapMB: performance.memory
        ? Math.round(performance.memory.usedJSHeapSize / 1048576 * 10) / 10
        : null
    })`);
    // 内存口径:
    //   memoryMB    = 主进程 Browser + 渲染进程 Tab（预算项）
    //   memoryAllMB = 全部进程工作集（含 GPU / Utility / 其他）
    // 同时拆出各类型进程, 便于判断预算外进程对总占用的影响
    const metrics = app.getAppMetrics() || [];
    const KB_PER_MB = 1024;
    const round1 = value => Math.round(value * 10) / 10;
    const workingSetKB = metric => {
      const value = metric && metric.memory && metric.memory.workingSetSize;
      return Number.isFinite(value) ? value : 0;
    };
    const privateKB = metric => {
      const value = metric && metric.memory && metric.memory.privateBytes;
      return Number.isFinite(value) ? value : 0;
    };
    const sumByTypes = types => metrics
      .filter(metric => types.includes(metric.type))
      .reduce((sum, metric) => sum + workingSetKB(metric), 0);

    const mainKB = sumByTypes(['Browser']);
    const rendererKB = sumByTypes(['Tab']);
    const gpuKB = sumByTypes(['GPU']);
    const utilityKB = sumByTypes(['Utility']);
    const coreKB = mainKB + rendererKB;
    const totalKB = metrics.reduce((sum, metric) => sum + workingSetKB(metric), 0);

    // 按进程类型汇总（MB），保留未知类型，避免漏算
    const typeTotalsKB = {};
    metrics.forEach(metric => {
      const type = metric.type || 'Unknown';
      typeTotalsKB[type] = (typeTotalsKB[type] || 0) + workingSetKB(metric);
    });
    const memoryByTypeMB = Object.fromEntries(
      Object.entries(typeTotalsKB).map(([type, kb]) => [type, round1(kb / KB_PER_MB)])
    );

    const report = {
      firstPaintMs: paint['first-paint'] || loadMs,
      firstContentfulPaintMs: paint['first-contentful-paint'] || loadMs,
      coldFirstPaintMs: coldPaint['first-paint'] || coldLoadMs,
      loadMs,
      coldLoadMs,
      fps: Math.round(fps * 10) / 10,
      frames: scroll.frames,
      windowMs: Math.round(scroll.ms),
      steps: STEPS,
      heapMB: dom.heapMB,
      domNodes: dom.nodes,
      timelineNodes: dom.timelineNodes,
      // 预算项: 主进程 + 渲染进程
      memoryMB: round1(coreKB / KB_PER_MB),
      // 分项与总计（参考, 不参与预算）
      memoryAllMB: round1(totalKB / KB_PER_MB),
      memoryMainMB: round1(mainKB / KB_PER_MB),
      memoryRendererMB: round1(rendererKB / KB_PER_MB),
      memoryGpuMB: round1(gpuKB / KB_PER_MB),
      memoryUtilityMB: round1(utilityKB / KB_PER_MB),
      memoryOtherMB: round1((totalKB - coreKB - gpuKB - utilityKB) / KB_PER_MB),
      memoryByTypeMB,
      processes: metrics.map(metric => ({
        type: metric.type,
        pid: metric.pid,
        name: metric.name || '',
        workingSetMB: round1(workingSetKB(metric) / KB_PER_MB),
        privateMB: round1(privateKB(metric) / KB_PER_MB)
      })),
      at: new Date().toISOString()
    };

    console.log('PERF_RESULT ' + JSON.stringify(report));
    app.exit(0);
  } catch (err) {
    console.error('PERF_ERROR ' + (err && err.message ? err.message : err));
    app.exit(1);
  }
});
