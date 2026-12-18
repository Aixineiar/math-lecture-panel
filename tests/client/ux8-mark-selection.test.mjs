/* UX-8 回归：右键标记「未检测到正文选区（快照为空）」缺陷的行为级回归测试。
 *
 * 缺陷背景：正文 selection 上报这条线原先在 bridgeFor() 里漏接（listeners.selection 恒空），
 * 面板侧 selRef 永远为 null，右键点绿/黄只弹「快照为空」。修复后：
 *   ① bridgeFor 接上 bridge.onSelection → handlersRef.selection；
 *   ② MK_INJECT 在 contextmenu 那一刻把选区序列化成快照，随 mark-add 的 selection 字段带给面板
 *      （跨 iframe 读不到 selection，只能随消息带）；
 *   ③ markAdd 把 payload.selection 透传给 markBlock(color, pickedIn)；
 *   ④ markBlock 优先用消息携带的选区，回退面板快照 selRef；四条错误文案分开；跨块按起点块归属
 *      并给 info 说明；
 *   ⑤ 桥契约 mark-add 载荷增加可选键 selection?。
 *
 * 本文件只写测试，不改 src/** 与既有测试。全部用 tk170 夹具真跑面板组件体：
 * 开一讲 → ready 带 mark 能力 → emit selection / mark-add → 断言 sidecar 写入与 Toast 文案。
 * 不写盘、不读 data/、不联网、不新增依赖。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { BRIDGE_CONTRACT, payloadParts } from '../../src/shared/bridge-contract.mjs';
import { CLIENT_PATH } from './client-fixture.mjs';
import { createPanelFixture, walk, CHANNEL, VERSION } from './tk170-fixture.mjs';

const DOC_TABS = 'mlp.panel.doc-tabs';
const ALL_CAPS = ['theme', 'pack', 'search', 'mark', 'jump', 'progress'];

/* ── 树上取件小工具（与 g3/ux6 探针同口径） ── */
function nodeByName(tree, name) {
  return walk(tree).find((node) => node && typeof node.type === 'function' && node.type.name === name) || null;
}

/* Toast 栈是 memo 子组件，夹具只跑根组件体，按根传给它的 toasts 读文案 */
function toastsOf(fx) {
  const stack = nodeByName(fx.tree, 'ToastStackView');
  return ((stack && stack.props.toasts) || []).map((t) => String(t && t.text));
}

function markWrites(fx) {
  return fx.api.calls.filter((call) => call.method === 'writeSidecar' && call.args[0] === 'marks');
}

function lastMarkEntry(fx) {
  const writes = markWrites(fx);
  const entries = writes.length ? writes[writes.length - 1].args[1].entries || [] : [];
  return entries[entries.length - 1] || null;
}

/* 面板落盘后会向正文发 mark{action:'add'} 请求；夹具假帧不自动回包，这里按请求 id 补一条
 * 成功回执，让 markBlock 走到「已标记」分支（与 ux6 settleWithReplies 同一手法）。 */
function replyLastMark(fx, docId) {
  const adds = fx.sentTo(docId).filter((m) => m.type === 'mark' && m.payload && m.payload.action === 'add');
  const req = adds[adds.length - 1];
  assert.ok(req, '前置：正文 add 请求已发出');
  const frame = fx.frames.get(docId);
  fx.window.dispatch('message', {
    source: frame.contentWindow,
    data: { channel: CHANNEL, version: VERSION, type: 'reply', id: req.id, payload: { ok: true, applied: true } },
  });
}

/* 打开一讲并 ready：caps 缺省带全六项（含 mark），保证标记入口不被能力门控裁掉 */
async function openReadyLecture(t, caps) {
  const fx = createPanelFixture({
    storage: { [DOC_TABS]: JSON.stringify({ active: 0, tabs: [{ kind: 'lecture', key: 'l1' }] }) },
  });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();
  const docId = fx.docIds()[0];
  assert.ok(docId, '前置：讲次页签与正文帧要挂上');
  fx.emit(docId, 'ready', { blocks: [], capabilities: caps || ALL_CAPS });
  await fx.settle();
  return { fx, docId };
}

const SNAP_A = { blockId: 'l1-b01', quote: '连续函数的定义', prefix: '区间内', suffix: '。', anchor: 'a1' };
const SNAP_B = { blockId: 'l1-b02', quote: '消息自带的选区句', prefix: '右键前', suffix: '；同理', anchor: 'a2' };

/* ── A 正常路径：selection 上报后右键标记，mark-add 带 selection，落盘一条且回执 ok ── */
test('UX-8 A：带选区右键标记落盘一条，正文回执 ok 走成功提示', async (t) => {
  const { fx, docId } = await openReadyLecture(t);
  fx.emit(docId, 'selection', Object.assign({}, SNAP_A));
  fx.emit(docId, 'mark-add', { color: 'green', selection: Object.assign({}, SNAP_A) });
  await fx.settle();
  replyLastMark(fx, docId);
  await fx.settle();

  const writes = markWrites(fx);
  assert.equal(writes.length, 1, '正常路径只写一次 marks sidecar');
  const entry = lastMarkEntry(fx);
  assert.ok(entry, 'sidecar 写入了一条标记');
  assert.equal(entry.blockId, SNAP_A.blockId, '落盘块 id 取选区起点块');
  assert.equal(entry.quote, SNAP_A.quote, '落盘原文取选区 quote');
  assert.equal(entry.prefix, SNAP_A.prefix, '前缀随选区快照落盘');
  assert.equal(entry.suffix, SNAP_A.suffix, '后缀随选区快照落盘');
  assert.equal(entry.lecture, 'l1', '归属当前讲次');
  assert.ok(
    toastsOf(fx).some((text) => /已标记：/.test(text)),
    '正文回执 applied 后给成功提示',
  );
});

/* ── B 消息自带选区优先于面板旧快照：先快照 A，再 mark-add 自带 B，落盘必须是 B ── */
test('UX-8 B：mark-add 自带选区优先于面板旧快照（落盘 B 不落 A）', async (t) => {
  const { fx, docId } = await openReadyLecture(t);
  fx.emit(docId, 'selection', Object.assign({}, SNAP_A));
  fx.emit(docId, 'mark-add', { color: 'amber', selection: Object.assign({}, SNAP_B) });
  await fx.settle();
  replyLastMark(fx, docId);
  await fx.settle();

  const entry = lastMarkEntry(fx);
  assert.ok(entry, '标记落盘');
  assert.equal(entry.quote, SNAP_B.quote, '采用消息自带选区 B 的原文');
  assert.equal(entry.blockId, SNAP_B.blockId, '采用消息自带选区 B 的块 id');
  assert.notEqual(entry.quote, SNAP_A.quote, '不回退面板旧快照 A');
  assert.notEqual(entry.blockId, SNAP_A.blockId, '块 id 也不取旧快照 A');
});

/* ── C 无选区：不写盘，弹「没有可用选区」新文案，不再出现旧「快照为空」措辞 ── */
test('UX-8 C：无选区时不下笔、不写 sidecar，提示新文案且无旧「快照为空」', async (t) => {
  const { fx, docId } = await openReadyLecture(t);
  /* 不 emit selection，mark-add 也不带 selection */
  fx.emit(docId, 'mark-add', { color: 'green' });
  await fx.settle();

  assert.equal(markWrites(fx).length, 0, '无选区不写 marks sidecar');
  const toasts = toastsOf(fx);
  assert.ok(
    toasts.some((text) => /正文里没有可用选区——先选中一段文字，再右键点绿或黄/.test(text)),
    '弹出无选区错误文案，实得：' + toasts.join(' | '),
  );
  assert.ok(
    !toasts.some((text) => text.includes('快照为空')),
    '旧的「快照为空」措辞不再出现，实得：' + toasts.join(' | '),
  );
});

/* ── D 跨块选区：按起点块归属落盘，给 info 说明，不静默失败 ── */
test('UX-8 D：跨块选区按起点块落盘，并 info 说明归属块', async (t) => {
  const { fx, docId } = await openReadyLecture(t);
  const cross = {
    blockId: 'l1-b01',
    endBlockId: 'l1-b02',
    quote: '跨过两个块选取的一段文字',
    prefix: '块一首',
    suffix: '块二尾',
    crossBlock: true,
  };
  fx.emit(docId, 'mark-add', { color: 'green', selection: cross });
  await fx.settle();
  replyLastMark(fx, docId);
  await fx.settle();

  const entry = lastMarkEntry(fx);
  assert.ok(entry, '跨块选区仍然落盘（不静默失败）');
  assert.equal(entry.blockId, 'l1-b01', '按起点块归属落盘，不取终点块 l1-b02');
  assert.equal(entry.quote, cross.quote, '原文取跨块选区');
  assert.ok(
    toastsOf(fx).some((text) => /选区跨了不止一个块：标记只落在起点所在的块（l1-b01）/.test(text)),
    'info 说明标记只落在起点块，实得：' + toastsOf(fx).join(' | '),
  );
});

/* ── E 接线与契约：bridgeFor 接上 onSelection；契约 mark-add 可选键含 selection；
 *    行为级：selection 上报能落进快照，消息不带选区时回退快照下笔（证明监听真接上了） ── */
test('UX-8 E①：bridgeFor 内注册 onSelection 监听（源码级防漏接回归）', () => {
  const SRC = readFileSync(CLIENT_PATH, 'utf8');
  const start = SRC.indexOf('const bridgeFor = useCallback(');
  assert.ok(start >= 0, 'bridgeFor 锚点在位（拆 hook 后需按符号重定）');
  const head = SRC.slice(start, start + 1200);
  assert.match(
    head,
    /bridge\.onSelection\(\(payload\) => handlersRef\.current\.selection\(id, payload\)\)/,
    'bridgeFor 要把 selection 上报接到 handlersRef.selection（原先漏接，listeners.selection 恒空）',
  );
});

test('UX-8 E②：桥契约 mark-add 载荷含可选键 selection', () => {
  const markAdd = BRIDGE_CONTRACT.messages.find((m) => m.type === 'mark-add');
  assert.ok(markAdd, 'mark-add 消息在中央契约表里');
  const { optional } = payloadParts(markAdd);
  assert.ok(optional.includes('selection'), 'mark-add 可选载荷含 selection，实得可选键：' + optional.join(','));
  assert.ok(markAdd.payload.includes('selection?'), '契约载荷字面量登记 selection? 后缀');
});

test('UX-8 E③：selection 上报落进快照，消息不带选区时回退快照下笔', async (t) => {
  const { fx, docId } = await openReadyLecture(t);
  /* 先经 selection 消息把快照记进面板（若监听漏接，selRef 仍为 null） */
  fx.emit(docId, 'selection', Object.assign({}, SNAP_A));
  /* mark-add 不带 selection：markBlock 回退 selRef 快照 */
  fx.emit(docId, 'mark-add', { color: 'green' });
  await fx.settle();
  replyLastMark(fx, docId);
  await fx.settle();

  const entry = lastMarkEntry(fx);
  assert.ok(entry, '回退面板快照也能下笔');
  assert.equal(entry.blockId, SNAP_A.blockId, '快照块 id 落盘');
  assert.equal(entry.quote, SNAP_A.quote, '快照原文落盘');
  assert.ok(
    toastsOf(fx).some((text) => /已标记：/.test(text)),
    '快照路径走成功提示',
  );
});
