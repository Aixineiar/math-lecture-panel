/* TK-90（D7-#5 / BEFUNC-#8）：超大 section 二次切分。
 * 核验卡要点: 单片 section 超 8MiB 上限时在题块（article）边界内二次切分；
 * 分片/续读契约不破坏：各片 ≤ 预算、article 顺序与内容不丢、首片保留讲次标题、末片闭合 section。
 * 切片逻辑用小预算复现超限；buildDigestChunks 集成场景按真实 8MiB 阈值构造。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitSectionAtArticles, buildDigestChunks } from '../../src/plugin/math-lecture/index.js';

const DIGEST_FULL_LIMIT = 8 * 1024 * 1024;

const ART = (id, body) =>
  `<article class="mlp-example example mlp-digest-item" id="digest-l1-${id}" data-lecture="l1" data-block="${id}" data-anchor="${id}" data-block-type="example" data-chapter="ch1">\n` +
  `<div class="mlp-example-head example-head"><span class="mlp-ex-title ex-title">例1.${id.slice(-1)}</span></div>\n` +
  `<div class="mlp-example-body example-body">${body}</div>\n</article>\n`;

function makeSection(articleCount, bodyBytes) {
  const filler = '<p>' + 'x'.repeat(bodyBytes) + '</p>';
  const articles = Array.from({ length: articleCount }, (_, i) => ART(`b${i + 1}`, filler));
  return (
    `<section class="mlp-digest-lecture" id="digest-lec-l1" data-lecture="l1">\n` +
    `<h2 class="mlp-digest-lecture-title">第1讲<span class="mlp-accent"> 标题</span><span class="mlp-digest-count"> ${articleCount} 题</span></h2>\n` +
    articles.join('') +
    `</section>\n`
  );
}

test('TK-90: 单 article 超预算时整体保留（原子块不可再分），不抛错', () => {
  const section = makeSection(1, 2000);
  const subs = splitSectionAtArticles(section, 500);
  assert.ok(subs.length >= 1);
  const joined = subs.join('');
  assert.ok(joined.includes('b1'), 'article 整体保留');
  assert.ok(joined.includes('x'.repeat(2000)), 'article 正文完整');
});

test('TK-90: 多 article 的超大 section 在 article 边界二次切分，各片 ≤ 预算', () => {
  const section = makeSection(3, 120);
  const budget = 700;
  const subs = splitSectionAtArticles(section, budget);
  assert.ok(subs.length >= 2, '应切成多片');
  for (const sub of subs) {
    assert.ok(Buffer.byteLength(sub, 'utf8') <= budget, `单片 ${Buffer.byteLength(sub, 'utf8')} 不超预算 ${budget}`);
  }
  assert.ok(subs[0].includes('第1讲'), '首片含讲次标题');
  assert.ok(subs[subs.length - 1].includes('</section>'), '末片闭合 section');
  const joined = subs.join('');
  for (const id of ['b1', 'b2', 'b3']) assert.ok(joined.includes(id), `article ${id} 保留`);
  const order = ['b1', 'b2', 'b3'].map((id) => joined.indexOf(id));
  assert.deepEqual(
    order,
    [...order].sort((a, b) => a - b),
    'article 顺序保持',
  );
});

test('TK-90: buildDigestChunks 对超限 section 二次切分，续片契约不变', () => {
  /* 3 篇各约 2.9MiB：section 总量超 8MiB，单篇仍在限内，触发 article 边界二次切分。 */
  const section = makeSection(3, 2_900_000);
  const built = {
    statsBar: '<section id="digest-stats">stats</section>\n',
    itemHtml: [{ lectureKey: 'l1', html: section, count: 3 }],
  };
  assert.ok(Buffer.byteLength(section, 'utf8') > DIGEST_FULL_LIMIT, '前置：section 超 8MiB');
  const chunks = buildDigestChunks(built, 0);
  assert.ok(chunks.length >= 2, '超限 section 应产生多片');
  for (const c of chunks) {
    assert.ok(Buffer.byteLength(c, 'utf8') <= DIGEST_FULL_LIMIT, `续片 ${Buffer.byteLength(c, 'utf8')} 不超 8MiB`);
  }
  const joined = chunks.join('');
  for (const id of ['b1', 'b2', 'b3']) assert.ok(joined.includes(id), `article ${id} 保留`);
  assert.ok(chunks[0].includes('digest-stats'), '首片含统计条');
  assert.ok(chunks[chunks.length - 1].includes('</section>'), '末片闭合 section');
});

test('TK-90 回归: 常规规模 section 不触发二次切分，仍按 section 边界分片', () => {
  const section = makeSection(2, 20);
  const built = {
    statsBar: '<section id="digest-stats">stats</section>\n',
    itemHtml: [{ lectureKey: 'l1', html: section, count: 2 }],
  };
  const chunks = buildDigestChunks(built, 0);
  assert.equal(chunks.length, 1, '未超限应单返回一片');
  assert.ok(chunks[0].includes('b1') && chunks[0].includes('b2'));
});

/* ── TK-178（D12-#9，前置 TK-78）：拼接结果结构合法 + 讲次 id 唯一。
 *    缺陷机制：中间片只有开标签没有 </section>，续片又重复带 id 的 openTag，
 *    拼好的文档里 section 逐层嵌套、id="digest-lec-lN" 重复出现。 ── */

/* 扫描 section 标签序列，返回最大嵌套深度与开/闭标签计数。 */
function sectionShape(html) {
  let depth = 0;
  let maxDepth = 0;
  let open = 0;
  let close = 0;
  for (const m of html.matchAll(/<(\/?)section\b[^>]*>/g)) {
    if (m[1]) {
      close += 1;
      depth -= 1;
    } else {
      open += 1;
      depth += 1;
      maxDepth = Math.max(maxDepth, depth);
    }
  }
  return { maxDepth, open, close, endDepth: depth };
}

function countId(html, id) {
  return [...html.matchAll(new RegExp(`id="${id}"`, 'g'))].length;
}

test('TK-178: 小预算切分拼接后 section 不嵌套、开闭配平', () => {
  const section = makeSection(3, 120);
  const joined = splitSectionAtArticles(section, 700).join('');
  const shape = sectionShape(joined);
  assert.ok(shape.maxDepth <= 1, `section 不得嵌套，实际最大深度 ${shape.maxDepth}`);
  assert.equal(shape.open, shape.close, `section 开闭应配平：${shape.open} 开 / ${shape.close} 闭`);
  assert.equal(shape.endDepth, 0, '拼接结束时不应有未闭合 section');
});

test('TK-178: 小预算切分拼接后 digest-lec-lN id 唯一，续片保留样式上下文', () => {
  const section = makeSection(3, 120);
  const subs = splitSectionAtArticles(section, 700);
  assert.ok(subs.length >= 2, '前置：应切成多片');
  const joined = subs.join('');
  assert.equal(countId(joined, 'digest-lec-l1'), 1, '讲次锚点 id 应只出现一次');
  for (const sub of subs) {
    assert.match(sub, /class="mlp-digest-lecture"/, '每片保留讲次 class（样式上下文不丢）');
    assert.match(sub, /data-lecture="l1"/, '每片保留讲次归属');
    assert.match(sub, /<\/section>\s*$/, '每片自身闭合 section');
  }
});

test('TK-178: buildDigestChunks 超限切分拼接后结构合法、讲次 id 唯一', () => {
  const section = makeSection(3, 2_900_000);
  const built = {
    statsBar: '<section id="digest-stats">stats</section>\n',
    itemHtml: [{ lectureKey: 'l1', html: section, count: 3 }],
  };
  const joined = buildDigestChunks(built, 0).join('');
  const shape = sectionShape(joined);
  assert.ok(shape.maxDepth <= 1, `section 不得嵌套，实际最大深度 ${shape.maxDepth}`);
  assert.equal(shape.open, shape.close, 'section 开闭应配平');
  assert.equal(shape.endDepth, 0, '拼接结束时不应有未闭合 section');
  assert.equal(countId(joined, 'digest-lec-l1'), 1, '讲次锚点 id 应只出现一次');
  assert.equal(countId(joined, 'digest-stats'), 1, '统计条 id 应只出现一次');
});
