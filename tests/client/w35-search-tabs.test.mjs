/* W5 / D-29·S-05（U-01）：篇内搜索的「同词短路」必须绑定页签与实际命中状态。
 * 红前：l1 搜完切到 l2 再查同词被 done.text===text&&done.hits.length 短路 → 无请求/无 toast；
 *       切回 l1 再查也无反应（searchHits 已被 activateDoc 清空，正文高亮也被清）。
 * 绿后：l2 重新发 search 并按回包反馈；切回 l1 重新发 search 恢复命中条；同页签重复点仍只发 1 次。
 * 只使用内存夹具，不写盘/不触真实数据。 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { createPanelFixture, walk, CHANNEL, VERSION } from './tk170-fixture.mjs';

const DOC_TABS = 'mlp.panel.doc-tabs';
const CAPS = ['theme', 'pack', 'search', 'mark', 'jump', 'progress'];

function panelOf(fx) {
  const node = walk(fx.tree).find(
    (n) => n && n.props && n.props.panel && typeof n.props.panel.openDigestTab === 'function',
  );
  assert.ok(node, '夹具里没有带 panel 的面板壳');
  return node.props.panel;
}

function readerSearchBtn(fx) {
  return (
    walk(fx.tree).find((node) => {
      if (!node || !node.props || typeof node.props.onClick !== 'function') return false;
      const text = walk(node)
        .map((n) => (n && n.text != null ? n.text : ''))
        .join('')
        .trim();
      return text === '查询' && /在当前讲次内搜索关键词/.test(String(node.props.title || ''));
    }) || null
  );
}

function toastsOf(fx) {
  const stack = walk(fx.tree).find((n) => n && typeof n.type === 'function' && n.type.name === 'ToastStackView');
  return ((stack && stack.props && stack.props.toasts) || []).map((t) => String(t && t.text));
}

/* SearchNavBar 是 memo 子组件，夹具不展开子组件；直接调用其纯渲染体取命中条文本。 */
function searchBarText(fx) {
  const bar = walk(fx.tree).find((n) => n && typeof n.type === 'function' && n.type.name === 'SearchNavBar');
  if (!bar) return '';
  const out = bar.type(bar.props || {});
  return walk(out)
    .map((n) => (n && n.text != null ? n.text : ''))
    .join('');
}

function typeKeyword(fx, text) {
  const input = walk(fx.tree).find(
    (n) => n && n.props && n.props.placeholder === '本篇搜关键词' && typeof n.props.onChange === 'function',
  );
  assert.ok(input, '「本篇搜关键词」输入框在位');
  input.props.onChange({ target: { value: text } });
  fx.render();
}

function replyTo(fx, docId, type, payload, matcher) {
  const req = fx
    .sentTo(docId)
    .filter((m) => m.type === type && (!matcher || matcher(m)))
    .pop();
  assert.ok(req, '前置：正文收到了 ' + type + ' 请求');
  const frame = fx.frames.get(docId);
  fx.window.dispatch('message', {
    source: frame.contentWindow,
    data: { channel: CHANNEL, version: VERSION, type: 'reply', id: req.id, payload },
  });
  return req;
}

test('W5 D-29/S-05：切到另一讲同词再查必须发新请求并按实际结果反馈；切回原讲恢复命中', async (t) => {
  const fx = createPanelFixture({
    storage: { [DOC_TABS]: JSON.stringify({ active: 0, tabs: [{ kind: 'lecture', key: 'l1' }] }) },
  });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();
  const doc1 = fx.docIds()[0];
  assert.ok(doc1, '前置：l1 页签与正文帧挂上');
  fx.emit(doc1, 'ready', { blocks: [], capabilities: CAPS });
  await fx.settle();

  typeKeyword(fx, '极限');
  fx.click(readerSearchBtn(fx));
  replyTo(fx, doc1, 'search', { ok: true, hits: [{ blockId: 'l1-b01', anchor: 'a1', count: 2 }] });
  await fx.settle();
  assert.equal(fx.sentTo(doc1).filter((m) => m.type === 'search').length, 1, '第一次查询发一次 search');
  assert.match(searchBarText(fx), /命中 1 块 \/ 2 处/, '命中条显示');

  /* 同页签重复点：沿用 UX-6 短路，不重发、不重跳 */
  fx.click(readerSearchBtn(fx));
  await fx.settle();
  assert.equal(fx.sentTo(doc1).filter((m) => m.type === 'search').length, 1, '同页签同词重复点仍短路（UX-6 不回归）');

  /* 打开 l2 并 ready：activateDoc 清空 searchHits，输入框仍是「极限」 */
  const panel = panelOf(fx);
  panel.openLecture({ key: 'l2', title: '数列极限', outputFile: 'l2.html' }, false);
  fx.render();
  await fx.settle();
  const doc2 = fx.docIds().find((id) => id !== doc1);
  assert.ok(doc2, 'l2 新页签挂上');
  fx.emit(doc2, 'ready', { blocks: [], capabilities: CAPS });
  await fx.settle();

  /* 在 l2 直接点查询：必须向 doc2 发 search，而不是被 l1 的旧结果短路 */
  fx.click(readerSearchBtn(fx));
  await fx.settle();
  const l2Searches = fx.sentTo(doc2).filter((m) => m.type === 'search');
  assert.equal(l2Searches.length, 1, '切到 l2 后同词查询必须发新 search（旧实现为 0）');
  assert.equal(l2Searches[0].payload.query, '极限', '新请求带当前关键词');
  replyTo(fx, doc2, 'search', { ok: true, hits: [{ blockId: 'l2-b07', anchor: 'a7', count: 4 }] });
  await fx.settle();
  assert.match(searchBarText(fx), /命中 1 块 \/ 4 处/, '命中条显示 l2 的回包计数');
  assert.ok(
    toastsOf(fx).some((text) => /本篇命中 1 块 \/ 4 处/.test(text)),
    'l2 命中 toast 用 l2 结果',
  );

  /* 切回 l1 再点查询：旧 done 必须失效，重新发 search 并恢复命中条 */
  panel.activateDoc(doc1);
  fx.render();
  await fx.settle();
  fx.click(readerSearchBtn(fx));
  await fx.settle();
  /* 切走时 activateDoc 会给 doc1 发一条 query:'' 清高亮；只统计用户关键词的 search。 */
  const l1Searches = fx.sentTo(doc1).filter((m) => m.type === 'search' && m.payload && m.payload.query !== '');
  assert.equal(l1Searches.length, 2, '切回 l1 后同词查询必须重新发 search（旧实现为 1）');
  replyTo(fx, doc1, 'search', { ok: true, hits: [{ blockId: 'l1-b01', anchor: 'a1', count: 2 }] });
  await fx.settle();
  assert.match(searchBarText(fx), /命中 1 块 \/ 2 处/, '切回 l1 恢复 1 块 / 2 处命中条');
});

test('W5 D-29/S-05：搜索回包 ok:false 给失败原因，不再冒充「没有回包」', async (t) => {
  const fx = createPanelFixture({
    storage: { [DOC_TABS]: JSON.stringify({ active: 0, tabs: [{ kind: 'lecture', key: 'l1' }] }) },
  });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();
  const doc1 = fx.docIds()[0];
  fx.emit(doc1, 'ready', { blocks: [], capabilities: CAPS });
  await fx.settle();
  typeKeyword(fx, '极限');
  fx.click(readerSearchBtn(fx));
  replyTo(fx, doc1, 'search', { ok: false, error: 'bad-regex' });
  await fx.settle();
  const toasts = toastsOf(fx);
  assert.ok(
    toasts.some((text) => /本篇搜索失败：bad-regex/.test(text)),
    '失败 toast 带正文 error：' + toasts.join(' | '),
  );
  assert.equal(
    toasts.some((text) => /没有回包/.test(text)),
    false,
    '不再把 ok:false 归为没有回包',
  );
});
