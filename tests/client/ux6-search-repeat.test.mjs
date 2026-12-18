/* UX-6 回归：本篇搜索的重复点击 / 空查询 / 在飞守卫 / Toast 去重
 *
 * 用户实测：顶部「阅读」组输入关键词后连续点「查询」会每次弹一条 Toast；
 * 框里没有内容时点「查询」也每次弹「已清除本篇搜索高亮」；同词重复查还会把
 * 阅读位置反复拽回第一处命中。
 *
 * 四条判据（与验收口径一一对应）：
 *   A 空查询且当前无高亮/命中 → 不请求、不 Toast（静默 no-op）
 *   B 同词连点 5 次 → 只有 1 次 search 请求、1 条 Toast，且位置不再重跳
 *   C 词变了才重查 → 第 2 次请求带新词
 *   D 在飞期间连点 → 只允许 1 条在飞
 *   E 同文案 Toast 在窗口内合并 → 回到同词时不再叠加第二条同文案
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createPanelFixture, textOf, walk } from './tk170-fixture.mjs';

const DOC_TABS = 'mlp.panel.doc-tabs';
const CHANNEL = 'mlp-bridge';
const VERSION = 1;

/* TK-21：遍历统一走夹具的 walk——五个域壳的渲染体在壳体内自算，本地简化版 walk 看不到壳内节点
 * （原先工具条内容由组合层预先算好塞进 children，所以简化版也够用）。 */

function nodeByName(tree, name) {
  return walk(tree).find((node) => node && typeof node.type === 'function' && node.type.name === name) || null;
}

function inputByPlaceholder(tree, placeholder) {
  return (
    walk(tree).find(
      (node) =>
        node && node.props && node.props.placeholder === placeholder && typeof node.props.onChange === 'function',
    ) || null
  );
}

/* 工具条上现在有两个「查询」（跨讲查询组 + 阅读组的篇内查询，UX-10 改了文案），
 * 按悬停文案认出阅读组那一颗：fe-d T-7 锁的是这一句。 */
function readerSearchBtn(fx) {
  return (
    walk(fx.tree).find((node) => {
      if (!node || !node.props || typeof node.props.onClick !== 'function') return false;
      return textOf(node).trim() === '查询' && /在当前讲次内搜索关键词/.test(String(node.props.title || ''));
    }) || null
  );
}

/* Toast 栈是 memo 子组件，夹具只跑根组件体，按根传给它的 toasts 读文案 */
function toastsOf(fx) {
  const stack = nodeByName(fx.tree, 'ToastStackView');
  return ((stack && stack.props.toasts) || []).map((t) => String(t && t.text));
}

function searchRequests(fx, docId) {
  return fx.sentTo(docId).filter((m) => m.type === 'search');
}

function settleWithReplies(fx, docId, payload) {
  const req = searchRequests(fx, docId).pop();
  const frame = fx.frames.get(docId);
  fx.window.dispatch('message', {
    source: frame.contentWindow,
    data: { channel: CHANNEL, version: VERSION, type: 'reply', id: req.id, payload },
  });
}

const HIT = { ok: true, total: 1, hits: [{ blockId: 'l1-b01', anchor: 'a1', count: 2 }] };

async function openReadyLecture(t) {
  const fx = createPanelFixture({
    storage: { [DOC_TABS]: JSON.stringify({ active: 0, tabs: [{ kind: 'lecture', key: 'l1' }] }) },
  });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();
  const docId = fx.docIds()[0];
  assert.ok(docId, '前置：讲次页签与正文帧要挂上');
  fx.emit(docId, 'ready', { blocks: [], capabilities: ['theme', 'pack', 'search', 'mark', 'jump', 'progress'] });
  await fx.settle();
  return { fx, docId };
}

function typeKeyword(fx, text) {
  const input = inputByPlaceholder(fx.tree, '本篇搜关键词');
  assert.ok(input, '「本篇搜关键词」输入框在位');
  input.props.onChange({ target: { value: text } });
  fx.render();
}

test('UX-6 A：空查询且无高亮时点「查询」——不发请求、不弹 Toast', async (t) => {
  const { fx, docId } = await openReadyLecture(t);
  const before = toastsOf(fx).length;
  const btn = readerSearchBtn(fx);
  assert.ok(btn, '「查询」在位');
  assert.match(String(btn.props.title || ''), /在当前讲次内搜索关键词/, 'fe-d T-7 悬停文案不得改');
  fx.click(btn);
  await fx.settle();
  fx.click(readerSearchBtn(fx));
  await fx.settle();
  assert.equal(searchRequests(fx, docId).length, 0, '空查询没有高亮时不该发 search');
  assert.equal(toastsOf(fx).length, before, '也不该弹「已清除本篇搜索高亮」');
});

test('UX-6 B：同词连点 5 次——1 次请求、1 条 Toast、不再重跳', async (t) => {
  const { fx, docId } = await openReadyLecture(t);
  typeKeyword(fx, '极限');
  fx.click(readerSearchBtn(fx));
  settleWithReplies(fx, docId, HIT);
  await fx.settle();
  const jumpsAfterFirst = fx.sentTo(docId).filter((m) => m.type === 'jump').length;
  const toastAfterFirst = toastsOf(fx).filter((text) => /本篇命中 1 块 \/ 2 处/.test(text)).length;
  assert.equal(searchRequests(fx, docId).length, 1, '第一次点：发一次 search');
  assert.ok(toastAfterFirst >= 1, '第一次点：一条命中提示');

  for (let i = 0; i < 4; i += 1) {
    fx.click(readerSearchBtn(fx));
    await fx.settle();
  }
  assert.equal(searchRequests(fx, docId).length, 1, '同词重复点不再发请求');
  assert.equal(toastsOf(fx).filter((text) => /本篇命中/.test(text)).length, 1, '同词重复点不再叠 Toast');
  assert.equal(
    fx.sentTo(docId).filter((m) => m.type === 'jump').length,
    jumpsAfterFirst,
    '阅读位置不再被拽回第一处命中',
  );
});

test('UX-6 C：关键词变了才重查', async (t) => {
  const { fx, docId } = await openReadyLecture(t);
  typeKeyword(fx, '极限');
  fx.click(readerSearchBtn(fx));
  settleWithReplies(fx, docId, HIT);
  await fx.settle();
  typeKeyword(fx, '连续');
  fx.click(readerSearchBtn(fx));
  const sent = searchRequests(fx, docId);
  assert.equal(sent.length, 2, '换词要重新发请求');
  assert.equal(sent[1].payload.query, '连续', '第二次请求带的是新词');
});

test('UX-6 D：在飞期间连点只允许一条在飞', async (t) => {
  const { fx, docId } = await openReadyLecture(t);
  typeKeyword(fx, '极限');
  fx.click(readerSearchBtn(fx));
  fx.click(readerSearchBtn(fx));
  fx.click(readerSearchBtn(fx));
  await fx.settle();
  assert.equal(searchRequests(fx, docId).length, 1, '回包前连点被 in-flight 守卫丢弃');
  settleWithReplies(fx, docId, HIT);
  await fx.settle();
  assert.equal(toastsOf(fx).filter((text) => /本篇命中/.test(text)).length, 1, '只落一条命中提示');
});

test('UX-6 E：同文案 Toast 在窗口内合并（回到同词不再叠第二条）', async (t) => {
  const { fx, docId } = await openReadyLecture(t);
  typeKeyword(fx, '极限');
  fx.click(readerSearchBtn(fx));
  settleWithReplies(fx, docId, HIT);
  await fx.settle();
  typeKeyword(fx, '连续');
  fx.click(readerSearchBtn(fx));
  settleWithReplies(fx, docId, HIT);
  await fx.settle();
  typeKeyword(fx, '极限');
  fx.click(readerSearchBtn(fx));
  settleWithReplies(fx, docId, HIT);
  await fx.settle();
  assert.equal(searchRequests(fx, docId).length, 3, '前置：三次不同词的查询都发了');
  const same = toastsOf(fx).filter((text) => text === '本篇命中 1 块 / 2 处');
  assert.equal(same.length, 1, '同文案在 3.2s 窗口内合并成一条（续期而非叠加）');
});

test('UX-6 F：有命中后清空关键词再点——发一次清除请求、一条提示；再点静默', async (t) => {
  const { fx, docId } = await openReadyLecture(t);
  typeKeyword(fx, '极限');
  fx.click(readerSearchBtn(fx));
  settleWithReplies(fx, docId, HIT);
  await fx.settle();
  typeKeyword(fx, '');
  fx.click(readerSearchBtn(fx));
  const clears = searchRequests(fx, docId).filter((m) => m.payload.query === '');
  assert.equal(clears.length, 1, '有高亮时留空点一次：发一次清除');
  settleWithReplies(fx, docId, { ok: true, total: 0, hits: [] });
  await fx.settle();
  assert.equal(toastsOf(fx).filter((text) => text === '已清除本篇搜索高亮').length, 1, '只提示一次');
  fx.click(readerSearchBtn(fx));
  await fx.settle();
  assert.equal(
    searchRequests(fx, docId).filter((m) => m.payload.query === '').length,
    1,
    '已清干净后再点静默（不再重复清除、不重复提示）',
  );
});
