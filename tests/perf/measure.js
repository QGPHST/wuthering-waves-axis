/* ============================================================
 * 性能预算探针（Electron 主进程）
 *
 * 由 tests/perf/budget.mjs 启动:
 *   1. 打开主窗口, 记录首屏绘制时间（first-paint）
 *   2. 注入 200 步轴：分别实测三人分轨横向滚动、按键谱纵向滚动
 *   3. 反复切换两种视图并汇总各阶段进程工作集内存
 *
 * 两种视图分别校验：视图可见、确实溢出、滚动位置变化、可见步骤范围变化、
 * 实际步骤数 200；帧率与滚动距离各自输出，不能用平均值掩盖慢视图。
 * 输出一行 PERF_RESULT {json} 供上层解析。
 * ============================================================ */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { app, BrowserWindow } = require('electron');

const STEPS = 200;
const FPS_WINDOW_MS = 2000;
const TARGET_SCROLL_PX = 1100;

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

function collectMetrics() {
  const metrics = app.getAppMetrics() || [];
  const sumByTypes = types => metrics
    .filter(metric => types.includes(metric.type))
    .reduce((sum, metric) => sum + workingSetKB(metric), 0);
  const mainKB = sumByTypes(['Browser']);
  const rendererKB = sumByTypes(['Tab']);
  const gpuKB = sumByTypes(['GPU']);
  const utilityKB = sumByTypes(['Utility']);
  const coreKB = mainKB + rendererKB;
  const totalKB = metrics.reduce((sum, metric) => sum + workingSetKB(metric), 0);
  const typeTotalsKB = {};
  metrics.forEach(metric => {
    const type = metric.type || 'Unknown';
    typeTotalsKB[type] = (typeTotalsKB[type] || 0) + workingSetKB(metric);
  });
  const memoryByTypeMB = Object.fromEntries(
    Object.entries(typeTotalsKB).map(([type, kb]) => [type, round1(kb / KB_PER_MB)])
  );
  return {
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
    }))
  };
}

async function collectGarbage(win) {
  try {
    win.webContents.debugger.attach('1.3');
    await win.webContents.debugger.sendCommand('HeapProfiler.enable');
    await win.webContents.debugger.sendCommand('HeapProfiler.collectGarbage');
    win.webContents.debugger.detach();
  } catch (err) { /* 调试器不可用时保持原读数 */ }
  // 回收后留出短暂空闲，让渲染进程归还已释放的临时内存页，读数更接近稳态
  await new Promise(resolve => setTimeout(resolve, 900));
}

async function snapshotMemory(win) {
  // 等滚动 / 切换产生的临时对象回收后再取内存, 避免把未 GC 的瞬时对象算作稳态占用
  await collectGarbage(win);
  const dom = await win.webContents.executeJavaScript(`({
    nodes: document.querySelectorAll('*').length,
    timelineNodes: document.querySelectorAll('#timeline-container *').length,
    heapMB: performance.memory
      ? Math.round(performance.memory.usedJSHeapSize / 1048576 * 10) / 10
      : null
  })`);
  return Object.assign(collectMetrics(), { dom });
}

/* ---------- 页面内滚动测量（两种视图同一口径，各自独立） ---------- */

function measureViewScript(view) {
  const isKeys = view === 'keys';
  return `
    new Promise((resolve, reject) => {
      try {
        const team = ['yinlin', 'changli', 'jiyan'];
        App.applyTeam(team);
        let steps = [];
        if (${isKeys}) {
          // 按键谱：按出场顺序生成 40 个角色组（每组切人 + 4 个技能 = 5 步）
          const actions = ['normal', 'resonance', 'echo', 'ultimate'];
          for (let g = 0; g < ${STEPS / 5}; g += 1) {
            const char = team[g % 3];
            steps.push({ type: 'switch', to: char });
            for (let k = 0; k < 4; k += 1) steps.push({ type: 'skill', charId: char, action: actions[k] });
          }
        } else {
          const actions = ['normal', 'heavy', 'resonance', 'echo', 'ultimate'];
          for (let i = 0; i < ${STEPS}; i += 1) {
            steps.push({ type: 'skill', charId: team[i % 3], action: actions[i % 5] });
          }
        }
        Timeline.load({ startupSteps: [], loopSteps: steps }, { active: 'loop' });
        const container = document.getElementById('timeline-container');
        if (${isKeys}) {
          const btn = document.querySelector('#mode-toggle [data-mode="keys"]');
          if (!btn) throw new Error('缺少按键谱切换按钮');
          if (Timeline.getViewMode() !== 'keys') btn.click();
        } else if (Timeline.getViewMode() !== 'lanes') {
          const btn = document.querySelector('#mode-toggle [data-mode="lanes"]');
          if (!btn) throw new Error('缺少分轨切换按钮');
          btn.click();
        }
        setTimeout(() => {
          try {
            const box = document.getElementById('timeline-container');
            const rect = box.getBoundingClientRect();
            const cardsSel = ${isKeys} ? '.keys-board .keys-step' : '.lane-track.virtual .lane-step';
            const range = () => {
              const cards = Array.from(box.querySelectorAll(cardsSel));
              const b = box.getBoundingClientRect();
              const visible = [];
              cards.forEach(el => {
                const r = el.getBoundingClientRect();
                const inX = r.right > b.left + 1 && r.left < b.right - 1;
                const inY = r.bottom > b.top + 1 && r.top < b.bottom - 1;
                if (inX && inY && r.width > 0 && r.height > 0) visible.push(Number(el.dataset.index));
              });
              if (!visible.length) return null;
              return [Math.min.apply(null, visible), Math.max.apply(null, visible), visible.length];
            };
            const base = {
              view: ${JSON.stringify(view)},
              steps: ${STEPS},
              viewport: [Math.round(rect.width), Math.round(rect.height)],
              viewVisible: box.clientWidth > 0 && box.clientHeight > 0 &&
                getComputedStyle(box).display !== 'none' && rect.right > 0 && rect.bottom > 0,
              shown: ${isKeys}
                ? box.classList.contains('show-keys') && !!box.querySelector('.keys-board')
                : box.classList.contains('show-lanes') && !!box.querySelector('.lane-board')
            };
            if (${isKeys}) {
              const keysBoard = box.querySelector('.keys-board');
              base.mounted = keysBoard ? keysBoard.querySelectorAll('.keys-step').length : 0;
              base.stepCount = keysBoard && keysBoard.dataset.total
                ? Number(keysBoard.dataset.total) : base.mounted;
              base.groupCount = keysBoard && keysBoard.dataset.groups
                ? Number(keysBoard.dataset.groups) : (keysBoard ? keysBoard.querySelectorAll('.keys-group').length : 0);
              base.virtual = !!(keysBoard && keysBoard.dataset.virtual === '1');
              base.mountedGroups = keysBoard
                ? Array.from(keysBoard.querySelectorAll('.keys-group')).filter(group => group.querySelector('.keys-step')).length
                : 0;
              base.overflow = box.scrollHeight - box.clientHeight;
              base.scrollSize = box.scrollHeight;
              base.clientSize = box.clientHeight;
            } else {
              const track = box.querySelector('.lane-track');
              base.stepCount = track ? Number(track.dataset.length) : 0;
              base.mounted = box.querySelectorAll('.lane-track.virtual .lane-step').length;
              base.virtual = !!box.querySelector('.lane-track.virtual');
              base.overflow = box.scrollWidth - box.clientWidth;
              base.scrollSize = box.scrollWidth;
              base.clientSize = box.clientWidth;
            }
            const scrollProp = ${isKeys} ? 'scrollTop' : 'scrollLeft';
            const max = Math.max(0, base.overflow);
            box[scrollProp] = 0;
            requestAnimationFrame(() => {
              try {
                base.startRange = range();
                const before = box[scrollProp];
                const distanceTarget = Math.min(max, ${TARGET_SCROLL_PX});
                const speed = distanceTarget / (${FPS_WINDOW_MS} - 120);
                let frames = 0;
                let moved = 0;
                const started = performance.now();
                let lastX = box[scrollProp];
                const tick = now => {
                  frames += 1;
                  const x = Math.min(max, (now - started) * speed);
                  box[scrollProp] = x;
                  moved += Math.abs(box[scrollProp] - lastX);
                  lastX = box[scrollProp];
                  if (now - started < ${FPS_WINDOW_MS}) requestAnimationFrame(tick);
                  else {
                    const endRange = range();
                    const endScroll = box[scrollProp];
                    const changed = !base.startRange || !endRange ||
                      base.startRange[0] !== endRange[0] || base.startRange[1] !== endRange[1];
                    const result = Object.assign(base, {
                      fps: Math.round((frames / ((now - started) / 1000)) * 10) / 10,
                      frames: frames,
                      windowMs: Math.round(now - started),
                      maxScroll: max,
                      startScroll: before,
                      endScroll: endScroll,
                      scrollDistance: Math.round(moved),
                      endRange: endRange,
                      rangeChanged: !!changed,
                      moved: moved > 0 && endScroll !== before && Math.abs(endScroll - before) > 0
                    });
                    if (!${isKeys}) {
                      resolve(result);
                      return;
                    }
                    // 长轴按键谱虚拟挂载等价验证：真实滚动遍历全部 200 个原始索引，
                    // 同一帧无重复 / 无空白，首尾可达，末步可聚焦选择。
                    const waitFrame = () => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
                    const positions = [];
                    const summary = box.querySelector('.tl-summary');
                    const stride = Math.max(1, Math.floor((box.clientHeight - (summary?.offsetHeight || 0)) * 0.7));
                    for (let pos = 0; pos <= max; pos += stride) positions.push(pos);
                    if (positions[positions.length - 1] !== max) positions.push(max);
                    (async () => {
                      let duplicates = 0;
                      let emptyFrames = 0;
                      let blankVisible = 0;
                      let minMounted = Infinity;
                      let maxMounted = 0;
                      const seen = new Set();
                      for (const pos of positions) {
                        box.scrollTop = pos;
                        await waitFrame();
                        const cards = Array.from(box.querySelectorAll('.keys-board .keys-step'));
                        const ids = cards.map(card => Number(card.dataset.index));
                        if (new Set(ids).size !== ids.length) duplicates += 1;
                        if (!ids.length) emptyFrames += 1;
                        minMounted = Math.min(minMounted, ids.length);
                        maxMounted = Math.max(maxMounted, ids.length);
                        const br = box.getBoundingClientRect();
                        const top = summary?.getBoundingClientRect().bottom ?? br.top;
                        const visible = cards.filter(card => {
                          const r = card.getBoundingClientRect();
                          return r.width > 0 && r.height > 0 && r.bottom > top + 1 && r.top < br.bottom - 1 &&
                            r.right > br.left + 1 && r.left < br.right - 1 && getComputedStyle(card).visibility === 'visible';
                        });
                        // 预挂载在屏幕外的组不能算作已看过的步骤。
                        for (const card of visible) {
                          const id = Number(card.dataset.index);
                          if (!Number.isInteger(id) || id < 0 || id >= steps.length || card.dataset.segment !== 'loop') {
                            throw new Error('按键谱可见卡片索引异常：' + card.dataset.index);
                          }
                          seen.add(id);
                        }
                        if (!visible.length) blankVisible += 1;
                      }
                      box.scrollTop = max;
                      await waitFrame();
                      const endBox = box.getBoundingClientRect();
                      const lastCard = box.querySelector('.keys-board .keys-step[data-index="${STEPS - 1}"]');
                      const lastRect = lastCard && lastCard.getBoundingClientRect();
                      const lastReachable = !!lastRect && lastRect.top >= endBox.top - 1 &&
                        lastRect.bottom <= endBox.bottom + 1;
                      lastCard?.focus({ preventScroll: true });
                      const lastSelectable = !!lastCard && document.activeElement === lastCard && lastCard.tabIndex === 0 &&
                        lastCard.getAttribute('role') === 'button' && !lastCard.disabled;
                      lastCard?.blur();
                      box.scrollTop = 0;
                      await waitFrame();
                      const topBox = box.getBoundingClientRect();
                      const firstCard = box.querySelector('.keys-board .keys-step[data-index="0"]');
                      const firstRect = firstCard && firstCard.getBoundingClientRect();
                      const firstReachable = !!firstRect && firstRect.top >= topBox.top - 1 &&
                        firstRect.bottom <= topBox.bottom + 1;
                      result.traversal = {
                        positions: positions.length,
                        duplicates: duplicates,
                        emptyFrames: emptyFrames,
                        blankVisible: blankVisible,
                        uniqueSeen: seen.size,
                        total: ${STEPS},
                        minMounted: Number.isFinite(minMounted) ? minMounted : 0,
                        maxMounted: maxMounted,
                        firstReachable: firstReachable,
                        lastReachable: lastReachable,
                        lastSelectable: lastSelectable,
                        ok: duplicates === 0 && emptyFrames === 0 && blankVisible === 0 &&
                          seen.size === ${STEPS} && minMounted > 0 && maxMounted < ${STEPS} &&
                          firstReachable && lastReachable && lastSelectable
                      };
                      resolve(result);
                    })().catch(reject);
                  }
                };
                requestAnimationFrame(tick);
              } catch (err) { reject(err); }
            });
          } catch (err) { reject(err); }
        }, 250);
      } catch (err) { reject(err); }
    })
  `;
}

async function main() {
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

  // 基准窗口置顶, 避免被 IDE / 终端遮挡后 Windows 触发遮挡节流
  // 基准由脚本驱动滚动，桌面鼠标和滚轮不应改动测试轴或窗口位置。
  win.setIgnoreMouseEvents(true);
  win.setAlwaysOnTop(true, 'screen-saver');
  win.showInactive();
  const page = path.join(__dirname, '..', '..', 'index.html');
  const coldStart = Date.now();
  await win.loadFile(page);
  const coldLoadMs = Date.now() - coldStart;
  const coldPaint = await readPaint(win);

  // 热加载前写入最小会话标记：跳过首次引导并固定工作区布局，避免弹窗干扰测量
  await win.webContents.executeJavaScript(`
    localStorage.setItem('wwaxis-first-run-v1', '1');
    localStorage.setItem('wwaxis_editor_layout', 'studio');
    true;
  `);

  // 预热一次再测: 新 profile 的首次加载包含字体 / 磁盘缓存冷启动,
  // 作为 coldFirstPaintMs 记录; 预算使用热加载后的 UI 首屏。
  const startedAt = Date.now();
  await win.loadFile(page);
  const loadMs = Date.now() - startedAt;
  const paint = await readPaint(win);
  // 首屏后先回收一次启动期临时对象，各阶段都按同一稳态口径读取工作集
  const initialMemory = await snapshotMemory(win);

  const lanesRaw = await win.webContents.executeJavaScript(measureViewScript('lanes'));
  const lanesMemory = await snapshotMemory(win);
  const keysRaw = await win.webContents.executeJavaScript(measureViewScript('keys'));
  const keysMemory = await snapshotMemory(win);

  // 反复切换两种视图：每轮回收临时对象并核对旧 DOM 不累积
  const switchCountScript = `
    (() => {
      const box = document.getElementById('timeline-container');
      return {
        nodes: document.querySelectorAll('*').length,
        timelineNodes: document.querySelectorAll('#timeline-container *').length,
        boards: box.querySelectorAll('.keys-board, .lane-board').length,
        childCount: box.childElementCount
      };
    })()
  `;
  const switchBefore = await win.webContents.executeJavaScript(switchCountScript);
  for (let i = 0; i < 4; i += 1) {
    await win.webContents.executeJavaScript(`
      (async () => {
        const wait = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        document.querySelector('#mode-toggle [data-mode="lanes"]').click();
        await wait();
        document.querySelector('#mode-toggle [data-mode="keys"]').click();
        await wait();
        return true;
      })()
    `);
    await collectGarbage(win);
  }
  const switchAfter = await win.webContents.executeJavaScript(switchCountScript);
  const switchRaw = { rounds: 4, before: switchBefore, after: switchAfter };
  const switchMemory = await snapshotMemory(win);

  // 任一视图不满足“可见 / 溢出 / 实际滚动 / 可见范围变化 / 200 步”时直接失败
  const views = { lanes: lanesRaw, keys: keysRaw };
  for (const name of ['lanes', 'keys']) {
    const item = views[name];
    if (!item || !item.viewVisible || !item.shown) throw new Error(name + ' 视图未显示');
    if (!(item.overflow > 0)) throw new Error(name + ' 视图没有可滚动溢出');
    if (!(item.stepCount === STEPS)) throw new Error(name + ' 视图步骤数不是 ' + STEPS + '：' + item.stepCount);
    if (name === 'lanes' && !(item.virtual && item.mounted > 0 && item.mounted < STEPS)) {
      throw new Error('分轨视图未启用虚拟渲染或未挂载可见卡片');
    }
    if (name === 'keys' && !(item.groupCount === STEPS / 5 && item.virtual &&
        item.mounted > 0 && item.mounted < STEPS)) {
      throw new Error('按键谱视图分组或虚拟挂载数量异常：' + item.groupCount + '/' + item.mounted);
    }
    if (name === 'keys' && (!item.traversal || item.traversal.ok !== true)) {
      throw new Error('按键谱虚拟挂载全轴遍历验证未通过：' + JSON.stringify(item.traversal));
    }
    if (!item.startRange || !item.endRange) {
      throw new Error(name + ' 视图没有可见步骤证据 ' + JSON.stringify({
        start: item.startRange, end: item.endRange, startScroll: item.startScroll,
        endScroll: item.endScroll, mounted: item.mounted, frames: item.frames, client: item.clientSize
      }));
    }
    if (!item.moved || !(item.endScroll > 0) || !(item.scrollDistance > 0)) {
      throw new Error(name + ' 视图未发生真实滚动');
    }
    if (!item.rangeChanged) throw new Error(name + ' 视图滚动后可见步骤范围未变化');
  }

  const report = {
    firstPaintMs: paint['first-paint'] || loadMs,
    firstContentfulPaintMs: paint['first-contentful-paint'] || loadMs,
    coldFirstPaintMs: coldPaint['first-paint'] || coldLoadMs,
    loadMs,
    coldLoadMs,
    // 保留原有字段：默认对应三人分轨；按键谱见 views.keys
    fps: lanesRaw.fps,
    frames: lanesRaw.frames,
    windowMs: lanesRaw.windowMs,
    steps: STEPS,
    views: {
      lanes: lanesRaw,
      keys: keysRaw
    },
    switchedViews: switchRaw,
    heapMB: switchMemory.dom.heapMB,
    domNodes: switchMemory.dom.nodes,
    timelineNodes: switchMemory.dom.timelineNodes,
    // 预算项: 主进程 + 渲染进程（取两种视图与反复切换后的稳定读数）
    memoryMB: switchMemory.memoryMB,
    // 分项与总计（参考, 不参与预算）
    memoryAllMB: switchMemory.memoryAllMB,
    memoryMainMB: switchMemory.memoryMainMB,
    memoryRendererMB: switchMemory.memoryRendererMB,
    memoryGpuMB: switchMemory.memoryGpuMB,
    memoryUtilityMB: switchMemory.memoryUtilityMB,
    memoryOtherMB: switchMemory.memoryOtherMB,
    memoryByTypeMB: switchMemory.memoryByTypeMB,
    memoryStages: {
      initial: {
        memoryMB: initialMemory.memoryMB,
        memoryMainMB: initialMemory.memoryMainMB,
        memoryRendererMB: initialMemory.memoryRendererMB,
        domNodes: initialMemory.dom.nodes,
        timelineNodes: initialMemory.dom.timelineNodes,
        heapMB: initialMemory.dom.heapMB
      },
      lanes: {
        memoryMB: lanesMemory.memoryMB,
        memoryMainMB: lanesMemory.memoryMainMB,
        memoryRendererMB: lanesMemory.memoryRendererMB,
        domNodes: lanesMemory.dom.nodes,
        timelineNodes: lanesMemory.dom.timelineNodes,
        heapMB: lanesMemory.dom.heapMB
      },
      keys: {
        memoryMB: keysMemory.memoryMB,
        memoryMainMB: keysMemory.memoryMainMB,
        memoryRendererMB: keysMemory.memoryRendererMB,
        domNodes: keysMemory.dom.nodes,
        timelineNodes: keysMemory.dom.timelineNodes,
        heapMB: keysMemory.dom.heapMB
      },
      afterSwitch: {
        memoryMB: switchMemory.memoryMB,
        memoryMainMB: switchMemory.memoryMainMB,
        memoryRendererMB: switchMemory.memoryRendererMB,
        domNodes: switchMemory.dom.nodes,
        timelineNodes: switchMemory.dom.timelineNodes,
        heapMB: switchMemory.dom.heapMB
      }
    },
    processes: switchMemory.processes,
    at: new Date().toISOString()
  };

  console.log('PERF_RESULT ' + JSON.stringify(report));
  app.exit(0);
}

app.whenReady()
  .then(main)
  .catch(err => {
    console.error('PERF_ERROR ' + (err && err.message ? err.message : err));
    app.exit(1);
  });
