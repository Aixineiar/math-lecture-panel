/* 覆盖 TK-151（D3-#17 / D3-#18 / D3-#19）：HDET 契约文档与实现口径一致。
 * 核验卡: REVIEW-VERIFY TK-151。锚点: host/docs/DETAIL.zh.md(+EN)::renderDigest / renderDigestChunk、
 *       shared/errors.mjs::errText。
 * 缺陷: 文档返回结构宣称 nextCursor 为对象，实现返回 JSON 字符串；首片含 head 可超 8 MiB 未声明；
 *       errText 注释宣称空值回落空串，实现经 String 得 'undefined'/'null'。
 * 裁决: D3-#19 取卡次选（改注释如实描述），行为统一归 G7/W9（lead 裁决 A，client 镜像与 fe-d 用例不在本组作用域）。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { errText } from '../../src/shared/errors.mjs';
import { DigestCache, digestChunkResponse, renderDigestDocument } from '../../src/plugin/math-lecture/index.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const ZH = fs.readFileSync(path.join(ROOT, 'src/plugin/math-lecture/docs/DETAIL.zh.md'), 'utf8');
const EN = fs.readFileSync(path.join(ROOT, 'src/plugin/math-lecture/docs/DETAIL.md'), 'utf8');

test('TK-151: 两份 HDET 的 nextCursor 返回形态声明为 JSON 字符串', () => {
  for (const [name, doc] of [
    ['zh', ZH],
    ['en', EN],
  ]) {
    assert.doesNotMatch(
      doc,
      /nextCursor:\s*\{\s*token,\s*index\s*\}\s*\|\s*null/,
      `${name} 不得再宣称 nextCursor 为对象`,
    );
    const decls = [...doc.matchAll(/nextCursor:\s*string\s*\|\s*null/g)];
    assert.equal(decls.length, 2, `${name} 两处返回结构均应声明 nextCursor: string | null`);
  }
});

test('TK-151: 实现返回的 nextCursor 确为 JSON 字符串（文档与实现一致）', () => {
  const cache = new DigestCache();
  cache.set('dgx', {
    mode: 'chunked',
    chunks: ['<p>a</p>', '<p>b</p>', '<p>c</p>'],
    built: { head: '', tail: '</main>' },
    bytes: 30,
    residentBytes: 30,
  });
  const mid = digestChunkResponse(cache, JSON.stringify({ token: 'dgx', index: 1 }));
  assert.equal(typeof mid.nextCursor, 'string', '中间片 nextCursor 应为 JSON 字符串');
  assert.deepEqual(JSON.parse(mid.nextCursor), { token: 'dgx', index: 2 });
  const last = digestChunkResponse(cache, JSON.stringify({ token: 'dgx', index: 2 }));
  assert.equal(last.nextCursor, null, '末片 nextCursor 为 null');
  assert.equal(last.done, true);
});

test('TK-151: 首片含文档头可超 8 MiB 的口径在两份 HDET 显式声明', () => {
  assert.match(ZH, /首片[^。\n]*head[^。\n]*8 MiB/, 'zh 应声明首片含 head 可超上限');
  assert.match(EN, /first chunk[^.\n]*head[^.\n]*8 MiB/i, 'en 应声明首片含 head 可超上限');
});

test('TK-151/EX-3: errText 注释与空值行为一致（D103：null/undefined 回空串）', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src/shared/errors.mjs'), 'utf8');
  assert.match(src, /null \/ undefined 统一回落 ''/, '注释明确 null/undefined 回空串');
  assert.match(src, /undefined/, '注释写明 undefined');
  assert.match(src, /null/, '注释写明 null');
  assert.equal(errText(undefined), '');
  assert.equal(errText(null), '');
  assert.equal(errText(new Error('boom')), 'boom');
  assert.equal(errText('plain'), 'plain');
});

test('TK-151: renderDigestDocument 首片体积等于 head + 首片正文（文档声明的事实依据）', async () => {
  const store = {
    readIndex: () => ({ lectures: [], chapters: [] }),
    readContent: () => null,
    readManifest: () => null,
    readSidecar: () => ({ entries: [], revision: 0 }),
  };
  const { response, entry } = await renderDigestDocument(store, {}, new DigestCache());
  assert.equal(response.mode, 'full', '空汇总走 full 档');
  assert.equal(response.bytes, entry.bytes);
});
