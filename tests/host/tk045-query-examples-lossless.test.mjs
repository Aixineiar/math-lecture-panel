/* TK-45（A-N-1）：`query.examples` / `listExamples` 的无损性。
 *
 * 缺陷：`query.mjs:144` 无条件写 `solutionAnchor`，400 条例题里 382 条该字段无值 →
 * 输出带 382 个 undefined，工具面按「非无损 JSON」整份拒收（`math_lecture_examples` 必失败）。
 * 修法：有值才落键（与 `src/shared/nx-row.mjs:68` 的空值约定同口径）。
 *
 * 本用例锁三件事：
 *   ① output 里 undefined 值为 0，且 JSON.stringify→parse 往返后键数与值逐项不变；
 *   ② 有值的例题保留该键、无值的不落键（不是用空串占位）；
 *   ③ ST-55（W22）：返回面只有 items/total 单份，examples/count 两个同值副本已删。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { listExamples } from '../../src/plugin/math-lecture/lib/query.mjs';
import { makeFixture, cleanFixture, uniqueFixtureRoot } from './query-fixture.mjs';

function countUndefined(value) {
  let count = 0;
  const walk = (v) => {
    if (v === undefined) count += 1;
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') for (const key of Object.keys(v)) walk(v[key]);
  };
  walk(value);
  return count;
}

function countKeys(value) {
  if (Array.isArray(value)) return value.reduce((sum, item) => sum + countKeys(item), 0);
  if (value && typeof value === 'object')
    return Object.keys(value).length + Object.values(value).reduce((sum, item) => sum + countKeys(item), 0);
  return 0;
}

test('TK-45 listExamples 输出无损：undefined 值 0、JSON 往返键数与值不变', (t) => {
  const root = uniqueFixtureRoot('tk045-lossless-');
  t.after(() => cleanFixture(root));
  const store = makeFixture(root, [
    {
      number: 1,
      key: 'l1',
      title: '讲1',
      chapterId: 'ch1',
      examples: [
        /* 只有这一条带 solutionAnchor；其余无值，修前会写成 undefined。 */
        { id: 'ex1', anchor: 'ex1', label: '例1.1', title: '例1.1', solutionAnchor: 'sa-l1-ex1' },
        { id: 'ex2', anchor: 'ex2', label: '例1.2', title: '例1.2' },
        { id: 'ex3', anchor: 'ex3', label: '例1.3', title: '例1.3' },
      ],
    },
    {
      number: 2,
      key: 'l2',
      title: '讲2',
      chapterId: 'ch1',
      examples: [
        { id: 'ex1', anchor: 'ex1', label: '例2.1', title: '例2.1' },
        { id: 'ex2', anchor: 'ex2', label: '例2.2', title: '例2.2' },
        { id: 'ex3', anchor: 'ex3', label: '例2.3', title: '例2.3' },
      ],
    },
  ]);

  const out = listExamples(store, {});
  assert.deepEqual(Object.keys(out).sort(), ['items', 'total'], 'ST-55：返回面只有 items/total 单份');
  assert.equal('examples' in out, false, 'ST-55：examples 同值副本已删');
  assert.equal('count' in out, false, 'ST-55：count 同值副本已删');
  assert.equal(out.total, 6);
  assert.equal(out.items.length, 6);

  assert.equal(countUndefined(out), 0, '输出不得含 undefined 值（工具面据此判无损）');

  /* JSON 往返：undefined 会在 stringify 时整键消失，因此键数与内容必须逐项相等。 */
  const roundtrip = JSON.parse(JSON.stringify(out));
  assert.equal(countKeys(roundtrip), countKeys(out), '往返后键数不变');
  assert.deepEqual(roundtrip, out, '往返后逐字段相等（有 undefined 时 deepEqual 会红）');

  const withAnchor = out.items.find((item) => item.blockId === 'l1-ex1');
  assert.equal(withAnchor.solutionAnchor, 'sa-l1-ex1', '有值的例题保留 solutionAnchor');
  const withoutAnchor = out.items.find((item) => item.blockId === 'l1-ex2');
  assert.equal('solutionAnchor' in withoutAnchor, false, '无值的例题不落键（不用空串占位）');

  /* 难度筛选走已实现的过滤器（TK-45 ④ 的 description 对齐口径）。 */
  const easy = listExamples(store, { difficulty: 'easy' });
  assert.equal(easy.total, 6, '夹具全为 easy');
  const none = listExamples(store, { difficulty: 'hard' });
  assert.equal(none.items.length, 0, '难度筛选生效');
});
