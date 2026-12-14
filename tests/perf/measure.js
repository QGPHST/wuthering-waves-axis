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
    const startedAt = Date.now();
    await win.loadFile(path.join(__dirname, '..', '..', 'index.html'));
    const loadMs = Date.now() - startedAt;

    // 等首屏 paint 条目出现（最多 3 秒）
    const paint = await win.webContents.executeJavaScript(`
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
    // 内存只统计主进程 + 渲染进程（GPU / 网络服务的基线不计入产品预算）
    const metrics = app.getAppMetrics() || [];
    const sumWorkingSet = list => list.reduce((sum, metric) => {
      const workingSet = metric.memory && metric.memory.workingSetSize;
      return sum + (Number.isFinite(workingSet) ? workingSet : 0);
    }, 0);
    const core = metrics.filter(metric => metric.type === 'Browser' || metric.type === 'Tab');

    const report = {
      firstPaintMs: paint['first-paint'] || loadMs,
      firstContentfulPaintMs: paint['first-contentful-paint'] || loadMs,
      loadMs,
      fps: Math.round(fps * 10) / 10,
      frames: scroll.frames,
      windowMs: Math.round(scroll.ms),
      steps: STEPS,
      memoryMB: Math.round(sumWorkingSet(core) / 1024 * 10) / 10,
      memoryAllMB: Math.round(sumWorkingSet(metrics) / 1024 * 10) / 10,
      processes: metrics.map(metric => ({ type: metric.type, pid: metric.pid })),
      at: new Date().toISOString()
    };

    console.log('PERF_RESULT ' + JSON.stringify(report));
    app.exit(0);
  } catch (err) {
    console.error('PERF_ERROR ' + (err && err.message ? err.message : err));
    app.exit(1);
  }
});
