/* TK-123（D9-#16）：batch 讲次级并行 + 索引末尾按 key 归并一次。
 * 核验卡: REVIEW-VERIFY TK-123。缺陷: 15 讲全串行、每讲 3 次进程 spawn；
 *   讲次间唯一共享写点是 build 的 mergeIndex → out/data/manifest.json，并行须把索引收口到串行段。
 * 纪律: 全部在系统临时目录隔离项目副本内跑 batch，绝不触碰真实 out/、src/content、backup/。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { makeProjectCopy, cleanProjectCopy, REPO_ROOT } from './project-copy-fixture.mjs';
import { lectureNoFromName, LECTURE_FILE_RE } from '../../src/shared/constants.mjs';
import { KNOWN_FLAGS, USAGE } from '../../src/template/verify/batch.mjs';

const NODE = process.execPath;
const ORIGINALS = path.join(REPO_ROOT, 'backup/pre-replace-20261130-102442-867/original');
/* 夹具讲次取已核实保真可过的 6 讲（探针 evidence/qoder-g15/tk123-lecture-map.txt）：
 * l1/l6/l11/l12 因既有图号占位/缺图清单缺口阻断 C4/C5，属内容管线问题，不在本卡作用域，
 * 选讲避开以免把并行断言耦合到无关的内容缺陷上。 */
const PICK_NUMBERS = [2, 3, 4, 5, 7, 8];

/* 隔离副本 + 清掉从真实仓库复制来的历史 batch 报告：
 * 否则本批若未写 summary.json，断言会静默读到 2026-11-29 那份 15 讲旧快照。 */
function freshCopy(name) {
  const copy = makeProjectCopy(name);
  fs.rmSync(path.join(copy, 'src/template/verify/reports/batch'), { recursive: true, force: true });
  return copy;
}

function seedLectures(copy) {
  const srcDir = path.join(copy, 'lecture-src');
  fs.mkdirSync(srcDir, { recursive: true });
  const files = fs
    .readdirSync(ORIGINALS)
    .filter((f) => LECTURE_FILE_RE.test(f) && f.toLowerCase().endsWith('.html'))
    .filter((f) => PICK_NUMBERS.includes(lectureNoFromName(f)))
    .sort((a, b) => lectureNoFromName(a) - lectureNoFromName(b));
  assert.equal(files.length, PICK_NUMBERS.length, '原件目录应提供夹具所需讲次');
  for (const f of files) fs.copyFileSync(path.join(ORIGINALS, f), path.join(srcDir, f));
  return srcDir;
}

/* 预置既有全局索引：含未参与本批的 l15 条目，验证归并只替换本批 key、不丢既有讲次。 */
function seedIndex(copy) {
  const chapters = JSON.parse(fs.readFileSync(path.join(copy, 'schema/chapters.json'), 'utf8'));
  const dir = path.join(copy, 'out/data');
  fs.mkdirSync(dir, { recursive: true });
  const index = {
    schemaVersion: '1.0.0',
    generatedAt: '2026-11-30T00:00:00.000Z',
    lectures: [
      {
        number: 15,
        key: 'l15',
        title: '微分方程',
        chapterId: null,
        sourceFile: '第15讲 微分方程.html',
        outputFile: '第15讲 微分方程.html',
        manifestFile: 'manifest-l15.json',
        blockCount: 1,
        exampleCount: 0,
      },
    ],
    chapters: chapters.chapters.map((c) => ({ id: c.id, title: c.title, lectures: c.lectures })),
  };
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(index, null, 2), 'utf8');
}

function runBatch(copy, srcDir, extra = []) {
  const started = Date.now();
  const r = spawnSync(NODE, ['src/template/verify/batch.mjs', '--src', srcDir, ...extra], {
    cwd: copy,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  return { ms: Date.now() - started, r };
}

function readSummary(copy) {
  return JSON.parse(fs.readFileSync(path.join(copy, 'src/template/verify/reports/batch/summary.json'), 'utf8'));
}

function indexWithoutStamp(copy) {
  const index = JSON.parse(fs.readFileSync(path.join(copy, 'out/data/manifest.json'), 'utf8'));
  delete index.generatedAt;
  return index;
}

function stagingLeftovers(copy) {
  const dir = path.join(copy, 'out/data');
  return fs.readdirSync(dir).filter((n) => n.startsWith('.batch-'));
}

test('TK-123: --jobs 进入已知参数表与用法，非法值受控报错', () => {
  assert.ok(KNOWN_FLAGS.includes('jobs'), '--jobs 应登记为已知参数');
  assert.match(USAGE, /--jobs/, '用法说明应含 --jobs');
  const copy = freshCopy('mlp-g15-tk123-jobs');
  try {
    const srcDir = seedLectures(copy);
    const r = spawnSync(NODE, ['src/template/verify/batch.mjs', '--src', srcDir, '--jobs', '0'], {
      cwd: copy,
      encoding: 'utf8',
    });
    assert.equal(r.status, 2, '--jobs 0 应受控 exit2');
    assert.match(r.stderr, /jobs/, '错误消息应点名 --jobs');
  } finally {
    cleanProjectCopy(copy);
  }
});

test('TK-123: 讲次并行墙钟低于串行，产物与索引归并逐字一致', () => {
  const serial = freshCopy('mlp-g15-tk123-serial');
  const parallel = freshCopy('mlp-g15-tk123-parallel');
  try {
    const srcSerial = seedLectures(serial);
    const srcParallel = seedLectures(parallel);
    seedIndex(serial);
    seedIndex(parallel);

    const a = runBatch(serial, srcSerial, ['--jobs', '1']);
    const b = runBatch(parallel, srcParallel, ['--jobs', '4']);
    console.log(`[TK-123] 串行(--jobs 1) 墙钟=${a.ms}ms exit=${a.r.status}`);
    console.log(`[TK-123] 并行(--jobs 4) 墙钟=${b.ms}ms exit=${b.r.status}`);
    assert.equal(a.r.status, 0, `串行 batch 应通过；stderr=${a.r.stderr}`);
    assert.equal(b.r.status, 0, `并行 batch 应通过；stderr=${b.r.stderr}`);

    const sa = readSummary(serial);
    const sb = readSummary(parallel);
    console.log(`[TK-123] summary 来源 serial=${sa.sourceDir} parallel=${sb.sourceDir}`);
    assert.equal(sa.sourceDir, srcSerial, 'summary 须出自本批本副本，不得读到历史快照');
    assert.equal(sb.sourceDir, srcParallel, 'summary 须出自本批本副本，不得读到历史快照');
    assert.equal(sa.total, PICK_NUMBERS.length);
    assert.equal(sb.total, PICK_NUMBERS.length);
    assert.equal(sa.processed, PICK_NUMBERS.length);
    assert.equal(sb.processed, PICK_NUMBERS.length);
    assert.equal(sa.allPass, true);
    assert.equal(sb.allPass, true);
    assert.equal(sa.aggregateWritten, true);
    assert.equal(sb.aggregateWritten, true);
    assert.deepEqual(
      sb.results.map((r) => r.key),
      sa.results.map((r) => r.key),
      '结果须按讲次升序且与串行一致',
    );

    /* 索引归并一致：本批 6 讲齐全 + 未参与本批的 l15 条目保留。 */
    const ia = indexWithoutStamp(serial);
    const ib = indexWithoutStamp(parallel);
    assert.deepEqual(ib, ia, '并行与串行的全局索引（除时间戳）须逐字一致');
    assert.deepEqual(
      ib.lectures.map((l) => l.key),
      ['l2', 'l3', 'l4', 'l5', 'l7', 'l8', 'l15'],
    );
    assert.equal(ib.lectures.length, PICK_NUMBERS.length + 1, '不得丢既有讲次，也不得重复登记');

    /* 逐讲产物与清单字节一致。 */
    for (const r of sa.results) {
      for (const rel of [
        `out/lectures/${r.outputFile}`,
        `out/data/manifest-${r.key}.json`,
        `out/data/missing-figures-${r.key}.json`,
      ]) {
        assert.deepEqual(
          fs.readFileSync(path.join(parallel, rel)),
          fs.readFileSync(path.join(serial, rel)),
          `${rel} 并行产物须与串行逐字一致`,
        );
      }
    }
    assert.deepEqual(
      fs.readFileSync(path.join(parallel, 'out/data/missing-figures.json')),
      fs.readFileSync(path.join(serial, 'out/data/missing-figures.json')),
      '全局缺图聚合须一致',
    );
    assert.deepEqual(stagingLeftovers(parallel), [], '并行私有 manifest 目录须清理干净');
    assert.deepEqual(stagingLeftovers(serial), []);
    assert.ok(b.ms < a.ms, `并行墙钟应低于串行：并行=${b.ms}ms 串行=${a.ms}ms`);
  } finally {
    cleanProjectCopy(serial);
    cleanProjectCopy(parallel);
  }
});

test('TK-123: 阻断即停止取新任务，blocked 取最小讲次，部分结果不覆盖全局缺图清单', () => {
  const copy = freshCopy('mlp-g15-tk123-blocked');
  try {
    const srcDir = seedLectures(copy);
    seedIndex(copy);
    const globalMissing = path.join(copy, 'out/data/missing-figures.json');
    const sentinel = {
      schemaVersion: '1.0.0',
      figures: [{ lecture: 'l15', figure: '图15-1', blockId: 'l15-fig-001' }],
    };
    fs.writeFileSync(globalMissing, JSON.stringify(sentinel, null, 2), 'utf8');
    const before = fs.readFileSync(globalMissing, 'utf8');

    /* 篡改桥 schema → 每讲 verify 契约门禁中止，失败恰落在 verify 分支。 */
    const schemaPath = path.join(copy, 'schema/bridge-protocol.schema.json');
    const schema = JSON.parse(fs.readFileSync(schemaPath, 'utf8'));
    schema.properties.type.enum = schema.properties.type.enum.filter((t) => t !== 'ready');
    fs.writeFileSync(schemaPath, JSON.stringify(schema, null, 2), 'utf8');

    const { r } = runBatch(copy, srcDir, ['--jobs', '4']);
    console.log(`[TK-123] 阻断批 exit=${r.status}`);
    assert.equal(r.status, 2);
    const s = readSummary(copy);
    console.log(
      `[TK-123] blocked=${s.blocked} processed=${s.processed}/${s.total} aggregateWritten=${s.aggregateWritten}`,
    );
    assert.equal(s.blocked, 'l2', 'blocked 须取最小失败讲次，保证可复现');
    /* 任务池宽度的确定性取证：全讲必阻断时，4 路池恰有 4 讲在途收尾后停止取新任务。 */
    assert.equal(s.processed, 4, '--jobs 4 应有 4 讲在途，证明讲次级并行生效（串行恒为 1）');
    assert.ok(s.processed < s.total, '阻断后不得继续取新讲次');
    assert.equal(s.allPass, false);
    assert.equal(s.aggregateWritten, false);
    assert.equal(fs.readFileSync(globalMissing, 'utf8'), before, '部分结果不得覆盖既有全局缺图清单');
    assert.deepEqual(stagingLeftovers(copy), [], '阻断批也须清理私有 manifest 目录');
    const index = JSON.parse(fs.readFileSync(path.join(copy, 'out/data/manifest.json'), 'utf8'));
    assert.ok(
      index.lectures.some((l) => l.key === 'l15'),
      '归并须保留未参与本批的既有讲次',
    );

    /* 单路对照：--jobs 1 即串行语义，阻断后只处理 1 讲。 */
    const narrow = runBatch(copy, srcDir, ['--jobs', '1']);
    assert.equal(narrow.r.status, 2);
    const sn = readSummary(copy);
    console.log(`[TK-123] 单路对照 processed=${sn.processed} blocked=${sn.blocked}`);
    assert.equal(sn.processed, 1, '--jobs 1 应保持串行：阻断即停');
    assert.equal(sn.blocked, 'l2');
    assert.equal(fs.readFileSync(globalMissing, 'utf8'), before);
  } finally {
    cleanProjectCopy(copy);
  }
});
