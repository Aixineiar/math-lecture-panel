/* NX-04（W13 集合页签域，UP-1 第四波 · client UX）验收用例。
 * 规格权威：21-nx-ops-spec.md §2.2 collection.open（home=client，channels rpc/tool）/
 * §4.3 LS 键表零新增（集合页签不落盘，写盘映射只认 digest 与 lecture）/ §5.2 NX-04 六条。
 * 裁决依据：D153 基线、D150 观察③（接面板保存须守 collection.save 路径，legacy data.write
 * 不产事件）、D125 PX 全 a、D154（体积棘轮 512KiB）。
 *
 * 手法：tk170 可渲染夹具真跑组件体（既有夹具只读）；面板对象从树上的 { panel } 取，
 * 操作走生产派发面 panel.aiOperationBus.dispatch —— rpc / tool 两个通道在生产里也是经意图
 * 队列落到同一条 bus，所以这里走的就是真实 handler。集合动作挂在 memo 子组件里，夹具不执行
 * 子组件函数体，按它的 props 渲染一次再点（与 g2 取子组件节点的口径一致）。
 * 符号定位：不认行号，按 seam 名、节点类型名与文案取。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createPanelFixture, walk, textOf } from './tk170-fixture.mjs';
import { loadInstrumentedClient, PROBE_CLIENT_PATH } from './client-probe.mjs';

const DOC_TABS = 'mlp.panel.doc-tabs';
const SAVED_ID = 'col-1764590000000-001';

/* 三讲各三题＝验收里的九题夹具（与 tests/engineering/nx02-fixture.mjs 的 NINE_ITEMS 同形） */
const NINE_ITEMS = [
  { lecture: 'l1', blockId: 'l1-ex-1' },
  { lecture: 'l1', blockId: 'l1-ex-2' },
  { lecture: 'l1', blockId: 'l1-ex-3' },
  { lecture: 'l2', blockId: 'l2-ex-1' },
  { lecture: 'l2', blockId: 'l2-ex-2' },
  { lecture: 'l2', blockId: 'l2-ex-3' },
  { lecture: 'l3', blockId: 'l3-ex-1' },
  { lecture: 'l3', blockId: 'l3-ex-2' },
  { lecture: 'l3', blockId: 'l3-ex-3' },
];
const LECTURES = [
  { number: 1, key: 'l1', title: '函数极限与连续', chapterId: 'ch1', outputFile: 'l1.html', blockCount: 3 },
  { number: 2, key: 'l2', title: '数列极限', chapterId: 'ch1', outputFile: 'l2.html', blockCount: 3 },
  { number: 3, key: 'l3', title: '导数与微分', chapterId: 'ch1', outputFile: 'l3.html', blockCount: 3 },
];
/* host renderCollection 的真实回包形态（§2.4）：toc 行 id 就是文档内锚点 */
const TOC = [1, 2, 3].map((n) => ({
  lecture: 'l' + n,
  lectureNumber: n,
  lectureTitle: LECTURES[n - 1].title,
  chapterId: 'ch1',
  chapterTitle: '第一章 极限与连续',
  items: [1, 2, 3].map((i) => ({
    blockId: 'l' + n + '-ex-' + i,
    label: '例' + n + '.' + i,
    id: 'digest-l' + n + '-l' + n + '-ex-' + i,
  })),
}));
const COLLECTION_HTML = '<!doctype html><html><body><main id="mlp-main"></main></body></html>';

function renderCollectionStub(items, title) {
  return {
    mode: 'full',
    html: COLLECTION_HTML,
    items: Array.isArray(items) ? items.length : 0,
    wrongItems: 0,
    lectures: 3,
    chapters: 1,
    mathCount: 0,
    mathErrors: 0,
    toc: TOC,
    warnings: [],
    bytes: 120,
    totalBytes: 120,
    title: title || '',
  };
}

/* ── 树上的取法（本文件自带一份，不改既有夹具） ── */
function panelOf(fx) {
  const node = walk(fx.tree).find((n) => n && n.props && n.props.panel && typeof n.props.panel === 'object');
  assert.ok(node, '节点树上取不到 { panel }：组合层 props 形状变了');
  return node.props.panel;
}
function nodeByName(node, name) {
  return walk(node).find((n) => n && typeof n.type === 'function' && n.type.name === name) || null;
}
/* 夹具不执行 memo 子组件的函数体（树上只有那一个元素节点）：要看它渲染出的控件，
 * 按它的 props 执行一次。与 g2 取子组件节点的口径一致，不写第二份模型。 */
function renderComponent(node) {
  if (!node) return null;
  return typeof node.type === 'function' ? node.type(node.props) : node;
}
function clickableByText(node, needle) {
  return (
    walk(node).find((n) => n && n.props && typeof n.props.onClick === 'function' && textOf(n).trim() === needle) || null
  );
}
function clickableContaining(node, needle) {
  return (
    walk(node).find((n) => n && n.props && typeof n.props.onClick === 'function' && textOf(n).includes(needle)) || null
  );
}
function clickNode(node) {
  assert.ok(node && typeof node.props.onClick === 'function', '要点的节点不可点');
  node.props.onClick({ stopPropagation() {}, preventDefault() {}, target: {} });
}
function callsOf(api, method) {
  return api.calls.filter((entry) => entry.method === method);
}
/* 覆盖层记账：夹具的 createApiStub 只记它自己的基础方法，覆盖过的方法在覆盖层这里记。 */
const CALLS = [];
function withCalls(overrides) {
  const source = overrides || {};
  const out = {};
  for (const name of Object.keys(source)) {
    out[name] = (...args) => {
      CALLS.push({ method: name, args });
      return source[name](...args);
    };
  }
  return out;
}
function callsTo(method) {
  return CALLS.filter((entry) => entry.method === method);
}
/* 集合正文层：层 key 是页签 id，层里那一个 CollectionLayer 渲染出来才是 iframe */
function collectionFrameRef(fx, docId) {
  const layer = walk(fx.tree).find(
    (n) => n && n.props && n.props.className === 'mlp-layer' && String(n.props.key || '') === docId,
  );
  assert.ok(layer, '集合页签没有自己的正文层：' + docId);
  const view = nodeByName(layer, 'CollectionLayer');
  assert.ok(view, '集合层里没有 CollectionLayer');
  let drawn = renderComponent(view);
  /* 集合帧经 FrameSurface 统一承载：CollectionLayer 先渲染出 surface 节点，再把 surface 组件体
   * 执行一次才到 iframe。夹具浅渲染只走一层，这里再穿一层 surface 取到帧节点。 */
  const surface = nodeByName(drawn, 'FrameSurface');
  if (surface) drawn = renderComponent(surface);
  const frame = walk(drawn).find((n) => n && n.props && typeof n.props.ref === 'function' && n.props.srcDoc);
  assert.ok(frame, '集合层的 iframe 没挂 ref/srcDoc');
  return frame;
}
function attachCollectionFrame(fx, docId) {
  collectionFrameRef(fx, docId).props.ref(fx.frameFor(docId));
  return fx.frameFor(docId);
}
async function openCollection(fx, params) {
  const panel = panelOf(fx);
  const reply = await panel.aiOperationBus.dispatch({
    v: 1,
    op: 'collection.open',
    params: params,
    ctx: { caller: 'client' },
  });
  await fx.settle();
  return { panel, reply };
}
function collectionDocOf(panel) {
  return panel.docTabsRef.current.find((doc) => doc.kind === 'collection') || null;
}
/* 集合侧栏目录（组件节点 → 渲染出的控件树） */
function collectionPane(fx) {
  const pane = nodeByName(fx.tree, 'CollectionTocPane');
  assert.ok(pane, '集合页签的侧栏是集合目录');
  return pane;
}
function paneButton(fx, label) {
  return clickableByText(renderComponent(collectionPane(fx)), label);
}

/* 已保存列表 Modal 的自绘层（宿主 Modal 不可用时的回退面） */
function collectionModalRoot(fx) {
  const root = walk(fx.tree).find((n) => n && n.props && n.props['aria-label'] === '已保存的集合');
  assert.ok(root, '已保存列表 Modal 没在树上（aria-label 丢失？）');
  return root;
}
/* Toast 是 memo 子组件，夹具不执行它的函数体：反馈面读面板状态本身（pushToast 的入参原样落表）。
 * 注意 panel 对象是每轮渲染的快照（state 值在里面），所以每次交互后要重新取一份。 */
function toastOf(fx, needle) {
  const panel = panelOf(fx);
  return (panel.toasts || []).find((toast) => String(toast.text || '').includes(needle)) || null;
}

/* ── ④ 错题行内移出用的夹具 ── */
const WB_ENTRY = {
  id: 'wb-l1-l1-ex-2',
  lecture: 'l1',
  blockId: 'l1-ex-2',
  label: '例1.2',
  difficulty: 'medium',
  mastered: false,
  addedAt: '2026-12-02T00:00:00.000Z',
  review: { stage: 0, dueAt: '2026-12-03T00:00:00.000Z', lapses: 0 },
};

test('NX-04 ⑤：docTabs 写盘映射只认 digest 与 lecture 两类，集合页签不进 LS 键表', () => {
  const { helpers } = loadInstrumentedClient();
  assert.equal(typeof helpers.savableDocTabs, 'function', '写盘映射的单点实现要挂到 __mlpTest（只增，D8）');
  const kept = helpers.savableDocTabs([
    { id: 'd1', kind: 'lecture', key: 'l1' },
    { id: 'd2', kind: 'digest' },
    { id: 'd3', kind: 'collection', title: '上周新增错题', items: NINE_ITEMS },
    null,
  ]);
  assert.deepEqual(
    kept.map((doc) => doc.kind),
    ['lecture', 'digest'],
    '写盘映射只认这两类：集合页签留在内存（§4.3）',
  );

  /* LS 14 键逐字（§4.3 零新增），且没有任何集合页签的键 */
  const keys = Object.keys(helpers.LS).map((name) => helpers.LS[name]);
  assert.equal(keys.length, 14, 'LS 键表仍是 14 键，实为 ' + keys.length);
  assert.equal(
    keys.some((key) => /collection/i.test(key)),
    false,
    '不得为集合页签新增 LS 键',
  );

  /* 读侧白名单两值逐字，写侧走同一个过滤函数（不在 effect 里另写一遍 kind 比较） */
  const src = readFileSync(PROBE_CLIENT_PATH, 'utf8');
  const restoreAt = src.indexOf('function readSavedTabs(');
  assert.ok(restoreAt > 0, 'readSavedTabs 还在');
  const restore = src.slice(restoreAt, restoreAt + 1400);
  assert.match(
    restore,
    /item\.kind === 'digest' \|\| \(item\.kind === 'lecture' && item\.key\)/,
    'readSavedTabs 白名单保持 digest + lecture 两值逐字',
  );
  assert.doesNotMatch(restore, /collection/i, '读侧不认集合页签');
  const persistAt = src.indexOf('/* 页签写盘');
  assert.ok(persistAt > 0, '写盘 effect 注释锚点在');
  const persist = src.slice(persistAt, persistAt + 1200);
  assert.match(persist, /savableDocTabs\(docTabs\)/, '写盘 effect 走单点过滤函数');
  assert.equal(src.includes('mlp.panel.collection'), false, '源码里没有集合页签的 LS 键');
});

test('NX-04 ①③：collection.open 开集合页签，侧栏目录三讲各三题，点行滚到锚点', async (t) => {
  CALLS.length = 0;
  const fx = createPanelFixture({
    lectures: LECTURES,
    api: withCalls({ renderCollection: renderCollectionStub }),
  });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();

  const { panel, reply } = await openCollection(fx, { title: '上周新增错题', items: NINE_ITEMS });
  assert.equal(reply.ok, true, 'collection.open 派发失败：' + JSON.stringify(reply.error));
  assert.equal(reply.data.title, '上周新增错题', '输出带调用方给的标题');
  assert.equal(reply.data.count, 9, '输出计数＝九题');
  assert.equal(reply.data.savedId, null, '临时页签没有 savedId');
  assert.equal(reply.data.activated, true, '输出标注已激活');
  assert.equal(callsTo('renderCollection').length, 1, '正文经 digest.renderCollection 取');

  /* 页签出现，正文层与页签 id 一对一 */
  assert.ok(fx.tabButton('上周新增错题'), '正文区出现集合页签');
  const doc = collectionDocOf(panel);
  assert.ok(doc, '页签记录在 docTabs 里');

  /* §2.2 collection.open 幂等（natural）：同 title ＋ 同选择集再开一次只激活，不重建也不重取 */
  const reopen = await openCollection(fx, { title: '上周新增错题', items: NINE_ITEMS });
  assert.equal(reopen.reply.data.tabId, doc.id, '同 title 同 items 复用同一个临时页签');
  assert.equal(panel.docTabsRef.current.filter((item) => item.kind === 'collection').length, 1, '不重建第二个集合页签');
  assert.equal(callsTo('renderCollection').length, 1, '临时页签再点开不重取正文');
  assert.equal(
    collectionFrameRef(fx, doc.id).props.srcDoc.includes('mlp-main'),
    true,
    '正文走 srcdoc 上屏（与汇总同管线）',
  );

  /* 侧栏目录：三讲各三题 */
  const pane = collectionPane(fx);
  assert.equal(pane.props.doc.tocGroups.length, 3, '目录按讲分三组');
  assert.deepEqual(
    pane.props.doc.tocGroups.map((group) => group.items.length),
    [3, 3, 3],
    '每组三题',
  );
  assert.equal(pane.props.doc.tocGroups[0].title, '第1讲 函数极限与连续', '组标题＝讲次标签');
  const rows = clickableContaining(renderComponent(pane), '例3.2');
  assert.ok(rows, '第三讲第二题那一行在目录里');

  /* 点行 → 该集合页签的帧收到既有 jump 消息，锚点＝行的 id（§4.1 桥零新增） */
  attachCollectionFrame(fx, doc.id);
  clickNode(rows);
  await fx.settle();
  const jumps = fx.sentTo(doc.id).filter((message) => message.type === 'jump');
  assert.equal(jumps.length, 1, '点一行只发一条 jump');
  assert.equal(jumps[0].payload.anchor, 'digest-l3-l3-ex-2', '锚点就是文档内 id');
  assert.equal(jumps[0].payload.blockId, '', '集合跳转只按锚点');
});

test('NX-04 ②：保存走 collection.save 操作（不碰 legacy data.write），重开实例渲染最新内容', async (t) => {
  CALLS.length = 0;
  const saved = [];
  const fx = createPanelFixture({
    lectures: LECTURES,
    api: withCalls({
      renderCollection: renderCollectionStub,
      collectionSave: async (title, items, source) => {
        const entry = { id: SAVED_ID, title, items, source: source || null, revision: 2 };
        saved.push(entry);
        return { entry, created: true, revision: 2 };
      },
    }),
  });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();

  const { panel } = await openCollection(fx, { title: '上周新增错题', items: NINE_ITEMS });
  const doc = collectionDocOf(panel);
  assert.ok(doc);

  /* 保存按钮在集合页签的侧栏上 */
  const saveBtn = paneButton(fx, '保存');
  assert.ok(saveBtn, '集合侧栏有「保存」按钮');
  clickNode(saveBtn);
  await fx.settle();

  const saves = callsTo('collectionSave');
  assert.equal(saves.length, 1, '保存走 collection.save 操作一次');
  assert.equal(saves[0].args[0], '上周新增错题', '带回页签标题');
  assert.deepEqual(saves[0].args[1], NINE_ITEMS, '带回完整选择集');
  assert.equal(
    callsOf(fx.api, 'writeSidecar').filter((call) => call.args[0] === 'collections').length,
    0,
    '保存不走 legacy data.write（那条路写 collections 不产事件，D150③）',
  );
  assert.equal(collectionDocOf(panel).savedId, SAVED_ID, '页签记下 savedId（已保存实例）');

  /* 重开这个已保存定义：复用同一个实例页签，并按定义重取一份最新内容 */
  const before = callsTo('renderCollection').length;
  const again = await panel.openSavedCollection({ id: SAVED_ID, title: '上周新增错题', items: NINE_ITEMS });
  await fx.settle();
  assert.equal(again.tabId, doc.id, '同一定义重开复用同一个实例页签');
  assert.equal(callsTo('renderCollection').length, before + 1, '重开实例要现取正文（渲染最新内容），不吃旧文档');
});

test('NX-04 ②④：已保存列表 Modal 走打开/删除/撤销闭环，删定义不影响实例', async (t) => {
  CALLS.length = 0;
  const saved = [{ id: SAVED_ID, title: '上周新增错题', items: NINE_ITEMS }];
  const fx = createPanelFixture({
    lectures: LECTURES,
    api: withCalls({
      renderCollection: renderCollectionStub,
      collectionList: async () => ({ items: saved.slice(), total: saved.length, revision: 2 }),
      collectionRemove: async (id) => {
        const at = saved.findIndex((entry) => entry.id === id);
        const entry = at >= 0 ? saved.splice(at, 1)[0] : null;
        return { removed: !!entry, entry, revision: 3 };
      },
      dataUndo: async () => ({ undone: 1, entries: [], revision: 4 }),
    }),
  });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();

  const { panel } = await openCollection(fx, { title: '上周新增错题', items: NINE_ITEMS });
  const doc = collectionDocOf(panel);
  const srcBefore = doc.src;

  /* 打开已保存列表：Modal 里出现那条定义 */
  clickNode(paneButton(fx, '已保存列表'));
  await fx.settle();
  const modal = collectionModalRoot(fx);
  assert.ok(textOf(modal).includes('已保存的集合'), '已保存列表 Modal 打开');
  assert.ok(callsTo('collectionList').length >= 1, '打开列表按 collection.list 取数');
  const openRow = clickableContaining(modal, '上周新增错题');
  assert.ok(openRow, '列表里是那条已保存定义');

  /* 打开那条定义：按已保存定义重渲染一份集合文档 */
  clickNode(openRow);
  await fx.settle();
  assert.equal(callsTo('renderCollection').length, 2, '打开定义会重渲染一份集合文档');
  assert.equal(textOf(fx.tree).includes('已保存的集合'), false, '打开后 Modal 关闭');

  /* 删除定义：Modal 里点删除 → collection.remove；实例与正文都还在 */
  clickNode(paneButton(fx, '已保存列表'));
  await fx.settle();
  const delBtn = clickableByText(collectionModalRoot(fx), '删除');
  assert.ok(delBtn, '列表行上有「删除」');
  clickNode(delBtn);
  await fx.settle();
  assert.equal(callsTo('collectionRemove').length, 1, '删除走 collection.remove');
  assert.equal(callsTo('collectionRemove')[0].args[0], SAVED_ID, '删的是这条定义的 id');
  assert.ok(toastOf(fx, '集合已删除'), '删除后 Toast 给反馈');
  const stillOpen = collectionDocOf(panel);
  assert.ok(stillOpen, '删定义不影响打开中的实例');
  assert.equal(stillOpen.src, srcBefore, '实例的正文不动（删定义只动 sidecar 与列表）');

  /* 撤销：Toast 上的撤销走 data.undo 的 collections 栈 */
  const delToast = toastOf(fx, '集合已删除');
  assert.ok(delToast && delToast.action, '删除后的 Toast 带撤销动作');
  assert.equal(delToast.action.label, '撤销', '撤销按钮的文案');
  delToast.action.onAction();
  await fx.settle();
  const undos = callsTo('dataUndo');
  assert.equal(undos.length, 1, '撤销走 data.undo 一次');
  assert.deepEqual(undos[0].args, ['collections', 1], '撤销的 kind 是 collections、一步');
  assert.ok(toastOf(fx, '已撤销删除'), '撤销成功有反馈');
});

test('NX-04 ⑤：临时页签不落盘（docTabs 无记录 / LS 无 collection 字样 / 重开不恢复）', async (t) => {
  CALLS.length = 0;
  const fx = createPanelFixture({
    lectures: LECTURES,
    storage: { [DOC_TABS]: JSON.stringify({ active: 0, tabs: [{ kind: 'lecture', key: 'l1' }] }) },
    api: withCalls({ renderCollection: renderCollectionStub }),
  });
  fx.render();
  await fx.settle();
  const { panel } = await openCollection(fx, { title: '临时集合', items: NINE_ITEMS });
  const doc = collectionDocOf(panel);
  assert.ok(doc, '集合页签开着');

  /* 写盘：讲次页签照记，集合页签一个字都不进 LS */
  const raw = fx.storage.dump()[DOC_TABS] || '';
  assert.equal(/collection/i.test(raw), false, 'LS.docTabs 里没有 collection 字样：' + raw);
  assert.equal(
    JSON.parse(raw).tabs.every((tab) => tab.kind === 'digest' || tab.kind === 'lecture'),
    true,
    '写盘映射只有 digest / lecture 两值',
  );

  /* 关掉这个临时页签：页签表里不留记录 */
  panel.closeCollectionTab(doc.id);
  await fx.settle();
  assert.equal(collectionDocOf(panel), null, '关掉后 docTabs 里没有这条集合页签');
  assert.equal(/collection/i.test(fx.storage.dump()[DOC_TABS] || ''), false, '关掉后 LS 里仍无 collection 字样');

  /* 刷新（新面板实例、同一份 storage）：集合页签不回来 */
  const dump = fx.storage.dump();
  fx.dispose();
  const fx2 = createPanelFixture({
    lectures: LECTURES,
    storage: dump,
    api: withCalls({ renderCollection: renderCollectionStub }),
  });
  t.after(() => fx2.dispose());
  fx2.render();
  await fx2.settle();
  const panel2 = panelOf(fx2);
  assert.equal(
    panel2.docTabsRef.current.some((item) => item.kind === 'collection'),
    false,
    '刷新后不恢复集合页签',
  );
  assert.equal(textOf(fx2.tree).includes('临时集合'), false, '树上也没有那个页签标题');
});

test('NX-04 ⑥：closeDoc 对集合页签同样释放桥、Blob 与选区监听', async (t) => {
  CALLS.length = 0;
  const fx = createPanelFixture({
    lectures: LECTURES,
    storage: { [DOC_TABS]: JSON.stringify({ active: 0, tabs: [{ kind: 'lecture', key: 'l1' }] }) },
    api: withCalls({ renderCollection: renderCollectionStub }),
  });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();
  const { panel } = await openCollection(fx, { title: '集合实例', items: NINE_ITEMS });
  const doc = collectionDocOf(panel);

  /* 桥与帧都挂上（集合页签与讲次页签同一套：桥按页签 id 建，一页一份） */
  attachCollectionFrame(fx, doc.id);
  panel.bridgeFor(doc.id);
  assert.equal(panel.bridgesRef.current.has(doc.id), true, '集合页签有一份自己的桥');
  assert.equal(panel.frameMapRef.current.has(doc.id), true, '集合页签的帧登记在 frameMap 里');

  /* 选区监听与 Blob：按 closeDoc 的通用释放口径各给一份真实凭据 */
  let cleanupCalls = 0;
  panel.selCleanupRef.current.set(doc.id, () => {
    cleanupCalls += 1;
  });
  const revoked = [];
  const realRevoke = URL.revokeObjectURL;
  URL.revokeObjectURL = (url) => revoked.push(url);
  t.after(() => {
    URL.revokeObjectURL = realRevoke;
  });
  /* TK-1：正文 Blob 的生命周期由 docBlobCacheRef 接管，closeDoc 不再撤销 URL——撤了会让缓存条目
   * 变成死链，重开同一讲时正文空白。这里只给页签挂一个可辨识的假 URL，断言 closeDoc 没动它。 */
  const before = revoked.length;
  panel.patchDoc(doc.id, { url: 'blob:mlp-nx04-collection' });
  await fx.settle();

  /* 从页签栏点 × 关掉这个集合页签（两个页签时才给 ×，与讲次页签同条件） */
  const close = fx.tabClose('集合实例');
  assert.ok(close, '集合页签有关闭钮');
  clickNode(close);
  await fx.settle();

  assert.equal(collectionDocOf(panel), null, '页签从 docTabs 移除');
  assert.equal(panel.bridgesRef.current.has(doc.id), false, '桥被释放（bridgesRef 里没有这条）');
  assert.equal(panel.frameMapRef.current.has(doc.id), false, '帧登记被释放（frameMapRef 里没有这条）');
  assert.equal(panel.selCleanupRef.current.has(doc.id), false, '选区监听被摘掉并移出表');
  assert.equal(cleanupCalls, 1, '选区监听的注销函数被调用一次');
  assert.equal(revoked.indexOf('blob:mlp-nx04-collection'), -1, 'closeDoc 不撤销 Blob URL（缓存接管生命周期）');
  assert.deepEqual(revoked.slice(before), [], '关页签期间不撤销任何 URL');

  /* 集合页签不与讲次页签分叉：closeDoc 里没有按 kind 早退的分支 */
  const src = readFileSync(PROBE_CLIENT_PATH, 'utf8');
  const closeAt = src.indexOf('const closeDoc = useCallback(');
  assert.ok(closeAt > 0, 'closeDoc 锚点在');
  const closeBody = src.slice(closeAt, closeAt + 2400);
  assert.equal(/kind === 'collection'/.test(closeBody), false, 'closeDoc 不为集合页签另开一条路径（同一函数负责释放）');
});

test('NX-04 ④：错题行内移出→data.remove（timeline remove），撤销→data.undo（timeline restore）', async (t) => {
  CALLS.length = 0;
  const fx = createPanelFixture({
    lectures: LECTURES,
    api: withCalls({
      readSidecar: async (kind) => ({ revision: 2, entries: kind === 'wrongbook' ? [WB_ENTRY] : [] }),
      wrongbookSummary: async () => ({
        total: 1,
        entries: [{ id: WB_ENTRY.id, lecture: 'l1', blockId: 'l1-ex-2', label: '例1.2', mastered: false }],
        dueQueue: [],
        mastered: 0,
        pending: 1,
        byDifficulty: { easy: 0, medium: 1, hard: 0 },
      }),
      dataRemove: async (kind, ids) => ({ removed: 1, entries: [WB_ENTRY], revision: 3, kind, ids }),
      dataUndo: async (kind, steps) => ({ undone: 1, entries: [WB_ENTRY], revision: 4, kind, steps }),
    }),
  });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();

  /* 切到错题页签，行上有「移出」 */
  clickNode(clickableByText(fx.tree, '错题'));
  await fx.settle();
  const panel = panelOf(fx);
  const list = nodeByName(fx.tree, 'WrongbookList');
  assert.ok(list, '错题页签铺出错题列表');
  const removeBtn = clickableByText(renderComponent(list), '移出');
  assert.ok(removeBtn, '错题行内有「移出」按钮（NX-04 ④）');
  assert.equal(
    callsOf(fx.api, 'writeSidecar').filter((call) => call.args[0] === 'wrongbook').length,
    0,
    '移出不走手写 sidecar——手写不产时间线事件',
  );

  clickNode(removeBtn);
  await fx.settle();
  const removes = callsTo('dataRemove');
  assert.equal(removes.length, 1, '移出走 data.remove 一次');
  assert.equal(removes[0].args[0], 'wrongbook', '移出的 kind 是 wrongbook');
  assert.deepEqual(removes[0].args[1], [WB_ENTRY.id], '移出的是这一条');
  assert.ok(toastOf(fx, '已移出错题本'), '移出后有 Toast 反馈');

  /* 撤销：Toast 上的撤销走 data.undo（host 落 restore 事件） */
  const removeToast = toastOf(fx, '已移出错题本');
  assert.ok(removeToast && removeToast.action, '移出后的 Toast 带撤销动作');
  removeToast.action.onAction();
  await fx.settle();
  const undos = callsTo('dataUndo');
  assert.equal(undos.length, 1, '撤销走 data.undo 一次');
  assert.deepEqual(undos[0].args, ['wrongbook', 1], '撤销的 kind 是 wrongbook、一步');
});
