/* UX-11 回归：侧栏目录层级归页签所有（切回某页签，侧栏回到离开时那一层）
 *
 * 用户实测：第 2 讲页签停在讲内目录；切到第 1 讲页签后侧栏变成总目录；再切回第 2 讲，
 * 侧栏仍是总目录，回不到讲内目录。根因：navLevel 只有一份全局值并落 LS，activateDoc
 * 切页签时不换层级，判别式被上一个页签的全局层级污染。
 *
 * 四条判据（与修复口径一一对应）：
 *   ① A 讲停讲内目录、B 讲停总目录，A→B→A 往返后 A 仍是讲内目录；
 *   ② 同一讲两个页签各存层级，互不影响（记录级隔离）；
 *   ③ docTabs 落盘带每页签 level，按落盘重建面板后各回各的层；
 *   ④ backToCatalog / openDigestTab 只改活动页签，不动别的页签层级。
 *
 * 手法：tk170 可渲染夹具真跑组件体；断言行为（侧栏面 / 活动镜像 / 落盘 JSON），不只断言源码。
 * 按钮定位按 title/组件名，不用纯文本匹配「查询」（工具条有两颗查询钮）。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createPanelFixture, walk, textOf } from './tk170-fixture.mjs';

const DOC_TABS = 'mlp.panel.doc-tabs';
const LS_LEVEL = 'mlp.panel.level';

/* 夹具不提供 document：bindOutsideDismiss 等 effect 兜底用，给一个最小空实现（与 g2 同口径） */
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

const LECTURES = [
  { number: 1, key: 'l1', title: '函数极限与连续', chapterId: 'ch1', outputFile: 'l1.html', blockCount: 3 },
  { number: 2, key: 'l2', title: '数列极限', chapterId: 'ch1', outputFile: 'l2.html', blockCount: 3 },
];

/* ── 树上取法（本文件自带一份，不改既有夹具） ── */
function nodeByName(tree, name) {
  return walk(tree).find((n) => n && typeof n.type === 'function' && n.type.name === name) || null;
}
function panelOf(fx) {
  const node = walk(fx.tree).find((n) => n && n.props && n.props.panel && typeof n.props.panel === 'object');
  assert.ok(node, '节点树上取不到 { panel }：组合层 props 形状变了');
  return node.props.panel;
}
function docsOf(fx) {
  return panelOf(fx).docTabsRef.current;
}
function levelOf(fx) {
  return panelOf(fx).navLevel;
}
/* 侧栏当前铺的是哪一面：讲内目录 vs 书面级总目录 */
function paneOf(fx) {
  if (nodeByName(fx.tree, 'LectureTocList')) return 'lecture';
  if (nodeByName(fx.tree, 'BookTocList')) return 'book';
  return 'other';
}
/* 讲内目录首行标题（LectureTocList 的 title prop）；总目录首行写死「总目录」 */
function sidebarHead(fx) {
  const lecture = nodeByName(fx.tree, 'LectureTocList');
  if (lecture) return String(lecture.props.title || '');
  const book = nodeByName(fx.tree, 'BookTocList');
  if (book) return '总目录';
  return '';
}
function clickNode(node) {
  assert.ok(node && typeof node.props.onClick === 'function', '要点的节点不可点');
  node.props.onClick({ stopPropagation() {}, preventDefault() {}, target: {} });
}
async function openFromBook(fx, key) {
  const panel = panelOf(fx);
  const entry = panel.lectures.find((l) => l.key === key);
  assert.ok(entry, '夹具讲次表里没有 ' + key);
  /* 直接走生产派发面 openLecture（与总目录行 onOpen 同一条路）：讲内目录面下总目录行
   * 不在树上，不必侧栏切回 book 再开下一讲。 */
  panel.openLecture(entry);
  await fx.settle();
}
async function clickTab(fx, label) {
  const btn = fx.tabButton(label);
  assert.ok(btn, '正文页签按钮不在：' + label);
  clickNode(btn);
  await fx.settle();
}
function docByKey(fx, key) {
  return docsOf(fx).find((d) => d.kind === 'lecture' && d.key === key) || null;
}
function docById(fx, id) {
  return docsOf(fx).find((d) => d.id === id) || null;
}

test('UX-11 ①：A 讲讲内目录、B 讲总目录，往返切换后 A 仍是讲内目录', async (t) => {
  const fx = createPanelFixture({ lectures: LECTURES });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();

  /* 打开 l1：drill 进讲内目录 */
  await openFromBook(fx, 'l1');
  assert.equal(levelOf(fx), 'lecture', 'l1 打开后活动层级＝lecture');
  assert.equal(paneOf(fx), 'lecture', '侧栏铺讲内目录');
  assert.equal(sidebarHead(fx), '函数极限与连续', '讲内目录首行标题＝讲名');

  /* 打开 l2，再回总目录：l2 停 book，l1 记录仍 lecture */
  await openFromBook(fx, 'l2');
  panelOf(fx).backToCatalog();
  await fx.settle();
  assert.equal(levelOf(fx), 'book', 'l2 回到总目录');
  assert.equal(docByKey(fx, 'l1').navLevel, 'lecture', 'l1 记录层级未被 l2 污染');
  assert.equal(docByKey(fx, 'l2').navLevel, 'book', 'l2 记录层级＝book');

  /* 切回 l1：恢复 l1 离开时的讲内目录 */
  await clickTab(fx, '函数极限与连续');
  assert.equal(levelOf(fx), 'lecture', '切回 l1 活动层级＝lecture');
  assert.equal(paneOf(fx), 'lecture', 'l1 侧栏回到讲内目录');
  assert.equal(sidebarHead(fx), '函数极限与连续', '讲内目录首行标题仍是讲名');

  /* 再切到 l2：l2 仍是总目录，互不串味 */
  await clickTab(fx, '数列极限');
  assert.equal(levelOf(fx), 'book', '切回 l2 活动层级＝book');
  assert.equal(paneOf(fx), 'book', 'l2 侧栏仍是总目录');
  assert.equal(docByKey(fx, 'l1').navLevel, 'lecture', 'l1 记录层级保持 lecture');
});

test('UX-11 ②：同一讲两个页签各存层级，切换互不影响', async (t) => {
  const fx = createPanelFixture({ lectures: LECTURES });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();
  await openFromBook(fx, 'l1');

  const first = docByKey(fx, 'l1');
  assert.ok(first, 'l1 页签在');
  /* 手工补一个同讲次的第二个页签：模拟「同一讲两个页签」，各自带层级 */
  const second = { ...first, id: 'doc-dup-l1', navLevel: 'lecture' };
  first.navLevel = 'book';
  const panel = panelOf(fx);
  panel.setDocTabs(panel.docTabsRef.current.concat([second]));
  await fx.settle();

  /* 活动第二个（lecture）：第一个记录不动 */
  panel.activateDoc(second.id);
  await fx.settle();
  assert.equal(levelOf(fx), 'lecture', '第二个页签活动层级＝lecture');
  assert.equal(docById(fx, first.id).navLevel, 'book', '第一个页签记录层级不被带走');

  /* 切回第一个（book）：第二个记录不动 */
  panel.activateDoc(first.id);
  await fx.settle();
  assert.equal(levelOf(fx), 'book', '第一个页签活动层级＝book');
  assert.equal(docById(fx, second.id).navLevel, 'lecture', '第二个页签记录层级不被带走');
});

test('UX-11 ③：docTabs 落盘带每页签 level，按落盘重建后各回各的层', async (t) => {
  const fx = createPanelFixture({ lectures: LECTURES });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();

  await openFromBook(fx, 'l1');
  await openFromBook(fx, 'l2');
  panelOf(fx).backToCatalog();
  await fx.settle();

  /* 落盘片段：l1 lecture、l2 book */
  const raw = fx.storage.getItem(DOC_TABS);
  assert.ok(raw, 'docTabs 已落盘');
  const saved = JSON.parse(raw);
  assert.equal(saved.tabs.length, 2, '两个讲次页签都写盘');
  const byKey = Object.fromEntries(saved.tabs.map((tab) => [tab.key, tab]));
  assert.equal(byKey.l1.level, 'lecture', '落盘里 l1.level＝lecture');
  assert.equal(byKey.l2.level, 'book', '落盘里 l2.level＝book');
  /* LS.level 仍是「上次活动层级」兜底值，键名未改未删 */
  assert.equal(fx.storage.getItem(LS_LEVEL), 'book', 'LS.level 兜底值＝活动页签层级');

  /* 按同一份存储重建面板：层级各自保持 */
  const dump = fx.storage.dump();
  fx.dispose();
  const fx2 = createPanelFixture({ lectures: LECTURES, storage: dump });
  t.after(() => fx2.dispose());
  fx2.render();
  await fx2.settle();

  const d1 = docByKey(fx2, 'l1');
  const d2 = docByKey(fx2, 'l2');
  assert.ok(d1 && d2, '重建后两个讲次页签都恢复');
  assert.equal(d1.navLevel, 'lecture', '重建后 l1 层级＝lecture');
  assert.equal(d2.navLevel, 'book', '重建后 l2 层级＝book');
  /* 活动页签是 l2（落盘 active）：镜像与之一致 */
  assert.equal(levelOf(fx2), 'book', '重建后活动镜像＝活动页签层级 book');

  /* 切到 l1：恢复讲内目录，而不是统一回到默认 book */
  await clickTab(fx2, '函数极限与连续');
  assert.equal(levelOf(fx2), 'lecture', '重建后切回 l1 仍是讲内目录');
  assert.equal(paneOf(fx2), 'lecture', '重建后 l1 侧栏铺讲内目录');
});

test('UX-11 ④：backToCatalog / openDigestTab 只改活动页签层级', async (t) => {
  const fx = createPanelFixture({ lectures: LECTURES });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();

  await openFromBook(fx, 'l1');
  await openFromBook(fx, 'l2');
  await clickTab(fx, '函数极限与连续');

  /* backToCatalog 只把活动的 l1 置 book；l2 仍 lecture */
  panelOf(fx).backToCatalog();
  await fx.settle();
  assert.equal(docByKey(fx, 'l1').navLevel, 'book', 'backToCatalog 改活动页签 l1＝book');
  assert.equal(docByKey(fx, 'l2').navLevel, 'lecture', 'backToCatalog 不动 l2，仍 lecture');

  /* openDigestTab：汇总页签自己 lecture；l1 记录保持 book */
  panelOf(fx).openDigestTab();
  await fx.settle();
  const digest = docsOf(fx).find((d) => d.kind === 'digest');
  assert.ok(digest, '题目汇总页签已打开');
  assert.equal(digest.navLevel, 'lecture', '汇总页签层级＝lecture');
  assert.equal(docByKey(fx, 'l1').navLevel, 'book', 'openDigestTab 不动 l1，仍 book');
  assert.equal(docByKey(fx, 'l2').navLevel, 'lecture', 'openDigestTab 不动 l2，仍 lecture');

  /* 切回 l1：层级是 l1 自己的 book，没被汇总页签的 lecture 带走 */
  await clickTab(fx, '函数极限与连续');
  assert.equal(levelOf(fx), 'book', '切回 l1 活动层级＝book（l1 自己的记录）');
  assert.equal(paneOf(fx), 'book', 'l1 侧栏是总目录');
});
