/* 覆盖 TK-2 / TK-1：digest 缓存命中 + content 单次读取复用。
 * 发现: D9-#11（renderDigest 重复全量重建：无缓存查询 + content 双读）。
 * 核验卡: REVIEW-VERIFY TK-2（复现测试）/ TK-1（修复验收）。
 * 夹具: 只读真实 src/content；不落盘、不写 data/。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from '../../src/plugin/math-lecture/lib/store.mjs';
import { collectDigestItems, buildDigestDocument } from '../../src/plugin/math-lecture/lib/digest.mjs';
import { DigestCache, renderDigestDocument } from '../../src/plugin/math-lecture/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');

/* 计数 Store：包装真实 Store，统计 readContent 每讲读取次数。 */
function countingStore() {
  /* 多工作区后真实 15 讲构建产物在默认工作区 out/default/（build:all），不是根平铺 out/。 */
  const inner = new Store({
    projectDir: ROOT,
    outDir: path.join('out', 'default'),
    contentDir: path.join('out', 'default', 'content'),
    sidecarDir: 'data/sidecar',
  });
  const reads = new Map();
  return {
    reads,
    readContent(key) {
      reads.set(key, (reads.get(key) || 0) + 1);
      return inner.readContent(key);
    },
    readIndex: () => inner.readIndex(),
    readManifest: (k) => inner.readManifest(k),
    readSidecar: (k) => inner.readSidecar(k),
  };
}

test('同一次构建内 content 每讲只读一次（collect 与 build 共享 contentCache）', () => {
  const store = countingStore();
  const contentCache = new Map();
  const collected = collectDigestItems(store, {}, contentCache);
  buildDigestDocument(store, collected, {}, contentCache);
  assert.ok(store.reads.size > 0, '应至少读取一讲 content');
  for (const [key, n] of store.reads) {
    assert.equal(n, 1, `content ${key} 被读取 ${n} 次（应单次复用，消除双读）`);
  }
});

test('同讲次二次 renderDigest 命中缓存：复用同一 entry，不重复重建', async () => {
  const store = countingStore();
  const cache = new DigestCache(32 * 1024 * 1024);
  const first = await renderDigestDocument(store, {}, cache);
  assert.equal(cache.size, 1);

  const second = await renderDigestDocument(store, {}, cache);
  assert.equal(cache.size, 1);
  /* 命中：二次构建复用同一缓存条目对象，未重跑 KaTeX 渲染/文档组装。 */
  assert.strictEqual(second.entry, first.entry);
  assert.equal(second.response.html, first.response.html);
  assert.equal(second.response.totalBytes, first.response.totalBytes);
});

test('筛选条件变化产生不同指纹，不命中旧缓存', async () => {
  const store = countingStore();
  const cache = new DigestCache(32 * 1024 * 1024);
  const a = await renderDigestDocument(store, { scope: 'examples' }, cache);
  const b = await renderDigestDocument(store, { scope: 'wrongbook' }, cache);
  assert.notStrictEqual(b.entry, a.entry);
  assert.equal(cache.size, 2);
});
