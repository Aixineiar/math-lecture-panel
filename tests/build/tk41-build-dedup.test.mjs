/* TK-41（D9-#14 复现测试）：build 管线解析/合成结果复用，重复遍历计数下降。
 * 覆盖发现: D9-#14 / BEPERF-#6。核验卡: REVIEW-VERIFY TK-41（对应 TK-27）。
 * 要点: 同一讲次内相同 HTML 片段只解析一次；缓存命中计入统计，二次遍历零重复解析。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createParseCache, buildManifestBlocks } from '../../src/template/build/build.mjs';

function makeContent() {
  const shared = '<p>共享段落 A，含公式 $x^2$ 与文字。</p>';
  return {
    lecture: {
      number: 3,
      key: 'l3',
      title: 'T',
      chapterId: 'ch1',
      sourceFile: 'x.html',
      outputFile: 'x.html',
      description: '',
    },
    hero: { watermark: '03', eyebrow: '', label: '第3讲', title: 'T', subtitle: '', meta: [] },
    toc: [],
    blocks: [
      {
        id: 'l3-note-001',
        type: 'note',
        parent: null,
        order: 0,
        anchor: 'l3-note-001',
        title: '',
        sourceAnchor: null,
        subtype: 'note-blue',
        content: [{ k: 'html', html: shared }],
      },
      {
        id: 'l3-note-002',
        type: 'note',
        parent: null,
        order: 1,
        anchor: 'l3-note-002',
        title: '',
        sourceAnchor: null,
        subtype: 'note-blue',
        content: [{ k: 'html', html: shared }],
      },
    ],
    missingFigures: [],
  };
}

test('TK-41: 相同 HTML 片段复用解析缓存，二次遍历零重复 parse', () => {
  const content = makeContent();
  const cache = createParseCache();

  const first = buildManifestBlocks(content, cache);
  assert.equal(first.length, 2);
  const parseCallsAfterFirst = cache.stats.parseCalls;

  const second = buildManifestBlocks(content, cache);
  assert.equal(second.length, 2);

  // 两次遍历之间：解析调用次数不增长（全命中缓存），缓存命中 > 0。
  assert.equal(cache.stats.parseCalls, parseCallsAfterFirst, '二次遍历不应新增 parse 调用');
  assert.ok(cache.stats.cacheHits >= 1, '应有缓存命中');
  // 仅一种不同 HTML，解析调用次数等于不同片段数。
  assert.equal(cache.stats.parseCalls, 1);
});
