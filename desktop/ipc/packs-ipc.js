/* ============================================================
 * IPC 分组 · 角色数据包
 *   列出内置 + 用户包、导入（复制到 userData）、打开目录
 * ============================================================ */

const CharacterPacks = require('../character-packs');

module.exports = function registerPacksIpc(ctx) {
  const { ipcMain } = ctx;

  ipcMain.handle('packs:list', () => CharacterPacks.list());

  ipcMain.handle('packs:get-all', () => ({
    ok: true,
    packs: CharacterPacks.allData()
  }));

  ipcMain.handle('packs:import', event => CharacterPacks.importPack(event));

  ipcMain.handle('packs:open-folder', () => CharacterPacks.openFolder());
};
