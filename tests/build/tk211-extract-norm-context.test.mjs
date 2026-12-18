/* ST-04（补充任务，tree=tree-3adf7b765cc1ee3d / tasks=st-04）：normContext 折算与开窗口径统一。
 * 背景：extract.mjs 的 normContext 用 `normText(text.slice(0, index)).length` 把原文偏移折算到
 *       折叠文本，而 normText 末尾 trim() 会吃掉前缀尾部的空白 → 引用前有空白时折算位置偏小 1，
 *       窗口左移；折算与开窗因此不是同一规范化基准。
 * 判据：① 引用在上下文里恰好居中（偏移 60）；② 上下文 ≤120 字且含引用本身；
 *       ③ 同一夹具的 CRLF / LF 两个变体产出完全相同的 context（行尾形态不影响窗口）。
 * 纪律：extract 写盘一律系统临时目录夹具，跑完即删；不写 src/content/** 与真实 out/**。 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const EXTRACT = path.join(ROOT, 'src/template/build/extract.mjs');

let work = null;

function runExtract(sourceFile, outDir, lecture) {
  return spawnSync(process.execPath, [EXTRACT, '--source', sourceFile, '--out', outDir, '--lecture', String(lecture)], {
    encoding: 'utf8',
    cwd: ROOT,
  });
}

function writeSource(dir, name, html) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name);
  fs.writeFileSync(file, html, 'utf8');
  return file;
}

/* 夹具：图号引用「图9-1」**紧邻**在一段空白（CRLF + 两个空格）之后——这正是旧折算会错位的形态
 * （normText 的 trim() 会吃掉前缀尾部空白）。折叠后文本 = 前*70 + ' ' + 图9-1所示 + 后*70，
 * 引用「图9-1」的真实折叠偏移为 71，以它为中心前后各 60 字
 * → 上下文 = 前*59 + ' ' + 图9-1所示 + 后*54（恰好 120 字，引用偏移 60）。 */
const REF = '图9-1所示';
function fixtureHtml(gap) {
  const body = '前'.repeat(70) + gap + REF + '后'.repeat(70);
  return (
    '<!doctype html><html><head><title>第96讲 · 行尾夹具</title></head><body><main>' +
    `<section class="card" id="c1"><h2>卡片</h2><p>${body}</p></section></main></body></html>`
  );
}
const EXPECTED = '前'.repeat(59) + ' ' + REF + '后'.repeat(54);

function extractContext(tag, gap) {
  const dir = path.join(work, tag);
  const source = writeSource(path.join(dir, 'src'), '第96讲.html', fixtureHtml(gap));
  const outDir = path.join(dir, 'content');
  const r = runExtract(source, outDir, 96);
  assert.equal(r.status, 0, `extract 应成功（${tag}）；stderr=${r.stderr}`);
  const content = JSON.parse(fs.readFileSync(path.join(outDir, 'l96', 'content.json'), 'utf8'));
  const fig = content.missingFigures.find((f) => f.figure === '图9-1');
  assert.ok(fig, `应登记图9-1 缺图条目（${tag}）`);
  return fig.context;
}

before(() => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'mlp-st04-'));
});

after(() => {
  if (work) fs.rmSync(work, { recursive: true, force: true });
});

/* ── ST-04①：引用前有 CRLF 空白时，窗口须以引用真实偏移为中心 ── */
test('ST-04①: 引用前带 CRLF 空白时上下文以引用为中心（偏移恰为 60）', () => {
  const ctx = extractContext('crlf', '\r\n  ');
  const at = ctx.indexOf('图9-1');
  assert.ok(at >= 0, `上下文须含引用本身：${ctx}`);
  assert.ok(ctx.length <= 120, `上下文至多 120 字，实为 ${ctx.length}`);
  assert.equal(at, 60, `引用须恰在窗口中心（前后各 60 字），实际偏移 ${at}`);
  assert.equal(ctx, EXPECTED, '上下文须等于以引用真实折叠偏移为中心的 120 字窗口');
});

/* ── ST-04②：CRLF / LF 两个变体产出同一 context（行尾形态不改变窗口） ── */
test('ST-04②: 同一夹具的 CRLF 与 LF 变体产出完全相同的上下文', () => {
  const crlf = extractContext('crlf2', '\r\n  ');
  const lf = extractContext('lf', '\n  ');
  assert.equal(lf, EXPECTED, 'LF 变体同样以引用真实偏移为中心');
  assert.equal(crlf, lf, 'CRLF 与 LF 折算结果须一致（行尾形态不影响窗口）');
});

/* ── ST-04③：引用前为制表符 + 空格混合空白时同样居中 ── */
test('ST-04③: 引用前为制表符与空格混合空白时同样居中', () => {
  const ctx = extractContext('tab', '\t \r\n');
  assert.equal(ctx, EXPECTED, '任意空白运行折叠为单空格后窗口不变');
  assert.equal(ctx.indexOf('图9-1'), 60);
});

/* ── ST-04④：引用前无空白时行为不变（回归护栏） ── */
test('ST-04④: 引用前无空白时窗口与旧口径一致', () => {
  const ctx = extractContext('plain', '');
  const expectedPlain = '前'.repeat(60) + REF + '后'.repeat(54);
  assert.equal(ctx, expectedPlain, '无前导空白时折算与旧实现等价（引用折叠偏移 70，窗口 10–130）');
  assert.equal(ctx.indexOf('图9-1'), 60);
  assert.ok(ctx.length <= 120, `上下文至多 120 字，实为 ${ctx.length}`);
});

/* ── ST-04⑤：文本以空白开头、引用紧随其后时，窗口从折叠文本起点起算 ── */
test('ST-04⑤: 文本以空白开头且引用紧随其后时窗口从起点起算', () => {
  const dir = path.join(work, 'lead');
  const body = '\r\n  ' + REF + '后'.repeat(70);
  const html =
    '<!doctype html><html><head><title>第96讲 · 行尾夹具</title></head><body><main>' +
    `<section class="card" id="c1"><h2>卡片</h2><p>${body}</p></section></main></body></html>`;
  const source = writeSource(path.join(dir, 'src'), '第96讲.html', html);
  const outDir = path.join(dir, 'content');
  const r = runExtract(source, outDir, 96);
  assert.equal(r.status, 0, `extract 应成功；stderr=${r.stderr}`);
  const content = JSON.parse(fs.readFileSync(path.join(outDir, 'l96', 'content.json'), 'utf8'));
  const fig = content.missingFigures.find((f) => f.figure === '图9-1');
  assert.ok(fig, '应登记图9-1 缺图条目');
  assert.equal(fig.context, REF + '后'.repeat(54), '前导空白被整体 trim 后，窗口须从折叠文本起点起算 60 字');
});
