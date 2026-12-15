/* ============================================================
 * 鸣潮可视化排轴器 · 后端 API 客户端
 *
 * 行为:
 *   - 页面通过 http(s) 打开时探测 /api/health
 *   - 后端在线 → 轴库/分享码走服务端
 *   - 后端离线或 file:// 打开 → 自动回退 localStorage (原逻辑)
 * ============================================================ */

const Api = (function () {

  const TIMEOUT = 1500;
  let status = 'unknown';       // unknown | online | offline
  let checkPromise = null;

  function request(url, options = {}) {
    return new Promise((resolve, reject) => {
      if (typeof fetch !== 'function') { reject(new Error('no fetch')); return; }

      const ctrl = new AbortController();
      const timer = setTimeout(() => {
        ctrl.abort();
        reject(new Error('timeout'));
      }, options.timeout || TIMEOUT);

      fetch(url, {
        method: options.method || 'GET',
        headers: options.body ? { 'Content-Type': 'application/json' } : undefined,
        body: options.body ? JSON.stringify(options.body) : undefined,
        signal: ctrl.signal
      })
        .then(async res => {
          clearTimeout(timer);
          if (!res.ok) {
            let msg = 'HTTP ' + res.status;
            try {
              const err = await res.json();
              if (err && err.error) msg = err.error;
            } catch {}
            throw new Error(msg);
          }
          resolve(await res.json());
        })
        .catch(err => {
          clearTimeout(timer);
          reject(err);
        });
    });
  }

  /* 探测后端：checkPromise 只用于并发去重，请求结束立即释放；
     否则后端晚于页面启动时，后续 check 会一直拿到旧的 false */
  function check(force) {
    if (location.protocol === 'file:') {
      status = 'offline';
      return Promise.resolve(false);
    }
    if (checkPromise && !force) return checkPromise;

    const pending = request('/api/health', { timeout: 800 })
      .then(() => { status = 'online'; return true; })
      .catch(() => { status = 'offline'; return false; })
      .then(online => {
        if (checkPromise === pending) checkPromise = null;
        return online;
      });

    checkPromise = pending;
    return pending;
  }

  function isOnline() { return status === 'online'; }
  function getStatus() { return status; }

  /* ---------- 轴库 ---------- */

  async function listAxes() {
    const res = await request('/api/axes');
    return res.axes || [];
  }

  async function saveAxis(data) {
    const res = await request('/api/axes', { method: 'POST', body: data });
    return res.axis;
  }

  async function deleteAxis(id) {
    await request('/api/axes/' + encodeURIComponent(id), { method: 'DELETE' });
    return true;
  }

  /* ---------- 分享码 ---------- */

  async function createShare(data) {
    const res = await request('/api/shares', { method: 'POST', body: data });
    return res.code;
  }

  async function getShare(code) {
    const res = await request('/api/shares/' + encodeURIComponent(code));
    return res.data;
  }

  return {
    check, isOnline, getStatus,
    listAxes, saveAxis, deleteAxis,
    createShare, getShare
  };
})();
