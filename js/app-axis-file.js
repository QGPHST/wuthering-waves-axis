/* ============================================================
 * 鸣潮可视化排轴器 · .wwaxis 文件读写
 *
 * 从 js/app-axis-io.js 拆出（1.1.1 结构收尾）:
 *   导入（文件 / 文本 / 拖入）/ 导出（当前轴 / 指定轴 / v3 降级）
 *   载入轴库条目
 *
 * 轴库 / 分享 / 保存为轴仍由 app-axis-io.js 负责。
 * ============================================================ */

const AppAxisFile = (function () {
  'use strict';

  let ctx = null;

  function init(bridge) {
    ctx = bridge;
  }

  function readFileText(file) {
    if (typeof file.text === 'function') return file.text();
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('文件读取失败'));
      reader.readAsText(file);
    });
  }

  async function importFileObject(file) {
    if (!file) return;
    if (file.name && !/\.(wwaxis|json)$/i.test(file.name)) {
      AppShell.alertDialog('请选择 .wwaxis 或 .json 轴文件');
      return;
    }
    if (file.size > AxisFile.MAX_BYTES) {
      AppShell.alertDialog('导入失败: 文件超过 512KB 上限');
      return;
    }
    try {
      importAxisFromText(await readFileText(file), file.name || '轴文件');
    } catch (err) {
      AppShell.alertDialog('导入失败: ' + err.message);
    }
  }

  function importAxisFromText(text, source) {
    const result = AxisFile.parse(text, { allowMissing: true });
    if (!result.ok) {
      AppShell.alertDialog(`导入失败（${source}）\n\n` + result.errors.join('\n'));
      return false;
    }

    const axis = result.axis;
    ctx.applyAxis(axis);
    ctx.closeModal(ctx.els.modalImport);

    const warnings = Array.isArray(result.warnings) ? result.warnings : [];
    if (result.missing.length) warnings.push(I18n.t('缺少角色包，已保留原槽位和步骤：{ids}', { ids: result.missing.join(', ') }));
    AppShell.alertDialog(`已导入「${axis.name}」${result.migrated ? '（旧版已升级到 v4）' : ''}\n` +
      `${axis.team.length} 人 · 启动 ${axis.startupSteps.length} 步 ×1 · 循环 ${axis.loopSteps.length} 步 ↻` +
      (warnings.length ? '\n\n' + warnings.join('\n') : ''));
    return true;
  }

  async function pickAxisFile() {
    // 桌面程序：原生打开对话框
    if (window.wwDesktop && typeof window.wwDesktop.importAxisFile === 'function') {
      try {
        const res = await window.wwDesktop.importAxisFile();
        if (!res || res.canceled) return;
        if (!res.ok) {
          AppShell.alertDialog('导入失败: ' + (res.error || '未知错误'));
          return;
        }
        importAxisFromText(res.text, res.fileName || '轴文件');
      } catch (err) {
        AppShell.alertDialog('导入失败: ' + err.message);
      }
      return;
    }
    // 浏览器：隐藏 file input
    ctx.els.importFileInput.click();
  }

  function loadAxisIntoEditor(axisData) {
    const axis = AxisFile.create({
      version: axisData.version,
      name: axisData.name,
      team: axisData.team,
      startupSteps: axisData.startupSteps,
      loopSteps: axisData.loopSteps,
      steps: axisData.steps,
      loop: axisData.loop,
      settings: axisData.settings,
      variables: axisData.variables,
      conditions: axisData.conditions,
      loopCount: axisData.loopCount,
      created: axisData.created
    });

    ctx.applyAxis(axis);
    return axis;
  }

  async function saveAxisFile(axisFile, options) {
    const opts = options && typeof options === 'object' ? options : {};
    const check = AxisFile.validate(axisFile, { allowMissing: true });
    if (!check.ok) {
      AppShell.alertDialog('这条轴暂时无法导出:\n\n' + check.errors.join('\n'));
      return false;
    }

    const text = AxisFile.serialize(axisFile);
    const fileName = AxisFile.suggestFileName(axisFile.name);

    // 桌面程序：原生保存对话框
    if (window.wwDesktop && typeof window.wwDesktop.exportAxisFile === 'function') {
      try {
        const res = await window.wwDesktop.exportAxisFile(fileName, text);
        if (!res || res.canceled) return false;
        if (!res.ok) {
          AppShell.alertDialog('导出失败: ' + (res.error || '未知错误'));
          return false;
        }
        AppShell.alertDialog((opts.title || '已导出') + ':\n' + res.filePath +
          (opts.note ? '\n\n' + opts.note : ''));
        return true;
      } catch (err) {
        AppShell.alertDialog('导出失败: ' + err.message);
        return false;
      }
    }

    // 浏览器：直接下载
    try {
      const blob = new Blob([text], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return true;
    } catch (err) {
      AppShell.alertDialog('导出失败: ' + err.message);
      return false;
    }
  }

  async function exportCurrentAxisFile() {
    if (!ctx.getTeam().length) {
      AppShell.alertDialog('请先在左侧选择队伍角色');
      return;
    }
    if (ctx.getTeam().length !== 3) {
      AppShell.alertDialog(`导出 .wwaxis 轴文件需要固定 3 人队伍\n当前队伍 ${ctx.getTeam().length} 人`);
      return;
    }
    if (Timeline.getAllSteps().length === 0) {
      AppShell.alertDialog('当前轴是空的,先排几步吧');
      return;
    }

    const axis = ctx.getAxisData();
    if (axis) await saveAxisFile(axis);
  }

  async function exportAxisData(axisData) {
    const axis = AxisFile.create({
      version: axisData.version,
      name: axisData.name,
      team: axisData.team,
      startupSteps: axisData.startupSteps,
      loopSteps: axisData.loopSteps,
      steps: axisData.steps,
      loop: axisData.loop,
      settings: axisData.settings,
      variables: axisData.variables,
      conditions: axisData.conditions,
      loopCount: axisData.loopCount,
      created: axisData.created
    });
    if (axis.team.length !== 3) {
      AppShell.alertDialog(`轴「${axis.name}」不是 3 人队伍,无法导出 .wwaxis`);
      return;
    }
    await saveAxisFile(axis);
  }

  // v4 → v3 降级导出（旧客户端可读；条件字段会丢失并提示）
  async function exportCurrentAxisV3() {
    if (!ctx.getTeam().length) {
      AppShell.alertDialog('请先在左侧选择队伍角色');
      return;
    }
    if (ctx.getTeam().length !== 3) {
      AppShell.alertDialog(`导出 .wwaxis 轴文件需要固定 3 人队伍\n当前队伍 ${ctx.getTeam().length} 人`);
      return;
    }
    if (Timeline.getAllSteps().length === 0) {
      AppShell.alertDialog('当前轴是空的,先排几步吧');
      return;
    }

    const axis = ctx.getAxisData();
    if (!axis) return;
    const result = AxisFile.downgrade(axis);
    await saveAxisFile(result.axis, {
      title: '已导出 v3 兼容轴',
      note: result.warnings.length
        ? '以下 v4 字段已丢弃：\n' + result.warnings.join('\n')
        : '这条轴没有 v4 条件字段，降级后内容一致。'
    });
  }

  return {
    init,
    importFileObject,
    importAxisFromText,
    pickAxisFile,
    loadAxisIntoEditor,
    saveAxisFile,
    exportCurrentAxisFile,
    exportAxisData,
    exportCurrentAxisV3
  };
})();
