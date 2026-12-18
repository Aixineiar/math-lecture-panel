/* W23 / D62：export.run 覆盖层固化（edit-overlay + drag-overlay → 讲义 HTML 新文件）。
 *
 * 判据（D62 §3/§5）：读 sidecar → 应用 edit ops（create/update/delete/convert/edit-latex）→
 * 应用 drag moves → 用构建期同一套渲染器重渲染 main 区 → 只写 out/export/ 新文件。
 * 硬边界：原讲义与 data/ 一律不动；target 只许落在 out/export/ 内；acknowledge 必填；
 * 响应严格四字段（outputFile/appliedOps/blockCount/contentHashChanged，D-134）。
 *
 * 夹具：extract→build 到 tmp/ 后整目录复制；每例独立项目，绝不写 src/content、data、真实 out/。
 * 红前：export.run 仍 skeleton 时本文件在「成功导出」断言处红；handler 落地后转绿。 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { createPhase3Handlers } from '../../src/math/phase3-handlers.mjs';
import { ALL_MATH_LECTURE_OPERATION_SPECS } from '../../src/math/operations.mjs';
import { Store, EDIT_OP_SCHEMA } from '../../src/plugin/math-lecture/lib/store.mjs';
import { IntentQueue } from '../../src/engine/node/intent-queue.mjs';
import { createAiBus } from '../../src/engine/node/ai-bus.mjs';
import { resolveExportTarget } from '../../src/math/export-overlay.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const MAIN_OPEN = '<main class="mlp-main" id="mlp-main">';

let work = null;

const FIXTURE_SOURCE = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>第1讲 · 导出夹具</title>
<meta name="description" content="W23 导出夹具">
</head>
<body>
<header class="hero">
  <div class="hero-watermark">1</div>
  <div class="eyebrow">高等数学</div>
  <h1>第1讲 <span class="accent">导出夹具</span></h1>
  <p class="subtitle">副标题</p>
  <div class="hero-meta"><span>元信息</span></div>
</header>
<nav class="sidebar">
  <a href="#l1-card-1">卡片一</a>
  <a href="#l1-card-2">卡片二</a>
</nav>
<main>
<section class="card" id="card-1" data-num="01">
  <h2>极限</h2>
  <p>正文 $x^2$。</p>
  <div class="example" id="ex-1-1">
    <div class="example-head"><span class="ex-title">例1.1</span></div>
    <div class="example-body"><div>求 $\\lim_{x\\to 0} x$。</div></div>
    <details class="answer" id="ans-1-1"><summary>解析</summary><div class="answer-body"><p>答案 $0$。</p></div></details>
  </div>
</section>
<section class="card" id="card-2" data-num="02">
  <h2>第二块</h2>
  <p>无公式。</p>
</section>
</main>
</body>
</html>
`;

function sha256(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

function hashFile(file) {
  return sha256(fs.readFileSync(file));
}

function hashTree(dir) {
  const rows = [];
  const walk = (d) => {
    for (const name of fs.readdirSync(d).sort()) {
      const p = path.join(d, name);
      const st = fs.statSync(p);
      if (st.isDirectory()) walk(p);
      else rows.push(`${path.relative(dir, p).split(path.sep).join('/')}:${sha256(fs.readFileSync(p))}`);
    }
  };
  if (!fs.existsSync(dir)) return '';
  walk(dir);
  return sha256(rows.join('\n'));
}

function mainParts(html) {
  const start = html.indexOf(MAIN_OPEN);
  assert.notEqual(start, -1, 'built HTML 缺少 mlp-main 起点');
  const openEnd = start + MAIN_OPEN.length;
  const close = html.indexOf('</main>', openEnd);
  assert.notEqual(close, -1, 'built HTML 缺少 main 闭合');
  return { head: html.slice(0, openEnd), inner: html.slice(openEnd, close), tail: html.slice(close) };
}

function mainInner(html) {
  return mainParts(html).inner;
}

before(() => {
  fs.mkdirSync(path.join(ROOT, 'tmp'), { recursive: true });
  work = fs.mkdtempSync(path.join(ROOT, 'tmp', 'st83-'));
  const base = path.join(work, 'base');
  const source = path.join(work, 'source.html');
  fs.writeFileSync(source, FIXTURE_SOURCE, 'utf8');

  const contentDir = path.join(base, 'src', 'content');
  execFileSync(
    process.execPath,
    [path.join(ROOT, 'src/template/build/extract.mjs'), '--source', source, '--out', contentDir, '--lecture', '1'],
    { cwd: ROOT, encoding: 'utf8' },
  );

  const outDir = path.join(base, 'out');
  execFileSync(
    process.execPath,
    [
      path.join(ROOT, 'src/template/build/build.mjs'),
      '--content',
      path.join(contentDir, 'l1'),
      '--style',
      path.join(ROOT, 'src/template/styles/lecture-paper'),
      '--out',
      outDir,
      '--manifest-dir',
      path.join(outDir, 'data'),
      '--name',
      'l1.html',
    ],
    { cwd: ROOT, encoding: 'utf8' },
  );

  fs.mkdirSync(path.join(outDir, 'lectures'), { recursive: true });
  fs.renameSync(path.join(outDir, 'l1.html'), path.join(outDir, 'lectures', 'l1.html'));
});

after(() => {
  if (work) fs.rmSync(work, { recursive: true, force: true });
});

let projectSeq = 0;

function makeProject() {
  projectSeq += 1;
  const root = path.join(work, `p${projectSeq}`);
  fs.cpSync(path.join(work, 'base'), root, { recursive: true });
  const store = new Store({
    projectDir: root,
    outDir: 'out',
    contentDir: 'src/content',
    sidecarDir: 'data/sidecar',
  });
  const intentQueue = new IntentQueue();
  const service = {
    config: { projectDir: root, outDir: 'out', contentDir: 'src/content', sidecarDir: 'data/sidecar' },
    store,
    intentQueue,
    editOpSchema: EDIT_OP_SCHEMA,
    async readSidecar(kind) {
      return store.readSidecar(kind);
    },
    async writeSidecar(kind, data, expectedRevision, context) {
      return store.writeSidecar(kind, () => data, expectedRevision, context);
    },
  };
  const handlers = createPhase3Handlers(service, { intentQueue });
  service.bus = createAiBus(
    ALL_MATH_LECTURE_OPERATION_SPECS.map((spec) => (spec.legacy ? spec : { ...spec, handler: handlers[spec.name] })),
  );
  return { root, store, service, bus: service.bus };
}

const dispatch = (bus, op, params = {}, caller = 'tool') =>
  bus.dispatch({ v: 1, op, params, ctx: { caller, traceId: 'st83' } });

function seedEdit(store, ops) {
  store.writeSidecar('edit-overlay', (cur) => ({ ...cur, ops }), 0);
}

function seedDrag(store, lecture, moves) {
  store.writeSidecar(
    'drag-overlay',
    (cur) => ({
      ...cur,
      lectures: { ...(cur.lectures || {}), [lecture]: { moves, updatedAt: '2026-12-10T00:00:00.000Z' } },
    }),
    0,
  );
}

const op = (id, opName, extra) => ({
  opId: id,
  lecture: 'l1',
  op: opName,
  at: '2026-12-10T00:00:00.000Z',
  ...extra,
});

function exportIncluded(p, include, extra = {}) {
  return dispatch(p.bus, 'export.run', { lecture: 'l1', include, acknowledge: true, ...extra });
}

function readExported(root, outputFile) {
  return fs.readFileSync(path.join(root, outputFile.split('/').join(path.sep)), 'utf8');
}

test('W23-01 空侧车导出成功：四字段、main 外字节相等、原件与 data/ 不动', async () => {
  const p = makeProject();
  const builtFile = path.join(p.root, 'out', 'lectures', 'l1.html');
  const beforeHtml = fs.readFileSync(builtFile);
  const beforeData = hashTree(path.join(p.root, 'out', 'data'));
  const beforeSidecar = hashTree(path.join(p.root, 'data'));

  const res = await exportIncluded(p, ['edit-overlay', 'drag-overlay']);
  assert.equal(res.ok, true, res.error && res.error.message);
  assert.deepEqual(Object.keys(res.data).sort(), ['appliedOps', 'blockCount', 'contentHashChanged', 'outputFile']);
  assert.equal(res.data.outputFile, 'out/export/l1.html');
  assert.equal(res.data.appliedOps, 0);
  assert.equal(res.data.blockCount, 4);
  assert.deepEqual(res.data.contentHashChanged, []);

  const content = JSON.parse(fs.readFileSync(path.join(p.root, 'src/content/l1/content.json'), 'utf8'));
  assert.equal(res.data.blockCount, content.blocks.length);

  const original = beforeHtml.toString('utf8');
  const exported = readExported(p.root, res.data.outputFile);
  const a = mainParts(original);
  const b = mainParts(exported);
  assert.equal(b.head, a.head, 'main 起点之前字节须逐字相同');
  assert.equal(b.tail, a.tail, 'main 闭合之后字节须逐字相同');
  assert.equal(b.inner, a.inner, '空覆盖层导出 main 区应与原件逐字相同');

  assert.equal(hashFile(builtFile), sha256(beforeHtml), '原讲义不得改动');
  assert.equal(hashTree(path.join(p.root, 'out', 'data')), beforeData, 'out/data 不得改动');
  assert.equal(hashTree(path.join(p.root, 'data')), beforeSidecar, 'data/sidecar 不得改动');
});

test('W23-02 update-block：content 覆盖自身 html 段、title/label 生效、块 id 不变', async () => {
  const p = makeProject();
  seedEdit(p.store, [
    op('u1', 'update-block', { blockId: 'l1-card-2', update: { content: '<p>更新 $y$</p>' } }),
    op('u2', 'update-block', { blockId: 'l1-ex-1-1', update: { title: '改标题', label: '例9.9' } }),
  ]);
  const res = await exportIncluded(p, ['edit-overlay']);
  assert.equal(res.ok, true, res.error && res.error.message);
  assert.equal(res.data.appliedOps, 2);
  assert.equal(res.data.blockCount, 4);
  assert.deepEqual([...res.data.contentHashChanged].sort(), ['l1-card-2', 'l1-ex-1-1']);

  const html = mainInner(readExported(p.root, res.data.outputFile));
  assert.match(html, /更新 /);
  assert.match(html, /data-latex="y"/, 'update 的内容重新预渲染公式');
  assert.doesNotMatch(html, /第二块/, '旧自身 html 段被覆盖');
  assert.match(html, /例9\.9/, 'example 头部 label 生效');
  assert.match(html, /data-block-id="l1-card-2"/, '块 id 不变');
});

test('W23-03 create-block：真正进入块树（根 order 定位）、blockCount+1、新 id 可寻', async () => {
  const p = makeProject();
  seedEdit(p.store, [
    op('c1', 'create-block', {
      blockId: 'l1-card-9',
      create: { type: 'card', parent: null, order: 9, title: '新增卡', content: '<p>新块 $z$</p>' },
    }),
  ]);
  const res = await exportIncluded(p, ['edit-overlay']);
  assert.equal(res.ok, true, res.error && res.error.message);
  assert.equal(res.data.blockCount, 5);
  assert.deepEqual(res.data.contentHashChanged, ['l1-card-9']);

  const html = mainInner(readExported(p.root, res.data.outputFile));
  assert.match(html, /id="l1-card-9" data-block-id="l1-card-9" data-block-type="card"/);
  assert.match(html, /data-latex="z"/);
  assert.ok(html.indexOf('新块') > html.indexOf('第二块'), 'order 9 的根块排在原两根之后');
});

test('W23-04 delete-block：块与子孙一起删除、无悬空引用、blockCount 递减', async () => {
  const p = makeProject();
  seedEdit(p.store, [op('d1', 'delete-block', { blockId: 'l1-ex-1-1' })]);
  const res = await exportIncluded(p, ['edit-overlay']);
  assert.equal(res.ok, true, res.error && res.error.message);
  assert.equal(res.data.blockCount, 2);
  assert.deepEqual(res.data.contentHashChanged, [], 'delete 不进 contentHashChanged');

  const html = mainInner(readExported(p.root, res.data.outputFile));
  assert.doesNotMatch(html, /l1-ex-1-1/);
  assert.doesNotMatch(html, /l1-ans-1-1/, '子孙块随父删除');
  assert.doesNotMatch(html, /答案/, '答案块内容不再出现');
});

test('W23-05 convert-type：type/subtype 切换、内容保留、标签原样', async () => {
  const p = makeProject();
  seedEdit(p.store, [
    op('v1', 'convert-type', { blockId: 'l1-card-2', convert: { toType: 'note', toSubtype: 'warn' } }),
  ]);
  const res = await exportIncluded(p, ['edit-overlay']);
  assert.equal(res.ok, true, res.error && res.error.message);
  assert.deepEqual(res.data.contentHashChanged, ['l1-card-2']);

  const html = mainInner(readExported(p.root, res.data.outputFile));
  assert.match(html, /class="mlp-note mlp-note--warn note /);
  assert.match(html, /data-block-id="l1-card-2" data-block-type="note"/);
  assert.match(html, /第二块/, '内容保留');
  assert.doesNotMatch(html, /data-block-id="l1-card-2" data-block-type="card"/, '原 card 外壳不再出现');
});

test('W23-06 edit-latex mathIndex：KaTeX 与 data-latex 重渲染；rebuildMath:false 不动渲染', async () => {
  const p = makeProject();
  seedEdit(p.store, [
    op('x1', 'edit-latex', { blockId: 'l1-card-1', latex: { mathIndex: 0, latex: '\\frac{1}{2}', previous: 'x^2' } }),
  ]);
  const rebuilt = await exportIncluded(p, ['edit-overlay']);
  assert.equal(rebuilt.ok, true, rebuilt.error && rebuilt.error.message);
  const html = mainInner(readExported(p.root, rebuilt.data.outputFile));
  assert.match(html, /data-latex="\\frac\{1\}\{2\}"/, 'mathIndex 命中的公式按新源重渲染');
  assert.doesNotMatch(html, /data-latex="x\^2"/);

  const p2 = makeProject();
  seedEdit(p2.store, [
    op('x2', 'edit-latex', { blockId: 'l1-card-1', latex: { mathIndex: 0, latex: '\\frac{1}{2}', previous: 'x^2' } }),
  ]);
  const untouched = await exportIncluded(p2, ['edit-overlay'], { rebuildMath: false });
  assert.equal(untouched.ok, true, untouched.error && untouched.error.message);
  const html2 = mainInner(readExported(p2.root, untouched.data.outputFile));
  assert.match(html2, /data-latex="x\^2"/, 'rebuildMath:false 时原渲染不动');
  assert.doesNotMatch(html2, /\\frac\{1\}\{2\}/);
  assert.equal(Object.prototype.hasOwnProperty.call(untouched.data, 'mathRebuilt'), false, 'D-134：响应严格四字段');
});

test('W23-07 drag move：重排生效、id 保留、contentHashChanged 记块 id', async () => {
  const p = makeProject();
  seedDrag(p.store, 'l1', [{ blockId: 'l1-card-2', parent: null, order: 0 }]);
  const res = await exportIncluded(p, ['drag-overlay']);
  assert.equal(res.ok, true, res.error && res.error.message);
  assert.equal(res.data.appliedOps, 1);
  assert.deepEqual(res.data.contentHashChanged, ['l1-card-2']);

  const html = mainInner(readExported(p.root, res.data.outputFile));
  assert.ok(html.indexOf('第二块') < html.indexOf('极限'), 'order 0 的卡片排到最前');
  assert.match(html, /data-block-id="l1-card-1"/);
  assert.match(html, /data-block-id="l1-card-2"/);
});

test('W23-08 target 越界与 acknowledge 拒绝；合法子路径可导出', async () => {
  const p = makeProject();
  for (const target of ['../x.html', 'D:/abs/x.html', 'out/lectures/x.html', 'out/export/../../out/lectures/x.html']) {
    const res = await exportIncluded(p, ['edit-overlay'], { target });
    assert.equal(res.ok, false, `target=${target} 应被拒绝`);
    assert.equal(res.error.reason, 'bad-request', `target=${target}`);
  }

  const noAck = await dispatch(p.bus, 'export.run', { lecture: 'l1', include: ['edit-overlay'] });
  assert.equal(noAck.ok, false);
  assert.equal(noAck.error.reason, 'confirmation-required');

  const good = await exportIncluded(p, ['edit-overlay'], { target: 'out/export/sub/custom.html' });
  assert.equal(good.ok, true, good.error && good.error.message);
  assert.equal(good.data.outputFile, 'out/export/sub/custom.html');
  assert.ok(fs.existsSync(path.join(p.root, 'out', 'export', 'sub', 'custom.html')));

  assert.throws(
    () => resolveExportTarget(p.root, 'out/export', 'out/lectures/x.html', 'l1.html'),
    (err) => err && err.reason === 'bad-request',
    '解析函数本身也拒绝越界 target',
  );
});

test('W23-09 可重复导出且不触碰原件/data；同 target 覆盖为幂等自然行为', async () => {
  const p = makeProject();
  const built = path.join(p.root, 'out', 'lectures', 'l1.html');
  const dataHash = hashTree(path.join(p.root, 'out', 'data'));
  const originalHash = hashFile(built);

  const first = await exportIncluded(p, ['edit-overlay']);
  const firstBytes = readExported(p.root, first.data.outputFile);
  const second = await exportIncluded(p, ['edit-overlay']);
  const secondBytes = readExported(p.root, second.data.outputFile);

  assert.equal(first.ok && second.ok, true);
  assert.equal(secondBytes, firstBytes, '同输入重跑字节相同');
  assert.equal(hashFile(built), originalHash);
  assert.equal(hashTree(path.join(p.root, 'out', 'data')), dataHash);
});

test('W23-10 include 隔离：只含 drag 时 edit 不生效；只含 edit 时 drag 不生效', async () => {
  const dragOnly = makeProject();
  seedEdit(dragOnly.store, [
    op('i1', 'update-block', { blockId: 'l1-card-2', update: { content: '<p>不应出现</p>' } }),
  ]);
  seedDrag(dragOnly.store, 'l1', [{ blockId: 'l1-card-2', parent: null, order: 0 }]);
  const a = await exportIncluded(dragOnly, ['drag-overlay']);
  assert.equal(a.ok, true, a.error && a.error.message);
  assert.equal(a.data.appliedOps, 1, '未 include edit-overlay 时 edit op 不计数');
  const aHtml = mainInner(readExported(dragOnly.root, a.data.outputFile));
  assert.doesNotMatch(aHtml, /不应出现/);
  assert.match(aHtml, /第二块/);
  assert.ok(aHtml.indexOf('第二块') < aHtml.indexOf('极限'));

  const editOnly = makeProject();
  seedEdit(editOnly.store, [
    op('i2', 'update-block', { blockId: 'l1-card-2', update: { content: '<p>应当出现</p>' } }),
  ]);
  seedDrag(editOnly.store, 'l1', [{ blockId: 'l1-card-2', parent: null, order: 0 }]);
  const b = await exportIncluded(editOnly, ['edit-overlay']);
  assert.equal(b.ok, true, b.error && b.error.message);
  assert.equal(b.data.appliedOps, 1);
  const bHtml = mainInner(readExported(editOnly.root, b.data.outputFile));
  assert.match(bHtml, /应当出现/);
  assert.ok(bHtml.indexOf('极限') < bHtml.indexOf('应当出现'), '未 include drag 时顺序不变（card1 仍 first）');
});

test('W23-11 drag 引用已被 edit 删除的块 → bad-request', async () => {
  const p = makeProject();
  seedEdit(p.store, [op('z1', 'delete-block', { blockId: 'l1-ex-1-1' })]);
  seedDrag(p.store, 'l1', [{ blockId: 'l1-ex-1-1', parent: null, order: 0 }]);
  const res = await exportIncluded(p, ['edit-overlay', 'drag-overlay']);
  assert.equal(res.ok, false);
  assert.equal(res.error.reason, 'bad-request');
  assert.equal(fs.existsSync(path.join(p.root, 'out', 'export', 'l1.html')), false, '失败不落半成品');
});

test('W23-12 全量 15 讲导出冒烟：逐讲 main 外字节相等、blockCount 与内容一致', async () => {
  const root = path.join(work, 'all15');
  /* 多工作区（docs/workspaces-design.md §2.4）：build:all 的产物在默认工作区 out/default/；
   * 本测试仍把真实产物拷进临时项目的旧平铺布局，验证 export 处理器对 15 讲的通用行为。 */
  const realDefault = path.join(ROOT, 'out', 'default');
  const realManifest = JSON.parse(fs.readFileSync(path.join(realDefault, 'data', 'manifest.json'), 'utf8'));
  fs.mkdirSync(path.join(root, 'out', 'lectures'), { recursive: true });
  fs.mkdirSync(path.join(root, 'out', 'data'), { recursive: true });
  fs.copyFileSync(path.join(realDefault, 'data', 'manifest.json'), path.join(root, 'out', 'data', 'manifest.json'));
  fs.mkdirSync(path.join(root, 'src', 'content'), { recursive: true });

  const store = new Store({ projectDir: root, outDir: 'out', contentDir: 'src/content', sidecarDir: 'data/sidecar' });
  const intentQueue = new IntentQueue();
  const service = {
    config: { projectDir: root, outDir: 'out', contentDir: 'src/content', sidecarDir: 'data/sidecar' },
    store,
    intentQueue,
    editOpSchema: EDIT_OP_SCHEMA,
    async readSidecar(kind) {
      return store.readSidecar(kind);
    },
    async writeSidecar(kind, data, expectedRevision, context) {
      return store.writeSidecar(kind, () => data, expectedRevision, context);
    },
  };
  const handlers = createPhase3Handlers(service, { intentQueue });
  service.bus = createAiBus(
    ALL_MATH_LECTURE_OPERATION_SPECS.map((spec) => (spec.legacy ? spec : { ...spec, handler: handlers[spec.name] })),
  );

  const lectures = realManifest.lectures.filter((l) => /^l\d+$/.test(l.key));
  assert.equal(lectures.length, 15, '真实清单应有 15 讲');
  for (const lecture of lectures) {
    fs.cpSync(path.join(ROOT, 'src/content', lecture.key), path.join(root, 'src/content', lecture.key), {
      recursive: true,
    });
    const builtAt = path.join(realDefault, 'lectures', lecture.outputFile);
    const dest = path.join(root, 'out', 'lectures', lecture.outputFile);
    if (fs.existsSync(builtAt)) {
      fs.copyFileSync(builtAt, dest);
    } else {
      /* 默认工作区万一缺这份正文（如未执行 npm run build:all）：用同一内容现建一份到 tmp。 */
      execFileSync(
        process.execPath,
        [
          path.join(ROOT, 'src/template/build/build.mjs'),
          '--content',
          path.join(root, 'src/content', lecture.key),
          '--style',
          path.join(ROOT, 'src/template/styles/lecture-paper'),
          '--out',
          path.join(root, 'out', 'lectures'),
          '--manifest-dir',
          path.join(root, 'out', 'data-l3'),
          '--name',
          lecture.outputFile,
        ],
        { cwd: ROOT, encoding: 'utf8' },
      );
    }
  }

  for (const lecture of lectures) {
    const before = fs.readFileSync(path.join(root, 'out', 'lectures', lecture.outputFile), 'utf8');
    const res = await dispatch(service.bus, 'export.run', {
      lecture: lecture.key,
      include: ['edit-overlay', 'drag-overlay'],
      acknowledge: true,
    });
    assert.equal(res.ok, true, `${lecture.key}: ${res.error && res.error.message}`);
    const content = JSON.parse(fs.readFileSync(path.join(root, 'src/content', lecture.key, 'content.json'), 'utf8'));
    assert.equal(res.data.blockCount, content.blocks.length, `${lecture.key} blockCount`);
    const after = fs.readFileSync(path.join(root, res.data.outputFile.split('/').join(path.sep)), 'utf8');
    const a = mainParts(before);
    const b = mainParts(after);
    assert.equal(b.head, a.head, `${lecture.key} main 前字节`);
    assert.equal(b.tail, a.tail, `${lecture.key} main 后字节`);
    assert.equal(
      hashFile(path.join(root, 'out', 'lectures', lecture.outputFile)),
      sha256(Buffer.from(before)),
      `${lecture.key} 原件不动`,
    );
  }
});

test('W23-13 delete-block 删除不存在的块 → not-found，不产出导出件、原件与 data/ 不动', async () => {
  const p = makeProject();
  const builtFile = path.join(p.root, 'out', 'lectures', 'l1.html');
  const beforeHtml = fs.readFileSync(builtFile);
  const beforeData = hashTree(path.join(p.root, 'out', 'data'));
  /* 前面放一条合法 update，证明导出在 delete 处整体中止，而不是把前半段写出去。 */
  seedEdit(p.store, [
    op('u1', 'update-block', { blockId: 'l1-card-2', update: { content: '<p>不应落地</p>' } }),
    op('d-ghost', 'delete-block', { blockId: 'l1-ghost' }),
  ]);

  const res = await exportIncluded(p, ['edit-overlay']);
  assert.equal(res.ok, false, '删不存在的块必须失败');
  assert.equal(res.error.reason, 'not-found');
  assert.equal(res.error.details.blockId, 'l1-ghost', '错误带 blockId');
  assert.equal(res.error.details.opId, 'd-ghost', '错误带 opId');
  assert.equal(fs.existsSync(path.join(p.root, 'out', 'export', 'l1.html')), false, '失败不得产出导出件');
  assert.equal(hashFile(builtFile), sha256(beforeHtml), '原讲义不得改动');
  assert.equal(hashTree(path.join(p.root, 'out', 'data')), beforeData, 'out/data 不得改动');
});
