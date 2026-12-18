/* UX-2：汇总文档渲染断言——每道题头部带 [data-mlp-open] 显式回跳入口。
 *
 * 与桥行为测试（tests/bridge/ux2-digest-click.test.mjs）配套：桥只认这个入口回报 digest-open；
 * 本测试钉住文档侧确实把入口渲染出来，且文案 / aria-label / 自身锚点齐全，样式随 HEAD_EXTRA 内嵌。
 * 夹具复用 NX-02 的 seedProject（三讲各三题，真实 Store + content/sidecar）。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { tmpRoot, seedProject } from '../engineering/nx02-fixture.mjs';
import { Store } from '../../src/plugin/math-lecture/lib/store.mjs';
import { collectDigestItems, buildDigestDocument, assembleDigest } from '../../src/plugin/math-lecture/lib/digest.mjs';

test('UX-2：每题头部渲染 data-mlp-open 入口，文案/aria/锚点齐全，数量与题数一致', () => {
  const root = seedProject(tmpRoot(test));
  const store = new Store({
    projectDir: root,
    outDir: 'out',
    contentDir: 'src/content',
    sidecarDir: 'data/sidecar',
  });
  const contentCache = new Map();
  const collected = collectDigestItems(store, {}, contentCache);
  assert.ok(collected.items.length > 0, '前置：夹具至少有一道例题');

  const built = buildDigestDocument(store, collected, {}, contentCache);
  const html = assembleDigest(built);

  const openerRe = /<a class="mlp-digest-open" data-mlp-open href="(#digest-[^"]+)" aria-label="([^"]*)">看讲义<\/a>/g;
  const openers = [...html.matchAll(openerRe)];
  assert.equal(openers.length, collected.items.length, '每题恰好一个显式入口，不多不少');

  for (const m of openers) {
    assert.match(m[1], /^#digest-l\d+-l\d+-ex-\d+$/, 'href 指向自身条目锚点（题块 id）');
    assert.ok(m[2].includes('讲义'), 'aria-label 说明入口用途');
  }

  /* 入口与题块属性同源：入口所在 article 的 data-lecture/data-block 与 href 锚点一一对应。 */
  const articleRe =
    /<article class="mlp-example example mlp-digest-item" id="(digest-[^"]+)" data-lecture="([^"]+)" data-block="([^"]+)"/g;
  const articles = [...html.matchAll(articleRe)];
  assert.equal(articles.length, collected.items.length, 'article 数量与题数一致');
  for (const art of articles) {
    const [, id, lecture, block] = art;
    assert.ok(
      openers.some((o) => o[1] === `#${id}`),
      `条目 ${id} 的入口锚点对得上`,
    );
    assert.equal(`digest-${lecture}-${block}`, id, 'article id 由 lecture+block 拼出，与锚点同源');
  }

  assert.match(html, /\.mlp-example-head \.mlp-digest-open/, '入口样式随汇总文档 HEAD_EXTRA 内嵌');
});
