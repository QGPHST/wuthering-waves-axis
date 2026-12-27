// CSP-8. Summarize two completed runs without storing raw input or device identifiers.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const folder = path.resolve(process.argv[2] || 'dist/csp8');
const read = name => JSON.parse(fs.readFileSync(path.join(folder, name + '.json'), 'utf8'));
const baseline = read('keyboard');
const candidate = read('gamepad');
assert.deepEqual(candidate.screen, baseline.screen);
assert.ok(candidate.refreshHz > 0);
assert.equal(candidate.refreshHz, baseline.refreshHz);
assert.equal(candidate.playback.durationMs, baseline.playback.durationMs);

function summarize(data, source) {
  assert.equal(data.fixture, source);
  const { playback, curve, checks, scenarios, cleanup, stopped } = data;
  assert.ok(playback.elapsedMs >= 300000 && playback.durationMs >= 300000);
  assert.deepEqual(playback.interruptions, []);
  assert.ok(checks.fixture && checks.stopped && Object.values(checks).every(Boolean));
  assert.ok(curve.length >= 31 && curve.every(r => r.visible && r.rendererCount === 2 && r.state === 'running'));
  assert.ok(curve.every((r, i) => !i || r.advances > curve[i - 1].advances));
  // A pulse may still be waiting for the first SDL poll at a sample boundary.
  assert.ok(curve.every(row => [0, 1].includes(row.input.pulses - row.advances)));
  assert.equal(curve.at(-1).advances, curve.at(-1).input.pulses);
  assert.equal(stopped.mode, 'stopped');
  assert.equal(stopped.keyboard, false);
  assert.equal(cleanup.residualRendererPids.length, 0);
  const round = n => Math.round(n * 100) / 100;
  function stats(field) {
    const values = curve.slice(1).map(row => row[field]);
    assert.ok(values.every(Number.isFinite), field);
    const delta = values.at(-1) - values[0];
    values.sort((a, b) => a - b);
    const mid = Math.floor(values.length / 2);
    const median = (values[mid] + values[Math.floor((values.length - 1) / 2)]) / 2;
    return { median: round(median), min: values[0], max: values.at(-1), endMinusFirst: round(delta) };
  }
  return {
    source, at: data.at, elapsedMs: playback.elapsedMs, pulses: playback.pulses,
    initialPulses: curve[0].input.pulses, initialAdvances: curve[0].advances,
    totalPulses: curve.at(-1).input.pulses, totalAdvances: curve.at(-1).advances,
    advances: playback.advances, sampleCount: curve.length - 1,
    cpuPercent: stats('cpuPercent'), browserTabsMB: stats('memoryMB'),
    privateMB: stats('privateMB'), allProcessesMB: stats('memoryAllMB'),
    mainHeapUsedMB: stats('mainHeapUsedMB'),
    overlayFps: scenarios.dualVisible.rafOverlay.fps, mainFps: scenarios.dualVisible.rafMain.fps,
    minimizedOverlayFps: scenarios.mainMinimized.rafOverlay.fps,
    restoredFrameMs: scenarios.restored.restoreFrameMs,
    recycleElapsedMs: cleanup.recycleElapsedMs, checks,
    samples: curve.map(row => [row.elapsedMs, row.advances, row.cpuPercent, row.memoryMB, row.privateMB, row.memoryAllMB, row.input.pulses])
  };
}
const report = {
  screen: candidate.screen, refreshHz: candidate.refreshHz,
  sampleFields: ['elapsedMs', 'advances', 'cpuPercent', 'browserTabsMB', 'privateMB', 'allProcessesMB', 'pulses'],
  keyboard: summarize(baseline, 'keyboard'), gamepad: summarize(candidate, 'gamepad')
};
fs.writeFileSync(path.join(folder, 'comparison.json'), JSON.stringify(report, null, 2) + '\n');
for (const mode of ['keyboard', 'gamepad']) {
  const row = report[mode];
  console.log(mode, row.advances, row.cpuPercent.median, row.browserTabsMB.median, row.privateMB.median);
}
