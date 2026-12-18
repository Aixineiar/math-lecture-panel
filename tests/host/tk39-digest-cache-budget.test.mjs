/* 覆盖 TK-39 / TK-25：host digest 缓存驻留字节预算淘汰。
 * 发现: D9-#12（digest 缓存条目内存驻留，无淘汰预算）。
 * 核验卡: REVIEW-VERIFY TK-39（复现测试）/ TK-25（修复验收）。
 * 口径: 默认预算 32MiB（CONVENTIONS §5，与客户端 D9-#5 统一）；FIFO 淘汰最旧。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from '../../src/plugin/math-lecture/lib/store.mjs';
import { DigestCache, renderDigestDocument, digestChunkResponse } from '../../src/plugin/math-lecture/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const DEFAULT_BUDGET = 32 * 1024 * 1024;

function countingStore() {
  /* 多工作区后真实 15 讲构建产物在默认工作区 out/default/（build:all），不是根平铺 out/。 */
  const inner = new Store({
    projectDir: ROOT,
    outDir: path.join('out', 'default'),
    contentDir: path.join('out', 'default', 'content'),
    sidecarDir: 'data/sidecar',
  });
  return {
    readContent: (k) => inner.readContent(k),
    readIndex: () => inner.readIndex(),
    readManifest: (k) => inner.readManifest(k),
    readSidecar: (k) => inner.readSidecar(k),
  };
}

test('超预算时 FIFO 淘汰最旧条目，驻留总体积不超上限', () => {
  const budget = 1000;
  const cache = new DigestCache(budget);
  cache.set('a', { residentBytes: 600 });
  cache.set('b', { residentBytes: 600 });
  assert.equal(cache.has('a'), false, '最旧条目 a 应被淘汰');
  assert.equal(cache.has('b'), true);
  assert.ok(cache.residentBytes <= budget, `resident ${cache.residentBytes} 超预算 ${budget}`);
});

test('命中刷新队尾：热条目不被最旧淘汰', () => {
  const budget = 1000;
  const cache = new DigestCache(budget);
  cache.set('a', { residentBytes: 400 });
  cache.set('b', { residentBytes: 400 });
  cache.touch('a'); // a 变为最近使用
  cache.set('c', { residentBytes: 400 }); // 超预算，淘汰队尾最旧 = b
  assert.equal(cache.has('a'), true);
  assert.equal(cache.has('b'), false);
  assert.equal(cache.has('c'), true);
});

test('真实多讲次 digest 驻留不超默认 32MiB 预算', async () => {
  const store = countingStore();
  const cache = new DigestCache();
  await renderDigestDocument(store, { scope: 'examples' }, cache);
  await renderDigestDocument(store, { scope: 'wrongbook' }, cache);
  assert.ok(cache.residentBytes <= DEFAULT_BUDGET, `resident ${cache.residentBytes} 超 32MiB`);
});

/* ── TK-1（P0 / D7-#1,D9-#3,D9-#13）复现断言：先于 TK-2 跑红取证。
 *    缺陷机制：estimateEntryBytes 对 chunked 条目同时计 itemHtml 与 chunks（双份常驻），
 *    evict 无本轮写入保护，单条目双份体积超预算即自淘汰 → renderDigestChunk 取片收 digest-expired。 ── */

test('TK-1①: 超预算单条目 set 后存活（evict 不淘汰本轮刚写入条目）', () => {
  const cache = new DigestCache(1000);
  cache.set('over', { residentBytes: 1500 });
  assert.equal(cache.has('over'), true, '本轮写入的超预算单条目应存活，不得被 evict 自淘汰');
});

test('TK-1②: chunked 文档构建后续片可达（缓存条目不被自淘汰）', async () => {
  const store = countingStore();
  /* 先量出单份完整文档体积，再取「单份 < 预算 < 双份」的预算复现自淘汰。
   * 当前双份驻留≈1.98×单份，故 1.5×单份 落在两者之间：修复前自淘汰（红），修复后单份驻留可缓存（绿）。 */
  const probe = await renderDigestDocument(store, { scope: 'all' }, new DigestCache());
  assert.equal(probe.entry.mode, 'chunked', '前置：真实全量汇总应为 chunked');
  const budget = Math.floor(probe.entry.bytes * 1.5);
  const cache = new DigestCache(budget);
  const { response, token } = await renderDigestDocument(store, { scope: 'all' }, cache);
  assert.equal(response.mode, 'chunked');
  assert.ok(response.nextCursor, 'chunked 应给出续片游标 nextCursor');
  assert.equal(cache.has(token), true, '本轮写入条目应仍在缓存（否则续片即收 digest-expired，陷入死循环）');
  /* 复现 renderDigestChunk 的取片路径（src/plugin/math-lecture/index.js:409-416）：
   * 按游标 token 从缓存取条目、按 index 取片；条目缺失正是 digest-expired 的触发条件。 */
  const cursor = JSON.parse(response.nextCursor);
  const entry = cache.get(cursor.token);
  assert.ok(entry, '续片条目应仍在缓存（renderDigestChunk 据此取片）');
  assert.ok(entry.chunks[cursor.index], '续片内容应可取');
  let lastHtml = '';
  for (let idx = cursor.index; idx < entry.chunks.length; idx += 1) {
    const done = idx === entry.chunks.length - 1;
    lastHtml = entry.chunks[idx] + (done ? entry.built.tail : '');
    assert.ok(lastHtml.length > 0, `第 ${idx} 片应非空`);
  }
  assert.ok(lastHtml.includes('</main>'), '末片应附 tail 闭合文档');
});

test('TK-1③: chunked 条目驻留≈单份文档（±5%，不再双份计容）', async () => {
  const store = countingStore();
  const cache = new DigestCache();
  const { entry } = await renderDigestDocument(store, { scope: 'all' }, cache);
  assert.equal(entry.mode, 'chunked', '前置：真实全量汇总应为 chunked');
  const single = entry.bytes;
  const ratio = entry.residentBytes / single;
  assert.ok(
    Math.abs(ratio - 1) <= 0.05,
    `驻留 ${entry.residentBytes} 应≈单份 ${single}（±5%），实际比值 ${ratio.toFixed(4)}（双份计容缺陷）`,
  );
});

/* ── TK-177 补段（D12-#8，前置 TK-2）：超预算单条目存活 + 续片经真实取件路径可达。
 * 核验卡 REVIEW-VERIFY TK-177：单条目超预算 set 后 has=true、renderDigestChunk 续片可达、
 * chunked 驻留≈单份三项断言存在。上方 TK-1①②③ 已覆盖存活与驻留，本段把续片从模拟取片
 * 提升为真实 digestChunkResponse 路径（Service renderDigestChunk 同一实现），只增不改。 ── */

test('TK-177: 超预算单条目存活后经真实续片路径逐片取到末片', async () => {
  const store = countingStore();
  const probe = await renderDigestDocument(store, { scope: 'all' }, new DigestCache());
  assert.equal(probe.entry.mode, 'chunked', '前置：真实全量汇总应为 chunked');
  /* 预算取「单份 < 预算 < 双份」区间：修复前双份计容自淘汰，修复后单份驻留可缓存。 */
  const budget = Math.floor(probe.entry.bytes * 1.5);
  const cache = new DigestCache(budget);
  const { response, token } = await renderDigestDocument(store, { scope: 'all' }, cache);
  assert.equal(cache.has(token), true, '超预算单条目 set 后应存活');

  let cursor = response.nextCursor;
  assert.ok(cursor, '首片应给出续片游标');
  let pieces = 1;
  let last = null;
  while (cursor) {
    last = digestChunkResponse(cache, cursor);
    assert.ok(last.html.length > 0, `第 ${last.chunk} 片应非空`);
    assert.equal(cache.has(token), true, '续片期间条目不得被淘汰');
    pieces += 1;
    cursor = last.nextCursor;
  }
  assert.equal(pieces, response.chunks, '续片应走完全部分片');
  assert.equal(last.done, true, '末片应带 done');
  assert.ok(last.html.includes('</main>'), '末片应附 tail 闭合文档');
});

test('TK-177: 续片命中刷新队尾，活动汇总不被并发汇总淘汰（TK-148 联动）', async () => {
  const store = countingStore();
  const cache = new DigestCache();
  const active = await renderDigestDocument(store, { scope: 'all' }, cache);
  const other = await renderDigestDocument(store, { scope: 'examples' }, cache);
  assert.notEqual(active.token, other.token, '前置：两次汇总应为不同条目');
  digestChunkResponse(cache, active.response.nextCursor);
  assert.deepEqual([...cache.map.keys()].at(-1), active.token, '活动汇总应移到队尾');
});
