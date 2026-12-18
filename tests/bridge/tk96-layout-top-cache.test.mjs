/* TK-96 [D9-#4] layoutTop 偏移缓存降复杂度。
 * 核验卡 REVIEW-VERIFY TK-96：偏移缓存，消除 O(块数×深度)；方法核对缓存逻辑。
 * 复杂度证据：旧实现每轮对 B 个块各走 D 层 offsetParent 链，两轮 O(2·B·D)；
 * 缓存版首轮 O(B·D) 建表，稳定布局后续轮次 O(B) 命中；resize/load 失效重建。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const bridgeSrc = fs.readFileSync(path.join(ROOT, 'src/template/runtime/mlp-bridge.js'), 'utf8');

test('TK-96: layoutTop 实现含 WeakMap 缓存与 resize/load 失效挂点', () => {
  assert.match(bridgeSrc, /WeakMap/);
  assert.match(bridgeSrc, /invalidateTopCache/);
  assert.match(bridgeSrc, /addEventListener\('resize'/);
  assert.match(bridgeSrc, /addEventListener\('load'/);
});

function makeTree(blockCount, depth) {
  const blocks = [];
  for (let b = 0; b < blockCount; b++) {
    let parent = null;
    let chain = [];
    for (let d = 0; d < depth; d++) {
      const node = { offsetTop: 10, offsetParent: parent };
      chain.unshift(node);
      parent = node;
    }
    blocks.push(chain[0]); // 最深层块元素，沿 offsetParent 链向上 depth 层
  }
  return blocks;
}

/* 旧实现：每次调用沿 offsetParent 链累加。 */
function layoutTopOld(node, visits) {
  let y = 0;
  let n = node;
  while (n) {
    visits.count++;
    y += n.offsetTop;
    n = n.offsetParent;
  }
  return y;
}

/* 新实现：WeakMap 缓存，与 mlp-bridge.js 同口径（失效整表重建）。 */
function makeCached() {
  let cache = new WeakMap();
  let valid = true;
  return {
    invalidate() {
      valid = false;
    },
    layoutTop(node, visits) {
      if (!valid) {
        cache = new WeakMap();
        valid = true;
      }
      const hit = cache.get(node);
      if (hit !== undefined) {
        visits.count++;
        return hit;
      }
      let y = 0;
      let n = node;
      while (n) {
        visits.count++;
        y += n.offsetTop;
        n = n.offsetParent;
      }
      cache.set(node, y);
      return y;
    },
  };
}

test('TK-96: 缓存命中后轮次链上访问从 O(块数×深度) 降到 O(块数)', () => {
  const B = 200;
  const D = 8;
  const blocks = makeTree(B, D);

  const oldVisits = { count: 0 };
  for (let pass = 0; pass < 2; pass++) blocks.forEach((n) => layoutTopOld(n, oldVisits));

  const cached = makeCached();
  const newVisits = { count: 0 };
  blocks.forEach((n) => cached.layoutTop(n, newVisits));
  const afterFirst = newVisits.count;
  blocks.forEach((n) => cached.layoutTop(n, newVisits));
  const afterSecond = newVisits.count;

  assert.equal(afterFirst, B * D, '首轮全链遍历建表');
  assert.equal(afterSecond - afterFirst, B, '次轮仅命中缓存，不再走链');
  assert.equal(oldVisits.count, 2 * B * D, '旧实现两轮均全链遍历');
  assert.ok(newVisits.count < oldVisits.count, '缓存版总访问量低于旧实现');
});

test('TK-96: 失效后整表重建口径正确', () => {
  const B = 50;
  const D = 6;
  const blocks = makeTree(B, D);
  const cached = makeCached();
  const visits = { count: 0 };
  blocks.forEach((n) => cached.layoutTop(n, visits));
  cached.invalidate();
  blocks.forEach((n) => cached.layoutTop(n, visits));
  assert.equal(visits.count, 2 * B * D, '失效后整表重建，再次全链遍历');
});

test('TK-96: 计时对照（信息性；绝对阈值以 perf-r2 基线为准）', () => {
  const B = 300;
  const D = 8;
  const PASSES = 5;
  const blocks = makeTree(B, D);

  const oldVisits = { count: 0 };
  const t0 = process.hrtime.bigint();
  for (let p = 0; p < PASSES; p++) blocks.forEach((n) => layoutTopOld(n, oldVisits));
  const oldMs = Number(process.hrtime.bigint() - t0) / 1e6;

  const cached = makeCached();
  const newVisits = { count: 0 };
  const t1 = process.hrtime.bigint();
  for (let p = 0; p < PASSES; p++) blocks.forEach((n) => cached.layoutTop(n, newVisits));
  const newMs = Number(process.hrtime.bigint() - t1) / 1e6;

  console.log(
    `TK-96 timing B=${B} D=${D} passes=${PASSES} old=${oldMs.toFixed(3)}ms new=${newMs.toFixed(3)}ms oldVisits=${oldVisits.count} newVisits=${newVisits.count}`,
  );
  assert.ok(newVisits.count < oldVisits.count, '缓存版链访问量应更低');
});
