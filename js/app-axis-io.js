/* ============================================================
 * 鸣潮可视化排轴器 · 轴库 / 导入导出 / 分享
 *
 * 保存为轴（服务端优先, 本地回退）
 * 轴库载入 / 删除 / 导出 / 直接推送到悬浮窗
 * .wwaxis 文件导入导出（双段数据）
 * 分享链接（离线哈希）与 6 位分享码（后端）
 * ============================================================ */

const AppAxisIO = (function () {
  'use strict';

  let ctx = null;
  let sharePayload = null;
  let libraryRequest = 0;

  function saveIdentity() {
    return JSON.stringify([Timeline.getDocumentId(), Timeline.getRevision(),
      ctx.getSaveTeamId?.(), ctx.getAxisName(), ctx.getTeam(), ctx.getAxisSnapshot()]);
  }

  function init(bridge) {
    ctx = bridge;
    AppAxisFile.init({
      els: ctx.els,
      applyAxis: ctx.applyAxis,
      closeModal: ctx.closeModal,
      getTeam: ctx.getTeam,
      getAxisData: currentAxisData
    });
    if (typeof AppCloudShare !== 'undefined') {
      AppCloudShare.init({
        els: ctx.els,
        openModal: ctx.openModal,
        closeModal: ctx.closeModal,
        toast: ctx.toast,
        getIconStyle: () => (typeof getIconStyle === 'function' ? getIconStyle() : ''),
        exportAxisFile: axis => exportAxisData(axis),
        applyImportedData,
        updateBackendStatus: ctx.updateBackendStatus
      });
    }
  }

  // 当前编辑器内容 → .wwaxis 数据（启动轴 + 循环轴 + v4 元数据）
  function currentAxisData() {
    const snapshot = ctx.getAxisSnapshot();
    // 旧版拆分可能已产生超长草稿。允许继续编辑，禁止把截断版发送到文件或悬浮窗。
    if ([snapshot.startupSteps, snapshot.loopSteps].some(list => list.length > AxisFile.MAX_STEPS)) {
      ctx.toast(I18n.t('每段最多 {n} 步，请缩短超长段后重试', { n: AxisFile.MAX_STEPS }));
      return null;
    }
    return AxisFile.create({
      ...snapshot,
      name: ctx.getAxisName(),
      team: ctx.getTeam()
    });
  }

  function totalSteps(axis) {
    if (!axis) return 0;
    if (Array.isArray(axis.startupSteps) || Array.isArray(axis.loopSteps)) {
      return (axis.startupSteps || []).length + (axis.loopSteps || []).length;
    }
    return Array.isArray(axis.steps) ? axis.steps.length : 0;
  }

  function copyToClipboard(text) {
    if (navigator.clipboard) {
      navigator.clipboard.writeText(text);
    } else {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
  }

  /* ---------- 保存 ---------- */

  async function openSaveDialog() {
    if (Timeline.getAllSteps().length === 0) {
      AppShell.alertDialog('当前轴是空的,先排几步吧');
      return;
    }
    if (!ctx.getTeam().length) {
      AppShell.alertDialog('请先在左侧选择队伍角色');
      return;
    }

    const name = ctx.getAxisName();
    if (!name) {
      AppShell.alertDialog('请先在顶栏填写轴名');
      return;
    }

    const payload = currentAxisData();
    if (!payload) return;

    const request = ++libraryRequest;
    const identity = saveIdentity();
    const generation = ctx.getSaveGeneration?.();
    const sameTarget = () => request === libraryRequest && saveIdentity() === identity;
    const current = () => sameTarget() && generation === ctx.getSaveGeneration?.();
    const online = await Api.check();
    if (!sameTarget()) return;
    ctx.updateBackendStatus(online);

    let saved = null;
    let where = '本地';

    if (online) {
      try {
        saved = await Api.saveAxis(payload);
        where = '服务端';
      } catch (e) {
        console.warn('[Api] 保存失败,回退本地:', e);
      }
    }
    if (!current()) return;
    if (!saved) {
      saved = Storage.saveAxis(payload);
      where = '本地';
    }
    if (!saved) {
      ctx.toast(typeof I18n !== 'undefined'
        ? I18n.t('保存失败：浏览器本地存储空间不足，请删除部分轴后重试')
        : '保存失败：浏览器本地存储空间不足，请删除部分轴后重试');
      return;
    }

    // 轴库回执只反馈本次另存，不能清除草稿或队伍存档的失败状态。
    const fields = ['name', 'team', 'startupSteps', 'loopSteps', 'loop', 'variables', 'conditions', 'loopCount'];
    const settings = axis => Object.entries(axis.settings || {}).filter(([,v]) => v != null).sort();
    if (fields.some(key => JSON.stringify(saved[key]) !== JSON.stringify(payload[key])) ||
        JSON.stringify(settings(saved)) !== JSON.stringify(settings(payload))) {
      ctx.toast('轴库回执与保存目标不符，未确认保存成功');
      return;
    }
    if (current()) ctx.toast(`已保存「${saved.name}」到${where}轴库`);
  }

  /* ---------- 分享 ---------- */

  function openShareModal() {
    if (Timeline.getAllSteps().length === 0) {
      AppShell.alertDialog('当前轴是空的,先排几步吧');
      return;
    }
    if (ctx.getTeam().length !== 3) {
      AppShell.alertDialog('分享要求固定 3 人队伍\n当前队伍 ' + ctx.getTeam().length + ' 人');
      return;
    }

    sharePayload = currentAxisData();
    if (!sharePayload) return;
    const check = AxisFile.validate(sharePayload, { allowMissing: true });
    if (!check.ok) {
      sharePayload = null;
      AppShell.alertDialog('轴数据校验失败: ' + check.errors.slice(0, 3).join('；'));
      return;
    }

    if (typeof AppCloudShare !== 'undefined' && AppCloudShare.openShare(sharePayload)) return;
    ctx.els.shareOutput.value = '';
    ctx.els.shareStatus.textContent = '选择一种分享方式（启动轴 + 循环轴一起分享）';
    ctx.openModal(ctx.els.modalShare);
  }

  async function generateShareLink() {
    if (!sharePayload) return;
    const url = Share.buildShareUrl({
      team: sharePayload.team,
      startupSteps: sharePayload.startupSteps,
      loopSteps: sharePayload.loopSteps,
      settings: sharePayload.settings,
      variables: sharePayload.variables,
      conditions: sharePayload.conditions,
      loopCount: sharePayload.loopCount,
      loop: sharePayload.loop,
      iconStyle: typeof getIconStyle === 'function' ? getIconStyle() : ''
    });
    ctx.els.shareOutput.value = url;
    ctx.els.shareStatus.textContent = '哈希链接已生成（离线可用，包含双段轴）';
  }

  async function generateShareCode() {
    if (!sharePayload) return;
    const online = await Api.check();
    ctx.updateBackendStatus(online);

    if (!online) {
      ctx.els.shareStatus.textContent = '后端未连接，无法生成分享码；请使用哈希链接';
      return;
    }

    try {
      const code = await Api.createShare({
        ...sharePayload,
        iconStyle: typeof getIconStyle === 'function' ? getIconStyle() : ''
      });
      ctx.els.shareOutput.value = code;
      ctx.els.shareStatus.textContent = '6 位分享码已生成（需要同一后端环境）';
    } catch (err) {
      ctx.els.shareStatus.textContent = '生成失败: ' + err.message;
    }
  }

  function copyShareOutput() {
    const text = ctx.els.shareOutput.value.trim();
    if (!text) {
      ctx.toast('还没有生成分享内容');
      return;
    }
    copyToClipboard(text);
    ctx.toast('已复制分享内容');
  }

  /* ---------- 轴库 ---------- */

  async function openAxisLib() {
    const online = await Api.check();
    ctx.updateBackendStatus(online);

    let lib = [];
    let source = '本地 localStorage';

    if (online) {
      try {
        lib = await Api.listAxes();
        source = '服务端';
      } catch (e) {
        console.warn('[Api] 轴库读取失败,回退本地:', e);
        lib = Storage.getAxisLib();
      }
    } else {
      lib = Storage.getAxisLib();
    }

    ctx.els.modalLibList.innerHTML = '';

    // 来源提示
    const hint = document.createElement('div');
    hint.style.cssText = 'font-size:11px;color:var(--ink-mute);margin-bottom:8px';
    hint.textContent = `轴库来源: ${source}`;
    ctx.els.modalLibList.appendChild(hint);

    if (lib.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty';
      empty.textContent = '轴库还是空的。排好轴后点「保存」存入。';
      ctx.els.modalLibList.appendChild(empty);
    } else {
      lib.forEach(axis => {
        const item = document.createElement('div');
        item.className = 'axis-item';
        const startupCount = Array.isArray(axis.startupSteps) ? axis.startupSteps.length : 0;
        const loopCount = Array.isArray(axis.loopSteps)
          ? axis.loopSteps.length
          : (Array.isArray(axis.steps) ? axis.steps.length : 0);
        item.innerHTML = `
          <div class="axis-name">${esc(axis.name)}</div>
          <div class="axis-meta">启动 ${startupCount} 步 ×1 · 循环 ${loopCount} 步 ↻ · ${axis.team?.length || 0} 人</div>
        `;

        const loadBtn = document.createElement('button');
        loadBtn.className = 'btn ghost';
        loadBtn.textContent = '载入';
        loadBtn.addEventListener('click', () => {
          loadAxisIntoEditor(axis);
          ctx.closeModal(ctx.els.modalLib);
        });

        const overlayBtn = document.createElement('button');
        overlayBtn.className = 'btn ghost';
        overlayBtn.innerHTML = '<span class="ui-ico" data-ui="overlay"></span>悬浮窗';
        overlayBtn.title = '载入这条轴并显示到悬浮窗';
        overlayBtn.addEventListener('click', async () => {
          const loaded = loadAxisIntoEditor(axis);
          ctx.closeModal(ctx.els.modalLib);
          const ok = await ctx.pushAxisToOverlay(loaded);
          ctx.setOverlayVisible(!!ok);
          ctx.syncOverlayButton();
        });

        const exportBtn = document.createElement('button');
        exportBtn.className = 'btn ghost';
        exportBtn.textContent = '导出';
        exportBtn.title = '导出为 .wwaxis 文件';
        exportBtn.addEventListener('click', () => exportAxisData(axis));

        const delBtn = document.createElement('button');
        delBtn.className = 'btn ghost danger';
        delBtn.textContent = '删除';
        delBtn.addEventListener('click', async () => {
          const ok = await AppShell.confirmDialog(`删除轴「${axis.name}」?`, {
            title: '删除轴',
            okText: '删除',
            danger: true
          });
          if (!ok) return;
          if (online && String(axis.id).startsWith('axis_')) {
            try {
              await Api.deleteAxis(axis.id);
            } catch (e) {
              console.warn('[Api] 删除失败:', e);
              if (!Storage.deleteAxis(axis.id)) {
                ctx.toast(typeof I18n !== 'undefined' ? I18n.t('删除失败：本地存储不可写') : '删除失败：本地存储不可写');
              }
            }
          } else {
            if (!Storage.deleteAxis(axis.id)) {
              ctx.toast(typeof I18n !== 'undefined' ? I18n.t('删除失败：本地存储不可写') : '删除失败：本地存储不可写');
            }
          }
          openAxisLib(); // 刷新列表
        });

        item.appendChild(loadBtn);
        item.appendChild(overlayBtn);
        item.appendChild(exportBtn);
        item.appendChild(delBtn);
        ctx.els.modalLibList.appendChild(item);
      });
    }

    ctx.openModal(ctx.els.modalLib);
  }

  /* ---------- 导入：链接 / 分享码 / 轴文件 ---------- */

  function openImportDialog() {
    if (typeof AppCloudShare !== 'undefined' && AppCloudShare.openImport()) return;
    ctx.els.modalImportInput.value = '';
    if (ctx.els.importFileInput) ctx.els.importFileInput.value = '';
    ctx.openModal(ctx.els.modalImport);
    ctx.els.modalImportInput.focus();
  }

  async function doImport() {
    const liveInput = document.getElementById('import-input');
    const raw = String((liveInput ? liveInput.value : ctx.els.modalImportInput.value) || '').trim();
    if (!raw) return;

    // 分支 1: JSON 文本（.wwaxis 文件内容）
    if (raw.startsWith('{')) {
      importAxisFromText(raw, '粘贴的 JSON');
      return;
    }

    // 分支 2: 6 位分享码 (需后端在线)
    if (/^[A-Za-z0-9]{6}$/.test(raw) && !raw.includes(':')) {
      const online = await Api.check();
      ctx.updateBackendStatus(online);
      if (online) {
        try {
          const data = await Api.getShare(raw.toUpperCase());
          await applyImportedData(data);
          return;
        } catch (e) {
          AppShell.alertDialog('分享码读取失败: ' + e.message);
          return;
        }
      }
      AppShell.alertDialog('当前是本地模式,无法读取分享码。请启动后端后再试。');
      return;
    }

    // 分支 3: 哈希链接 / base64
    const marked = raw.match(/wuthering-axis:([A-Za-z0-9+/=]+)/);
    const b64 = marked ? marked[1] : raw.replace(/\s+/g, '');
    return applyImportedData(Share.decodeAxis(b64));
  }

  // 分享链接携带发送时的图标风格；导入时同步，保证同一按键显示同一套图标
  function applySharedIconStyle(data) {
    const style = data && data.iconStyle;
    if ((style !== 'game' && style !== 'action') ||
        typeof getIconStyle !== 'function' || typeof setIconStyle !== 'function') return false;
    if (getIconStyle() === style) return false;
    setIconStyle(style);
    const select = document.getElementById('set-icon-style');
    if (select) select.value = style;
    if (window.wwDesktop && typeof window.wwDesktop.setIconStyle === 'function') {
      window.wwDesktop.setIconStyle(style).catch(() => {});
    }
    return true;
  }

  async function applyImportedData(data, options) {
    if (!data) {
      AppShell.alertDialog('链接解析失败,请检查格式是否正确');
      return false;
    }

    const segments = [data.startupSteps, data.loopSteps, data.steps];
    if (segments.some(list => Array.isArray(list) && list.length > AxisFile.MAX_STEPS)) {
      AppShell.alertDialog('轴数据超过每段 ' + AxisFile.MAX_STEPS + ' 步上限');
      return false;
    }

    // 先检查原始字段，再补默认值，避免被规范化掩盖无效动作、队员或切人目标。
    const check = AxisFile.validate({
      ...data, format: AxisFile.FORMAT, version: AxisFile.VERSION, name: data.name || '分享轴'
    }, { allowMissing: true, legacyKeys: data.shareVersion < 3 });
    if (!check.ok) {
      AppShell.alertDialog('轴数据校验失败: ' + check.errors.slice(0, 3).join('；'));
      return false;
    }

    if (check.missing.length && !(options && options.confirmedMissing)) {
      const message = I18n.t('缺少角色包：{ids}。是否保留原槽位和全部步骤导入？', { ids: check.missing.join(', ') });
      const ok = await AppShell.confirmDialog(message, { title: '导入轴', okText: '仍要导入' });
      if (!ok) return false;
    }

    const styleChanged = applySharedIconStyle(data);
    ctx.applyAxis(check.axis);
    ctx.closeModal(ctx.els.modalImport);
    if (styleChanged) ctx.toast(I18n.t('已按分享者的图标风格显示'));
    return true;
  }

  /* ---------- .wwaxis 轴文件读写（委托 app-axis-file.js） ---------- */

  function importFileObject(file) {
    return AppAxisFile.importFileObject(file);
  }

  function importAxisFromText(text, source) {
    return AppAxisFile.importAxisFromText(text, source);
  }

  function pickAxisFile() {
    return AppAxisFile.pickAxisFile();
  }

  function loadAxisIntoEditor(axisData) {
    return AppAxisFile.loadAxisIntoEditor(axisData);
  }

  async function saveAxisFile(axisFile, options) {
    return AppAxisFile.saveAxisFile(axisFile, options);
  }

  async function exportCurrentAxisFile() {
    return AppAxisFile.exportCurrentAxisFile();
  }

  async function exportAxisData(axisData) {
    return AppAxisFile.exportAxisData(axisData);
  }

  async function exportCurrentAxisV3() {
    return AppAxisFile.exportCurrentAxisV3();
  }

  /* ---------- 事件 ---------- */

  function bindEvents() {
    const els = ctx.els;
    if (typeof AppCloudShare !== 'undefined') AppCloudShare.bindEvents();
    Skydive.bind(ctx);

    els.btnSave.addEventListener('click', openSaveDialog);
    els.btnLib.addEventListener('click', openAxisLib);
    els.btnImport.addEventListener('click', openImportDialog);

    // 分享
    els.btnShare.addEventListener('click', openShareModal);
    els.modalShareClose.addEventListener('click', () => ctx.closeModal(els.modalShare));
    els.modalShare.addEventListener('click', (e) => {
      if (e.target === els.modalShare) ctx.closeModal(els.modalShare);
    });
    els.shareLink.addEventListener('click', generateShareLink);
    els.shareCode.addEventListener('click', generateShareCode);
    els.shareCopy.addEventListener('click', copyShareOutput);

    // 轴库 / 导入弹窗
    els.modalLibClose.addEventListener('click', () => ctx.closeModal(els.modalLib));
    els.modalImportClose.addEventListener('click', () => ctx.closeModal(els.modalImport));
    els.modalImportConfirm.addEventListener('click', doImport);
    [els.modalLib, els.modalImport].forEach(m => {
      m.addEventListener('click', (e) => {
        if (e.target === m) ctx.closeModal(m);
      });
    });

    // 轴文件：选择 / 拖入
    els.importFileBtn.addEventListener('click', pickAxisFile);
    els.importFileInput.addEventListener('change', () => {
      const file = els.importFileInput.files && els.importFileInput.files[0];
      if (file) importFileObject(file);
      els.importFileInput.value = '';
    });
    els.importDrop.addEventListener('dragover', (e) => {
      e.preventDefault();
      els.importDrop.classList.add('dragover');
    });
    els.importDrop.addEventListener('dragleave', () => els.importDrop.classList.remove('dragover'));
    els.importDrop.addEventListener('drop', (e) => {
      e.preventDefault();
      els.importDrop.classList.remove('dragover');
      const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (file) importFileObject(file);
    });

    // 整个窗口都支持拖入 .wwaxis
    window.addEventListener('dragover', (e) => {
      const types = e.dataTransfer && Array.from(e.dataTransfer.types || []);
      if (types && types.includes('Files')) e.preventDefault();
    });
    window.addEventListener('drop', (e) => {
      const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (!file) return;
      e.preventDefault();
      importFileObject(file);
    });

    // 导出下拉
    els.btnExportMenu.addEventListener('click', (e) => {
      e.stopPropagation();
      els.exportDropdown.classList.toggle('open');
    });
    els.exportMenu.addEventListener('click', (e) => {
      const item = e.target.closest('button[data-export]');
      if (!item) return;
      els.exportDropdown.classList.remove('open');
      const kind = item.dataset.export;
      if (kind === 'skydive') Skydive.open(currentAxisData());
      else if (kind === 'txt' || kind === 'img') {
        const axis = currentAxisData();
        if (!axis) return;
        if (kind === 'txt') ctx.exportAsText(axis);
        else ctx.exportAsImage(axis);
      } else if (kind === 'axis') exportCurrentAxisFile();
      else if (kind === 'axis-v3') exportCurrentAxisV3();
    });
    document.addEventListener('click', () => els.exportDropdown.classList.remove('open'));
  }

  return {
    init,
    bindEvents,
    openSaveDialog,
    openShareModal,
    openAxisLib,
    openImportDialog,
    doImport,
    applyImportedData,
    importFileObject,
    importAxisFromText,
    loadAxisIntoEditor,
    saveAxisFile,
    exportCurrentAxisFile,
    exportCurrentAxisV3,
    exportAxisData,
    currentAxisData,
    totalSteps
  };
})();
