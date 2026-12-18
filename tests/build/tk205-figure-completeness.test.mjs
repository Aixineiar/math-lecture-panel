/* TK-205（R-G15-1 / D59② / D68 / D69）：extract 图号检测完整性。
 * 缺陷: 原件「图 1-17」图与数字间带空白的写法，单源 FIG_REF_RE 曾只认紧邻而漏检，
 *       缺图清单 missingFigures 与占位框 figure-placeholder 不完整，
 *       l1/l6/l11/l12 batch 阻断于 C4/C5（校验侧 figKeys 按「图\s*」计，口径不一致）。
 * 修法（TK-91 收口）：FIG_REF_RE 自身容「图 N-M」空白，四个检测入口直接按原文解析
 *       （scanBlockRefs / walkContainer.checkRefs / extractFigCaption / 预扫描图注），
 *       删除扫描前收紧补丁 figScanText；清单结构与守卫判据不变。
 * 纪律: 夹具写系统临时目录，跑完即删；不写 src/content/** 与真实 out/**；既有测试只读。 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parse } from 'node-html-parser';

import { figKeys, parseFigRefs } from '../../src/shared/constants.mjs';
import { classifyFigures, runVerify } from '../../src/template/verify/scripts/verify.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const EXTRACT = path.join(ROOT, 'src/template/build/extract.mjs');
const BUILD = path.join(ROOT, 'src/template/build/build.mjs');
const STYLE = path.join(ROOT, 'src/template/styles/lecture-paper');

let work = null;
before(() => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'mlp-tk205-'));
});
after(() => {
  if (work) fs.rmSync(work, { recursive: true, force: true });
});

function runExtract(sourceFile, outDir, lecture) {
  return spawnSync(process.execPath, [EXTRACT, '--source', sourceFile, '--out', outDir, '--lecture', String(lecture)], {
    encoding: 'utf8',
    cwd: ROOT,
  });
}

function writeSource(name, html) {
  const dir = path.join(work, name);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `第${name.match(/\d+/)?.[0] || 90}讲.html`);
  fs.writeFileSync(file, html, 'utf8');
  return file;
}

/* 抽取一份夹具，回读 content.json 与原件 main 元素。 */
function extractFixture(name, lecture, html) {
  const source = writeSource(name, html);
  const outDir = path.join(work, name, 'content');
  const r = runExtract(source, outDir, lecture);
  assert.equal(r.status, 0, `extract 应成功；stderr=${r.stderr}`);
  const content = JSON.parse(fs.readFileSync(path.join(outDir, `l${lecture}`, 'content.json'), 'utf8'));
  const main = parse(html).querySelector('main');
  return { content, main, outDir };
}

const head = (title) =>
  `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${title}</title></head><body>`;

/* 清单完整性断言：origFigures（校验侧 classifyFigures.missing 口径）全进 missingFigures，
 * 且每条 blockId 指向一个 figure-placeholder 块、该块 data.figures 含本图号；不多不少。 */
function assertComplete(content, main) {
  const cls = classifyFigures(main);
  const listed = content.missingFigures.map((f) => f.figure);
  assert.deepEqual(
    [...new Set(listed)].sort(),
    [...cls.missing].sort(),
    '缺图清单须与原件 missing 图号集合一致（不漏不多）',
  );
  const byId = new Map(content.blocks.map((b) => [b.id, b]));
  for (const f of content.missingFigures) {
    assert.ok(f.blockId && String(f.blockId).trim(), `${f.figure} 须有 blockId`);
    const block = byId.get(f.blockId);
    assert.ok(block, `${f.figure} blockId ${f.blockId} 须指向存在块`);
    assert.equal(block.type, 'figure-placeholder', `${f.figure} 须落在占位框块`);
    assert.ok((block.data?.figures || []).includes(f.figure), `${f.figure} 须在所属块 data.figures 内`);
  }
  return cls;
}

/* ── l1 形态：note 内带空格「图 1-17」＋段内紧邻「图1-29」 ── */
const L1_HTML =
  head('第90讲 · 图号完整性夹具') +
  `<main>
  <section class="card" id="c1" data-num="01">
    <h2>图号检测</h2>
    <div class="note note-blue"><div class="n-icon"></div><div class="n-body"><strong>注</strong> 幂指函数其图形如图 1-17 所示。具体作图过程见例 5.12。</div></div>
    <p>其图形如图1-29所示（锯齿形周期函数）。</p>
  </section>
</main></body></html>`;

test('TK-205: l1 形态「图 1-17」带空格写法进缺图清单与占位框（漏检复现）', () => {
  const { content, main } = extractFixture('tk205-l1-90', 90, L1_HTML);
  assertComplete(content, main);
  const fig17 = content.missingFigures.find((f) => f.figure === '图1-17');
  assert.ok(fig17, '图1-17（带空格写法）须登记缺图条目');
  assert.ok(fig17.references >= 1, '图1-17 引用次数须 ≥1');
  assert.ok(
    content.missingFigures.some((f) => f.figure === '图1-29'),
    '紧邻写法图1-29 不回归',
  );
});

/* ── l12 形态：带空格变体「图 12-7(a)」「图 12-7(b)」归并主图号 ── */
const L12_HTML =
  head('第91讲 · 变体夹具') +
  `<main>
  <section class="card" id="c1" data-num="01">
    <h2>变体</h2>
    <p>如图 12-7(a) 所示，又如图 12-7(b) 所示。</p>
  </section>
</main></body></html>`;

test('TK-205: 带空格变体「图 12-7(a)/(b)」归并主图号 图12-7，variants 记录子图', () => {
  const { content, main } = extractFixture('tk205-l12-91', 91, L12_HTML);
  assertComplete(content, main);
  const fig = content.missingFigures.find((f) => f.figure === '图12-7');
  assert.ok(fig, '图12-7 须登记');
  assert.deepEqual([...fig.variants].sort(), ['a', 'b'], '子图变体 a/b 须记录');
  assert.equal(fig.references, 2, '两处引用计 2 次');
  const placeholders = content.blocks.filter(
    (b) => b.type === 'figure-placeholder' && (b.data?.figures || []).includes('图12-7'),
  );
  assert.equal(placeholders.length, 1, '同主图号只插一个占位框（去重）');
});

/* ── 图注带空格：预扫描 figCovered 去重，不双捕获 ── */
const CAP_HTML =
  head('第92讲 · 图注去重夹具') +
  `<main>
  <section class="card" id="c1" data-num="01">
    <h2>图注去重</h2>
    <p>其图形如图 1-17 所示。</p>
    <p style="text-align:center;font-size:.8rem">图 1-17 某函数图形</p>
  </section>
</main></body></html>`;

test('TK-205: 带空格图注经预扫描 figCovered 去重，正文引用不重复插占位框', () => {
  const { content, main } = extractFixture('tk205-cap-92', 92, CAP_HTML);
  assertComplete(content, main);
  const placeholders = content.blocks.filter(
    (b) => b.type === 'figure-placeholder' && (b.data?.figures || []).includes('图1-17'),
  );
  assert.equal(placeholders.length, 1, '已有图注的图号只保留图注占位框，不双捕获');
  const fig = content.missingFigures.find((f) => f.figure === '图1-17');
  assert.ok(fig.caption && fig.caption.includes('图 1-17'), '图注文本须登记');
  assert.equal(fig.blockId, placeholders[0].id, '清单 blockId 指向图注占位框');
});

/* ── 多空白形态：换行 / 不间断空格，与校验侧「图\s*」同口径 ── */
const WS_HTML =
  head('第93讲 · 空白形态夹具') +
  `<main>
  <section class="card" id="c1" data-num="01">
    <h2>空白形态</h2>
    <p>如图
1-17 所示，又如图&nbsp;1-18 所示。</p>
  </section>
</main></body></html>`;

test('TK-205: 换行与不间断空格分隔的图号同样检出（图\\s* 口径）', () => {
  const { content, main } = extractFixture('tk205-ws-93', 93, WS_HTML);
  assertComplete(content, main);
  const keys = content.missingFigures.map((f) => f.figure);
  assert.ok(keys.includes('图1-17'), '换行分隔图1-17 须检出');
  assert.ok(keys.includes('图1-18'), '不间断空格分隔图1-18 须检出');
});

/* ── TK-91 单源口径：parseFigRefs 自身容忍图与数字间空白（不再靠调用点收紧） ── */
test('TK-91: parseFigRefs 单源容忍「图 N-M」空白（空格/换行/不间断空格/制表）', () => {
  const cases = [
    ['图 1-17', '图1-17', []],
    ['图\n1-17', '图1-17', []],
    ['图\u00a01-17', '图1-17', []],
    ['图\t1-17', '图1-17', []],
    ['图 12-7(a)', '图12-7', ['a']],
  ];
  for (const [text, key, variants] of cases) {
    const refs = parseFigRefs(text);
    assert.equal(refs.length, 1, `${JSON.stringify(text)} 须检出`);
    assert.equal(refs[0].key, key, `${JSON.stringify(text)} 主图号`);
    assert.deepEqual(refs[0].variants, variants, `${JSON.stringify(text)} 子图变体`);
    assert.equal(refs[0].index, 0, 'index 相对输入文本（图字起点）');
  }
  assert.deepEqual(
    parseFigRefs('图 1-17').map((r) => r.key),
    figKeys('图 1-17'),
    '与校验侧 figKeys 同口径',
  );
});

/* ── TK-91 夹具：图注跨换行/空白，正文引用同键归并 ── */
const CAPWS_HTML =
  head('第97讲 · 图注空白夹具') +
  `<main>
  <section class="card" id="c1" data-num="01">
    <h2>图注空白</h2>
    <p>其图形如图
1-19 所示。</p>
    <p style="text-align:center;font-size:.8rem">图
1-19 某函数图形</p>
  </section>
</main></body></html>`;

test('TK-91: 图注含换行/空白的图号检出、登记图注并去重', () => {
  const { content, main } = extractFixture('tk91-capws-97', 97, CAPWS_HTML);
  assertComplete(content, main);
  const fig = content.missingFigures.find((f) => f.figure === '图1-19');
  assert.ok(fig, '换行分隔的图注图1-19 须登记');
  assert.match(fig.caption, /图\s*1-19/, '图注文本按原文登记（空白保留）');
  assert.ok(fig.context.includes('图 1-19'), `上下文按原文口径保留空白：${fig.context}`);
  assert.equal(fig.references, 2, '正文引用 1 次 + 图注 1 次');
  const placeholders = content.blocks.filter(
    (b) => b.type === 'figure-placeholder' && (b.data?.figures || []).includes('图1-19'),
  );
  assert.equal(placeholders.length, 1, '已有图注的图号不双插占位框');
  assert.equal(fig.blockId, placeholders[0].id, '清单 blockId 指向图注占位框');
});

/* ── 混合写法同键归并：带空格与紧邻引用累计 references ── */
const MIX_HTML =
  head('第94讲 · 混合写法夹具') +
  `<main>
  <section class="card" id="c1" data-num="01">
    <h2>混合</h2>
    <p>如图 1-17 所示，再如图1-17 所示，又如图 1-17 所示。</p>
  </section>
</main></body></html>`;

test('TK-205: 带空格与紧邻写法同键归并，references 累计且单占位框', () => {
  const { content, main } = extractFixture('tk205-mix-94', 94, MIX_HTML);
  assertComplete(content, main);
  const fig = content.missingFigures.find((f) => f.figure === '图1-17');
  assert.equal(fig.references, 3, '三处引用（两带空格一紧邻）计 3 次');
  const placeholders = content.blocks.filter(
    (b) => b.type === 'figure-placeholder' && (b.data?.figures || []).includes('图1-17'),
  );
  assert.equal(placeholders.length, 1, '同键只插一个占位框');
});

/* ── 上下文中心：带空格引用的 context 含图号且居中（TK-155 口径） ── */
test('TK-205: 带空格引用的上下文以引用为中心（前后各约 60 字）', () => {
  const body = '前'.repeat(100) + '见图 9-1 所示' + '后'.repeat(100);
  const html =
    head('第95讲 · 上下文夹具') +
    `<main><section class="card" id="c1"><h2>卡片</h2><p>${body}</p></section></main></body></html>`;
  const { content } = extractFixture('tk205-ctx-95', 95, html);
  const fig = content.missingFigures.find((f) => f.figure === '图9-1');
  assert.ok(fig, '图9-1 须登记');
  const at = fig.context.search(/图\s*9-1/);
  assert.ok(at >= 0, `上下文须含引用本身：${fig.context}`);
  assert.ok(fig.context.length <= 120, `上下文至多 120 字，实为 ${fig.context.length}`);
  assert.ok(at >= 55 && at <= 65, `引用须落在上下文中心，实际偏移 ${at}`);
});

/* ── 端到端：l1 形态夹具 extract→build→verify，C4/C5 不再漏检阻断 ── */
const E2E_HTML =
  head('第96讲 · 端到端夹具') +
  `<main>
  <section class="card" id="c1" data-num="01">
    <h2>端到端</h2>
    <div class="example" id="E1">
      <div class="example-head"><span class="ex-title">例1.1</span></div>
      <div class="example-body"><div>其图形如图 1-17 所示。</div></div>
      <details class="answer" id="A1"><summary>解析</summary><div class="answer-body"><p>见图1-29所示。</p></div></details>
    </div>
  </section>
</main></body></html>`;

test('TK-205: l1 形态夹具 extract→build→verify，C4/C5 完整性通过', () => {
  const source = writeSource('tk205-e2e-96', E2E_HTML);
  const contentDir = path.join(work, 'tk205-e2e-96', 'content');
  const r = runExtract(source, contentDir, 96);
  assert.equal(r.status, 0, `extract 应成功；stderr=${r.stderr}`);
  const outDir = path.join(work, 'tk205-e2e-96', 'out');
  const manifestDir = path.join(outDir, 'data');
  const b = spawnSync(
    process.execPath,
    [
      BUILD,
      '--content',
      path.join(contentDir, 'l96'),
      '--style',
      STYLE,
      '--out',
      outDir,
      '--manifest-dir',
      manifestDir,
    ],
    { encoding: 'utf8', cwd: ROOT },
  );
  assert.equal(b.status, 0, `build 应成功；stderr=${b.stderr}`);
  const manifest = JSON.parse(fs.readFileSync(path.join(manifestDir, 'manifest-l96.json'), 'utf8'));
  const missing = JSON.parse(fs.readFileSync(path.join(manifestDir, 'missing-figures-l96.json'), 'utf8'));
  const builtHtml = fs.readFileSync(path.join(outDir, manifest.lecture.outputFile), 'utf8');
  const report = runVerify({ origHtml: E2E_HTML, builtHtml, manifest, missing, label: 'l96' });
  const c4 = report.checks.find((c) => c.id === 'C4');
  const c5 = report.checks.find((c) => c.id === 'C5');
  assert.equal(c4.pass, true, `C4 须通过：${JSON.stringify(c4.detail)}`);
  assert.equal(c5.pass, true, `C5 须通过：${JSON.stringify(c5.detail)}`);
  assert.deepEqual(c4.detail.missingPlaceholders, [], 'C4 无缺占位框图号');
  assert.deepEqual(c5.detail.unlisted, [], 'C5 无未登记图号');
});

/* ── 口径对齐守卫：extract 检出集合恒等于校验侧 figKeys（不漏不多）+ 单源零命中 ── */
test('TK-205: 各夹具 extract 图号集合与校验侧 figKeys 逐字一致', () => {
  for (const [name, lecture, html] of [
    ['tk205-l1-90', 90, L1_HTML],
    ['tk205-l12-91', 91, L12_HTML],
    ['tk205-ws-93', 93, WS_HTML],
    ['tk91-capws-97', 97, CAPWS_HTML],
  ]) {
    const { content, main } = extractFixture(`${name}-guard`, lecture, html);
    const extractKeys = [...new Set(content.missingFigures.map((f) => f.figure))].sort();
    const verifyKeys = [...new Set(figKeys(main.text))].sort();
    assert.deepEqual(extractKeys, verifyKeys, `${name} extract 与 verify 图号口径须一致`);
  }
  const extractSource = fs.readFileSync(EXTRACT, 'utf8');
  assert.doesNotMatch(extractSource, /figScanText/, 'TK-91：图号解析须单源，扫描前收紧补丁 figScanText 零命中');
});
