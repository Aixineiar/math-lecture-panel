/* W5 / D-30·S-30（U-06）：清空本篇标记的批量撤销不再依赖唯一的 undoRef 槽。
 * 红前：清空 N 条 → 删书签/删一条标记 → 原批量 toast 的撤销会读到被覆盖的 undoRef：
 *       书签条目按 marks 规范化缺 quote 被 host 拒；或只恢复 1 条标记，其余丢失。
 * 绿后：批量数组单独钉住，后续任意 kind 删除不覆盖；原 toast 撤销恢复全部 N 条。
 * 完全不触碰真实 data。 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { createPanelFixture, walk, CHANNEL, VERSION } from './tk170-fixture.mjs';

const DOC_TABS = 'mlp.panel.doc-tabs';
const CAPS = ['theme', 'pack', 'search', 'mark', 'jump', 'progress'];
const MARKS = [
  {
    id: 'mk-l1-1',
    lecture: 'l1',
    blockId: 'l1-b01',
    quote: '第一处标记',
    prefix: '',
    suffix: '',
    color: 'green',
    createdAt: '2026-12-16T00:00:00.000Z',
  },
  {
    id: 'mk-l1-2',
    lecture: 'l1',
    blockId: 'l1-b02',
    quote: '第二处标记',
    prefix: '',
    suffix: '',
    color: 'amber',
    createdAt: '2026-12-16T00:00:00.000Z',
  },
];
const BOOKMARK = {
  id: 'bm-l1-l1-b02',
  lecture: 'l1',
  blockId: 'l1-b02',
  anchor: 'a2',
  title: '例 1.2',
  note: '',
  createdAt: '2026-12-16T00:00:00.000Z',
};

function panelOf(fx) {
  const node = walk(fx.tree).find(
    (n) => n && n.props && n.props.panel && typeof n.props.panel.openDigestTab === 'function',
  );
  assert.ok(node, '夹具里没有带 panel 的面板壳');
  return node.props.panel;
}

function replyTo(fx, docId, type, payload, matcher) {
  const req = fx
    .sentTo(docId)
    .filter((m) => m.type === type && (!matcher || matcher(m)))
    .pop();
  if (!req) return null;
  const frame = fx.frames.get(docId);
  fx.window.dispatch('message', {
    source: frame.contentWindow,
    data: { channel: CHANNEL, version: VERSION, type: 'reply', id: req.id, payload },
  });
  return req;
}

async function setup(t) {
  const stores = {
    marks: { revision: 1, entries: MARKS.map((entry) => Object.assign({}, entry)) },
    bookmarks: { revision: 1, entries: [Object.assign({}, BOOKMARK)] },
  };
  const writes = [];
  const fx = createPanelFixture({
    storage: { [DOC_TABS]: JSON.stringify({ active: 0, tabs: [{ kind: 'lecture', key: 'l1' }] }) },
    api: {
      async readSidecar(kind) {
        if (stores[kind]) return JSON.parse(JSON.stringify(stores[kind]));
        return { revision: 1, entries: [] };
      },
      async writeSidecar(kind, data, expectedRevision) {
        writes.push([kind, JSON.parse(JSON.stringify(data))]);
        if (stores[kind]) stores[kind] = JSON.parse(JSON.stringify(data));
        return { revision: (Number(expectedRevision) || 0) + 1 };
      },
    },
  });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();
  const docId = fx.docIds()[0];
  assert.ok(docId, '前置：正文帧挂上');
  fx.emit(docId, 'ready', { blocks: [], capabilities: CAPS });
  await fx.settle();
  return { fx, stores, writes, docId };
}

async function clearMarks(fx, docId) {
  const panel = panelOf(fx);
  const pending = panel.clearMarks();
  await new Promise((resolve) => setTimeout(resolve, 10));
  replyTo(fx, docId, 'mark', { ok: true, applied: true }, (m) => m.payload && m.payload.action === 'clear');
  await pending;
  fx.render();
  await fx.settle();
}

function findToast(panel, textIncludes) {
  return (panel.toasts || []).find((toast) => String(toast.text).includes(textIncludes)) || null;
}

test('W5 D-30/S-30：清空 2 条标记后删一个书签，原批量 toast 撤销仍恢复全部标记', async (t) => {
  const { fx, stores, docId } = await setup(t);
  await clearMarks(fx, docId);
  assert.equal(stores.marks.entries.length, 0, '前置：清空 marks');
  let panel = panelOf(fx);
  const clearToast = findToast(panel, '已清空本篇标记 2 条');
  assert.ok(clearToast && clearToast.action, '清空后给可撤销 toast');
  assert.equal(clearToast.action.label, '撤销');

  panel = panelOf(fx);
  await panel.deleteBookmark(BOOKMARK.id);
  fx.render();
  await fx.settle();
  assert.equal(stores.bookmarks.entries.length, 0, '书签已删除（undoRef 被覆盖）');

  await clearToast.action.onAction();
  fx.render();
  await fx.settle();
  const restored = stores.marks.entries.map((entry) => entry.id).sort();
  assert.deepEqual(restored, MARKS.map((entry) => entry.id).sort(), '2 条标记全部恢复，不因书签删除丢失');
  assert.equal(stores.bookmarks.entries.length, 0, '书签保持删除，不被跨 kind 恢复');
  const texts = (panelOf(fx).toasts || []).map((toast) => String(toast.text));
  assert.equal(
    texts.some((text) => /撤销失败/.test(text)),
    false,
    '撤销不报失败：' + texts.join(' | '),
  );
});

test('W5 D-30/S-30：清空 2 条标记后删一条标记，原批量撤销恢复全部 2 条（不是单条）', async (t) => {
  const { fx, stores, docId } = await setup(t);
  await clearMarks(fx, docId);
  let panel = panelOf(fx);
  const clearToast = findToast(panel, '已清空本篇标记 2 条');
  assert.ok(clearToast && clearToast.action, '清空后给可撤销 toast');
  panel = panelOf(fx);
  await panel.deleteMark(Object.assign({}, MARKS[0]));
  fx.render();
  await fx.settle();
  assert.equal(stores.marks.entries.length, 0, '单条删除后仍为空');

  await clearToast.action.onAction();
  fx.render();
  await fx.settle();
  assert.deepEqual(
    stores.marks.entries.map((entry) => entry.id).sort(),
    MARKS.map((entry) => entry.id).sort(),
    '批量撤销恢复 2 条（不被单条 undoRef 覆盖成 1 条）',
  );
});
