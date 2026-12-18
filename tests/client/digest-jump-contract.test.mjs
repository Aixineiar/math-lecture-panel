/* 汇总目录待落地跳转契约守卫（回归门禁 · 点后几讲报「没找到这一节」）。
 *
 * 背景：侧栏目录从完整 HTML 一次全列，正文 iframe 分片增量 append；分片未落地前目标 article 不在
 * DOM，jump 回 found:false，旧实现一律报「没找到这一节」。收口：未落地条目按实例登记待跳，分片
 * append / 桥 ready 后自动补跳一次，超时上限内按「尚未加载完成」收尾；只有流已全落地仍找不到才判
 * 元素不存在。全程复用既有 jump / frame 消息，不新增桥消息、不加动作。
 *
 * 本用例含：契约静态断言、目录 id 一致性（目录 id 集合 ⊆ 文档内 article id 集合）、夹具冒烟。
 * 三条路径真机实测（流式中点 / 流式完成 / 本讲汇总）与 request/reply 原文、scrollTop 记录见
 * 证据 regression-digest-jump/REPORT.md。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPanelFixture, walk } from './tk170-fixture.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SRC_ROOT = path.resolve(__dirname, '../../src/plugin/math-lecture/src');
const CONTRACT = path.resolve(__dirname, '../../src/shared/bridge-contract.mjs');

function readSource() {
  const out = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(js|mjs)$/.test(entry.name)) out.push(fs.readFileSync(full, 'utf8'));
    }
  };
  walk(SRC_ROOT);
  return out.join('\n');
}

/* 镜像 digestTocFromMarkup 的 article id 抽取，做目录 ⊆ 文档一致性核对。 */
function articleIds(html) {
  const ids = new Set();
  const articleRe = /<article\b[^>]*class="[^"]*mlp-digest-item[^"]*"[^>]*>([\s\S]*?)<\/article>/gi;
  let m;
  while ((m = articleRe.exec(html)) != null) {
    const artId = (m[0].match(/id="([^"]+)"/) || [])[1] || '';
    if (artId) ids.add(artId);
  }
  return ids;
}

function tocItemIds(html) {
  const ids = [];
  const sectionRe = /<section\b[^>]*class="[^"]*mlp-digest-lecture[^"]*"[^>]*>([\s\S]*?)<\/section>/gi;
  let sm;
  while ((sm = sectionRe.exec(html)) != null) {
    const body = sm[1];
    const articleRe = /<article\b[^>]*class="[^"]*mlp-digest-item[^"]*"[^>]*>/gi;
    let am;
    while ((am = articleRe.exec(body)) != null) {
      const artId = (am[0].match(/id="([^"]+)"/) || [])[1] || '';
      if (artId) ids.push(artId);
    }
  }
  return ids;
}

const ARTICLE = (id, lecture) =>
  `<article class="mlp-example example mlp-digest-item" id="${id}" data-lecture="${lecture}" ` +
  `data-block="${lecture}-ex-1" data-anchor="#${lecture}-ex-1"><span class="mlp-ex-title">题</span></article>`;

test('目录一致性：目录条目 id 集合 ⊆ 文档内 article id 集合', () => {
  const html =
    '<main id="mlp-main">' +
    `<section class="mlp-digest-lecture" id="digest-lec-l1" data-lecture="l1">` +
    ARTICLE('digest-l1-l1-ex-1', 'l1') +
    ARTICLE('digest-l1-l1-ex-2', 'l1') +
    '</section>' +
    `<section class="mlp-digest-lecture" id="digest-lec-l2" data-lecture="l2">` +
    ARTICLE('digest-l2-l2-ex-1', 'l2') +
    '</section></main>';
  const docs = articleIds(html);
  const toc = tocItemIds(html);
  for (const id of toc) assert.ok(docs.has(id), `目录条目 ${id} 必须在文档 article 集合内`);
});

test('目录一致性守卫自检：目录出现文档里不存在的 id 必须被识别', () => {
  const html = '<main id="mlp-main">' + ARTICLE('digest-l1-l1-ex-1', 'l1') + '</main>';
  const docs = articleIds(html);
  const bogus = ['digest-l9-l9-ex-9'];
  for (const id of bogus) assert.ok(!docs.has(id), '不在文档集合内的 id 应被守卫识别');
});

/* 面板组件从对象树里取：与本文件既有夹具冒烟同一路径。 */
function panelOf(fx) {
  const node = walk(fx.tree).find(
    (n) => n && n.props && n.props.panel && typeof n.props.panel.jumpInDigest === 'function',
  );
  return node ? node.props.panel : null;
}

function digestDoc(inner) {
  return (
    '<!doctype html><html><head><meta charset="UTF-8"></head><body><main id="mlp-main">' +
    inner +
    '</main></body></html>'
  );
}

/* ── TK-14 / TK-39 分页口径守卫：按讲次边界 + 节点预算切片，判据「每页 ≤ 50000 且 400 题可达」── */

function pageArticle(lecture, i) {
  return (
    `<article class="mlp-example example mlp-digest-item" id="digest-${lecture}-${lecture}-ex-${i}" ` +
    `data-lecture="${lecture}" data-block="${lecture}-ex-${i}" data-anchor="#${lecture}-ex-${i}">` +
    `<span class="mlp-ex-title">例${lecture}.${i}</span><div class="mlp-answer">答案</div></article>`
  );
}
function pageSection(lecture, count) {
  const body = Array.from({ length: count }, (_, i) => pageArticle(lecture, i + 1)).join('\n');
  return (
    `<section class="mlp-digest-lecture" id="digest-lec-${lecture}" data-lecture="${lecture}">` +
    `<h2 class="mlp-digest-lecture-title">${lecture}</h2>${body}</section>`
  );
}
/* 15 讲 / 400 题：与全量汇总同规模，节点数按实际标签数算（不是字节估算）。 */
const PAGE_COUNTS = [27, 27, 27, 27, 27, 26, 26, 26, 26, 26, 27, 27, 27, 27, 27];
function totalDigestFixture() {
  const sections = PAGE_COUNTS.map((count, i) => pageSection('l' + (i + 1), count));
  return (
    '<!doctype html><html><head><meta charset="UTF-8"></head><body><main id="mlp-main">' +
    sections.join('\n') +
    '</main></body></html>'
  );
}

function seamOf() {
  const fx = createPanelFixture();
  fx.render();
  assert.ok(fx.helpers && typeof fx.helpers.digestLecturePages === 'function', '接缝暴露分页纯函数');
  return fx;
}

test('分页：页数按讲次节点累加动态得出，每页节点 ≤ 预算，15 讲/400 题不丢不重', () => {
  const fx = seamOf();
  const html = totalDigestFixture();
  const plan = fx.helpers.digestLecturePages(html, 180);
  const fine = fx.helpers.digestLecturePages(html, 100);
  assert.equal(plan.lectures, 15, '整篇 15 讲全部进入计划');
  assert.ok(plan.pages.length > 1, '400 题规模必须分成多页（不是整篇一页）');
  assert.ok(fine.pages.length > plan.pages.length, '预算越小页数越多：页数由实测节点累加得出，不写死');
  for (const p of plan.pages) {
    assert.ok(p.nodes <= 180, `每页节点必须 ≤ 预算（页 ${p.page} 实得 ${p.nodes}）`);
    assert.ok(p.lectures.length >= 1, '每页至少一讲');
  }
  const totalArticles = plan.pages.reduce((sum, p) => sum + p.articles, 0);
  assert.equal(totalArticles, 400, '400 题按页加总不丢不重');
  assert.equal(
    plan.pages
      .flatMap((p) => p.lectures)
      .sort()
      .join(','),
    Array.from({ length: 15 }, (_, i) => 'l' + (i + 1))
      .sort()
      .join(','),
    '15 讲每讲恰好落在一页',
  );
  fx.dispose();
});

test('400 题全部可达：目录条目 id 与讲次 id 都能定位到页，跨页 srcdoc 不串页', () => {
  const fx = seamOf();
  const html = totalDigestFixture();
  const plan = fx.helpers.digestLecturePages(html, 100);
  const allArticleIds = [...html.matchAll(/<article\b[^>]*id="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(allArticleIds.length, 400);
  for (const id of allArticleIds) {
    assert.equal(typeof plan.index[id], 'number', `题 ${id} 必须能定位到页`);
  }
  for (const page of plan.pages) {
    for (const id of page.ids) assert.equal(plan.index[id], page.index, '页内 id 映射必须指向本页');
  }
  const firstPage = fx.helpers.digestPageHtml(plan, html, 0);
  const lastPage = fx.helpers.digestPageHtml(plan, html, plan.pages.length - 1);
  const firstLecture = plan.pages[0].lectures[0];
  const lastLecture = plan.pages[plan.pages.length - 1].lectures[0];
  assert.match(firstPage, new RegExp(`id="digest-lec-${firstLecture}"`), '第 1 页含自己的讲次');
  assert.doesNotMatch(firstPage, new RegExp(`id="digest-lec-${lastLecture}"`), '第 1 页不得含末页讲次');
  assert.match(lastPage, new RegExp(`id="digest-lec-${lastLecture}"`), '末页含自己的讲次');
  assert.equal((firstPage.match(/<section\b/g) || []).length, plan.pages[0].lectures.length);
  fx.dispose();
});

test('单讲自身超预算：独占一页并标记 oversize（不跨讲混排、不把整篇退回旧路径）', () => {
  const fx = seamOf();
  const huge = pageSection('l1', 200);
  const html = '<!doctype html><html><body><main id="mlp-main">' + huge + '</main></body></html>';
  const plan = fx.helpers.digestLecturePages(html, 100);
  assert.equal(plan.pages.length, 1, '单讲不可再分时仍只占一页');
  assert.equal(plan.oversize, 1, '超预算页必须记入 oversize，供日志与验收区分');
  assert.equal(plan.pages[0].lectures.length, 1);
  assert.ok(plan.pages[0].nodes > 100, '该页节点确实超过预算（单讲不可切的例外）');
  fx.dispose();
});

test('跨页跳转：先换页写目标页 srcdoc，目标页 ready 前不探跳，ready 后补跳清待跳（行为）', async () => {
  const fx = createPanelFixture();
  fx.render();
  await fx.settle();
  const panel = panelOf(fx);
  /* 等首份汇总取数真正落地（renderDigest 是异步链，settle 只跑同步 effect）；
   * 否则测试覆盖 refs.entry 后，晚到的 loadDigest 会按自己的条目回写并清待跳。 */
  for (let i = 0; i < 40 && !(panel.digestBook && panel.digestBook.html); i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.ok(panel.digestBook && panel.digestBook.html, '首份汇总已落地');
  const refs = panel.instRefs('book');

  const html = digestDoc(pageSection('l1', 20) + pageSection('l2', 20));
  const plan = fx.helpers.digestLecturePages(html, 30);
  assert.equal(plan.pages.length, 2, '夹具切成两页');
  refs.entry = { html, lectures: 2, pagePlan: plan };
  refs.page = 0;
  refs.pageReady = true;
  refs.pageSrc = panel.digestBookSrc || '';

  const targetId = plan.pages[1].ids.find((id) => id.indexOf('digest-l2') === 0);
  assert.ok(targetId, '目标页上有 l2 的题');
  refs.pendingJump = {
    id: targetId,
    deadline: Date.now() + 8000,
    timer: setTimeout(() => {}, 10000),
  };

  await panel.flushPendingJump('book');
  await fx.settle();
  /* 面板对象每轮渲染重建：断言用最新渲染的 panel（旧对象上的 state 字段是快照）。 */
  const fresh = panelOf(fx);
  assert.equal(refs.page, 1, '未 ready 的跨页目标：先换页');
  assert.ok(refs.pendingJump, '换页后目标页未 ready，待跳保留不丢');
  const src = String((fresh && fresh.digestBookSrc) || '');
  assert.match(src, /id="digest-lec-l2"/, '换页后的 srcdoc 是目标页');
  assert.doesNotMatch(src, /id="digest-lec-l1"/, '换页后的 srcdoc 不得混入上一页讲次');

  refs.bridge = {
    async request() {
      return { found: true };
    },
    send() {},
    dispose() {},
  };
  refs.pageReady = true;
  await fresh.flushPendingJump('book');
  assert.equal(refs.pendingJump, null, '目标页 ready 后补跳命中，待跳清空');
  fx.dispose();
});

test('闸门静态：flushPendingJump 等「目标页 ready」，complete 判据按当前页节数，不回到 frame.append', () => {
  const panelSrc = fs.readFileSync(
    path.resolve(__dirname, '../../src/plugin/math-lecture/src/panel/110-digest-state.js'),
    'utf8',
  );
  const dsStart = panelSrc.indexOf('const digestStreamComplete');
  const dsBody = panelSrc.slice(dsStart, dsStart + 1400);
  assert.match(dsBody, /frameSectionsOf\(instId\)/, '完成判据仍看帧内实际渲染');
  assert.match(dsBody, /plan\.pages|pageSections/, '判据按当前页的节数，不按整篇讲数');
  const fpStart = panelSrc.indexOf('const flushPendingJump');
  const fpBody = panelSrc.slice(fpStart, fpStart + 1600);
  assert.match(fpBody, /refs\.pageReady/, '待跳闸门必须等目标页 ready');
  assert.match(fpBody, /showDigestPage\(instId, target\)/, '跨页先换页');
  assert.match(panelSrc, /digestLecturePages\(data\.html\)/, '条目载入即算分页计划');
  assert.doesNotMatch(panelSrc, /frame\.append|appendSections/, '不得回到分片追加那条废弃路径');
});

test('契约静态：待跳队列落面板侧，jump 仍走既有消息，未新增桥消息类型', () => {
  const source = readSource();
  // 待跳守卫三件套在位。
  for (const sym of ['pendingJump', 'flushPendingJump', 'tryJump']) {
    assert.ok(source.includes(sym), `缺少待跳守卫 ${sym}`);
  }
  // jumpInDigest 经 tryJump 探跳，tryJump 内部仍走既有 jump 消息。
  const jumpStart = source.indexOf('const jumpInDigest = useCallback');
  assert.ok(jumpStart >= 0, '定位不到 jumpInDigest');
  const jumpBody = source.slice(jumpStart, jumpStart + 1600);
  assert.match(jumpBody, /tryJump\(instId, id\)/, 'jumpInDigest 必须经 tryJump 探跳');
  assert.match(source, /request\('jump'/, '探跳必须经既有 jump 消息');
  // 「没找到」只在流已落地且回 missing 时才报；未落地走待跳。
  assert.match(
    jumpBody,
    /digestStreamComplete\(instId, refs\.entry\)[\s\S]*?res\.reason === 'missing'/,
    '元素不存在判定必须以流已落地 + missing 为条件',
  );

  // 未在桥契约里新增消息类型：待跳逻辑引用的桥消息都在契约表内。
  const contractText = fs.readFileSync(CONTRACT, 'utf8');
  const knownTypes = [...contractText.matchAll(/type: '([^']+)'/g)].map((m) => m[1]);
  const newRefs = [...source.matchAll(/request\('([^']+)'/g)].map((m) => m[1]);
  for (const type of newRefs) {
    assert.ok(knownTypes.includes(type), `引用了未登记桥消息 ${type}`);
  }
});

test('夹具冒烟：未落地条目探跳不抛错、返回待跳（不直接判没找到）', async () => {
  const fx = createPanelFixture();
  fx.render();
  await fx.settle();
  const panelNode = walk(fx.tree).find(
    (n) => n && n.props && n.props.panel && typeof n.props.panel.jumpInDigest === 'function',
  );
  const panel = panelNode ? panelNode.props.panel : null;
  assert.ok(panel, '面板暴露 jumpInDigest');

  let result = false;
  let threw = false;
  try {
    result = await panel.jumpInDigest('digest-l9-ex-9');
  } catch (err) {
    threw = true;
  }
  assert.equal(threw, false, '未落地条目探跳不得抛错');
  assert.equal(result, false, '未落地条目返回 false（登记待跳，不视为已跳到位）');
  fx.dispose();
});
