/* 覆盖 TK-38（D9-#10 复现测试）→ TK-24（查询建讲次/序号/标签索引）
 * 核验卡要点: 查询走索引路径；例题量增大后延迟不线性劣化；索引入测入骨架。
 * 基线: locateAll_noLecture 中位 5.95ms、
 * locateLectureExample 0.62ms、listExamplesAll 5.42ms；扫描 1585 块 / 400 例题。
 * 阈值（可判定）: 讲次定位中位 < 2ms（基线 0.62ms 的 3.2 倍容差）；规模 15→30 讲延迟比 ≤ 1.5；
 * 索引路径 stats.scanned < stats.total（非全表扫描）。
 * 测量口径（ST-06 稳健化）: 交替预热 20 轮后 15/30 讲交替采样 41 轮，各取中位；阈值未放宽。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { locate, listExamples } from '../../src/plugin/math-lecture/lib/query.mjs';
import { makeFixture, makeScaleFixture, cleanFixture, uniqueFixtureRoot } from './query-fixture.mjs';

/* 测试内本地解析（parseQuery 已按 TK-52 收回为模块内私有，参照副本）。 */
function cnToNumber(s) {
  const CN = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
  if (/^\d+$/.test(s)) return Number(s);
  if (s === '十') return 10;
  const m = s.match(/^(.)?十(.)?$/);
  if (m) {
    const tens = m[1] ? CN[m[1]] : 1;
    const ones = m[2] ? CN[m[2]] : 0;
    return tens * 10 + ones;
  }
  return CN[s] ?? null;
}
function localParse(text) {
  const out = { raw: text };
  const lec = text.match(/第\s*([0-9一二两三四五六七八九十]+)\s*讲/);
  if (lec) out.lectureNumber = cnToNumber(lec[1]);
  const ex = text.match(/例\s*([0-9一二两三四五六七八九十.]+)|习\s*题\s*([0-9一二两三四五六七八九十.]+)/);
  if (ex) {
    const token = (ex[1] || ex[2] || '').trim();
    if (token.includes('.')) {
      out.exampleLabel = token;
      const parts = token.split('.');
      out.lectureNumber = out.lectureNumber ?? Number(parts[0]);
      out.exampleOrdinal = Number(parts[1]);
    } else {
      out.exampleOrdinal = cnToNumber(token);
    }
  }
  return out;
}

/* 旧版朴素遍历定位（修复前语义，作为正确性参照），与 D9-#10 报告口径一致。 */
function naiveBlocks(store, lec) {
  const manifest = store.readManifest(lec.key);
  if (manifest && Array.isArray(manifest.blocks) && manifest.blocks.length) return manifest.blocks;
  const content = store.readContent(lec.key);
  return content ? content.blocks : [];
}
function naiveLocate(store, text) {
  const q = localParse(text);
  const index = store.readIndex();
  const candidates = [];
  const lectures = q.lectureNumber ? index.lectures.filter((l) => l.number === q.lectureNumber) : index.lectures;
  for (const lec of lectures) {
    for (const b of naiveBlocks(store, lec)) {
      if (b.type !== 'example') continue;
      let score = 0;
      if (q.lectureNumber && lec.number === q.lectureNumber) score += 2;
      if (q.exampleOrdinal != null) {
        const labelNum = (b.label || '').match(/(\d+)\.(\d+)/);
        if (labelNum && Number(labelNum[2]) === q.exampleOrdinal) score += 4;
        if (b.data && b.data.index === q.exampleOrdinal) score += 4;
      }
      if (q.exampleLabel && (b.label || '').replace(/\s/g, '').includes(q.exampleLabel)) score += 4;
      if (score > 0) {
        candidates.push({ lectureNumber: lec.number, blockId: b.id, score });
      }
    }
  }
  candidates.sort((a, b) => b.score - a.score || a.lectureNumber - b.lectureNumber);
  return candidates;
}

function mixedFixture(root) {
  return makeFixture(root, [
    {
      number: 1,
      key: 'l1',
      title: '函数极限与连续',
      chapterId: 'ch1',
      examples: [
        { id: 'ex1-1', label: '例1.1', title: '例1.1', difficulty: 'easy', bodyHtml: '<p>泰勒公式入门题。</p>' },
        { id: 'ex1-2', label: '例1.2', title: '例1.2', difficulty: 'medium' },
      ],
    },
    {
      number: 3,
      key: 'l3',
      title: '微分学概念',
      chapterId: 'ch1',
      examples: [
        { id: 'ex3-5', label: '例3.5', title: '例3.5', difficulty: 'hard' },
        { id: 'ex3-6', label: '例3.6', title: '例3.6', difficulty: 'easy' },
      ],
    },
  ]);
}

test('TK-38/TK-24: locate 命中集合与朴素遍历一致（行为回归）', () => {
  const root = uniqueFixtureRoot('tk038-parity');
  cleanFixture(root);
  try {
    const store = mixedFixture(root);
    const queries = ['例1.1', '第3讲 例3.5', '第三讲例六', '例3.6', '不存在的例9.9'];
    for (const text of queries) {
      const got = locate(store, text).candidates.map((c) => ({
        lectureNumber: c.lectureNumber,
        blockId: c.blockId,
        score: c.score,
      }));
      const want = naiveLocate(store, text);
      assert.deepEqual(got, want, `查询「${text}」命中集合不一致`);
    }
  } finally {
    cleanFixture(root);
  }
});

test('TK-38/TK-24: 查询走索引路径，非全表扫描（stats 可判定）', () => {
  const root = uniqueFixtureRoot('tk038-index');
  cleanFixture(root);
  try {
    const store = mixedFixture(root);
    const byLecture = locate(store, '第3讲 例3.5');
    assert.equal(byLecture.stats.indexed, true);
    assert.equal(byLecture.stats.total, 4, '索引例题总数');
    assert.ok(byLecture.stats.scanned < byLecture.stats.total, '讲次过滤后扫描数应小于全表');
    assert.equal(byLecture.candidates[0].blockId, 'l3-ex3-5');
    assert.ok(
      byLecture.candidates.some((c) => c.blockId === 'l3-ex3-6'),
      '同讲次低分候选保留',
    );

    const byOrdinal = locate(store, '例6');
    assert.equal(byOrdinal.stats.indexed, true);
    assert.ok(byOrdinal.stats.scanned <= byOrdinal.stats.total);
    assert.equal(byOrdinal.candidates[0].blockId, 'l3-ex3-6');
  } finally {
    cleanFixture(root);
  }
});

test('TK-38/TK-24: 规模 15→30 讲，讲次定位延迟不线性劣化（实测数字）', () => {
  const root15 = uniqueFixtureRoot('tk038-scale15');
  const root30 = uniqueFixtureRoot('tk038-scale30');
  cleanFixture(root15);
  cleanFixture(root30);
  try {
    const { store: s15 } = makeScaleFixture(root15, 15, 27); // 405 例题，对齐基线 400
    const { store: s30 } = makeScaleFixture(root30, 30, 27); // 810 例题

    const QUERY = '第15讲 例15.27';
    function once(store) {
      const t0 = process.hrtime.bigint();
      locate(store, QUERY);
      return Number(process.hrtime.bigint() - t0) / 1e6;
    }
    const medianOf = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

    /* 测量稳健化（ST-06）：原口径「先 15 讲连测 11 轮、再 30 讲连测 11 轮、不预热」在
     * 实测中比例抖动 0.78～2.25（阈值 ≤1.5，单次即红），根因有三：
     *   ① 首轮含惰性索引构建 + JIT 冷启动，两个夹具的冷热不同步；
     *   ② 两段测量不重叠，并发负载/GC 落在哪一段就把那一侧的中位抬起来；
     *   ③ 11 个样本的中位对单段抖动敏感。
     * 改为：先交替预热（建索引 + JIT 收敛，不计时），再 15/30 交替采样 41 轮各自取中位。
     * 阈值保持原值（讲次定位中位 < 2ms、规模翻倍延迟比 ≤ 1.5），性能保护意图不变：
     * 仍是「规模翻倍后单次定位延迟不线性劣化」；变异证明（注入全表扫描慢实现）仍红。 */
    const WARMUP = 20;
    const ROUNDS = 41;
    for (let i = 0; i < WARMUP; i++) {
      once(s15);
      once(s30);
    }
    const samples15 = [];
    const samples30 = [];
    for (let i = 0; i < ROUNDS; i++) {
      samples15.push(once(s15));
      samples30.push(once(s30));
    }
    const r15 = { median: medianOf(samples15), samples: samples15 };
    const r30 = { median: medianOf(samples30), samples: samples30 };
    const ratio = r30.median / r15.median;
    console.log(
      `[TK-38] 15讲/405例题 locate 中位 ${r15.median.toFixed(3)}ms；30讲/810例题 中位 ${r30.median.toFixed(3)}ms；比例 ${ratio.toFixed(2)}`,
    );

    assert.ok(r15.median < 2, `15 讲讲次定位中位 ${r15.median.toFixed(3)}ms 超阈值 2ms`);
    assert.ok(ratio <= 1.5, `规模翻倍延迟比 ${ratio.toFixed(2)} 超阈值 1.5（线性劣化）`);
  } finally {
    cleanFixture(root15);
    cleanFixture(root30);
  }
});

test('TK-38/TK-24: listExamples 计数/讲次/难度筛选与旧行为一致', () => {
  const root = uniqueFixtureRoot('tk038-list');
  cleanFixture(root);
  try {
    const store = mixedFixture(root);
    const all = listExamples(store, {});
    assert.equal(all.total, 4);
    assert.equal(all.items.length, 4);
    const l1 = listExamples(store, { lecture: 'l1' });
    assert.equal(l1.total, 2);
    const hard = listExamples(store, { difficulty: 'hard' });
    assert.equal(hard.total, 1);
    assert.equal(hard.items[0].blockId, 'l3-ex3-5');
    // TK-81: 旧字段 lectureKey 已移除；lecture/chapterId/type 保留
    const item = all.items[0];
    assert.ok(!('lectureKey' in item) && 'lecture' in item && 'chapterId' in item && 'type' in item);
  } finally {
    cleanFixture(root);
  }
});
