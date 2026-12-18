/* NX-02 验收③④：九题夹具经 digest 同管线渲染——锚点唯一、公式零报错、toc 与 items 一致、
 * 缺失块进 warnings；集合文档与全量汇总共享同一份 32MiB 缓存预算与同一条淘汰序。
 * 规格：21-nx-ops-spec §2.4（output.toc/warnings/not-found）、§5.2 NX-02 第③④条。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { tmpRoot, seedProject, makeService, dispatch, NINE_ITEMS } from './nx02-fixture.mjs';
import { DigestCache, renderDigestDocument, renderCollectionDocument } from '../../src/plugin/math-lecture/index.js';

function anchorsOf(html) {
  return [...html.matchAll(/id="(digest-[^"]+)"/g)].map((match) => match[1]);
}

/* 题目锚点（digest-<lecture>-<blockId>）与 section/统计条锚点（digest-lec-<key>、digest-stats）分开看。 */
function itemAnchorsOf(html) {
  return anchorsOf(html).filter((id) => /^digest-l[0-9]+-l[0-9]+-/.test(id));
}

function tocRows(toc) {
  return toc.flatMap((lecture) =>
    lecture.items.map((item) => ({
      lecture: lecture.lecture,
      lectureNumber: lecture.lectureNumber,
      lectureTitle: lecture.lectureTitle,
      chapterId: lecture.chapterId,
      chapterTitle: lecture.chapterTitle,
      ...item,
    })),
  );
}

function countingStore(inner) {
  const reads = new Map();
  return {
    reads,
    readIndex: () => inner.readIndex(),
    readManifest: (key) => inner.readManifest(key),
    readSidecar: (kind) => inner.readSidecar(kind),
    readContent(key) {
      reads.set(key, (reads.get(key) || 0) + 1);
      return inner.readContent(key);
    },
  };
}

test('NX-02③ 九题集合：同管线渲染、锚点唯一、公式零报错、toc 与 items 一致', async (t) => {
  const root = seedProject(tmpRoot(t));
  const service = makeService(root);
  const cache = service.digestCache;

  const rendered = await dispatch(service, 'digest.renderCollection', { items: NINE_ITEMS, title: '上周新增错题' });
  assert.equal(rendered.ok, true, JSON.stringify(rendered.error));
  const data = rendered.data;
  assert.equal(data.items, 9, '九题全部渲染');
  assert.equal(data.lectures, 3, '覆盖三讲');
  assert.equal(data.chapters, 1, '覆盖一章');
  assert.equal(data.mathErrors, 0, '公式零报错');
  assert.ok(data.mathCount >= 9, `每题都有预渲染公式，实为 ${data.mathCount}`);
  assert.equal(data.mode, 'full', '小文档整篇返回');
  assert.deepEqual(data.warnings, [], '没有缺失块时 warnings 为空');

  /* 锚点唯一：每题一个 digest-<lecture>-<blockId>，正文里各出现一次。 */
  const anchors = itemAnchorsOf(data.html);
  assert.equal(anchors.length, 9, '九题九个锚点');
  assert.equal(new Set(anchors).size, 9, '锚点唯一，不重复');
  assert.deepEqual(
    anchors.sort(),
    NINE_ITEMS.map((item) => `digest-${item.lecture}-${item.blockId}`).sort(),
    '锚点 id 取 digest-<lecture>-<blockId>（与条目 id 无关）',
  );
  for (const id of anchors) {
    assert.equal(data.html.split(`id="${id}"`).length - 1, 1, `锚点 ${id} 只定义一次`);
  }

  /* toc 与 items 一致：数量、锚点、层级元信息都对齐。 */
  assert.equal(data.toc.length, 3, 'toc 按讲次分行（三讲）');
  const rows = tocRows(data.toc);
  assert.equal(rows.length, data.items, 'toc 行数＝渲染题数（toc 与 items 一致）');
  assert.deepEqual(rows.map((row) => row.id).sort(), [...anchors].sort(), 'toc 的 id 就是正文锚点，点行必能定位');
  for (const row of rows) {
    assert.match(row.lecture, /^l[0-9]+$/);
    assert.equal(typeof row.lectureNumber, 'number');
    assert.ok(row.lectureTitle.length > 0);
    assert.equal(row.chapterId, 'c1');
    assert.equal(row.chapterTitle, '第一章 极限与连续', '章名取 index.chapters 单源');
    assert.ok(row.label.length > 0, 'toc 行带例题标签');
    assert.equal(row.blockId, row.id.replace(`digest-${row.lecture}-`, ''), 'toc 行 blockId 与锚点同源');
  }
  const perLecture = data.toc.map((lecture) => `${lecture.lecture}:${lecture.items.length}`);
  assert.deepEqual(perLecture, ['l1:3', 'l2:3', 'l3:3'], '三讲各三题');

  /* 统计条与正文一致：文档里出现题数统计，不是只回字段。 */
  assert.match(data.html, /<section class="mlp-digest-stats mlp-card card" id="digest-stats">/);
  assert.ok(data.totalBytes >= data.bytes, 'totalBytes 为整篇字节，bytes 为首片字节');
});

test('NX-02③ 缺失块跳过并进 warnings；全部缺失回 not-found', async (t) => {
  const root = seedProject(tmpRoot(t), {
    /* l2 只留两题：选择集里的 l2-ex-3 在内容源中不存在。 */
    blocks_l2: [
      { id: 'l2-ex-1', type: 'example', label: '例2.1', bodyHtml: '<p>求 $x$。</p>', data: { difficulty: 'easy' } },
      {
        id: 'l2-ex-2',
        type: 'example',
        label: '例2.2',
        bodyHtml: '<p>求 $x^{2}$。</p>',
        data: { difficulty: 'medium' },
      },
    ],
  });
  const service = makeService(root);

  const partial = await dispatch(service, 'digest.renderCollection', { items: NINE_ITEMS });
  assert.equal(partial.ok, true, JSON.stringify(partial.error));
  assert.equal(partial.data.items, 8, '缺失块跳过，其余八题照常渲染');
  assert.equal(partial.data.warnings.length, 1, '缺失块进 warnings');
  assert.deepEqual(partial.data.warnings[0], {
    lecture: 'l2',
    blockId: 'l2-ex-3',
    reason: 'block-not-found',
  });
  assert.equal(tocRows(partial.data.toc).length, 8, 'toc 与 items 同步少一行');

  /* 重复选择集判重：同块给两次只渲染一次。 */
  const duplicated = await dispatch(service, 'digest.renderCollection', {
    items: [NINE_ITEMS[0], NINE_ITEMS[0], NINE_ITEMS[1]],
  });
  assert.equal(duplicated.data.items, 2, '选择集内重复条目判重');

  /* 讲次不存在 / 全部块缺失：回 not-found（§2.4）。 */
  const missingLecture = await dispatch(service, 'digest.renderCollection', {
    items: [{ lecture: 'l9', blockId: 'l9-ex-1' }],
  });
  assert.equal(missingLecture.ok, false);
  assert.equal(missingLecture.error.reason, 'not-found');
  assert.equal(missingLecture.error.code, 'math-lecture/not-found');

  const missingBlock = await dispatch(service, 'digest.renderCollection', {
    items: [{ lecture: 'l1', blockId: 'l1-ex-9' }],
  });
  assert.equal(missingBlock.ok, false);
  assert.equal(missingBlock.error.reason, 'not-found');
  assert.deepEqual(
    missingBlock.error.details.warnings.map((warning) => warning.reason),
    ['block-not-found'],
    'not-found 时把逐块原因带在 details 里',
  );

  const emptyItems = await dispatch(service, 'digest.renderCollection', { items: [] });
  assert.equal(emptyItems.ok, false);
  assert.equal(emptyItems.error.reason, 'bad-request', '选择集至少 1 项');
});

test('NX-02④ 集合文档与全量汇总共享 32MiB 缓存预算与同一条淘汰序', async (t) => {
  const root = seedProject(tmpRoot(t));
  const service = makeService(root);
  const cache = new DigestCache();
  assert.equal(cache.budgetBytes, 32 * 1024 * 1024, '预算单源 32MiB');

  const digest = await renderDigestDocument(service.store, { scope: 'all' }, cache);
  const collection = await renderCollectionDocument(service.store, NINE_ITEMS, '九题', cache);
  const tokens = [...cache.map.keys()];
  assert.equal(cache.size, 2, '两份文档进同一份缓存');
  assert.ok(tokens.includes(digest.token), '全量汇总的 token 在共享缓存里');
  assert.equal(tokens.length, 2, '同一实例里只有这两个 token');
  assert.ok(
    cache.residentBytes <= cache.budgetBytes,
    `总驻留 ${cache.residentBytes} 不得超过共享预算 ${cache.budgetBytes}`,
  );
  assert.equal(
    cache.residentBytes,
    cache.get(digest.token).residentBytes + cache.get(tokens.find((token) => token !== digest.token)).residentBytes,
    '驻留量是两份文档之和：预算真的共享，不是各算一份',
  );

  /* 命中：第二次渲染同一集合不再重建（取数照旧、渲染与缓存写入不重复）。 */
  const counting = countingStore(service.store);
  const hitCache = new DigestCache();
  const originalSet = hitCache.set.bind(hitCache);
  let cacheWrites = 0;
  hitCache.set = (token, entry) => {
    cacheWrites += 1;
    return originalSet(token, entry);
  };
  const first = await renderCollectionDocument(counting, NINE_ITEMS, '九题', hitCache, new Map());
  assert.ok(counting.reads.size >= 3, '首次渲染读三讲内容');
  const readsAfterCold = [...counting.reads.values()].reduce((sum, count) => sum + count, 0);
  assert.equal(cacheWrites, 1, '冷构建写一次缓存');
  const second = await renderCollectionDocument(counting, NINE_ITEMS, '九题', hitCache, new Map());
  assert.equal(cacheWrites, 1, '第二次命中缓存，不再写新条目（不重复渲染）');
  assert.equal(hitCache.size, 1, '同一 token 只留一条');
  assert.equal(first.html, second.html, '命中返回同一文档');
  assert.equal(
    [...counting.reads.values()].reduce((sum, count) => sum + count, 0),
    readsAfterCold * 2,
    '命中路径只做选择集取数（每讲一次），不重复渲染',
  );
  assert.equal(first.mode, 'full');

  /* 共享淘汰：预算只够一份时，后渲染的那份留下，前一份被同一条 LRU 淘汰。 */
  const collectionToken = tokens.find((token) => token !== digest.token);
  const tightBudget = Math.min(cache.get(digest.token).residentBytes, cache.get(collectionToken).residentBytes) + 1024;
  const tight = new DigestCache(tightBudget);
  const tightDigest = await renderDigestDocument(service.store, { scope: 'all' }, tight);
  await renderCollectionDocument(service.store, NINE_ITEMS, '九题', tight);
  const tightTokens = [...tight.map.keys()];
  assert.equal(tight.size, 1, '预算只够一份时缓存只留一条');
  assert.equal(tightTokens.includes(tightDigest.token), false, '先写入的全量汇总被淘汰');
  assert.ok(
    tightTokens.length === 1 && tightTokens[0] !== tightDigest.token,
    '保留的是后写入的集合文档（本轮写入保护）',
  );
  assert.ok(tight.residentBytes <= tightBudget, '淘汰后驻留回到预算内');

  /* 单份仍超预算：两份都拒缓存（同一道兜底判据）。 */
  const tiny = new DigestCache(1024);
  await renderDigestDocument(service.store, { scope: 'all' }, tiny);
  await renderCollectionDocument(service.store, NINE_ITEMS, '九题', tiny);
  assert.equal(tiny.size, 0, '单份超预算时集合文档与全量汇总同样拒缓存');
});

test('NX-02③ 集合文档与全量汇总共用同一渲染管线（锚点/样式/公式口径一致）', async (t) => {
  const root = seedProject(tmpRoot(t));
  const service = makeService(root);
  const cache = new DigestCache();
  const digest = await renderDigestDocument(service.store, { scope: 'all' }, cache);
  const collection = await renderCollectionDocument(service.store, NINE_ITEMS, '九题', cache);

  const digestDoc = digest.response.html;
  const collectionDoc = collection.html;
  /* 同一套 chrome 骨架与样式子集：两处都内联 dual.css 与 KaTeX 子集，不含外部 URL。 */
  for (const doc of [digestDoc, collectionDoc]) {
    assert.match(doc, /data-mlp-packs="lecture-paper host"/);
    assert.match(doc, /<style>\n[\s\S]*mlp-digest-lecture/);
    assert.doesNotMatch(doc, /https?:\/\/(?!www\.w3\.org)/, '自包含文档不引外部资源');
  }
  /* 锚点口径一致：全量汇总与集合文档都用 digest-<lecture>-<blockId>。 */
  const digestAnchors = itemAnchorsOf(digestDoc);
  const collectionAnchors = itemAnchorsOf(collectionDoc);
  assert.deepEqual(collectionAnchors.sort(), digestAnchors.slice(0, 9).sort());
  /* digest.render 的既有 wire 里 mathErrors 是错误明细数组（§2.4 新操作按条数给整数，既有 wire 不动）。 */
  assert.deepEqual(digest.response.mathErrors, [], '全量汇总同样零公式报错');
  assert.equal(collection.mathErrors, 0, '集合文档按 §2.4 给错误条数');
});
