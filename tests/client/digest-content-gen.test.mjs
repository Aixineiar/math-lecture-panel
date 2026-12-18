/* 汇总内容世代（改讲义自适应）守卫。
 *
 * 背景：汇总文档是宿主渲染好的整篇，面板按 `mode|筛选` 缓存。讲义重建后宿主的 manifest.json 换了
 * generatedAt、每讲的块数/例题数也变了，但面板键里没有世代，同一次会话就永远看着旧文档——只能
 * 重载页面。收口：面板探一次世代（复用既有 listLectures，不新增 RPC 方法），世代进缓存键；
 * 世代没变则零 RPC，变了才重取并按新内容重排，并给一句「内容已更新」回执。
 *
 * 本用例只跑真实面板组件体（tk170 夹具），不写盘、不读 data/。
 * 注：夹具不展开子组件，toast 只在面板状态里可见（`panel.toasts`），所以回执按状态断言。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPanelFixture, walk } from './tk170-fixture.mjs';

const LECTURES = [
  { number: 1, key: 'l1', title: '函数极限与连续', chapterId: 'ch1', outputFile: 'l1.html', blockCount: 20 },
];

function article(lectureKey, i) {
  return (
    `<article class="mlp-example example mlp-digest-item" id="digest-${lectureKey}-${lectureKey}-ex-${i}" ` +
    `data-lecture="${lectureKey}" data-block="${lectureKey}-ex-${i}" data-anchor="#${lectureKey}-ex-${i}">` +
    `<span class="mlp-ex-title">例1.${i}</span></article>`
  );
}

function digestHtmlOf(gen) {
  return (
    '<!doctype html><html><head><meta charset="UTF-8"></head><body><main id="mlp-main">' +
    `<section class="mlp-digest-lecture" id="digest-lec-l1" data-lecture="l1"><h2>第1讲 ${gen}</h2>` +
    article('l1', 1) +
    article('l1', 2) +
    '</section></main></body></html>'
  );
}

function panelOf(fx) {
  const node = walk(fx.tree).find(
    (n) => n && n.props && n.props.panel && typeof n.props.panel.probeContentGen === 'function',
  );
  return node ? node.props.panel : null;
}

function digestSrcOf(fx) {
  const layer = walk(fx.tree).find((n) => n && n.props && n.props.instId === 'book' && 'src' in n.props);
  return layer ? String(layer.props.src || '') : '';
}

/* 世代可变的宿主桩：索引的 generatedAt 变了，renderDigest 回的内容也跟着变，
 * 这样「屏上是哪一代的内容」可以直接从 srcdoc 里读出来。 */
function createGenApi(state) {
  return {
    async listLectures() {
      state.listCalls += 1;
      const index = { generatedAt: state.gen, lectures: LECTURES, chapters: [] };
      return { index, recognition: { lectures: LECTURES, ignored: [], chapters: [] } };
    },
    async renderDigest() {
      state.renderCalls += 1;
      state.renderedGen = state.gen;
      return {
        mode: 'full',
        html: digestHtmlOf(state.gen),
        items: 2,
        wrongItems: 0,
        lectures: 1,
        chapters: 1,
        totalBytes: 1024,
      };
    },
  };
}

async function mountDigest(t, state, apiOverride) {
  const fx = createPanelFixture({ lectures: LECTURES, api: apiOverride || createGenApi(state) });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();
  const panel = panelOf(fx);
  assert.ok(panel, '面板暴露 probeContentGen');
  panel.openDigestTab();
  await fx.settle();
  return { fx, panel };
}

test('C1 首次加载就用世代取数：世代串进缓存键，srcdoc 是这一代的文档', async (t) => {
  const state = { gen: 'g1', listCalls: 0, renderCalls: 0, renderedGen: '' };
  const { fx } = await mountDigest(t, state);

  assert.equal(state.renderCalls, 1, '首屏只取一次（不会「无世代」再「有世代」各取一次）');
  assert.equal(state.renderedGen, 'g1', '首屏按当前世代取数');
  assert.match(digestSrcOf(fx), /第1讲 g1/);
});

test('C2 讲义重建（世代换代）→ 自动重取并按新内容重排，给一句回执', async (t) => {
  const state = { gen: 'g1', listCalls: 0, renderCalls: 0, renderedGen: '' };
  const { fx, panel } = await mountDigest(t, state);
  assert.equal(state.renderCalls, 1);

  /* 模拟「改完讲义 → 重建」：generatedAt 换代 */
  state.gen = 'g2';
  await panel.probeContentGen();
  await fx.settle();

  assert.equal(state.renderCalls, 2, '世代换了必须重取');
  assert.equal(state.renderedGen, 'g2', '重取的是新世代');
  const src = digestSrcOf(fx);
  assert.match(src, /第1讲 g2/, '屏上换成新内容');
  assert.doesNotMatch(src, /第1讲 g1/, '旧内容不得残留');
  const toasts = panelOf(fx).toasts || [];
  assert.ok(
    toasts.some((item) => /讲义内容已更新/.test(String(item && item.text))),
    '换代要有回执，不让页面自己悄悄重排',
  );
});

test('C3 世代没变 → 探测不发取数（零 RPC 不退化、srcdoc 不重建）', async (t) => {
  const state = { gen: 'g1', listCalls: 0, renderCalls: 0, renderedGen: '' };
  const { fx, panel } = await mountDigest(t, state);
  const before = state.renderCalls;
  const srcBefore = digestSrcOf(fx);

  await panel.probeContentGen();
  await fx.settle();
  await panel.probeContentGen();
  await fx.settle();

  assert.equal(state.renderCalls, before, '世代没变不得重取');
  assert.equal(digestSrcOf(fx), srcBefore, 'srcdoc 不得被无谓重建（不闪、不丢滚动位置）');
});

test('C4 世代取不到（服务未就绪）也要放行首屏加载，不把汇总卡在封面上', async (t) => {
  const state = { gen: 'g1', listCalls: 0, renderCalls: 0, renderedGen: '' };
  const api = createGenApi(state);
  api.listLectures = async () => {
    state.listCalls += 1;
    throw new Error('mathLecture 服务未就绪');
  };
  const { fx } = await mountDigest(t, state, api);

  assert.equal(state.renderCalls, 1, '探测失败仍要用空世代取一次');
  assert.match(digestSrcOf(fx), /第1讲 g1/, '有文档上屏，不是空封面');
});
