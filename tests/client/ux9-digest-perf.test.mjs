/* UX-9（汇总白屏与分片性能）回归用例。
 *
 * 覆盖用户验收口径：
 *   A. 本讲/总汇总取数成功后正文必须非空（白屏回归）：digest 有 items、srcdoc 非空且含题目节点、无错误态；
 *   B. 二次进入命中缓存：renderDigest 不重复调用（零 RPC），目录由标记串扫描得出、不重解析整篇 HTML；
 *   C. book ↔ lecture 切换不串文档：两种模式的筛选键/缓存各自独立；
 *   D. 纯函数：碎片文档被包成完整骨架（不留白屏）；目录扫描不依赖 DOMParser。
 *
 * 手法与 tk170 同口径：createPanelFixture 跑真实面板组件体；iframe 不真渲染，正文帧用假帧记账。
 * 生产源码不留测试钩子。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPanelFixture, walk } from './tk170-fixture.mjs';

const LECTURES = [
  { number: 1, key: 'l1', title: '函数极限与连续', chapterId: 'ch1', outputFile: 'l1.html', blockCount: 20 },
  { number: 2, key: 'l2', title: '数列极限', chapterId: 'ch1', outputFile: 'l2.html', blockCount: 16 },
];

function digestArticle(lectureKey, i) {
  return (
    `<article class="mlp-example example mlp-digest-item" id="digest-${lectureKey}-${lectureKey}-ex-${i}" ` +
    `data-lecture="${lectureKey}" data-block="${lectureKey}-ex-${i}" data-anchor="#${lectureKey}-ex-${i}" data-chapter="ch1">` +
    `<div class="mlp-example-head"><span class="mlp-ex-title ex-title">例1.${i} 求极限</span></div>` +
    `<div class="mlp-example-body">设函数连续，求极限。</div></article>`
  );
}

function digestSection(lectureKey, items) {
  const arts = Array.from({ length: items }, (_, i) => digestArticle(lectureKey, i + 1)).join('\n');
  return (
    `<section class="mlp-digest-lecture" id="digest-lec-${lectureKey}" data-lecture="${lectureKey}">` +
    `<h2 class="mlp-digest-lecture-title">第1讲<span class="mlp-accent"> 函数极限</span>` +
    `<span class="mlp-digest-count"> ${items} 题</span></h2>${arts}</section>`
  );
}

function fullDoc(inner) {
  return (
    '<!doctype html><html lang="zh-CN" data-mlp-pack="lecture-paper" data-mlp-theme="light"><head>' +
    '<meta charset="UTF-8"><title>题目汇总</title></head><body><main id="mlp-main">' +
    inner +
    '</main></body></html>'
  );
}

function renderDigestStub(items, lectureKey) {
  return async (filter) => {
    renderDigestStub.calls.push(filter);
    return {
      mode: 'full',
      html: fullDoc(digestSection(lectureKey, items)),
      bytes: 0,
      totalBytes: 1100 * 1024,
      items,
      wrongItems: 0,
      lectures: 1,
      chapters: 1,
      mathCount: 0,
      mathErrors: [],
      chunks: 1,
      chunk: 0,
      nextCursor: null,
      tail: '',
      scope: lectureKey ? 'lecture' : 'all',
      filter,
    };
  };
}
renderDigestStub.calls = [];

function panelOf(fx) {
  const node = walk(fx.tree).find(
    (n) => n && n.props && n.props.panel && typeof n.props.panel.openDigestTab === 'function',
  );
  return node ? node.props.panel : null;
}

function digestLayer(fx, instId) {
  const layers = walk(fx.tree).filter(
    (n) => n && n.props && typeof n.props.digest === 'object' && n.props.src !== undefined,
  );
  if (instId) return layers.find((l) => l.props.instId === instId) || null;
  return layers[0] || null;
}

/* ── 纯函数：碎片包骨架 ─────────────────────────────────────────────── */
test('UX9-P0 digestDocument 把碎片包成完整文档，iframe 不留白屏', () => {
  const fx = createPanelFixture({ lectures: LECTURES });
  const helpers = fx.helpers;
  assert.equal(typeof helpers.digestDocument, 'function', '接缝暴露 digestDocument');
  const fragment = '<article class="mlp-digest-item" id="a1">只剩一条题目碎片</article>';
  const out = helpers.digestDocument(fragment, 'host', 'dark');
  assert.ok(out.includes('<html'), '碎片补上 <html> 骨架');
  assert.ok(out.includes('<body'), '碎片补上 <body> 骨架');
  assert.ok(out.includes('只剩一条题目碎片'), '碎片正文保留');
  assert.equal((out.match(/<body\b/gi) || []).length, 1, '不重复注入 <body>');
  fx.dispose();
});

/* ── 纯函数：目录标记串扫描 ─────────────────────────────────────────── */
test('UX9-B4 digestTocFromMarkup 从标记串抽目录，不依赖 DOMParser', () => {
  const fx = createPanelFixture({ lectures: LECTURES });
  const helpers = fx.helpers;
  assert.equal(typeof helpers.digestTocFromMarkup, 'function', '接缝暴露 digestTocFromMarkup');
  const html = fullDoc(digestSection('l1', 20));
  const groups = helpers.digestTocFromMarkup(html);
  assert.equal(groups.length, 1, '一组讲次目录');
  assert.equal(groups[0].items.length, 20, '抽出 20 条题目');
  const first = groups[0].items[0];
  assert.equal(first.blockId, 'l1-ex-1', '块 id 取自 data-block');
  assert.equal(first.anchor, '#l1-ex-1', '锚点取自 data-anchor');
  assert.ok(first.label.includes('求极限'), '标题取自 mlp-ex-title');
  /* 空串/残缺串回退空表，不抛错 */
  assert.deepEqual(helpers.digestTocFromMarkup(''), []);
  fx.dispose();
});

/* ── A. 总汇总取数成功后正文非空（白屏回归） ────────────────────────── */
test('UX9-A 总汇总打开后正文非空：srcdoc 含题目节点、无错误态', async () => {
  const fx = createPanelFixture({ lectures: LECTURES, api: { renderDigest: renderDigestStub(20, 'l1') } });
  fx.render();
  await fx.settle();
  const panel = panelOf(fx);
  assert.ok(panel, '取到面板对象');
  panel.openDigestTab();
  await fx.settle();

  const layer = digestLayer(fx);
  assert.ok(layer, '挂上汇总层');
  assert.equal(layer.props.digest.items, 20, '取数成功：20 题');
  const src = String(layer.props.src || '');
  assert.ok(src.length > 0, 'srcdoc 非空（不是留白）');
  assert.ok(src.includes('mlp-digest-item'), 'srcdoc 含题目节点');
  assert.equal(layer.props.error || '', '', '无错误态');
  fx.dispose();
});

/* ── B. 二次进入命中缓存：零 RPC、目录不重解析 ───────────────────────── */
test('UX9-B 二次进入命中缓存：renderDigest 不重复调用，目录仍可用', async () => {
  renderDigestStub.calls = [];
  const fx = createPanelFixture({ lectures: LECTURES, api: { renderDigest: renderDigestStub(20, 'l1') } });
  fx.render();
  await fx.settle();
  const panel = panelOf(fx);

  panel.openDigestTab();
  await fx.settle();
  const firstCalls = renderDigestStub.calls.length;
  assert.ok(firstCalls >= 1, '首次进入走了取数');
  assert.ok(panel.readDigestToc().length >= 1, '首次进入已抽出目录');

  /* 切到正文再回汇总：缓存命中，不应再发 renderDigest */
  panel.openLecture(LECTURES[0], false);
  await fx.settle();
  panel.openDigestTab();
  await fx.settle();

  const secondCalls = renderDigestStub.calls.length;
  assert.equal(secondCalls, firstCalls, '二次进入零 RPC（命中面板缓存）');
  assert.ok(panel.readDigestToc().length >= 1, '目录仍在（不重解析也不丢目录）');
  fx.dispose();
});

/* ── C. book ↔ lecture 切换不串文档 ─────────────────────────────────── */
test('UX9-C book↔lecture 切换不串文档：筛选键各自独立', async () => {
  renderDigestStub.calls = [];
  const fx = createPanelFixture({ lectures: LECTURES, api: { renderDigest: renderDigestStub(20, 'l1') } });
  fx.render();
  await fx.settle();
  const panel = panelOf(fx);

  /* 总汇总（book） */
  panel.openDigestTab();
  await fx.settle();
  const bookLayer = digestLayer(fx, 'book');
  assert.ok(bookLayer.props.digest.filterKey.includes('scope'), 'book 筛选键是全量范围');
  assert.ok(!bookLayer.props.digest.filterKey.includes('"lecture"'), 'book 键不带讲次锁定');

  /* 打开一讲 → 本讲汇总（lecture） */
  panel.openLecture(LECTURES[0], false);
  await fx.settle();
  const lectureDocId = fx.docIds()[0];
  fx.emit(lectureDocId, 'ready', { blocks: [], capabilities: ['theme', 'pack', 'jump', 'progress'] });
  await fx.settle();
  panel.showLectureDigest();
  await fx.settle();
  const lectureLayer = digestLayer(fx, 'lecture:l1');
  assert.ok(lectureLayer.props.digest.filterKey.includes('l1'), 'lecture 筛选键锁定当前讲次');

  /* 回到总汇总：不残留 lecture 键 */
  panel.openDigestTab();
  await fx.settle();
  const backLayer = digestLayer(fx, 'book');
  assert.ok(!backLayer.props.digest.filterKey.includes('"lecture":"l1"'), '回到 book 后不串 lecture 文档');

  /* 两次 renderDigest 的筛选参数可区分：book 与 lecture 各一条 */
  const filters = renderDigestStub.calls.map((f) => JSON.stringify(f || {}));
  assert.ok(
    filters.some((f) => f.includes('l1')),
    '存在 lecture 筛选请求',
  );
  assert.ok(
    filters.some((f) => !f.includes('l1')),
    '存在 book 全量筛选请求',
  );
  fx.dispose();
});

/* ── 分片首屏不丢：首片带骨架 + 续片追加，落地后正文非空 ─────────────── */
test('UX9 分片首屏：首片上屏后正文非空，不出现整页留白', async () => {
  const head = '<!doctype html><html><head><meta charset="UTF-8"></head><body><main id="mlp-main">';
  const tail = '</main></body></html>';
  const api = {
    async renderDigest(filter) {
      return {
        mode: 'chunked',
        html: head + digestArticle('l1', 1),
        tail,
        bytes: 0,
        totalBytes: 60 * 1024,
        items: 2,
        lectures: 1,
        chapters: 1,
        mathCount: 0,
        mathErrors: [],
        chunks: 2,
        chunk: 1,
        nextCursor: 'c1',
        scope: 'all',
        filter,
      };
    },
    async renderDigestChunk(cursor) {
      return { html: digestArticle('l1', 2), tail, done: true, nextCursor: null };
    },
  };
  const fx = createPanelFixture({ lectures: LECTURES, api });
  fx.render();
  await fx.settle();
  const panel = panelOf(fx);
  panel.openDigestTab();
  await fx.settle();

  const layer = digestLayer(fx);
  assert.ok(layer, '挂上汇总层');
  assert.equal(layer.props.error || '', '', '分片流程无错误态');
  const src = String(layer.props.src || '');
  assert.ok(src.length > 0 && src.includes('mlp-digest-item'), '首屏/续片正文非空');
  fx.dispose();
});
