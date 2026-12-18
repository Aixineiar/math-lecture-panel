/* 覆盖 TK-13（D6-#11）跨讲全文检索平行 RPC + 索引 + 块级定位
 * 核验卡要点: 覆盖正文/注释/答案；块级定位；不破坏既有例题定位 locate/listExamples；
 * 索引失效口径明确；检索用例入测试骨架。范围外: 结果分组 UI（TK-126/N2，6b）与客户端接线。
 * RPC 契约（RESERVE §4）: searchFulltext(text, {lecture, type, limit})，
 * 命中 {lecture, blockId, anchor, label, snippet, score}。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { locate, listExamples, searchFulltext } from '../../src/plugin/math-lecture/lib/query.mjs';
import { makeFixture, cleanFixture, uniqueFixtureRoot } from './query-fixture.mjs';

function fixture(root) {
  return makeFixture(root, [
    {
      number: 1,
      key: 'l1',
      title: '函数极限与连续',
      chapterId: 'ch1',
      examples: [{ id: 'ex1-1', label: '例1.1', title: '例1.1', bodyHtml: '<p>利用泰勒公式展开求极限。</p>' }],
      notes: [{ id: 'note1', title: '方法注', html: '洛必达法则适用于 0/0 或 ∞/∞ 型未定式。' }],
      answers: [],
    },
    {
      number: 2,
      key: 'l2',
      title: '数列极限',
      chapterId: 'ch1',
      examples: [{ id: 'ex2-1', label: '例2.1', title: '例2.1', bodyHtml: '<p>单调有界准则例题。</p>' }],
      notes: [],
      answers: [{ id: 'ans1', parent: 'l2-ex2-1', title: '解析', html: '罗尔定理是微分中值定理的基础结论。' }],
    },
  ]);
}

test('TK-13: 正文/注释/答案均可跨讲命中，块级定位字段齐全', () => {
  const root = uniqueFixtureRoot('tk013-fulltext');
  cleanFixture(root);
  try {
    const store = fixture(root);

    const exHit = searchFulltext(store, '泰勒公式');
    assert.equal(exHit.total, 1);
    const h = exHit.hits[0];
    assert.equal(h.lecture, 'l1');
    assert.ok(!('lectureKey' in h), '旧字段 lectureKey 已移除（TK-81）');
    assert.equal(h.lectureNumber, 1);
    assert.equal(h.blockId, 'l1-ex1-1');
    assert.equal(h.anchor, 'ex1-1');
    assert.equal(h.kind, 'example');
    assert.ok(h.snippet && h.snippet.length > 0, '片段非空');
    assert.ok(typeof h.score === 'number');

    const noteHit = searchFulltext(store, '洛必达');
    assert.equal(noteHit.total, 1);
    assert.equal(noteHit.hits[0].kind, 'note');
    assert.equal(noteHit.hits[0].blockId, 'l1-note1');

    const ansHit = searchFulltext(store, '罗尔定理');
    assert.equal(ansHit.total, 1);
    assert.equal(ansHit.hits[0].kind, 'answer');
    assert.equal(ansHit.hits[0].lectureNumber, 2);
    assert.equal(ansHit.hits[0].blockId, 'l2-ans1');
  } finally {
    cleanFixture(root);
  }
});

test('TK-13: lecture/type 过滤生效；空查询与未命中返回空集不抛错', () => {
  const root = uniqueFixtureRoot('tk013-filter');
  cleanFixture(root);
  try {
    const store = fixture(root);
    const inL1 = searchFulltext(store, '中值定理', { lecture: 'l1' });
    assert.equal(inL1.total, 0, 'l1 不含答案中的罗尔定理');

    const ansType = searchFulltext(store, '定理', { type: 'answer' });
    assert.equal(ansType.total, 1);
    assert.equal(ansType.hits[0].kind, 'answer');

    assert.equal(searchFulltext(store, '').total, 0);
    assert.equal(searchFulltext(store, '').hits.length, 0);
    assert.equal(searchFulltext(store, '不存在的生僻词组合').total, 0);
  } finally {
    cleanFixture(root);
  }
});

test('TK-13: 既有例题定位 locate/listExamples 行为不回归', () => {
  const root = uniqueFixtureRoot('tk013-regress');
  cleanFixture(root);
  try {
    const store = fixture(root);
    const loc = locate(store, '例1.1');
    assert.equal(loc.candidates.length, 1);
    assert.equal(loc.candidates[0].blockId, 'l1-ex1-1');
    assert.ok(!('lectureKey' in loc.candidates[0]), 'locate 旧字段 lectureKey 已移除（TK-81）');
    const all = listExamples(store, {});
    assert.equal(all.total, 2);
    // W19 ST-50：locate 只保留单份 candidates，附 count/total（原 hits/items 两份副本已删）
    assert.equal(loc.count, loc.candidates.length);
    assert.equal(loc.total, loc.candidates.length);
    assert.equal('hits' in loc, false, '不再重复写 hits 副本');
    assert.equal('items' in loc, false, '不再重复写 items 副本');
  } finally {
    cleanFixture(root);
  }
});
