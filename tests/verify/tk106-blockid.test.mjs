/* TK-106 / TK-111（D12-#2）：C5 补 blockId 存在性/分组一致性断言。
 * 覆盖发现: D12-#2 / BEPIPE-#19。核验卡: REVIEW-VERIFY TK-106、TK-111。
 * 契约: 一个占位块可承载同组多个图号（blockId 一对多为设计）；
 * 拦截项: blockId 缺失、指向不存在块、同一图号重复登记、图号与所属块清单不符。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { runVerify } from '../../src/template/verify/verify.mjs';

const ORIG = '<main><p>见图3-6 与图3-7。</p></main>';
const BUILT = `<main>
  <figure class="mlp-figure" data-block-id="l3-fig-001" data-block-type="figure-placeholder" data-fig="图3-6"><div class="mlp-fig-frame"></div></figure>
  <figure class="mlp-figure" data-block-id="l3-fig-002" data-block-type="figure-placeholder" data-fig="图3-7"><div class="mlp-fig-frame"></div></figure>
</main>`;

const MANIFEST = {
  blocks: [
    {
      id: 'l3-fig-001',
      type: 'figure-placeholder',
      parent: null,
      order: 0,
      anchor: 'l3-fig-001',
      data: { figures: ['图3-6'] },
    },
    {
      id: 'l3-fig-002',
      type: 'figure-placeholder',
      parent: null,
      order: 1,
      anchor: 'l3-fig-002',
      data: { figures: ['图3-7'] },
    },
  ],
};

function verify(missing) {
  return runVerify({ origHtml: ORIG, builtHtml: BUILT, manifest: MANIFEST, missing, label: 'tk106' });
}

test('TK-106/111: blockId 缺失（空串）被 C5 检出', () => {
  const missing = {
    figures: [
      { lecture: 'l3', figure: '图3-6', blockId: '', context: 'x' },
      { lecture: 'l3', figure: '图3-7', blockId: 'l3-fig-002', context: 'x' },
    ],
  };
  const report = verify(missing);
  const c5 = report.checks.find((c) => c.id === 'C5');
  assert.equal(c5.pass, false);
  assert.ok(c5.detail.missingBlockId.includes('图3-6'));
});

test('TK-106/111: blockId 不在 manifest（未知块）被 C5 检出', () => {
  const missing = {
    figures: [
      { lecture: 'l3', figure: '图3-6', blockId: 'l3-fig-001', context: 'x' },
      { lecture: 'l3', figure: '图3-7', blockId: 'l3-not-exist', context: 'x' },
    ],
  };
  const report = verify(missing);
  const c5 = report.checks.find((c) => c.id === 'C5');
  assert.equal(c5.pass, false);
  assert.ok(c5.detail.unknownBlockId.includes('l3-not-exist'));
});

test('TK-106/111: 同一图号重复登记被 C5 检出', () => {
  const missing = {
    figures: [
      { lecture: 'l3', figure: '图3-6', blockId: 'l3-fig-001', context: 'x' },
      { lecture: 'l3', figure: '图3-6', blockId: 'l3-fig-002', context: 'y' },
    ],
  };
  const report = verify(missing);
  const c5 = report.checks.find((c) => c.id === 'C5');
  assert.equal(c5.pass, false);
  assert.ok(c5.detail.duplicateFigures.includes('图3-6'));
});

test('TK-106/111: 合法分组（一个占位块承载同组图号）C5 通过', () => {
  const manifest = {
    blocks: [
      {
        id: 'l3-fig-001',
        type: 'figure-placeholder',
        parent: null,
        order: 0,
        anchor: 'l3-fig-001',
        data: { figures: ['图3-6', '图3-7'] },
      },
    ],
  };
  const built = `<main><figure class="mlp-figure" data-block-id="l3-fig-001" data-block-type="figure-placeholder" data-fig="图3-6 图3-7"><div class="mlp-fig-frame"></div></figure></main>`;
  const missing = {
    figures: [
      { lecture: 'l3', figure: '图3-6', blockId: 'l3-fig-001', context: 'x' },
      { lecture: 'l3', figure: '图3-7', blockId: 'l3-fig-001', context: 'y' },
    ],
  };
  const report = runVerify({ origHtml: ORIG, builtHtml: built, manifest, missing, label: 'tk106' });
  const c5 = report.checks.find((c) => c.id === 'C5');
  assert.equal(c5.pass, true);
});
