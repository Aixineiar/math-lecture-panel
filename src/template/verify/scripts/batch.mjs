/* P4 批量：15 讲抽取 → 双风格构建 → 保真硬门禁 → 备份 → 汇总。
 * 任何一讲保真非 0 差异即阻断（退出码 2），不再取新讲次。原目录不动，原件按代际复制进 backup/。
 * 讲次级并行（TK-123 / D9-#16）：--jobs N 路任务池，缺省 4 路；全局索引收口到批次末尾按 key 归并一次。
 * 用法：node batch.mjs [--src 源目录] [--jobs N]（源目录亦可由环境变量 MLP_SRC_DIR 指定）。
 * 写 scope：out/、backup/、src/content/（抽取覆写每讲 content.json）、src/template/verify/reports/batch/。不碰 styles/ 与 client/。
 *
 * 本文件为脚本主体；根目录 batch.mjs 为入口转发壳（TK-77）。
 * 源目录去硬编码本机路径（TK-103 / D11-#8）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { recognizeFolder } from '../../../shared/recognition.mjs';
import { parseArgs } from '../../../shared/args.mjs';
import { readJson } from '../../../shared/read-json.mjs';
import { lectureNoFromName, LECTURE_FILE_RE, SCHEMA_VERSION } from '../../../shared/constants.mjs';
import { originalCandidates } from '../../../shared/source-candidates.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const __filename = fileURLToPath(import.meta.url);
const ROOT = path.resolve(__dirname, '../../../..');
const NODE = process.execPath;
const execFileAsync = promisify(execFile);

export const KNOWN_FLAGS = ['src', 'jobs'];
export const USAGE = '用法：node batch.mjs [--src 源目录] [--jobs N]（源目录亦可由环境变量 MLP_SRC_DIR 指定）';

export { parseArgs };

/* 源目录候选位置由 shared/source-candidates.mjs 单源供给（TK-160）。 */

/* 讲义文件清单：文件名含「第N讲」且扩展名 .html，按讲次序号升序（候选探测与 main 同一口径）。 */
function lectureFilesIn(dir) {
  return fs
    .readdirSync(dir)
    .filter((f) => LECTURE_FILE_RE.test(f) && f.toLowerCase().endsWith('.html'))
    .sort((a, b) => lectureNoFromName(a) - lectureNoFromName(b));
}

/* 源目录解析：--src / 环境变量 MLP_SRC_DIR 优先；未传时按候选链逐个检查讲义文件数，
 * 选中首个含讲义文件的目录（TK-23 / D11-#3：存在但为空或只含子目录的候选不选中，避免空源假信号）；
 * 全部候选无讲义文件时返回首个候选，由 assertSourceDir 与空集守卫受控报错 + 退出码 2。 */
export function resolveSourceDir(args, env = process.env) {
  const raw = args.src || env.MLP_SRC_DIR;
  if (raw) return path.resolve(raw);
  const candidates = originalCandidates(ROOT);
  for (const p of candidates) {
    try {
      if (fs.statSync(p).isDirectory() && lectureFilesIn(p).length > 0) return p;
    } catch {
      /* 候选缺失/不可读：跳过，试下一个 */
    }
  }
  return candidates[0];
}

/* 子进程异步执行（TK-123）：execFileSync 会阻塞事件循环，讲次级并行必须用异步 spawn，
 * 否则任务池仍是串行。失败抛错带 stdout/stderr/status，供 verifyFailureSummary 取诊断。 */
function run(script, argv) {
  return execFileAsync(NODE, [path.join(ROOT, script), ...argv], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
}

/* 讲次并发路数（TK-123）：--jobs N，缺省 4 路；须为正整数，非法值由 main 受控分支报错退出 2。 */
const DEFAULT_JOBS = 4;

function resolveJobs(args) {
  if (args.jobs == null || args.jobs === true) return DEFAULT_JOBS;
  const n = Number(args.jobs);
  if (!Number.isInteger(n) || n < 1) throw new Error(`--jobs 须为正整数：${args.jobs}`);
  return n;
}

/* 任务池：limit 路并发消费 items，shouldStop 为真时不再取新任务，在途任务自然收尾。
 * 返回与 items 等长的稀疏数组（未消费位为 undefined），由调用方按讲次序号收口排序。 */
async function runPool(items, limit, worker, shouldStop) {
  const out = new Array(items.length);
  let next = 0;
  async function lane() {
    for (;;) {
      if (shouldStop()) return;
      const i = next;
      next += 1;
      if (i >= items.length) return;
      out[i] = await worker(items[i]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane));
  return out;
}

/* verify 失败诊断摘要（TK-106 / D4a-#8、D11-#13）：子进程抛错带 stdout/stderr，
 * 取失败检查 id 列表与退出码，阻断时 summary 能直接定位是哪一项保真检查未过；
 * verify 早期中止（风格/契约/缺文件）没有检查行时，取 stderr 首行原因。
 * 退出码两种形状都要认：execFileSync 抛错带 status，异步 execFile 抛错带 code。 */
export function verifyFailureSummary(err) {
  const stdout = String((err && err.stdout) || '');
  const stderr = String((err && err.stderr) || '');
  const rawExit = err && (err.status != null ? err.status : err.code);
  const exit = rawExit != null ? rawExit : 'null';
  const ids = new Set();
  for (const m of stdout.matchAll(/✗\s+([A-Z]\d+)/g)) ids.add(m[1]);
  const tail = stderr.match(/项未通过：([A-Z0-9, ]+)/);
  if (tail) for (const id of tail[1].split(',')) if (id.trim()) ids.add(id.trim());
  const reason = ids.size
    ? `失败检查 ${[...ids].sort().join(', ')}`
    : (stderr.trim() || stdout.trim() || (err && err.message) || '无输出').split(/\r?\n/)[0].slice(0, 200);
  return `verify-exit-nonzero exit=${exit} ${reason}`;
}

/* 校验源目录存在且为目录（main 入口受控分支调用；缺失给友好错误）。 */
export function assertSourceDir(dir) {
  let stat;
  try {
    stat = fs.statSync(dir);
  } catch {
    throw new Error(`源目录不存在或不可读：${dir}`);
  }
  if (!stat.isDirectory()) throw new Error(`源目录不是目录：${dir}`);
  return dir;
}

/* 原件备份代际（TK-107 / D11-#14）：写 backup/<批次时间戳>/<文件名>，不再固定名覆盖。
 * 与既有代（含旧平铺格式 backup/<文件名>）哈希相同则跳过，重跑不丢上一代原件。 */
function sha256Of(file) {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function backupOriginal(srcPath, basename, stamp) {
  const backupRoot = path.join(ROOT, 'backup');
  const srcHash = sha256Of(srcPath);
  const candidates = [path.join(backupRoot, basename)];
  for (const e of fs.readdirSync(backupRoot, { withFileTypes: true })) {
    if (e.isDirectory()) candidates.push(path.join(backupRoot, e.name, basename));
  }
  for (const p of candidates) {
    if (fs.existsSync(p) && sha256Of(p) === srcHash) return { file: p, skipped: true };
  }
  const destDir = path.join(backupRoot, stamp);
  fs.mkdirSync(destDir, { recursive: true });
  const dest = path.join(destDir, basename);
  fs.copyFileSync(srcPath, dest);
  return { file: dest, skipped: false };
}

async function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  let SRC_DIR;
  let jobs;
  try {
    SRC_DIR = assertSourceDir(resolveSourceDir(args));
    jobs = resolveJobs(args);
  } catch (err) {
    console.error(USAGE);
    console.error('错误：' + err.message);
    process.exit(2);
  }

  let chapters;
  let files;
  try {
    chapters = readJson(path.join(ROOT, 'schema/chapters.json')).chapters;
    files = lectureFilesIn(SRC_DIR);
  } catch (err) {
    console.error('错误：读取源目录失败：' + err.message);
    process.exit(2);
  }

  /* 空源守卫（TK-23 / D11-#3）：无讲义文件即退出 2，不写任何产物，
   * 避免「全部通过」假信号与空集覆盖全局缺图清单。 */
  if (files.length === 0) {
    console.error(USAGE);
    console.error(`错误：源目录无讲义文件（第N讲*.html）：${SRC_DIR}`);
    process.exit(2);
  }

  const batchDir = path.join(ROOT, 'src/template/verify/reports/batch');
  fs.mkdirSync(path.join(ROOT, 'out/lectures'), { recursive: true });
  fs.mkdirSync(path.join(ROOT, 'out/data'), { recursive: true });
  fs.mkdirSync(path.join(ROOT, 'backup'), { recursive: true });
  fs.mkdirSync(batchDir, { recursive: true });

  /* 本批次备份代际名（TK-107）：全批共用一个时间戳，同批各讲落同一代目录。 */
  const backupStamp = 'batch-' + new Date().toISOString().replace(/[-:]/g, '').replace('.', '');

  /* 讲次级并行（TK-123 / D9-#16）：extract→build→verify 讲次间互不依赖，按任务池并发。
   * 每讲用私有 manifest 目录，避免 build 的 mergeIndex 并发读改写同一 out/data/manifest.json 丢更新；
   * 全局索引与 per-lecture 清单的发布收口到批次末尾串行段。 */
  const stageDirs = [];
  let stop = false;

  async function processLecture(f) {
    const n = lectureNoFromName(f);
    const key = `l${n}`;
    const srcPath = path.join(SRC_DIR, f);
    const row = { number: n, key, sourceFile: f };
    const stageRel = `out/data/.batch-${key}`;
    stageDirs.push(path.join(ROOT, stageRel));
    try {
      /* 1 抽取 */
      const { stdout: exOut } = await run('src/template/build/extract.mjs', [
        '--source',
        srcPath,
        '--out',
        'src/content',
      ]);
      const exJson = JSON.parse(exOut.slice(exOut.indexOf('{')));
      row.blocks = exJson.blocks;
      row.byType = exJson.byType;
      const content = readJson(path.join(ROOT, 'src/content', key, 'content.json'));
      row.outputFile = content.lecture.outputFile;
      row.missingFigures = content.missingFigures.length;

      /* 2 双风格构建 → out/lectures（清单落本讲私有目录） */
      const { stdout: buildOut } = await run('src/template/build/build.mjs', [
        '--dual',
        '--content',
        `src/content/${key}`,
        '--out',
        'out/lectures',
        '--name',
        row.outputFile,
        '--manifest-dir',
        stageRel,
      ]);
      const buildJson = JSON.parse(buildOut.slice(buildOut.indexOf('{')));
      row.bytes = buildJson.bytes;
      row.mathCount = buildJson.mathCount;
      row.mathErrors = buildJson.mathErrors;
      row.cdnResidue = buildJson.cdnResidue;

      /* 3 保真硬门禁 */
      let verifyPass = true;
      let verifySummary = '';
      try {
        await run('src/template/verify/verify.mjs', [
          '--source',
          srcPath,
          '--rebuilt',
          `out/lectures/${row.outputFile}`,
          '--manifest',
          `${stageRel}/manifest-${key}.json`,
          '--missing',
          `${stageRel}/missing-figures-${key}.json`,
          '--out',
          `src/template/verify/reports/batch/report-${key}.json`,
          '--label',
          key,
        ]);
      } catch (err) {
        verifyPass = false;
        verifySummary = verifyFailureSummary(err);
      }
      row.verifyPass = verifyPass;
      row.verifySummary = verifySummary;

      /* 4 备份原件（回滚副本，按代际保留） */
      const backup = backupOriginal(srcPath, f, backupStamp);
      row.backedUp = true;
      row.backupPath = path.relative(ROOT, backup.file);
      row.backupSkipped = backup.skipped;

      console.log(
        `[${key}] blocks=${row.blocks} math=${row.mathCount} err=${row.mathErrors.length} cdn=${row.cdnResidue.length} verify=${verifyPass ? 'PASS' : 'FAIL'} ${verifySummary}`,
      );
      if (!verifyPass || row.mathErrors.length || row.cdnResidue.length) {
        console.error(`阻断：${key} 保真/渲染/CDN 未过，停止取新讲次。`);
      }
      return row;
    } catch (e) {
      row.error = String(e.message || e).slice(0, 500);
      console.error(`阻断：${key} 异常 ${row.error}`);
      return row;
    }
  }

  const isBlockedRow = (r) =>
    Boolean(r.error) || !r.verifyPass || (r.mathErrors || []).length > 0 || (r.cdnResidue || []).length > 0;

  let results = [];
  let blocked = null;
  try {
    const rows = await runPool(
      files,
      jobs,
      async (f) => {
        const row = await processLecture(f);
        if (isBlockedRow(row)) stop = true;
        return row;
      },
      () => stop,
    );
    /* 结果按讲次升序收口，blocked 取最小失败讲次，保证并行下报告可复现。 */
    results = rows.filter(Boolean).sort((a, b) => a.number - b.number);
    blocked = results.find(isBlockedRow) || null;

    /* 5 索引归并（TK-123）：批次末尾按 key 一次性归并 out/data/manifest.json，
     * 只替换本批讲次条目，未参与本批的既有讲次原样保留；per-lecture 清单同段发布到 out/data。 */
    const dataDir = path.join(ROOT, 'out/data');
    const indexPath = path.join(dataDir, 'manifest.json');
    const index = readJson(indexPath, null) || { schemaVersion: SCHEMA_VERSION, generatedAt: '', lectures: [] };
    for (const r of results) {
      const stageDir = path.join(dataDir, `.batch-${r.key}`);
      const stageIndex = readJson(path.join(stageDir, 'manifest.json'), null);
      const entry = stageIndex && stageIndex.lectures.find((l) => l.key === r.key);
      if (entry) index.lectures = index.lectures.filter((l) => l.key !== r.key).concat(entry);
      for (const name of [`manifest-${r.key}.json`, `missing-figures-${r.key}.json`]) {
        const from = path.join(stageDir, name);
        if (fs.existsSync(from)) fs.copyFileSync(from, path.join(dataDir, name));
      }
    }
    index.lectures.sort((a, b) => a.number - b.number);
    index.chapters = chapters.map((c) => ({ id: c.id, title: c.title, lectures: c.lectures }));
    index.generatedAt = new Date().toISOString();
    fs.writeFileSync(indexPath, JSON.stringify(index, null, 2) + '\n', 'utf8');
  } finally {
    for (const d of stageDirs) fs.rmSync(d, { recursive: true, force: true });
  }

  /* 6 汇总缺图（全 15 讲）与识别报告。
   * 空结果或 blocked 批次跳过全局缺图清单写出（TK-23 / D11-#3）：
   * 部分结果不得覆盖既有完整清单，否则后续 verify C5 被空/部分集合污染。 */
  const allFigures = [];
  for (const r of results) {
    if (!r.outputFile) continue;
    const cPath = path.join(ROOT, 'src/content', r.key, 'content.json');
    if (!fs.existsSync(cPath)) continue;
    const c = readJson(cPath, null);
    allFigures.push(...c.missingFigures);
  }
  const aggregateWritten = !blocked && results.length > 0 && results.length === files.length;
  if (aggregateWritten) {
    fs.writeFileSync(
      path.join(ROOT, 'out/data/missing-figures.json'),
      JSON.stringify({ schemaVersion: SCHEMA_VERSION, figures: allFigures }, null, 2) + '\n',
      'utf8',
    );
  } else {
    console.error('批次未完成（blocked 或空结果），跳过全局缺图清单写出，保留既有 missing-figures.json。');
  }
  const recognition = recognizeFolder(SRC_DIR, chapters);
  fs.writeFileSync(
    path.join(ROOT, 'out/data/recognition-report.json'),
    JSON.stringify({ schemaVersion: SCHEMA_VERSION, ...recognition }, null, 2) + '\n',
    'utf8',
  );

  const summary = {
    schemaVersion: SCHEMA_VERSION,
    generatedAt: new Date().toISOString(),
    sourceDir: SRC_DIR,
    total: files.length,
    processed: results.length,
    blocked: blocked ? blocked.key : null,
    allPass: !blocked && results.length === files.length && results.every((r) => r.verifyPass),
    aggregateWritten,
    totalMissingFigures: allFigures.length,
    results,
  };
  fs.writeFileSync(path.join(batchDir, 'summary.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8');
  console.log('\n=== BATCH SUMMARY ===');
  console.log(
    JSON.stringify(
      {
        total: summary.total,
        processed: summary.processed,
        allPass: summary.allPass,
        blocked: summary.blocked,
        totalMissingFigures: summary.totalMissingFigures,
      },
      null,
      2,
    ),
  );
  if (blocked) process.exit(2);
}

export { main };

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main();
}
