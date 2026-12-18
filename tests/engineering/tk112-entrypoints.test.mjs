/* 覆盖 TK-112（D12 基建：最小测试骨架核心用例入口）。
 * 核验卡: REVIEW-VERIFY TK-112 —— digest 构建/缓存、store 读取、配置校验、关键 RPC
 * 用例入口可运行；指定用例全绿，退出码 0。
 * 口径: 入口级断言（导出可调用 + 返回契约形态）；深度复现/验收用例归各修复代理，
 *       见 tests/host、tests/client 既有 tk 用例。本文件只读仓库真实内容，不落盘、不写 data/。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { Config, parseConfig, DigestCache, renderDigestDocument } from '../../src/plugin/math-lecture/index.js';
import { Store } from '../../src/plugin/math-lecture/lib/store.mjs';
import { collectDigestItems, buildDigestDocument } from '../../src/plugin/math-lecture/lib/digest.mjs';
import { locate, listExamples } from '../../src/plugin/math-lecture/lib/query.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');

/* 真实仓库只读 Store：多工作区后默认工作区为 out/default/（data 索引 + content 副本）；
 * 旧平铺 out/data 已不存在。sidecar 仍读基础 data/sidecar，不写盘。 */
function makeStore() {
  return new Store({
    projectDir: ROOT,
    outDir: path.join('out', 'default'),
    contentDir: path.join('out', 'default', 'content'),
    sidecarDir: 'data/sidecar',
  });
}

test('配置校验入口：缺省走 schema 默认兜底；非法 projectDir 明确拒绝', () => {
  const parsed = Config.safeParse({});
  assert.equal(parsed.success, true);
  assert.equal(typeof parsed.data.projectDir, 'string');
  assert.ok(parsed.data.projectDir.length > 0);

  const cfg = parseConfig({});
  assert.equal(cfg.projectDir, parsed.data.projectDir);

  assert.throws(
    () => parseConfig({ projectDir: 123 }),
    (err) => err.code === 'math-lecture/config-invalid',
  );
});

test('store 读取入口：索引与讲次内容可读取，返回契约形态齐全', () => {
  const store = makeStore();
  const index = store.readIndex();
  assert.ok(Array.isArray(index.lectures));
  assert.ok(Array.isArray(index.chapters));

  const content = store.readContent('l1');
  assert.ok(content && typeof content === 'object');
  assert.ok(Array.isArray(content.blocks));
});

test('digest 构建入口：collect → build 链路可跑通，产物结构齐全', () => {
  const store = makeStore();
  const memo = new Map();
  const collected = collectDigestItems(store, {}, memo);
  assert.ok(Array.isArray(collected.items));
  assert.ok(Array.isArray(collected.contentMeta));
  assert.equal(typeof collected.wrongbookRevision, 'number');

  const built = buildDigestDocument(store, collected, {}, memo);
  assert.ok(typeof built.head === 'string');
  assert.ok(typeof built.tail === 'string');
  assert.ok(Array.isArray(built.itemHtml));
  assert.ok(built.stats && typeof built.stats === 'object');
});

test('digest 缓存入口：同条件二次构建命中同一缓存条目', async () => {
  const store = makeStore();
  const cache = new DigestCache();
  const first = await renderDigestDocument(store, {}, cache);
  assert.equal(cache.size, 1);

  const second = await renderDigestDocument(store, {}, cache);
  assert.equal(cache.size, 1);
  assert.strictEqual(second.entry, first.entry);
  assert.equal(second.response.html, first.response.html);
});

test('关键 RPC 入口：locate 定位与 listExamples 枚举可调用并返回契约形态', () => {
  const store = makeStore();

  const hit = locate(store, '第1讲');
  assert.ok(hit && typeof hit === 'object');
  assert.ok(Array.isArray(hit.candidates));
  /* W19 ST-50：候选只保留 candidates 一份，count/total 配套（hits/items 副本已删）。 */
  assert.equal(hit.count, hit.candidates.length);
  assert.equal(typeof hit.total, 'number');
  assert.equal('hits' in hit, false);
  assert.equal('items' in hit, false);
  assert.ok(hit.stats && typeof hit.stats.scanned === 'number');

  const all = listExamples(store, {});
  assert.ok(Array.isArray(all.items));
  /* ST-55（W22）：返回面只有 items/total，examples/count 同值副本已删。 */
  assert.equal('examples' in all, false);
  assert.equal('count' in all, false);
  assert.equal(all.total, all.items.length);
});
