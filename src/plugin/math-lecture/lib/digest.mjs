/* 题目汇总页：把全部例题 + 错题聚合成一份自包含双风格 HTML，供面板 iframe srcdoc 显示。
 *
 * 复用构建期同一条管线：
 *   - 公式：src/template/build/katex.mjs 的 renderFragment（KaTeX 0.16.9 静态 HTML，
 *     根元素带 data-latex）与 buildCssSubset（用到的 woff2 内联为 data URI）；
 *   - 风格：src/template/styles/generated/dual.css（lecture-paper / host 两套规则同文件，
 *     按 html[data-mlp-pack] 切换）、lecture-paper/chrome.html 骨架（含
 *     #mlp-pack-toggle / #mlp-theme-toggle / #mlp-progress / #mlp-back-to-top 挂点）、
 *     reading-core.js 阅读脚本（切换、目录跳转、答案折叠动画）。
 * 本文件只读这些资源，不修改它们；汇总页内不写任何外部 URL，零 CDN。
 *
 * 汇总数据走 listExamples / wrongbook sidecar 同一条取数路径（见 query.mjs）。 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderFragment, buildCssSubset } from './katex.mjs';
import { normalizeChapterId } from '../vendor/shared/recognition.mjs';
import { esc } from '../vendor/shared/format.mjs';
import { NOTE_VARIANT, DIFFICULTY_LABEL } from '../vendor/shared/constants.mjs';
import { MATH_SUBJECT } from '../vendor/math/subject.mjs';
import {
  renderAnswerShell,
  renderNoteShell,
  renderCardShell,
  renderFboxShell,
  renderMapShell,
  renderSignatureShell,
  applyTableShell,
  renderFigurePlaceholder,
  annotateSemantics,
  annotateExampleStem,
  renderMappedBlock,
  loadChrome,
  assembleChrome,
} from '../vendor/shared/block-render.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PACKAGE_ROOT = path.resolve(__dirname, '..'); /* TK-27：包根锚点，资产已 vendor 入包 */
const STYLES_DIR = path.join(PACKAGE_ROOT, 'vendor/template/styles');

/* UX-2：汇总页「看讲义」显式入口样式（随 HEAD_EXTRA 内嵌，不进面板样式域）。
 * 入口是题目头部唯一的回跳入口；答案折叠/题干文字点击只展开，不跳转。 */
const DIGEST_OPEN_CSS = `
.mlp-example-head .mlp-digest-open {
  margin-left: var(--mlp-sp-2, 0.25rem);
  font-size: var(--mlp-fs-tiny, 0.75rem);
  color: var(--mlp-link, var(--dsw-alias-link, rgb(65, 118, 230)));
  text-decoration: none;
  white-space: nowrap;
}
.mlp-example-head .mlp-digest-open:hover {
  text-decoration: underline;
}
`;

/* 块属性：汇总页锚点 id 用 lectureKey+blockId 组合（digest-<key>-<blockId>），
 * 与讲次正文里的 anchor 区分开；data-lecture / data-block 供面板回跳正文。 */
function digestId(lectureKey, blockId) {
  return `digest-${lectureKey}-${blockId}`;
}

/* 组装一讲的渲染上下文：按 id 索引块，renderBlock 与 build.mjs 的块写法一致。 */
function createRenderer(content, ctx) {
  const byId = new Map(content.blocks.map((b) => [b.id, b]));

  function renderHtml(html) {
    const r = renderFragment(html || '');
    for (const c of r.usedClasses) ctx.usedClasses.add(c);
    ctx.mathCount += r.mathCount;
    ctx.mathErrors.push(...r.errors);
    return annotateSemantics(r.html);
  }

  function renderSegs(block) {
    return (block.content || [])
      .map((s) => {
        if (s.k === 'html') return renderHtml(s.html);
        return renderBlock(byId.get(s.id));
      })
      .join('\n');
  }

  function attrs(block) {
    return (
      ` data-block-id="${esc(block.id)}" data-block-type="${esc(block.type)}"` +
      (block.subtype ? ` data-subtype="${esc(block.subtype)}"` : '')
    );
  }

  function renderBlock(b) {
    if (!b) return '';
    return renderMappedBlock(
      b,
      {
        card(block) {
          const secLabel =
            block.data && block.data.secLabel
              ? `<div class="mlp-sec-label sec-label">${esc(block.data.secLabel)}</div>`
              : '';
          return renderCardShell(renderSegs(block), attrs(block), secLabel);
        },
        answer: (block) => renderAnswerShell(renderSegs(block), attrs(block)),
        note(block) {
          const variant = NOTE_VARIANT[block.subtype] || 'info';
          return renderNoteShell(renderSegs(block), attrs(block), variant, esc(block.subtype || ''));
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

  return { renderHtml, renderSegs, renderBlock, byId };
}

/* content 读取 memo：同一次构建内 collect 与 build 共享，每讲只读一次（D9-#11 消除双读）。 */
function contentMemo(store, contentCache) {
  const memo = contentCache instanceof Map ? contentCache : new Map();
  return {
    memo,
    read(key) {
      if (memo.has(key)) return memo.get(key);
      const content = store.readContent(key);
      memo.set(key, content);
      return content;
    },
  };
}

/* 汇总范围：例题 + 错题去重。
 * filter = {scope:'all'|'examples'|'wrongbook', lecture, chapter, difficulty}，缺省全部。
 * 错题判定沿用 wrongbook sidecar 的 entries（同 lecture+blockId 只出现一次）。 */
export function collectDigestItems(store, filter = {}, contentCache) {
  const f = filter && typeof filter === 'object' ? filter : {};
  const scope = ['all', 'examples', 'wrongbook'].includes(f.scope) ? f.scope : 'all';
  const memo = contentMemo(store, contentCache);
  const wb = store.readSidecar('wrongbook');
  const wbEntries = Array.isArray(wb.entries) ? wb.entries : [];
  const wrongSet = new Map(wbEntries.map((e) => [`${e.lecture}:${e.blockId}`, e]));

  const index = store.readIndex();
  const chapters = new Map((index.chapters || []).map((c) => [c.id, c]));
  const lectureFilter = f.lecture != null && f.lecture !== '' ? String(f.lecture) : '';
  const chapterFilter = f.chapter != null && f.chapter !== '' ? String(f.chapter) : '';
  const difficultyFilter = f.difficulty != null && f.difficulty !== '' ? String(f.difficulty) : '';

  const items = [];
  const seen = new Set();
  const contentMeta = [];

  function push(lec, block, wrongEntry) {
    const key = `${lec.key}:${block.id}`;
    if (seen.has(key)) return;
    if (difficultyFilter && (!block.data || block.data.difficulty !== difficultyFilter)) return;
    seen.add(key);
    items.push({
      lectureKey: lec.key,
      lectureNumber: lec.number,
      lectureTitle: lec.title || '',
      chapterId: normalizeChapterId(lec.chapterId),
      chapterTitle: (chapters.get(normalizeChapterId(lec.chapterId)) || {}).title || '',
      block,
      wrong: wrongEntry || null,
    });
  }

  for (const lec of index.lectures) {
    if (lectureFilter && lec.key !== lectureFilter && lec.number !== Number(lectureFilter)) continue;
    if (chapterFilter && lec.chapterId !== chapterFilter) continue;
    const content = memo.read(lec.key);
    if (!content) continue;
    contentMeta.push({ key: lec.key, blocks: content.blocks.length, bytes: JSON.stringify(content).length });
    if (scope !== 'wrongbook') {
      for (const b of content.blocks) {
        if (b.type !== 'example') continue;
        push(lec, b, wrongSet.get(`${lec.key}:${b.id}`));
      }
    }
    if (scope !== 'examples') {
      for (const e of wbEntries) {
        if (e.lecture !== lec.key) continue;
        const block = content.blocks.find((b) => b.id === e.blockId);
        if (!block) continue;
        push(lec, block, e);
      }
    }
  }
  return { items, wrongbookRevision: wb.revision || 0, scope, contentMeta };
}

/* NX-02：按**显式选择集**取数（集合文档渲染，§2.4 digest.renderCollection）。
 * 与 collectDigestItems 同一条渲染管线的输入形态：items 元素字段逐字相同（lectureKey/
 * lectureNumber/lectureTitle/chapterId/chapterTitle/block/wrong），故后续分组、渲染、
 * 统计、分片全部复用既有实现，不另立一份渲染路径。
 * 与筛选口径的差别只有三处：顺序按选择集给（不按讲次重排）、条目判重（同块只渲染一次）、
 * 缺失块/缺失讲次进 warnings 而不是静默跳过（§2.4：缺失块跳过并在 warnings 列出）。 */
export function collectCollectionItems(store, selection, contentCache) {
  const memo = contentMemo(store, contentCache);
  const wb = store.readSidecar('wrongbook');
  const wbEntries = Array.isArray(wb.entries) ? wb.entries : [];
  const wrongSet = new Map(wbEntries.map((e) => [`${e.lecture}:${e.blockId}`, e]));
  const index = store.readIndex();
  const chapters = new Map((index.chapters || []).map((c) => [c.id, c]));
  const lectures = new Map((index.lectures || []).map((l) => [l.key, l]));
  const items = [];
  const warnings = [];
  const contentMeta = [];
  const seen = new Set();
  const counted = new Set();
  for (const raw of Array.isArray(selection) ? selection : []) {
    const lectureKey = raw && raw.lecture;
    const blockId = raw && raw.blockId;
    const key = `${lectureKey}:${blockId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const lec = lectures.get(lectureKey);
    if (!lec) {
      warnings.push({ lecture: lectureKey, blockId, reason: 'lecture-not-found' });
      continue;
    }
    const content = memo.read(lectureKey);
    if (!content) {
      warnings.push({ lecture: lectureKey, blockId, reason: 'content-missing' });
      continue;
    }
    if (!counted.has(lectureKey)) {
      counted.add(lectureKey);
      contentMeta.push({
        key: lectureKey,
        blocks: (content.blocks || []).length,
        bytes: JSON.stringify(content).length,
      });
    }
    const block = (content.blocks || []).find((b) => b.id === blockId);
    if (!block) {
      warnings.push({ lecture: lectureKey, blockId, reason: 'block-not-found' });
      continue;
    }
    const chapterId = normalizeChapterId(lec.chapterId);
    items.push({
      lectureKey,
      lectureNumber: lec.number,
      lectureTitle: lec.title || '',
      chapterId,
      chapterTitle: (chapters.get(chapterId) || {}).title || '',
      block,
      wrong: wrongSet.get(key) || null,
    });
  }
  return { items, wrongbookRevision: wb.revision || 0, scope: 'all', contentMeta, warnings, selection };
}

/* 集合目录（§2.4 output.toc）：章 → 讲 → 题三级的行形态，id 是文档内锚点
 * digest-<lecture>-<blockId>（与条目 id 无关），与正文 section/article 的 id 同源。 */
export function buildCollectionToc(collected) {
  const { groups } = groupLectures(collected.items || []);
  return groups.map((g) => ({
    lecture: g.lectureKey,
    lectureNumber: g.lectureNumber,
    lectureTitle: g.lectureTitle,
    chapterId: g.chapterId,
    chapterTitle: g.chapterTitle,
    items: g.items.map((item) => ({
      blockId: item.block.id,
      label: item.block.label || item.block.title || item.block.id,
      id: digestId(g.lectureKey, item.block.id),
    })),
  }));
}

/* 按章 → 讲次分组，目录与正文共用同一顺序（TK-74 拆分段）。 */
function groupLectures(items) {
  const groups = [];
  const groupByKey = new Map();
  for (const item of items) {
    let g = groupByKey.get(item.lectureKey);
    if (!g) {
      g = {
        lectureKey: item.lectureKey,
        lectureNumber: item.lectureNumber,
        lectureTitle: item.lectureTitle,
        chapterId: item.chapterId,
        chapterTitle: item.chapterTitle,
        items: [],
      };
      groupByKey.set(item.lectureKey, g);
      groups.push(g);
    }
    g.items.push(item);
  }
  const chapterStats = [];
  const chapterById = new Map();
  for (const g of groups) {
    let c = chapterById.get(g.chapterId);
    if (!c) {
      c = { chapterId: g.chapterId, chapterTitle: g.chapterTitle, count: 0, lectures: [] };
      chapterById.set(g.chapterId, c);
      chapterStats.push(c);
    }
    c.count += g.items.length;
    c.lectures.push(g);
  }
  return { groups, chapterStats };
}

/* 渲染一讲的 section（含 h2 标题与全部例题 article）。 */
function renderLectureSection(g, renderer) {
  const sectionId = `digest-lec-${g.lectureKey}`;
  let html = `<section class="mlp-digest-lecture" id="${esc(sectionId)}" data-lecture="${esc(g.lectureKey)}">\n`;
  html += `<h2 class="mlp-digest-lecture-title">第${g.lectureNumber}讲<span class="mlp-accent"> ${esc(g.lectureTitle)}</span><span class="mlp-digest-count"> ${g.items.length} 题</span></h2>\n`;
  for (const item of g.items) {
    const b = item.block;
    const d = b.data || {};
    const id = digestId(g.lectureKey, b.id);
    const diffLabel = DIFFICULTY_LABEL[d.difficulty] || d.difficulty || '';
    const wrongBadge = item.wrong
      ? `<span class="mlp-digest-wrong" data-mastered="${item.wrong.mastered ? 'true' : 'false'}">错题${item.wrong.mastered ? ' · 已掌握' : ''}</span>`
      : '';
    /* UX-2：题目头部的显式回跳入口（data-mlp-open）；桥只认这个入口回报 digest-open，
     * 答案折叠与题干点击不再连带跳转。href 指向自身锚点，桥拦截默认行为，不发生页内跳转。 */
    const opener = `<a class="mlp-digest-open" data-mlp-open href="#${esc(id)}" aria-label="查看本题对应讲义：${esc(g.lectureTitle || '')}">看讲义</a>`;
    const head =
      `<div class="mlp-example-head example-head"><span class="mlp-ex-title ex-title">${renderer.renderHtml(esc(b.label || b.title || b.id))}</span>` +
      `<span class="mlp-ex-meta flex-center">` +
      (diffLabel
        ? `<span class="mlp-digest-diff" data-diff="${esc(d.difficulty || '')}">${esc(diffLabel)}</span>`
        : '') +
      `<span class="mlp-ex-star ex-star" data-diff="${esc(d.difficulty || '')}">${esc(d.stars || '')}</span>` +
      wrongBadge +
      opener +
      `</span></div>`;
    let body = b.bodyHtml ? renderer.renderHtml(b.bodyHtml) : '';
    body = annotateExampleStem(body);
    const children = renderer.renderSegs(b);
    html += `<article class="mlp-example example mlp-digest-item" id="${esc(id)}" data-lecture="${esc(g.lectureKey)}" data-block="${esc(b.id)}" data-anchor="${esc(b.anchor || '')}" data-block-type="example" data-chapter="${esc(g.chapterId)}">\n`;
    html += `${head}\n<div class="mlp-example-body example-body">${body}</div>\n${children}\n</article>\n`;
  }
  html += `</section>\n`;
  return html;
}

/* 目录：章统计 + 讲次跳转，页内锚点。 */
function buildTocHtml(chapterStats) {
  return chapterStats
    .map((c) => {
      const rows = c.lectures
        .map(
          (g) =>
            `<a class="mlp-toc-item mlp-toc-l2" href="#digest-lec-${esc(g.lectureKey)}"><span class="mlp-ch-no ch-no">${g.lectureNumber}</span> 第${g.lectureNumber}讲 · ${esc(g.lectureTitle)}（${g.items.length}）</a>`,
        )
        .join('\n');
      return `<div class="mlp-digest-chapter"><div class="mlp-sidebar-label">${esc(c.chapterTitle || c.chapterId || '未分章')} · ${c.count} 题</div>\n${rows}</div>`;
    })
    .join('\n');
}

function scopeLabel(scope) {
  return scope === 'examples' ? '例题' : scope === 'wrongbook' ? '错题' : '例题 + 错题';
}

/* 页头元信息条。 */
function buildHeroMeta(items, groups, chapterStats, scope, wrongCount, mathCount) {
  const label = scopeLabel(scope);
  return [
    `<span>范围：${esc(label)}</span>`,
    `<span>共 ${items.length} 题</span>`,
    `<span>覆盖 ${groups.length} 讲 / ${chapterStats.length} 章</span>`,
    wrongCount ? `<span>含错题 ${wrongCount} 题</span>` : '',
    `<span>公式 ${mathCount} 处已预渲染</span>`,
  ]
    .filter(Boolean)
    .join('');
}

/* 汇总统计条：总数 + 按章分布，正文顶部一页看全。 */
function buildStatsBar(items, chapterStats, groups, scopeLabel) {
  return (
    `<section class="mlp-digest-stats mlp-card card" id="digest-stats"><div class="mlp-sec-label sec-label">汇总统计</div>` +
    `<p>本页共 <strong>${items.length}</strong> 题（${esc(scopeLabel)}），分布在 ${chapterStats.length} 章、${groups.length} 讲。点击右侧目录可跳到对应讲次。</p>` +
    `<table class="mlp-table"><thead><tr><th>章</th><th>讲次</th><th>题数</th></tr></thead><tbody>` +
    chapterStats
      .map(
        (c) =>
          `<tr><td>${esc(c.chapterTitle || c.chapterId || '未分章')}</td><td>${c.lectures.map((g) => `第${g.lectureNumber}讲`).join('、')}</td><td>${c.count}</td></tr>`,
      )
      .join('') +
    `</tbody></table></section>`
  );
}

/* 渲染单讲 section（同步/异步两条路径共用）；ctx 累积 usedClasses/mathCount/mathErrors。
 * 内容缺失返回 null，由调用方跳过（与既有 continue 语义一致）。 */
function renderDigestSection(g, memo, ctx) {
  const content = memo.read(g.lectureKey);
  if (!content) return null;
  const renderer = createRenderer(content, ctx);
  return { lectureKey: g.lectureKey, html: renderLectureSection(g, renderer), count: g.items.length };
}

/* head/tail/statsBar/stats 组装（同步/异步共用，逐字保留原实现）：
 * 字体按全部讲次 usedClasses 并集经 buildCssSubset 内嵌，不做任何字符串拼接。 */
function finalizeDigestDocument(items, groups, chapterStats, scope, ctx, itemHtml) {
  const tocHtml = buildTocHtml(chapterStats);
  const wrongCount = items.filter((i) => i.wrong).length;
  const heroMeta = buildHeroMeta(items, groups, chapterStats, scope, wrongCount, ctx.mathCount);
  const label = scopeLabel(scope);
  const statsBar = buildStatsBar(items, chapterStats, groups, label);

  const subset = buildCssSubset(ctx.usedClasses);
  const dualCss = fs.readFileSync(path.join(STYLES_DIR, 'dual.css'), 'utf8');
  const chrome = loadChrome(path.join(STYLES_DIR, 'lecture-paper', 'chrome.html'));
  const readingCore = fs.readFileSync(path.join(STYLES_DIR, 'reading-core.js'), 'utf8');

  const slots = {
    THEME_ATTR: ' data-mlp-packs="lecture-paper host"',
    /* 汇总标题/描述（TK-169 S2⑧）：模板与学科名收敛到 subject 描述符（digest.title/description，
     * {count}/{scope}/{subject} 插值），不再就地手写字面量；插值结果与改造前逐字一致。 */
    TITLE: esc(
      MATH_SUBJECT.digest.title
        .split('{count}')
        .join(String(items.length))
        .split('{scope}')
        .join(label)
        .split('{subject}')
        .join(MATH_SUBJECT.displayName.zh),
    ),
    DESCRIPTION: esc(
      MATH_SUBJECT.digest.description
        .split('{count}')
        .join(String(items.length))
        .split('{scope}')
        .join(label)
        .split('{subject}')
        .join(MATH_SUBJECT.displayName.zh),
    ),
    STYLE_CSS: dualCss,
    HEAD_EXTRA: `<style>\n${subset.css}\n${DIGEST_OPEN_CSS}\n</style>`,
    LECTURE_NO: '汇',
    EYEBROW: '考研数学基础 30 讲 · 高等数学分册',
    LECTURE_LABEL: '题目',
    LECTURE_TITLE: '汇总',
    SUBTITLE: esc(`全部${label}汇总在一页，含题干、答案与解析。公式已预渲染，双风格可切换。`),
    HERO_META: heroMeta,
    TOC: tocHtml,
    CONTENT: '', // 由 head/body/tail 三段拼装，支持按题目块分片
    FOOT_EXTRA: `<script>\n${readingCore}\n</script>`,
  };
  const { head, tail } = assembleChrome(chrome, slots, { dual: true, splitContent: true });

  const stats = {
    items: items.length,
    wrongItems: wrongCount,
    lectures: groups.length,
    chapters: chapterStats.length,
    mathCount: ctx.mathCount,
    mathErrors: ctx.mathErrors,
    katexCss: subset.stats,
    scope,
  };
  return { head, tail, statsBar, itemHtml, stats };
}

/* 同步构建：既有契约，直接返回文档对象（tk2/tk112 等直接同步调用方不受影响）。 */
function buildDigestDocumentSync(store, collected, contentCache) {
  const { items, scope } = collected;
  const memo = contentMemo(store, contentCache);
  const ctx = { usedClasses: new Set(), mathCount: 0, mathErrors: [] };
  const { groups, chapterStats } = groupLectures(items);
  const itemHtml = [];
  for (const g of groups) {
    const section = renderDigestSection(g, memo, ctx);
    if (section) itemHtml.push(section);
  }
  return finalizeDigestDocument(items, groups, chapterStats, scope, ctx, itemHtml);
}

/* 异步构建（TK-29 / D9-#1,D9-#14）：每讲渲染后 await yieldFn() 让出事件循环，
 * 避免整篇 KaTeX 渲染独占事件循环。渲染顺序与 ctx 累积同同步路径，产物逐字节一致。 */
async function buildDigestDocumentAsync(store, collected, contentCache, yieldFn) {
  const { items, scope } = collected;
  const memo = contentMemo(store, contentCache);
  const ctx = { usedClasses: new Set(), mathCount: 0, mathErrors: [] };
  const { groups, chapterStats } = groupLectures(items);
  const itemHtml = [];
  for (const g of groups) {
    const section = renderDigestSection(g, memo, ctx);
    if (section) itemHtml.push(section);
    await yieldFn();
  }
  return finalizeDigestDocument(items, groups, chapterStats, scope, ctx, itemHtml);
}

/* 把汇总条目渲染成完整 HTML 文档。返回 {head, tail, statsBar, itemHtml[], stats}，
 * 分片时 head+首片+tail 由调用方按 itemHtml 边界拼装。
 * 传入 yieldFn（如 () => new Promise(setImmediate)）时返回 Promise，按讲次边界让出事件循环；
 * 不传时保持同步返回对象（向后兼容）。filter 参数沿用既有签名（正文取数已由 collected 决定）。 */
export function buildDigestDocument(store, collected, _filter = {}, contentCache, yieldFn) {
  if (typeof yieldFn === 'function') return buildDigestDocumentAsync(store, collected, contentCache, yieldFn);
  return buildDigestDocumentSync(store, collected, contentCache);
}

/* 整页拼装：统计条 + 全部讲次 section。 */
export function assembleDigest(built) {
  return built.head + built.statsBar + '\n' + built.itemHtml.map((s) => s.html).join('\n') + '\n' + built.tail;
}
