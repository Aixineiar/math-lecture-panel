/* ST-35 / ST-36 回归：全书汇总超预算取数路径 + 汇总失败态状态栏文案。
 *
 * 覆盖：
 *   ST-35（RCA `rca-digest` §2/§7）——`loadDigest` 的 `scale.overBudget` 日志块曾在 `const data`
 *   声明之前读 `data.pagePlan`，全书 15,439,951 B 首片必进该分支，触发 const TDZ，面板显示
 *   「汇总加载失败：Cannot access 'data' before initialization」；本讲约 1 MB 不进块，所以只坏全书。
 *   ST-36——同一失败态下状态栏仍报「汇总 · 未取数」，与正文的「加载失败」自相矛盾。
 *
 * 手法：tk170 夹具跑真实面板组件体（磁盘上的真 client.js），iframe 用假帧记账；不写盘、不读 data/。
 * 红绿：修复前应红（T1 book error 为 TDZ 文案、T2 状态栏「未取数」）；修复 + build:client 后应绿。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPanelFixture, walk, textOf } from './tk170-fixture.mjs';

const LECTURES = [
  { number: 1, key: 'l1', title: '函数极限与连续', chapterId: 'ch1', outputFile: 'l1.html', blockCount: 220 },
  { number: 2, key: 'l2', title: '数列极限', chapterId: 'ch1', outputFile: 'l2.html', blockCount: 180 },
];

/* 全书汇总实测量级（`20-reading-core.js` 校准注释 + tk022 常量）：15,439,951 B / 1785 题 / 2 片。 */
const FULL_BYTES = 15439951;
const FULL_ITEMS = 1785;

function article(i) {
  return (
    `<article class="mlp-example example mlp-digest-item" id="digest-l1-l1-ex-${i}" ` +
    `data-lecture="l1" data-block="l1-ex-${i}" data-anchor="#l1-ex-${i}">` +
    `<span class="mlp-ex-title">例1.${i}</span></article>`
  );
}

/* 首片只带文档头与讲次 section 前段，末片补齐正文与收尾——与 host 分片 RPC 的拼接口径一致。 */
const FIRST_HTML =
  '<!doctype html><html><head><meta charset="UTF-8"></head><body><main id="mlp-main">' +
  '<section class="mlp-digest-lecture" id="digest-lec-l1" data-lecture="l1"><h2>第1讲 函数极限</h2>' +
  article(1) +
  article(2);
const TAIL_HTML = article(3) + article(4) + '</section></main></body></html>';

function panelOf(fx) {
  const node = walk(fx.tree).find(
    (n) => n && n.props && n.props.panel && typeof n.props.panel.openDigestTab === 'function',
  );
  return node ? node.props.panel : null;
}

/* 汇总实例层：DigestLayer vnode，book / lecture:<key> 各一份（与 ux12 同口径）。 */
function digestLayer(fx, instId) {
  return (
    walk(fx.tree).find((n) => n && n.props && n.props.instId === instId && typeof n.props.digest === 'object') || null
  );
}

/* 状态栏文案节点（145 壳里的 `span.mlp-status-text`）。 */
function statusTextOf(fx) {
  const node = walk(fx.tree).find((n) => n && n.props && n.props.className === 'mlp-status-text');
  return node ? textOf(node) : '';
}

test('ST-35 全书超预算首片走分片取全：不踩 TDZ，book 正常上屏', async (t) => {
  const fx = createPanelFixture({ lectures: LECTURES });
  t.after(() => fx.dispose());

  /* 覆盖宿主桩：首片按全书量级返回（chunked / 2 片），续片补齐正文。 */
  fx.api.renderDigest = async (filter) => {
    fx.api.calls.push({ method: 'renderDigest', args: [filter] });
    return {
      mode: 'chunked',
      chunk: 0,
      chunks: 2,
      items: FULL_ITEMS,
      wrongItems: 0,
      lectures: 15,
      chapters: 0,
      totalBytes: FULL_BYTES,
      html: FIRST_HTML,
      nextCursor: 'cursor-2',
    };
  };
  fx.api.renderDigestChunk = async (cursor) => {
    fx.api.calls.push({ method: 'renderDigestChunk', args: [cursor] });
    return { html: TAIL_HTML, done: true, nextCursor: null };
  };

  fx.render();
  await fx.settle(10);
  const panel = panelOf(fx);
  assert.ok(panel, '面板对象可取');
  panel.openDigestTab();
  await fx.settle(10);

  const book = digestLayer(fx, 'book');
  assert.ok(book, 'book 汇总层在位');
  assert.equal(String(book.props.error || ''), '', '超预算分支不得再把取数打成失败');
  assert.equal(book.props.busy, null, '失败态 busy 应收干净');
  assert.equal(Number(book.props.digest && book.props.digest.items), FULL_ITEMS, '题数按首片原样上屏');
  assert.equal(Number(book.props.digest && book.props.digest.chunks), 2, '片数 2');
  assert.ok(
    Number(book.props.digest && book.props.digest.pagePlan && book.props.digest.pagePlan.pages.length) >= 1,
    '分页计划仍在条目上（:573 一次算好，不随日志块移除）',
  );
  assert.ok(String(book.props.src || '').includes('mlp-main'), '整篇拼好后进了 srcdoc');

  const chunkCalls = fx.api.calls.filter((c) => c.method === 'renderDigestChunk');
  assert.ok(chunkCalls.length >= 1, '确实取过续片（不是只拿首片就停）');

  const text = fx.text();
  assert.doesNotMatch(text, /Cannot access 'data' before initialization/, '面板文本不得出现 TDZ 文案');
  assert.doesNotMatch(text, /汇总加载失败/, 'book 成功时侧栏/正文都不该出现失败封面');
  assert.match(statusTextOf(fx), /汇总 · 1785 题 · 2 片/, '成功路径状态栏仍报题数与分片');
});

test('ST-36 汇总失败态：状态栏报「加载失败」而非「未取数」', async (t) => {
  const fx = createPanelFixture({ lectures: LECTURES });
  t.after(() => fx.dispose());

  /* 任何真实失败（host 抛错/RPC 断）都会落到 setError；这里用抛错桩走同一条 catch。 */
  fx.api.renderDigest = async () => {
    throw new Error('宿主汇总构建失败');
  };

  fx.render();
  await fx.settle(10);
  const panel = panelOf(fx);
  assert.ok(panel, '面板对象可取');
  panel.openDigestTab();
  await fx.settle(10);

  const book = digestLayer(fx, 'book');
  assert.ok(book, 'book 汇总层常驻');
  assert.match(String(book.props.error || ''), /宿主汇总构建失败/, '错误已写入实例状态');

  const status = statusTextOf(fx);
  assert.match(status, /汇总 · 加载失败/, '状态栏应如实报失败');
  assert.doesNotMatch(status, /汇总 · 未取数/, '已有 error 时不得再报“未取数”');
});
