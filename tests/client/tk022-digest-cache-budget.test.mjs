/* 覆盖 TK-22（D9-#5）：loadDigest 客户端 digest 缓存改字节预算 + 淘汰。
 * 核验卡 REVIEW-VERIFY TK-22：缓存按字节预算淘汰；超预算条目不驻留；与 host 侧口径统一。
 * 口径：默认预算 32 MiB（CONVENTIONS §5，与 host TK-25 统一）；FIFO 淘汰最旧，命中刷新队尾。
 *
 * 另覆盖 2026-12-01 审查 · TK-30（fe-perf-08 复现测试，覆盖发现 D9-#2，P1，性能强制项）：
 * 汇总文档重建成本预算。核验卡：REVIEW-VERIFY TK-30；修法卡：REVIEW-TASKS TK-30（前置给 TK-31）。
 * 缺陷：汇总页每次筛选切换都把整串文档重拼一遍（digestDocument 4 次整串注入，实测 15,439,951 B /
 * 338,480 节点），而 tk022 只测缓存预算与淘汰，重建成本与规模没有任何断言兜底。
 *
 * 预算接缝契约（TK-31 落地；本文件按此断言）：
 *   __mlpTest（或工厂级同名函数）digestScaleBudget({ bytes, items })
 *     bytes：本次汇总文档字节数（必填）；items：题目数（可选）
 *     返回 { bytes, estNodes, nodeBudget, overBudget, pages }
 *       estNodes：按本仓库实测口径估算的 DOM 节点数（15,439,951 B ≈ 338,480 节点，约 45.6 B/节点）
 *       nodeBudget：单页节点预算上限（正整数）
 *       overBudget：estNodes > nodeBudget
 *       pages：按预算切出的页数（≥1；overBudget 时必须 > 1，供汇总层强制分页/虚拟滚动） */
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadClientModule } from './client-fixture.mjs';
import { clientSource, loadInstrumentedClient } from './client-probe.mjs';

test('默认字节预算为 32 MiB，与 host 侧口径统一', async () => {
  const { helpers } = await loadClientModule();
  assert.equal(helpers.DIGEST_CACHE_BUDGET, 32 * 1024 * 1024);
});

test('超预算 FIFO 淘汰最旧条目，驻留总体积在上限内', async () => {
  const { helpers } = await loadClientModule();
  const cache = new Map();
  const budget = 1000;
  cache.set('a', { html: 'x'.repeat(600) });
  helpers.evictDigestCache(cache, budget);
  assert.equal(cache.size, 1);
  cache.set('b', { html: 'y'.repeat(600) });
  helpers.evictDigestCache(cache, budget);
  assert.equal(cache.has('a'), false, '最旧条目 a 应被淘汰');
  assert.equal(cache.has('b'), true);
  let total = 0;
  for (const entry of cache.values()) total += helpers.digestEntryBytes(entry);
  assert.ok(total <= budget, `驻留 ${total} 不应超预算 ${budget}`);
});

test('条目字节数以本地组装 HTML 的 UTF-8 长度为准；html 缺失才回退声明 bytes', async () => {
  const { helpers } = await loadClientModule();
  assert.equal(helpers.utf8ByteLength('abc'), 3);
  assert.equal(helpers.digestEntryBytes({ html: 'abcd' }), 4);
  assert.equal(helpers.digestEntryBytes({ html: 'abcd', bytes: 42 }), 4, 'html 存在时以 HTML 长度为准');
  assert.equal(helpers.digestEntryBytes({ bytes: 42 }), 42, 'html 缺失时声明 bytes 兜底');
});

test('三条目累计超预算：只留队尾最新条目', async () => {
  const { helpers } = await loadClientModule();
  const cache = new Map();
  const budget = 500;
  cache.set('a', { html: '1'.repeat(300) });
  cache.set('b', { html: '2'.repeat(300) });
  cache.set('c', { html: '3'.repeat(300) });
  helpers.evictDigestCache(cache, budget);
  assert.deepEqual([...cache.keys()], ['c']);
});

/* ─────────── TK-30：汇总文档重建成本预算（性能强制） ─────────── */

/* 造一份形状接近真实汇总页的文档：<html>/<head>/</head>/<body>，正文按题块重复到约 1 MB */
function makeDigestHtml(blocks = 3000) {
  const item =
    '<section class="q" data-lecture="l3"><div class="q-head"><span class="q-no">3.12</span>' +
    '<span class="q-diff">中等</span></div><div class="q-body">设函数 f(x) 在区间 [a,b] 上连续，求极限。</div></section>';
  return (
    '<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>题目汇总</title>' +
    '<style>:root{--mlp-fg:#111}</style></head><body><div class="wrap">' +
    item.repeat(blocks) +
    '</div></body></html>'
  );
}

let cachedHelpers = null;

/* digestDocument / digestScaleBudget 都在工厂闭包里：插桩暴露后直接调用（见 client-probe.mjs） */
async function digestHelpers() {
  if (cachedHelpers) return cachedHelpers;
  const src = clientSource();
  let probed = null;
  try {
    const expose = ['digestDocument'];
    if (/\bdigestScaleBudget\b/.test(src)) expose.push('digestScaleBudget');
    probed = loadInstrumentedClient({ expose }).helpers;
  } catch (err) {
    probed = null; /* 插桩取不到（例如定义在组件体内）时退回 __mlpTest 既有面 */
  }
  const { helpers } = await loadClientModule();
  cachedHelpers = Object.assign({}, helpers, probed || {});
  return cachedHelpers;
}

/* 统计一次调用里对「大字符串」做的整串替换次数：digestDocument 的重建成本就花在这几遍拷贝上。
 * 只统计长度 > 4096 的 this，避免把断言/内部小串替换算进来；同步统计，用完立刻还原。 */
function countWholeStringPasses(fn) {
  const origReplace = String.prototype.replace;
  const origReplaceAll = String.prototype.replaceAll;
  let passes = 0;
  const big = (self) => typeof self === 'string' && self.length > 4096;
  String.prototype.replace = function patchedReplace(...args) {
    if (big(this)) passes += 1;
    return origReplace.apply(this, args);
  };
  String.prototype.replaceAll = function patchedReplaceAll(...args) {
    if (big(this)) passes += 1;
    return origReplaceAll.apply(this, args);
  };
  let out;
  try {
    out = fn();
  } finally {
    String.prototype.replace = origReplace;
    String.prototype.replaceAll = origReplaceAll;
  }
  return { out, passes };
}

const countOf = (text, needle) => text.split(needle).length - 1;

test('TK-30 同一 html 两次 digestDocument 返回长度一致、注入标记各一份', async () => {
  const { digestDocument } = await digestHelpers();
  assert.equal(typeof digestDocument, 'function', '需要 digestDocument（工厂级纯函数，插桩暴露）');

  const html = makeDigestHtml();
  const first = digestDocument(html, 'host', 'dark');
  const second = digestDocument(html, 'host', 'dark');
  assert.equal(second.length, first.length, '同一输入的两次重建必须等长（无累积状态）');
  assert.equal(second, first, '同一输入的两次重建必须逐字相同');

  assert.equal(countOf(first, '<style data-mlp-embed="1">'), 1, '嵌入样式注入一份');
  assert.equal(countOf(first, '<script data-mlp-digest="1">'), 1, '首帧主题封条注入一份');
  const htmlTag = first.match(/<html\b[^>]*>/i);
  assert.ok(htmlTag, '输出保留 <html> 开标签');
  assert.equal(countOf(htmlTag[0], 'data-mlp-embedded="1"'), 1, '嵌入标记写一份');
  assert.match(htmlTag[0], /data-mlp-pack="host"/, '<html> 上写面板风格');
  assert.match(htmlTag[0], /data-mlp-theme="dark"/, '<html> 上写面板明暗');
  assert.equal(countOf(html, 'data-mlp-embedded'), 0, '输入本身不带面板标记');
});

test('TK-30 重建成本预算：单次 digestDocument 的整串注入不超过 2 遍', async () => {
  const { digestDocument } = await digestHelpers();
  const html = makeDigestHtml();
  const bytes = Buffer.byteLength(html, 'utf8');

  const { out, passes } = countWholeStringPasses(() => digestDocument(html, 'host', 'dark'));
  assert.ok(out.length > 0, '重建有输出');
  assert.ok(
    passes <= 2,
    'digestDocument 对 ' +
      bytes +
      ' 字节文档做了 ' +
      passes +
      ' 遍整串注入（现状 4 遍：嵌入标记/嵌入样式/' +
      '<html> 属性/首帧封条各一遍）。TK-31 目标合为 1 遍，门禁允许 2 遍（嵌入与汇总两段各合一次）',
  );

  /* 已注入过的文档再走一遍：只剩属性改写，不允许重新叠一遍注入 */
  const again = countWholeStringPasses(() => digestDocument(out, 'host', 'dark'));
  assert.ok(again.passes <= 2, '二次消费已注入文档也不超过 2 遍整串处理，实得 ' + again.passes);
  assert.equal(again.out.length, out.length, '幂等：长度不变');
  assert.equal(countOf(again.out, '<script data-mlp-digest="1">'), 1, '封条不重复注入');
  assert.equal(countOf(again.out, '<style data-mlp-embed="1">'), 1, '嵌入样式不重复注入');
});

test('TK-30 换明暗只改属性与封条，不重拼正文', async () => {
  const { digestDocument } = await digestHelpers();
  const html = makeDigestHtml(200);
  const dark = digestDocument(html, 'host', 'dark');
  const light = digestDocument(html, 'host', 'light');
  /* 把根标签与首帧封条抹成占位符后，两份输出应逐字相同：换主题只动这两处 */
  const strip = (doc) =>
    doc.replace(/<html\b[^>]*>/i, '<html>').replace(/<script data-mlp-digest="1">[\s\S]*?<\/script>/, '<seal/>');
  assert.equal(strip(light), strip(dark), '换明暗只改根属性与封条，正文与嵌入样式原样不动');
  assert.match(light.match(/<html\b[^>]*>/i)[0], /data-mlp-theme="light"/);
  assert.equal(countOf(light, '<style data-mlp-embed="1">'), 1, '嵌入样式仍只有一份');
});

test('TK-30 节点规模预算纯函数：不变量与实测口径 calibration', async () => {
  const { digestScaleBudget } = await digestHelpers();
  assert.ok(
    typeof digestScaleBudget === 'function',
    '需要 digestScaleBudget({ bytes, items }) 纯函数接缝（预算接缝契约见本文件头，供 TK-31 落地分页/虚拟滚动判据）',
  );

  /* 全量汇总实测：15,439,951 B / 338,480 节点 / 6,808 公式（REVIEW-REPORT D9-#2） */
  const FULL_BYTES = 15439951;
  const FULL_NODES = 338480;

  const small = digestScaleBudget({ bytes: 100000 });
  const full = digestScaleBudget({ bytes: FULL_BYTES });
  for (const [label, plan] of [
    ['小文档', small],
    ['全量', full],
  ]) {
    assert.equal(plan.bytes, label === '全量' ? FULL_BYTES : 100000, label + '：回显输入字节数');
    assert.equal(typeof plan.estNodes, 'number', label + '：estNodes 是数值');
    assert.ok(plan.estNodes >= 0, label + '：estNodes 非负');
    assert.equal(typeof plan.nodeBudget, 'number', label + '：nodeBudget 是数值');
    assert.ok(plan.nodeBudget > 0, label + '：单页节点预算为正');
    assert.equal(typeof plan.overBudget, 'boolean', label + '：overBudget 是布尔');
    assert.ok(Number.isInteger(plan.pages) && plan.pages >= 1, label + '：pages 是 ≥1 的整数');
    assert.equal(plan.overBudget, plan.estNodes > plan.nodeBudget, label + '：overBudget 与 estNodes/nodeBudget 自洽');
  }

  /* 单调：文档越大，估算节点与页数都不减少 */
  const mid = digestScaleBudget({ bytes: 3000000 });
  assert.ok(mid.estNodes >= small.estNodes && full.estNodes >= mid.estNodes, 'estNodes 随字节数单调不减');
  assert.ok(mid.pages >= small.pages && full.pages >= mid.pages, 'pages 随字节数单调不减');

  /* 实测口径：全量汇总（338k 节点）必须判超预算并给出多页；小文档单页放得下 */
  assert.equal(full.overBudget, true, '全量汇总 15.4 MB / 338k 节点必须判超预算');
  assert.ok(full.pages > 1, '超预算时 pages 必须 > 1（汇总层据此分页/虚拟滚动）');
  assert.equal(small.overBudget, false, '10 万字节的小汇总不该被判超预算');
  assert.equal(small.pages, 1);
  const drift = Math.abs(full.estNodes - FULL_NODES) / FULL_NODES;
  assert.ok(
    drift <= 0.25,
    'estNodes 应与实测口径（' +
      FULL_NODES +
      ' 节点）对齐，实得 ' +
      full.estNodes +
      '，偏差 ' +
      (drift * 100).toFixed(1) +
      '%（允许 25%）',
  );

  /* 题目数也参与预算：给同一字节数加上题目数不应让估算变小 */
  const withItems = digestScaleBudget({ bytes: FULL_BYTES, items: 1200 });
  assert.ok(withItems.estNodes >= full.estNodes, '题目数参与估算时 estNodes 不减');
});
