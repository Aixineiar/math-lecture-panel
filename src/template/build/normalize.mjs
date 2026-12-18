/* 内容规范化（契约 schema/content-normalization.md 的实现）。
 * 两种模式：source（原件，公式以 $...$ / $$...$$ 定界符写在文本里）、
 * rendered（重构件，公式为带 data-latex 的静态元素）。
 * 产出 token 序列：{t:"text",v} 与 {t:"math",v,d}，供保真校验与块哈希共用。 */
import { NodeType } from 'node-html-parser';
import { createHash } from 'node:crypto';
import { MATH_RE } from '../../shared/constants.mjs';

const BLOCK_TAGS = new Set([
  'address',
  'article',
  'aside',
  'blockquote',
  'details',
  'div',
  'dl',
  'dd',
  'dt',
  'fieldset',
  'figcaption',
  'figure',
  'footer',
  'form',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'header',
  'hr',
  'li',
  'main',
  'nav',
  'ol',
  'p',
  'pre',
  'section',
  'table',
  'tbody',
  'thead',
  'tfoot',
  'tr',
  'td',
  'th',
  'ul',
  'br',
]);
const SKIP_TAGS = new Set(['script', 'style', 'noscript', 'template', 'head', 'title', 'meta', 'link']);

/* 装饰 chrome：不计入教学内容序列（原件与重构件两侧同类排除）。 */
const CHROME_CLASSES = new Set([
  'sec-label',
  'mlp-sec-label',
  'ex-star',
  'mlp-ex-star',
  'ex-title',
  'mlp-ex-title',
  'ans-badge',
  'mlp-ans-badge',
  'n-icon',
  'mlp-n-icon',
  'wb-add',
  'mlp-wb-add',
  'wb-icon',
  'hero',
  'mlp-hero',
  'hero-watermark',
  'mlp-hero-watermark',
  'hero-inner',
  'mlp-hero-inner',
  'hero-meta',
  'mlp-hero-meta',
  'hero-rule',
  'mlp-hero-rule',
  'eyebrow',
  'mlp-eyebrow',
  'sidebar',
  'mlp-sidebar',
  'sidebar-label',
  'mlp-sidebar-label',
  'wb-overlay',
  'wb-panel',
  'wb-fab',
  'wb-badge',
  'fig-ph-chrome',
  'mlp-fig-frame',
  'mlp-fig-id',
  'mlp-fig-note',
  'toc-item',
  'mlp-toc-item',
  'toc-divider',
  'mlp-toc-divider',
  'ch-no',
  'mlp-ch-no',
]);

export function normText(s) {
  return s.normalize('NFC').replace(/\s+/g, ' ').trim();
}

function isChrome(el) {
  if (el.getAttribute && el.getAttribute('data-chrome') === 'true') return true;
  const cls = el.classList;
  if (!cls) return false;
  for (const c of cls.value) if (CHROME_CLASSES.has(c)) return true;
  return false;
}

/* annotation 备选分支的行间/行内判定（TK-156）：annotation 自身不带 display 信息，
 * 由祖先 math 的 display="block" 或 KaTeX 的 .katex-display 容器推断，与 data-latex 主路径口径一致。 */
function isDisplayMath(node) {
  for (let p = node.parentNode; p; p = p.parentNode) {
    if (p.getAttribute && p.getAttribute('display') === 'block') return true;
    if (p.classList && p.classList.contains('katex-display')) return true;
  }
  return false;
}

/* 遍历 container 的子节点，产出规范化 token 序列。
 * opts.excludeNestedBlocks：跳过带 data-block-id 的后代块（用于按块重算哈希，
 * 父块只算自身内容，子块内容归子块）。 */
export function extractTokens(container, mode, opts = {}) {
  const tokens = [];
  let run = '';
  const flush = () => {
    const v = normText(run);
    run = '';
    if (v) tokens.push({ t: 'text', v });
  };

  function walk(node) {
    if (node.nodeType === NodeType.TEXT_NODE) {
      const text = node.text;
      if (mode === 'source') {
        let last = 0;
        MATH_RE.lastIndex = 0;
        let m;
        while ((m = MATH_RE.exec(text)) !== null) {
          run += text.slice(last, m.index);
          flush();
          const latex = m[1] ?? m[2] ?? m[3] ?? m[4];
          const display = m[1] !== undefined || m[2] !== undefined;
          tokens.push({ t: 'math', v: latex, d: display });
          last = m.index + m[0].length;
        }
        run += text.slice(last);
      } else {
        run += text;
      }
      return;
    }
    if (node.nodeType !== NodeType.ELEMENT_NODE) return; // 注释等跳过
    const tag = (node.rawTagName || '').toLowerCase();
    if (SKIP_TAGS.has(tag)) return;
    if (isChrome(node)) return;
    if (opts.excludeNestedBlocks && node.hasAttribute && node.hasAttribute('data-block-id')) return;
    if (tag === 'summary') return; // 折叠答案触发文案为控件 chrome
    if (mode === 'rendered' && node.getAttribute && node.hasAttribute('data-latex')) {
      flush();
      tokens.push({
        t: 'math',
        v: node.getAttribute('data-latex'),
        d: node.getAttribute('data-display') === 'true',
      });
      return; // 渲染结果子树不参与抽取
    }
    /* annotation 备选分支（MathML <annotation encoding="application/x-tex">）：
     * data-latex 缺失时回读 annotation 文本，C2 门禁覆盖该路径（TK-17 / D3-#5）。
     * 受控处理：空/空白 annotation 不产 math token；非 tex 编码的 annotation 属元数据，
     * 文本不泄漏进正文序列（TK-12 统筹裁决闭环）。display 由祖先推断（TK-156）。 */
    if (mode === 'rendered' && tag === 'annotation') {
      const enc = node.getAttribute('encoding') || '';
      if (/x-tex|tex/i.test(enc)) {
        const v = node.text.trim();
        if (v) {
          flush();
          tokens.push({ t: 'math', v, d: isDisplayMath(node) });
        }
      }
      return;
    }
    const isBlock = BLOCK_TAGS.has(tag);
    if (isBlock) flush();
    for (const child of node.childNodes) walk(child);
    if (isBlock) flush();
  }

  for (const child of container.childNodes) walk(child);
  flush();
  return tokens;
}

/* 块内容哈希：sha256 + JSON.stringify(tokens)，键序固定 t,v(,d)。 */
export function hashTokens(tokens) {
  const json = JSON.stringify(tokens);
  return 'sha256:' + createHash('sha256').update(json, 'utf8').digest('hex');
}

/* 序列对齐比对（LCS 最长公共子序列），返回差异列表（空数组即通过）。
 * 相比逐位下标比对：单点插入/删除不会把后续全部 token 级联错位报错，
 * 差异定位落在真实增删位置（TK-105 / D12-#1，BEPIPE-#16）。 */
export function diffTokens(a, b) {
  const eq = (x, y) => !!x && !!y && x.t === y.t && x.v === y.v && (x.d ?? false) === (y.d ?? false);
  const n = a.length;
  const m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = eq(a[i], b[j]) ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const diffs = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && eq(a[i], b[j])) {
      i++;
      j++;
      continue;
    }
    if (j < m && (i === n || dp[i][j + 1] >= dp[i + 1][j])) {
      diffs.push({ index: j, source: null, rebuilt: b[j] });
      j++;
    } else {
      diffs.push({ index: i, source: a[i], rebuilt: null });
      i++;
    }
  }
  return diffs;
}
