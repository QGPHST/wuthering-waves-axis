/* ============================================================
 * 鸣潮可视化排轴器 · 角色数据包（渲染层）
 *
 * 启动时读取 data/packs/*.json 与 userData/character-packs/*.json，
 * 交给 js/character-packs.js 校验并合并到角色表；导入后即时刷新角色栏。
 * ============================================================ */

const AppPacks = (function () {
  'use strict';

  let ctx = null;
  let state = { total: 0, loaded: 0, failed: 0, files: [], errors: [] };

  async function init(bridge) {
    ctx = bridge;
    await reload(true);
  }

  function statusText() {
    if (!window.wwDesktop || !window.wwDesktop.packs) {
      return '浏览器模式：使用内置角色数据（角色包只在桌面程序加载）。';
    }
    if (!state.total) return '没有找到角色包，使用内置角色数据。';
    return `已加载 ${state.loaded} / ${state.total} 个角色包` +
      (state.failed ? `（${state.failed} 个失败）` : '') +
      '；同 ID 覆盖内置角色，新 ID 追加。';
  }

  function render() {
    const el = ctx && ctx.els ? ctx.els.packsStatus : null;
    if (!el) return;
    const files = state.files.map(item =>
      `${item.fileName}${item.source === 'user' ? '（自定义）' : '（内置）'}`).join(' · ');
    el.textContent = statusText() + (files ? ' 当前：' + files : '');
  }

  async function reload(silent) {
    if (!window.wwDesktop || !window.wwDesktop.packs ||
      typeof window.wwDesktop.packs.list !== 'function') {
      render();
      return null;
    }

    try {
      const res = await window.wwDesktop.packs.list();
      if (!res || !res.ok) {
        render();
        return null;
      }
      // 内置角色已由 data/characters.js 加载; 只应用用户自定义包, 避免启动时重复重建内置角色
      const userEntries = (res.packs || []).filter(item => item && item.source !== 'builtin');
      const packs = userEntries.map(item => item.data);
      const hadCustom = state.loaded > 0;
      const summary = (packs.length || hadCustom)
        ? CharacterPacks.applyAll(packs)
        : { ok: true, loaded: 0, failed: 0, results: [] };
      // 角色包可能新增 / 覆盖角色：清掉画像与配队索引缓存
      if (packs.length || hadCustom) {
        if (typeof Recommend !== 'undefined' && Recommend.reset) Recommend.reset();
        if (typeof TeamLibrary !== 'undefined' && TeamLibrary.reset) TeamLibrary.reset();
      }
      state = {
        total: packs.length,
        loaded: summary.loaded,
        failed: summary.failed,
        files: userEntries.map(item => ({ fileName: item.fileName, source: item.source })),
        errors: summary.results.filter(item => !item.ok).map(item => item.errors[0])
      };
      render();

      // 即使一个包都没加载，也要刷新回内置角色（可能刚移除了自定义包）
      if (ctx && typeof ctx.refreshCharacters === 'function') {
        ctx.refreshCharacters();
      }
      if (!silent && ctx && ctx.toast) {
        ctx.toast(summary.failed
          ? `角色包已加载，${summary.failed} 个失败`
          : '角色包已重新加载');
      }
      return summary;
    } catch (err) {
      console.warn('[packs] 读取失败:', err.message);
      render();
      return null;
    }
  }

  async function importPack() {
    if (!window.wwDesktop || !window.wwDesktop.packs ||
      typeof window.wwDesktop.packs.import !== 'function') {
      ctx.toast('角色包只在桌面程序中可导入');
      return false;
    }
    try {
      const res = await window.wwDesktop.packs.import();
      if (!res || res.canceled) return false;
      if (!res.ok) {
        ctx.toast('导入失败: ' + (res.error || '未知错误'));
        return false;
      }
      await reload(true);
      ctx.toast('角色包已导入：' + res.fileName);
      return true;
    } catch (err) {
      ctx.toast('导入失败: ' + err.message);
      return false;
    }
  }

  async function openFolder() {
    if (!window.wwDesktop || !window.wwDesktop.packs ||
      typeof window.wwDesktop.packs.openFolder !== 'function') {
      ctx.toast('仅桌面程序可用');
      return false;
    }
    const res = await window.wwDesktop.packs.openFolder();
    if (!res || !res.ok) ctx.toast((res && res.error) || '打开目录失败');
    return !!(res && res.ok);
  }

  function bindEvents() {
    const els = ctx.els;
    if (els.packsImport) els.packsImport.addEventListener('click', importPack);
    if (els.packsOpenFolder) els.packsOpenFolder.addEventListener('click', openFolder);
    if (els.packsReload) els.packsReload.addEventListener('click', () => reload(false));
  }

  return { init, bindEvents, reload, render, state: () => state };
})();
