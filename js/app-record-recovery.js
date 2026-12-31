/* 主窗口只拉取主进程当前保留的结果。重载后不自动覆盖任何文档。 */
const AppRecordRecovery = (() => {
  'use strict';

  function create(ctx, api, changedTargetReason) {
    const modal = document.getElementById('modal-record-recovery');
    const el = name => document.getElementById('record-recovery-' + name);
    let target = null;
    let item = null;
    let adopted = null;
    let working = false;
    let dismissed = null;
    let recheck = null;
    let itemReason = '';

    // All callers waiting behind the current operation share one fresh read.
    function queueCheck(explicit) {
      if (!recheck) {
        let resolve;
        const promise = new Promise(done => { resolve = done; });
        recheck = { explicit: false, promise, resolve };
      }
      if (explicit) recheck.explicit = true;
      return recheck.promise;
    }

    function finish() {
      working = false;
      if (recheck) {
        const next = recheck;
        recheck = null;
        next.resolve(check(next.explicit));
      }
    }

    function show(reason = '') {
      if (!item) return;
      const invalid = item.unreadable;
      const details = invalid ? '恢复副本无法读取，原文件已保留。请检查用户资料目录。' :
        '共 ' + item.steps.length + ' 步。' + (item.persisted
          ? '已保留独立恢复副本。' : '恢复副本写入或校验失败，请先另存并检查资料目录。');
      el('message').textContent = reason + details;
      el('retry').hidden = !adopted || adopted.identity !== ctx.getSaveIdentity();
      el('export').hidden = el('discard').hidden = !!invalid;
      ctx.openModal(modal);
    }

    async function resolve(action, proof) {
      if (await api.resolveRecordRecovery(item.recoveryId, action, proof) !== true) {
        show('未确认恢复副本清理成功。');
        return;
      }
      item = null;
      adopted = null;
      dismissed = null;
      ctx.closeModal(modal);
    }

    async function saveAdopted() {
      if (!adopted || adopted.identity !== ctx.getSaveIdentity() || !ctx.saveDraftNow()) {
        show('文档已变化或草稿保存失败。');
        return;
      }
      const generation = ctx.getSaveGeneration();
      const receipt = await UpdateData.flush();
      const status = UpdateData.getStatus();
      if (receipt?.ok !== true || receipt.skipped || status.state !== 'ready' || status.pending ||
          generation !== ctx.getSaveGeneration() || adopted.identity !== ctx.getSaveIdentity()) {
        show('尚未确认此版本的存档同步。');
        return;
      }
      // D13: 原录制单独结算，主进程在实际删除之前复核稳定存档。
      const marker = receipt.marker || receipt;
      await resolve('saved', {
        archiveId: marker.archiveId, revision: marker.revision, teamId: ctx.getSaveTeamId?.() ?? null
      });
    }

    async function check(explicit = false) {
      if (working) return queueCheck(explicit);
      working = true;
      let reading = true;
      try {
        const pending = await api.getRecordRecovery();
        reading = false;
        // A newer notification/click arrived during this read. Process its fresh
        // snapshot first; the older response must not open or adopt anything.
        if (recheck) return queueCheck(explicit);
        if (pending === null) return false;
        if (!pending?.recoveryId && !pending?.unreadable) throw Error('busy');
        if (!item || item.recoveryId !== pending.recoveryId) {
          adopted = null;
          itemReason = '';
        }
        item = pending;
        if (!explicit && dismissed === item.recoveryId) return true;
        const original = target;
        const knownTarget = !item.unreadable && original && original.sessionId === item.sessionId &&
          original.token === item.target?.token && original.documentId === item.target.documentId &&
          original.revision === item.target.revision &&
          original.team.every((id,i) => id === (item.team[i] || null));
        const match = knownTarget && original.identity === ctx.getSaveIdentity();
        if (knownTarget && !match) {
          itemReason = changedTargetReason?.(original) || '';
          if (itemReason) ctx.toast(itemReason);
        }
        target = null;
        if (match && !adopted) {
          if (ctx.applyRecordedSteps(structuredClone(item.steps)) !== true) {
            show('未能写入原文档。');
            return true;
          }
          adopted = { identity: ctx.getSaveIdentity() };
          ctx.toast('已生成 ' + item.steps.length + ' 步，正在保存草稿');
          await saveAdopted();
        } else {
          show(adopted ? '' : itemReason || '无法确认原录制目标，未覆盖当前轴。');
        }
        return !!item;
      } catch {
        if (reading && recheck) return queueCheck(explicit);
        if (item) show('处理未完成。');
        else ctx.toast('暂时无法核对录制结果，请稍后重试');
        return true;
      } finally { finish(); }
    }

    function bind(name, action) {
      el(name).addEventListener('click', async () => {
        if (working || !item) return;
        working = true;
        try { await action(); }
        catch { show('操作未完成，结果仍保留。'); }
        finally { finish(); }
      });
    }
    bind('keep', () => {
      dismissed = item.recoveryId;
      ctx.closeModal(modal);
    });
    bind('discard', async () => {
      if (await ctx.confirmDialog('放弃后将删除这份录制恢复副本，无法撤销。', {
        title: '确认放弃录制结果？', okText: '确认放弃', cancelText: '保留', danger: true
      })) await resolve('discard');
    });
    bind('retry', saveAdopted);
    bind('export', async () => {
      if (typeof api.exportAxisFile !== 'function') return;
      const axis = AxisFile.create({ name: '录制恢复-' + item.created,
        team: item.team, startupSteps: item.steps, loopSteps: [] });
      if (axis.startupSteps.length !== item.steps.length || item.steps.some((step, index) =>
        Object.keys(step).some(key => axis.startupSteps[index][key] !== step[key]))) {
        show('导出会改变录制步骤，已取消。');
        return;
      }
      if (await AppAxisFile.saveAxisFile(axis)) await resolve('exported');
    });

    return { check, arm: value => { target = value; } };
  }

  return { create };
})();
