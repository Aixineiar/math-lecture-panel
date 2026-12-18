/* W5 / D-30（S-29·原 #11 客户端部分）：
 *   A 纯公式选区（empty:true,reason:'formula-only'）明确拒绝、不写 sidecar、不发 mark/add、不回退旧快照；
 *   B 桥确认 applied:true 之前不得写 marks（无脏条目）；applied:false 不写并提示未保存；
 *   C 旧不可重放标记只尝试一次、只提示一次 info，不每次打开弹 error、不改写 sidecar。
 * 选区快照与定位的纯文本口径本身由 tests/bridge/w35-selection-textmodel.test.mjs 用假 DOM 验。 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { createPanelFixture, walk, CHANNEL, VERSION } from './tk170-fixture.mjs';

const DOC_TABS = 'mlp.panel.doc-tabs';
const CAPS = ['theme', 'pack', 'search', 'mark', 'jump', 'progress'];
const SNAP_A = { blockId: 'l1-b01', quote: '连续函数的定义', prefix: '区间内', suffix: '。', anchor: 'a1' };
const SNAP_B = { blockId: 'l1-b02', quote: '消息自带的选区句', prefix: '右键前', suffix: '；同理', anchor: 'a2' };

function panelOf(fx) {
  const node = walk(fx.tree).find(
    (n) => n && n.props && n.props.panel && typeof n.props.panel.openDigestTab === 'function',
  );
  assert.ok(node, '夹具里没有带 panel 的面板壳');
  return node.props.panel;
}

function markWrites(fx) {
  return fx.api.calls.filter((call) => call.method === 'writeSidecar' && call.args[0] === 'marks');
}

function markRequests(fx, docId) {
  return fx.sentTo(docId).filter((m) => m.type === 'mark' && m.payload && m.payload.action === 'add');
}

function toastTexts(fx) {
  return (panelOf(fx).toasts || []).map((item) => String(item.text));
}

function replyMark(fx, docId, req, payload) {
  const frame = fx.frames.get(docId);
  fx.window.dispatch('message', {
    source: frame.contentWindow,
    data: { channel: CHANNEL, version: VERSION, type: 'reply', id: req.id, payload },
  });
}

async function waitFor(fx, pred, label) {
  for (let i = 0; i < 120; i += 1) {
    if (pred()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
    fx.render();
  }
  assert.fail('waitFor 超时：' + label);
}

async function openReady(t, options = {}) {
  const fx = createPanelFixture({
    storage: Object.assign(
      { [DOC_TABS]: JSON.stringify({ active: 0, tabs: [{ kind: 'lecture', key: 'l1' }] }) },
      options.storage,
    ),
    api: options.api,
  });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();
  const docId = fx.docIds()[0];
  assert.ok(docId, '前置：正文帧挂上');
  fx.emit(docId, 'ready', { blocks: [], capabilities: CAPS });
  await fx.settle();
  return { fx, docId };
}

test('W5 D-30 A：纯公式选区明确拒绝且零写入，不回退到上一份旧选区', async (t) => {
  const { fx, docId } = await openReady(t);
  fx.emit(docId, 'selection', Object.assign({}, SNAP_A));
  await fx.settle();
  const formulaOnly = {
    blockId: 'l1-note-007',
    anchor: 'n7',
    quote: '',
    prefix: '',
    suffix: '',
    empty: true,
    reason: 'formula-only',
  };
  fx.emit(docId, 'mark-add', { color: 'green', selection: formulaOnly });
  await fx.settle();
  assert.equal(markWrites(fx).length, 0, '纯公式选区不得写 marks sidecar（也不能拿旧快照 SNAP_A 错标）');
  assert.equal(markRequests(fx, docId).length, 0, '纯公式选区不向正文发 mark/add');
  const texts = toastTexts(fx);
  assert.ok(
    texts.some((text) => /所选内容只有公式，暂不支持标记公式/.test(text)),
    '给出纯公式的明确提示：' + texts.join(' | '),
  );
  assert.equal(
    texts.some((text) => /已标记/.test(text)),
    false,
    '不出现成功提示',
  );
});

test('W5 D-30 A2：只有空格/换行的选区提示没有可标记普通文字且不写', async (t) => {
  const { fx, docId } = await openReady(t);
  fx.emit(docId, 'selection', Object.assign({}, SNAP_A));
  await fx.settle();
  fx.emit(docId, 'mark-add', {
    color: 'green',
    selection: {
      blockId: 'l1-b03',
      anchor: 'a3',
      quote: '',
      prefix: '',
      suffix: '',
      empty: true,
      reason: 'whitespace-only',
    },
  });
  await fx.settle();
  assert.equal(markWrites(fx).length, 0, '纯空白选区零写入');
  assert.ok(
    toastTexts(fx).some((text) => /没有可标记的普通文字/.test(text)),
    '给出可理解的拒绝原因',
  );
});

test('W5 D-30 B：桥回 applied:false 不写 sidecar 且提示未保存；无脏条目', async (t) => {
  const { fx, docId } = await openReady(t);
  fx.emit(docId, 'mark-add', { color: 'green', selection: Object.assign({}, SNAP_B) });
  await fx.settle();
  const req = markRequests(fx, docId).pop();
  assert.ok(req, '先向桥发 mark/add');
  assert.equal(markWrites(fx).length, 0, '桥回执前绝不落盘（旧实现此处已写脏条目）');
  replyMark(fx, docId, req, { ok: true, applied: false });
  await fx.settle();
  assert.equal(markWrites(fx).length, 0, 'applied:false 后仍零写入');
  const texts = toastTexts(fx);
  assert.ok(
    texts.some((text) => /标记失败：正文里没能定位到这段文字，未保存/.test(text)),
    '提示未保存：' + texts.join(' | '),
  );
  assert.equal(
    texts.some((text) => /标记已保存/.test(text)),
    false,
    '不再出现已保存的错误暗示',
  );
});

test('W5 D-30 B2：桥确认 applied:true 后才写 marks，写入内容为纯文本选区', async (t) => {
  const { fx, docId } = await openReady(t);
  fx.emit(docId, 'mark-add', { color: 'amber', selection: Object.assign({}, SNAP_B) });
  await fx.settle();
  const req = markRequests(fx, docId).pop();
  assert.ok(req, '请求已发出');
  assert.equal(markWrites(fx).length, 0, '确认前零写入');
  replyMark(fx, docId, req, { ok: true, applied: true });
  await fx.settle();
  const writes = markWrites(fx);
  assert.equal(writes.length, 1, 'applied:true 后写一次 marks');
  const entry = (writes[0].args[1].entries || [])[0];
  assert.equal(entry.quote, SNAP_B.quote, '落盘 quote 为选区纯文本');
  assert.equal(entry.prefix, SNAP_B.prefix);
  assert.equal(entry.color, 'amber');
  assert.ok(
    toastTexts(fx).some((text) => /已标记：/.test(text)),
    '成功后给「已标记」提示',
  );
});

test('W5 D-30 C：旧标记定位失败只标不可重放并只提示一次 info；不每次报错、不改写 sidecar', async (t) => {
  const legacy = {
    id: 'mk-l1-legacy-1',
    lecture: 'l1',
    blockId: 'l1-note-007',
    quote: 'x0\u200b+Δx,y0\u200b+Δy)−f(x0\u200b,y0\u200b)；',
    prefix: '判别三步法① 写全增量 Δz=f(',
    suffix: 'Δx+',
    color: 'green',
    createdAt: '2026-12-13T15:48:40.494Z',
  };
  const { fx, docId } = await openReady(t, {
    api: {
      async readSidecar(kind) {
        if (kind === 'marks') return { revision: 1, entries: [Object.assign({}, legacy)] };
        return { revision: 1, entries: [] };
      },
    },
  });
  await waitFor(
    fx,
    () => markRequests(fx, docId).some((m) => m.payload.mark && m.payload.mark.id === legacy.id),
    '旧标记重放请求',
  );
  const first = markRequests(fx, docId)
    .filter((m) => m.payload.mark.id === legacy.id)
    .pop();
  replyMark(fx, docId, first, { ok: true, applied: false });
  await waitFor(fx, () => toastTexts(fx).some((text) => /已标为不可重放/.test(text)), '不可重放 info 提示');
  const textsAfterFirst = toastTexts(fx);
  assert.equal(textsAfterFirst.filter((text) => /不可重放/.test(text)).length, 1, '只提示一次本讲不可重放');
  assert.equal(
    textsAfterFirst.some((text) => /没能在正文定位/.test(text)),
    false,
    '不再弹旧的每讲 error toast',
  );
  assert.equal(markWrites(fx).length, 0, '旧标记失败不写 sidecar（也不自动重绑）');

  /* 同一页面会话内再次 ready/重开：同一旧标记不再尝试、不再提示 */
  fx.emit(docId, 'ready', { blocks: [], capabilities: CAPS });
  await new Promise((resolve) => setTimeout(resolve, 260));
  fx.render();
  assert.equal(
    markRequests(fx, docId).filter((m) => m.payload.mark.id === legacy.id).length,
    1,
    '失败旧标记已记入不可重放集合，后续 ready 不再重发',
  );
  assert.equal(toastTexts(fx).filter((text) => /不可重放/.test(text)).length, 1, '整个会话只提示一次');
  const writtenMarks = fx.api.calls.filter((c) => c.method === 'writeSidecar' && c.args[0] === 'marks');
  assert.equal(writtenMarks.length, 0, '不写盘、不改写旧条目的 quote/anchor');
});
