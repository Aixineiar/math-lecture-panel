/* 汇总目录跳转回归（二轮，regression-digest-jump-r2）契约守卫。
 *
 * 背景（二轮取证结论，见 evidence/regression-digest-jump-r2/REPORT.md）：
 *   ① frame.append 的克隆循环不移除原节点，source.firstChild 永不排空 → 帧渲染线程死循环，
 *      续片落不了地，后续 jump 也得不到回包；
 *   ② frame.refresh 旧实现只在 main 内找阅读脚本（脚本实为 main 的兄弟节点 FOOT_EXTRA 槽），
 *      找不到就回 false；整段二次执行脚本不可重入（监听重复挂、MLP.core 被覆盖）。
 *      收口：阅读核心暴露幂等 rebind()，refresh 只重绑 DOM 依赖项，不整段重跑；
 *   ③ jumpTo 末尾 history.replaceState 在 null 源 srcdoc 抛 SecurityError，异常冒泡吞掉回包；
 *      收口：核心内 try/catch + 桥分发兜底回 frame-throw 回执；
 *   ④ 面板 digestStreamComplete 在缓存命中/回退重建（stream=null）时恒 false，已落地文档被误判
 *      「尚未加载」，待跳队列不空等兜底时限。
 *
 * 本用例：A 静态契约（旧实现必红）；B 夹具行为（complete 判据 / 待跳补跳与收尾）。
 * 真机滚动数值、回包原文、reinit 前后状态对照见 evidence 目录 REPORT.md 与 repro-state.json。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPanelFixture, walk } from './tk170-fixture.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../../');
const BRIDGE_PATH = path.join(ROOT, 'src/template/runtime/mlp-bridge.js');
const CORE_PATH = path.join(ROOT, 'src/template/runtime/reading-core.js');
const PANEL_PATH = path.join(ROOT, 'src/plugin/math-lecture/src/panel/110-digest-state.js');

const bridgeSrc = fs.readFileSync(BRIDGE_PATH, 'utf8');
const coreSrc = fs.readFileSync(CORE_PATH, 'utf8');
const panelSrc = fs.readFileSync(PANEL_PATH, 'utf8');

/* ── A. 静态契约：旧实现上这些断言必须红 ─────────────────────────────── */

test('A1 append 续片必须排空 source：克隆后移除原节点，不存在只克隆不移除的死循环写法', () => {
  assert.match(bridgeSrc, /source\.removeChild\(node\)/, 'appendSections 必须 removeChild 排空 source');
  assert.doesNotMatch(
    bridgeSrc,
    /while \(source\.firstChild\) frag\.appendChild\(document\.importNode\(source\.firstChild, true\)\)/,
    '旧的「只 importNode 不移除」死循环写法不得残留',
  );
});

test('A2 阅读核心暴露幂等 rebind 钩子，refresh 只重绑不整段重跑', () => {
  assert.match(coreSrc, /function rebind\(\)/, '阅读核心定义 rebind()');
  assert.match(coreSrc, /rebind: rebind,/, 'MLP.core 对外暴露 rebind');
  assert.match(coreSrc, /bindOnce/, '节点级去重守卫在位');
  assert.match(coreSrc, /new WeakSet\(\)/, '用 WeakSet 按节点身份去重');
  assert.match(bridgeSrc, /coreApi\.rebind\(\)/, '桥 frame.refresh 调核心 rebind 钩子');
  /* 主路径不得再走「克隆绑定节点 + 重注入同文本脚本」的整段重跑；该写法只允许留在旧核心兜底分支。 */
  const refreshStart = bridgeSrc.indexOf('function refreshReading()');
  const refreshBody = bridgeSrc.slice(refreshStart, refreshStart + 1200);
  const rebindIdx = refreshBody.indexOf('coreApi.rebind()');
  const reinjectIdx = refreshBody.indexOf("document.createElement('script')");
  assert.ok(rebindIdx >= 0, '主路径先调 rebind');
  assert.ok(reinjectIdx < 0 || reinjectIdx > rebindIdx, '整段重注入只允许出现在 rebind 兜底分支之后');
});

test('A3 桥分发兜底：帧内处理器抛错也必须回包，不吞 reply', () => {
  assert.match(bridgeSrc, /frame-throw/, '分发异常回执类型在位');
  const refreshStart = bridgeSrc.indexOf('function boot()');
  const bootBody = bridgeSrc.slice(refreshStart, refreshStart + 1800);
  assert.match(bootBody, /try\s*\{/, '消息分发包在 try 里');
});

test('A4 面板 complete 判据：看帧里实际渲染了几讲，不看分片追加记账', () => {
  /* 旧口径按「分片有没有 append 落地」判完成。落地取决于帧 ready 的时机，是时序不是事实：
   * 帧比取数慢一点就被判「尚未加载」，随后走「重取首片覆盖全文」的回退 → 15 讲降级成 8 讲，
   * 且队列已清空，帧再 ready 也不会补。新口径：文档节数 ≥ 讲数，且帧内实际节数齐。 */
  assert.doesNotMatch(panelSrc, /refs\.append\.length/, '不得再按追加队列判完成');
  assert.doesNotMatch(
    panelSrc,
    /const recovered = await api\.renderDigest/,
    '不得再有「重取首片覆盖全文」的回退（chunked 时那只回首片，等于主动降级）',
  );
  const dsStart = panelSrc.indexOf('const digestStreamComplete');
  assert.ok(dsStart >= 0, '定位不到 digestStreamComplete');
  const dsBody = panelSrc.slice(dsStart, dsStart + 1200);
  assert.match(dsBody, /mlp-digest-lecture/, '先按完整 HTML 数节');
  assert.match(dsBody, /frameSectionsOf\(instId\)/, '再看帧里实际渲染了几讲');
});

test('A5 待跳队列：流落地后重探仍缺失立即收尾，不空等兜底时限', () => {
  const fpStart = panelSrc.indexOf('const flushPendingJump');
  const fpBody = panelSrc.slice(fpStart, fpStart + 1400);
  assert.match(fpBody, /digestStreamComplete\(instId, refs\.entry\)/, '补跳重探要复查流是否已落地');
  assert.match(fpBody, /res\.reason === 'missing'/, '流落地 + missing 才按元素不存在收尾');
});

/* ── B. 夹具行为：complete 判据与待跳补跳 ──────────────────────────── */

const LECTURES = [
  { number: 1, key: 'l1', title: '函数极限与连续', chapterId: 'ch1', outputFile: 'l1.html', blockCount: 20 },
  { number: 2, key: 'l2', title: '数列极限', chapterId: 'ch1', outputFile: 'l2.html', blockCount: 16 },
];

function article(lectureKey, i) {
  return (
    `<article class="mlp-example example mlp-digest-item" id="digest-${lectureKey}-${lectureKey}-ex-${i}" ` +
    `data-lecture="${lectureKey}" data-block="${lectureKey}-ex-${i}" data-anchor="#${lectureKey}-ex-${i}">` +
    `<span class="mlp-ex-title">例1.${i}</span></article>`
  );
}
function section(lectureKey, items) {
  const arts = Array.from({ length: items }, (_, i) => article(lectureKey, i + 1)).join('\n');
  return (
    `<section class="mlp-digest-lecture" id="digest-lec-${lectureKey}" data-lecture="${lectureKey}">` +
    `<h2>第1讲</h2>${arts}</section>`
  );
}
function fullDoc(inner) {
  return (
    '<!doctype html><html><head><meta charset="UTF-8"></head><body><main id="mlp-main">' +
    inner +
    '</main></body></html>'
  );
}

function digestApiStub() {
  const calls = [];
  const api = {
    async listLectures() {
      calls.push({ method: 'listLectures' });
      return { index: { lectures: LECTURES }, recognition: { lectures: LECTURES, ignored: [], chapters: [] } };
    },
    async renderDigest() {
      calls.push({ method: 'renderDigest' });
      return {
        mode: 'full',
        html: fullDoc(section('l1', 2) + section('l2', 2)),
        items: 4,
        lectures: 2,
        chunks: 1,
        totalBytes: 2048,
        fetchMs: 1,
      };
    },
    async renderDigestChunk() {
      calls.push({ method: 'renderDigestChunk' });
      return { html: '', done: true };
    },
    async listExamples() {
      return { entries: [] };
    },
    async readSidecar() {
      return { revision: 1, entries: [] };
    },
  };
  api.calls = calls;
  return api;
}

function panelOf(fx) {
  const node = walk(fx.tree).find(
    (n) => n && n.props && n.props.panel && typeof n.props.panel.jumpInDigest === 'function',
  );
  return node ? node.props.panel : null;
}

function fakeBridge(replyFor) {
  return {
    async request(type, payload) {
      return replyFor(type, payload);
    },
    send() {},
    onReady() {},
    onProgress() {},
    onDigestOpen() {},
    dispose() {},
  };
}

function pendingFor(id) {
  return { id, deadline: Date.now() + 8000, timer: setTimeout(() => {}, 10000) };
}

test('B1 整篇已拼全且帧内节数齐（缓存命中场景）→ digestStreamComplete 判完成', () => {
  const fx = createPanelFixture({ lectures: LECTURES, api: digestApiStub() });
  fx.render();
  fx.settle();
  const panel = panelOf(fx);
  panel.openDigestTab();
  fx.settle();

  const refs = panel.instRefs('book');
  const entry = { html: fullDoc(section('l1', 2) + section('l2', 2)), lectures: 2 };
  refs.entry = entry;
  /* 夹具不挂真帧：读不到帧时以已拼全的文档为准，不让待跳队列空等兜底时限 */
  assert.equal(panel.digestStreamComplete('book', entry), true, '整篇节数齐必须判完成');
  /* 文档本身没拼全（少一讲）时必须判未完成 */
  const partial = { html: fullDoc(section('l1', 2)), lectures: 2 };
  assert.equal(panel.digestStreamComplete('book', partial), false, '少讲次必须判未完成');
  fx.dispose();
});

test('B2 待跳条目：落地后补跳命中，pending 清空', async () => {
  const fx = createPanelFixture({ lectures: LECTURES, api: digestApiStub() });
  fx.render();
  await fx.settle();
  const panel = panelOf(fx);
  panel.openDigestTab();
  await fx.settle();
  const refs = panel.instRefs('book');

  /* 整篇已上屏，目标元素存在：补跳命中即清待跳 */
  refs.entry = { html: fullDoc(section('l1', 2) + section('l2', 2)), lectures: 2 };
  refs.bridge = fakeBridge(() => ({ found: true }));
  refs.pageReady = true; /* 夹具模拟「目标页已 ready」：分页闸门放行 */
  refs.pendingJump = pendingFor('digest-l9-l9-ex-9');
  await panel.flushPendingJump('book');
  assert.equal(refs.pendingJump, null, '补跳成功后待跳清空');
  fx.dispose();
});

test('B4 chunked 文档：两片取回后整篇一次上屏（srcdoc 里第 2 讲必须在）', async () => {
  /* 「只到第八讲」的回归点：续片内容只有在 collected.html 里拼成整篇、一次写进 srcdoc 才会上屏。
   * 旧路把续片交给桥 append，且帧 ready 慢于取数时判「未完成」并重取首片覆盖全文 → 第 2 讲丢失。 */
  const HEAD = '<html><head></head><body><main id="mlp-main">';
  const TAIL = '</main></body></html>';
  const sec = (key, n) =>
    `<section class="mlp-digest-lecture" id="digest-lec-${key}" data-lecture="${key}"><h2>第${n}讲</h2>` +
    article(key, 1) +
    article(key, 2) +
    '</section>';
  let renderCalls = 0;
  const fx = createPanelFixture({
    lectures: LECTURES,
    api: {
      async renderDigest() {
        renderCalls += 1;
        return {
          html: HEAD + sec('l1', 1),
          tail: TAIL,
          mode: 'chunked',
          chunks: 2,
          nextCursor: 'c1',
          items: 4,
          wrongItems: 0,
          lectures: 2,
          chapters: 1,
          totalBytes: 4096,
        };
      },
      async renderDigestChunk() {
        return {
          html: sec('l2', 2) + TAIL,
          tail: TAIL,
          mode: 'chunked',
          chunk: 1,
          chunks: 2,
          nextCursor: null,
          done: true,
        };
      },
    },
  });
  fx.render();
  await fx.settle();
  const panel = panelOf(fx);
  panel.openDigestTab();
  await fx.settle();

  const layer = walk(fx.tree).find((n) => n && n.props && n.props.instId === 'book' && 'src' in n.props);
  assert.ok(layer, 'book 汇总层在位');
  const html = String((layer.props.digest && layer.props.digest.html) || '');
  assert.equal((html.match(/mlp-digest-lecture/g) || []).length, 2, '实例手上必须是整篇（两讲）');
  const src = String(layer.props.src || '');
  assert.match(src, /id="digest-lec-l1"/, '首片那一讲在 srcdoc 里');
  assert.match(src, /id="digest-lec-l2"/, '续片那一讲也必须在 srcdoc 里（只到第八讲的回归）');
  assert.equal(renderCalls, 1, '不得再二次重取首片覆盖全文');
  fx.dispose();
});

test('B3 整篇上屏仍 missing：补跳立即清待跳，不空等兜底时限', async () => {
  const fx = createPanelFixture({ lectures: LECTURES, api: digestApiStub() });
  fx.render();
  await fx.settle();
  const panel = panelOf(fx);
  panel.openDigestTab();
  await fx.settle();
  const refs = panel.instRefs('book');

  refs.entry = { html: fullDoc(section('l1', 2) + section('l2', 2)), lectures: 2 };
  refs.bridge = fakeBridge(() => ({ found: false }));
  refs.pageReady = true; /* 夹具模拟「目标页已 ready」：分页闸门放行后判 missing */
  refs.pendingJump = pendingFor('digest-l9-l9-ex-9');
  await panel.flushPendingJump('book');
  assert.equal(refs.pendingJump, null, '整篇已上屏仍缺失立即收尾，不再挂待跳等兜底时限');
  fx.dispose();
});
