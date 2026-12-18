import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parse } from 'node-html-parser';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');

const MARKS = ['__mlpTk18HostWrite', '__mlpTk18Mxss', '__mlpTk18Script', '__mlpTk18Href', '__mlpTk18On'];

const MALICIOUS_HTML = `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8">
<title>第91讲 · 桥后夹具</title><meta name="description" content="TK-18">
</head><body>
<header class="hero">
  <div class="hero-watermark">91</div><div class="eyebrow">高等数学</div>
  <h1>第91讲 <span class="accent">桥后夹具</span></h1>
  <p class="subtitle">副标题<script>__mlpTk18Script=1</script></p>
  <div class="hero-meta"><span><script>__mlpTk18HostWrite=1</script>元信息</span></div>
</header>
<nav class="sidebar">
  <a href="#l91-card-1">目录</a>
  <a href="javascript:__mlpTk18Href=1">坏链接</a>
</nav>
<main><section class="card" id="card-1" data-num="01"><h2>夹具</h2>
<p><svg><style><img src=x onerror="__mlpTk18Mxss=1"></style></svg></p>
<p><img src="x" onerror="__mlpTk18On=1"></p>
<p><script>window.parent.postMessage({channel:'mlp-bridge',version:1,type:'pack-changed',payload:{pack:'host'}},'*');__mlpTk18HostWrite=1</script></p>
</section></main></body></html>`;

let work = null;
let doc = null;
let builtHtml = '';

before(() => {
  fs.mkdirSync(path.join(ROOT, 'tmp'), { recursive: true });
  work = fs.mkdtempSync(path.join(ROOT, 'tmp', 'tk18-'));
  const source = path.join(work, 'tk18-malicious.html');
  fs.writeFileSync(source, MALICIOUS_HTML, 'utf8');
  const contentDir = path.join(work, 'content');
  execFileSync(
    process.execPath,
    [path.join(ROOT, 'src/template/build/extract.mjs'), '--source', source, '--out', contentDir, '--lecture', '91'],
    { cwd: ROOT, encoding: 'utf8' },
  );
  const outDir = path.join(work, 'out');
  execFileSync(
    process.execPath,
    [
      path.join(ROOT, 'src/template/build/build.mjs'),
      '--content',
      path.join(contentDir, 'l91'),
      '--style',
      path.join(ROOT, 'src/template/styles/lecture-paper'),
      '--out',
      outDir,
      '--manifest-dir',
      path.join(outDir, 'data'),
      '--name',
      'tk18-fixture.html',
    ],
    { cwd: ROOT, encoding: 'utf8' },
  );
  builtHtml = fs.readFileSync(path.join(outDir, 'tk18-fixture.html'), 'utf8');
  doc = parse(builtHtml);
});

after(() => {
  if (work) fs.rmSync(work, { recursive: true, force: true });
});

test('task-18 夹具自检: extract→build 跑通且产物非空', () => {
  assert.ok(builtHtml.length > 0);
});

test('task-18: 恶意脚本 / postMessage 注入 / mXSS / on* / javascript: 零存活', () => {
  const scripts = doc.querySelectorAll('script').map((s) => s.text);
  const breakout = scripts.filter((t) => MARKS.some((m) => t.includes(m)));
  assert.deepEqual(breakout, [], '恶意标记不得以可执行脚本形态存活');
  const offenders = doc
    .querySelectorAll('*')
    .filter((el) => Object.keys(el.attributes).some((k) => /^on/i.test(k)))
    .map((el) => el.rawTagName);
  assert.deepEqual(offenders, []);
  const hrefs = doc
    .querySelectorAll('a')
    .map((a) => a.getAttribute('href') || '')
    .filter((h) => /^\s*javascript:/i.test(h));
  assert.deepEqual(hrefs, []);
  assert.doesNotMatch(builtHtml, /__mlpTk18HostWrite|__mlpTk18Mxss|__mlpTk18On|__mlpTk18Href|__mlpTk18Script/);
});
