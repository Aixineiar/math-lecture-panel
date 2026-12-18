/* 跨讲定位查询：解析「第3讲 例3.5」「第三讲例四」「例四/例4」式查询；
 * 另提供跨讲全文检索（正文/注释/答案，块级定位），与例题定位语义平行。 */
import { cnToNumber, normalizeChapterId } from '../vendor/shared/recognition.mjs';
import { LECTURE_TEXT_RE } from '../vendor/shared/constants.mjs';

/* 解析查询串，返回 {lectureNumber?, exampleOrdinal?, exampleLabel?, raw}。
 * 中文数字经 cnToNumber 归一（三→3、十五→15），讲次与例题编号可组合出现。
 * 模块内私有（TK-52：原死导出收回；仅 locate 内部消费）。 */
function parseQuery(text) {
  const out = { raw: text };
  const lec = text.match(LECTURE_TEXT_RE);
  if (lec) out.lectureNumber = cnToNumber(lec[1]);
  const ex = text.match(/例\s*([0-9一二两三四五六七八九十.]+)|习\s*题\s*([0-9一二两三四五六七八九十.]+)/);
  if (ex) {
    const token = (ex[1] || ex[2] || '').trim();
    if (token.includes('.')) {
      out.exampleLabel = token; // 形如 3.5
      const parts = token.split('.');
      out.lectureNumber = out.lectureNumber ?? Number(parts[0]);
      out.exampleOrdinal = Number(parts[1]);
    } else {
      out.exampleOrdinal = cnToNumber(token);
    }
  }
  return out;
}

/* 取一讲的块清单：构建期 manifest 优先，缺失时回退内容源 content.json。
 * 运行时与离线直调因此读同一份内容，取数不依赖 out/data 是否已重建。 */
function exampleBlocks(store, lec) {
  const manifest = store.readManifest(lec.key);
  if (manifest && Array.isArray(manifest.blocks) && manifest.blocks.length) return manifest.blocks;
  const content = store.readContent(lec.key);
  return content ? content.blocks : [];
}

/* ---------------- 例题定位索引（首查惰性构建，按 Store 实例缓存） ---------------- */

const queryCache = new WeakMap();

/* 索引失效口径（TK-100，D11-#5）：缓存键含 Store 的派生数据版本号，index/manifest/content
 * 任一在运行期变更即失效重建，供数跟随新块 id。只读替身无探测方法时按实例缓存（原口径）。 */
function dataVersionOf(store) {
  return typeof store.probeDataVersion === 'function' ? store.probeDataVersion() : store.dataVersion;
}

function getQueryIndex(store) {
  const version = dataVersionOf(store);
  const cached = queryCache.get(store);
  if (cached && cached.version === version) return cached.idx;
  const index = store.readIndex();
  const lectures = Array.isArray(index.lectures) ? index.lectures : [];
  const examples = [];
  for (const lec of lectures) {
    const blocks = exampleBlocks(store, lec);
    for (const b of blocks) {
      if (b.type !== 'example') continue;
      const labelMatch = (b.label || '').match(/(\d+)\.(\d+)/);
      examples.push({
        lectureKey: lec.key,
        lectureNumber: lec.number,
        chapterId: normalizeChapterId(lec.chapterId),
        blockId: b.id,
        anchor: b.anchor,
        label: b.label || '',
        title: b.title || '',
        ordinal: labelMatch ? Number(labelMatch[2]) : b.data && b.data.index != null ? b.data.index : null,
        data: b.data || {},
      });
    }
  }
  const byLecture = new Map();
  examples.forEach((e, i) => {
    if (!byLecture.has(e.lectureNumber)) byLecture.set(e.lectureNumber, []);
    byLecture.get(e.lectureNumber).push(i);
  });
  const idx = { lectures, examples, byLecture };
  queryCache.set(store, { version, idx });
  return idx;
}

/* 在索引与块清单里定位查询，返回 {query, candidates, count, total, stats}。
 * ST-50（W19）：修前三份候选字段（candidates/hits/items）指向同一数组，一次调用把同一批
 * 数据写三遍（报告 §5.3，11.9 KB 回 20 行）。现只保留 candidates 一份，count 为本批条数、
 * total 为命中总数（修前两者都只能靠读第三份推）。面板没有消费点（统一查询走
 * queryUnified），wire 参数面（text）不动。
 * stats.indexed=true 表示走索引路径；scanned 为参与打分的例题数，total 为索引例题总数。 */
export function locate(store, text) {
  const q = parseQuery(text);
  const idx = getQueryIndex(store);
  /* 讲次索引剪枝：有序号/标签谓词的条目在打分阶段匹配（与旧遍历语义一致，
   * 不做严格交集——仅讲次命中的例题仍以低分候选返回）。 */
  const pool = q.lectureNumber != null ? idx.byLecture.get(q.lectureNumber) || [] : idx.examples.map((_, i) => i);

  const candidates = [];
  for (const i of pool) {
    const e = idx.examples[i];
    let score = 0;
    if (q.lectureNumber && e.lectureNumber === q.lectureNumber) score += 2;
    if (q.exampleOrdinal != null) {
      const labelNum = (e.label || '').match(/(\d+)\.(\d+)/);
      if (labelNum && Number(labelNum[2]) === q.exampleOrdinal) score += 4;
      if (e.data && e.data.index === q.exampleOrdinal) score += 4;
    }
    if (q.exampleLabel && (e.label || '').replace(/\s/g, '').includes(q.exampleLabel)) score += 4;
    if (score > 0) {
      candidates.push({
        lectureNumber: e.lectureNumber,
        blockId: e.blockId,
        anchor: e.anchor,
        label: e.label,
        title: e.title,
        score,
        /* 面板跳转统一读 lecture（旧字段 lectureKey 已移除，TK-81）。 */
        lecture: e.lectureKey,
        type: 'example',
      });
    }
  }
  candidates.sort((a, b) => b.score - a.score || a.lectureNumber - b.lectureNumber);
  return {
    query: q,
    candidates,
    count: candidates.length,
    total: candidates.length,
    stats: { indexed: true, scanned: pool.length, total: idx.examples.length },
  };
}

/* 全部例题（可按讲次/难度筛选）。
 * ST-55（W22）：返回面收成单份 {items, total}——删除 examples（与 items 同数组）与 count
 * （与 total 同值）两个同值副本；面板渲染层读 items，total 是筛选后的全量条数。
 * 逐字段语义与旧版一致，仅新增 lecture/chapterId/type 便于回跳。 */
export function listExamples(store, { lecture, difficulty } = {}) {
  const idx = getQueryIndex(store);
  const out = [];
  for (const e of idx.examples) {
    if (lecture && e.lectureKey !== lecture && e.lectureNumber !== Number(lecture)) continue;
    /* ST-54（D54）：`unknown` 选「未标注难度」（空值/缺失），其余值维持严格等于——
     * 与 stats.overview / state.snapshot 的 byDifficulty.unknown 同口径。 */
    if (difficulty === 'unknown') {
      if (e.data && e.data.difficulty) continue;
    } else if (difficulty && (!e.data || e.data.difficulty !== difficulty)) continue;
    out.push({
      lectureNumber: e.lectureNumber,
      blockId: e.blockId,
      anchor: e.anchor,
      label: e.label,
      title: e.title,
      difficulty: e.data.difficulty || '',
      stars: e.data.stars || '',
      /* TK-45（A-N-1）：有值才落键（nx-row.mjs:68 的空值约定）。无条件写 solutionAnchor 会
       * 让 400 条里 382 条带 undefined，工具面按值判「非无损 JSON」整份拒收。 */
      ...(e.data.solutionAnchor !== undefined && e.data.solutionAnchor !== null && e.data.solutionAnchor !== ''
        ? { solutionAnchor: e.data.solutionAnchor }
        : {}),
      lecture: e.lectureKey,
      chapterId: e.chapterId,
      type: 'example',
    });
  }
  return { items: out, total: out.length };
}

/* ---------------- 跨讲全文检索（正文/注释/答案，块级定位） ---------------- */

function stripHtml(html) {
  return String(html || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

/* 块纯文本：合并 bodyHtml（例题题干+答案+注记）与 content[].html（note/answer/card/table）。 */
function blockPlaintext(b) {
  const parts = [b.title || '', b.label || ''];
  if (b.bodyHtml) parts.push(b.bodyHtml);
  if (Array.isArray(b.content)) {
    for (const c of b.content) if (c && c.k === 'html' && c.html) parts.push(c.html);
  }
  return stripHtml(parts.join(' '));
}

/* 分词：拉丁/数字整词保留；CJK 序列切 2-gram（单字兜底），大小写不敏感。 */
function tokenize(text) {
  const s = String(text || '').toLowerCase();
  const tokens = new Set();
  const latin = s.match(/[a-z0-9]+/g) || [];
  for (const t of latin) tokens.add(t);
  const cjk = s.match(/[一-鿿]+/g) || [];
  for (const seq of cjk) {
    if (seq.length === 1) tokens.add(seq);
    else for (let i = 0; i < seq.length - 1; i++) tokens.add(seq.slice(i, i + 2));
  }
  return [...tokens];
}

const fulltextCache = new WeakMap();

function getFulltextIndex(store) {
  const version = dataVersionOf(store);
  const cached = fulltextCache.get(store);
  if (cached && cached.version === version) return cached.idx;
  const index = store.readIndex();
  const lectures = Array.isArray(index.lectures) ? index.lectures : [];
  const entries = [];
  const inverted = new Map();
  const push = (token, i) => {
    if (!inverted.has(token)) inverted.set(token, new Set());
    inverted.get(token).add(i);
  };
  for (const lec of lectures) {
    const content = store.readContent(lec.key);
    if (!content || !Array.isArray(content.blocks)) continue;
    for (const b of content.blocks) {
      const text = blockPlaintext(b);
      if (!text) continue;
      const kind =
        b.type === 'example' ? 'example' : b.type === 'answer' ? 'answer' : b.type === 'note' ? 'note' : 'body';
      const entry = {
        lectureKey: lec.key,
        lectureNumber: lec.number,
        lecture: lec.key,
        blockId: b.id,
        anchor: b.anchor,
        type: b.type,
        kind,
        label: b.label || '',
        title: b.title || '',
        text,
      };
      const i = entries.length;
      entries.push(entry);
      for (const t of tokenize(text)) push(t, i);
    }
  }
  const idx = { entries, inverted };
  fulltextCache.set(store, { version, idx });
  return idx;
}

function makeSnippet(plain, query) {
  const lower = plain.toLowerCase();
  let at = -1;
  for (const tok of tokenize(query)) {
    at = lower.indexOf(tok);
    if (at >= 0) break;
  }
  if (at < 0) at = 0;
  const start = Math.max(0, at - 20);
  const end = Math.min(plain.length, at + 60);
  return (start > 0 ? '…' : '') + plain.slice(start, end) + (end < plain.length ? '…' : '');
}

/* 跨讲全文检索：覆盖例题正文/答案/注记、note 注释、answer 解析等全部块类型，
 * 返回块级定位（lecture/blockId/anchor/label/title/snippet/score）。
 * filter = { lecture, type, limit }；type 可按块 type 或 kind 过滤。
 * 索引失效口径（TK-100）：索引按 Store 实例惰性构建，缓存键含 Store.dataVersion；
 * 运行期 content/manifest/index 任一重读即失效重建，内容重建后供数跟随新块 id，无需重启 Host。 */
export function searchFulltext(store, text, filter = {}) {
  const q = String(text || '').trim();
  const idx = getFulltextIndex(store);
  if (!q) {
    return { query: q, total: 0, hits: [], stats: { indexed: true, scanned: idx.entries.length } };
  }
  const qTokens = tokenize(q);
  let pool = null;
  for (const t of qTokens) {
    const set = idx.inverted.get(t);
    if (!set) {
      pool = new Set();
      break;
    }
    pool = pool == null ? new Set(set) : new Set([...pool].filter((i) => set.has(i)));
  }
  const hits = [];
  for (const i of pool || []) {
    const e = idx.entries[i];
    if (filter.lecture && e.lectureKey !== filter.lecture && e.lectureNumber !== Number(filter.lecture)) continue;
    if (filter.type && e.type !== filter.type && e.kind !== filter.type) continue;
    const lower = e.text.toLowerCase();
    let score = 0;
    for (const t of qTokens) if (lower.includes(t)) score += 1;
    if (e.label && lower.includes(e.label.toLowerCase())) score += 1;
    hits.push({
      lectureNumber: e.lectureNumber,
      lecture: e.lectureKey,
      blockId: e.blockId,
      anchor: e.anchor,
      type: e.type,
      kind: e.kind,
      label: e.label,
      title: e.title,
      snippet: makeSnippet(e.text, q),
      score,
    });
  }
  hits.sort((a, b) => b.score - a.score || a.lectureNumber - b.lectureNumber);
  const limit = Number.isFinite(Number(filter.limit)) && Number(filter.limit) > 0 ? Number(filter.limit) : 50;
  return {
    query: q,
    total: hits.length,
    hits: hits.slice(0, limit),
    stats: { indexed: true, scanned: idx.entries.length },
  };
}

/* AIAPI admin.reindex：复用同一份惰性索引；force 清缓存，非 force 命中当前数据版本时零重建。 */
export function reindexIndexes(store, { scope = 'all', force = false } = {}) {
  const started = Date.now();
  const version = dataVersionOf(store);
  const currentExamples = queryCache.get(store);
  const currentFulltext = fulltextCache.get(store);
  const examplesFresh = currentExamples && currentExamples.version === version;
  const fulltextFresh = currentFulltext && currentFulltext.version === version;
  const needed =
    scope === 'all' ? !(examplesFresh && fulltextFresh) : scope === 'examples' ? !examplesFresh : !fulltextFresh;
  if (!force && !needed) {
    return {
      scope,
      rebuilt: false,
      stale: false,
      ...(scope !== 'fulltext' ? { examples: currentExamples.idx.examples.length } : {}),
      ...(scope !== 'examples' ? { terms: currentFulltext.idx.inverted.size } : {}),
      durationMs: Date.now() - started,
    };
  }
  if (force || scope === 'examples' || scope === 'all') queryCache.delete(store);
  if (force || scope === 'fulltext' || scope === 'all') fulltextCache.delete(store);
  const result = { scope, rebuilt: true, stale: false, durationMs: 0 };
  if (scope === 'examples' || scope === 'all') result.examples = getQueryIndex(store).examples.length;
  if (scope === 'fulltext' || scope === 'all') result.terms = getFulltextIndex(store).inverted.size;
  result.durationMs = Date.now() - started;
  return result;
}
