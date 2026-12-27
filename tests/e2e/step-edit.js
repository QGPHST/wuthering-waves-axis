/* D1 · 复用 skills-bar.test.js 的临时 Electron 窗口和椿散守样例。 */
'use strict';

module.exports = async function checkStepEdit(win, check) {
  const results = await win.webContents.executeJavaScript(`(${runInEditor.toString()})()`);
  for (const [name, passed] of Object.entries(results)) check(name, passed);
};

function runInEditor() {
  const find = sel => document.querySelector(sel);
  const bar = find('#step-edit');
  const field = find('#step-seconds');
  const btn = op => find('[data-edit="' + op + '"]');
  const card = index => find('.lane-step[data-index="' + index + '"]');
  const key = (el, value, options) => el.dispatchEvent(new KeyboardEvent('keydown', {
    key: value, bubbles: true, cancelable: true, ...options
  }));
  const sample = { startupSteps: Timeline.getStartupSteps(), loopSteps: Timeline.getLoopSteps() };
  const original = JSON.stringify(sample);
  const results = {};
  const saved = () => JSON.stringify({ startupSteps: Timeline.getStartupSteps(), loopSteps: Timeline.getLoopSteps() });
  const custom = structuredClone(sample);
  Object.assign(custom.loopSteps[7], { hint: '等声骸结束', input: 'KeyT', anchor: 'startE' });
  const reset = () => {
    Timeline.load(custom);
    card(7).click();
  };
  const at = index => Timeline.cursorIndex() === index &&
    find('.current .lane-step')?.dataset.index === String(index) &&
    find('.se-index').textContent === (index + 1) + ' / ' + Timeline.getSteps().length;
  const intact = () => find('.se-key').textContent === 'T' &&
    find('.se-hint').textContent === '等声骸结束' &&
    find('#step-hint')?.value === '等声骸结束' &&
    find('.current .lane-step')?.dataset.key === 'T' &&
    Timeline.getSteps()[Timeline.cursorIndex()]?.anchor === 'startE';

  reset();
  const before = saved();
  results['D1 选中步骤同步步号、动作、时长、提示和自定义键'] = at(7) && intact() &&
    field.value === '1.6' && find('.se-name').textContent.includes('共鸣技能');
  btn('more').click();
  results['D1 加时后更新下一列起点，单次撤销和重做同步时长、键位与提示'] =
    field.value === '1.7' && card(8).parentElement.querySelector('.lane-time').textContent === '12.0' &&
    Timeline.undo() && !Timeline.canUndo() && before === saved() && at(7) && intact() &&
    field.value === '1.6' && card(8).parentElement.querySelector('.lane-time').textContent === '11.9' &&
    Timeline.redo() && at(7) && intact() && field.value === '1.7';
  btn('less').click();
  results['D1 减时按 0.1 秒调整'] = field.value === '1.6' && at(7);
  reset();
  function input(value, confirm) {
    field.focus();
    field.value = value;
    if (confirm) key(field, confirm);
    else field.blur();
  }
  input('5.2', 'Escape');
  input('61', 'Enter');
  input('abc');
  results['D1 取消或非法时长不改轴，不占用撤销'] = !Timeline.canUndo() && saved() === before &&
    field.value === '1.6' && at(7);
  input('2.35', 'Enter');
  results['D1 输入时长回车提交并按一位小数取整'] = field.value === '2.4' && at(7) &&
    intact() && Timeline.undo() && !Timeline.canUndo() && saved() === before;
  input('60');
  const max = btn('more').disabled;
  input('0.1');
  results['D1 失焦提交，时长上下限禁用对应按钮'] = max && btn('less').disabled && field.value === '0.1';
  reset();
  btn('earlier').click();
  results['D1 前移跟随原步骤，撤销和重做更新指针'] = at(6) && intact() &&
    Timeline.undo() && !Timeline.canUndo() && at(7) && intact() &&
    Timeline.redo() && at(6) && intact();
  btn('later').click();
  results['D1 后移回原步，顺序与启动轴一致'] = at(7) && intact() && saved() === before;
  reset();
  btn('remove').click();
  results['D1 删除后选中后继，撤销恢复被删步骤和指针'] =
    at(7) && Timeline.getSteps()[7].action === 'echo' && Timeline.undo() &&
    at(7) && intact() && saved() === before && !Timeline.canUndo() &&
    Timeline.redo() && at(7) && find('.se-key').textContent === 'Q';
  reset();
  card(0).click();
  const first = btn('earlier').disabled;
  card(9).click();
  const last = btn('later').disabled;
  btn('remove').click();
  results['D1 首尾禁止越界，删除末步回退一格'] = first && last && at(8) && btn('later').disabled &&
    Timeline.undo() && at(9) && saved() === before;

  reset();
  function drop(from, gap) {
    const source = card(from);
    const track = find('.lane-track').getBoundingClientRect();
    const x = track.left + track.width * gap / Timeline.getSteps().length + (gap ? -2 : 2);
    const y = track.top + track.height / 2;
    const target = document.elementFromPoint(x, y);
    const dataTransfer = new DataTransfer();
    const send = (el, type) => el.dispatchEvent(new DragEvent(type, {
      clientX: x, clientY: y, bubbles: true, cancelable: true, dataTransfer
    }));
    send(source, 'dragstart');
    send(target, 'dragover');
    send(target, 'drop');
    send(source, 'dragend');
  }
  drop(7, 8);
  results['D1 拖回原间隙不写入历史'] = !Timeline.canUndo() && at(7) && saved() === before;
  drop(7, 10);
  results['D1 拖动到末尾只记一次历史，恢复和重做均保留提示与按键'] =
    at(9) && intact() && Timeline.undo() && !Timeline.canUndo() && at(7) && saved() === before &&
    Timeline.redo() && at(9) && intact();
  drop(9, 0);
  results['D1 反向拖拽到首位并跟随选区'] = at(0) && intact() && Timeline.undo() && at(9);

  reset();
  const editable = document.createElement('div');
  editable.contentEditable = 'true';
  document.body.append(editable);
  const controls = [field, find('#ae-step-search'), find('#team-bar-name'), editable];
  const typing = controls.every(el => key(el, 'Delete') && key(el, 'Backspace') &&
    key(el, 'ArrowLeft', { altKey: true }) && key(el, 'z', { ctrlKey: true }));
  editable.remove();
  results['D1 输入框、搜索、队名与可编辑文本保留原生按键'] =
    typing && saved() === before && !Timeline.canUndo() && at(7);
  key(card(7), 'ArrowLeft', { altKey: true });
  const earlier = at(6) && intact();
  key(card(6), 'ArrowRight', { altKey: true });
  const later = at(7) && intact();
  key(card(7), 'Delete');
  results['D1 Alt 方向键和 Delete 可连续编辑同一步'] = earlier && later && at(7) &&
    Timeline.getSteps().length === 9 && Timeline.undo() && at(7) && intact();
  reset();
  card(3).dispatchEvent(new MouseEvent('click', { shiftKey: true, bubbles: true }));
  const multi = bar.hidden && Timeline.getSelection().length === 1;
  Timeline.clearSelection();
  results['D1 多选期间让出操作区，退出后恢复单步选择'] = multi && !bar.hidden && at(7);
  Timeline.setActive('startup');
  card(2).click();
  btn('more').click();
  results['D1 切段后编辑并撤销仍定位该段，另一段指针不变'] =
    Timeline.undo() && Timeline.getActive() === 'startup' && at(2) && Timeline.cursorIndex('loop') === 7 &&
    saved() === before;
  Timeline.load({ loopSteps: [{ type: 'note', text: '仅此一步' }] });
  card(0).click();
  btn('remove').click();
  results['D1 删除唯一一步后无失效选区，撤销恢复注释'] = bar.hidden && Timeline.cursorIndex() === -1 &&
    Timeline.undo() && at(0) && find('.se-name').textContent === '仅此一步';
  Timeline.load(sample);
  results['D1 重载后无旧指针，样例无污染'] = saved() === original && Timeline.cursorIndex() === -1;
  return results;
}
