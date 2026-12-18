/* TK-103（D11-#8）：batch 路径参数化与死参数清理。
 * 覆盖发现: D11-#8 / BEPIPE-#14。核验卡: REVIEW-VERIFY TK-103。
 * 要点: 源目录去硬编码本机路径（--src / 环境变量）；目录缺失给友好报错；--skip-perf 死参数移除。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { parseArgs, resolveSourceDir, assertSourceDir, KNOWN_FLAGS, USAGE } from '../../src/template/verify/batch.mjs';
import { makeProjectCopy, cleanProjectCopy } from './project-copy-fixture.mjs';

/* ST-18：固定名缺失目录改每次进程运行唯一，避免与并发同文件/残留目录互相误删或误判存在。 */
const RUN_TAG = `${process.pid}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

test('TK-103: --src 入参优先，环境变量兜底；未传走候选链，缺失由 assertSourceDir 受控报错', () => {
  assert.equal(resolveSourceDir({ src: 'D:/explicit/src' }, {}), path.resolve('D:/explicit/src'));
  assert.equal(resolveSourceDir({}, { MLP_SRC_DIR: 'D:/env/src' }), path.resolve('D:/env/src'));
  const fallback = resolveSourceDir({}, {});
  assert.ok(fallback, '未传入参/环境变量时返回候选目录，交由 assertSourceDir 校验');
  assert.throws(
    () => assertSourceDir(path.join(process.cwd(), 'tests', '.tmp', `mlp-tk103-no-such-dir-resolve-${RUN_TAG}`)),
    /源目录/,
  );
});

test('TK-103: readdir 在受控分支内；缺失目录不抛未捕获底层异常', () => {
  const missing = path.join(process.cwd(), 'tests', '.tmp', `mlp-tk103-no-such-dir-${RUN_TAG}`);
  fs.rmSync(missing, { force: true });
  assert.throws(() => assertSourceDir(resolveSourceDir({ src: missing }, {})), /不存在|不可读|源目录/);
});

test('TK-103: --skip-perf 为已移除死参数，不在已知参数表内', () => {
  assert.ok(!KNOWN_FLAGS.includes('skip-perf'));
  const argv = ['--skip-perf', '--src', 'D:/x'];
  const args = parseArgs(argv);
  assert.equal(args.src, 'D:/x');
  assert.ok(!USAGE.includes('skip-perf'), '用法说明不应再出现死参数');
});

/* ── TK-22（D11-#3 / be-perf-09 复现）：batch 空源守卫 ─────────────────────────
 * 核验卡: REVIEW-VERIFY TK-22。前置修复 TK-23（逐候选查讲义文件数 + files=[] exit2 + 空跑跳过聚合）。
 * 缺陷: resolveSourceDir 首个存在候选即选中（空目录也选）；main 无 files=[] 守卫，
 *       空跑给「全部通过」假信号并把全局 missing-figures.json 清成 0 条，污染后续 verify C5。
 * 纪律: 全部在系统临时目录隔离副本内跑，绝不触碰真实 out/、src/content、backup/。 */

test('TK-22: 首个存在候选为空目录时不应被选中（当前红）', async () => {
  const copy = makeProjectCopy('mlp-tk22-resolve');
  try {
    /* 第一候选 backup 存在但为空；第二候选含讲义文件。 */
    fs.mkdirSync(path.join(copy, 'backup'), { recursive: true });
    const second = path.join(copy, 'backup/pre-replace-20261130-102442-867/original');
    fs.mkdirSync(second, { recursive: true });
    fs.writeFileSync(
      path.join(second, '第1讲.html'),
      '<html><head><title>第1讲 x</title></head><body>x</body></html>',
      'utf8',
    );
    const mod = await import(pathToFileURL(path.join(copy, 'src/template/verify/scripts/batch.mjs')).href);
    const chosen = mod.resolveSourceDir({}, {});
    console.log(`[TK-22] resolveSourceDir 选中=${chosen}`);
    assert.notEqual(chosen, path.join(copy, 'backup'), '空目录候选不应被选中');
    assert.equal(chosen, second, '应选中含讲义文件的第二候选');
  } finally {
    cleanProjectCopy(copy);
  }
});

test('TK-22: 空源目录裸跑 batch 应 exit2 且不覆盖全局缺图清单（当前红）', () => {
  const copy = makeProjectCopy('mlp-tk22-empty-run');
  try {
    const emptySrc = path.join(copy, 'empty-src');
    fs.mkdirSync(emptySrc, { recursive: true });
    /* 预置全局缺图清单哨兵，验证空跑是否覆盖。 */
    const dataDir = path.join(copy, 'out/data');
    fs.mkdirSync(dataDir, { recursive: true });
    const globalMissing = path.join(dataDir, 'missing-figures.json');
    const sentinel = {
      schemaVersion: '1.0.0',
      figures: [{ lecture: 'l3', figure: '图3-1', blockId: 'l3-fig-001', context: '哨兵', references: 1 }],
    };
    fs.writeFileSync(globalMissing, JSON.stringify(sentinel, null, 2), 'utf8');
    const before = fs.readFileSync(globalMissing, 'utf8');

    const r = spawnSync(process.execPath, ['src/template/verify/batch.mjs', '--src', emptySrc], {
      cwd: copy,
      encoding: 'utf8',
    });
    console.log(`[TK-22] 空源 batch exit=${r.status}`);
    console.log(`[TK-22] batch stdout tail=${(r.stdout || '').slice(-300)}`);
    const after = fs.readFileSync(globalMissing, 'utf8');

    assert.equal(r.status, 2, '空源集（files=[]）应 exit2，不得给「全部通过」假信号');
    assert.equal(after, before, '空跑不得覆盖 missing-figures.json');
  } finally {
    cleanProjectCopy(copy);
  }
});
