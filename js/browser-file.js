/* ============================================================
 * 浏览器端文件下载 / 读取
 *
 * 桌面桥不可用时的统一回退，避免设置备份、队伍文件、轴文件、
 * 导出与 Skydive 各自复制一份 Blob / FileReader 逻辑。
 * 只依赖 DOM，不读取应用状态；异常交给调用方决定提示文案。
 * ============================================================ */

const BrowserFile = (function () {
  'use strict';

  function download(blob, fileName) {
    const url = URL.createObjectURL(blob);
    let link;
    try {
      link = document.createElement('a');
      link.href = url;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      return true;
    } finally {
      // 浏览器可能异步开始下载。即使创建或点击链接失败，也要释放对象 URL。
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      if (link) link.remove();
    }
  }

  function downloadText(text, fileName, mime) {
    return download(new Blob([text], { type: mime || 'application/json;charset=utf-8' }), fileName);
  }

  async function readText(file) {
    if (file && typeof file.text === 'function') return file.text();
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = reader.onabort = () => reject(new Error('文件读取失败'));
      reader.readAsText(file);
    });
  }

  return { download, downloadText, readText };
})();
