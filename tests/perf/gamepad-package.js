// CSP-8. Run in Electron against resources extracted from the actual NSIS payload.
'use strict';

const { app, session, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wwaxis-csp8-'));
app.setPath('userData', tmp);
process.env.WW_AXIS_DATA_DIR = path.join(tmp, 'data');

async function audit() {
  session.defaultSession.enableNetworkEmulation({ offline: true });
  const resourcesPath = path.resolve(process.argv[2]);
  const archive = path.join(resourcesPath, 'app.asar');
  const fromApp = file => path.join(archive, file);
  const source = file => path.resolve(__dirname, '../..', file);
  for (const name of ['SDL3.dll', 'SDL3-LICENSE.txt', 'Koffi-LICENSE.txt']) {
    assert.ok(fs.readFileSync(path.join(resourcesPath, 'gamepad', name))
      .equals(fs.readFileSync(source('build/gamepad/' + name))), name);
  }
  for (const name of ['LICENSE', 'NOTICE', 'THIRD_PARTY_NOTICES.md']) {
    assert.ok(fs.readFileSync(path.join(resourcesPath, name)).equals(fs.readFileSync(source(name))), name);
  }
  for (const file of ['desktop/gamepad/controller.js', 'desktop/gamepad-recording.js',
    'desktop/ipc/record-ipc.js', 'js/gamepad-glyphs.js', 'js/gamepad-editor.js', 'js/app-settings-gamepad.js',
    'overlay/overlay.html', 'overlay/view.js', 'css/gamepad-glyphs.css', 'index.html']) {
    assert.ok(fs.readFileSync(fromApp(file)).equals(fs.readFileSync(source(file))), file);
  }
  const moduleName = 'node_modules/@koromix/koffi-win32-x64/win32_x64/koffi.node';
  assert.ok(fs.readFileSync(path.join(archive + '.unpacked', moduleName)).equals(fs.readFileSync(source(moduleName))));
  const Native = require(fromApp('desktop/gamepad/native.js'));
  const { createGamepadService } = require(fromApp('desktop/gamepad/service.js'));
  const settings = require(fromApp('desktop/settings.js'));
  const config = path.join(tmp, 'overlay-settings.json');
  fs.writeFileSync(config, JSON.stringify({ schema: 3, app: { language: 'en' },
    inputFollow: { enabled: false }, keymap: { resonance: 'KeyZ' } }));
  settings.init();
  const old = settings.get();
  assert.equal(old.schema, 4);
  assert.equal(old.inputFollow.gamepad.source, 'keyboard');
  assert.equal(old.inputFollow.enabled, false);
  assert.equal(old.keymap.resonance, 'KeyZ');
  assert.equal(old.app.language, 'en');
  const page = new BrowserWindow({ show: false, webPreferences: {
    contextIsolation: true, sandbox: true, nodeIntegration: false
  } });
  try {
    await page.loadFile(fromApp('index.html'));
    for (let i = 0; i < 80; i++) {
      if (await page.webContents.executeJavaScript("!!document.querySelector('.char-item')")) break;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    const offline = await page.webContents.executeJavaScript(`({
      ui: !!document.querySelector('.char-item'),
      svg: GamepadGlyphs.render({family:'xbox',binding:'lb+west',hold:false}).includes('<svg'),
      editor: typeof GamepadEditor !== 'undefined'
    })`);
    assert.deepEqual(offline, { ui: true, svg: true, editor: true });
  } finally { page.destroy(); }
  const missing = createGamepadService({ native: { resourcesPath: tmp } });
  assert.equal(missing.start({}, () => {}).ok, false);
  assert.equal(missing.status().reason, 'sdl_missing');
  assert.equal(missing.status().pollMode, 'stopped');
  missing.dispose();
  const { createPadController } = require(fromApp('desktop/gamepad/controller.js'));
  const fallback = createGamepadService({ native: { resourcesPath: tmp } });
  const rt = { state: 'running', resetInputs() {} };
  const controller = createPadController({
    service: fallback, Settings: { get: () => ({ inputFollow: { gamepad: { source: 'auto' } } }) },
    Windows: {}, runtime: rt, recording: () => false, sendToOverlay() {}, changed() {}
  });
  assert.equal(controller.sync(true), 'keyboard');
  assert.equal(fallback.status().pollMode, 'stopped');
  controller.dispose();
  const loaded = Native.loadNative({ resourcesPath });
  assert.ok(loaded.ok, JSON.stringify(loaded.code));
  assert.equal(loaded.binding.version, 3004022);
  assert.equal(loaded.binding.koffi.version, '3.5.1');
  assert.ok(Object.keys(require.cache).some(key => key.startsWith(archive) && key.endsWith('koffi.node')));
  const service = createGamepadService({ native: { resourcesPath } });
  const devices = service.list().length;
  assert.equal(service.status().available, true);
  assert.equal(service.status().pollMode, 'stopped');
  service.dispose();
  settings.patchChecked({ inputFollow: { gamepad: { source: 'gamepad' } } });
  settings.init();
  assert.equal(settings.get().inputFollow.gamepad.source, 'gamepad');
  assert.equal(settings.get().keymap.resonance, 'KeyZ');
  assert.doesNotMatch(fs.readFileSync(config, 'utf8'), /"pressId"|"sessionId"|"pressed"|"rawId"/);
  console.log('Package OK', path.basename(path.dirname(resourcesPath)), 'devices', devices);
}
app.on('window-all-closed', () => {});
app.whenReady().then(audit).then(() => app.exit(0), error => {
  console.error(error);
  app.exit(1);
});
