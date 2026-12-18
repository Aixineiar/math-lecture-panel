/* W5 / D-31（S-27·U-03）：宿主 Modal/Input 接线。
 * 红前：书签/集合 HostModal 未传 closeLabel（宿主渲染无名关闭钮）；HostInput 用 React autoFocus
 * 在 useModalLayer 记录触发钮之前抢焦点，关闭后焦点丢到 body；输入框无可访问名。
 * 绿后：closeLabel='关闭'、data-modal-autofocus、aria-label='书签备注'、onClose 兜底归还触发钮焦点。
 * 用函数型 Modal/Input 桩走真实 PanelModals/usePanelLearning 渲染面，不写盘。 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { createPanelFixture, walk } from './tk170-fixture.mjs';

const DOC_TABS = 'mlp.panel.doc-tabs';

function ModalStub() {
  return null;
}
function InputStub() {
  return null;
}

function panelOf(fx) {
  const node = walk(fx.tree).find(
    (n) => n && n.props && n.props.panel && typeof n.props.panel.openDigestTab === 'function',
  );
  assert.ok(node, '夹具里没有带 panel 的面板壳');
  return node.props.panel;
}

function modalNodes(fx) {
  return walk(fx.tree).filter((n) => n && n.type === ModalStub && n.props && n.props.open);
}

function inputNodesWithin(node) {
  /* 只走已打开 Modal 的子树：HostBoundary 的 fallback（自绘回退）在夹具 walk 中也会被遍历，
   * 但它不随宿主 Modal 渲染，不能把回退里的同一 Input vnode 当成第二份。 */
  return walk(node).filter((n) => n && n.type === InputStub);
}

function triggerStub() {
  const stub = {
    focused: 0,
    isConnected: true,
    focus() {
      stub.focused += 1;
    },
  };
  return stub;
}

async function openFixture(t) {
  const fx = createPanelFixture({
    storage: { [DOC_TABS]: JSON.stringify({ active: 0, tabs: [{ kind: 'lecture', key: 'l1' }] }) },
    primitives: { Modal: ModalStub, Input: InputStub },
  });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();
  return fx;
}

test('W5 D-31：书签弹窗传 closeLabel、输入框 data-modal-autofocus/aria-label，关闭后焦点归还触发钮', async (t) => {
  const fx = await openFixture(t);
  const panel = panelOf(fx);
  const trigger = triggerStub();
  panel.modalTriggerRef.current.bookmark = trigger;
  panel.setBookmarkDraft({ lecture: 'l1', blockId: 'b1', anchor: 'a1', title: '例 1.1', note: '' });
  fx.render();

  const modals = modalNodes(fx);
  assert.equal(modals.length, 1, '宿主 Modal 打开');
  assert.equal(modals[0].props.closeLabel, '关闭', '书签 HostModal 必须传 closeLabel（否则宿主关闭钮无名）');
  assert.equal(modals[0].props.title, '加书签');
  const inputs = inputNodesWithin(modals[0]);
  assert.equal(inputs.length, 1, '宿主 Input 渲染');
  const inputProps = inputs[0].props;
  assert.equal(inputProps['data-modal-autofocus'], 'true', '初始焦点用宿主约定的 data-modal-autofocus');
  assert.equal(inputProps.autoFocus, undefined, '不得再用 React autoFocus 抢在 useModalLayer 之前');
  assert.equal(inputProps['aria-label'], '书签备注', '输入框有显式可访问名，不依赖 placeholder');

  modals[0].props.onClose();
  await new Promise((resolve) => setTimeout(resolve, 5));
  fx.render();
  assert.equal(panelOf(fx).bookmarkDraft, null, 'onClose 关闭弹窗');
  assert.equal(trigger.focused, 1, '关闭后焦点归还「添加书签」触发钮');
});

test('W5 D-31：重做弹窗与已保存集合弹窗均有 closeLabel，关闭后焦点归还各自触发钮', async (t) => {
  const fx = await openFixture(t);
  let panel = panelOf(fx);
  const redoTrigger = triggerStub();
  const collectionTrigger = triggerStub();
  panel.modalTriggerRef.current.redo = redoTrigger;
  panel.modalTriggerRef.current.collection = collectionTrigger;

  panel.setRedoItem({ entry: { id: 'wb-l1-b1', lecture: 'l1', blockId: 'b1', label: '例 1.1', difficulty: 'hard' } });
  fx.render();
  let modals = modalNodes(fx);
  assert.equal(modals.length, 1, '重做弹窗打开');
  assert.match(String(modals[0].props.title), /^重做 · /);
  assert.equal(modals[0].props.closeLabel, '关闭', '重做弹窗 closeLabel 在位');
  modals[0].props.onClose();
  await new Promise((resolve) => setTimeout(resolve, 5));
  fx.render();
  panel = panelOf(fx);
  assert.equal(panel.redoItem, null, '重做弹窗关闭');
  assert.equal(redoTrigger.focused, 1, '重做弹窗关闭后焦点归还触发钮');

  panel.setCollectionModal(true);
  fx.render();
  modals = modalNodes(fx);
  assert.equal(modals.length, 1, '集合弹窗打开');
  assert.equal(modals[0].props.title, '已保存的集合');
  assert.equal(modals[0].props.closeLabel, '关闭', '集合 HostModal 必须传 closeLabel');
  modals[0].props.onClose();
  await new Promise((resolve) => setTimeout(resolve, 5));
  fx.render();
  panel = panelOf(fx);
  assert.equal(panel.collectionModal, false, '集合弹窗关闭');
  assert.equal(collectionTrigger.focused, 1, '集合弹窗关闭后焦点归还触发钮');
});
