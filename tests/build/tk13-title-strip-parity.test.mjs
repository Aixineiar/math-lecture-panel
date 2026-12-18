/* TK-13（D2-#3 / be-code-13 补验证+复现）：标题剥离正则两处一致性。
 * 核验卡: REVIEW-VERIFY TK-13。前置修复 TK-14（stripLecturePrefix 抽 shared，容空白口径）。
 * 缺陷: recognition.mjs:77 的剥离正则「第\d+讲」段不容许「第/数字/讲」之间出现空白；
 *       extract.mjs:368 的剥离正则「第\s*\d+\s*讲」段容许空白。
 *       原件标题写成「第 3 讲 · …」（带空白）时，识别视图保留整串前缀，构建产物却剥掉前缀，
 *       同一讲随数据来源显示成两个名字。本夹具断言两处剥离结果一致，当前红。
 * 纪律: extract.mjs 末尾无条件 main()，只能子进程跑；--out 指向系统临时目录，不写真实 src/content。 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { recognizeFolder } from '../../src/plugin/math-lecture/lib/recognition.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const EXTRACT = path.join(ROOT, 'src/template/build/extract.mjs');
/* ST-09：原固定名 os.tmpdir() 目录在并行双开时互删（EBUSY/ENOTEMPTY），改 mkdtempSync 唯一目录。 */
const TMP_PREFIX = path.join(os.tmpdir(), 'mlp-tk13-title-strip-');
let TMP = null;

function clean() {
  if (TMP) fs.rmSync(TMP, { recursive: true, force: true });
}
before(() => {
  TMP = fs.mkdtempSync(TMP_PREFIX);
});
after(clean);

function htmlWithTitle(title) {
  return (
    `<!doctype html><html><head><title>${title}</title></head>` + `<body><main><p>正文内容。</p></main></body></html>`
  );
}

/* recognition 侧：目录内放一份文件名匹配「第N讲」的 HTML，读 <title> 剥离。 */
function recognitionTitle(dir, fileName, title) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, fileName), htmlWithTitle(title), 'utf8');
  const report = recognizeFolder(dir, []);
  assert.equal(report.lectures.length, 1, 'recognition 应识别出 1 讲');
  return report.lectures[0].title;
}

/* extract 侧：子进程跑真实 extract.mjs，--out 落临时目录，回读 content.json 的 lecture.title。 */
function extractTitle(sourceFile, outDir) {
  const r = spawnSync(process.execPath, [EXTRACT, '--source', sourceFile, '--out', outDir, '--lecture', '3'], {
    encoding: 'utf8',
    cwd: ROOT,
  });
  assert.equal(r.status, 0, `extract 子进程应成功；stderr=${r.stderr}`);
  const content = JSON.parse(fs.readFileSync(path.join(outDir, 'l3', 'content.json'), 'utf8'));
  return content.lecture.title;
}

test('TK-13: 带空白标题「第 3 讲 · …」recognition 与 extract 剥离结果一致（当前红）', () => {
  const dir = path.join(TMP, 'spaced-src');
  const outDir = path.join(TMP, 'spaced-out');
  const fileName = '第3讲.html';
  const spacedTitle = '第 3 讲 · 极限与连续';
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, fileName), htmlWithTitle(spacedTitle), 'utf8');

  const recTitle = recognitionTitle(dir, fileName, spacedTitle);
  const exTitle = extractTitle(path.join(dir, fileName), outDir);
  console.log(
    `[TK-13] 带空白夹具 recognition.title=${JSON.stringify(recTitle)} / extract.title=${JSON.stringify(exTitle)}`,
  );

  /* 正确行为：两处剥离一致（容空白口径剥成「极限与连续」）。
   * 当前 recognition 保留整串「第 3 讲 · 极限与连续」，extract 剥成「极限与连续」→ 不一致判红。 */
  assert.equal(
    recTitle,
    exTitle,
    'recognition:77 与 extract:368 对带空白标题的剥离结果必须一致（TK-14 抽 shared 容空白单源）',
  );
});

test('TK-13: 无空白标题「第3讲 · …」两处剥离一致（边界对照，应绿）', () => {
  const dir = path.join(TMP, 'tight-src');
  const outDir = path.join(TMP, 'tight-out');
  const fileName = '第3讲.html';
  const tightTitle = '第3讲 · 极限与连续';
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, fileName), htmlWithTitle(tightTitle), 'utf8');

  const recTitle = recognitionTitle(dir, fileName, tightTitle);
  const exTitle = extractTitle(path.join(dir, fileName), outDir);
  console.log(
    `[TK-13] 无空白对照 recognition.title=${JSON.stringify(recTitle)} / extract.title=${JSON.stringify(exTitle)}`,
  );

  assert.equal(recTitle, '极限与连续', '无空白时 recognition 应剥掉前缀');
  assert.equal(exTitle, '极限与连续', '无空白时 extract 应剥掉前缀');
  assert.equal(recTitle, exTitle, '无空白边界两处一致');
});
