/* TK-105 / TK-110（D12-#1）：verify 位置比对归一化对齐；图号区分内嵌/独立。
 * 覆盖发现: D12-#1 / BEPIPE-#16。核验卡: REVIEW-VERIFY TK-105、TK-110。
 * 要点: ① 原件已内嵌 <img> 的图号不计入缺图/占位框断言；② 位置比对按序列对齐，
 * 单处插入/删除不把后续全部 token 错位报错。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parse } from 'node-html-parser';

import { classifyFigures, runVerify } from '../../src/template/verify/verify.mjs';
import { diffTokens, extractTokens } from '../../src/template/build/normalize.mjs';

const ORIG = `
<main>
  <p>见图3-5，本图已内嵌。</p>
  <img alt="图3-5" src="fig/3-5.png">
  <p>另有图3-6 尚未补入。</p>
</main>`;

const BUILT = `
<main>
  <p>见图3-5，本图已内嵌。</p>
  <figure class="mlp-figure" data-block-id="l3-fig-002" data-block-type="figure-placeholder" data-fig="图3-6">
    <div class="mlp-fig-frame"><span class="mlp-fig-id">图3-6</span></div>
  </figure>
  <p>另有图3-6 尚未补入。</p>
</main>`;

const MANIFEST = {
  blocks: [
    { id: 'l3-fig-002', type: 'figure-placeholder', parent: null, order: 1, anchor: 'l3-fig-002', title: '图3-6' },
  ],
};

const MISSING = {
  figures: [{ lecture: 'l3', figure: '图3-6', blockId: 'l3-fig-002', context: '另有图3-6 尚未补入' }],
};

test('TK-105/110: 内嵌 img 图号不进缺图集合，缺图断言只覆盖独立占位框', () => {
  const origMain = parse(ORIG).querySelector('main');
  const cls = classifyFigures(origMain);
  assert.ok(cls.all.has('图3-5'));
  assert.ok(cls.all.has('图3-6'));
  assert.ok(cls.embedded.has('图3-5'), '图3-5 已内嵌');
  assert.ok(!cls.embedded.has('图3-6'), '图3-6 未内嵌');
  assert.ok(!cls.missing.has('图3-5'), '内嵌图号不得判为缺图');
  assert.ok(cls.missing.has('图3-6'));

  const report = runVerify({ origHtml: ORIG, builtHtml: BUILT, manifest: MANIFEST, missing: MISSING, label: 'tk105' });
  const c4 = report.checks.find((c) => c.id === 'C4');
  const c5 = report.checks.find((c) => c.id === 'C5');
  assert.equal(c4.pass, true, 'C4 仅对缺图图号要求占位框');
  assert.equal(c5.pass, true, 'C5 仅对缺图图号要求进清单');
});

test('TK-105/110: 序列对齐后单处插入不引发后续级联错位', () => {
  const src = parse(`<main><p>苹果</p><p>香蕉 樱桃</p></main>`);
  const a = extractTokens(src, 'source');
  const rebuilt = parse(`<main><p>苹果</p><p>插入项</p><p>香蕉 樱桃</p></main>`);
  const b = extractTokens(rebuilt, 'rendered');
  const diffs = diffTokens(a, b);
  // 对齐后只应报告插入项，后续「香蕉 樱桃」不得被错位判为差异。
  const rebuiltVals = diffs.map((d) => d.rebuilt && d.rebuilt.v);
  assert.deepEqual(rebuiltVals.filter(Boolean), ['插入项']);
});
