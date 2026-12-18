/* 阶段3 W6-G6（汇总/目录/性能，域 F+X）定向探针：
 * TK-75/203/73/35/89/129/90/91/88②/92/93 + 携带裁决 D31①。
 * 修法卡：REVIEW-TASKS 对应条目；核验卡：REVIEW-VERIFY 对应条目；
 * 裁决：worklog/lead-decisions.md（已随历史审查记录清理）D31①/D49/D52/D64/D72。
 *
 * 三条手法并用（与 g1/g2-probes 同口径）：
 * ① 可渲染夹具（tests/client/tk170-fixture.mjs，只读）真跑组件体，断言节点树与落盘；
 * ② __mlpTest 接缝直接调工厂级纯函数（resolveView / digestEntryBytes / readerDocument 等）；
 * ③ 源码结构断言：行为落在宿主 webview 的 DOM/Performance 路径上、Node 无渲染环境的那几条
 *    （注入遍数、iframe 常驻上限、KaTeX 单份、记账零分配）按核验卡以源码举证 + 纯函数实测。
 *
 * 红线：既有测试与既有夹具一律只读（g2-probes 三处演进经 D64 授权，另文件归档 diff）；
 * 本文件只增断言。符号定位：client.js 拆过 hook、行号会漂，按符号名定位，不认行号。
 * 探针不写 src/content、data/sidecar、真实 out、backup；需要产物的用例走系统临时目录夹具。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseHtml, HTMLElement, TextNode } from 'node-html-parser';
import { CLIENT_PATH } from './client-fixture.mjs';
import { loadInstrumentedClient, extractCallback, callWithScope } from './client-probe.mjs';
import { createPanelFixture, walk, textOf } from './tk170-fixture.mjs';

/* 本讲下拉/汇总层的 effect 会挂 document 监听，Node 里没有 document：给最小空实现让 effect 跑得下去 */
if (typeof globalThis.document === 'undefined') {
  globalThis.document = {
    addEventListener() {},
    removeEventListener() {},
    querySelector() {
      return null;
    },
    createElement() {
      return { setAttribute() {}, appendChild() {}, style: {}, contentDocument: null };
    },
    head: { appendChild() {}, removeChild() {} },
    body: { appendChild() {} },
  };
}

const SRC = readFileSync(CLIENT_PATH, 'utf8');
/* task-18：iframe 内重跑逻辑在桥源，静态核对不直读 iframe DOM。 */
const BRIDGE_SRC = readFileSync(
  path.join(path.dirname(fileURLToPath(import.meta.url)), '../../src/template/runtime/mlp-bridge.js'),
  'utf8',
);
const DOC_TABS = 'mlp.panel.doc-tabs';
const LEVEL = 'mlp.panel.level';

function nodeByName(tree, name) {
  return walk(tree).find((node) => node && typeof node.type === 'function' && node.type.name === name) || null;
}

function nodesByName(tree, name) {
  return walk(tree).filter((node) => node && typeof node.type === 'function' && node.type.name === name);
}

function digestBars(tree) {
  return nodesByName(tree, 'DigestFilterBar');
}

function clickableByText(tree, text) {
  return (
    walk(tree).find(
      (node) => node && node.props && typeof node.props.onClick === 'function' && textOf(node).trim() === text,
    ) || null
  );
}

/* 面板对象挂在某个节点的 props.panel 上（ux12 同口径）：本讲汇总实例计数要用它的
 * digestLec / digestInstRefs 真身，而不是从渲染树上反推。 */
function panelOf(fx) {
  const node = walk(fx.tree).find(
    (n) => n && n.props && n.props.panel && typeof n.props.panel.openDigestTab === 'function',
  );
  return node ? node.props.panel : null;
}

function openDigestTab(fx) {
  const toc = nodeByName(fx.tree, 'BookTocList');
  assert.ok(toc, '前置：先回到书面级总目录，才有点开题目汇总页的入口');
  toc.props.onOpenDigest();
  return fx.settle();
}

/* 取一段源码：从锚点起往后 length 个字符（结构断言用，不认行号） */
function blockOf(anchor, length = 4000) {
  const start = SRC.indexOf(anchor);
  assert.ok(start >= 0, '找不到锚点：' + anchor);
  return SRC.slice(start, start + length);
}

/* TK-136（lead D90 授权演进）：client.js 已按 .prettierrc 全量重排，折行与缩进随格式化变，逐字的锚点与
 * 「同行邻接」断言会漂移。这里补一份空白归一副本与配套取块：锚点与窗口宽度都沿用重排前的值，只是不再绑定
 * 某一次折行（归一后两个记号之间的距离只会缩短，不会变长）。重排语义零变化由 acorn AST 逐节点相等举证
 * （evidence/flash-g7/tk136-ast-equal.txt）。 */
const FLAT = SRC.replace(/\s+/g, ' ').replace(/\(\s+/g, '(');
function flatBlockOf(anchor, length = 4000) {
  const start = FLAT.indexOf(anchor);
  assert.ok(start >= 0, '找不到锚点：' + anchor);
  return FLAT.slice(start, start + length);
}

/* ─────────────────── TK-75 digest kind/view 消歧（view 改 summary） ─────────────────── */
test('TK-75：讲次页签的「那一面」叫 summary，页签 kind 仍叫 digest（写读同步）', () => {
  /* 写侧：本讲题目汇总入口写的是 view，不是 kind */
  const show = blockOf('const showLectureDigest', 900);
  assert.match(show, /view: 'summary'/, 'showLectureDigest 写 view:summary（与页签 kind:digest 分开）');
  assert.doesNotMatch(show, /view: 'digest'/, 'view 不再复用 digest 这个词');

  /* 判别式读侧：digestMode 的 lecture 档按 summary 判 */
  const mode = flatBlockOf('const digestMode = activeDoc', 500);
  assert.match(mode, /activeDoc\.view === 'summary'/, 'digestMode 读 view:summary');
  assert.match(mode, /activeDoc\.kind === 'digest'/, '页签 kind 仍是 digest（不动）');

  /* 全文件不再有 view:'digest' 这个写点 */
  assert.equal(SRC.includes("view: 'digest'"), false, 'view:digest 写点零残留');

  /* 落盘与读回同步改：写侧归一到 summary，读侧认 summary */
  const persist = blockOf('/* 页签写盘', 1600);
  assert.match(persist, /view: item\.view === 'summary' \? 'summary' : 'reader'/, '写盘归一到 summary');
  const restore = blockOf('const saved = readSavedTabs()', 1800);
  assert.match(restore, /item\.view === 'summary'/, '读回认 summary');
});

test('TK-75：盘上 summary 恢复出汇总面；激活页签保留汇总面，显式「返回」才回正文（view 归页签）', async (t) => {
  const fx = createPanelFixture({
    storage: {
      [DOC_TABS]: JSON.stringify({ active: 0, tabs: [{ kind: 'lecture', key: 'l2', view: 'summary' }] }),
    },
  });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();

  assert.equal(digestBars(fx.tree).length, 1, '盘上 view:summary 恢复出本讲汇总面');
  const btn = fx.buttonLabel('本讲题目汇总');
  assert.ok(btn, '汇总入口按钮在位');
  assert.equal(btn.props['aria-pressed'], true, '这一面就是汇总面');

  /* 激活（切走再切回）不抹掉汇总面：页签离开时停在哪一面，切回来还是哪一面 */
  fx.click(fx.tabButton('第2讲'));
  await fx.settle();
  assert.equal(digestBars(fx.tree).length, 1, '激活讲次页签保留本讲汇总面，不强制回正文');
  assert.equal(fx.buttonLabel('本讲题目汇总').props['aria-pressed'], true, '汇总入口保持按下');
  let saved = JSON.parse(fx.storage.getItem(DOC_TABS));
  assert.equal(saved.tabs[0].view, 'summary', '激活不改 view，落盘仍是 summary');

  /* 只有显式「返回正文」才把这一面切回 reader（夹具不展开子组件体，直接调筛选条的返回回调） */
  const digestBar = nodesByName(fx.tree, 'DigestFilterBar')[0];
  assert.ok(digestBar, '汇总筛选条在位');
  digestBar.props.onBack();
  fx.render();
  await fx.settle();
  assert.equal(digestBars(fx.tree).length, 0, '显式返回后回到正文面');
  assert.equal(fx.buttonLabel('本讲题目汇总').props['aria-pressed'], false, '汇总入口回到未按下');
  saved = JSON.parse(fx.storage.getItem(DOC_TABS));
  assert.equal(saved.tabs[0].view, 'reader', '返回正文后落盘 reader');
});

test('TK-75：题目汇总页签的 kind 与 view 两个词不再互相冒充', async (t) => {
  const fx = createPanelFixture();
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();
  await openDigestTab(fx);

  /* 汇总页签：kind=digest，侧栏铺汇总概览，正文区是汇总层 */
  assert.ok(nodeByName(fx.tree, 'DigestTocPane'), '汇总页签的侧栏是汇总概览');
  assert.ok(nodeByName(fx.tree, 'DigestLayer'), '汇总层在屏上');
  const saved = JSON.parse(fx.storage.getItem(DOC_TABS));
  const digestTab = saved.tabs.find((item) => item.kind === 'digest');
  assert.ok(digestTab, '汇总页签按 kind:digest 落盘（kind 口径不动）');

  /* 讲次页签切到汇总面：kind 仍是 lecture，面是 summary（首屏按 TK-96 开块数最少的一讲） */
  fx.click(fx.tabButton('第7讲'));
  await fx.settle();
  fx.click(fx.buttonLabel('本讲题目汇总'));
  await fx.settle();
  const after = JSON.parse(fx.storage.getItem(DOC_TABS));
  const lectureTab = after.tabs.find((item) => item.kind === 'lecture');
  assert.equal(lectureTab.view, 'summary', '讲次页签的那一面落盘 summary，kind 仍是 lecture');
});

/* ─────────────────── TK-203 digest 页内层级导航（D64 推翻 TK-41 切页签） ─────────────────── */
test('TK-203：汇总面按 navLevel 分两档，两档都在页内走（判别式）', () => {
  const { helpers } = loadInstrumentedClient();
  const base = {
    queryOn: false,
    sideView: 'toc',
    tab: 'digest',
    navLevel: 'lecture',
    digestMode: 'book',
    activeKey: 'l1',
  };

  /* 停在汇总目录：侧栏是汇总概览，导航头给「返回总目录」 */
  const atDigest = helpers.resolveView(base);
  assert.equal(atDigest.kind, 'digest', '汇总页签仍是 digest kind');
  assert.equal(atDigest.pane, 'digest', '汇总目录档：侧栏铺汇总概览');
  assert.equal(atDigest.navHead, 'tocFromDigest', '汇总目录档：导航头返回总目录');

  /* 停在书面级总目录：侧栏换总目录，导航头给「回到题目汇总目录」 */
  const atBook = helpers.resolveView(Object.assign({}, base, { navLevel: 'book' }));
  assert.equal(atBook.kind, 'digest', '回总目录后活动页签仍是汇总页（不切页签）');
  assert.equal(atBook.pane, 'booktoc', '总目录档：侧栏铺书面级总目录');
  assert.equal(atBook.navHead, 'toDigest', '总目录档：导航头回到题目汇总目录');

  /* 两档的滚动槽不同：各记各的位置（TK-43 同口径） */
  assert.notEqual(atDigest.slot, atBook.slot, '两档各记各的侧栏滚动位置');

  /* 状态表 UX-7 后剩四个 kind（g2-probes 的 keys 断言同口径），两档挂在 digest 行内 */
  assert.deepEqual(
    Object.keys(helpers.VIEW_TABLE).sort(),
    ['book', 'digest', 'lecture', 'query'],
    '四个 kind 一字不差',
  );
});

test('TK-203：navSpecOf 的 toDigest 档给「回到题目汇总目录」，tocFromDigest 档只回层级', () => {
  const { helpers } = loadInstrumentedClient();
  const view = helpers.resolveView({
    queryOn: false,
    sideView: 'toc',
    tab: 'digest',
    navLevel: 'book',
    digestMode: 'book',
    activeKey: 'l1',
  });
  assert.equal(typeof helpers.navSpecOf, 'function', '接缝里应有 navSpecOf（只增不减）');
  let restored = 0;
  let back = 0;
  const spec = helpers.navSpecOf(view, {
    activeKey: 'l1',
    onDigestRestore: () => {
      restored += 1;
    },
    onDigestBack: () => {
      back += 1;
    },
  });
  assert.equal(spec.label, '回到题目汇总目录', '总目录档的按钮文案');
  assert.equal(spec.dir, 'right', '回汇总目录是进下一层，箭头向右（与讲次页的层级按钮同口径）');
  spec.onClick();
  assert.equal(restored, 1, '点它走 onDigestRestore');
  assert.equal(back, 0, '不走返回总目录那条动作');

  const digestLevel = helpers.resolveView({
    queryOn: false,
    sideView: 'toc',
    tab: 'digest',
    navLevel: 'lecture',
    digestMode: 'book',
    activeKey: 'l1',
  });
  const backSpec = helpers.navSpecOf(digestLevel, {
    activeKey: 'l1',
    onDigestRestore: () => {
      restored += 1;
    },
    onDigestBack: () => {
      back += 1;
    },
  });
  assert.equal(backSpec.label, '返回总目录', '汇总目录档的按钮文案');
  backSpec.onClick();
  assert.equal(back, 1, '点它走 onDigestBack');
});

test('TK-203：汇总页点「返回总目录」留在本页签，侧栏换总目录；再点回汇总目录', async (t) => {
  const fx = createPanelFixture();
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();
  await openDigestTab(fx);

  const digestTab = fx.tabButton('题目汇总页');
  assert.ok(digestTab, '前置：汇总页签在位');
  assert.equal(digestTab.props['aria-selected'], true, '前置：活动页签是汇总页');
  assert.ok(nodeByName(fx.tree, 'DigestTocPane'), '前置：侧栏是汇总目录');
  assert.equal(fx.storage.getItem(LEVEL), 'lecture', '进汇总页即停在汇总目录这一层');

  /* 返回总目录：页签不换、正文层不换，只换侧栏与导航头 */
  fx.click(clickableByText(fx.tree, '返回总目录'));
  await fx.settle();
  assert.equal(fx.tabButton('题目汇总页').props['aria-selected'], true, '返回总目录不切页签（D64 推翻 TK-41）');
  assert.ok(nodeByName(fx.tree, 'BookTocList'), '侧栏换成书面级总目录');
  assert.equal(nodeByName(fx.tree, 'DigestTocPane'), null, '汇总目录让位给总目录');
  assert.ok(nodeByName(fx.tree, 'DigestLayer'), '正文区仍是汇总层（没有跳去讲次正文）');
  assert.equal(fx.storage.getItem(LEVEL), 'book', '层级落盘 book');

  /* 回到题目汇总目录：原路返回，仍不切页签 */
  const restore = clickableByText(fx.tree, '回到题目汇总目录');
  assert.ok(restore, '总目录档的导航头是「回到题目汇总目录」');
  fx.click(restore);
  await fx.settle();
  assert.ok(nodeByName(fx.tree, 'DigestTocPane'), '侧栏回到汇总目录');
  assert.equal(fx.tabButton('题目汇总页').props['aria-selected'], true, '全程留在汇总页签');
  assert.equal(fx.storage.getItem(LEVEL), 'lecture', '层级落盘 lecture');
});

test('TK-203：已开着汇总页再点入口也回到汇总目录这一层', async (t) => {
  const fx = createPanelFixture();
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();
  await openDigestTab(fx);
  fx.click(clickableByText(fx.tree, '返回总目录'));
  await fx.settle();
  assert.equal(fx.storage.getItem(LEVEL), 'book', '前置：停在总目录档');

  /* 从总目录第一行再点「题目汇总页」：切回已开着的页签，并回到汇总目录档 */
  const toc = nodeByName(fx.tree, 'BookTocList');
  assert.ok(toc, '总目录在位');
  toc.props.onOpenDigest();
  await fx.settle();
  assert.ok(nodeByName(fx.tree, 'DigestTocPane'), '再点入口回到汇总目录，不停在总目录');
  assert.equal(fx.storage.getItem(LEVEL), 'lecture', 'openDigestTab 补 goLevel(lecture)');
});

/* ─────────────────── TK-73 汇总层常驻 + 滚动记忆 ─────────────────── */
const DIGEST_DOC_API = {
  async renderDigest() {
    return {
      html:
        '<html><head></head><body><main id="mlp-main"><section class="mlp-digest-lecture" id="digest-lec-l1">' +
        '<article class="mlp-digest-item" id="d1">题一</article></section></main></body></html>',
      mode: 'full',
      chunks: 1,
      items: 5,
      lectures: 1,
      chapters: 1,
      totalBytes: 200,
      fetchMs: 1,
    };
  },
};

function digestLayerOf(tree) {
  return (
    walk(tree).find(
      (node) => node && node.props && node.props.className === 'mlp-layer' && node.props.id === 'mlp-doclayer-digest',
    ) || null
  );
}

test('TK-73：汇总层常驻不条件卸载，切走只换 hidden（源码结构）', () => {
  const frame = flatBlockOf("h('div', { className: 'mlp-frame' }", 2600);
  assert.doesNotMatch(frame, /digestMode \? renderDigestLayer\(\) : null/, '汇总层不再按 digestMode 条件挂载');
  assert.match(frame, /renderDigestLayer\(\)/, '汇总层无条件渲染');
  assert.match(frame, /'data-hidden': digestMode \? '0' : '1'/, '显隐仍由 digestMode 决定');
  assert.match(frame, /hidden: !digestMode/, 'hidden 属性与 data-hidden 同一判据');
  const layerFn = blockOf('function renderDigestInstanceLayer(', 900);
  assert.match(layerFn, /active,/, '实例层把 active 透传给 DigestLayer');
  /* 两处注释与实现同口径 */
  assert.match(SRC, /汇总层常驻/, 'CSS 段注释写明常驻');
  assert.doesNotMatch(
    SRC,
    /正文区两页共存：阅读页与汇总页各占一层，切换只换 display，互不卸载/,
    '原注释宣称互不卸载但实现条件挂载，已按实现改写',
  );
});

test('TK-73：切到讲次页签再切回，汇总 iframe 不重挂、srcDoc 不变', async (t) => {
  const fx = createPanelFixture({ api: DIGEST_DOC_API });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();
  await openDigestTab(fx);

  const layer = digestLayerOf(fx.tree);
  assert.ok(layer, '前置：汇总层在位');
  assert.equal(layer.props.hidden, false, '前置：汇总层在屏上');
  /* 夹具只出 vnode、不执行子组件：汇总 iframe 在 DigestLayer 体内，按它的 props 断言 */
  const digestNode = nodeByName(layer, 'DigestLayer');
  assert.ok(digestNode, '前置：汇总层里是 DigestLayer');
  const src = digestNode.props.src;
  assert.ok(src && src.length, '前置：srcdoc 有内容');
  assert.ok(digestNode.props.digest && digestNode.props.digest.items, '前置：汇总已取到题目');

  /* 切到讲次页签：汇总层隐藏但 DigestLayer 还在（不重排版） */
  fx.click(fx.tabButton('第7讲'));
  await fx.settle();
  const hiddenLayer = digestLayerOf(fx.tree);
  assert.ok(hiddenLayer, '切走后汇总层仍在树上（常驻）');
  assert.equal(hiddenLayer.props.hidden, true, '切走后隐藏');
  assert.equal(hiddenLayer.props['data-hidden'], '1', 'data-hidden 与 hidden 同步');
  const stillNode = nodeByName(hiddenLayer, 'DigestLayer');
  assert.ok(stillNode, '隐藏期间汇总层不卸载（TK-73 落实常驻）');
  assert.equal(stillNode.props.src, src, 'srcdoc 逐字不变，没有重建');
  assert.equal(stillNode.props.active, false, '隐藏期间不给加载封面');

  /* 切回汇总页签：还是那一份 srcdoc */
  fx.click(fx.tabButton('题目汇总页'));
  await fx.settle();
  const backLayer = digestLayerOf(fx.tree);
  assert.equal(backLayer.props.hidden, false, '切回汇总层可见');
  const backNode = nodeByName(backLayer, 'DigestLayer');
  assert.ok(backNode, '切回后汇总层还在');
  assert.equal(backNode.props.src, src, '切回不重设 srcdoc');
  assert.equal(backNode.props.active, true, '切回后 active 恢复');
});

test('TK-73/task-18：滚动记忆改经 frame.scroll 恢复（restoreDigestScroll 接缝 + 接线）', async () => {
  const { helpers } = loadInstrumentedClient();
  assert.equal(typeof helpers.restoreDigestScroll, 'function', '接缝里应有 restoreDigestScroll（只增不减）');
  const requests = [];
  const bridge = {
    request(type, payload) {
      requests.push({ type, payload });
      return Promise.resolve({ ok: true, applied: true });
    },
  };
  assert.equal(await helpers.restoreDigestScroll(bridge, 0.42), true, '有存过的比例就经桥补定位');
  assert.deepEqual(
    requests,
    [{ type: 'frame', payload: { action: 'scroll', scrollRatio: 0.42 } }],
    '按存下的滚动比例发 frame.scroll',
  );
  assert.equal(await helpers.restoreDigestScroll(bridge, 0), false, '没存过位置就不动滚动');
  assert.equal(await helpers.restoreDigestScroll(null, 0.42), false, '桥不在位时静默跳过');
  const failBridge = {
    request() {
      return Promise.resolve({ ok: false, applied: false });
    },
  };
  assert.equal(await helpers.restoreDigestScroll(failBridge, 0.42), false, '回包失败按未恢复处理');

  /* 接线：可见期间按桥 progress 记比例，切回这一面时经 frame.scroll 补定位（按实例存滚动比例） */
  assert.match(SRC, /refs\.scroll/, '汇总滚动比例有存放处（实例 refs.scroll）');
  const ready = flatBlockOf('const onDigestReady', 3000);
  assert.match(ready, /refs\.scroll = 0/, '新文档桥 ready 后比例归零');
  const progress = flatBlockOf('const onDigestProgress', 700);
  assert.match(progress, /payload && payload\.scrollRatio/, 'progress 由桥上报记比例');
  const effect = flatBlockOf('refs.visible = true', 700);
  assert.match(effect, /action: 'scroll', scrollRatio: ratio/, '切回汇总面时经 frame.scroll 补定位');
});

/* ─────────────────── TK-93 digestEntryBytes 直用 host totalBytes ─────────────────── */
test('TK-93：记账直用 host totalBytes，不再为记账编码整份 HTML', () => {
  const { helpers } = loadInstrumentedClient();
  const big = 'x'.repeat(2 * 1024 * 1024);
  /* host 声明的 totalBytes 与本地编码口径一致时直接采用 */
  assert.equal(
    helpers.digestEntryBytes({ html: big, totalBytes: 2 * 1024 * 1024 }),
    2 * 1024 * 1024,
    '有 totalBytes 就用它',
  );
  assert.equal(
    helpers.digestEntryBytes({ html: big, totalBytes: 123, bytes: 456 }),
    123,
    'totalBytes 优先于 bytes 与本地编码',
  );
  /* 缺失时的回退口径逐字不变（tk022 三条锁定断言同口径） */
  assert.equal(helpers.digestEntryBytes({ html: 'abcd' }), 4, 'totalBytes 缺失回退本地编码');
  assert.equal(helpers.digestEntryBytes({ html: 'abcd', bytes: 42 }), 4, 'html 存在时以 HTML 长度为准');
  assert.equal(helpers.digestEntryBytes({ bytes: 42 }), 42, 'html 缺失时声明 bytes 兜底');
  assert.equal(helpers.digestEntryBytes({ html: 'abcd', totalBytes: 0 }), 4, 'totalBytes 为 0 视作缺失');
  assert.equal(helpers.digestEntryBytes(null), 0, '空条目记 0');
});

test('TK-93：超预算淘汰整段零 UTF-8 编码（无 >1MB 分配）', () => {
  const { helpers } = loadInstrumentedClient();
  const RealEncoder = globalThis.TextEncoder;
  let encodes = 0;
  let encodedBytes = 0;
  class CountingEncoder {
    encode(text) {
      encodes += 1;
      const out = new RealEncoder().encode(text);
      encodedBytes += out.length;
      return out;
    }
  }
  globalThis.TextEncoder = CountingEncoder;
  try {
    const cache = new Map();
    const chunk = 'y'.repeat(4 * 1024 * 1024);
    for (let i = 0; i < 6; i += 1) {
      cache.set('k' + i, { html: chunk, totalBytes: 4 * 1024 * 1024, bytes: 4 * 1024 * 1024 });
    }
    const total = helpers.evictDigestCache(cache, 10 * 1024 * 1024);
    assert.equal(encodes, 0, '记账段一次 UTF-8 编码都不做（原先每条各编码一份 4MiB）');
    assert.equal(encodedBytes, 0, '没有为记账分配 Uint8Array');
    assert.equal(total, 8 * 1024 * 1024, '驻留总量按 totalBytes 累加');
    assert.deepEqual([...cache.keys()], ['k4', 'k5'], '超预算仍按 FIFO 淘汰最旧');
  } finally {
    globalThis.TextEncoder = RealEncoder;
  }
  /* 对照：同样规模的条目缺 totalBytes 时仍走编码回退（口径不丢） */
  assert.equal(helpers.digestEntryBytes({ html: '甲乙丙' }), 9, '中文按 UTF-8 三字节');
});

test('TK-93：装配条目带 totalBytes，记账口径与 host 一致（源码结构）', () => {
  const fn = blockOf('function digestEntryBytes(entry)', 900);
  assert.match(fn, /entry\.totalBytes/, '直用 host 声明的 totalBytes');
  assert.ok(fn.indexOf('totalBytes') < fn.indexOf('utf8ByteLength'), 'totalBytes 优先于本地编码');
  const entry = blockOf('function buildDigestEntry(', 1200);
  assert.match(entry, /totalBytes: Number\(first\.totalBytes\) \|\| 0/, '装配时带上 host 的 totalBytes');
});

/* ─────────────────── TK-92 KaTeX CSS 面板共享单份 + 缓存键取指纹 ─────────────────── */
const KATEX_CSS_SAMPLE =
  '.katex{font:normal 1.21em KaTeX_Main,Times New Roman,serif}' +
  '@font-face{font-family:KaTeX_Main;font-weight:normal;font-style:normal;' +
  'src:url(data:font/woff2;base64,d09GMgABAAAAAGagAA4AAAAA0lgAAGZHAAEAAAAAAAAAAAAA) format("woff2")}' +
  '.katex .mathnormal{font-family:KaTeX_Math;font-style:italic}' +
  '@font-face{font-family:KaTeX_Math;font-style:italic;src:url(data:font/woff2;base64,AAAA) format("woff2")}' +
  '.katex .mord{color:inherit}';

test('TK-92：面板这一份 KaTeX CSS 剔除字体 data URI，其余规则逐字保留', () => {
  const { helpers } = loadInstrumentedClient({ expose: ['katexPanelCss'] });
  assert.equal(typeof helpers.katexPanelCss, 'function', '接缝里应有 katexPanelCss（只增不减）');
  const out = helpers.katexPanelCss(KATEX_CSS_SAMPLE);
  assert.equal(out.indexOf('@font-face'), -1, '@font-face 整块剔除');
  assert.equal(out.indexOf('data:font/woff2'), -1, '字体 data URI 不再进面板文档');
  assert.ok(out.indexOf('.katex{font:normal 1.21em KaTeX_Main') >= 0, '字形度量规则保留');
  assert.ok(out.indexOf('.katex .mathnormal') >= 0, '符号与排版规则保留');
  assert.ok(out.indexOf('.katex .mord') >= 0, '其余规则保留');
  assert.equal(helpers.katexPanelCss(''), '', '空串原样');
  assert.equal(helpers.katexPanelCss(null), '', '缺值回空串');
  /* 幂等：再剔一次逐字相同 */
  assert.equal(helpers.katexPanelCss(out), out, '重复调用幂等');
});

test('TK-92：讲内目录缓存按 CSS 指纹共用一份，15 讲不各存一份', () => {
  const { helpers } = loadInstrumentedClient({ expose: ['tocFingerprint', 'extractToc', 'katexPanelCss'] });
  const calls = { items: [], ready: [], katex: [] };
  const scope = {
    tocFingerprint: helpers.tocFingerprint,
    extractToc: () => ({ items: [{ anchor: 'b1', labelHtml: '节一', plain: '节一' }], katexCss: KATEX_CSS_SAMPLE }),
    katexPanelCss: helpers.katexPanelCss,
    tocCacheRef: { current: new Map() },
    katexCssCacheRef: { current: new Map() },
    katexRef: { current: '' },
    setTocItems: (v) => calls.items.push(v),
    setTocReady: (v) => calls.ready.push(v),
    setKatexCss: (v) => calls.katex.push(v),
  };
  const applyToc = extractCallback('applyToc');
  const run = (key, html) => callWithScope(applyToc, scope, [key, html, false]);

  run('l1', '<html>甲</html>');
  run('l2', '<html>乙</html>');
  run('l7', '<html>丙</html>');

  /* 三讲的 CSS 内容一致 → 指纹命中同一份字符串引用 */
  assert.equal(scope.katexCssCacheRef.current.size, 1, '指纹缓存只留一份');
  const a = scope.tocCacheRef.current.get('l1').katexCss;
  const b = scope.tocCacheRef.current.get('l2').katexCss;
  const c = scope.tocCacheRef.current.get('l7').katexCss;
  assert.equal(a, b, '两讲共用同一份字符串');
  assert.strictEqual(a, c, '三讲是同一个引用（不是各存一份等值字符串）');
  assert.equal(a.indexOf('data:font/woff2'), -1, '缓存里存的就是剔除字体后的那一份');
  /* 面板只注入一次 */
  assert.equal(calls.katex.length, 1, 'setKatexCss 只调一次（katexRef 守卫）');
  assert.equal(scope.katexRef.current, a, '面板当前那一份就是共享引用');

  /* 正文变了（指纹不同）才重抽，CSS 仍命中同一份 */
  const before = scope.tocCacheRef.current.get('l1').tag;
  run('l1', '<html>甲改</html>');
  assert.notEqual(scope.tocCacheRef.current.get('l1').tag, before, '正文指纹变化触发重抽');
  assert.equal(scope.katexCssCacheRef.current.size, 1, 'CSS 内容没变就仍是一份');
});

test('TK-92：面板只挂一个 katex style 节点（源码结构）', () => {
  const nodes = SRC.match(/key: 'katex-css'/g) || [];
  assert.equal(nodes.length, 1, '面板文档里 katex style 只有一处');
  const apply = blockOf('const applyToc', 1600);
  assert.match(apply, /katexCssCacheRef/, '按指纹共用缓存');
  assert.match(apply, /katexPanelCss\(/, '面板那一份经剔除字体');
  assert.match(apply, /if \(data\.katexCss && !katexRef\.current\)/, '单份注入守卫保留');
});

/* ─────────────── TK-88② / TK-50 closeDoc 顺位激活（阅读位置 / 讲内目录） ─────────────── */
/* closeDoc 被 tk003 用固定桩作用域切函数体执行，不能引用作用域外的自由标识符（D22/TK-32 经验）。
 * TK-50 起顺位激活会写回讲内目录，本 scope 与 tk003 的 stubs 一并补 tocCacheRef / setTocItems / setTocReady。 */
function closeDocScope() {
  const calls = { revoked: [], setActiveKey: [], setDocActive: [], setTocItems: [], setTocReady: [] };
  const scope = {
    docTabsRef: {
      current: [
        { id: 't1', kind: 'lecture', key: 'l1', url: 'blob:l1' },
        { id: 't2', kind: 'lecture', key: 'l2', url: 'blob:l2' },
      ],
    },
    docActiveRef: { current: 't1' },
    setDocTabs: () => {},
    setDocActive: (id) => calls.setDocActive.push(id),
    setActiveKey: (key) => calls.setActiveKey.push(key),
    writeLS: () => {},
    bridgesRef: { current: new Map() },
    frameMapRef: {
      current: new Map([
        ['t1', {}],
        ['t2', {}],
      ]),
    },
    selCleanupRef: { current: new Map() },
    selRef: { current: null },
    posRef: { current: { blockId: 'l1-b07', anchor: 'a7', scrollRatio: 0.4 } },
    docPosRef: {
      current: new Map([
        ['t1', { blockId: 'l1-b07', anchor: 'a7', scrollRatio: 0.4 }],
        ['t2', { blockId: 'l2-b03', anchor: 'a3', scrollRatio: 0.1 }],
      ]),
    },
    LS: { lecture: 'mlp.panel.lecture', docTabs: 'mlp.panel.doc-tabs' },
    /* TK-50：顺位激活同步讲内目录，固定桩作用域补这三个名字 */
    tocCacheRef: { current: new Map() },
    setTocItems: (items) => calls.setTocItems.push(items),
    setTocReady: (ready) => calls.setTocReady.push(ready),
  };
  return { scope, calls };
}

test('TK-88②：关页签保留讲次级阅读位置供重开（不再写 dirty 死字段）', () => {
  const { scope, calls } = closeDocScope();
  callWithScope(extractCallback('closeDoc'), scope, ['t1']);

  /* TK-1：正文 Blob 由 docBlobCacheRef 接管，关页签不释放 URL——缓存条目留着供重开复用，
   * 撤销会让重开同一讲拿到死链、正文空白。释放只发生在缓存按上限淘汰与面板卸载两处。 */
  assert.deepEqual(calls.revoked, [], '关页签不撤销正文 Blob（缓存接管生命周期）');
  /* 页签级位置条目收掉，讲次级留一份（TK-49：不再夹带 dirty） */
  assert.equal(scope.docPosRef.current.has('t1'), false, '页签级条目随页签收掉（不留悬挂键）');
  const retained = scope.docPosRef.current.get('L:l1');
  assert.ok(retained, '该讲的阅读位置按讲次留一份供重开');
  assert.deepEqual(retained, { blockId: 'l1-b07', anchor: 'a7', scrollRatio: 0.4 }, '位置逐字保留，不带 dirty 死字段');
  /* 顺位激活与阅读位置恢复口径不变（tk003 的三条断言同口径） */
  assert.equal(scope.docActiveRef.current, 't2', '顺位激活右邻');
  assert.deepEqual(calls.setActiveKey, ['l2'], 'activeKey 换成新讲');
  assert.deepEqual(
    scope.posRef.current,
    { blockId: 'l2-b03', anchor: 'a3', scrollRatio: 0.1 },
    '活动页签的阅读位置换回新讲',
  );
  /* 另一讲的位置不受影响 */
  assert.deepEqual(scope.docPosRef.current.get('t2'), { blockId: 'l2-b03', anchor: 'a3', scrollRatio: 0.1 });
});

test('TK-50：关 l2 顺位激活 l1 时，tocItems / tocReady / tocCacheRef 与 l1 一致', () => {
  const { scope, calls } = closeDocScope();
  const L1_TOC = [{ id: 'l1-01', text: '第1讲 1.1 极限' }];
  const L2_TOC = [{ id: 'l2-01', text: '第2讲 2.1 导数' }];
  scope.tocCacheRef.current.set('l1', { tag: 't1', items: L1_TOC, katexCss: '' });
  scope.tocCacheRef.current.set('l2', { tag: 't2', items: L2_TOC, katexCss: '' });
  /* 用户停在 l2（活动页签、讲内目录是 l2 的），关掉 l2 顺位激活 l1 */
  scope.docActiveRef.current = 't2';
  scope.posRef.current = { blockId: 'l2-b03', anchor: 'a3', scrollRatio: 0.1 };
  callWithScope(extractCallback('closeDoc'), scope, ['t2']);

  assert.equal(scope.docActiveRef.current, 't1', '顺位激活左邻 l1');
  assert.deepEqual(calls.setActiveKey, ['l1'], 'activeKey 换成 l1');
  assert.deepEqual(calls.setTocItems.at(-1), L1_TOC, 'tocItems 切回 l1 的目录（不再残留 l2 的目录）');
  assert.equal(calls.setTocReady.at(-1), true, 'tocReady 与 l1 缓存一致');
  assert.equal(scope.tocCacheRef.current.get('l1').items, L1_TOC, '命中缓存的目录原样使用');
});

test('TK-50：顺位激活的讲没有目录缓存时 tocItems 置空且 tocReady=false', () => {
  const { scope, calls } = closeDocScope();
  scope.tocCacheRef.current.set('l2', { tag: 't2', items: [{ id: 'l2-01', text: '第2讲 2.1 导数' }] });
  scope.docActiveRef.current = 't2';
  callWithScope(extractCallback('closeDoc'), scope, ['t2']);

  assert.equal(scope.docActiveRef.current, 't1');
  assert.deepEqual(calls.setTocItems.at(-1), [], '无缓存时目录置空');
  assert.equal(calls.setTocReady.at(-1), false, '无缓存时 ready=false，等正文 ready 后补');
});

/* ─────────────────── TK-6 汇总页签下三个讲次下拉置灰（canUseDoc 口径不动） ─────────────────── */
test('TK-6：汇总页签下「本篇标记 / 本讲例题 / 本讲错题」置灰，讲次页签且 ready 时可点', async (t) => {
  const fx = createPanelFixture();
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();
  /* 首屏按 TK-96 顺位自动打开一讲，补一条 ready 让正文就绪 */
  const ids = fx.docIds();
  assert.ok(ids.length >= 1, '前置：首屏有一讲');
  fx.emit(ids[0], 'ready', { blocks: [], capabilities: ['theme', 'pack', 'search', 'mark', 'jump', 'progress'] });
  await fx.settle();

  for (const label of ['本篇标记', '本讲例题', '本讲错题']) {
    const btn = fx.buttonLabel(label);
    assert.ok(btn, '前置：' + label + ' 在工具栏');
    assert.notEqual(btn.props.disabled, true, label + '：讲次页签且 ready 时可点');
  }

  /* 切到汇总页签：activeDoc.kind==='digest'，activeKey 仍停在上一讲 */
  await openDigestTab(fx);
  assert.ok(nodeByName(fx.tree, 'DigestTocPane'), '前置：汇总页签已激活');
  for (const label of ['本篇标记', '本讲例题', '本讲错题']) {
    const btn = fx.buttonLabel(label);
    assert.ok(btn, label + ' 仍在工具栏');
    assert.equal(btn.props.disabled, true, label + '：汇总页签下置灰');
    assert.match(String(btn.props.title || ''), /汇总页签下不可用/, label + '：置灰原因写明汇总页签');
  }
  /* canUseDoc 口径不动：添加书签、本讲题目汇总在汇总页签下仍可点 */
  const bookmark = fx.buttonLabel('添加书签');
  assert.ok(bookmark, '添加书签仍在');
  assert.notEqual(bookmark.props.disabled, true, '添加书签继续用 canUseDoc（汇总页签下不置灰）');
  const summary = fx.buttonLabel('本讲题目汇总');
  assert.ok(summary, '本讲题目汇总仍在');
  assert.notEqual(summary.props.disabled, true, '本讲题目汇总继续用 canUseDoc（汇总页签下本该可点）');
});

/* ─────────────────── TK-13 本讲汇总实例 digestLec 的 LRU 淘汰 ─────────────────── */
const TK13_LECTURES = Array.from({ length: 15 }, (_, i) => ({
  number: i + 1,
  key: 'l' + (i + 1),
  title: '第' + (i + 1) + '讲',
  chapterId: 'ch' + (1 + Math.floor(i / 5)),
  outputFile: 'l' + (i + 1) + '.html',
  blockCount: 10 + i,
}));
const TK13_DIGEST_API = {
  async renderDigest(filter) {
    const key = (filter && filter.lecture) || 'l1';
    return {
      mode: 'full',
      html:
        '<html><body><main id="mlp-main"><section class="mlp-digest-lecture" id="digest-lec-' +
        key +
        '"><article class="mlp-digest-item" id="' +
        key +
        '-ex-1">题一</article></section></main></body></html>',
      items: 1,
      wrongItems: 0,
      lectures: 1,
      chapters: 1,
      bytes: 0,
      totalBytes: 1000,
      mathCount: 0,
      mathErrors: [],
      chunks: 1,
      chunk: 0,
      nextCursor: null,
      tail: '',
      scope: filter && filter.lecture ? 'lecture' : 'all',
      filter,
    };
  },
  async renderDigestChunk() {
    return { html: '', done: true };
  },
};

test('TK-13：逐讲查看 15 讲本讲汇总，digestLec 与实例引用按 LRU 上限 3 淘汰', async (t) => {
  const fx = createPanelFixture({ lectures: TK13_LECTURES, api: TK13_DIGEST_API });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();
  const disposed = [];
  /* 逐讲打开并切到本讲汇总；每个实例的桥建好后包一层 dispose 记账 */
  for (const lec of TK13_LECTURES) {
    let p = panelOf(fx);
    assert.ok(p, '前置：取到面板对象');
    p.openLecture(lec, false);
    await fx.settle();
    p = panelOf(fx);
    const doc = p.docTabs.find((d) => d.kind === 'lecture' && d.key === lec.key);
    assert.ok(doc, '前置：' + lec.key + ' 页签已开');
    fx.emit(doc.id, 'ready', { blocks: [], capabilities: ['theme', 'pack', 'jump', 'progress'] });
    await fx.settle();
    p = panelOf(fx);
    p.showLectureDigest();
    await fx.settle();
    p = panelOf(fx);
    const refs = p.digestInstRefs.current.get('lecture:' + lec.key);
    assert.ok(refs && refs.bridge, '前置：' + lec.key + ' 的本讲实例与桥已建');
    const bridge = refs.bridge;
    const original = bridge.dispose;
    bridge.dispose = function patchedDispose() {
      disposed.push(lec.key);
      return original.call(bridge);
    };
  }

  const p = panelOf(fx);
  const keys = Object.keys(p.digestLec);
  const lecIds = Array.from(p.digestInstRefs.current.keys()).filter((k) => k.indexOf('lecture:') === 0);
  assert.ok(keys.length <= 3, 'digestLec 实例数不超过 DOC_FRAME_LIMIT(3)，实得 ' + keys.length);
  assert.ok(lecIds.length <= 3, '本讲实例引用数不超过 3，实得 ' + lecIds.length);
  assert.equal(lecIds.length, keys.length, '引用与切片一一对应（淘汰时一起删）');
  assert.equal(p.digestInstRefs.current.size, keys.length + 1, '实例总数 = 本讲实例 + book 实例');
  assert.ok(p.digestInstRefs.current.has('book'), 'book 实例永不淘汰');
  assert.deepEqual(keys.slice().sort(), ['l13', 'l14', 'l15'], '只留最近查看的三讲');
  assert.equal(disposed.length, 12, '前 12 讲的桥被 dispose（实得 ' + disposed.join(',') + '）');
  assert.ok(disposed.indexOf('l1') >= 0, '最久未用的 l1 被淘汰');
  assert.ok(disposed.indexOf('l15') < 0, '最新查看的 l15 不被淘汰');
  const layerKeys = walk(fx.tree)
    .filter(
      (n) =>
        n && n.props && n.props.className === 'mlp-layer' && String(n.props.key || '').indexOf('digest:lecture:') === 0,
    )
    .map((n) => String(n.props.key));
  assert.equal(layerKeys.length, keys.length, '树上本讲汇总层数 = digestLec 实例数');
});

test('TK-88②：重开同一讲接上留存的阅读位置，正文重取走 host 缓存（无新增 RPC）', async (t) => {
  const fx = createPanelFixture();
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();
  const id = fx.docIds()[0];
  const key = 'l7';
  fx.emit(id, 'ready', { blocks: [], capabilities: ['theme', 'pack', 'search', 'mark', 'jump', 'progress'] });
  await fx.settle();
  fx.emit(id, 'progress', { blockId: 'l7-b03', anchor: 'a3', scrollRatio: 0.2 });
  await fx.settle();
  /* 再开一讲：单页签时 × 不出现（TK-8），两页签才关得掉 */
  const tocFirst = nodeByName(fx.tree, 'BookTocList');
  if (tocFirst) tocFirst.props.onOpen(TK91_LECTURES[0], false);
  await fx.settle();

  /* 关掉第7讲，再从总目录重开 */
  const closeBtn = fx.tabClose('第7讲');
  assert.ok(closeBtn, '两页签时第7讲有关闭钮');
  fx.click(closeBtn);
  await fx.settle();
  const readsBefore = fx.api.calls.filter((c) => c.method === 'readLectureFile' && c.args[0] === key).length;
  const toc = nodeByName(fx.tree, 'BookTocList');
  assert.ok(toc, '关掉唯一页签后回到总目录');
  toc.props.onOpen(
    { number: 7, key, title: '一元函数微分学的应用(三)', chapterId: 'ch2', outputFile: 'l7.html' },
    false,
  );
  await fx.settle();
  const readsAfter = fx.api.calls.filter((c) => c.method === 'readLectureFile' && c.args[0] === key).length;
  assert.ok(readsAfter > readsBefore, '重开重取正文（host 的 key+mtime 缓存命中即无读盘）');

  /* 重开路径接上留存的讲次级位置：新页签一开就有取位依据，不必等 progress 上报 */
  const open = blockOf('const openLecture = useCallback(', 3000);
  assert.match(open, /docPosRef\.current\.get\('L:' \+ entry\.key\)/, '重开读留存的讲次级位置');
  assert.match(open, /docPosRef\.current\.set\(id,/, '接进新页签的位置条目');
  /* 冻结面：没有新增 RPC 方法，也没有让 host 淘汰缓存的调用 */
  assert.equal(SRC.includes('evictLecture'), false, '不向 host 发淘汰缓存的请求');
  assert.match(SRC, /readLectureFile: \['key'\]/, 'readLectureFile 的 wire 参数形态不变');
});

/* ─────────────────── TK-91 正文 iframe LRU 上限 ─────────────────── */
const TK91_LECTURES = [1, 2, 3, 4].map((n) => ({
  number: n,
  key: 'l' + n,
  title: '第' + n + '讲正文',
  chapterId: 'ch1',
  outputFile: 'l' + n + '.html',
  blockCount: 100 + n,
}));

function residentFrames(tree) {
  return walk(tree).filter((n) => n && n.props && typeof n.props.frameRef === 'function' && n.props.frameUrl);
}

async function openFourLectures(fx) {
  fx.render();
  await fx.settle();
  for (const entry of TK91_LECTURES) {
    const toc = nodeByName(fx.tree, 'BookTocList');
    if (toc) toc.props.onOpen(entry, false);
    else fx.api.calls.push({ method: 'noop', args: [] });
    await fx.settle();
  }
  return fx.docIds();
}

test('TK-91：常驻正文 iframe 不超上限，超出卸载最久未用的一份', async (t) => {
  const fx = createPanelFixture({ lectures: TK91_LECTURES });
  t.after(() => fx.dispose());
  const ids = await openFourLectures(fx);
  assert.equal(ids.length, 4, '前置：四个讲次页签都开着');

  const resident = residentFrames(fx.tree);
  assert.ok(resident.length <= 3, '常驻正文 iframe ≤ 上限 3，实得 ' + resident.length);
  assert.equal(resident.length, 3, '上限内尽量多留（不是一律只留活动那一份）');

  /* 活动页签永不卸载 */
  const activeLayer = walk(fx.tree).find(
    (n) => n && n.props && n.props.className === 'mlp-layer' && n.props['data-hidden'] === '0' && n.props.key,
  );
  assert.ok(activeLayer, '活动正文层在位');
  const activeFrame = walk(activeLayer).find((n) => n && n.props && typeof n.props.frameRef === 'function');
  assert.ok(activeFrame && activeFrame.props.frameUrl, '活动页签的正文不被卸载');

  /* 被卸载的那一份回到封面（frameUrl 空），页签与层都还在 */
  const covers = walk(fx.tree).filter(
    (n) => n && n.props && typeof n.props.frameRef === 'function' && !n.props.frameUrl,
  );
  assert.equal(covers.length, 1, '恰一份被卸载回封面');
  assert.equal(fx.docIds().length, 4, '页签数不变（卸载的是 iframe，不是页签）');
});

test('TK-91：卸载保留阅读位置，切回按 host 缓存重取并补跳（不弹续读提示）', async (t) => {
  const fx = createPanelFixture({ lectures: TK91_LECTURES });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();
  const caps = ['theme', 'pack', 'search', 'mark', 'jump', 'progress'];
  /* 先开三讲（上限内）并让正文就绪，第1讲读到中间时它仍常驻 */
  for (const entry of TK91_LECTURES.slice(0, 3)) {
    const toc = nodeByName(fx.tree, 'BookTocList');
    if (toc) toc.props.onOpen(entry, false);
    await fx.settle();
    const id = fx.docIds()[fx.docIds().length - 1];
    fx.emit(id, 'ready', { blocks: [{ id: entry.key + '-b07', anchor: 'a7' }], capabilities: caps });
    await fx.settle();
  }
  const ids = fx.docIds();
  assert.equal(ids.length, 3, '前置：三讲常驻');
  fx.emit(ids[0], 'progress', { blockId: 'l1-b07', anchor: 'a7', scrollRatio: 0.4 });
  await fx.settle();

  /* 第四讲把第1讲挤出常驻：卸载时把存下的位置写进 pending */
  const toc = nodeByName(fx.tree, 'BookTocList');
  if (toc) toc.props.onOpen(TK91_LECTURES[3], false);
  await fx.settle();
  assert.equal(residentFrames(fx.tree).length, 3, '前置：第1讲已被卸载');

  const before = fx.api.calls.filter((c) => c.method === 'readLectureFile' && c.args[0] === 'l1').length;
  fx.click(fx.tabButton('第1讲'));
  await fx.settle();
  const after = fx.api.calls.filter((c) => c.method === 'readLectureFile' && c.args[0] === 'l1').length;
  assert.ok(after > before, '切回被卸载的页签会重取正文（走 host 的 key+mtime 缓存，命中即无读盘）');
  /* 重取到的新文档就绪后消费 pending：补跳推到 160ms 后，等它跑到 */
  fx.emit(ids[0], 'ready', { blocks: [{ id: 'l1-b07', anchor: 'a7' }], capabilities: caps });
  await new Promise((resolve) => {
    setTimeout(resolve, 260);
  });
  await fx.settle();

  assert.ok(residentFrames(fx.tree).length <= 3, '切回后常驻数仍不超上限');
  const jumps = fx.sentTo(ids[0]).filter((m) => m.type === 'jump');
  assert.ok(
    jumps.some((m) => m.payload.blockId === 'l1-b07'),
    '切回后补跳到存下的那一块（docPos 未被卸载清掉）',
  );
  assert.equal(fx.text().indexOf('已回到上次读到的位置'), -1, '不沿用续读标记，页签来回切不反复弹提示');
});

test('TK-91：上限常量与卸载口径（源码结构）', () => {
  assert.match(SRC, /const DOC_FRAME_LIMIT = 3/, '常驻上限 3 份正文 iframe');
  assert.match(SRC, /const DOC_BLOB_CACHE_LIMIT = \d+;/, 'Blob 缓存条数上限落成具名常量（与 DOC_FRAME_LIMIT 同处）');
  const hook = flatBlockOf('function usePanelDocs(deps)', 12000);
  assert.match(hook, /frameOrderRef/, 'LRU 次序有存放处');
  assert.match(hook, /DOC_FRAME_LIMIT/, '按上限淘汰');
  /* TK-1：帧 LRU 卸载不撤销 URL（缓存接管 Blob 生命周期），只把页签置回封面 */
  assert.doesNotMatch(hook, /URL\.revokeObjectURL\(/, '帧 LRU 卸载不撤销 Blob URL（缓存接管）');
  /* 卸载只清 url/ready/loading，阅读位置与块清单留着（TK-49：不再写 dirty 死字段） */
  const evict = hook.slice(hook.indexOf('resident.slice(0'));
  assert.match(evict, /url: '',/, '卸载清 url');
  assert.match(evict, /ready: false/, '卸载清 ready');
  assert.match(evict, /loading: false/, '卸载清 loading');
  assert.doesNotMatch(evict.slice(0, 700), /dirty/, '卸载不写 dirty 死字段');
  assert.doesNotMatch(evict.slice(0, 700), /blocks: \[\]/, '不清块清单');
  assert.doesNotMatch(evict.slice(0, 700), /docPosRef\.current\.delete/, '不清阅读位置');
  assert.match(evict, /if \(id === active\) return;/, '活动页签永不卸载');
  /* content-visibility 支线不做（D72：撞 g3-probes 的 layer.props.hidden 断言） */
  assert.equal(SRC.includes('content-visibility'), false, '不引入 content-visibility 支线');
});

/* ─────────────────── D31① 追加段阅读脚本重初始化 ─────────────────── */
/* 根因：续片按 section 片段插进已打开文档的 main，不经文档自带阅读脚本——答案折叠动画
 * 逐节点绑 click、目录高亮按 boot 当时的 DOM 建 IntersectionObserver，追加进来的节两样都没有。
 * 方案：分片全部落地后让文档自己的阅读脚本重跑一遍（不另抄一份动画/高亮实现），
 * 重跑前把已绑监听的节点换成深克隆，使每个节点只绑一次，首屏那个观察器的链接脱离文档后不再抢高亮。 */
function fakeReadingDoc(opts) {
  const log = { replaced: [], created: [], executed: [] };
  const mkNode = (extra) => {
    const node = Object.assign(
      {
        textContent: '',
        cloneNode() {
          return mkNode(Object.assign({}, extra, { cloned: true }));
        },
      },
      extra,
    );
    node.parentNode = {
      replaceChild(next, old) {
        log.replaced.push({ old, next });
        return old;
      },
    };
    return node;
  };
  const core = mkNode({
    textContent: '(function(){window.MLP = window.MLP || {};window.MLP.core = { applyDark: applyDark };})();',
    isCore: true,
  });
  const bound = (opts && opts.bound) || [mkNode({ kind: 'summary' }), mkNode({ kind: 'toclink' })];
  const doc = {
    querySelectorAll(sel) {
      if (sel === 'script') return [mkNode({ textContent: 'window.__MLP__={};' }), core];
      log.selector = sel;
      return bound;
    },
    createElement(tag) {
      const n = mkNode({ tag });
      log.created.push(n);
      return n;
    },
  };
  return { doc, core, bound, log };
}

test('D31①/task-18：阅读脚本重跑经 frame.refresh，桥在本页换克隆后再换同文本脚本', async () => {
  const { helpers } = loadInstrumentedClient({ expose: ['reinitDigestReading'] });
  assert.equal(typeof helpers.reinitDigestReading, 'function', '接缝里应有 reinitDigestReading（只增不减）');

  const f = fakeReadingDoc();
  const requests = [];
  const bridge = {
    request(type, payload) {
      requests.push({ type, payload });
      return Promise.resolve({ ok: true, applied: true });
    },
  };
  assert.equal(await helpers.reinitDigestReading(bridge), true, '桥回 ok+applied 才算重跑');
  assert.deepEqual(requests, [{ type: 'frame', payload: { action: 'refresh' } }], '面板只发 frame.refresh');

  /* 桥内的重跑逻辑保持原语义：绑定节点换克隆、脚本换同文本新节点（在桥源按符号核对） */
  const bridgeFn = BRIDGE_SRC.slice(BRIDGE_SRC.indexOf('function refreshReading()'));
  assert.match(bridgeFn, /cloneNode\(true\)/, '已绑节点换深克隆');
  assert.match(bridgeFn, /fresh\.textContent = core\.textContent/, '重跑的是文档自带脚本，不另抄实现');

  /* 桥回包失败或没有桥时静默不判定完成，调用方会退回整篇重建 */
  assert.equal(await helpers.reinitDigestReading(null), false, '桥不在位跳过');
  assert.equal(
    await helpers.reinitDigestReading({ request: () => Promise.resolve({ ok: false, applied: false }) }),
    false,
    '回包失败跳过',
  );
});

test('D31①：汇总整篇一次上屏，取数侧不再逐片追加/重跑，正文只经 srcdoc 进入帧', () => {
  /* 旧实现把续片经桥 append 进活文档、再整篇重写 srcdoc：同一份内容解析两遍，还让「目录按完整
   * HTML 列、正文按追加进度渲染」成了两套真相（帧 ready 慢于取数时，第 9~15 讲永久缺失）。
   * 现在分片只是取数方式，取完即拼成整篇，由 rebuildDigestSrc 一次写进 srcdoc。 */
  const load = blockOf('const loadDigest = useCallback', 4200);
  assert.doesNotMatch(load, /appendDigestSections\(/, '取数路径不再逐片追加');
  assert.doesNotMatch(load, /reinitDigestReading\(/, '整篇重写 srcdoc 之后不需要重跑阅读脚本');
  assert.doesNotMatch(load, /digestFirstScreen\(/, '不再拿首屏片段先上屏');
  assert.doesNotMatch(load, /contentDocument/, '面板不直读 iframe DOM 取正文');
  assert.match(load, /buildDigestEntry\(first, collected\.html/, '整篇以 collected.html 为准');

  /* 唯一上屏口：拼好的整篇 → 当前页切片 → digestDocument → srcdoc（TK-14 分页不另开上屏路径） */
  const rebuild = blockOf('const rebuildDigestSrc', 900);
  assert.match(rebuild, /digestDocument\(\s*digestPageHtml\(plan, entry\.html/, 'srcdoc 只由拼好的整篇按页重建');
});

/* ─────────────────── TK-90 readerDocument 注入合一次替换 ─────────────────── */
/* 参照实现：与活动实现同契约的独立复刻（根属性归一 + 隐藏样式 + UX-3 首帧封条 +
 * 起点脚本 + 五段脚本），用来断言实现输出逐字相同。注入常量经插桩接缝取真值，不在探针里另抄一份。 */
function readerDocumentLegacy(src, K) {
  let out = String(src || '');
  if (!out) return out;
  /* task-18 安全注入与 bridge 增量后的参照实现：根 pack/theme、桥脚本与原四段同序。
   * UX-3：根属性先剥后写（单文件模板自带 data-mlp-theme="light"，同属性写两遍浏览器只认第一个），
   * 并在 </head> 前补首帧主题封条。 */
  const packId = 'lecture-paper';
  const themeId = 'light';
  const seal =
    '<script data-mlp-seal="1">(function(){var r=document.documentElement;' +
    'r.setAttribute("data-mlp-pack","' +
    packId +
    '");(' +
    K.writeRootTheme.toString() +
    ')(r,false);})();</script>';
  if (out.indexOf('data-mlp-embedded="1"') === -1) {
    out = out.replace(/<html\b([^>]*)>/i, (whole, attrs) => {
      const cleaned = String(attrs || '')
        .replace(/\sdata-mlp-pack\s*=\s*"[^"]*"/gi, '')
        .replace(/\sdata-mlp-theme\s*=\s*"[^"]*"/gi, '');
      return (
        '<html' + cleaned + ' data-mlp-embedded="1" data-mlp-pack="' + packId + '" data-mlp-theme="' + themeId + '">'
      );
    });
  }
  /* 隐藏样式与封条落在同一注入点：先样式后封条（与活动实现同序） */
  if (out.indexOf('data-mlp-embed="1"') === -1 || out.indexOf('data-mlp-seal="1"') === -1) {
    const inject =
      (out.indexOf('data-mlp-embed="1"') === -1 ? K.EMBED_CSS : '') +
      (out.indexOf('data-mlp-seal="1"') === -1 ? seal : '');
    if (out.indexOf('</head>') !== -1) out = out.replace('</head>', inject + '</head>');
    else out = out.replace(/<body\b([^>]*)>/i, (whole, attrs) => '<body' + attrs + '>' + inject);
  }
  for (const [marker, script] of [
    ['data-mlp-hint="1"', K.HINT_INJECT],
    ['data-mlp-wb="1"', K.WB_INJECT_SCRIPT],
    ['data-mlp-mk="1"', K.MK_INJECT],
    ['data-mlp-bridge="1"', K.READER_BRIDGE_INJECT],
  ]) {
    if (out.indexOf(marker) === -1) {
      if (out.indexOf('</body>') !== -1) out = out.replace('</body>', script + '</body>');
      else out += script;
    }
  }
  return out;
}

function readerConstants() {
  const { helpers } = loadInstrumentedClient({
    expose: [
      'readerDocument',
      'EMBED_CSS',
      'HINT_INJECT',
      'WB_INJECT_SCRIPT',
      'MK_INJECT',
      'READER_BRIDGE_INJECT',
      'writeRootTheme',
    ],
  });
  assert.equal(typeof helpers.readerDocument, 'function', '接缝里应有 readerDocument（只增不减）');
  return helpers;
}

const TK90_CASES = {
  完整文档:
    '<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>第1讲</title></head>' +
    '<body class="x"><main>正文</main></body></html>',
  无head: '<html><body><main>正文</main></body></html>',
  无body闭合: '<html><head></head><body><main>正文</main>',
  碎片无html: '<div><p>片段</p></div>',
  空串: '',
  已注入: null,
  只注入过气泡: null,
  根标签带属性: '<html data-mlp-pack="host" lang="zh"><head></head><body></body></html>',
};

test('TK-90/task-18：安全增量后输出与参照实现逐字相同（八种文档形态）', () => {
  const K = readerConstants();
  const cases = Object.assign({}, TK90_CASES);
  cases.已注入 = readerDocumentLegacy(TK90_CASES.完整文档, K);
  cases.只注入过气泡 = TK90_CASES.完整文档.replace('</body>', K.HINT_INJECT + '</body>');
  for (const [name, input] of Object.entries(cases)) {
    const got = K.readerDocument(input);
    const want = readerDocumentLegacy(input, K);
    assert.equal(got, want, name + '：输出逐字相同（长度 ' + got.length + ' vs ' + want.length + '）');
    assert.equal(got.length, want.length, name + '：输出长度不变');
  }
});

test('TK-90/task-18：注入标记各一份，重复调用幂等', () => {
  const K = readerConstants();
  const countOf = (text, needle) => text.split(needle).length - 1;
  const out = K.readerDocument(TK90_CASES.完整文档);
  assert.equal(countOf(out, '<style data-mlp-embed="1">'), 1, '嵌入样式一份');
  /* 根标记只数开标签上那一份：EMBED_CSS 的选择器里也带同名属性（html[data-mlp-embedded="1"]） */
  const rootTag = out.match(/<html\b[^>]*>/i);
  assert.ok(rootTag, '根开标签在位');
  assert.equal(countOf(rootTag[0], 'data-mlp-embedded="1"'), 1, '根嵌入标记一份');
  assert.match(rootTag[0], /data-mlp-pack="lecture-paper"/, '根风格标记在位');
  assert.match(rootTag[0], /data-mlp-theme="light"/, '根明暗标记在位');
  /* UX-3：根属性只出现一次（同属性写两遍浏览器只认第一个，单文件模板自带 light 会盖掉面板值） */
  assert.equal(countOf(out, 'data-mlp-pack="lecture-paper"'), 1, '根风格标记不重复（模板自带的已剥掉）');
  assert.equal(countOf(out, 'data-mlp-seal="1"'), 1, '首帧主题封条一份');
  assert.equal(countOf(out, 'data-mlp-hint="1"'), 1, '气泡 helper 一份');
  assert.equal(countOf(out, 'data-mlp-wb="1"'), 1, '错题本脚本一份');
  assert.equal(countOf(out, 'data-mlp-mk="1"'), 1, '标记脚本一份');
  assert.equal(countOf(out, 'data-mlp-bridge="1"'), 1, '桥脚本一份');
  assert.equal(K.readerDocument(out), out, '再调一次逐字相同（幂等）');
  /* 顺序：CSP/样式先于脚本；helper 先于错题本与标记；桥最后落位 */
  assert.ok(out.indexOf('data-mlp-hint="1"') < out.indexOf('data-mlp-wb="1"'), 'helper 先落位');
  assert.ok(out.indexOf('data-mlp-wb="1"') < out.indexOf('data-mlp-mk="1"'), '错题本先于标记');
  assert.ok(out.indexOf('<style data-mlp-embed="1">') < out.indexOf('data-mlp-hint="1"'), '样式先于脚本');
  assert.ok(out.indexOf('data-mlp-mk="1"') < out.indexOf('data-mlp-bridge="1"'), '桥脚本最后落位');
});

test('TK-90/task-18：注入合成一遍（不再四遍整串 replace）', () => {
  const body = blockOf('function readerDocument(html, pack, theme, start)', 5200);
  const end = body.indexOf('\n    }');
  const fn = end > 0 ? body.slice(0, end) : body;
  assert.equal(
    (fn.match(/\.replace\(/g) || []).length,
    0,
    'readerDocument 体内不再用整串 replace（改为定位注入点后一次拼接）',
  );
  assert.match(fn, /pieces\.push\(/, '按注入点切片拼接');
  assert.match(fn, /pieces\.join\(''\)/, '一次拼成结果');
  /* embedHtml 的两遍已折进来，不再留一个只被调一次的中间函数 */
  assert.equal(SRC.includes('function embedHtml('), false, 'embedHtml 已折进 readerDocument');
  assert.equal(SRC.includes('embedHtml(html)'), false, '不再有 embedHtml 调用点');
});

/* ─────────────────── TK-129 __mlpTest 死键删除（先核无消费） ─────────────────── */
/* 删前核实（原始输出归档 evidence/qoder-g6/tk129-consumer-grep.txt）：
 * tests/ 全量 grep scheduleNext 零命中；extractToc 只有两处源码级断言
 * （g4-probes 切 `function extractToc(html)` 源码、tk094-099 匹配 applyToc 未命中分支的
 * `extractToc(html)` 字面量），都不经 __mlpTest 接缝取函数。client.js 内部消费点仍在：
 * gradeEntry 调 scheduleNext、applyToc 调 extractToc。故只删接缝键，函数本体不动。 */
function seamBodyOf() {
  const seam = SRC.slice(SRC.indexOf('__mlpTest: {'));
  assert.ok(seam.length > 0, '接缝字面量在位');
  return seam.slice(seam.indexOf('{') + 1, seam.indexOf('\n      },'));
}

function seamKeys() {
  return seamBodyOf()
    .split('\n')
    .map((line) => line.replace(/\/\*[\s\S]*?\*\//g, '').trim())
    .filter((line) => line && !line.startsWith('*'))
    .map((line) => line.replace(/,$/, '').trim())
    .filter(Boolean);
}

test('TK-129：scheduleNext / extractToc 两个死键已从接缝删除，函数本体与内部消费保留', () => {
  const keys = seamKeys();
  assert.equal(keys.includes('scheduleNext'), false, 'scheduleNext 死键已删（tests/ 零消费）');
  assert.equal(keys.includes('extractToc'), false, 'extractToc 死键已删（只有源码级断言，不经接缝）');

  /* 函数本体与内部消费点不动 */
  assert.match(SRC, /function scheduleNext\(review, correct\)/, 'scheduleNext 函数本体保留');
  assert.match(SRC, /function extractToc\(html\)/, 'extractToc 函数本体保留');
  assert.match(
    blockOf('function gradeEntry(', 600),
    /scheduleNext\(entry && entry\.review, correct\)/,
    'gradeEntry 仍调 scheduleNext',
  );
  assert.match(blockOf('const applyToc', 1200), /extractToc\(html\)/, 'applyToc 未命中分支仍调 extractToc');

  /* 接缝只增不减的其余口径不变：五项点名键在位、项数不低于基线 27 */
  for (const name of ['bookmarkDraftOf', 'digestDocument', 'digestScaleBudget', 'LS', 'writeLS']) {
    assert.ok(keys.includes(name), '接缝少了 ' + name);
  }
  assert.ok(keys.length >= 27, '接缝项数不低于基线 27，实为 ' + keys.length);
});

/* ─────────────────── TK-207 full 模式分片收尾守卫（D74 授权就近最小修复） ─────────────────── */
/* 根因：full 模式 stream=null，而 loadDigest 开头已把 digestStreamRef.current 置 null，
 * `digestStreamRef.current === stream` 判真进入分片收尾分支读 stream.broken 抛 TypeError，
 * 被外层 catch 吞成 setDigestError，setDigest 不达 —— 小题量汇总一打开就报加载失败。 */
const TK207_HEAD = '<html><head></head><body><main id="mlp-main">';
const TK207_TAIL = '</main></body></html>';
const TK207_SEC =
  '<section class="mlp-digest-lecture" id="digest-lec-l1">' +
  '<article class="mlp-digest-item" id="d1">题一</article></section>';

function digestPropsOf(fx) {
  const layer = digestLayerOf(fx.tree);
  assert.ok(layer, '汇总层在位');
  const node = nodeByName(layer, 'DigestLayer');
  assert.ok(node, '汇总层里是 DigestLayer');
  return node.props;
}

test('TK-207：full 模式（无 nextCursor）汇总正常上屏，不再误入分片收尾分支', async (t) => {
  const fx = createPanelFixture({
    api: {
      async renderDigest() {
        return {
          html: TK207_HEAD + TK207_SEC + TK207_TAIL,
          mode: 'full',
          chunks: 1,
          items: 5,
          lectures: 1,
          chapters: 1,
          totalBytes: 200,
        };
      },
    },
  });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();
  await openDigestTab(fx);
  await fx.settle();

  const props = digestPropsOf(fx);
  assert.ok(props.digest, 'full 模式 digest 状态落渲染（原先被 TypeError 吞掉）');
  assert.equal(props.digest.items, 5, '题数按回包');
  assert.equal(props.digest.mode, 'full', '模式如实');
  assert.ok(props.src && props.src.length, 'srcdoc 非空');
  assert.ok(props.src.indexOf('mlp-digest-lecture') >= 0, 'srcdoc 带着题目节');
  assert.equal(props.error, '', '无错误文案');
  assert.equal(props.busy, null, '收尾后忙态解除');
});

test('TK-207：chunked 模式行为逐字不变（收尾只补目录，不整篇重建）', async (t) => {
  const fx = createPanelFixture({
    api: {
      async renderDigest() {
        return {
          html: TK207_HEAD + TK207_SEC,
          tail: TK207_TAIL,
          mode: 'chunked',
          chunks: 2,
          nextCursor: 'c1',
          items: 5,
          lectures: 1,
          chapters: 1,
          totalBytes: 200,
        };
      },
      async renderDigestChunk() {
        return { html: TK207_SEC + TK207_TAIL, tail: TK207_TAIL, done: true };
      },
    },
  });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();
  await openDigestTab(fx);
  await fx.settle();

  const props = digestPropsOf(fx);
  assert.ok(props.digest, 'chunked 模式 digest 状态落渲染');
  assert.equal(props.digest.items, 5, '拼接后题数按首片元数据');
  assert.equal(props.digest.mode, 'chunked', '模式如实');
  assert.ok(props.src && props.src.length, 'srcdoc 非空');
  assert.equal(props.error, '', '无错误文案');
  /* 整篇一次上屏：srcdoc 由拼好的全文重建，取数收尾不再有「分片追加 / 断流回退」块 */
  const guard = blockOf('const data = buildDigestEntry(first, collected.html', 1600);
  assert.doesNotMatch(guard, /refs\.stream/, '取数收尾不再看分片流记账');
  assert.doesNotMatch(guard, /appendDigestSections|reinitDigestReading/, '不再逐片追加、也不再重跑阅读脚本');
  assert.match(guard, /st\.setEntry\(Object\.assign\(\{\}, data\)\)/, '拼好的整篇直接交给渲染');
});

/* ─────────────────── TK-35 章分组消费 index.chapters + 未分章兜底 ─────────────────── */
/* 子组件直渲染：memo 恒等 + 真 createElement 出 vnode（与 g2-probes 同法，插桩只改测试进程内存副本） */
function vnodeReact() {
  return {
    useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
    useEffect: () => {},
    useRef: (initial) => ({ current: initial }),
    useCallback: (fn) => fn,
    useMemo: (fn) => fn(),
    createElement: (type, props, ...children) => ({ type, props: props || {}, children: children.flat(Infinity) }),
    memo: (fn) => fn,
    forwardRef: (render) => ({ $$typeof: Symbol.for('react.forward_ref'), render }),
  };
}

function renderSubcomponent(name, props) {
  const { helpers } = loadInstrumentedClient({ expose: [name], react: vnodeReact() });
  const Comp = helpers && helpers[name];
  assert.equal(typeof Comp, 'function', '摘不到子组件 ' + name);
  return Comp(props);
}

const TK35_LECTURES = [
  { number: 1, key: 'l1', title: '函数极限与连续', chapterId: 'ch1', outputFile: 'l1.html', blockCount: 220 },
  { number: 2, key: 'l2', title: '数列极限', chapterId: '', outputFile: 'l2.html', blockCount: 180 },
  { number: 7, key: 'l7', title: '一元函数微分学的应用(三)', chapterId: 'ch6', outputFile: 'l7.html', blockCount: 90 },
  { number: 9, key: 'l9', title: '定积分的应用', chapterId: 'ch9', outputFile: 'l9.html', blockCount: 120 },
];

function tk35Fixture(chapters) {
  return createPanelFixture({
    lectures: TK35_LECTURES,
    api: {
      async listLectures() {
        return {
          index: { lectures: TK35_LECTURES, chapters },
          recognition: { lectures: TK35_LECTURES, ignored: [], chapters: [] },
        };
      },
    },
  });
}

test('TK-35：章分组由 index.chapters 驱动，标题取宿主值，新增章也出现', async (t) => {
  const fx = tk35Fixture([
    { id: 'ch1', title: '极限与连续（宿主章名）', lectures: [1] },
    { id: 'ch6', title: '源目录新增的第六章', lectures: [7] },
  ]);
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();
  const toc = nodeByName(fx.tree, 'BookTocList');
  assert.ok(toc, '总目录在位');
  const groups = toc.props.chapters;
  assert.deepEqual(
    groups.map((g) => g.id),
    ['ch1', 'ch6', 'ch0'],
    '章序按 index.chapters，未分章兜底组排末尾',
  );
  assert.equal(groups[0].title, '极限与连续（宿主章名）', '章标题优先取宿主值，不用面板硬编码表');
  assert.equal(groups[1].title, '源目录新增的第六章', '索引新增的第六章照样成组（不再被 ch1..ch5 白名单滤掉）');
  assert.deepEqual(
    groups[1].items.map((l) => l.key),
    ['l7'],
    '第六章下挂着那一讲',
  );
  assert.equal(groups[2].title, '未分章', '兜底组标题');
  assert.deepEqual(
    groups[2].items.map((l) => l.key),
    ['l2', 'l9'],
    'chapterId 置空与索引里没有的章都归兜底组，一讲都不丢',
  );
});

test('TK-35：chapterId 置空的讲次仍渲染在总目录里（卡面验收）', async (t) => {
  const fx = tk35Fixture([{ id: 'ch1', title: '极限与连续', lectures: [1] }]);
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();
  const toc = nodeByName(fx.tree, 'BookTocList');
  const tree = renderSubcomponent('BookTocList', toc.props);
  const text = textOf(tree);
  assert.ok(text.indexOf('数列极限') >= 0, 'chapterId 为空的那一讲出现在总目录');
  assert.ok(text.indexOf('定积分的应用') >= 0, '章映射没识别出来的那一讲也出现');
  assert.ok(text.indexOf('未分章') >= 0, '兜底组有标题');
  /* 每一讲都有可点入口（不是只出现在计数里） */
  const rows = walk(tree).filter(
    (n) =>
      n && n.props && typeof n.props.onClick === 'function' && String(n.props.className || '').includes('mlp-lecture'),
  );
  assert.equal(rows.length, TK35_LECTURES.length + 1, '四讲 + 题目汇总页各一个入口');
});

test('TK-35：索引没给章表时退 recognition.chapters，不再硬编码五章', async (t) => {
  const fx = createPanelFixture({
    lectures: TK35_LECTURES,
    api: {
      async listLectures() {
        return {
          index: { lectures: TK35_LECTURES },
          /* 真实 Host 形状（ST-55）：listLectures 的 recognition 只有脱敏元信息（无 lectures 清单）；
           * 完整识别报告由无参 recognizeFolder() 从活动工作区默认目录取，章表在两边同源。 */
          recognition: {
            dir: 'D:/lectures',
            ignored: [],
            chapters: [{ id: 'ch1', title: '识别出的第一章', lectures: [1, 2] }],
            readBytes: 100,
            skipped: 0,
          },
        };
      },
      async recognizeFolder() {
        return {
          dir: 'D:/lectures',
          lectures: TK35_LECTURES,
          ignored: [],
          chapters: [{ id: 'ch1', title: '识别出的第一章', lectures: [1, 2] }],
          readBytes: 100,
          skipped: 0,
        };
      },
    },
  });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();
  const groups = nodeByName(fx.tree, 'BookTocList').props.chapters;
  assert.deepEqual(
    groups.map((g) => g.id),
    ['ch1', 'ch0'],
    '索引缺章表时用识别报告的章表',
  );
  assert.equal(groups[0].title, '识别出的第一章', '标题取识别报告值');
  /* 归组键始终是讲次自己的 chapterId：章表只给章序与章名，不替讲次改章 */
  assert.deepEqual(
    groups[0].items.map((l) => l.key),
    ['l1'],
    'chapterId=ch1 的那一讲归第一章',
  );
  assert.deepEqual(
    groups[1].items.map((l) => l.key),
    ['l2', 'l7', 'l9'],
    'chapterId 为空或不在章表里的都归未分章，一讲不丢',
  );

  /* 面板里不再有硬编码的五章顺序表与章名表 */
  const memo = blockOf('const chapters = useMemo(', 1800);
  assert.doesNotMatch(memo, /\['ch1', 'ch2', 'ch3', 'ch4', 'ch5'\]/, '五章白名单已移除');
  assert.doesNotMatch(memo, /极限与连续/, '章名不再硬编码在面板里');
  assert.match(memo, /indexChapters/, '消费索引章表');
});

/* ─────────────────── TK-89 目录抽取只解析 sidebar 片段（方案乙） ─────────────────── */
/* 裁决取乙：甲路线（build 产 manifest toc）撞 block-manifest.schema.json 根级
 * additionalProperties:false，属冻结契约面，延批次4 再议；本组按卡面明列的退一步路线做——
 * client 按稳定结构标记切出 .mlp-sidebar 片段，只解析该片段取目录，条目数与修复前一致。
 * build.mjs / schema / tk182 零改动。
 *
 * Node 无 DOMParser：用仓库既有依赖 node-html-parser 搭一层最小 DOM 适配（底下是真解析器，
 * 不是在探针里另写一份模型），并记账每次 parseFromString 的输入长度；全局与原型改动在 finally 恢复。
 * 参照实现 extractTocLegacy 复刻修复前算法（整篇解析），条目构造里的净化函数经插桩接缝取真值。 */
function installTocDom() {
  const calls = [];
  const savedParser = Object.getOwnPropertyDescriptor(globalThis, 'DOMParser');
  const proto = HTMLElement.prototype;
  const savedAttrs = Object.getOwnPropertyDescriptor(proto, 'attributes');
  const savedClone = proto.cloneNode;
  const savedNodeValue = Object.getOwnPropertyDescriptor(TextNode.prototype, 'nodeValue');
  /* node-html-parser 的 attributes 是普通对象、克隆叫 clone()、TextNode 用 rawText：
   * 补成 DOM 形状，tocLabelAttrs / sanitizeTocLabel 才走到真实分支而不是空属性表。 */
  proto.cloneNode = function cloneNode(deep) {
    return this.clone(deep !== false);
  };
  Object.defineProperty(proto, 'attributes', {
    configurable: true,
    get() {
      const raw = savedAttrs.get.call(this);
      const list = Object.keys(raw).map((name) => ({
        name,
        value: String(raw[name] == null ? '' : raw[name]),
      }));
      list.item = (i) => list[i] || null;
      return list;
    },
  });
  Object.defineProperty(TextNode.prototype, 'nodeValue', {
    configurable: true,
    get() {
      return this.rawText;
    },
  });
  globalThis.DOMParser = class {
    parseFromString(text, type) {
      calls.push({ length: String(text).length, type });
      return parseHtml(String(text));
    }
  };
  return {
    calls,
    restore() {
      if (savedParser) Object.defineProperty(globalThis, 'DOMParser', savedParser);
      else delete globalThis.DOMParser;
      if (savedAttrs) Object.defineProperty(proto, 'attributes', savedAttrs);
      if (savedClone) proto.cloneNode = savedClone;
      else delete proto.cloneNode;
      if (savedNodeValue) Object.defineProperty(TextNode.prototype, 'nodeValue', savedNodeValue);
      else delete TextNode.prototype.nodeValue;
    },
  };
}

function tocHelpers() {
  const { helpers } = loadInstrumentedClient({ expose: ['extractToc', 'sanitizeTocLabel'] });
  assert.equal(typeof helpers.extractToc, 'function', '插桩取到 extractToc（真接缝仍不含该死键）');
  assert.equal(typeof helpers.sanitizeTocLabel, 'function', '净化函数取真值，参照实现不另抄一份');
  return helpers;
}

function extractTocLegacy(html, K) {
  const empty = { items: [], katexCss: '' };
  const doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
  const aside = doc.querySelector('.mlp-sidebar, .sidebar');
  if (!aside) return empty;
  const items = [];
  aside.querySelectorAll('a[href^="#"]').forEach((a) => {
    const anchor = (a.getAttribute('href') || '').replace(/^#/, '');
    if (!anchor) return;
    const cls = a.getAttribute('class') || '';
    const clone = a.cloneNode(true);
    const badgeNode = clone.querySelector('.mlp-ch-no');
    const badge = badgeNode ? String(badgeNode.textContent || '').trim() : '';
    if (badgeNode) badgeNode.parentNode.removeChild(badgeNode);
    const stripNo = (text) =>
      String(text || '')
        .replace(/^\s*\d{1,2}[.、．](?!\d)\s*/, '')
        .trim();
    items.push({
      anchor,
      level: /\bmlp-toc-l4\b/.test(cls) ? 4 : /\bmlp-toc-l2\b/.test(cls) ? 2 : 1,
      badge: /^\d+$/.test(badge) ? '' : badge,
      labelHtml: stripNo(K.sanitizeTocLabel(clone)),
      plain: stripNo(clone.textContent),
    });
  });
  let css = '';
  doc.querySelectorAll('style').forEach((node) => {
    const text = node.textContent || '';
    if (text.indexOf('.katex') !== -1 && text.indexOf('@font-face') !== -1) css += text + '\n';
  });
  return { items, katexCss: css };
}

/* KaTeX 那一块自带 @font-face；风格包那一块有 .katex 无 @font-face（跳过）；普通样式两者都无 */
const TK89_KATEX =
  '<style>.katex{font-size:1.21em}' +
  '@font-face{font-family:KaTeX_Main;src:url(data:font/woff2;base64,AAAA) format("woff2")}</style>';
const TK89_PACK = '<style>.katex{color:var(--dsw-alias-label-primary)}</style>';
const TK89_PLAIN = '<style>body{margin:0}</style>';
const TK89_LINKS =
  '<div class="mlp-sidebar-label">目录 · Contents</div>' +
  '<a class="mlp-toc-item" href="#s1"><span class="mlp-ch-no ch-no">01</span> 1. 极限与连续</a>' +
  '<a class="mlp-toc-item mlp-toc-l2" href="#s2"><span class="mlp-ch-no ch-no">考</span> 2、导数定义</a>' +
  '<a class="mlp-toc-item mlp-toc-l4" href="#h3">例 1.1 夹逼准则</a>' +
  '<a class="mlp-toc-item" href="#s4">带 <b>加粗</b> 与 &amp; 实体</a>' +
  '<a class="mlp-toc-item" href="">空锚点跳过</a>' +
  '<a class="mlp-toc-item" href="https://example.invalid/x">外链跳过</a>';

function tk89Doc(asideHtml, fillerRepeats) {
  const filler = fillerRepeats ? '<p>' + '正文填充'.repeat(fillerRepeats) + '</p>' : '';
  return (
    '<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>第1讲</title>' +
    TK89_KATEX +
    TK89_PACK +
    TK89_PLAIN +
    '</head><body class="x"><div class="mlp-row">' +
    asideHtml +
    '<main class="mlp-main" id="mlp-main">' +
    filler +
    '</main></div></body></html>'
  );
}

const TK89_CHROME = '<aside class="mlp-sidebar" aria-label="目录">' + TK89_LINKS + '</aside>';
const TK89_SHAPES = {
  chrome原样: tk89Doc('\n    ' + TK89_CHROME + '\n    ', 6000),
  夹具紧凑: tk89Doc('<aside class="mlp-sidebar">' + TK89_LINKS + '</aside>', 0),
  旧模板nav: tk89Doc('<nav class="sidebar">' + TK89_LINKS + '</nav>', 0),
  class多值: tk89Doc('<aside class="foo mlp-sidebar bar" aria-label="目录">' + TK89_LINKS + '</aside>', 0),
  嵌套同名: tk89Doc('<aside class="mlp-sidebar"><aside class="mlp-toc-group">' + TK89_LINKS + '</aside></aside>', 0),
  无目录: tk89Doc('', 0),
  空串: '',
  只有片段: '<aside class="mlp-sidebar">' + TK89_LINKS + '</aside>',
};

test('TK-89：目录抽取只解析 sidebar 片段，不再整篇 DOMParser', () => {
  const K = tocHelpers();
  const dom = installTocDom();
  try {
    const html = TK89_SHAPES.chrome原样;
    dom.calls.length = 0;
    const got = K.extractToc(html);
    assert.ok(got.items.length > 0, '前置：这份文档确有目录条目');
    assert.equal(dom.calls.length, 1, '只解析一次');
    assert.equal(dom.calls[0].type, 'text/html', '解析类型不变');
    /* 解析输入就是那枚 aside 的片段，正文填充再多也不进解析器 */
    assert.ok(
      dom.calls[0].length <= TK89_CHROME.length + 8,
      '解析输入长度 ' + dom.calls[0].length + ' 应不超过 sidebar 片段 ' + TK89_CHROME.length,
    );
    assert.ok(
      dom.calls[0].length < html.length / 10,
      '解析输入 ' + dom.calls[0].length + ' 应远小于全文 ' + html.length,
    );

    /* 参照：修复前把整篇喂进解析器 */
    dom.calls.length = 0;
    extractTocLegacy(html, K);
    assert.equal(dom.calls.length, 1);
    assert.equal(dom.calls[0].length, html.length, '修复前解析输入是整篇文档');
  } finally {
    dom.restore();
  }
});

test('TK-89：目录条目与修复前逐项相同（八种目录形态）', () => {
  const K = tocHelpers();
  const dom = installTocDom();
  try {
    for (const [name, html] of Object.entries(TK89_SHAPES)) {
      const got = K.extractToc(html);
      const want = extractTocLegacy(html, K);
      assert.equal(got.items.length, want.items.length, name + '：目录条目数不变');
      assert.deepEqual(got.items, want.items, name + '：条目逐项相同（锚点/层级/徽标/标签/纯文本）');
      assert.equal(got.katexCss, want.katexCss, name + '：KaTeX 样式逐字相同');
    }
    /* 条目构造的口径抽查：数字徽标与行首序号拆掉，图标徽标与题号保留 */
    const items = K.extractToc(TK89_SHAPES.chrome原样).items;
    assert.deepEqual(
      items.map((i) => i.anchor),
      ['s1', 's2', 'h3', 's4'],
      '空锚点与外链不入目录',
    );
    assert.deepEqual(
      items.map((i) => i.level),
      [1, 2, 4, 1],
      '层级按 mlp-toc-l2/l4 判',
    );
    assert.deepEqual(
      items.map((i) => i.badge),
      ['', '考', '', ''],
      '数字徽标拆掉、图标徽标保留',
    );
    assert.equal(items[0].plain, '极限与连续', '行首「1. 」序号拆掉');
    assert.equal(items[2].plain, '例 1.1 夹逼准则', '「例 1.1」的题号不是序号，不动');
    assert.match(items[3].labelHtml, /<b>加粗<\/b>/, '行内排版标签保留');
    assert.match(items[3].labelHtml, /&amp;/, '实体按白名单重编一次');
  } finally {
    dom.restore();
  }
});

test('TK-89：条目数与片段锚点数一致，正文放大十倍解析输入不变', () => {
  const K = tocHelpers();
  const dom = installTocDom();
  try {
    const small = tk89Doc(TK89_CHROME, 2000);
    const large = tk89Doc(TK89_CHROME, 20000);
    dom.calls.length = 0;
    const a = K.extractToc(small);
    const smallInput = dom.calls[0].length;
    dom.calls.length = 0;
    const b = K.extractToc(large);
    const largeInput = dom.calls[0].length;
    assert.equal(a.items.length, b.items.length, '正文放大不改变目录条目数');
    assert.deepEqual(a.items, b.items, '正文放大不改变条目内容');
    assert.equal(smallInput, largeInput, '解析输入只随目录片段变，不随正文变');
    assert.ok(large.length > small.length * 5, '前置：两份文档体量确有明显差别');
    /* 解析器无关的对照：片段里 href="#…" 的链接数（去掉空锚点）就是条目数 */
    const rawAnchors = (TK89_CHROME.match(/href="#[^"]+"/g) || []).length;
    assert.equal(a.items.length, rawAnchors, '条目数等于片段里的非空锚点链接数');
    assert.equal(a.katexCss, extractTocLegacy(small, K).katexCss, 'KaTeX 样式仍取到（片段外按原文定位）');
    assert.ok(a.katexCss.indexOf('@font-face') !== -1, '取到的是带 @font-face 的那一块');
    assert.equal(a.katexCss.indexOf('--dsw-alias-label-primary'), -1, '风格包那一块仍跳过');
  } finally {
    dom.restore();
  }
});

test('TK-89：切片按稳定结构标记定位，条目构造与净化落点不变（源码结构）', () => {
  const fn = blockOf('function extractToc(html)', 2600);
  assert.match(fn, /sanitizeTocLabel\(/, 'labelHtml 仍经白名单净化（g4-probes TK-145 同款锁定）');
  assert.doesNotMatch(fn, /labelHtml: stripNo\(clone\.innerHTML\)/, '不再原样存 innerHTML');
  assert.match(fn, /tocFragment\(/, '解析输入改由片段切片给出');
  assert.match(fn, /parseFromString\(fragment/, '解析器只吃片段');
  assert.match(fn, /katexStyleText\(/, 'KaTeX 样式按原文定位，不为此解析整篇');
  /* 定位标记覆盖 chrome 的 mlp-sidebar 与归一化前的 sidebar，按同名标签配平找闭标签 */
  const marker = blockOf('const TOC_ASIDE_OPEN', 400);
  assert.match(marker, /mlp-sidebar\|sidebar/, '两种目录类名都认');
  const locator = blockOf('function tocFragment(', 900);
  assert.match(locator, /depth/, '同名标签配平，嵌套不误切');
  assert.match(locator, /TOC_ASIDE_OPEN\.exec/, '按稳定结构标记定位开标签');
  /* 甲路线全不做：build 与冻结契约零改动 */
  assert.equal(SRC.includes('manifest.toc'), false, 'client 不读 manifest toc（甲路线延批次4）');
});
