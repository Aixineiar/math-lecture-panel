/* TK-56（D-#15）：katex.mjs 渲染入口 maxExpand/maxSize 加固的字节等价断言。
 * 覆盖发现: D-#15。核验卡: REVIEW-VERIFY TK-56。
 * 要点：
 *  1) 15 讲正文同源公式（11883 个，与核验卡一致）在「当前 options」与「当前 options + maxSize:20」
 *     下逐字节相同——上限 20 不改变任何既有公式的渲染产物；
 *  2) 反证灵敏度：maxSize 取到过低值（实测 10 起）必须出现字节差异，断言才会红；
 *  3) 放大防御：\rule{100000em} 在 maxSize:20 下被封顶到 20em（不再无限放大）；
 *  4) maxExpand 固化：递归 \def 在 1000 上限处报「Too many expansions」。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import katex from 'katex';
import { parse, NodeType } from 'node-html-parser';
import { MATH_RE } from '../../src/shared/constants.mjs';

const ROOT = path.resolve(import.meta.dirname, '../..');
const KATEX_SOURCE = path.join(ROOT, 'src/template/build/katex.mjs');

/* 与构建同口径的文本节点扫描：块 content[k='html']、bodyHtml、captionHtml 里的 $...$/$$...$$。 */
function collectFormulas() {
  const lecs = fs
    .readdirSync(path.join(ROOT, 'src/content'))
    .filter((d) => /^l\d+$/.test(d))
    .sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
  const items = [];
  const scanText = (text, lec) => {
    MATH_RE.lastIndex = 0;
    let m;
    while ((m = MATH_RE.exec(text)) !== null) {
      items.push({ lec, latex: m[1] ?? m[2] ?? m[3] ?? m[4], display: m[1] !== undefined || m[2] !== undefined });
    }
  };
  const scanHtml = (html, lec) => {
    const doc = parse(html);
    const walk = (node) => {
      if (node.nodeType === NodeType.TEXT_NODE) scanText(node.text, lec);
      else if (node.nodeType === NodeType.ELEMENT_NODE) for (const ch of node.childNodes) walk(ch);
    };
    for (const ch of doc.childNodes) walk(ch);
  };
  for (const lec of lecs) {
    const c = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/content', lec, 'content.json'), 'utf8'));
    for (const b of c.blocks || []) {
      for (const seg of b.content || []) if (seg.k === 'html') scanHtml(seg.html, lec);
      if (b.bodyHtml) scanHtml(b.bodyHtml, lec);
      if (b.captionHtml) scanHtml(b.captionHtml, lec);
    }
  }
  return items;
}

/* 当前渲染入口的 options 基线（与 katex.mjs 的 renderMath 同值；由下面的源码钉版断言锁住）。 */
const baseOptions = (display) => ({
  displayMode: display,
  throwOnError: true,
  strict: 'ignore',
  trust: false,
  output: 'html',
  maxExpand: 1000,
});

/* 从源码读取实际生效的 maxSize：等同断言必须用「当前 options 里那个值」，
 * 这样把源码上限调低（如 5）时，下面的字节等价断言会同刻变红。 */
const sourceMaxSize = () => {
  const src = fs.readFileSync(KATEX_SOURCE, 'utf8');
  const m = src.match(/katex\.renderToString\([\s\S]*?\);/);
  assert.ok(m, 'katex.mjs 应保留 renderToString 调用');
  const hit = m[0].match(/maxSize:\s*(\d+)\b/);
  assert.ok(hit, 'options 须显式写数值 maxSize');
  return Number(hit[1]);
};

const formulas = collectFormulas();

test('TK-56: 渲染入口显式固化 maxExpand:1000 / maxSize:20，strict/trust 不变', () => {
  const src = fs.readFileSync(KATEX_SOURCE, 'utf8');
  const renderCall = src.match(/katex\.renderToString\([\s\S]*?\);/);
  assert.ok(renderCall, 'katex.mjs 应保留 renderToString 调用');
  assert.match(renderCall[0], /maxExpand:\s*1000\b/, 'options 须显式 maxExpand:1000（固化默认）');
  assert.match(renderCall[0], /maxSize:\s*20\b/, 'options 须显式 maxSize:20（默认 Infinity 是缺口）');
  assert.match(renderCall[0], /strict:\s*'ignore'/, 'strict 保持 ignore（良性告警不引入构建噪声）');
  assert.match(renderCall[0], /trust:\s*false/, 'trust:false 不得改动');
  assert.equal(sourceMaxSize(), 20, '核验卡数值 maxSize 应为 20（≥11 才与现状逐字节相同，20 留余量）');
});

test('TK-56: 11883 个同源公式在 maxSize:20 下与当前 options 逐字节相同', () => {
  assert.equal(formulas.length, 11883, '15 讲正文当前共 11883 个公式（内容增删须同步更新本断言）');
  const configured = sourceMaxSize();
  let diff = 0;
  let errors = 0;
  const samples = [];
  for (const f of formulas) {
    let a;
    let b;
    try {
      a = katex.renderToString(f.latex, baseOptions(f.display));
    } catch {
      errors++;
      continue;
    }
    try {
      b = katex.renderToString(f.latex, { ...baseOptions(f.display), maxSize: configured });
    } catch {
      errors++;
      continue;
    }
    if (a !== b) {
      diff++;
      if (samples.length < 3) samples.push(`${f.lec}: ${f.latex.slice(0, 60)}`);
    }
  }
  assert.equal(errors, 0, '当前 options 下不应有渲染错误');
  assert.equal(diff, 0, `maxSize:${configured} 不得改变既有公式渲染字节；差异样例：${samples.join(' | ')}`);
});

test('TK-56: maxSize 取值过低出现字节差异（断言灵敏度反证）', () => {
  let diff = 0;
  for (const f of formulas) {
    const a = katex.renderToString(f.latex, baseOptions(f.display));
    const b = katex.renderToString(f.latex, { ...baseOptions(f.display), maxSize: 10 });
    if (a !== b) diff++;
  }
  assert.ok(diff >= 1, `maxSize:10 应至少改变一个公式的渲染字节（实测 ${diff} 个），过低即红`);
});

test('TK-56: maxSize:20 封顶 \\rule{100000em}，不再无限放大', () => {
  const html = katex.renderToString('\\rule{100000em}{1em}', { ...baseOptions(false), maxSize: 20 });
  assert.match(html, /border-right-width:20em/, '超限宽度应被封顶到 20em');
  assert.doesNotMatch(html, /border-right-width:100000em/, '不得保留原始超限宽度');
});

test('TK-56: maxExpand:1000 阻止递归 \\def 无限展开', () => {
  assert.throws(
    () => katex.renderToString('\\def\\a{\\a}\\a', baseOptions(false)),
    /Too many expansions/,
    '递归展开应在 maxExpand 上限处报错，而不是无限展开',
  );
});
