/* TK-182（D12-#13）：extract↔schema 一致性测试。
 * 核验卡: REVIEW-VERIFY TK-182（前置修复 TK-81）。
 * 要点: 大写源 id / Hard 难度 / 未分章讲次的夹具经 extract→build 后，
 *       块清单过 block-manifest.schema.json、索引过 index-manifest.schema.json、
 *       由产物块 id 组装的错题条目过 sidecar.schema.json。
 * 同文件分段覆盖 G14 组其余契约断言（TK-72/85/82/158/159/154/155/156）：
 *       本组写作用域只含这一份新增测试，按 D10「同文件不同段」口径归一。
 * 纪律: extract/build 写盘一律系统临时目录夹具，跑完即删；不写 src/content/** 与真实 out/**。
 * 仓库无 ajv：校验器按三份 schema 的 $ref/type/required/additionalProperties/pattern/enum/const/
 *       items/minimum/minLength/maxLength/oneOf 逐条镜像（format 不参与判定）。 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parse } from 'node-html-parser';

import { extractTokens, diffTokens } from '../../src/template/build/normalize.mjs';
import { writeArtifacts } from '../../src/template/build/build.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const EXTRACT = path.join(ROOT, 'src/template/build/extract.mjs');
const BUILD = path.join(ROOT, 'src/template/build/build.mjs');
const STYLE = path.join(ROOT, 'src/template/styles/lecture-paper');

const readSchema = (name) => JSON.parse(fs.readFileSync(path.join(ROOT, 'schema', name), 'utf8'));
const BLOCK_MANIFEST = readSchema('block-manifest.schema.json');
const INDEX_MANIFEST = readSchema('index-manifest.schema.json');
const SIDECAR = readSchema('sidecar.schema.json');
const CHAPTERS = readSchema('chapters.json');

/* ── schema 镜像校验器 ── */
function deref(root, ref) {
  let cur = root;
  for (const k of ref.replace(/^#\//, '').split('/')) cur = cur[k];
  return cur;
}

function typeOk(t, v) {
  if (t === 'object') return v !== null && typeof v === 'object' && !Array.isArray(v);
  if (t === 'array') return Array.isArray(v);
  if (t === 'integer') return Number.isInteger(v);
  if (t === 'number') return typeof v === 'number' && Number.isFinite(v);
  if (t === 'null') return v === null;
  return typeof v === t;
}

function validate(schema, value, root, at = '$') {
  if (schema.$ref) return validate(deref(root, schema.$ref), value, root, at);
  const errors = [];
  if (schema.const !== undefined && value !== schema.const) errors.push(`${at} 应为常量 ${schema.const}`);
  if (schema.enum && !schema.enum.includes(value)) errors.push(`${at} 不在枚举 ${JSON.stringify(schema.enum)}`);
  const types = schema.type ? (Array.isArray(schema.type) ? schema.type : [schema.type]) : null;
  if (types && !types.some((t) => typeOk(t, value))) {
    errors.push(`${at} 类型应为 ${types.join('|')}，实为 ${value === null ? 'null' : typeof value}`);
    return errors;
  }
  if (typeof value === 'string') {
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) errors.push(`${at} 不匹配 ${schema.pattern}`);
    if (schema.minLength !== undefined && value.length < schema.minLength)
      errors.push(`${at} 短于 ${schema.minLength}`);
    if (schema.maxLength !== undefined && value.length > schema.maxLength)
      errors.push(`${at} 长于 ${schema.maxLength}`);
  }
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) errors.push(`${at} 小于 ${schema.minimum}`);
    if (schema.maximum !== undefined && value > schema.maximum) errors.push(`${at} 大于 ${schema.maximum}`);
  }
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    for (const k of schema.required || []) if (!(k in value)) errors.push(`${at} 缺字段 ${k}`);
    const props = schema.properties || {};
    for (const k of Object.keys(value)) {
      if (props[k]) errors.push(...validate(props[k], value[k], root, `${at}.${k}`));
      else if (schema.additionalProperties === false) errors.push(`${at} 未声明字段 ${k}`);
    }
  }
  if (Array.isArray(value) && schema.items) {
    value.forEach((v, i) => errors.push(...validate(schema.items, v, root, `${at}[${i}]`)));
  }
  if (schema.oneOf) {
    const hits = schema.oneOf.filter((s) => validate(s, value, root, at).length === 0).length;
    if (hits !== 1) errors.push(`${at} oneOf 命中 ${hits} 个分支（应恰 1）`);
  }
  return errors;
}

/* ── 夹具 ── */
/* 大写源 id（E3-1 / CARD-1 / ANS-1）、归一后同键的 e3-1、非法字符 id EX_3.3、
 * 难度 Hard / 较难 / MEDIUM；讲次 90 不在 chapters.json 任何章区间（未分章）。 */
const CONTRACT_HTML = `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><title>第90讲 · 契约归一夹具</title>
<meta name="description" content="G14 契约夹具"></head>
<body>
<header class="hero"><div class="hero-watermark">90</div><div class="eyebrow">高等数学</div>
<h1>第90讲 <span class="accent">契约归一夹具</span></h1></header>
<nav class="sidebar"><a href="#CARD-1">卡片</a></nav>
<main>
  <section class="card" id="CARD-1" data-num="01">
    <h2>大写 id 与难度归一</h2>
    <div class="example" id="E3-1">
      <div class="example-head"><span class="ex-title">例3.1</span><span class="ex-star" data-diff="Hard">★★★</span></div>
      <div class="example-body"><div>求 $\\lim_{x\\to 0}\\frac{\\sin x}{x}$。</div></div>
      <details class="answer" id="ANS-1"><summary>解析</summary><div class="answer-body"><p>答案为 $1$。</p></div></details>
    </div>
    <div class="example" id="e3-1">
      <div class="example-head"><span class="ex-title">例3.2</span><span class="ex-star" data-diff="较难">★★★</span></div>
      <div class="example-body"><div>归一后与例3.1 同键，须加后缀区分。</div></div>
    </div>
    <div class="example" id="EX_3.3">
      <div class="example-head"><span class="ex-title">例3.3</span><span class="ex-star" data-diff="MEDIUM">★★</span></div>
      <div class="example-body"><div>非法字符 id 归一。</div></div>
    </div>
    <div class="note tip" id="NOTE-TIP"><div class="n-body"><strong>技巧</strong>注释正文。</div></div>
  </section>
</main>
</body>
</html>
`;

function runExtract(sourceFile, outDir, lecture) {
  const args = [EXTRACT, '--source', sourceFile, '--out', outDir];
  if (lecture !== undefined) args.push('--lecture', String(lecture));
  return spawnSync(process.execPath, args, { encoding: 'utf8', cwd: ROOT });
}

function runBuild(contentDir, outDir, manifestDir, extra = []) {
  return spawnSync(
    process.execPath,
    [BUILD, '--content', contentDir, '--style', STYLE, '--out', outDir, '--manifest-dir', manifestDir, ...extra],
    { encoding: 'utf8', cwd: ROOT },
  );
}

function writeSource(dir, name, html) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name);
  fs.writeFileSync(file, html, 'utf8');
  return file;
}

let work = null;
let contractContent = null;
let contractManifest = null;
let contractIndex = null;
let contractBuild = null;

before(() => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'mlp-tk182-'));
  const source = writeSource(path.join(work, 'src'), '第90讲.html', CONTRACT_HTML);
  const contentDir = path.join(work, 'content');
  const r = runExtract(source, contentDir, 90);
  assert.equal(r.status, 0, `extract 夹具应成功；stderr=${r.stderr}`);
  contractContent = JSON.parse(fs.readFileSync(path.join(contentDir, 'l90', 'content.json'), 'utf8'));

  const outDir = path.join(work, 'out');
  const manifestDir = path.join(outDir, 'data');
  contractBuild = runBuild(path.join(contentDir, 'l90'), outDir, manifestDir);
  if (contractBuild.status === 0) {
    contractManifest = JSON.parse(fs.readFileSync(path.join(manifestDir, 'manifest-l90.json'), 'utf8'));
    contractIndex = JSON.parse(fs.readFileSync(path.join(manifestDir, 'manifest.json'), 'utf8'));
  }
  console.log(
    '[TK-182 诊断]',
    JSON.stringify({
      extractStatus: r.status,
      buildStatus: contractBuild.status,
      buildStderr: contractBuild.stderr.slice(0, 400),
      chapterId: contractContent.lecture.chapterId,
      outputFile: contractContent.lecture.outputFile,
      ids: contractContent.blocks.map((b) => b.id),
      difficulties: contractContent.blocks.filter((b) => b.type === 'example').map((b) => b.data.difficulty),
    }),
  );
});

after(() => {
  if (work) fs.rmSync(work, { recursive: true, force: true });
});

/* ── TK-81 / TK-72 / TK-182：契约归一与三份 schema 一致性 ── */
test('TK-81: 大写源 id 归一为小写白名单键，全讲唯一', () => {
  const ids = contractContent.blocks.map((b) => b.id);
  assert.equal(new Set(ids).size, ids.length, '块 id 全讲唯一（归一后同键须加后缀）');
  for (const id of ids) {
    assert.match(id, /^l90-[a-z0-9][a-z0-9-]*$/, `块 id ${id} 须满足 block-manifest/sidecar 的 id 模式`);
  }
  assert.ok(ids.includes('l90-e3-1'), 'E3-1 应归一为 l90-e3-1');
  assert.ok(ids.includes('l90-card-1'), 'CARD-1 应归一为 l90-card-1');
  assert.ok(ids.includes('l90-ex-3-3'), 'EX_3.3 的下划线与点应归一为连字符');
  const collided = ids.filter((id) => id.startsWith('l90-e3-1'));
  assert.equal(collided.length, 2, 'E3-1 与 e3-1 归一后同键，两块都应存在');
  assert.notEqual(collided[0], collided[1], '同键冲突须加后缀区分');
});

test('TK-81: difficulty 归一到 easy|medium|hard 枚举（Hard / 较难 / MEDIUM）', () => {
  const diffs = contractContent.blocks.filter((b) => b.type === 'example').map((b) => b.data.difficulty);
  assert.deepEqual(diffs, ['hard', 'hard', 'medium'], 'Hard→hard、较难→hard（DIFFICULTY_LABEL 单源）、MEDIUM→medium');
});

test('TK-72: 未分章讲次 chapterId 写 null，与 host normalizeChapterId 同口径', () => {
  assert.equal(contractContent.lecture.chapterId, null, '讲次 90 不在任何章区间，应写 null 而非空串');
  assert.equal(contractManifest.lecture.chapterId, null, 'build 透传 null');
  assert.equal(contractIndex.lectures.find((l) => l.key === 'l90').chapterId, null, '索引条目同为 null');
});

test('TK-72: 两份 schema 的 chapterId 允许 null（未分章产物可过校验）', () => {
  for (const [name, node] of [
    ['block-manifest', BLOCK_MANIFEST.properties.lecture.properties.chapterId],
    ['index-manifest', INDEX_MANIFEST.properties.lectures.items.properties.chapterId],
  ]) {
    assert.ok(Array.isArray(node.type) && node.type.includes('null'), `${name} chapterId 应声明 null 类型`);
    assert.ok(node.type.includes('string'), `${name} chapterId 仍保留 string`);
    assert.equal(node.pattern, '^ch[1-5]$', `${name} 章 id 模式不变`);
  }
});

test('TK-182: 大写 id / Hard / 未分章夹具的块清单过 block-manifest schema', () => {
  assert.equal(contractBuild.status, 0, `build 应成功；stderr=${contractBuild.stderr}`);
  assert.deepEqual(validate(BLOCK_MANIFEST, contractManifest, BLOCK_MANIFEST), []);
});

test('TK-182: 同夹具的汇总索引过 index-manifest schema', () => {
  assert.deepEqual(validate(INDEX_MANIFEST, contractIndex, INDEX_MANIFEST), []);
});

test('TK-182: 由产物块 id 组装的错题条目过 sidecar schema', () => {
  const example = contractManifest.blocks.find((b) => b.type === 'example');
  const now = new Date().toISOString();
  const envelope = {
    schemaVersion: '1.0.0',
    kind: 'wrongbook',
    revision: 1,
    updatedAt: now,
    entries: [
      {
        id: `wb-l90-${example.id}`,
        lecture: 'l90',
        blockId: example.id,
        label: example.label,
        difficulty: example.data.difficulty,
        addedAt: now,
        mastered: false,
        review: { stage: 0, dueAt: now },
      },
    ],
  };
  assert.deepEqual(validate(SIDECAR, envelope, SIDECAR), []);
});

test('TK-182: 校验器自身可判红（大写 id / 空串 chapterId / Hard 难度均被拒）', () => {
  const bad = JSON.parse(JSON.stringify(contractManifest));
  bad.blocks[0].id = 'l90-CARD-1';
  assert.ok(validate(BLOCK_MANIFEST, bad, BLOCK_MANIFEST).length > 0, '大写 id 应被 id 模式拒');
  const badChapter = JSON.parse(JSON.stringify(contractManifest));
  badChapter.lecture.chapterId = '';
  assert.ok(validate(BLOCK_MANIFEST, badChapter, BLOCK_MANIFEST).length > 0, '空串 chapterId 应被模式拒');
  const now = new Date().toISOString();
  const badDiff = {
    schemaVersion: '1.0.0',
    kind: 'wrongbook',
    revision: 1,
    updatedAt: now,
    entries: [
      {
        id: 'wb-l90-x',
        lecture: 'l90',
        blockId: 'l90-e3-1',
        label: '例3.1',
        difficulty: 'Hard',
        addedAt: now,
        mastered: false,
        review: { stage: 0, dueAt: now },
      },
    ],
  };
  assert.ok(validate(SIDECAR, badDiff, SIDECAR).length > 0, 'Hard 不在难度枚举内，应被拒');
});

/* ── TK-85：标题文件名清洗 + 落盘越界兜底 ── */
test('TK-85: 标题含非法文件名字符时 outputFile 经白名单清洗', () => {
  const dir = path.join(work, 'tk85');
  const html =
    '<!doctype html><html><head><title>第91讲 · 非法:文件名/..\\测试?*</title></head>' +
    '<body><main><section class="card" id="c1"><h2>卡片</h2><p>正文。</p></section></main></body></html>';
  const source = writeSource(dir, '第91讲.html', html);
  const outDir = path.join(dir, 'content');
  const r = runExtract(source, outDir, 91);
  assert.equal(r.status, 0, `extract 不应因标题非法字符崩溃；stderr=${r.stderr}`);
  const content = JSON.parse(fs.readFileSync(path.join(outDir, 'l91', 'content.json'), 'utf8'));
  const name = content.lecture.outputFile;
  assert.equal(path.basename(name), name, 'outputFile 不得含路径分隔符');
  assert.ok(!/[<>:"/\\|?*\u0000-\u001f]/.test(name), `outputFile 不得含 Windows 非法字符：${name}`);
  assert.equal(content.lecture.title, '非法:文件名/..\\测试?*', '显示标题逐字保留，清洗只作用于文件名');
});

test('TK-85: 超长标题限长，文件名不超上限', () => {
  const dir = path.join(work, 'tk85-long');
  const longTitle = '长'.repeat(200);
  const html =
    `<!doctype html><html><head><title>第92讲 · ${longTitle}</title></head>` +
    '<body><main><section class="card" id="c1"><h2>卡片</h2><p>正文。</p></section></main></body></html>';
  const source = writeSource(dir, '第92讲.html', html);
  const outDir = path.join(dir, 'content');
  const r = runExtract(source, outDir, 92);
  assert.equal(r.status, 0, `extract 应成功；stderr=${r.stderr}`);
  const content = JSON.parse(fs.readFileSync(path.join(outDir, 'l92', 'content.json'), 'utf8'));
  assert.ok(
    content.lecture.outputFile.length <= 100,
    `outputFile 应限长，实为 ${content.lecture.outputFile.length} 字`,
  );
});

test('TK-85: build 落盘前拦住越界 fileName，不写基目录之外', () => {
  const base = path.join(work, 'tk85-guard');
  const outDir = path.join(base, 'out');
  const manifestDir = path.join(base, 'data');
  const paths = {
    outDir,
    manifestDir,
    fileName: '../escape.html',
    manifestFile: 'manifest-l3.json',
    missingFile: 'missing-figures-l3.json',
  };
  const artifacts = {
    htmlOut: '<html><body>越界夹具</body></html>',
    manifest: { schemaVersion: '1.0.0', lecture: { key: 'l3' }, blocks: [] },
    missingFigures: { schemaVersion: '1.0.0', figures: [] },
    index: { schemaVersion: '1.0.0', lectures: [], chapters: [] },
  };
  assert.throws(() => writeArtifacts(paths, artifacts, {}), /越界|outside|文件名/);
  assert.equal(fs.existsSync(path.join(base, 'escape.html')), false, '基目录之外不得落文件');
});

/* ── TK-82：外部 http(s) 引用门禁 ── */
test('TK-82: bootcdn 等非白名单外链一律判残留，构建中止', () => {
  const dir = path.join(work, 'tk82');
  const contentDir = path.join(dir, 'l93');
  fs.mkdirSync(contentDir, { recursive: true });
  const link = 'https://cdn.bootcdn.net/ajax/libs/normalize/8.0.1/normalize.min.css';
  fs.writeFileSync(
    path.join(contentDir, 'content.json'),
    JSON.stringify(
      {
        schemaVersion: '1.0.0',
        lecture: {
          number: 93,
          key: 'l93',
          title: '外链夹具',
          chapterId: null,
          sourceFile: '第93讲.html',
          outputFile: 'tk82-fixture.html',
          description: '',
        },
        hero: { watermark: '93', eyebrow: '', label: '第93讲', title: '外链夹具', subtitle: '', meta: [] },
        toc: [],
        blocks: [
          {
            id: 'l93-card-1',
            type: 'card',
            parent: null,
            order: 0,
            anchor: 'l93-card-1',
            title: '卡片',
            content: [{ k: 'html', html: `<p>外链<link rel="stylesheet" href="${link}"></p>` }],
          },
        ],
        missingFigures: [],
      },
      null,
      2,
    ),
    'utf8',
  );
  const outDir = path.join(dir, 'out');
  const r = runBuild(contentDir, outDir, path.join(outDir, 'data'));
  assert.equal(r.status, 2, `非白名单外链应判门禁失败；stdout=${r.stdout.slice(0, 300)}`);
  assert.match(r.stderr, /cdn\.bootcdn\.net/, '错误信息应点名残留外链');
  assert.equal(fs.existsSync(path.join(outDir, 'tk82-fixture.html')), false, '门禁失败不得落产物');
});

/* ── TK-158：argv 守卫与可操作错误 ── */
test('TK-158: import extract.mjs 不执行 main（可被测试安全直引）', async () => {
  await assert.doesNotReject(() => import(`file://${EXTRACT.replace(/\\/g, '/')}`));
});

test('TK-158: 缺 --source 给可操作错误而非裸堆栈', () => {
  const r = spawnSync(process.execPath, [EXTRACT], { encoding: 'utf8', cwd: ROOT });
  assert.notEqual(r.status, 0, '缺参应非零退出');
  assert.match(r.stderr, /--source/, `错误信息应指明缺 --source；stderr=${r.stderr.slice(0, 300)}`);
});

test('TK-158: 原件缺 <main> 给可操作错误', () => {
  const dir = path.join(work, 'tk158');
  const source = writeSource(
    dir,
    '第94讲.html',
    '<!doctype html><html><head><title>第94讲 · 无正文</title></head><body><p>没有 main。</p></body></html>',
  );
  const r = runExtract(source, path.join(dir, 'content'), 94);
  assert.notEqual(r.status, 0, '缺 main 应非零退出');
  assert.match(r.stderr, /<main>/, `错误信息应指明缺 <main>；stderr=${r.stderr.slice(0, 300)}`);
});

test('TK-158: build content.json 缺失给明确错误与修复指引', () => {
  const dir = path.join(work, 'tk158-build');
  const emptyDir = path.join(dir, 'l95');
  fs.mkdirSync(emptyDir, { recursive: true });
  const outDir = path.join(dir, 'out');
  const r = runBuild(emptyDir, outDir, path.join(outDir, 'data'));
  assert.notEqual(r.status, 0, '内容源缺失应非零退出');
  assert.match(r.stderr, /content\.json/, `错误信息应点名 content.json；stderr=${r.stderr.slice(0, 300)}`);
  assert.match(r.stderr, /extract/, '错误信息应给出先跑 extract 的指引');
});

/* ── TK-159：索引 chapters 段每次刷新 ── */
test('TK-159: 重建单讲时索引 chapters 段跟随 chapters.json 刷新', () => {
  const dir = path.join(work, 'tk159');
  const manifestDir = path.join(dir, 'data');
  fs.mkdirSync(manifestDir, { recursive: true });
  const stale = {
    schemaVersion: '1.0.0',
    generatedAt: '2020-01-01T00:00:00.000Z',
    lectures: [
      {
        number: 1,
        key: 'l1',
        title: '旧讲次',
        chapterId: 'ch1',
        sourceFile: '第1讲.html',
        outputFile: '第1讲_旧.html',
        manifestFile: 'manifest-l1.json',
        blockCount: 1,
      },
    ],
    chapters: CHAPTERS.chapters.map((c) => ({ id: c.id, title: '旧章名-' + c.id, lectures: c.lectures })),
  };
  fs.writeFileSync(path.join(manifestDir, 'manifest.json'), JSON.stringify(stale, null, 2), 'utf8');

  const contentDir = path.join(work, 'content', 'l90');
  const outDir = path.join(dir, 'out');
  const r = runBuild(contentDir, outDir, manifestDir);
  assert.equal(r.status, 0, `build 应成功；stderr=${r.stderr}`);
  const index = JSON.parse(fs.readFileSync(path.join(manifestDir, 'manifest.json'), 'utf8'));
  assert.deepEqual(
    index.chapters,
    CHAPTERS.chapters.map((c) => ({ id: c.id, title: c.title, lectures: c.lectures })),
    'chapters 段须每次以 chapters.json 为准刷新',
  );
  assert.deepEqual(
    index.lectures.map((l) => l.key),
    ['l1', 'l90'],
    '既有讲次条目保留，按序号升序合并',
  );
});

/* ── TK-154：注册表 source 宣称收窄到已实现形态 ── */
test('TK-154: answer/summary 的 source 宣称与 extract 实现一致', () => {
  const types = readSchema('block-types.json').types;
  assert.equal(types.answer.source, 'details.answer', 'answer 只实现 details.answer 形态');
  assert.doesNotMatch(
    types.summary.source,
    /div\.summary|sec-label/,
    'summary 只实现 fbox+「总结」前缀，不宣称 div.summary / sec-label 分支',
  );
  assert.match(types.summary.source, /div\.fbox/, 'summary 的已实现形态须保留');
});

/* ── TK-155：缺图上下文以引用处为中心 ── */
test('TK-155: normContext 以图号引用 index 为中心取前后各 60 字', () => {
  const dir = path.join(work, 'tk155');
  const body = '前'.repeat(100) + '见图9-1所示' + '后'.repeat(100);
  const html =
    '<!doctype html><html><head><title>第96讲 · 上下文夹具</title></head><body><main>' +
    `<section class="card" id="c1"><h2>卡片</h2><p>${body}</p></section></main></body></html>`;
  const source = writeSource(dir, '第96讲.html', html);
  const outDir = path.join(dir, 'content');
  const r = runExtract(source, outDir, 96);
  assert.equal(r.status, 0, `extract 应成功；stderr=${r.stderr}`);
  const content = JSON.parse(fs.readFileSync(path.join(outDir, 'l96', 'content.json'), 'utf8'));
  const fig = content.missingFigures.find((f) => f.figure === '图9-1');
  assert.ok(fig, '应登记图9-1 缺图条目');
  const at = fig.context.indexOf('图9-1');
  assert.ok(at >= 0, `上下文须含引用本身：${fig.context}`);
  assert.ok(fig.context.length <= 120, `上下文至多 120 字，实为 ${fig.context.length}`);
  assert.ok(at >= 55 && at <= 65, `引用须落在上下文中心（前后各约 60 字），实际偏移 ${at}`);
});

/* ── TK-156：annotation 备选分支 display 推断 ── */
test('TK-156: annotation 备选回读按父级 display / katex-display 推断行间公式', () => {
  const latex = 'x^2+y^2';
  const blockHtml =
    `<main><span class="katex-display"><span class="katex"><math display="block">` +
    `<semantics><annotation encoding="application/x-tex">${latex}</annotation></semantics></math></span></span></main>`;
  const tokens = extractTokens(parse(blockHtml), 'rendered');
  const math = tokens.filter((t) => t.t === 'math');
  assert.equal(math.length, 1);
  assert.equal(math[0].v, latex);
  assert.equal(math[0].d, true, '父级 math display="block" / katex-display 应推断为行间公式');

  const sourceTokens = extractTokens(parse(`<main><p>$$${latex}$$</p></main>`), 'source');
  assert.deepEqual(diffTokens(sourceTokens, tokens), [], '行间公式往返序列须一致（C2 不假失败）');
});

test('TK-156: 行内 annotation 仍记 d:false（边界对照）', () => {
  const html =
    '<main><p>正文 <span class="katex"><annotation encoding="application/x-tex">a^2</annotation></span> 结束</p></main>';
  const math = extractTokens(parse(html), 'rendered').filter((t) => t.t === 'math');
  assert.equal(math.length, 1);
  assert.equal(math[0].d, false, '无 display 祖先时保持行内');
});
