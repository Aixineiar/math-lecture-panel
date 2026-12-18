/* 构建期 KaTeX 预渲染与 CSS 子集内联。
 * 公式渲染为静态 HTML，根元素保留 data-latex（原始 LaTeX 逐字）与 data-display。
 * CSS 子集按渲染结果实际用到的类名筛选，字体以 woff2 data URI 内嵌，零 CDN。 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import katex from 'katex';
import { parse, NodeType } from 'node-html-parser';
import { MATH_RE, VOID_TAGS } from '../../shared/constants.mjs';
import { escapeText, escapeAttr } from '../../shared/format.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const KATEX_DIST = path.resolve(__dirname, '../../../node_modules/katex/dist');

/* ── 内容消毒（TK-25 / D8-#2）──
 * 原件是外部输入（用户下载的讲义 HTML 走 extract 入库）。属性白名单只放行
 * id/class/data-* 与表格 colspan/rowspan，href 限 http(s)/# 片段；on* 事件处理器
 * 与 javascript: 等其余协议一律删除。colspan/rowspan 为合法表格所需（属性扫描证实）。
 * sanitizeFragment 供 hero/toc/subtitle 槽位用：先探测危险形态，干净片段原样透传
 * （合法产物字节不变），仅对含脚本/事件/越界属性的片段做清洗序列化。 */
const ATTR_WHITELIST = new Set(['id', 'class', 'colspan', 'rowspan']);
const DROP_TAGS = new Set(['script', 'style', 'noscript']);
export function isSafeAttr(name, value) {
  const k = String(name).toLowerCase();
  if (k.startsWith('data-')) return true;
  if (k === 'href') return /^(?:https?:\/\/|#)/i.test(String(value == null ? '' : value).trim());
  return ATTR_WHITELIST.has(k);
}
export function safeHref(href) {
  if (href == null) return href;
  return isSafeAttr('href', href) ? href : '';
}
export function sanitizeFragment(html) {
  if (html == null || html === '') return html;
  const doc = parse(html);
  let dirty = false;
  const detect = (node) => {
    if (node.nodeType !== NodeType.ELEMENT_NODE) return;
    if (DROP_TAGS.has((node.rawTagName || '').toLowerCase())) {
      dirty = true;
      return;
    }
    for (const [k, v] of Object.entries(node.attributes)) if (!isSafeAttr(k, v)) dirty = true;
    for (const ch of node.childNodes) detect(ch);
  };
  for (const ch of doc.childNodes) detect(ch);
  if (!dirty) return html;
  const clean = (node) => {
    if (node.nodeType === NodeType.TEXT_NODE) return escapeText(node.text);
    if (node.nodeType !== NodeType.ELEMENT_NODE) return '';
    const tag = (node.rawTagName || '').toLowerCase();
    if (DROP_TAGS.has(tag)) return '';
    const attrs = Object.entries(node.attributes)
      .filter(([k, v]) => isSafeAttr(k, v))
      .map(([k, v]) => ` ${k}="${escapeAttr(v)}"`)
      .join('');
    if (VOID_TAGS.has(tag)) return `<${tag}${attrs}>`;
    return `<${tag}${attrs}>${node.childNodes.map(clean).join('')}</${tag}>`;
  };
  return doc.childNodes.map(clean).join('');
}

const BLOCK_PARENTS = new Set([
  'div',
  'section',
  'article',
  'li',
  'td',
  'th',
  'figure',
  'figcaption',
  'details',
  'main',
  'body',
  'blockquote',
  'dd',
  'dt',
]);

function collectClasses(el, set) {
  if (el.nodeType !== NodeType.ELEMENT_NODE) return;
  if (el.classList) for (const c of el.classList.value) set.add(c);
  for (const ch of el.childNodes) collectClasses(ch, set);
}

/* 读取从 s[i]='{' 起的配平花括号内容，返回 [内容, 结束下标]。 */
function readBraced(s, i) {
  let depth = 0;
  for (let j = i; j < s.length; j++) {
    if (s[j] === '{') depth++;
    else if (s[j] === '}') {
      depth--;
      if (depth === 0) return [s.slice(i + 1, j), j + 1];
    }
  }
  return [null, i];
}

/* \xlongequal{X} → \overset{X}{=}（仅渲染层，data-latex 保留原宏）。 */
function replaceXlongequal(s) {
  let out = '',
    i = 0;
  const tag = '\\xlongequal';
  for (;;) {
    const k = s.indexOf(tag, i);
    if (k < 0) {
      out += s.slice(i);
      break;
    }
    out += s.slice(i, k);
    let j = k + tag.length;
    while (s[j] === ' ') j++;
    if (s[j] === '{') {
      const [arg, next] = readBraced(s, j);
      if (arg !== null) {
        out += '\\overset{' + arg + '}{=}';
        i = next;
        continue;
      }
    }
    out += tag;
    i = k + tag.length;
  }
  return out;
}

/* \begin{array}{rl|l} → aligned（仅渲染层，data-latex 保留原 array）。
 * 0.16.9 的 array 单元含 \displaystyle 时行高按文本样式算，多行压字；0.19.1 复评同型
 * （同一式 array 总高 4.3427em vs aligned 4.6427em，差距仍在），aligned 按数学轴间距
 * 排各行、消除分数线穿行，故保留该形变。{rl} 直接对应 aligned 右左列；
 * {l} 单左列在每行前补 & 落入 aligned 左列。 */
function arrayToAligned(s) {
  return s.replace(/\\begin\{array\}\{(rl|l)\}([\s\S]*?)\\end\{array\}/g, (m, spec, body) => {
    if (spec === 'rl') return '\\begin{aligned}' + body + '\\end{aligned}';
    const rows = body
      .split('\\\\')
      .map((r) => '&' + r)
      .join('\\\\');
    return '\\begin{aligned}' + rows + '\\end{aligned}';
  });
}

/* 渲染层等价变换：只改交给 KaTeX 的源码，data-latex 仍写原始 LaTeX。 */
function transformForRender(latex) {
  return arrayToAligned(replaceXlongequal(latex));
}

/* 渲染一段数学源码，返回带 data-latex 的静态 HTML。
 * options 加固（TK-56 / D-#15）：
 * - maxExpand: 1000 —— 与 KaTeX 默认同值，显式固化；日后上游改默认值不会悄悄改掉展开上限。
 * - maxSize: 20 —— 显式设限（默认 Infinity）。实测 11,883 个公式在 ≥11 时与不设限逐字节相同；
 *   20 留余量，仍挡得住 \rule{100000em} 这类单公式无限放大（超限尺寸被 Math.min 封顶到 20em，
 *   实测 border-right-width 由 100000em 降为 20em）。
 * - strict: 'ignore' 保持 —— KaTeX 严格模式告警均为良性：①②③ 圆圈数字无 Main-Regular 字形度量
 *   （symbolNotInFont / unknownSymbol）与中文正文落在数学模式（unicodeTextInMathMode）；评审口径
 *   56 行，当前树复测 84 行（内容新增 ①②③ 圆圈数字 28 行）。改 'warn' 只多日志、不改产物，
 *   故不引入构建噪声。
 * - trust: false 不动 —— 禁用 \htmlData / \includegraphics 等可注入属性与路径的扩展。 */
function renderMath(latex, display, usedClasses, errors) {
  let html;
  try {
    html = katex.renderToString(transformForRender(latex), {
      displayMode: display,
      throwOnError: true,
      maxExpand: 1000,
      maxSize: 20,
      strict: 'ignore',
      trust: false,
      output: 'html',
    });
  } catch (err) {
    errors.push({ latex, message: String((err && err.message) || err) });
    return `<code class="mlp-math-error">${escapeText(latex)}</code>`;
  }
  const doc = parse(html);
  const root = doc.childNodes.find((n) => n.nodeType === NodeType.ELEMENT_NODE);
  collectClasses(root, usedClasses);
  /* 用字符串注入 data-latex：node-html-parser 的 outerHTML 会把属性值里的
   * 反斜杠转义序列（\t \f \l 等）解释掉，故不经其序列化。escapeAttr 只处理
   * & < > "，反斜杠逐字保留。 */
  const attr = ` data-latex="${escapeAttr(latex)}" data-display="${display ? 'true' : 'false'}"`;
  if (display) {
    html = html.replace('<span class="katex-display">', `<span class="katex-display"${attr}>`);
  } else {
    html = html.replace('<span class="katex">', `<span class="katex"${attr}>`);
  }
  return html;
}

/* 把片段中的 $...$ / $$...$$ 预渲染。返回 {html, usedClasses, mathCount, errors}。 */
export function renderFragment(html) {
  const doc = parse(html);
  const usedClasses = new Set();
  const errors = [];
  let mathCount = 0;

  function serialize(node, parentTag) {
    if (node.nodeType === NodeType.TEXT_NODE) {
      const text = node.text;
      let out = '';
      let last = 0;
      MATH_RE.lastIndex = 0;
      let m;
      while ((m = MATH_RE.exec(text)) !== null) {
        out += escapeText(text.slice(last, m.index));
        const latex = m[1] ?? m[2] ?? m[3] ?? m[4];
        const display = m[1] !== undefined || m[2] !== undefined;
        let rendered = renderMath(latex, display, usedClasses, errors);
        mathCount++;
        if (display) {
          const wrapTag = BLOCK_PARENTS.has(parentTag) ? 'div' : 'span';
          rendered = `<${wrapTag} class="mlp-math">${rendered}</${wrapTag}>`;
        }
        out += rendered;
        last = m.index + m[0].length;
      }
      out += escapeText(text.slice(last));
      return out;
    }
    if (node.nodeType !== NodeType.ELEMENT_NODE) return ''; // 注释丢弃
    const tag = (node.rawTagName || '').toLowerCase();
    if (tag === 'script' || tag === 'style') return '';
    const attrs = Object.entries(node.attributes)
      .filter(([k, v]) => isSafeAttr(k, v))
      .map(([k, v]) => ` ${k}="${escapeAttr(v)}"`)
      .join('');
    if (VOID_TAGS.has(tag)) return `<${tag}${attrs}>`;
    const inner = node.childNodes.map((ch) => serialize(ch, tag)).join('');
    return `<${tag}${attrs}>${inner}</${tag}>`;
  }

  const out = doc.childNodes.map((ch) => serialize(ch, 'div')).join('');
  return { html: out, usedClasses, mathCount, errors };
}

/* 内联完整 KaTeX 排版 CSS（去 @font-face），仅内嵌实际用到的 woff2 字体。
 * 排版规则整份保留：按选择器裁剪会漏掉 .katex-display>.katex>.katex-html、
 * .mtr-glue、vlist 系列等布局规则，多行行间公式会压行塌叠。完整 CSS 仅约 23KB，
 * 裁剪省不下多少，反而把排版风险留给每次预渲染。字体按渲染用到的类名筛选内嵌。 */
export function buildCssSubset(usedClasses, katexDist = KATEX_DIST) {
  const css = fs.readFileSync(path.join(katexDist, 'katex.min.css'), 'utf8');
  const ruleRe = /([^{}]+)\{([^{}]*)\}/g;
  const fontFaces = [];
  const keptRules = [];
  const neededFonts = new Map(); // family-variant -> {family, weight, style}
  let m;
  while ((m = ruleRe.exec(css)) !== null) {
    const selector = m[1].trim();
    const body = m[2];
    if (selector.startsWith('@font-face')) {
      fontFaces.push(body);
      continue;
    }
    if (selector.startsWith('@')) continue; // @media 等（katex.min.css 无嵌套）
    /* 排版规则整份保留。 */
    keptRules.push(`${selector}{${body}}`);

    /* 字体只从「选择器命中渲染类名」的规则里收集，避免内嵌未用字体。 */
    const alternatives = selector.split(',');
    const anyMatch = alternatives.some((alt) => {
      const tokens = (alt.match(/\.([a-zA-Z0-9_-]+)/g) || []).map((s) => s.slice(1));
      return tokens.length > 0 && tokens.every((c) => usedClasses.has(c));
    });
    if (!anyMatch) continue;

    /* 解析该规则的字体上下文（family 默认 KaTeX_Main，weight/style 默认 normal）。
     * 同时认 font-family / font-weight / font-style 与 font: 简写。 */
    let family = 'KaTeX_Main';
    let weight = 'normal';
    let style = 'normal';
    const famDecl = body.match(/font-family:([^;}]+)/);
    const shorthand = body.match(/font:([^;}]+)/);
    if (famDecl) {
      family = famDecl[1]
        .split(',')[0]
        .trim()
        .replace(/^["']|["']$/g, '');
    } else if (shorthand) {
      const val = shorthand[1].trim();
      const sizeMatch = val.match(/[\d.]+(?:em|px|rem|pt|%|ex)\s+(.*)$/);
      if (sizeMatch) {
        family = sizeMatch[1]
          .split(',')[0]
          .trim()
          .replace(/^["']|["']$/g, '');
        const prefix = val.slice(0, val.length - sizeMatch[1].length);
        if (/italic|oblique/.test(prefix)) style = 'italic';
        if (/bold|700/.test(prefix)) weight = 'bold';
      }
    }
    const wDecl = body.match(/font-weight:\s*([^;}]+)/);
    if (wDecl) weight = /bold|700/.test(wDecl[1]) ? 'bold' : 'normal';
    const sDecl = body.match(/font-style:\s*([^;}]+)/);
    if (sDecl) style = /italic|oblique/.test(sDecl[1]) ? 'italic' : 'normal';
    if (family.startsWith('KaTeX_')) {
      const variant = (weight === 'bold' ? 'Bold' : '') + (style === 'italic' ? 'Italic' : '') || 'Regular';
      neededFonts.set(`${family}-${variant}`, { family, weight, style });
    }
  }

  /* 解析 @font-face，按 family+weight+style 建索引。 */
  const normWeight = (w) => (/bold|700/.test(w || '') ? 'bold' : 'normal');
  const normStyle = (s) => (/italic|oblique/.test(s || '') ? 'italic' : 'normal');
  const faceIndex = new Map();
  for (const body of fontFaces) {
    const family = (body.match(/font-family:([^;}]+)/) || [])[1]?.trim().replace(/^["']|["']$/g, '');
    const weight = normWeight((body.match(/font-weight:([^;}]+)/) || [])[1]);
    const style = normStyle((body.match(/font-style:([^;}]+)/) || [])[1]);
    const woff2 = (body.match(/url\(([^)]*\.woff2)\)/) || [])[1];
    if (family && woff2) faceIndex.set(`${family}|${weight}|${style}`, woff2);
  }

  const fontCss = [];
  const embedded = [];
  for (const { family, weight, style } of neededFonts.values()) {
    let url = faceIndex.get(`${family}|${weight}|${style}`);
    if (!url) url = faceIndex.get(`${family}|normal|normal`); // 变体缺失回退 Regular
    if (!url) continue;
    const file = path.join(katexDist, url.replace(/^["']|["']$/g, ''));
    if (!fs.existsSync(file)) continue;
    const b64 = fs.readFileSync(file).toString('base64');
    fontCss.push(
      `@font-face{font-family:${family};font-weight:${weight};font-style:${style};src:url(data:font/woff2;base64,${b64}) format('woff2')}`,
    );
    embedded.push(path.basename(file));
  }

  const license = fs.readFileSync(path.resolve(katexDist, '../LICENSE'), 'utf8').trim();
  const licenseComment = `/*\nKaTeX — third-party license\n${license}\n*/\n`;
  const out = licenseComment + fontCss.join('\n') + '\n' + keptRules.join('\n');
  return {
    css: out,
    stats: {
      rulesKept: keptRules.length,
      fontsEmbedded: embedded.length,
      fonts: embedded,
      cssBytes: Buffer.byteLength(out, 'utf8'),
    },
  };
}
