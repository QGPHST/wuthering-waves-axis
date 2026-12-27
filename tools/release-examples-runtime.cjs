'use strict';

/* RC-3 共享运行时：在 Node vm 中装载真实浏览器模块与角色数据。
 * 只读，不访问 examples/axes 或任何用户文件。 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');

function loadRuntime() {
  const sandbox = {
    console: { log() {}, warn() {}, error() {} },
    Blob,
    btoa,
    atob,
    TextEncoder,
    TextDecoder,
    getIconStyle: () => 'game'
  };
  vm.createContext(sandbox);

  const scripts = [
    'data/constants.js',
    'data/mechanics.js',
    'data/characters.js',
    'data/character-kits.js',
    'data/character-index.js',
    'js/step-model.js',
    'js/axis-v4.js'
  ];
  for (const rel of scripts) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, rel), 'utf8'), sandbox, { filename: rel });
  }

  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', 'axis-file.js'), 'utf8') +
    '\n;globalThis.__AxisFile = AxisFile;', sandbox, { filename: 'js/axis-file.js' });
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', 'share.js'), 'utf8') +
    '\n;globalThis.__Share = Share;', sandbox, { filename: 'js/share.js' });
  vm.runInContext('globalThis.__CHARACTERS = CHARACTERS;' +
    'globalThis.__EXTRA = CHARACTER_EXTRA_ICONS;' +
    'globalThis.__MODES = CharacterModes;', sandbox, { filename: 'rc3-runtime-exports.js' });

  return {
    ROOT,
    AxisFile: sandbox.__AxisFile,
    Share: sandbox.__Share,
    CHARACTERS: sandbox.__CHARACTERS,
    EXTRA_ICONS: sandbox.__EXTRA,
    CharacterModes: sandbox.__MODES,
    getChar: sandbox.getChar
  };
}

module.exports = { loadRuntime };
