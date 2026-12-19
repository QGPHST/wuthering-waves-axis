/* ============================================================
 * 鸣潮可视化排轴器 · 设置页 · 图形渲染模式（重启生效）
 *
 * 从 app-settings.js 拆出，负责读取 / 保存 GPU 渲染模式选择：
 *   auto      默认：硬件加速（推荐）
 *   no-raster 关闭 GPU 光栅化：降低 GPU 提交内存，滚动帧率略有下降
 *   compat    --disable-gpu 兼容模式：仅驱动异常 / 黑屏 / RDP / 虚拟机
 * 实际启动开关由 desktop/main.js 在 app ready 前读取 app.gpuMode 应用。
 * ============================================================ */

const AppSettingsGpu = (function () {
  'use strict';

  const MODES = ['auto', 'no-raster', 'compat'];
  const STORAGE_KEY = 'wwaxis_gpu_mode';

  function normalize(mode) {
    return MODES.includes(mode) ? mode : 'auto';
  }

  async function syncSelect(ctx) {
    const select = ctx && ctx.els ? ctx.els.setGpuMode : null;
    if (!select) return;
    let mode = 'auto';
    if (window.wwDesktop && typeof window.wwDesktop.getGpuMode === 'function') {
      try {
        const res = await window.wwDesktop.getGpuMode();
        mode = normalize(res && res.mode);
      } catch (err) {
        mode = 'auto';
      }
    } else {
      try { mode = normalize(localStorage.getItem(STORAGE_KEY)); } catch (err) { /* 忽略 */ }
    }
    select.value = mode;
  }

  function bindEvents(ctx) {
    const select = ctx && ctx.els ? ctx.els.setGpuMode : null;
    if (!select) return;
    select.addEventListener('change', () => {
      const next = normalize(select.value);
      select.value = next;
      try { localStorage.setItem(STORAGE_KEY, next); } catch (err) { /* 忽略 */ }
      if (window.wwDesktop && typeof window.wwDesktop.setGpuMode === 'function') {
        window.wwDesktop.setGpuMode(next).catch(() => {});
      }
      ctx.toast('已保存图形设置，重启程序后生效');
    });
  }

  return { MODES, normalize, syncSelect, bindEvents };
})();
