/* TK-106（D4a-#8 / D11-#13，含覆盖桩 be-perf-19）：batch 阻断时须带 verify 失败诊断。
 * 核验卡: REVIEW-VERIFY TK-106。缺陷: catch 只写 'verify-exit-nonzero'，summary.json 不说哪一项检查失败。
 * 纪律: 全部在系统临时目录隔离项目副本内跑 build/verify/batch，绝不触碰真实 out/、src/content、backup/。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { makeProjectCopy, cleanProjectCopy, seedL3Original } from './project-copy-fixture.mjs';

const NODE = process.execPath;
const L3_BASENAME = '第3讲_一元函数微分学的概念_v3.html';

test('TK-106: verify 真实失败输出经摘要提取出失败检查 id 与退出码', async () => {
  const copy = makeProjectCopy('mlp-g15-tk106-verify');
  try {
    const original = seedL3Original(copy);
    const build = spawnSync(NODE, ['src/template/build/build.mjs', '--dual', '--out', 'out/samples'], {
      cwd: copy,
      encoding: 'utf8',
    });
    assert.equal(build.status, 0, `副本 build:dual 应成功；stderr=${build.stderr}`);

    /* 篡改产物正文（注入一段文字）→ C1 序列对齐比对必报差异，取真实 verify 失败输出。 */
    const rebuilt = path.join(copy, 'out/samples/第3讲_一元函数微分学的概念.html');
    const html = fs.readFileSync(rebuilt, 'utf8');
    const tampered = html.replace('</main>', '<p>注入的额外文字</p></main>');
    assert.notEqual(tampered, html, '产物应含 </main> 供篡改');
    fs.writeFileSync(rebuilt, tampered, 'utf8');

    let err = null;
    try {
      execFileSync(
        NODE,
        [
          'src/template/verify/verify.mjs',
          '--source',
          original,
          '--rebuilt',
          rebuilt,
          '--manifest',
          'out/data/manifest-l3.json',
          '--missing',
          'out/data/missing-figures-l3.json',
        ],
        { cwd: copy, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
      );
    } catch (e) {
      err = e;
    }
    assert.ok(err, '篡改产物后 verify 应非零退出');
    assert.match(err.stdout, /✗\s*C1/, '真实 verify 输出应含 C1 失败行');
    console.log(`[TK-106] verify exit=${err.status} stderr=${String(err.stderr).trim().slice(0, 200)}`);

    const mod = await import(pathToFileURL(path.join(copy, 'src/template/verify/scripts/batch.mjs')).href);
    assert.equal(typeof mod.verifyFailureSummary, 'function', 'batch 应导出 verify 失败摘要函数');
    const summary = mod.verifyFailureSummary(err);
    console.log(`[TK-106] verifyFailureSummary=${summary}`);
    assert.match(summary, /C1/, '摘要须含失败检查 id');
    assert.match(summary, /exit=2/, '摘要须含退出码');
  } finally {
    cleanProjectCopy(copy);
  }
});

test('TK-106: 无 stdout/stderr 的异常给可操作摘要，不裸抛', async () => {
  const copy = makeProjectCopy('mlp-g15-tk106-noout');
  try {
    const mod = await import(pathToFileURL(path.join(copy, 'src/template/verify/scripts/batch.mjs')).href);
    const summary = mod.verifyFailureSummary(Object.assign(new Error('spawn ENOENT'), { status: null }));
    assert.match(summary, /verify-exit-nonzero/);
    assert.match(summary, /spawn ENOENT/);
  } finally {
    cleanProjectCopy(copy);
  }
});

test('TK-106: 异步 execFile 抛错以 code 携带退出码，摘要须同样认得', async () => {
  const copy = makeProjectCopy('mlp-g15-tk106-asynccode');
  try {
    const mod = await import(pathToFileURL(path.join(copy, 'src/template/verify/scripts/batch.mjs')).href);
    /* batch 的 run() 走异步 execFile（TK-123 并行所需），抛错形状是 code 而非 status。 */
    const err = Object.assign(new Error('Command failed'), { code: 2, stdout: '✗ C5 缺图清单完整\n', stderr: '' });
    const summary = mod.verifyFailureSummary(err);
    assert.match(summary, /exit=2/, '异步错误形状须取出退出码');
    assert.match(summary, /C5/);
  } finally {
    cleanProjectCopy(copy);
  }
});

test('TK-106: batch 阻断时 summary.json 的 verifySummary 带失败诊断，不再是裸 verify-exit-nonzero', () => {
  const copy = makeProjectCopy('mlp-g15-tk106-batch');
  try {
    /* 清掉从真实仓库复制来的历史 batch 报告，避免静默读到旧快照。 */
    fs.rmSync(path.join(copy, 'src/template/verify/reports/batch'), { recursive: true, force: true });
    const original = seedL3Original(copy);
    const srcDir = path.join(copy, 'lecture-src');
    fs.mkdirSync(srcDir, { recursive: true });
    fs.copyFileSync(original, path.join(srcDir, L3_BASENAME));

    /* 篡改桥 schema 枚举 → verify 契约门禁中止；build/extract 只读 chapters.json，不受影响，
     * 因此失败恰落在 batch 的 verify catch 分支。 */
    const schemaPath = path.join(copy, 'schema/bridge-protocol.schema.json');
    const schema = JSON.parse(fs.readFileSync(schemaPath, 'utf8'));
    schema.properties.type.enum = schema.properties.type.enum.filter((t) => t !== 'ready');
    fs.writeFileSync(schemaPath, JSON.stringify(schema, null, 2), 'utf8');

    const r = spawnSync(NODE, ['src/template/verify/batch.mjs', '--src', srcDir], { cwd: copy, encoding: 'utf8' });
    console.log(`[TK-106] batch exit=${r.status}`);
    assert.equal(r.status, 2, 'verify 阻断应使 batch exit2');
    const summaryPath = path.join(copy, 'src/template/verify/reports/batch/summary.json');
    const summary = JSON.parse(fs.readFileSync(summaryPath, 'utf8'));
    assert.equal(summary.blocked, 'l3');
    const row = summary.results.find((x) => x.key === 'l3');
    assert.equal(row.verifyPass, false);
    console.log(`[TK-106] row.verifySummary=${row.verifySummary}`);
    assert.notEqual(row.verifySummary, 'verify-exit-nonzero', '不得只留裸退出码标签');
    assert.match(row.verifySummary, /桥契约/, '摘要须带 verify stderr 的失败原因');
    assert.match(row.verifySummary, /exit=2/);
  } finally {
    cleanProjectCopy(copy);
  }
});
