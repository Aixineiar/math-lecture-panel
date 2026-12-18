/* TK-9（D7-#8）：verify-report 区间数字由结果 JSON 派生回填。
 * 覆盖发现: D7-#8 / BEPIPE-#10。核验卡: REVIEW-VERIFY TK-9。
 * 要点: 报告中性能区间与规模计数可由 report/perf JSON 复现；「报告数字=JSON 复现值」断言。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const VERIFY_DIR = path.resolve(__dirname, '../../src/template/verify');

/* TK-92④：三份基线是受跟踪夹具（.gitignore 例外入库），不再用「存在才取」的 pick——
 * 缺文件时旧写法把 null 传给 readFileSync，抛 ERR_INVALID_ARG_TYPE；现在缺文件即断言失败并点名路径。 */
function readTracked(rel) {
  const p = path.join(VERIFY_DIR, rel);
  assert.ok(fs.existsSync(p), `受跟踪基线缺失：${rel}`);
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

function reportMarkdown() {
  const p = path.join(VERIFY_DIR, 'reports/verify-report.md');
  assert.ok(fs.existsSync(p), 'verify-report.md 应存在');
  return fs.readFileSync(p, 'utf8');
}

test('TK-9: 报告性能区间上下界 = perf JSON 实测 min/max', () => {
  const md = reportMarkdown();
  const paper = readTracked('perf/perf-paper.json');
  const host = readTracked('perf/perf-host.json');

  const rows = md.split(/\r?\n/).filter((l) => /FCP|DOMContentLoaded|load 事件/.test(l));
  assert.equal(rows.length, 3, '性能表应有 3 行指标');

  const expected = [
    {
      key: 'firstContentfulPaintMs',
      paper: paper.summary.firstContentfulPaintMs,
      host: host.summary.firstContentfulPaintMs,
    },
    { key: 'domContentLoadedMs', paper: paper.summary.domContentLoadedMs, host: host.summary.domContentLoadedMs },
    { key: 'loadMs', paper: paper.summary.loadMs, host: host.summary.loadMs },
  ];

  for (const [i, row] of rows.entries()) {
    const ranges = [...row.matchAll(/(\d+)–(\d+)ms/g)].map((m) => [Number(m[1]), Number(m[2])]);
    assert.equal(ranges.length, 2, `第 ${i + 1} 行应有讲义风/宿主风两个区间`);
    const exp = expected[i];
    for (const [j, arr] of [exp.paper, exp.host].entries()) {
      const [lo, hi] = ranges[j];
      assert.equal(lo, Math.min(...arr), `行 ${i + 1} 列 ${j + 1} 下限应等于 JSON min`);
      assert.equal(hi, Math.max(...arr), `行 ${i + 1} 列 ${j + 1} 上限应等于 JSON max`);
    }
  }
});

test('TK-9: 报告规模计数 = report JSON 复现值', () => {
  const md = reportMarkdown();
  const paper = readTracked('reports/report-paper.json');

  const byId = Object.fromEntries(paper.checks.map((c) => [c.id, c.detail]));
  const expectations = [
    ['C1', /C1.*?（(\d+) token/, byId.C1.sourceTokens],
    ['C2', /C2.*?（(\d+) 个 data-latex/, byId.C2.renderedMathElements],
    ['C3', /C3.*?（(\d+) 个显示标签/, byId.C3.origCount],
    ['C4', /C4.*?（(\d+) 个图号/, byId.C4.origFigures],
    ['C5', /C5.*?（(\d+) 条/, byId.C5.listed],
    ['B1', /B1.*?（(\d+) 块/, byId.B1.blockCount],
  ];
  for (const [id, re, jsonValue] of expectations) {
    const line = md.split(/\r?\n/).find((l) => l.includes(id));
    assert.ok(line, `报告应有 ${id} 行`);
    const m = line.match(re);
    assert.ok(m, `${id} 行应带计数`);
    assert.equal(Number(m[1]), jsonValue, `${id} 报告计数应等于 JSON 复现值`);
  }
});
