/* 共享块片段渲染（TK-5）。
 *
 * build/build.mjs（讲次正文）与 host/lib/digest.mjs（汇总页）共用本模块的块外壳/片段。
 * 两侧边界差异（已逐项核对，边界落点由 tests/build 与 tests/host 用例锁定）：
 *   - 锚点属性：正文侧 attrs 带 id/anchor；汇总侧只带 data-block-id/type；
 *   - 例题头部：正文侧错题本按钮 + 题干；汇总侧难度标签 + 错题徽章；
 *   - card 数据属性：正文侧带 data-num；汇总侧不带。
 * 这些差异留在各自调用方；本模块只抽两侧逐字一致的块外壳/片段，属性 HTML 与内部
 * 渲染结果由调用方预组装后传入，避免共享层反向依赖两侧上下文。 */
import fs from 'node:fs';
import { parse } from 'node-html-parser';
import { renderFragment } from '../template/build/katex.mjs';
import { NOTE_VARIANT } from './constants.mjs';
import { esc } from './format.mjs';

/* 答案折叠外壳：summary 触发文案与正文 body 两侧一致。 */
export function renderAnswerShell(innerHtml, attrsHtml) {
  return (
    `<details class="mlp-answer answer"${attrsHtml}>\n` +
    `<summary data-open-label="展开解析" data-close-label="收起解析"></summary>\n` +
    `<div class="mlp-answer-body answer-body">${innerHtml}</div>\n</details>`
  );
}

/* 注记外壳：变体映射由调用方解析（NOTE_VARIANT），这里只拼外壳。 */
export function renderNoteShell(innerHtml, attrsHtml, variant, subtypeAttr) {
  return (
    `<div class="mlp-note mlp-note--${variant} note ${subtypeAttr}"${attrsHtml}>` +
    `<span class="mlp-n-icon n-icon" aria-hidden="true"></span>` +
    `<div class="mlp-note-body n-body">${innerHtml}</div></div>`
  );
}

/* 卡片外壳：secLabel 由调用方预组装（正文侧含 data-num 等额外属性）。 */
export function renderCardShell(innerHtml, attrsHtml, secLabelHtml) {
  return `<section class="mlp-card card"${attrsHtml}>\n${secLabelHtml}${innerHtml}\n</section>`;
}

/* 通用盒子外壳（fbox / summary 复用同一外壳）。 */
export function renderFboxShell(innerHtml, attrsHtml) {
  return `<div class="mlp-fbox fbox"${attrsHtml}>${innerHtml}</div>`;
}

export function renderMapShell(innerHtml, attrsHtml) {
  return `<div class="mlp-map map-box"${attrsHtml}>${innerHtml}</div>`;
}

export function renderSignatureShell(innerHtml, attrsHtml) {
  return `<div class="mlp-signature signature"${attrsHtml}>${innerHtml}</div>`;
}

/* 表格外壳回填：内部 HTML 已是渲染后的 <table>…；开标签缺 class 时补 mlp-table，
 * 再挂上块属性。正文侧与汇总侧同一实现。 */
export function applyTableShell(innerHtml, attrsHtml) {
  const html = innerHtml.trim();
  const openEnd = html.indexOf('>');
  let open = html.slice(0, openEnd);
  const rest = html.slice(openEnd);
  if (!/class=/.test(open)) open += ' class="mlp-table"';
  open += attrsHtml;
  return open + rest;
}

/* 缺图占位外壳：figs 为图号数组，captionHtml 为预渲染图注（可空）。 */
export function renderFigurePlaceholder(figures, captionHtml, attrsHtml) {
  const figs = figures || [];
  const cap = captionHtml ? `<figcaption class="mlp-fig-caption">${captionHtml}</figcaption>` : '';
  return (
    `<figure class="mlp-figure"${attrsHtml} data-fig="${esc(figs.join(' '))}">` +
    `<div class="mlp-fig-frame"><span class="mlp-fig-id">${esc(figs.join(' · '))}</span>` +
    `<span class="mlp-fig-note">缺图，待补</span></div>${cap}</figure>`
  );
}

/* 语义标注（TK-116）：正文与汇总页共用同一组正则，避免结构选择器漂移。 */
export function annotateSemantics(html) {
  return html
    .replace(/<p>\(([A-E])\)/g, '<p class="mlp-opt">($1)')
    .replace(/(<div class="ans-badge mlp-ans-badge">答案<\/div>)<div>/g, '$1<div class="mlp-verdict">');
}

/* 例题题干（example-body 首个无类 div）标 .mlp-stem，两侧只在例题正文调用。 */
export function annotateExampleStem(html) {
  return html.replace(/<div>(?![^<]*class=)/, '<div class="mlp-stem">');
}

/* 块类型到局部 renderer 的单源分派表（TK-117）。attrs 与 example 头部等差异留在调用方。 */
const BLOCK_RENDERER_KEYS = Object.freeze({
  card: 'card',
  example: 'example',
  answer: 'answer',
  note: 'note',
  fbox: 'fbox',
  summary: 'fbox',
  'map-box': 'mapBox',
  table: 'table',
  'figure-placeholder': 'figurePlaceholder',
  signature: 'signature',
});

export function renderMappedBlock(block, renderers, fallback) {
  const key = BLOCK_RENDERER_KEYS[block.type];
  const renderer = key && renderers[key];
  return renderer ? renderer(block) : fallback(block);
}

/* chrome 单模板加载与槽位组装（TK-118）：build 与 digest 共用去注释、槽位替换、
 * 双风格标记和残留校验；digest 可把 CONTENT 留作 head/tail 的分片边界。 */
export function loadChrome(file) {
  return fs.readFileSync(file, 'utf8').replace(/<!--[\s\S]*?-->/g, '');
}

export function assembleChrome(chrome, slots, options = {}) {
  let out = chrome;
  for (const [key, value] of Object.entries(slots)) {
    if (options.splitContent && key === 'CONTENT') continue;
    out = out.split(`{{${key}}}`).join(value);
  }
  if (options.dual) out = out.replace('<body>', '<body class="mlp-dual">');
  const leftover = out.match(/\{\{[A-Z_]+\}\}/g);
  if (leftover && !(options.splitContent && leftover.length === 1 && leftover[0] === '{{CONTENT}}')) {
    throw new Error('未替换槽位：' + leftover.join(', '));
  }
  if (!options.splitContent) return { html: out };
  const token = '{{CONTENT}}';
  const at = out.indexOf(token);
  if (at < 0) throw new Error('digest chrome 缺少 CONTENT 槽位');
  return { head: out.slice(0, at), tail: out.slice(at + token.length) };
}

/* ── 正文渲染上下文（W23/D62 由 template/build/build.mjs 迁入；函数体逐字未改，供 build 与 export 共用） ── */
/* ── 解析/合成缓存（TK-27 / D9-#14）：同一讲次内相同 HTML 片段只 parse / 渲染一次，
 * 缓存命中计入统计，供去重对照用例（TK-41）判定重复遍历计数下降。 ── */
export function createParseCache() {
  const docs = new Map();
  const rendered = new Map();
  const stats = { parseCalls: 0, cacheHits: 0, renderCalls: 0, renderHits: 0 };
  return {
    stats,
    parse(html) {
      if (docs.has(html)) {
        stats.cacheHits++;
        return docs.get(html);
      }
      stats.parseCalls++;
      const doc = parse(html);
      docs.set(html, doc);
      return doc;
    },
    render(html) {
      if (rendered.has(html)) {
        stats.renderHits++;
        return rendered.get(html);
      }
      stats.renderCalls++;
      const r = renderFragment(html);
      rendered.set(html, r);
      return r;
    },
  };
}

/* ── 版面渲染 ── */
export function createRenderContext(content, cache) {
  const byId = new Map(content.blocks.map((b) => [b.id, b]));
  const usedClasses = new Set();
  const mathErrors = [];
  let mathCount = 0;

  function renderHtml(html) {
    const r = cache.render(html);
    for (const c of r.usedClasses) usedClasses.add(c);
    mathCount += r.mathCount;
    mathErrors.push(...r.errors);
    return annotateSemantics(r.html);
  }

  function renderSegs(block) {
    return block.content
      .map((s) => {
        if (s.k === 'html') return renderHtml(s.html);
        return renderBlock(byId.get(s.id));
      })
      .join('\n');
  }

  function attrs(block, extra) {
    return (
      ` id="${esc(block.anchor)}" data-block-id="${esc(block.id)}" data-block-type="${esc(block.type)}"` +
      (block.subtype ? ` data-subtype="${esc(block.subtype)}"` : '') +
      (extra || '')
    );
  }

  function renderBlock(b) {
    if (!b) return '';
    return renderMappedBlock(
      b,
      {
        card(block) {
          const num = block.data && block.data.num ? ` data-num="${esc(block.data.num)}"` : '';
          const secLabel =
            block.data && block.data.secLabel
              ? `<div class="mlp-sec-label sec-label">${esc(block.data.secLabel)}</div>`
              : '';
          return renderCardShell(renderSegs(block), attrs(block, num), secLabel);
        },
        example(block) {
          const d = block.data || {};
          let body = block.bodyHtml ? renderHtml(block.bodyHtml) : '';
          body = annotateExampleStem(body);
          const head =
            `<div class="mlp-example-head example-head"><span class="mlp-ex-title ex-title">` +
            `${esc(block.label || block.title)}</span>` +
            `<span class="mlp-ex-meta flex-center"><span class="mlp-ex-star ex-star" data-diff="${esc(d.difficulty || '')}">${esc(d.stars || '')}</span>` +
            `<button class="mlp-wb-add wb-add" type="button" data-target="${esc(block.anchor)}" ` +
            `data-block-id="${esc(block.id)}" disabled title="错题本由面板提供">＋ 错题本</button></span></div>`;
          return (
            `<article class="mlp-example example"${attrs(block)}>\n${head}\n` +
            `<div class="mlp-example-body example-body">${body}</div>\n${renderSegs(block)}\n</article>`
          );
        },
        answer: (block) => renderAnswerShell(renderSegs(block), attrs(block)),
        note(block) {
          const variant = NOTE_VARIANT[block.subtype] || 'info';
          const subtypeAttr = block.subtype ? esc(block.subtype) : '';
          return renderNoteShell(renderSegs(block), attrs(block), variant, subtypeAttr);
        },
        fbox: (block) => renderFboxShell(renderSegs(block), attrs(block)),
        mapBox: (block) => renderMapShell(renderSegs(block), attrs(block)),
        table: (block) => applyTableShell(renderSegs(block), attrs(block)),
        figurePlaceholder(block) {
          const figs = (block.data && block.data.figures) || [];
          const cap = block.captionHtml ? renderHtml(block.captionHtml) : '';
          return renderFigurePlaceholder(figs, cap, attrs(block));
        },
        signature: (block) => renderSignatureShell(renderSegs(block), attrs(block)),
      },
      renderSegs,
    );
  }

  const roots = content.blocks.filter((b) => b.parent === null).sort((a, b) => a.order - b.order);
  const contentHtml = roots.map(renderBlock).join('\n\n');

  return { contentHtml, usedClasses, mathErrors, mathCount };
}
