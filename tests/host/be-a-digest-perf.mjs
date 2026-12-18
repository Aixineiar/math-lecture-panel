/* be-a P1 命中路径计时探针（TK-1/TK-2，非 node:test 用例）：同讲次二次 renderDigest 命中缓存。
 * 断言型用例见 tk175-digest-perf.test.mjs（TK-28/TK-175，runner 收录，含事件循环延迟上界）。
 * 调用点按 TK-29 异步化补 await（TK-175，D24 遗留①）。
 * 夹具: 只读真实 src/content；不写 data/。运行: node tests/host/be-a-digest-perf.mjs */
import { performance } from 'node:perf_hooks';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from '../../src/plugin/math-lecture/lib/store.mjs';
import { DigestCache, renderDigestDocument } from '../../src/plugin/math-lecture/index.js';

/* ST-14：projectDir 原用 process.cwd()，从非仓库根 cwd 跑探针会按调用目录解析 contentDir，
 * 读到空的 src/content（items=0、mode=full，计时结论失真）；按本文件位置（tests/host/）上溯
 * 两层推导仓库根。outDir/contentDir/sidecarDir 均相对 projectDir 解析（store.mjs:430-433），
 * 改后仍只读真实 src/content，不写 data/（本脚本未调用任何 Store 写方法）。 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const inner = new Store({
  projectDir: ROOT,
  outDir: path.join('out', 'default'),
  contentDir: path.join('out', 'default', 'content'),
  sidecarDir: 'data/sidecar',
});
const reads = new Map();
const store = {
  readContent(k) {
    reads.set(k, (reads.get(k) || 0) + 1);
    return inner.readContent(k);
  },
  readIndex: () => inner.readIndex(),
  readManifest: (k) => inner.readManifest(k),
  readSidecar: (k) => inner.readSidecar(k),
};

const warm = new DigestCache();
await renderDigestDocument(store, {}, warm); // 预热，丢弃模块/样式加载噪声
const cache = new DigestCache();
reads.clear();

let t0 = performance.now();
const first = await renderDigestDocument(store, {}, cache);
const firstMs = performance.now() - t0;
const lecturesReadFirst = reads.size;

reads.clear();
t0 = performance.now();
const second = await renderDigestDocument(store, {}, cache);
const secondMs = performance.now() - t0;

const out = {
  firstMs: Math.round(firstMs * 100) / 100,
  secondMs: Math.round(secondMs * 100) / 100,
  secondToFirstRatio: Math.round((secondMs / firstMs) * 1000) / 1000,
  lecturesReadFirst,
  lecturesReadSecondHit: reads.size,
  items: first.response.items,
  sameEntry: second.entry === first.entry,
  sameHtml: second.response.html === first.response.html,
  cacheSize: cache.size,
  residentBytes: cache.residentBytes,
  mode: first.response.mode,
};
console.log(JSON.stringify(out, null, 2));
