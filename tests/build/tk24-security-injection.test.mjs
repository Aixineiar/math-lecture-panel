/* TK-24（D8-#2 复现测试，安全强制）：恶意原件注入回归夹具。
 * 覆盖发现: D8-#2（be-func-23，内容管线无消毒）。核验卡: REVIEW-VERIFY TK-24（对应修复 TK-25）。
 * 验收口径: 五标记（onerror 属性 / hero-meta script / subtitle script / toc script / javascript: href）
 *   经 extract→build 后产物零存活；mlpMeta 标题含 </script> 不得 breakout。
 * 夹具纪律: 恶意原件运行时写入 tmp/ 下临时目录，跑完即删；绝不写 src/content/ 与真实 out/。
 * 断言按「可执行形态零存活」判定（解析产物 DOM：on* 属性 / script 元素 / javascript: href），
 *   与 TK-25 的两种修法（槽位走 serializeClean 删除，或转义为惰性文本）都兼容。
 * 当前预期红（管线未消毒）；TK-25 落地后转绿。 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parse } from 'node-html-parser';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');

/* 恶意原件：五处注入各带唯一标记；<title> 用实体写入 </script><script>…，
 * node-html-parser 的 .text 会解码实体，extract 剥前缀后标题即含字面 </script>。 */
const MALICIOUS_HTML = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>第90讲 · 注入夹具&lt;/script&gt;&lt;script&gt;window.__mlpTk24Meta=1&lt;/script&gt;标题</title>
<meta name="description" content="TK-24 安全夹具">
</head>
<body>
<header class="hero">
  <div class="hero-watermark">90</div>
  <div class="eyebrow">高等数学</div>
  <h1>第90讲 <span class="accent">注入夹具</span></h1>
  <p class="subtitle">副标题<script>window.__mlpTk24Subtitle=1</script></p>
  <div class="hero-meta"><span><script>window.__mlpTk24Hero=1</script>元信息</span></div>
</header>
<nav class="sidebar">
  <a href="#l90-card-1">正常目录</a>
  <a href="javascript:window.__mlpTk24Href=1">恶意链接</a>
  <a href="#l90-card-1"><script>window.__mlpTk24Toc=1</script>恶意目录</a>
</nav>
<main>
  <section class="card" id="card-1" data-num="01">
    <h2>极限计算</h2>
    <p>夹带事件处理器：<img src="x" onerror="window.__mlpTk24Onerror=1" alt="夹具图"></p>
    <div class="example" id="ex-1-1">
      <div class="example-head"><span class="ex-title">例1.1</span></div>
      <div class="example-body"><div>求 $\\lim_{x\\to 0}\\frac{\\sin x}{x}$。</div></div>
      <details class="answer" id="ans-1-1"><summary>解析</summary><div class="answer-body"><p>答案为 $1$。</p></div></details>
    </div>
  </section>
</main>
</body>
</html>
`;

let work = null;
let builtHtml = '';
let doc = null;
let contentJson = null;

function scriptTexts() {
  return doc.querySelectorAll('script').map((s) => s.text);
}

before(() => {
  fs.mkdirSync(path.join(ROOT, 'tmp'), { recursive: true });
  work = fs.mkdtempSync(path.join(ROOT, 'tmp', 'tk24-'));
  const source = path.join(work, 'tk24-malicious.html');
  fs.writeFileSync(source, MALICIOUS_HTML, 'utf8');

  /* extract → tmp/content/l90/content.json（不触碰 src/content）。 */
  const contentDir = path.join(work, 'content');
  execFileSync(
    process.execPath,
    [path.join(ROOT, 'src/template/build/extract.mjs'), '--source', source, '--out', contentDir, '--lecture', '90'],
    { cwd: ROOT, encoding: 'utf8' },
  );
  contentJson = JSON.parse(fs.readFileSync(path.join(contentDir, 'l90', 'content.json'), 'utf8'));

  /* build → tmp/out/tk24-fixture.html（不触碰真实 out/；--name 避开标题非法文件名字符）。 */
  const outDir = path.join(work, 'out');
  execFileSync(
    process.execPath,
    [
      path.join(ROOT, 'src/template/build/build.mjs'),
      '--content',
      path.join(contentDir, 'l90'),
      '--style',
      path.join(ROOT, 'src/template/styles/lecture-paper'),
      '--out',
      outDir,
      '--manifest-dir',
      path.join(outDir, 'data'),
      '--name',
      'tk24-fixture.html',
    ],
    { cwd: ROOT, encoding: 'utf8' },
  );
  builtHtml = fs.readFileSync(path.join(outDir, 'tk24-fixture.html'), 'utf8');
  doc = parse(builtHtml);

  /* 诊断输出（非断言）：中间态与产物的标记存活情况，供 evidence 留档。 */
  const markers = [
    '__mlpTk24Onerror',
    '__mlpTk24Hero',
    '__mlpTk24Subtitle',
    '__mlpTk24Toc',
    '__mlpTk24Href',
    '__mlpTk24Meta',
  ];
  console.log(
    '[TK-24 诊断]',
    JSON.stringify({
      contentJsonSurvival: Object.fromEntries(markers.map((m) => [m, JSON.stringify(contentJson).includes(m)])),
      builtHtmlSurvival: Object.fromEntries(markers.map((m) => [m, builtHtml.includes(m)])),
      title: contentJson.lecture.title,
    }),
  );
});

after(() => {
  if (work) fs.rmSync(work, { recursive: true, force: true });
});

test('TK-24 夹具自检: extract→build 全链路跑通且产物非空', () => {
  assert.ok(builtHtml.length > 0, 'build 产物应非空');
  assert.equal(contentJson.lecture.key, 'l90');
  assert.ok(contentJson.lecture.title.includes('</script>'), '夹具标题应含字面 </script>（mlpMeta breakout 前提）');
  assert.ok(doc.querySelectorAll('script').length > 0, '产物应含脚本块（reading-core/bridge/mlpMeta）');
});

test('TK-24 标记1: onerror 事件属性经 extract→build 零存活', () => {
  const offenders = doc
    .querySelectorAll('*')
    .filter((el) => Object.keys(el.attributes).some((k) => /^on/i.test(k)))
    .map((el) => `<${el.rawTagName}>`);
  assert.deepEqual(
    offenders,
    [],
    '产物不得保留任何 on* 事件处理器属性（serializeClean 属性原样透传，extract.mjs:61；renderFragment 同，katex.mjs:132-134）',
  );
});

test('TK-24 标记2: hero-meta 槽位 script 经 extract→build 零存活', () => {
  const hits = scriptTexts().filter((t) => t.includes('__mlpTk24Hero'));
  assert.equal(
    hits.length,
    0,
    'hero.meta 取 innerHTML 未转义拼入 HERO_META 槽位（extract.mjs:430 / build.mjs:213），script 不得以可执行形态存活',
  );
});

test('TK-24 标记3: subtitle 槽位 script 经 extract→build 零存活', () => {
  const hits = scriptTexts().filter((t) => t.includes('__mlpTk24Subtitle'));
  assert.equal(
    hits.length,
    0,
    'hero.subtitle 取 innerHTML 原样填充 SUBTITLE 槽位（extract.mjs:429 / build.mjs:234），script 不得以可执行形态存活',
  );
});

test('TK-24 标记4: toc 槽位 script 经 extract→build 零存活', () => {
  const hits = scriptTexts().filter((t) => t.includes('__mlpTk24Toc'));
  assert.equal(
    hits.length,
    0,
    'toc.html 取 innerHTML 原样拼入 TOC 槽位（extract.mjs:437 / build.mjs:209-210），script 不得以可执行形态存活',
  );
});

test('TK-24 标记5: javascript: href 经 extract→build 零存活', () => {
  const hits = doc
    .querySelectorAll('a')
    .filter((a) => /^\s*javascript:/i.test(a.getAttribute('href') || ''))
    .map((a) => a.getAttribute('href'));
  assert.deepEqual(hits, [], 'toc href 仅经 esc() 转义引号尖括号，javascript: 协议原样保留（build.mjs:210），不得存活');
});

test('TK-24 mlpMeta: 标题含 </script> 不 breakout 元数据脚本块', () => {
  /* 排除 __MLP__ 元数据脚本自身：修复后标题里的标记会作为 JSON 字符串值合法地留在该脚本内，
   * breakout 指的是被 </script> 提前闭合后另生的可执行脚本块。 */
  const breakout = scriptTexts().filter((t) => t.includes('__mlpTk24Meta') && !t.includes('window.__MLP__='));
  assert.equal(
    breakout.length,
    0,
    'mlpMeta 经 JSON.stringify 注入 <script>（build.mjs:222），标题里的 </script> 提前闭合脚本块并注入可执行脚本',
  );
  const metaScript = scriptTexts().find((t) => t.includes('window.__MLP__='));
  assert.ok(metaScript, '产物应含 window.__MLP__ 元数据脚本');
  const json = metaScript.slice(metaScript.indexOf('=') + 1).replace(/;\s*$/, '');
  const meta = JSON.parse(json);
  assert.equal(meta.title, contentJson.lecture.title, 'mlpMeta.title 应逐字回读（< 须以 \\u003c 输出）');
});
