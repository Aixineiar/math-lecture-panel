/* TK-9（D4a-#2 / fe-code-25 补验证+复现）：host 风格包暗色令牌分节落在 @media print 之后。
 * 覆盖发现: D4a-#2。核验卡: REVIEW-VERIFY TK-9（① 暗色打印预览复现浅字白底，结论回填；
 * ② 解析两份 pack.css 与生成物，断言「暗色令牌规则下标 < @media print 块下标」）。
 *
 * 验证方式边界：真实打印预览需要宿主 WebView，本环境没有，所以这里用「静态级联序分析 +
 * CSS 解析断言」替代实机复现。本文件能证明的是「按 CSS 层叠规则，打印且暗色时正文令牌会
 * 取到浅值、底色取到白」，不能证明真实打印渲染结果。
 *
 * 当前状态：本文件是复现用例，host 一侧应判红（缺陷成立）；lecture-paper 一侧是对照，
 * 应判绿。TK-10 把暗色分节移回 :root 之后、打印块之前后，本文件应全绿。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
/* 默认解析仓库内 src/template/styles。TK9_STYLES_ROOT 是补验证用的旁路开关：
 * 把风格目录整份复制到 tmp/ 并施加修复后，用同一份用例断言「修复后应全绿」，
 * 不必动源码。CI 与 npm test 不设该变量，走的仍是 src/template/styles。 */
const STYLES = process.env.TK9_STYLES_ROOT
  ? path.resolve(ROOT, process.env.TK9_STYLES_ROOT)
  : path.join(ROOT, 'src/template/styles');
const { checkAll } = await import(pathToFileURL(path.join(STYLES, 'compose-css.mjs')).href);
const PACKS = ['host', 'lecture-paper'];

/* 亮色 :root 与暗色令牌块的选择器形态（两份 pack.css 与单风格产物逐字一致）。 */
const DARK_IS = ':is([data-mlp-theme="dark"], [data-theme="dark"], [data-ds-dark-theme])';
const DARK_SELECTOR = ':where(html, body)' + DARK_IS;

const read = (rel) =>
  /* TK-169 S5：pack.css 经 prettier 重排后属性选择器引号归一为单引号；
   * 断言用的选择器字面量保持双引号权威形态，读取侧把属性选择器引号归一后再解析
   * （只动 [attr='v'] 形态，语义零变化）。 */
  fs.readFileSync(path.join(STYLES, rel), 'utf8').replace(/\[([a-zA-Z_:][^\]=\s]*)='([^']*)'\]/g, '[$1="$2"]');

/* ── 最小 CSS 解析：只在测试内使用，按文档序给出规则与 at 块，偏移量对应原文 ── */

/* 注释替换成等长空格（保留换行），后续偏移量仍能对回原文，便于定位误置注释。 */
function maskComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
}

function commentSpans(src) {
  const out = [];
  for (const m of src.matchAll(/\/\*[\s\S]*?\*\//g))
    out.push({ start: m.index, end: m.index + m[0].length, text: m[0] });
  return out;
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
  const root = { head: '(root)', decls: [], children: [] };
  const stack = [{ node: root, path: [] }];
  let buf = '';
  let quote = null;
  let paren = 0;
  let nextId = 0;
  const pushDecl = () => {
    const t = buf.trim();
    const node = stack[stack.length - 1].node;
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
    buf = '';
  };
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
      pushDecl();
      continue;
    }
    if (ch === '{') {
      const top = stack[stack.length - 1];
      const node = {
        id: nextId++,
        head: buf.trim().replace(/\s+/g, ' '),
        path: top.path,
        decls: [],
        children: [],
        start: i,
        end: -1,
      };
      top.node.children.push(node);
      stack.push({ node, path: [...top.path, node] });
      buf = '';
      continue;
    }
    if (ch === '}') {
      pushDecl();
      if (stack.length > 1) stack.pop().node.end = i;
      continue;
    }
    buf += ch;
  }

  const styleRules = [];
  const atBlocks = [];
  const walk = (nodes) => {
    for (const n of nodes) {
      if (n.head.startsWith('@')) {
        atBlocks.push(n);
        walk(n.children);
      } else {
        styleRules.push({
          head: n.head,
          decls: n.decls,
          start: n.start,
          line: lineOf(src, n.start),
          order: styleRules.length,
          atHeads: n.path.map((p) => p.head),
          atIds: n.path.map((p) => p.id),
        });
      }
    }
  };
  walk(root.children);

  const printBlocks = atBlocks.filter((b) => /^@media print\b/.test(b.head));
  for (const b of printBlocks) {
    const inside = styleRules.filter((r) => r.atIds.includes(b.id));
    b.firstRuleOrder = inside.length ? inside[0].order : -1;
    b.line = lineOf(src, b.start);
    b.packs = new Set(
      inside.flatMap((r) =>
        [
          ...splitSelectors(r.head)
            .join(' ')
            .matchAll(/html\[data-mlp-pack="([^"]+)"\]/g),
        ].map((m) => m[1]),
      ),
    );
  }
  return { src, styleRules, printBlocks, comments: commentSpans(src) };
}

const inAnyPrint = (rule) => rule.atHeads.some((h) => /^@media print\b/.test(h));

/* 暗色令牌块：选择器恰好是暗色形态，且声明了 --mlp-* 令牌。base.css 里
 * `… :is(...) #mlp-theme-toggle::before` 这类暗色修饰规则带后缀，不在此列。
 * 返回 '*' 表示未加包作用域前缀的单风格产物，其余返回包名（dual.css）。 */
function darkPackOf(selector) {
  if (selector === DARK_SELECTOR) return '*';
  const m = /^html\[data-mlp-pack="([^"]+)"\](.*)$/.exec(selector);
  if (!m) return null;
  return m[2] === DARK_IS || m[2] === ' > body' + DARK_IS ? m[1] : null;
}

/* 按规则计数（dual.css 里一条暗色块展开成 :root 与 > body 两个选择器，仍是同一块）。 */
function darkTokenRules(sheet) {
  const out = [];
  for (const r of sheet.styleRules) {
    if (!r.decls.some(([p]) => p.startsWith('--mlp-'))) continue;
    const packs = [...new Set(splitSelectors(r.head).map(darkPackOf).filter(Boolean))];
    if (packs.length) out.push({ order: r.order, line: r.line, packs });
  }
  return out;
}

/* ── 特异性与级联：只用来判断同令牌声明在「打印 + 暗色」场景下的胜出者 ── */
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

/* 取「打印 + 暗色」场景下某令牌的胜出声明：亮色 :root、暗色块、@media print 内的 :root
 * 都直接作用于同一元素，特异性相同时文档序靠后者胜出。窄屏等其他媒体块与打印不同时命中，
 * 不参与比较。 */
function resolveToken(sheet, token) {
  const candidates = [];
  for (const r of sheet.styleRules) {
    if (r.atHeads.some((h) => h.startsWith('@media') && !/^@media print\b/.test(h))) continue;
    for (const sel of splitSelectors(r.head)) {
      const kind = sel === ':root' ? 'light' : darkPackOf(sel) ? 'dark' : null;
      if (!kind) continue;
      const label = kind === 'dark' ? '暗色令牌块' : '亮色 :root';
      for (const [prop, val] of r.decls) {
        if (prop !== token) continue;
        candidates.push({
          kind,
          label,
          order: r.order,
          line: r.line,
          val,
          spec: specificity(sel),
          inPrint: inAnyPrint(r),
        });
      }
    }
  }
  if (!candidates.length) return null;
  const winner = candidates.reduce((a, b) =>
    cmpSpec(b.spec, a.spec) > 0 || (cmpSpec(b.spec, a.spec) === 0 && b.order > a.order) ? b : a,
  );
  return { ...winner, candidates };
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

function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const fmt = (c) => `rgb(${c.r}, ${c.g}, ${c.b})`;
const where = (c) => (c.inPrint ? '@media print 内 ' : '') + c.label + `（第 ${c.line} 行）`;

/* ── ① 源文件顺序断言：两份 pack.css ── */

for (const pack of PACKS) {
  test(`TK-9：${pack}/pack.css 的暗色令牌块早于任何 @media print 块`, () => {
    const sheet = parseSheet(read(`${pack}/pack.css`));
    const dark = darkTokenRules(sheet);
    assert.equal(dark.length, 1, `${pack}/pack.css 应有且只有一处暗色令牌块`);
    assert.ok(sheet.printBlocks.length >= 1, `${pack}/pack.css 应含 @media print 块`);
    const printBlock = sheet.printBlocks.reduce((a, b) => (b.firstRuleOrder < a.firstRuleOrder ? b : a));
    assert.ok(
      dark[0].order < printBlock.firstRuleOrder,
      `${pack}/pack.css 暗色令牌块在第 ${dark[0].line} 行，@media print 块从第 ${printBlock.line} 行开始：` +
        '暗色块落在打印块之后，两者同为 (0,1,0) 特异性时暗色块胜出，打印时本包的深色令牌会被暗色浅值覆盖',
    );
  });
}

test('TK-9：两份 pack.css 的暗色令牌块各一处且都声明 --mlp-ink（两包同构）', () => {
  const shapes = PACKS.map((pack) => {
    const sheet = parseSheet(read(`${pack}/pack.css`));
    const dark = darkTokenRules(sheet);
    const hasInk = dark.length === 1 && sheet.styleRules[dark[0].order].decls.some(([p]) => p === '--mlp-ink');
    return { pack, count: dark.length, hasInk };
  });
  assert.deepEqual(
    shapes,
    PACKS.map((pack) => ({ pack, count: 1, hasInk: true })),
  );
});

/* ── ② 生成物顺序断言：单风格 style.css 与双风格 dual.css ── */

for (const pack of PACKS) {
  test(`TK-9：${pack}/style.css 的暗色令牌块早于任何 @media print 块`, () => {
    const sheet = parseSheet(read(`generated/${pack}/style.css`));
    const dark = darkTokenRules(sheet).filter((d) => d.packs.includes('*'));
    assert.equal(dark.length, 1, `${pack}/style.css 应有且只有一处暗色令牌块`);
    const printBlocks = sheet.printBlocks;
    const first = printBlocks.reduce((a, b) => (b.firstRuleOrder < a.firstRuleOrder ? b : a));
    assert.ok(
      dark[0].order < first.firstRuleOrder,
      `${pack}/style.css 暗色令牌块在第 ${dark[0].line} 行，首个 @media print 块在第 ${first.line} 行（块内首条规则第 ${first.firstRuleOrder} 条）`,
    );
  });
}

test('TK-9：dual.css 两包各自作用域内暗色令牌块早于本包的 @media print 块', () => {
  const sheet = parseSheet(read('generated/dual.css'));
  const dark = darkTokenRules(sheet);
  const problems = [];
  for (const pack of PACKS) {
    const mine = dark.filter((d) => d.packs.includes(pack));
    if (mine.length !== 1) {
      problems.push(`${pack}: 暗色令牌块 ${mine.length} 处，应为 1 处`);
      continue;
    }
    const blocks = sheet.printBlocks.filter((b) => b.packs.has(pack));
    if (!blocks.length) {
      problems.push(`${pack}: 未找到本包的 @media print 块`);
      continue;
    }
    const first = blocks.reduce((a, b) => (b.firstRuleOrder < a.firstRuleOrder ? b : a));
    if (!(mine[0].order < first.firstRuleOrder)) {
      problems.push(`${pack}: 暗色块第 ${mine[0].line} 行，晚于本包 @media print 块第 ${first.line} 行`);
    }
  }
  assert.deepEqual(problems, []);
});

/* ── ③ 级联后果：打印 + 暗色下正文令牌取浅值、底色取白 ──
 * 令牌值形如 var(--dsw-alias-label-primary, rgb(249, 250, 251))，这里取 var() 的兜底色，
 * 即宿主没有注入 --dsw-alias-* 时（独立预览、导出）实际生效的颜色。宿主注入了变量时，
 * 最终颜色随宿主暗色取值走，「暗色块盖掉打印块」这一层结论不变。 */

for (const pack of PACKS) {
  test(`TK-9：${pack} 打印且暗色时，正文令牌不该压过打印深色（浅字白底复现）`, () => {
    const sheet = parseSheet(read(`generated/${pack}/style.css`));
    const ink = resolveToken(sheet, '--mlp-ink');
    const bg = resolveToken(sheet, '--mlp-bg');
    assert.ok(ink && bg, '产物里应能取到 --mlp-ink 与 --mlp-bg 的候选声明');

    const specs = [...new Set([...ink.candidates, ...bg.candidates].map((c) => c.spec.join(',')))];
    assert.equal(specs.length, 1, `候选声明应同特异性，实际 ${specs.join(' / ')}`);

    const inkColor = colorOf(ink.val);
    const bgColor = colorOf(bg.val);
    assert.ok(inkColor && bgColor, `令牌值应可静态解析：--mlp-ink=${ink.val}；--mlp-bg=${bg.val}`);

    const ratio = contrast(inkColor, bgColor);
    const detail =
      `--mlp-ink 胜出：${where(ink)} = ${ink.val}（${fmt(inkColor)}）；` +
      `--mlp-bg 胜出：${where(bg)} = ${bg.val}（${fmt(bgColor)}）；对比 ${ratio.toFixed(2)}:1`;
    assert.ok(luminance(bgColor) > 0.5, `打印底色应为浅色：${detail}`);
    assert.ok(luminance(inkColor) < luminance(bgColor), `打印正文应比底色深（当前是白底浅字）：${detail}`);
    assert.ok(ratio >= 4.5, `打印正文/底色对比应达 4.5:1：${detail}`);
  });
}

/* ── ④ 误置注释：分节注释不得落在 @media print 块内 ── */

for (const pack of PACKS) {
  test(`TK-9：${pack}/pack.css 的暗色分节注释不得落在 @media print 块内`, () => {
    const sheet = parseSheet(read(`${pack}/pack.css`));
    const strays = sheet.comments
      .filter((c) => c.text.includes('暗色令牌'))
      .filter((c) => sheet.printBlocks.some((b) => c.start > b.start && c.start < b.end))
      .map((c) => `第 ${lineOf(sheet.src, c.start)} 行 ${c.text.trim()}`);
    assert.deepEqual(strays, [], `${pack}/pack.css 有分节注释落在 @media print 块内`);
  });
}

/* ── ⑤ 门禁现状复核：分节序断言已生效，源序正确时 style:check 通过 ── */

test('TK-9：style:check 当前通过（分节序/分节落位/属性集断言已就位，源序正确）', () => {
  assert.deepEqual(checkAll(), [], 'checkAll 只比生成物与源是否一致；源序错时两侧一起错，门禁依旧绿');
});
