/* W5 / D-31（S-35/S-36·U-08/U-09）可访问性：
 *   - 页签关闭钮 aria-label 含页签名、页签声明 Delete 快捷键；Delete/Backspace 可关闭活动页签；
 *   - 书签/标记行「备注/删」可访问名带对象；
 *   - 4 个预留按钮原生 disabled、不占 Tab 序。
 * 使用 tk170 夹具检查 vnode/aria 属性；真实键盘焦点环另由 GUI 冒烟记录（fixture 无真实 DOM）。 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { createPanelFixture, walk } from './tk170-fixture.mjs';

const DOC_TABS = 'mlp.panel.doc-tabs';
const CAPS = ['theme', 'pack', 'search', 'mark', 'jump', 'progress'];
const MARK_ENTRY = {
  id: 'mk-l1-b01',
  lecture: 'l1',
  blockId: 'l1-b01',
  quote: '连续函数的定义',
  prefix: '区间内',
  suffix: '。',
  color: 'green',
  createdAt: '2026-12-16T00:00:00.000Z',
};
const BOOKMARK_ENTRY = {
  id: 'bm-l1-l1-b01',
  lecture: 'l1',
  blockId: 'l1-b01',
  anchor: 'a1',
  title: '例 1.1',
  note: '备注',
  createdAt: '2026-12-16T00:00:00.000Z',
};

function panelOf(fx) {
  const node = walk(fx.tree).find(
    (n) => n && n.props && n.props.panel && typeof n.props.panel.openDigestTab === 'function',
  );
  assert.ok(node, '夹具里没有带 panel 的面板壳');
  return node.props.panel;
}

function textOf(node) {
  return walk(node)
    .map((n) => (n && n.text != null ? n.text : ''))
    .join('')
    .trim();
}

/* MarksList / BookmarksList 是 memo 子组件，夹具不展开；直接调用其纯渲染体取列表节点。 */
function renderedList(fx, name) {
  const node = walk(fx.tree).find((n) => n && typeof n.type === 'function' && n.type.name === name);
  assert.ok(node, '找不到子组件 ' + name);
  return walk(node.type(node.props || {}));
}

test('W5 D-31：页签关闭钮名称含页签名、页签声明 Delete；Delete/Backspace 关闭活动页签', async (t) => {
  const fx = createPanelFixture({
    storage: {
      [DOC_TABS]: JSON.stringify({
        active: 0,
        tabs: [
          { kind: 'lecture', key: 'l1' },
          { kind: 'lecture', key: 'l2' },
        ],
      }),
    },
  });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();
  const closeButtons = walk(fx.tree).filter(
    (n) => n && n.props && typeof n.props.className === 'string' && n.props.className.includes('mlp-doctab-x'),
  );
  assert.equal(closeButtons.length, 2, '两页签时各一个关闭钮');
  const labels = closeButtons.map((n) => String(n.props['aria-label'] || ''));
  assert.ok(
    labels.every((label) => /^关闭页签：第\d+讲/.test(label)),
    '关闭钮名称含页签名：' + labels.join(' | '),
  );
  assert.equal(new Set(labels).size, 2, '两个关闭钮可区分');
  const tabButton = fx.tabButton('第1讲');
  assert.ok(tabButton, '活动页签按钮在位');
  assert.equal(tabButton.props['aria-keyshortcuts'], 'Delete', '页签声明 Delete 快捷键');
  assert.equal(tabButton.props.role, 'tab');

  const docbar = walk(fx.tree).find((n) => n && n.props && n.props.className === 'mlp-docbar');
  let prevented = false;
  docbar.props.onKeyDown({
    key: 'Delete',
    preventDefault: () => {
      prevented = true;
    },
  });
  fx.render();
  await fx.settle();
  assert.equal(prevented, true, 'Delete 被接管（阻止浏览器后退/删除默认行为）');
  const after = panelOf(fx);
  assert.deepEqual(
    after.docTabsRef.current.map((doc) => doc.key),
    ['l2'],
    'Delete 关闭活动 l1，只余 l2',
  );
  assert.equal(
    after.docTabsRef.current.find((doc) => doc.id === after.docActiveRef.current).key,
    'l2',
    '活动页签顺位到 l2',
  );
});

test('W5 D-31：标记/书签行操作可访问名含对象；预留按钮原生 disabled、无 onClick', async (t) => {
  const fx = createPanelFixture({
    storage: { [DOC_TABS]: JSON.stringify({ active: 0, tabs: [{ kind: 'lecture', key: 'l1' }] }) },
    api: {
      async readSidecar(kind) {
        if (kind === 'marks') return { revision: 1, entries: [Object.assign({}, MARK_ENTRY)] };
        if (kind === 'bookmarks') return { revision: 1, entries: [Object.assign({}, BOOKMARK_ENTRY)] };
        return { revision: 1, entries: [] };
      },
    },
  });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();
  const doc1 = fx.docIds()[0];
  if (doc1) {
    fx.emit(doc1, 'ready', { blocks: [], capabilities: CAPS });
    await fx.settle();
  }

  panelOf(fx).switchSideView('marks');
  fx.render();
  await fx.settle();
  const markButtons = renderedList(fx, 'MarksList').filter(
    (n) => n && n.props && typeof n.props.onClick === 'function' && n.type === 'button',
  );
  const markNote = markButtons.find((n) => n.props['aria-label'] === '编辑标记备注：连续函数的定义');
  const markDelete = markButtons.find((n) => n.props['aria-label'] === '删除标记：连续函数的定义');
  assert.ok(
    markNote,
    '标记行「备注」名称含 quote：' +
      markButtons
        .map((n) => n.props['aria-label'])
        .filter(Boolean)
        .join(' | '),
  );
  assert.ok(markDelete, '标记行「删」名称含 quote');

  panelOf(fx).switchSideView('bookmarks');
  fx.render();
  await fx.settle();
  const bookmarkButtons = renderedList(fx, 'BookmarksList').filter(
    (n) => n && n.props && typeof n.props.onClick === 'function' && n.type === 'button',
  );
  assert.ok(
    bookmarkButtons.find((n) => n.props['aria-label'] === '编辑书签备注：例 1.1'),
    '书签行「备注」名称含标题',
  );
  assert.ok(
    bookmarkButtons.find((n) => n.props['aria-label'] === '删除书签：例 1.1'),
    '书签行「删」名称含标题',
  );

  const reserved = walk(fx.tree).find((n) => n && n.props && n.props.className === 'mlp-reserved');
  assert.ok(reserved, '预留组在位');
  const reservedButtons = walk(reserved).filter((n) => n && n.props && n.type === 'button');
  assert.equal(reservedButtons.length, 4, '四个预留按钮');
  for (const button of reservedButtons) {
    assert.equal(button.props.disabled, true, '预留按钮用原生 disabled（不进入 Tab 序）');
    assert.equal(button.props.onClick, undefined, '预留按钮无点击处理');
  }
  assert.deepEqual(
    reservedButtons.map((n) => textOf(n)),
    ['AI 总结', '编辑', '拖拽', '导出固化'],
  );
});
