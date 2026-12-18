/* ST-31 + ST-32（W16 fix-styles-print，D44；W14-AUD-#1/#2）：
 *
 * ST-31（P1）dual.css 的 @media print 令牌覆盖（--mlp-bg/--mlp-ink 等）只有包前缀
 * (0,1,1)，而暗色令牌块经 compose 展开成 html[data-mlp-pack="P"]:is(主题) 与
 * html[data-mlp-pack="P"] > body:is(主题)（0,2,1），暗色 + 打印时暗色块按特异性压过
 * 打印覆盖 → 深底浅字。断言：dual.css 里「打印 + 暗色」（html 主题属性 / body
 * data-ds-dark-theme 两种形态）--mlp-bg 取浅色、--mlp-ink 取深色、对比 ≥ 4.5:1。
 * 这是行为级断言（解析级联胜出者），不只断言分节序。
 *
 * ST-32（P3）：双风格打印残留 #mlp-pack-toggle。断言：base.css 的 @media print 隐藏
 * 清单含 #mlp-pack-toggle，且 dual.css 两包段都带上；屏幕态 `body.mlp-dual
 * #mlp-pack-toggle` 仍为 inline-flex（打印隐藏不能把屏幕按钮藏掉）。
 *
 * 变异证明：把 compose-css.mjs 的打印 :root 提权分支删掉（回退到只发包前缀），本文件
 * 的 ST-31 用例即判红（暗色块胜出：深底浅字）；隐藏清单删掉 #mlp-pack-toggle，ST-32
 * 用例即判红。红绿记录见 03-deliverables/fix-styles-print-RESULTS.md。
 *
 * D-80 二次返工（真实 Edge Ctrl+P）：st-31 首轮只盯 :root 令牌胜出者，但 base.css 里
 * 例卡/卡片用 `background: var(--mlp-surface-raise)` 这类**不透明 surface 族令牌**，
 * 打印块只回落了 bg/surface；lecture-paper 打印块又漏了 surface-raise（host 恰好补了），
 * 暗色+讲义风打印时整卡仍是暗色 #242118。以下用例把「双风格暗色打印的 surface 族令牌
 * 全部为浅色」「base+pack 所有不透明 surface 背景令牌都必须被打印块回落」「单风格
 * 打印块也回落 surface-raise」锁住，防同类令牌漏网。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const STYLES = path.join(ROOT, 'src/template/styles');
const PACKS = ['lecture-paper', 'host'];

const read = (rel) =>
  fs.readFileSync(path.join(STYLES, rel), 'utf8').replace(/\[([a-zA-Z_:][^\]=\s]*)='([^']*)'\]/g, '[$1="$2"]');

const DARK_IS = ':is([data-mlp-theme="dark"], [data-theme="dark"], [data-ds-dark-theme])';

/* ── 最小 CSS 解析（规则 + at 块链 + 文档序）── */
function maskComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
}

function splitSelectors(head) {
  const out = [];
  let buf = '';
  let depth = 0;
  let quote = null;
  for (let i = 0; i < head.length; i += 1) {
    const ch = head[i];
    if (quote) {
      buf += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      buf += ch;
      continue;
    }
    if (ch === '(') {
      depth += 1;
      buf += ch;
      continue;
    }
    if (ch === ')') {
      depth -= 1;
      buf += ch;
      continue;
    }
    if (ch === ',' && depth === 0) {
      out.push(buf);
      buf = '';
      continue;
    }
    buf += ch;
  }
  if (buf.trim()) out.push(buf);
  return out.map((s) => s.trim().replace(/\s+/g, ' ')).filter(Boolean);
}

const lineOf = (src, offset) => src.slice(0, offset).split('\n').length;

function parseSheet(src) {
  const text = maskComments(src);
  const root = { head: '(root)', decls: [], children: [], path: [] };
  const stack = [root];
  let buf = '';
  let quote = null;
  let paren = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') {
        buf += text[i + 1] || '';
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      buf += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      buf += ch;
      continue;
    }
    if (ch === '(') {
      paren += 1;
      buf += ch;
      continue;
    }
    if (ch === ')') {
      paren -= 1;
      buf += ch;
      continue;
    }
    if (paren > 0) {
      buf += ch;
      continue;
    }
    if (ch === ';') {
      const t = buf.trim();
      const top = stack[stack.length - 1];
      if (t && top !== root) {
        const idx = t.indexOf(':');
        if (idx > 0)
          top.decls.push([
            t.slice(0, idx).trim(),
            t
              .slice(idx + 1)
              .trim()
              .replace(/\s+/g, ' '),
          ]);
      }
      buf = '';
      continue;
    }
    if (ch === '{') {
      const top = stack[stack.length - 1];
      const node = {
        head: buf.trim().replace(/\s+/g, ' '),
        decls: [],
        children: [],
        path: [...top.path, { head: buf.trim().replace(/\s+/g, ' ') }],
        start: i,
      };
      top.children.push(node);
      stack.push(node);
      buf = '';
      continue;
    }
    if (ch === '}') {
      const t = buf.trim();
      const node = stack[stack.length - 1];
      if (t && node !== root) {
        const idx = t.indexOf(':');
        if (idx > 0)
          node.decls.push([
            t.slice(0, idx).trim(),
            t
              .slice(idx + 1)
              .trim()
              .replace(/\s+/g, ' '),
          ]);
      }
      if (stack.length > 1) stack.pop();
      buf = '';
      continue;
    }
    buf += ch;
  }

  const styleRules = [];
  const walk = (nodes) => {
    for (const n of nodes) {
      if (n.head.startsWith('@')) {
        walk(n.children);
      } else {
        styleRules.push({
          head: n.head,
          decls: n.decls,
          order: styleRules.length,
          line: lineOf(src, n.start),
          atHeads: n.path.slice(0, -1).map((p) => p.head),
        });
      }
    }
  };
  walk(root.children);
  return { src, styleRules };
}

/* print-only：至少套在一层 @media print 里；空 atHeads（普通规则）不算。 */
const inPrintOnly = (rule) => rule.atHeads.length > 0 && rule.atHeads.every((h) => /^@media print\b/.test(h));

/* ── 特异性（:where 计 0，:is 取参数最大值；!important 另算在胜出比较里）── */
function cmpSpec(p, q) {
  return p[0] - q[0] || p[1] - q[1] || p[2] - q[2];
}

function expandIs(sel) {
  return sel
    .replace(/:where\((?:[^()]|\([^()]*\))*\)/g, '')
    .replace(/:(?:is|not|has|matches)\((?:[^()]|\([^()]*\))*\)/g, (whole) => {
      const inner = whole.slice(whole.indexOf('(') + 1, -1);
      let best = '';
      let bestSpec = [-1, -1, -1];
      for (const arg of inner.split(',')) {
        const t = arg.trim();
        if (!t) continue;
        const sp = specificity(t);
        if (cmpSpec(sp, bestSpec) > 0) {
          best = t;
          bestSpec = sp;
        }
      }
      return best;
    });
}

function specificity(sel) {
  const s = expandIs(sel);
  const ids = (s.match(/#[\w-]+/g) || []).length;
  const classes = (s.match(/\.[\w-]+/g) || []).length;
  const attrs = (s.match(/\[[^\]]*\]/g) || []).length;
  const pseudoEls = (s.match(/::[\w-]+/g) || []).length;
  const pseudos = (s.match(/(?<!:):[\w-]+/g) || []).length;
  const stripped = s.replace(/\[[^\]]*\]/g, ' ').replace(/::?[\w-]+/g, ' ');
  const els = (stripped.match(/(?:^|[\s>+~,()])[a-zA-Z][\w-]*/g) || []).length;
  return [ids, classes + attrs + pseudos, els + pseudoEls];
}

/* ── 选择器归类：只认根属性作用域下的 4 族形态（dual.css 里令牌规则的形态）── */
function themeOfSuffix(suffix) {
  const s = suffix.trim();
  if (!s) return null;
  if (s === DARK_IS) return 'any';
  if (s === '[data-mlp-theme="dark"]') return 'mlp';
  if (s === '[data-theme="dark"]') return 'theme';
  if (s === '[data-ds-dark-theme]') return 'ds';
  return undefined;
}

function classify(sel, pack) {
  const m = /^html\[data-mlp-pack="([^"]+)"\](.*)$/.exec(sel);
  if (!m || m[1] !== pack) return null;
  const rest = m[2].trim();
  if (!rest) return { target: 'html', theme: null };
  if (rest.startsWith('> body')) {
    const theme = themeOfSuffix(rest.slice('> body'.length));
    return theme === undefined ? null : { target: 'body', theme };
  }
  const theme = themeOfSuffix(rest);
  return theme === undefined ? null : { target: 'html', theme };
}

function matches(cls, target, themeAttrs) {
  if (!cls || cls.target !== target) return false;
  if (!cls.theme) return true;
  if (cls.theme === 'any') {
    return (
      themeAttrs['data-mlp-theme'] === 'dark' ||
      themeAttrs['data-theme'] === 'dark' ||
      themeAttrs['data-ds-dark-theme'] !== undefined
    );
  }
  const attrName = { mlp: 'data-mlp-theme', theme: 'data-theme', ds: 'data-ds-dark-theme' }[cls.theme];
  return themeAttrs[attrName] !== undefined;
}

/* 在「打印 + 给定根主题属性」场景下取某令牌的胜出声明。
 * themeAttrs 是目标元素自带的属性表（html 或 body）；!important 打印隐藏规则与本断言
 * 无关（这里只比 --mlp-* 令牌声明，不涉及 display）。 */
function resolveToken(sheet, pack, token, target, attrs) {
  let best = null;
  for (const r of sheet.styleRules) {
    if (!inPrintOnly(r)) continue;
    for (const sel of splitSelectors(r.head)) {
      const cls = classify(sel, pack);
      if (!matches(cls, target, attrs)) continue;
      for (const [p, v] of r.decls) {
        if (p !== token) continue;
        const spec = specificity(sel);
        if (!best || cmpSpec(spec, best.spec) > 0 || (cmpSpec(spec, best.spec) === 0 && r.order > best.order)) {
          best = { val: v, spec, order: r.order, line: r.line, sel };
        }
      }
    }
  }
  return best;
}

function colorOf(value) {
  let v = String(value || '').trim();
  for (let guard = 0; guard < 4; guard += 1) {
    const m = /^var\(\s*[^,()]+,\s*([\s\S]+)\)$/.exec(v);
    if (!m) break;
    v = m[1].trim();
  }
  const hex = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.exec(v);
  if (hex) {
    const h =
      hex[1].length === 3
        ? hex[1]
            .split('')
            .map((c) => c + c)
            .join('')
        : hex[1];
    return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16) };
  }
  const rgb = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/.exec(v);
  if (rgb) return { r: Number(rgb[1]), g: Number(rgb[2]), b: Number(rgb[3]) };
  return null;
}

function luminance(c) {
  const f = (v) => {
    const x = v / 255;
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
}

const fmt = (c) => `rgb(${c.r}, ${c.g}, ${c.b})`;

/* ── ST-31：dual.css 打印 + 暗色的令牌胜出者 ── */

const dualSheet = () => parseSheet(read('generated/dual.css'));

test('ST-31：dual.css 打印+暗色（html 主题属性）时 --mlp-bg 浅、--mlp-ink 深', () => {
  const sheet = dualSheet();
  const problems = [];
  for (const pack of PACKS) {
    const attrs = { 'data-mlp-pack': pack, 'data-mlp-theme': 'dark' };
    const bg = resolveToken(sheet, pack, '--mlp-bg', 'html', attrs);
    const ink = resolveToken(sheet, pack, '--mlp-ink', 'html', attrs);
    if (!bg || !ink) {
      problems.push(`${pack}: 未找到 --mlp-bg/--mlp-ink 候选`);
      continue;
    }
    const bgColor = colorOf(bg.val);
    const inkColor = colorOf(ink.val);
    if (!bgColor || !inkColor) {
      problems.push(`${pack}: 令牌值不可静态解析 bg=${bg.val} ink=${ink.val}`);
      continue;
    }
    const lb = luminance(bgColor);
    const li = luminance(inkColor);
    const ratio = (Math.max(lb, li) + 0.05) / (Math.min(lb, li) + 0.05);
    if (lb <= 0.5) problems.push(`${pack}: 打印底色应为浅色，胜出 ${fmt(bgColor)}（${bg.sel}，第 ${bg.line} 行）`);
    if (!(li < lb))
      problems.push(`${pack}: 打印正文应比底色深，胜出 ${fmt(inkColor)}（${ink.sel}，第 ${ink.line} 行）`);
    if (ratio < 4.5)
      problems.push(
        `${pack}: 打印正文/底色对比应达 4.5:1，实际 ${ratio.toFixed(2)}:1（bg ${fmt(bgColor)} / ink ${fmt(inkColor)}）`,
      );
  }
  assert.deepEqual(problems, []);
});

test('ST-31：dual.css 打印+暗色（宿主在 body 写 data-ds-dark-theme）时 body 令牌也白底深字', () => {
  const sheet = dualSheet();
  const problems = [];
  for (const pack of PACKS) {
    /* 场景：html 只有包属性，暗色属性写在 body 上（README §4 支持的宿主形态） */
    const htmlAttrs = { 'data-mlp-pack': pack };
    const bodyAttrs = { ...htmlAttrs, 'data-ds-dark-theme': '' };
    const bg = resolveToken(sheet, pack, '--mlp-bg', 'body', bodyAttrs);
    const ink = resolveToken(sheet, pack, '--mlp-ink', 'body', bodyAttrs);
    if (!bg || !ink) {
      problems.push(`${pack}: body 上未找到 --mlp-bg/--mlp-ink 候选（打印覆盖须带 body 分支）`);
      continue;
    }
    const bgColor = colorOf(bg.val);
    const inkColor = colorOf(ink.val);
    if (!bgColor || !inkColor) {
      problems.push(`${pack}: body 令牌值不可静态解析 bg=${bg.val} ink=${ink.val}`);
      continue;
    }
    const lb = luminance(bgColor);
    const li = luminance(inkColor);
    if (lb <= 0.5) problems.push(`${pack}: body 打印底色应为浅色，胜出 ${fmt(bgColor)}（${bg.sel}，第 ${bg.line} 行）`);
    if (!(li < lb))
      problems.push(`${pack}: body 打印正文应比底色深，胜出 ${fmt(inkColor)}（${ink.sel}，第 ${ink.line} 行）`);
  }
  assert.deepEqual(problems, []);
});

test('ST-31：dual.css 打印+亮色对照（不因提权破坏既有白底深字）', () => {
  const sheet = dualSheet();
  const problems = [];
  for (const pack of PACKS) {
    const attrs = { 'data-mlp-pack': pack };
    const bg = resolveToken(sheet, pack, '--mlp-bg', 'html', attrs);
    const ink = resolveToken(sheet, pack, '--mlp-ink', 'html', attrs);
    const bgColor = bg && colorOf(bg.val);
    const inkColor = ink && colorOf(ink.val);
    if (!bgColor || !inkColor) {
      problems.push(`${pack}: 亮色打印令牌不可静态解析`);
      continue;
    }
    if (!(luminance(bgColor) > 0.5)) problems.push(`${pack}: 亮色打印底色应为浅色，胜出 ${fmt(bgColor)}`);
    if (!(luminance(inkColor) < luminance(bgColor)))
      problems.push(`${pack}: 亮色打印正文应为深色，胜出 ${fmt(inkColor)}`);
  }
  assert.deepEqual(problems, []);
});

/* ── ST-31 / D-80：真实打印面残留（不透明 surface 族令牌） ── */

const SURFACE_TOKENS = ['--mlp-bg', '--mlp-surface', '--mlp-surface-raise', '--mlp-surface-dim'];

test('ST-31/D-80：dual.css 打印+暗色（html 主题属性）时 surface 族令牌全部回落浅色', () => {
  const sheet = dualSheet();
  const problems = [];
  for (const pack of PACKS) {
    const attrs = { 'data-mlp-pack': pack, 'data-mlp-theme': 'dark' };
    for (const token of SURFACE_TOKENS) {
      const best = resolveToken(sheet, pack, token, 'html', attrs);
      const color = best && colorOf(best.val);
      if (!color) {
        problems.push(`${pack} ${token}: 打印+暗色下无可静态解析的胜出值`);
        continue;
      }
      if (!(luminance(color) > 0.5)) {
        problems.push(`${pack} ${token}: 打印+暗色应为浅色，胜出 ${fmt(color)}（${best.sel}，第 ${best.line} 行）`);
      }
    }
  }
  assert.deepEqual(problems, []);
});

/* 收集「不透明 surface 族」背景令牌引用：background/background-color 值恰为
 * var(--mlp-bg|surface|surface-dim|surface-raise)。高亮/强调色（accent-bg、green-bg
 * 等）是半透明纸感色，打印在白纸上仍可读，不在本断言范围。 */
function opaqueSurfaceRefs(sheet) {
  const refs = new Set();
  for (const r of sheet.styleRules) {
    if (inPrintOnly(r)) continue;
    for (const [prop, val] of r.decls) {
      if (!/^background(-color)?$/.test(prop)) continue;
      const m = /^var\(\s*(--mlp-(?:bg|surface(?:-dim|-raise)?))\s*\)$/.exec(val.trim());
      if (m) refs.add(m[1]);
    }
  }
  return refs;
}

function printRootTokens(sheet) {
  const out = new Set();
  for (const r of sheet.styleRules) {
    if (!inPrintOnly(r)) continue;
    if (!/^:root$/.test(r.head.trim())) continue;
    for (const [p] of r.decls) if (p.startsWith('--mlp-')) out.add(p);
  }
  return out;
}

test('ST-31/D-80：base+pack 的不透明 surface 背景令牌都必须在打印块回落', () => {
  const base = parseSheet(read('base.css'));
  const baseRefs = opaqueSurfaceRefs(base);
  const basePrint = printRootTokens(base);
  const problems = [];
  for (const pack of PACKS) {
    const sheet = parseSheet(read(`${pack}/pack.css`));
    const refs = new Set([...baseRefs, ...opaqueSurfaceRefs(sheet)]);
    const covered = new Set([...basePrint, ...printRootTokens(sheet)]);
    for (const token of SURFACE_TOKENS) {
      if (refs.has(token) && !covered.has(token)) {
        problems.push(`${pack}: ${token} 被背景规则引用，但打印块没有回落（暗色打印会留深底）`);
      }
    }
  }
  assert.deepEqual(problems, []);
});

test('ST-31/D-80：generated 单风格打印块回落 --mlp-surface-raise（单风格暗色打印同样白底）', () => {
  const problems = [];
  for (const pack of PACKS) {
    const sheet = parseSheet(read(`generated/${pack}/style.css`));
    const owner = sheet.styleRules.find(
      (r) => inPrintOnly(r) && /^:root$/.test(r.head.trim()) && r.decls.some(([p]) => p === '--mlp-surface-raise'),
    );
    if (!owner) {
      problems.push(`${pack}: 单风格打印块缺 --mlp-surface-raise`);
      continue;
    }
    const value = owner.decls.find(([p]) => p === '--mlp-surface-raise')[1];
    const color = colorOf(value);
    if (!color || !(luminance(color) > 0.5)) {
      problems.push(`${pack}: 单风格打印 --mlp-surface-raise 应为浅色，实际 ${value}`);
    }
  }
  assert.deepEqual(problems, []);
});

/* ── ST-32：打印隐藏清单含 #mlp-pack-toggle ── */

function printHideSelectors(sheet) {
  const out = [];
  for (const r of sheet.styleRules) {
    if (!inPrintOnly(r)) continue;
    const decls = r.decls.map(([p, v]) => `${p}: ${v}`);
    if (!decls.some((d) => /^display:\s*none\s*!important/.test(d))) continue;
    out.push(...splitSelectors(r.head));
  }
  return out;
}

test('ST-32：base.css 的 @media print 隐藏清单收录 #mlp-pack-toggle（并保留既有固定控件）', () => {
  const base = parseSheet(read('base.css'));
  const sels = printHideSelectors(base);
  assert.ok(sels.length >= 1, 'base.css 应有打印隐藏规则');
  assert.ok(sels.includes('#mlp-pack-toggle'), `打印隐藏清单缺 #mlp-pack-toggle：${sels.join(' ')}`);
  for (const id of [
    '#mlp-progress',
    '#mlp-theme-toggle',
    '#mlp-back-to-top',
    '.mlp-sidebar',
    '.mlp-wb-add',
    '.wb-add',
  ]) {
    assert.ok(sels.includes(id), `打印隐藏清单缺 ${id}：${sels.join(' ')}`);
  }
});

test('ST-32：generated/dual.css 两包段的打印隐藏规则都带 #mlp-pack-toggle', () => {
  const sheet = dualSheet();
  const sels = printHideSelectors(sheet);
  const problems = [];
  for (const pack of PACKS) {
    const scoped = `html[data-mlp-pack="${pack}"] #mlp-pack-toggle`;
    if (!sels.includes(scoped)) problems.push(`dual.css 缺 ${scoped}`);
  }
  assert.deepEqual(problems, []);
});

test('ST-32：屏幕态 body.mlp-dual #mlp-pack-toggle 仍显示（隐藏只在打印面）', () => {
  const base = parseSheet(read('base.css'));
  const rule = base.styleRules.find(
    (r) => !r.atHeads.length && splitSelectors(r.head).includes('body.mlp-dual #mlp-pack-toggle'),
  );
  assert.ok(rule, 'base.css 应有屏幕态 body.mlp-dual #mlp-pack-toggle 规则');
  const display = rule.decls.find(([p]) => p === 'display');
  assert.ok(display, '该规则应声明 display');
  assert.equal(display[1], 'inline-flex', '屏幕态应为 inline-flex');
});
