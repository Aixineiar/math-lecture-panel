/* UX-12（汇总实例化与白屏/切回丢失）回归用例。
 *
 * 覆盖三条用户实测缺陷的验收口径：
 *   ① 开汇总偶发白屏闪：iframe 常驻、空 srcdoc 不清屏，新文档就绪后才原子替换；
 *   ② 本讲汇总切走再切回后汇总面消失：view 归页签，激活不改 view，切回恢复离开时那一面；
 *   ③ 闲置再进入闪一下：二次进入零 RPC、零重解析、零 srcdoc 重建，iframe 与滚动位原样保留。
 *
 * 实例化口径：总汇总（全书，instId='book'）与本讲汇总（instId='lecture:<key>'）各持独立的
 * 条目 / srcdoc / iframe / 滚动位置；取数缓存共用，渲染实例互不覆盖。
 *
 * 手法与 tk170 / ux9 同口径：createPanelFixture 跑真实面板组件体；iframe 不真渲染，正文帧用假帧记账。
 * 生产源码不留测试钩子。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPanelFixture, walk } from './tk170-fixture.mjs';
import { CLIENT_PATH } from './client-fixture.mjs';
import { loadInstrumentedClient } from './client-probe.mjs';

const LECTURES = [
  { number: 1, key: 'l1', title: '函数极限与连续', chapterId: 'ch1', outputFile: 'l1.html', blockCount: 20 },
  { number: 2, key: 'l2', title: '数列极限', chapterId: 'ch1', outputFile: 'l2.html', blockCount: 16 },
];

const DOC_TABS = 'mlp.panel.doc-tabs';

function digestArticle(lectureKey, i) {
  return (
    `<article class="mlp-example example mlp-digest-item" id="digest-${lectureKey}-${lectureKey}-ex-${i}" ` +
    `data-lecture="${lectureKey}" data-block="${lectureKey}-ex-${i}" data-anchor="#${lectureKey}-ex-${i}" data-chapter="ch1">` +
    `<div class="mlp-example-head"><span class="mlp-ex-title ex-title">例1.${i} 求极限</span></div>` +
    `<div class="mlp-example-body">设函数连续，求极限。</div></article>`
  );
}

function digestSection(lectureKey, items) {
  const arts = Array.from({ length: items }, (_, i) => digestArticle(lectureKey, i + 1)).join('\n');
  return (
    `<section class="mlp-digest-lecture" id="digest-lec-${lectureKey}" data-lecture="${lectureKey}">` +
    `<h2 class="mlp-digest-lecture-title">第1讲<span class="mlp-accent"> 函数极限</span>` +
    `<span class="mlp-digest-count"> ${items} 题</span></h2>${arts}</section>`
  );
}

function fullDoc(inner) {
  return (
    '<!doctype html><html lang="zh-CN" data-mlp-pack="lecture-paper" data-mlp-theme="light"><head>' +
    '<meta charset="UTF-8"><title>题目汇总</title></head><body><main id="mlp-main">' +
    inner +
    '</main></body></html>'
  );
}

/* 记录每个 RPC 方法调用次数；renderDigest 按筛选返回一份可区分的文档 */
function digestApiStub(items) {
  const calls = [];
  const api = {
    async listLectures() {
      calls.push({ method: 'listLectures' });
      return { index: { lectures: LECTURES }, recognition: { lectures: LECTURES, ignored: [], chapters: [] } };
    },
    async renderDigest(filter) {
      calls.push({ method: 'renderDigest', args: filter });
      const lectureKey = (filter && filter.lecture) || 'l1';
      const modeTag = filter && filter.lecture ? 'lecture:' + lectureKey : 'book:all';
      return {
        mode: 'full',
        html: fullDoc(`<p data-inst="${modeTag}">${modeTag}</p>` + digestSection(lectureKey, items)),
        bytes: 0,
        totalBytes: 1100 * 1024,
        items,
        wrongItems: 0,
        lectures: 1,
        chapters: 1,
        mathCount: 0,
        mathErrors: [],
        chunks: 1,
        chunk: 0,
        nextCursor: null,
        tail: '',
        scope: lectureKey ? 'lecture' : 'all',
        filter,
      };
    },
    async renderDigestChunk() {
      calls.push({ method: 'renderDigestChunk' });
      return { html: '', done: true };
    },
    async listExamples(filter) {
      calls.push({ method: 'listExamples', args: filter });
      return { entries: [] };
    },
    async readSidecar(kind) {
      calls.push({ method: 'readSidecar', args: kind });
      return { revision: 1, entries: [] };
    },
  };
  api.calls = calls;
  return api;
}

function panelOf(fx) {
  const node = walk(fx.tree).find(
    (n) => n && n.props && n.props.panel && typeof n.props.panel.openDigestTab === 'function',
  );
  return node ? node.props.panel : null;
}

/* 汇总实例层：DigestLayer vnode，按 instId 区分 book / lecture:<key> */
function digestLayers(fx) {
  return walk(fx.tree).filter((n) => n && n.props && typeof n.props.digest === 'object' && n.props.src !== undefined);
}

function digestLayer(fx, instId) {
  const layers = digestLayers(fx);
  if (instId) return layers.find((l) => l.props.instId === instId) || null;
  return layers[0] || null;
}

function rpcCount(fx, method) {
  return fx.api.calls.filter((c) => c.method === method).length;
}

async function openLectureReady(fx, panel, lecture) {
  panel.openLecture(lecture, false);
  await fx.settle();
  const docId = fx.docIds()[0];
  fx.emit(docId, 'ready', { blocks: [], capabilities: ['theme', 'pack', 'jump', 'progress'] });
  await fx.settle();
  return docId;
}

/* 按讲次 key 定位页签并补发 ready（多讲次并存时 docIds()[0] 不一定是目标讲） */
async function openLectureByKey(fx, panel, lecture) {
  panel.openLecture(lecture, false);
  await fx.settle();
  let p = panelOf(fx);
  const doc = p.docTabs.find((d) => d.kind === 'lecture' && d.key === lecture.key);
  if (doc) fx.emit(doc.id, 'ready', { blocks: [], capabilities: ['theme', 'pack', 'jump', 'progress'] });
  await fx.settle();
  return doc ? doc.id : null;
}

/* ── 1. 切走再切回 10 次：汇总面仍在、srcDoc 未变、无白帧 ─────────────── */
test('UX12-1 10 次往返：book 汇总面常驻、srcDoc 逐字不变、零白帧', async () => {
  const fx = createPanelFixture({ lectures: LECTURES, api: digestApiStub(12) });
  fx.render();
  await fx.settle();
  const panel = panelOf(fx);
  assert.ok(panel, '取到面板对象');

  panel.openDigestTab();
  await fx.settle();
  const first = digestLayer(fx, 'book');
  assert.ok(first, '前置：book 汇总层在位');
  const initialSrc = String(first.props.src || '');
  assert.ok(initialSrc.length > 0, '前置：book srcdoc 非空');

  let srcChanges = 0;
  for (let i = 0; i < 10; i += 1) {
    /* 切走：回到正文讲次 */
    panel.openLecture(LECTURES[0], false);
    await fx.settle();
    /* 切回：总汇总页签 */
    panel.openDigestTab();
    await fx.settle();

    const layer = digestLayer(fx, 'book');
    assert.ok(layer, `第 ${i + 1} 次切回后 book 汇总层仍在树上（常驻不卸载）`);
    const src = String(layer.props.src || '');
    assert.ok(src.length > 0, `第 ${i + 1} 次切回后 srcdoc 非空（无白帧）`);
    if (src !== initialSrc) srcChanges += 1;
  }
  assert.equal(srcChanges, 0, '10 次往返 srcDoc 零变更（不重建文档）');
  fx.dispose();
});

/* ── 2. 总汇总 ↔ 本讲汇总互切：两实例 srcDoc 互不覆盖，切回不重取 ──────── */
test('UX12-2 book↔lecture 互切：实例文档互不覆盖，二次进入零 RPC', async () => {
  const fx = createPanelFixture({ lectures: LECTURES, api: digestApiStub(12) });
  fx.render();
  await fx.settle();
  const panel = panelOf(fx);

  /* 总汇总（book） */
  panel.openDigestTab();
  await fx.settle();
  const bookSrc = String(digestLayer(fx, 'book').props.src || '');
  assert.ok(bookSrc.length > 0, 'book 文档已上屏');

  /* 本讲汇总（lecture:l1） */
  await openLectureReady(fx, panel, LECTURES[0]);
  panel.showLectureDigest();
  await fx.settle();
  const lectureLayer = digestLayer(fx, 'lecture:l1');
  assert.ok(lectureLayer, 'lecture 汇总层在位');
  const lectureSrc = String(lectureLayer.props.src || '');
  assert.ok(lectureSrc.length > 0, 'lecture 文档已上屏');
  assert.notEqual(lectureSrc, bookSrc, '两实例文档内容不同（互不串台）');

  const baseRenderDigest = rpcCount(fx, 'renderDigest');
  const baseListExamples = rpcCount(fx, 'listExamples');
  const baseReadSidecar = rpcCount(fx, 'readSidecar');

  /* book → lecture → book → lecture 往返，不重取、不覆盖 */
  for (let i = 0; i < 3; i += 1) {
    panel.openDigestTab();
    await fx.settle();
    const backBook = digestLayer(fx, 'book');
    assert.ok(backBook, '回到 book 后实例层仍在');
    assert.equal(String(backBook.props.src || ''), bookSrc, 'book 文档未被 lecture 覆盖');

    panel.showLectureDigest();
    await fx.settle();
    const backLec = digestLayer(fx, 'lecture:l1');
    assert.ok(backLec, '回到 lecture 后实例层仍在');
    assert.equal(String(backLec.props.src || ''), lectureSrc, 'lecture 文档未被 book 覆盖');
  }

  assert.equal(rpcCount(fx, 'renderDigest'), baseRenderDigest, '二次进入零 renderDigest（缓存命中）');
  assert.equal(rpcCount(fx, 'listExamples'), baseListExamples, '往返不新增 listExamples');
  assert.equal(rpcCount(fx, 'readSidecar'), baseReadSidecar, '往返不新增 readSidecar');
  fx.dispose();
});

/* ── 3. activateDoc 不改 view（防回退单元断言） ────────────────────────── */
test('UX12-3 activateDoc 激活页签不复位 view：停在 summary 就保持 summary', async () => {
  const fx = createPanelFixture({ lectures: LECTURES, api: digestApiStub(12) });
  fx.render();
  await fx.settle();
  const panel = panelOf(fx);

  await openLectureReady(fx, panel, LECTURES[0]);
  panel.showLectureDigest();
  await fx.settle();
  let fresh = panelOf(fx);
  assert.equal(fresh.activeDoc.view, 'summary', '前置：本讲已切到汇总面');

  /* 再次激活同一个讲次页签：activateDoc 不得把 view 强制改回 reader */
  fresh.activateDoc(fresh.activeDoc.id);
  fx.render();
  await fx.settle();
  fresh = panelOf(fx);
  assert.equal(fresh.activeDoc.view, 'summary', '激活不改 view：汇总面被保留，不回正文');

  /* 源码防回退：activateDoc 体内不再有 lecture 分支复位 view=reader 的写点 */
  const SRC = readFileSync(CLIENT_PATH, 'utf8');
  const actStart = SRC.indexOf('const activateDoc = useCallback');
  assert.ok(actStart >= 0, '定位到 activateDoc');
  const actBody = SRC.slice(actStart, actStart + 2200);
  assert.doesNotMatch(actBody, /kind === 'lecture'[^}]*view: 'reader'/, 'activateDoc 不再强制复位 reader');
  fx.dispose();
});

/* ── 4. 落盘往返：docTabs 带 view（保留 level），重建后停在自己那一面 ──── */
test('UX12-4 落盘往返：view 与 level 随页签持久化，按盘重建恢复汇总面', async () => {
  const seed = {
    [DOC_TABS]: JSON.stringify({
      active: 0,
      tabs: [{ kind: 'lecture', key: 'l1', view: 'summary', level: 'lecture' }],
    }),
  };
  const fx1 = createPanelFixture({ lectures: LECTURES, api: digestApiStub(12), storage: seed });
  fx1.render();
  await fx1.settle();
  const panel1 = panelOf(fx1);

  const saved1 = JSON.parse(fx1.storage.getItem(DOC_TABS));
  assert.equal(saved1.tabs[0].view, 'summary', '落盘保留 view=summary');
  assert.equal(saved1.tabs[0].level, 'lecture', '落盘保留 level（不被覆盖）');
  assert.equal(saved1.tabs[0].kind, 'lecture', 'kind 仍是 lecture');

  /* 按落盘数据重建第二份面板（等价刷新后从 LS 恢复） */
  const fx2 = createPanelFixture({
    lectures: LECTURES,
    api: digestApiStub(12),
    storage: { [DOC_TABS]: fx1.storage.getItem(DOC_TABS) },
  });
  fx2.render();
  await fx2.settle();
  const panel2 = panelOf(fx2);
  assert.ok(panel2, '重建后面板在位');
  assert.equal(panel2.activeDoc.kind, 'lecture', '重建活动页签是讲次');
  assert.equal(panel2.activeDoc.view, 'summary', '重建后讲次页签停在汇总面（不回正文）');
  const saved2 = JSON.parse(fx2.storage.getItem(DOC_TABS));
  assert.equal(saved2.tabs[0].level, 'lecture', '重建往返 level 仍在');
  fx1.dispose();
  fx2.dispose();
});

/* ── 5. 关掉题目汇总页签：侧栏立即回到讲次目录，tab 与判别式一致 ────────── */
test('UX12-5 关掉汇总页签后侧栏立即回目录，无需再点本讲页签', async () => {
  const fx = createPanelFixture({ lectures: LECTURES, api: digestApiStub(12) });
  fx.render();
  await fx.settle();
  const panel = panelOf(fx);

  await openLectureReady(fx, panel, LECTURES[0]);
  panel.openDigestTab();
  await fx.settle();
  let p = panelOf(fx);
  const digestDoc = p.docTabs.find((d) => d.kind === 'digest');
  assert.ok(digestDoc, '前置：汇总页签在位');
  assert.equal(p.activeDoc.kind, 'digest', '前置：活动的是汇总页签');
  assert.equal(p.tab, 'digest', '前置：tab 停在汇总');

  /* 关掉汇总页签：活动页签回到讲次，侧栏面按活动页签 kind/view 派生，不再看残留 tab */
  p.closeDoc(digestDoc.id);
  await fx.settle();
  p = panelOf(fx);
  assert.equal(p.activeDoc.kind, 'lecture', '关汇总页签后顺位激活讲次页签');
  assert.equal(
    p.docTabs.some((d) => d.kind === 'digest'),
    false,
    '汇总页签已从页签收掉',
  );

  /* 判别式回归：即便 tab 残留 digest，活动页签是讲次（digestMode 空）→ 侧栏回目录，不出现汇总面 */
  const { helpers } = await loadInstrumentedClient();
  const stale = helpers.resolveView({
    queryOn: false,
    sideView: 'toc',
    tab: 'digest',
    navLevel: 'lecture',
    digestMode: '',
    activeKey: 'l1',
  });
  assert.notEqual(stale.kind, 'digest', '过期 tab=digest 不再撑起汇总面');
  assert.notEqual(stale.pane, 'digest', '侧栏面不是汇总概览');

  /* 关最后一个页签：回空态（夹具可能自动开多讲次页签，逐个关到空） */
  while (p.activeDoc) {
    p.closeDoc(p.activeDoc.id);
    await fx.settle();
    p = panelOf(fx);
  }
  assert.equal(p.activeDoc, null, '最后一个页签关掉后无活动页签（空态）');
  fx.dispose();
});

/* ── 6. 源码防回退：汇总面判别式按 digestMode，closeDoc 不新增自由标识符 ── */
test('UX12-6 判别式按活动页签派生；closeDoc 保持固定桩作用域（不引 activateDoc）', async () => {
  const SRC = readFileSync(CLIENT_PATH, 'utf8');
  const rvStart = SRC.indexOf('function resolveView');
  assert.ok(rvStart >= 0, '定位到 resolveView');
  const rvBody = SRC.slice(rvStart, rvStart + 1200);
  assert.match(rvBody, /\} else if \(digestMode\)/, '汇总面按 digestMode（活动页签 kind/view）派生');

  const cdStart = SRC.indexOf('const closeDoc = useCallback');
  assert.ok(cdStart >= 0, '定位到 closeDoc');
  const cdBody = SRC.slice(cdStart, cdStart + 2200);
  /* closeDoc 被 tk003/g6 固定桩作用域切函数体执行：不得引入 activateDoc 等新自由标识符 */
  assert.doesNotMatch(cdBody, /activateDoc\(/, 'closeDoc 不引用 activateDoc（固定桩作用域不加新名字）');
});

/* ── 7. 切到别的讲再回来：l1 汇总文档不被 l2 覆盖，二次进入零 RPC ────────── */
test('UX12-7 跨讲往返：l1 汇总面保留，l2 互不覆盖，回 l1 不重取', async () => {
  const fx = createPanelFixture({ lectures: LECTURES, api: digestApiStub(12) });
  fx.render();
  await fx.settle();
  const panel = panelOf(fx);

  await openLectureByKey(fx, panel, LECTURES[0]);
  panel.showLectureDigest();
  await fx.settle();
  let p = panelOf(fx);
  const l1Layer = digestLayer(fx, 'lecture:l1');
  assert.ok(l1Layer, '前置：l1 汇总层在位');
  const l1Src = String(l1Layer.props.src || '');
  assert.ok(l1Src.length > 0, 'l1 汇总文档已上屏');

  /* 切到别的讲 l2 并看它的本讲汇总 */
  await openLectureByKey(fx, p, LECTURES[1]);
  p.showLectureDigest();
  await fx.settle();
  const l2Layer = digestLayer(fx, 'lecture:l2');
  assert.ok(l2Layer, 'l2 汇总层在位');
  const l2Src = String(l2Layer.props.src || '');
  assert.notEqual(l2Src, l1Src, '两讲汇总文档互不串台');

  const baseRender = rpcCount(fx, 'renderDigest');

  /* 回到 l1：汇总面保留、不重取 */
  await openLectureByKey(fx, p, LECTURES[0]);
  p.showLectureDigest();
  await fx.settle();
  const backL1 = digestLayer(fx, 'lecture:l1');
  assert.ok(backL1, '回到 l1 后汇总层仍在树上');
  assert.equal(String(backL1.props.src || ''), l1Src, 'l1 文档未被 l2 覆盖');
  assert.equal(rpcCount(fx, 'renderDigest'), baseRender, '回 l1 零 renderDigest（缓存命中）');
  fx.dispose();
});
