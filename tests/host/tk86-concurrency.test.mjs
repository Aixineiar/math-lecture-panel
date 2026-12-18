/* TK-86（D10-#3 / D10-#4 / D11-#8，be-func-12 补验证，含 merged be-func-26）：并发/数据强制复现测试。
 * 核验卡 REVIEW-VERIFY TK-86：① 双 host 进程共享 projectDir 并发写复现损坏/丢失更新；
 * ② rename 阶段第二文件失败注入复现半套产物。夹具：系统临时目录双进程，跑完即删，不碰真实 data/。
 * 断言方向 = 修复后正确行为（TK-87 在 G13/W3 落地后自动转绿，无需改本测试）：
 * 修复前跑红取证，红态输出已随历史审查记录清理。
 * 场景①机理：两子进程先读 revision N（各自读缓存固化），屏障同步后同带 expectedRevision=N 写回；
 * 当前实现固定 tmp 名 + 无跨进程互斥，两边都写成功且主文件只留一边条目（丢失更新），
 * 大缓冲并发写同一 tmp 还可能拼坏 JSON 或 rename 抛裸 ENOENT。
 * 场景②机理：writeArtifacts 四产物逐文件 rename，第二目标被非空目录占用时 rename 必失败，
 * 当前 cleanup 只删暂存区，第一目标已换新 → 半套产物；正确行为是按已替换清单回滚（集合原子）。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { writeArtifacts } from '../../src/template/build/build.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const STORE_URL = pathToFileURL(path.join(ROOT, 'src', 'plugin', 'host', 'lib', 'store.mjs')).href;
const ISO = '2026-12-01T00:00:00.000Z';
const SEED_REV = 5;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function makeTmp(t, prefix) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

function seedMarks(root) {
  const dir = path.join(root, 'data', 'sidecar');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'marks.json'),
    JSON.stringify(
      {
        schemaVersion: '1.0.0',
        kind: 'marks',
        revision: SEED_REV,
        updatedAt: ISO,
        entries: [],
        lectures: {},
        ops: [],
      },
      null,
      2,
    ),
    'utf8',
  );
  return path.join(dir, 'marks.json');
}

/* 子进程脚本：读 revision → 就绪信号 → 等屏障 → 带读到的 revision 写回一条带标记的 entry。
 * 写盘结果（成功 revision / 失败分类码）落 resultFile 供父进程断言。 */
const CHILD_SRC = `
import fs from 'node:fs';
const [projectDir, marker, readyFile, barrierFile, resultFile, storeUrl, payloadBytes] = process.argv.slice(2);
const { Store } = await import(storeUrl);
const nap = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const finish = (obj) => { fs.writeFileSync(resultFile, JSON.stringify(obj)); };
try {
  const store = new Store({ projectDir, outDir: 'out', contentDir: 'src/content', sidecarDir: 'data/sidecar' });
  const current = store.readSidecar('marks');
  const baseRev = current.revision;
  fs.writeFileSync(readyFile, String(process.pid));
  let waited = 0;
  while (!fs.existsSync(barrierFile)) {
    nap(5); waited += 5;
    if (waited > 20000) throw new Error('barrier timeout');
  }
  const entry = {
    id: 'mk-' + marker, lecture: 'l1', blockId: 'l1-e1', quote: marker, createdAt: ${JSON.stringify(ISO)},
    note: 'x'.repeat(Number(payloadBytes) || 0),
  };
  const next = store.writeSidecar('marks', (draft) => ({ ...draft, entries: [...draft.entries, entry] }), baseRev);
  finish({ ok: true, revision: next.revision, baseRev });
} catch (err) {
  finish({ ok: false, code: err && err.code ? String(err.code) : null, message: String(err && err.message).slice(0, 300) });
}
`;

function spawnWriter(root, marker, payloadBytes) {
  const readyFile = path.join(root, `ready-${marker}`);
  const resultFile = path.join(root, `result-${marker}.json`);
  const barrierFile = path.join(root, 'barrier');
  const child = spawn(
    process.execPath,
    [path.join(root, 'child.mjs'), root, marker, readyFile, barrierFile, resultFile, STORE_URL, String(payloadBytes)],
    { cwd: root, stdio: ['ignore', 'ignore', 'pipe'] },
  );
  let stderr = '';
  child.stderr.on('data', (d) => {
    stderr += String(d);
  });
  const exited = new Promise((resolve) => child.on('exit', (code) => resolve(code)));
  return { child, readyFile, resultFile, exited, stderr: () => stderr };
}

async function waitReady(writers, deadlineMs) {
  const t0 = Date.now();
  while (writers.some((w) => !fs.existsSync(w.readyFile))) {
    if (Date.now() - t0 > deadlineMs) throw new Error('子进程就绪超时：' + writers.map((w) => w.stderr()).join('\n'));
    await sleep(10);
  }
}

async function runConcurrentWriters(t, payloadBytes) {
  const root = makeTmp(t, 'mlp-tk86-conc-');
  const mainFile = seedMarks(root);
  fs.writeFileSync(path.join(root, 'child.mjs'), CHILD_SRC, 'utf8');
  const writers = [spawnWriter(root, 'A', payloadBytes), spawnWriter(root, 'B', payloadBytes)];
  t.after(() => {
    for (const w of writers) w.child.kill();
  });
  await waitReady(writers, 20000);
  /* 两进程都已读到 revision N 并固化各自读缓存，屏障放行后同时写回。 */
  fs.writeFileSync(path.join(root, 'barrier'), 'go');
  const codes = await Promise.all(
    writers.map(
      (w) =>
        new Promise((resolve, reject) => {
          const timer = setTimeout(() => {
            w.child.kill();
            reject(new Error('子进程写盘超时'));
          }, 30000);
          w.exited.then(
            (code) => {
              clearTimeout(timer);
              resolve(code);
            },
            (err) => {
              clearTimeout(timer);
              reject(err);
            },
          );
        }),
    ),
  );
  const results = writers.map((w, i) => {
    assert.equal(codes[i], 0, `子进程 ${i} 异常退出（${codes[i]}）：${w.stderr()}`);
    assert.ok(fs.existsSync(w.resultFile), `子进程 ${i} 未落结果文件：${w.stderr()}`);
    return JSON.parse(fs.readFileSync(w.resultFile, 'utf8'));
  });
  const raw = fs.readFileSync(mainFile, 'utf8');
  return { results, raw };
}

/* 并发写安全不变量（修复后应恒成立）：
 * 主文件可解析；不允许两边都写成功却只推进一次 revision / 丢一边条目；
 * 失败方必须拿到分类错误码（sidecar/* 或 store/*），不得裸抛 ENOENT/EPERM 等 fs 错误。 */
function assertConcurrentSafety(results, raw) {
  let final = null;
  let parseErr = null;
  try {
    final = JSON.parse(raw);
  } catch (err) {
    parseErr = err;
  }
  assert.equal(parseErr, null, `并发写后主文件必须是合法 JSON（损坏复现：${parseErr && parseErr.message}）`);
  const ok = results.filter((r) => r.ok);
  const bad = results.filter((r) => !r.ok);
  if (ok.length === 2) {
    assert.equal(
      final.revision,
      SEED_REV + 2,
      `两边都写成功必须串行推进两次 revision（实得 ${final.revision}，丢失更新：一边覆盖另一边）`,
    );
    const ids = final.entries.map((e) => e.id);
    assert.ok(
      ids.includes('mk-A') && ids.includes('mk-B'),
      `两边都写成功必须两条条目都在（实得 ${JSON.stringify(ids)}，丢失更新）`,
    );
  } else {
    assert.equal(ok.length, 1, '并发写至少一边应成功');
    assert.equal(final.revision, SEED_REV + 1);
    const winner = ok[0];
    const ids = final.entries.map((e) => e.id);
    assert.ok(ids.length === 1 && ids[0].startsWith('mk-'), '主文件应恰含胜者一条条目');
    assert.equal(winner.revision, SEED_REV + 1);
    for (const b of bad) {
      assert.ok(
        b.code && /^(sidecar|store)\//.test(b.code),
        `失败方应拿分类错误码（乐观锁拒绝），实得 ${b.code}：${b.message}`,
      );
    }
  }
}

test('TK-86①: 双进程共享 projectDir 并发写不得丢失更新/损坏主文件（D10-#3，小载荷）', async (t) => {
  const { results, raw } = await runConcurrentWriters(t, 0);
  assertConcurrentSafety(results, raw);
});

test('TK-86①: 双进程大缓冲并发写同一固定 tmp 不得拼坏 JSON/裸抛 fs 错误（D10-#3，4MiB 载荷）', async (t) => {
  const { results, raw } = await runConcurrentWriters(t, 4 * 1024 * 1024);
  assertConcurrentSafety(results, raw);
});

test('TK-86②: writeArtifacts rename 第二文件失败不得留半套产物（D10-#4/D11-#8，占用注入）', (t) => {
  const root = makeTmp(t, 'mlp-tk86-rename-');
  const outDir = path.join(root, 'out');
  const manifestDir = path.join(root, 'out', 'data');
  fs.mkdirSync(manifestDir, { recursive: true });
  /* 旧产物：第一目标已有旧内容；第二目标被非空目录占用，renameSync(file→dir) 必失败（跨平台确定）。 */
  fs.writeFileSync(path.join(outDir, 'lecture.html'), 'OLD-HTML', 'utf8');
  fs.mkdirSync(path.join(manifestDir, 'manifest-l3.json'), { recursive: true });
  fs.writeFileSync(path.join(manifestDir, 'manifest-l3.json', 'occupant.txt'), 'occupied', 'utf8');

  const artifacts = {
    htmlOut: '<html><body>NEW-HTML</body></html>',
    manifest: { schemaVersion: '1.0.0', lecture: { key: 'l3' }, blocks: [] },
    missingFigures: { schemaVersion: '1.0.0', figures: [] },
    index: { schemaVersion: '1.0.0', lectures: [], chapters: [] },
  };
  const paths = {
    outDir,
    manifestDir,
    fileName: 'lecture.html',
    manifestFile: 'manifest-l3.json',
    missingFile: 'missing-figures-l3.json',
  };
  assert.throws(() => writeArtifacts(paths, artifacts, {}), '第二目标被占用，rename 阶段应失败');

  /* 集合原子：中途失败时已替换的第一目标必须回滚旧内容，不得 html 换新而 manifest/index 仍旧。 */
  assert.equal(
    fs.readFileSync(path.join(outDir, 'lecture.html'), 'utf8'),
    'OLD-HTML',
    'rename 中途失败：已替换目标须回滚（当前实现留半套产物，D10-#4 复现点）',
  );
  /* 暂存区清理（既有行为，保持）。 */
  const leftover = [outDir, manifestDir].filter(
    (d) => fs.existsSync(d) && fs.readdirSync(d).some((n) => n.startsWith('.mlp-staging')),
  );
  assert.equal(leftover.length, 0, 'staging 临时目录应已清理');
});
