/* TK-107（D11-#14）：batch 原件备份须保留代际，重跑不覆盖上一代原件。
 * 核验卡: REVIEW-VERIFY TK-107。缺陷: copyFileSync 写固定名 backup/<文件名>，重跑即覆盖。
 * 纪律: 全部在系统临时目录隔离项目副本内跑 batch，绝不触碰真实 out/、src/content、backup/。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { makeProjectCopy, cleanProjectCopy, seedL3Original } from './project-copy-fixture.mjs';

const NODE = process.execPath;
const L3_BASENAME = '第3讲_一元函数微分学的概念_v3.html';

function generations(copy) {
  const root = path.join(copy, 'backup');
  return fs
    .readdirSync(root, { withFileTypes: true })
    .filter((e) => e.isDirectory() && e.name.startsWith('batch-'))
    .map((e) => e.name)
    .sort();
}

function runBatch(copy, srcDir) {
  const r = spawnSync(NODE, ['src/template/verify/batch.mjs', '--src', srcDir], { cwd: copy, encoding: 'utf8' });
  assert.equal(r.status, 0, `batch 应通过；stderr=${r.stderr}`);
  return JSON.parse(fs.readFileSync(path.join(copy, 'src/template/verify/reports/batch/summary.json'), 'utf8'));
}

test('TK-107: 备份落时间戳代际目录，改源重跑保留上一代，同内容重跑跳过', () => {
  const copy = makeProjectCopy('mlp-g15-tk107-backup');
  try {
    /* 清掉从真实仓库复制来的历史 batch 报告，避免静默读到旧快照。 */
    fs.rmSync(path.join(copy, 'src/template/verify/reports/batch'), { recursive: true, force: true });
    const original = seedL3Original(copy);
    const srcDir = path.join(copy, 'lecture-src');
    fs.mkdirSync(srcDir, { recursive: true });
    const srcFile = path.join(srcDir, L3_BASENAME);
    fs.copyFileSync(original, srcFile);
    const gen0Bytes = fs.readFileSync(srcFile);

    /* 第一代：备份须落 batch-<时间戳>/ 子目录，不再写平铺固定名。 */
    const s1 = runBatch(copy, srcDir);
    const g1 = generations(copy);
    console.log(`[TK-107] 第一代=${JSON.stringify(g1)}`);
    assert.equal(g1.length, 1, '首跑应产生一个时间戳代际目录');
    assert.equal(fs.existsSync(path.join(copy, 'backup', L3_BASENAME)), false, '不得再写平铺固定名覆盖');
    const first = path.join(copy, 'backup', g1[0], L3_BASENAME);
    assert.deepEqual(fs.readFileSync(first), gen0Bytes, '第一代备份须等于当时原件');
    assert.equal(s1.results[0].backedUp, true);
    assert.equal(s1.results[0].backupSkipped, false);

    /* 第二代：用户改原件后重跑，上一代原件须逐字保留。 */
    const gen1Bytes = Buffer.concat([gen0Bytes, Buffer.from('\n<!-- 用户编辑 -->\n', 'utf8')]);
    fs.writeFileSync(srcFile, gen1Bytes);
    const s2 = runBatch(copy, srcDir);
    const g2 = generations(copy);
    console.log(`[TK-107] 第二代=${JSON.stringify(g2)}`);
    assert.equal(g2.length, 2, '改源重跑应新增一代，不得覆盖旧代');
    assert.deepEqual(
      fs.readFileSync(path.join(copy, 'backup', g2[0], L3_BASENAME)),
      gen0Bytes,
      '上一代原件须逐字保留（回滚副本不丢）',
    );
    assert.deepEqual(fs.readFileSync(path.join(copy, 'backup', g2[1], L3_BASENAME)), gen1Bytes);
    assert.equal(s2.results[0].backupSkipped, false);

    /* 第三代：内容未变重跑 → 哈希相同跳过，不新增代际。 */
    const s3 = runBatch(copy, srcDir);
    const g3 = generations(copy);
    console.log(`[TK-107] 同内容重跑代际=${JSON.stringify(g3)} backupSkipped=${s3.results[0].backupSkipped}`);
    assert.deepEqual(g3, g2, '内容未变重跑不得新增代际');
    assert.equal(s3.results[0].backupSkipped, true, '哈希相同应跳过备份写入');
    assert.deepEqual(fs.readFileSync(path.join(copy, 'backup', g3[0], L3_BASENAME)), gen0Bytes);
  } finally {
    cleanProjectCopy(copy);
  }
});
