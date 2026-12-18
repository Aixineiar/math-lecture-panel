/* TK-33（D11-#9）：measure-perf 工装缺陷修复。
 * 覆盖发现: D11-#9 / BEPIPE-#15（merged FEPERF-#8）。核验卡: REVIEW-VERIFY TK-33。
 * 要点: ① Edge 路径走环境变量 + 常见安装位探测，去硬编码；② FCP 缺失显式标记 fcpMissing，
 * 不再静默回退 load 判首帧；③ async 失败有显式退出码。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

import { resolveExecutable, buildSummary } from '../../src/template/verify/measure-perf.mjs';

test('TK-33: EDGE_PATH 环境变量优先于默认硬编码路径', () => {
  /* ST-09：原固定名 tmpdir 文件在并行双开时互相写到同一路径/互删，改唯一目录内的文件。 */
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mlp-tk33-'));
  const fake = path.join(dir, 'edge.exe');
  fs.writeFileSync(fake, '');
  try {
    const exe = resolveExecutable({ EDGE_PATH: fake, PUPPETEER_EXECUTABLE: '' });
    assert.equal(exe, fake);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('TK-33: 无 FCP 样本时标记 fcpMissing 且 S1 不回退 load 判通过', () => {
  const results = [
    {
      paints: [],
      load: 1200,
      domContentLoaded: 900,
      domNodes: 10,
      mathEls: 0,
      decodedBodySize: 0,
      activePack: null,
      wallMs: 10,
    },
  ];
  const summary = buildSummary(results, { file: 'x.html', pack: null });
  assert.equal(summary.fcpMissing, true);
  /* TK-174（D12-#5）方向修正：DCL 900ms 在阈值内，兜底判据判通过；load 1200ms 不参与判定。 */
  assert.equal(summary.s1Pass, true, 'FCP 缺失按 DCL 兜底判定，不得把「测不到」一律判不达标');
  assert.equal(summary.s1Basis, 'dcl', '判据取 DCL，不取 load');
  assert.equal(summary.s1Verdict, 'pass');
  assert.deepEqual(summary.firstContentfulPaintMs, []);
});

test('TK-33: FCP 齐全时按 FCP 阈值判 S1', () => {
  const results = [
    {
      paints: [{ name: 'first-contentful-paint', startTime: 300 }],
      load: 500,
      domContentLoaded: 400,
      domNodes: 10,
      mathEls: 0,
      decodedBodySize: 0,
      activePack: 'host',
      wallMs: 10,
    },
    {
      paints: [{ name: 'first-contentful-paint', startTime: 320 }],
      load: 510,
      domContentLoaded: 410,
      domNodes: 10,
      mathEls: 0,
      decodedBodySize: 0,
      activePack: 'host',
      wallMs: 10,
    },
  ];
  const summary = buildSummary(results, { file: 'x.html', pack: 'host' });
  assert.equal(summary.fcpMissing, false);
  assert.equal(summary.s1Pass, true);
  assert.deepEqual(summary.firstContentfulPaintMs, [300, 320]);
});

/* ── TK-174（D12-#5）：断言方向修正，前置 TK-98（T-Web-#11）─────────────────
 * 核验卡: REVIEW-VERIFY TK-174。原方向把「测不到 FCP」等同于「不达标」，
 * 首帧在阈值内的最轻讲会被误红；改断 fcpMissing 显式 + s1Pass 由兜底判据决定，
 * s1Verdict 区分「慢」与「测不到」。原「不得以 load 代替首帧」语义由下方全缺案守卫保留。 */

const BASE = { domNodes: 10, mathEls: 0, decodedBodySize: 0, activePack: 'host', wallMs: 10 };

test('TK-174: 只有 first-paint 时按 first-paint 兜底判 S1，fcpMissing 仍显式', () => {
  const results = [{ ...BASE, paints: [{ name: 'first-paint', startTime: 236 }], domContentLoaded: 400, load: 500 }];
  const summary = buildSummary(results, { file: 'x.html', pack: 'host' });
  assert.equal(summary.fcpMissing, true, '真 FCP 未采到须显式标记');
  assert.deepEqual(summary.firstContentfulPaintMs, [], 'first-paint 兜底值不得冒充 FCP 样本');
  assert.equal(summary.s1Basis, 'first-paint');
  assert.equal(summary.s1MetricMs, 236);
  assert.equal(summary.s1Pass, true, '首帧在阈值内不得误红');
  assert.equal(summary.s1Verdict, 'pass');
  assert.match(summary.s1Note, /FCP 未采到/);
});

test('TK-174: paint 全缺时按 DCL 兜底并显式标注「按 DCL 兜底」', () => {
  const results = [{ ...BASE, paints: [], domContentLoaded: 900, load: 1200 }];
  const summary = buildSummary(results, { file: 'x.html', pack: null });
  assert.equal(summary.fcpMissing, true);
  assert.equal(summary.s1Basis, 'dcl');
  assert.equal(summary.s1MetricMs, 900);
  assert.equal(summary.s1Pass, true);
  assert.equal(summary.s1Verdict, 'pass');
  assert.match(summary.s1Note, /FCP 未采到，按 DCL 兜底/);
});

test('TK-174: 兜底值超阈值判「慢」，与「测不到」区分', () => {
  const results = [{ ...BASE, paints: [], domContentLoaded: 1500, load: 1600 }];
  const summary = buildSummary(results, { file: 'x.html', pack: null });
  assert.equal(summary.fcpMissing, true);
  assert.equal(summary.s1Basis, 'dcl');
  assert.equal(summary.s1Pass, false);
  assert.equal(summary.s1Verdict, 'slow', '超阈值是「慢」，不是「测不到」');
});

test('TK-174: FCP/first-paint/DCL 全缺判「测不到」，不得以 load 代替首帧', () => {
  const results = [{ ...BASE, paints: [], domContentLoaded: null, load: 300 }];
  const summary = buildSummary(results, { file: 'x.html', pack: null });
  assert.equal(summary.fcpMissing, true);
  assert.equal(summary.s1Basis, 'none');
  assert.equal(summary.s1MetricMs, null);
  assert.equal(summary.s1Pass, false, 'load 300ms 不得代替首帧判通过');
  assert.equal(summary.s1Verdict, 'unmeasurable');
});

test('TK-174: FCP 齐全时 basis=fcp，超阈值判「慢」', () => {
  const paints = [{ name: 'first-contentful-paint', startTime: 1200 }];
  const results = [{ ...BASE, paints, domContentLoaded: 1300, load: 1400 }];
  const summary = buildSummary(results, { file: 'x.html', pack: 'host' });
  assert.equal(summary.fcpMissing, false);
  assert.equal(summary.s1Basis, 'fcp');
  assert.equal(summary.s1MetricMs, 1200);
  assert.equal(summary.s1Pass, false);
  assert.equal(summary.s1Verdict, 'slow');
  assert.equal(summary.s1Note, '', 'FCP 直采无需兜底标注');
});

test('TK-174: 多轮取最慢一轮判 S1，兜底 basis 跟随判定轮', () => {
  const results = [
    { ...BASE, paints: [{ name: 'first-contentful-paint', startTime: 300 }], domContentLoaded: 400, load: 500 },
    { ...BASE, paints: [], domContentLoaded: 1500, load: 1600 },
  ];
  const summary = buildSummary(results, { file: 'x.html', pack: 'host' });
  assert.equal(summary.fcpMissing, false, '只要有一轮采到 FCP 就不算全缺');
  assert.deepEqual(summary.firstContentfulPaintMs, [300]);
  assert.equal(summary.s1MetricMs, 1500);
  assert.equal(summary.s1Basis, 'dcl');
  assert.equal(summary.s1Pass, false);
  assert.equal(summary.s1Verdict, 'slow');
});
