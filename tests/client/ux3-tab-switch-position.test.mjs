/* UX-3 二轮（真机页签切换路径）：activateDoc 切页签 → 层可见性切换 → 正文 scroll/progress 上报。
 *
 * 上一轮 tests/bridge/ux3-progress-stability.test.mjs 只跑 reading-core 独立页路径；真机页签切换
 * 的恢复走面板侧 `100-reader-state.js` 的激活 effect。本文件把用例打在这条真实路径上：
 *
 *   ① 两讲页签各就绪后，同一讲往返 10 次：激活回切不得再发块级 jump 补跳。
 *      根因：采样按「视口 30% 线以上、文档序最后一块」，激活补跳却走 jumpToBlock（块顶口径），
 *      两套参考线混用 → 恢复后 30% 线落进下一块，往返一次前进一题（4.5→4.6→4.7）。
 *   ② 每页签自己的进度记录（blockId/anchor/scrollRatio）往返前后逐轮不变，不被切走那讲带走。
 *   ③ Blob 缓存键纳入续读定位：旧起始位置（含首开顶部版本）不得服务新续读记录。
 *
 * 手法：tk170 可渲染夹具真跑组件体（真实 activateDoc / 桥 / docPosRef），假帧记账 postMessage；
 * 静态判据读入库 client.js。桥消息面、LS 键表、reading-core 进度段均不改。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createPanelFixture, walk } from './tk170-fixture.mjs';
import { PROBE_CLIENT_PATH } from './client-probe.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const READER_STATE_REL = 'src/plugin/math-lecture/src/panel/100-reader-state.js';

/* 夹具不提供 document：bindOutsideDismiss 等 effect 兜底用，给最小空实现（与 g2/ux11 同口径） */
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

function panelOf(fx) {
  const node = walk(fx.tree).find((n) => n && n.props && n.props.panel && typeof n.props.panel === 'object');
  assert.ok(node, '节点树上取不到 { panel }：组合层 props 形状变了');
  return node.props.panel;
}
function docsOf(fx) {
  return panelOf(fx).docTabsRef.current;
}
function docByKey(fx, key) {
  return docsOf(fx).find((d) => d.kind === 'lecture' && d.key === key) || null;
}
function jumpMessages(fx, docId) {
  return fx.sentTo(docId).filter((m) => m && m.type === 'jump');
}
function posOf(fx, docId) {
  return panelOf(fx).docPosRef.current.get(docId) || null;
}

async function openReady(fx, key) {
  const panel = panelOf(fx);
  const entry = panel.lectures.find((l) => l.key === key);
  assert.ok(entry, '夹具讲次表里没有 ' + key);
  panel.openLecture(entry);
  await fx.settle();
  const doc = docByKey(fx, key);
  assert.ok(doc, '页签记录不在：' + key);
  fx.emit(doc.id, 'ready', {
    pack: 'lecture-paper',
    title: entry.title,
    lectureNumber: entry.number,
    blocks: [
      { id: doc.id + '-b1', anchor: 'a1', type: 'fbox', label: '例1.1' },
      { id: doc.id + '-b2', anchor: 'a2', type: 'fbox', label: '例1.2' },
    ],
    capabilities: ['jump'],
  });
  await fx.settle();
  return doc;
}

test('UX-3 二轮①：往返 10 次，激活回切不发 jump，进度记录逐轮不变', async (t) => {
  const fx = createPanelFixture({ lectures: LECTURES });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();

  const d1 = await openReady(fx, 'l1');
  const d2 = await openReady(fx, 'l2');

  /* l1 上报一次阅读位置：30% 线口径采到的块与比例 */
  fx.emit(d1.id, 'progress', { blockId: 'b1', anchor: 'a1', scrollRatio: 0.31 });
  await fx.settle();
  const posBefore = posOf(fx, d1.id);
  assert.ok(posBefore && posBefore.blockId === 'b1', '前置：l1 进度记录落在 b1');
  const jumpBaseline = jumpMessages(fx, d1.id).length;

  const rounds = [];
  for (let round = 1; round <= 10; round += 1) {
    /* 切走再切回，走生产 activateDoc 路径（与点页签同一入口） */
    panelOf(fx).activateDoc(d2.id);
    await fx.settle();
    panelOf(fx).activateDoc(d1.id);
    await fx.settle();

    const jumps = jumpMessages(fx, d1.id).length;
    const pos = posOf(fx, d1.id);
    rounds.push({
      round,
      jumps,
      blockId: pos && pos.blockId,
      anchor: pos && pos.anchor,
      ratio: pos && pos.scrollRatio,
    });
    assert.equal(jumps, jumpBaseline, `第 ${round} 次回切 l1 不得再发 jump 补跳（块顶口径）`);
    assert.deepEqual(pos, posBefore, `第 ${round} 次回切 l1 进度记录必须与离开时一致`);
  }

  assert.equal(new Set(rounds.map((r) => r.jumps)).size, 1, '10 轮 jump 条数恒定（无激活补跳）');
  assert.equal(new Set(rounds.map((r) => r.blockId)).size, 1, '10 轮 30% 线所在块恒定');
  assert.equal(rounds[0].blockId, 'b1', '仍停在采样时的那一块，不前进也不后退');
});

test('UX-3 二轮②：Blob 缓存键纳入续读定位（源码结构判据）', () => {
  const src = fs.readFileSync(path.join(ROOT, READER_STATE_REL), 'utf8');
  /* 缓存键除 key/pack/theme/指纹外，必须带续读定位身份：块、锚点、比例、参考线任一不同，
   * 不得命中上一份起始位置烤死在 Blob 里的旧 URL。 */
  const head = Math.min(src.indexOf('const startKey'), src.indexOf('const blobKey'));
  assert.ok(head >= 0, '缓存键表达式在位');
  const expr = src.slice(head, head + 600);
  assert.match(expr, /start/, '缓存键纳入 start/position 身份');
  assert.match(expr, /blockId|anchor|ratio|line/, '起始位置字段进键（块/锚点/比例/线）');
  /* 缓存条目留存 start 身份，便于比对与失效 */
  /* TK-1 后写入侧先取局部别名再 set（`const cache = docBlobCacheRef.current;` → `cache.set(...)`） */
  assert.match(src, /docBlobCacheRef\.current/, '缓存 ref 在位');
  assert.match(src, /cache\.set\(blobKey, \{ html, url, start \}\)/, '缓存条目存 start');
});

test('UX-3 二轮③：面板激活补跳 effect 已移除（不再按 docActive 变化做块级补跳）', () => {
  const src = fs.readFileSync(PROBE_CLIENT_PATH, 'utf8');
  /* 上一轮兜底：每次 docActive 变化就 jumpToBlock(..., { instant: true })。
   * 修复后这条激活补跳整条下线；保活由 iframe 自身承担，位置丢失只能走显式偏差检测。 */
  assert.doesNotMatch(src, /prevDocRef/, '激活补跳的 prevDocRef 登记已移除');
  const activationJump = src.match(/useCallback\([\s\S]{0,400}docActive[\s\S]{0,400}jumpToBlock/);
  assert.ok(!activationJump, '不存在「docActive 变化即 jumpToBlock」的激活补跳 effect');
});
