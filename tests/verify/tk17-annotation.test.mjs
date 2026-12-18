/* TK-17（D3-#5）：C2 annotation 检查口径核对（verify 侧）。
 * 覆盖发现: D3-#5 / BEPIPE-#9。核验卡: REVIEW-VERIFY TK-17（TK-12 归后续波次，本用例只覆盖 verify 侧）。
 * 要点: rendered 模式回读兼容 `<annotation encoding="application/x-tex">` 备选分支；
 * 有 data-latex 时仍以 data-latex 为准；C2 断言不宣称未检查的能力。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parse } from 'node-html-parser';

import { extractTokens } from '../../src/template/build/normalize.mjs';

test('TK-17: annotation MathML 备选分支可被回读为 math token', () => {
  const html = `<main>
    <span class="katex"><annotation encoding="application/x-tex">x^2+y^2</annotation></span>
  </main>`;
  const tokens = extractTokens(parse(html), 'rendered');
  const math = tokens.filter((t) => t.t === 'math');
  assert.equal(math.length, 1);
  assert.equal(math[0].v, 'x^2+y^2');
});

test('TK-17: data-latex 优先于 annotation 备选', () => {
  const html = `<main>
    <span data-latex="a^2" class="katex"><annotation encoding="application/x-tex">b^2</annotation></span>
  </main>`;
  const tokens = extractTokens(parse(html), 'rendered');
  const math = tokens.filter((t) => t.t === 'math');
  assert.equal(math.length, 1);
  assert.equal(math[0].v, 'a^2');
});
