/* TK-2（D12→D7-#3）：「关页签后重开同一讲」的行为复现用例，也是 TK-1 的验收依据。
 *
 * 缺陷：closeDoc 撤销了这一讲正文的 Blob URL，而 docBlobCacheRef 里的缓存条目不删；
 * 重开同一讲时 loadLectureDoc 命中缓存，把已撤销的 URL 交给新页签，正文帧空白且无提示。
 * 缓存本身也只增不删（TK-12 并入 TK-1）：一次会话里读过的每一讲都留一份原串与 Blob。
 *
 * 本文件断言三件事（全部走 tk170 可渲染夹具里的真实组件体，不做静态正则）：
 *   ① 开一讲 → 关页签 → 再开同一讲，新页签的 url 能解析出内容（Blob 未被撤销）；
 *   ② 缓存条数不超过具名上限，且被淘汰的条目已经 revokeObjectURL（仍被页签引用的 url 不许撤销）；
 *   ③ 面板卸载后缓存为空。
 *
 * URL 可解析性用 Node 的 fetch(blob:) 实测：有效 URL 返 200 并能读到正文，撤销后 fetch 失败。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createPanelFixture, walk } from './tk170-fixture.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const CONTRACT_REL = 'src/plugin/math-lecture/src/contract/10-panel-contract.js';

/* 夹具不提供 document：bindOutsideDismiss 等 effect 兜底用，给最小空实现（与 ux3/g2 同口径） */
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

/* 夹具的 readLectureFile 对每一讲回同一份 HTML；正文里的这个标记用来证明「url 解析出来的就是正文」 */
const BODY_MARK = 'mlp-sidebar';

const LECTURES = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => ({
  number: n,
  key: 'l' + n,
  title: '第' + n + '讲正文',
  chapterId: 'ch1',
  outputFile: 'l' + n + '.html',
  blockCount: 100 + n,
}));

function panelOf(fx) {
  const node = walk(fx.tree).find((n) => n && n.props && n.props.panel && typeof n.props.panel === 'object');
  assert.ok(node, '节点树上取不到 { panel }：组合层 props 形状变了');
  return node.props.panel;
}

function docByKey(fx, key) {
  return panelOf(fx).docTabsRef.current.find((d) => d.kind === 'lecture' && d.key === key) || null;
}

async function openLecture(fx, key) {
  const panel = panelOf(fx);
  const entry = panel.lectures.find((l) => l.key === key);
  assert.ok(entry, '夹具讲次表里没有 ' + key);
  panel.openLecture(entry);
  await fx.settle();
  const doc = docByKey(fx, key);
  assert.ok(doc, '页签记录不在：' + key);
  return doc;
}

/* URL 可解析性：有效 Blob URL 读得到正文，已撤销的 URL 读不到 */
async function resolves(url) {
  if (!url) return false;
  try {
    const res = await fetch(url);
    if (!res.ok) return false;
    const text = await res.text();
    return text.includes(BODY_MARK);
  } catch {
    return false;
  }
}

/* 上限取自源片的具名常量：断言它与 DOC_FRAME_LIMIT 同处、取值不小于常驻帧上限 3 加余量 */
function blobCacheLimit() {
  const src = fs.readFileSync(path.join(ROOT, CONTRACT_REL), 'utf8');
  const frame = src.match(/const DOC_FRAME_LIMIT = (\d+);/);
  const cache = src.match(/const DOC_BLOB_CACHE_LIMIT = (\d+);/);
  assert.ok(frame, 'DOC_FRAME_LIMIT 仍在 10-panel-contract.js');
  assert.ok(cache, 'Blob 缓存上限须落成具名常量 DOC_BLOB_CACHE_LIMIT（与 DOC_FRAME_LIMIT 同处）');
  const limit = Number(cache[1]);
  assert.ok(limit >= Number(frame[1]) + 1, '缓存上限须不小于常驻帧上限 3 加余量，实得 ' + limit);
  return limit;
}

function trackRevoked(t) {
  const revoked = [];
  const real = URL.revokeObjectURL;
  URL.revokeObjectURL = (url) => {
    revoked.push(url);
    return real.call(URL, url);
  };
  t.after(() => {
    URL.revokeObjectURL = real;
  });
  return revoked;
}

test('TK-2①：开一讲 → 关页签 → 再开同一讲，新页签的 url 能解析出内容', async (t) => {
  const fx = createPanelFixture({ lectures: LECTURES });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();

  const first = await openLecture(fx, 'l1');
  const firstUrl = first.url;
  assert.ok(firstUrl, '首开：页签拿到正文 Blob URL');
  assert.equal(await resolves(firstUrl), true, '首开：url 能解析出正文');

  /* 关页签走生产的 closeDoc（页签栏 × 调的就是它） */
  panelOf(fx).closeDoc(first.id);
  await fx.settle();
  assert.equal(docByKey(fx, 'l1'), null, '关页签后这一讲不在页签栏里');

  const reopened = await openLecture(fx, 'l1');
  assert.ok(reopened.url, '重开：新页签拿到正文 Blob URL');
  assert.equal(await resolves(reopened.url), true, '重开：新页签的 url 必须能解析出正文（Blob 不得被 closeDoc 撤销）');
});

test('TK-2②：缓存条数不超过具名上限，被淘汰的条目已 revokeObjectURL，页签在用的 url 不被撤销', async (t) => {
  const limit = blobCacheLimit();
  const revoked = trackRevoked(t);
  const fx = createPanelFixture({ lectures: LECTURES });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();

  for (const entry of LECTURES) await openLecture(fx, entry.key);

  const panel = panelOf(fx);
  assert.ok(panel.docBlobCacheRef, 'docBlobCacheRef 须挂进 panel（缓存生命周期由它管）');
  const size = panel.docBlobCacheRef.current.size;
  assert.ok(size > 0, '前置：缓存里有条目');
  assert.ok(size <= limit, '缓存条数不得超过上限 ' + limit + '，实得 ' + size);
  assert.ok(revoked.length > 0, '超出上限的条目淘汰时必须 revokeObjectURL');

  /* 淘汰只释放没人用的 URL：仍被页签引用的 url 必须仍可解析 */
  for (const doc of panel.docTabsRef.current) {
    if (!doc.url) continue;
    assert.equal(await resolves(doc.url), true, '页签 ' + doc.id + ' 在用的 url 被淘汰误撤销');
  }
});

test('TK-2③：面板卸载后缓存为空（全部撤销并清空）', async (t) => {
  const fx = createPanelFixture({ lectures: LECTURES });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();
  await openLecture(fx, 'l1');
  await openLecture(fx, 'l2');

  const panel = panelOf(fx);
  assert.ok(panel.docBlobCacheRef.current.size > 0, '前置：缓存里有条目');
  fx.unmount();
  assert.equal(panel.docBlobCacheRef.current.size, 0, '卸载后缓存必须清空');
});
