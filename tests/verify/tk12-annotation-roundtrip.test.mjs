/* TK-12（统筹裁决闭环，BEPIPE-#6）：annotation 往返回归用例。
 * 覆盖裁决: 报告 BEPIPE-#6 为真相源，落点 normalize.mjs；host 无独立 annotation 链路（be-e 已核实）。
 * 要点: 注入 annotation 条目→回读 math token 与写入一致；非法/空 annotation 受控处理，不产 math token、不泄漏正文；
 *       data-latex 主路径优先；source 定界符 ↔ rendered annotation 往返序列一致。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parse } from 'node-html-parser';

import { extractTokens, diffTokens } from '../../src/template/build/normalize.mjs';

test('TK-12: annotation x-tex 注入后回读与写入一致（往返）', () => {
  const latex = '\\frac{a}{b}+c_{1}';
  const html = `<main><span class="katex"><annotation encoding="application/x-tex">${latex}</annotation></span></main>`;
  const tokens = extractTokens(parse(html), 'rendered');
  const math = tokens.filter((t) => t.t === 'math');
  assert.equal(math.length, 1);
  assert.equal(math[0].v, latex, '回读 LaTeX 须与写入逐字一致');
  assert.equal(math[0].d, false, 'annotation 回读按行内公式记');
});

test('TK-12: 空/空白 annotation 受控处理，不产 math token 也不泄漏文本', () => {
  const html = `<main><p>前置文字</p>
    <span class="katex"><annotation encoding="application/x-tex">   </annotation></span>
  </main>`;
  const tokens = extractTokens(parse(html), 'rendered');
  assert.equal(
    tokens.some((t) => t.t === 'math'),
    false,
    '空 annotation 不得产出 math token',
  );
  assert.equal(
    tokens.some((t) => t.t === 'text' && /^\s*$/.test(t.v)),
    false,
    '空白文本不得泄漏为 text token',
  );
  assert.ok(
    tokens.some((t) => t.t === 'text' && t.v === '前置文字'),
    '其余正文序列保持完整',
  );
});

test('TK-12: 非法编码 annotation 作为元数据跳过，文本不进入序列', () => {
  const html = `<main><span class="katex"><annotation encoding="application/json">不应进入序列的元数据</annotation></span></main>`;
  const tokens = extractTokens(parse(html), 'rendered');
  assert.deepEqual(tokens, [], '非 tex 编码 annotation 文本不得泄漏进正文序列');
});

test('TK-12: data-latex 主路径优先于 annotation 备选', () => {
  const html = `<main><span data-latex="a^2" class="katex"><annotation encoding="application/x-tex">b^2</annotation></span></main>`;
  const tokens = extractTokens(parse(html), 'rendered');
  const math = tokens.filter((t) => t.t === 'math');
  assert.equal(math.length, 1);
  assert.equal(math[0].v, 'a^2');
});

test('TK-12: source 定界符与 rendered annotation 往返序列无差异', () => {
  const sourceHtml = `<main><p>正文 $x^2+y^2$ 结束</p></main>`;
  const renderedHtml = `<main><p>正文 <span class="katex"><annotation encoding="application/x-tex">x^2+y^2</annotation></span> 结束</p></main>`;
  const sourceTokens = extractTokens(parse(sourceHtml), 'source');
  const renderedTokens = extractTokens(parse(renderedHtml), 'rendered');
  assert.deepEqual(diffTokens(sourceTokens, renderedTokens), [], '往返规范化序列须一致');
});
