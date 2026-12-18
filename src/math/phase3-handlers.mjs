/* AIAPI 阶段3 host 业务委托（TK-169 S7）：学习数据写（marks/bookmarks/wrongbook/progress/tags）、
 * 批量收判（wrongbook.batchAdd/batchGrade）、覆盖层（edit/drag 既有 kind）、统计与公式源取数、
 * AI 取数汇总、自测（quiz.draw/submit/history）。
 * 骨架口径：tags 五项已真实落地（ST-57 3a / D58；tags kind 由 NX-01 注册，不扩 kind）；
 * quiz 三件用宿主进程内存会话（ST-57 3b / D59，不落 sidecar、重启清空）；export.run 已落真实
 * handler（W23 / D62：覆盖层固化到 out/export/ 新文件，原讲义与 data/ 不动）。
 * client-home（export.print/math.copy/math.zoom）经意图队列由面板执行；面板未接新 UI 的
 * 操作由面板侧既有 client bus 回 client-unavailable/capability-unsupported（消费延 NX-05）。
 * TK-36（D13b 阶段3）：本文件的 handler 只依赖 operations.mjs 的 HostService 显式 interface
 * （JSDoc typedef + 运行时成员集合断言），不 import 具体 service 实现类（本文件对具体类零 import）。 */
import { OperationError, operationError, validateOperationValue } from '../engine/node/ai-bus.mjs';
import { quizEventSummary } from '../engine/node/timeline.mjs';
import { MATH_RE } from '../shared/constants.mjs';
import { createParseCache } from '../shared/block-render.mjs';
import {
  applyDragMoves,
  applyEditOps,
  renderExportedHtml,
  renderLectureContent,
  resolveExportTarget,
} from './export-overlay.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { parse } from 'node-html-parser';

const clone = (value) => JSON.parse(JSON.stringify(value));
const isoNow = () => new Date().toISOString();
const DAY_MS = 24 * 60 * 60 * 1000;
const REVIEW_DAYS = [1, 3, 7, 16, 35, 60];
const CONTAINER_TYPES = new Set(['card', 'example', 'answer']);

/* 读点护栏（TK-4 / TK-5）：与 phase2 同口径——handler 直调同步的 store 读点，
 * `current` 是 thenable 就抛 internal。edit.apply / edit.undo 共用本 writeEnvelope，
 * 从第二条 op 起丢掉之前 op 的清空路径同样被这道护栏覆盖。 */
function syncEnvelope(current, kind) {
  if (current && typeof current.then === 'function') {
    throw new OperationError('internal', `sidecar read for ${kind} returned a thenable; refusing to overwrite`, {
      kind,
    });
  }
  return current;
}

function expectedRevisionOf(env, kind, current) {
  const expected = env.expectedRevision;
  if (expected && expected.kind !== kind)
    throw new OperationError('bad-request', `expectedRevision kind must be ${kind}`, { expected });
  return expected ? expected.revision : current.revision;
}

/* NX-R2：写侧car 提交时透传 operation 名与 env（调用方通道），时间线据此落正确动词与来源；
 * operation 缺省仍按 data.write + service，既有直接调 store 的调用零变化。 */
async function writeEnvelope(service, env, kind, opName, mutate, base) {
  const current = syncEnvelope(service.store.readSidecar(kind), kind);
  /* W4/A-N12：CAS 基准取“做决策时读到的信封”（调用方传入的 base 快照）；未传时用本次刚读的 current。
   * handler 先读 before 再在 writeEnvelope 内重读时，若期间有另一写者提交，base.revision 已过期 →
   * store 锁内 CAS 回 revision-conflict，不再把基于旧 before 的 entry/判重/构造覆盖到新状态上。 */
  const expected = expectedRevisionOf(env, kind, base || current);
  const draft = clone(current);
  const outcome = mutate(draft) || {};
  if (outcome.noop) return { next: current, outcome };
  const next = await service.writeSidecar(kind, draft, expected, {
    operation: { name: opName, kind: 'write' },
    env,
  });
  return { next, outcome };
}

function pushUndo(service, kind, action) {
  service.phase2UndoStacks ||= new Map();
  const stack = service.phase2UndoStacks.get(kind) || [];
  stack.push(action);
  while (stack.length > 64) stack.shift();
  service.phase2UndoStacks.set(kind, stack);
}

function findEntry(draft, id, kind) {
  const entry = (draft.entries || []).find((e) => e.id === id);
  if (!entry) throw new OperationError('not-found', `entry ${id} not in ${kind}`, { id });
  return entry;
}

function publish(service, topic, payload, env) {
  service.intentQueue.publishEvent(topic, payload, { source: env.ctx.caller || 'service', traceId: env.ctx.traceId });
}

/* W3 冻结的 quiz 显式时间线事件（quiz 无 sidecar，不能靠 TimelineWriteMiddleware 派生）：
 * 每次成功的 quiz.draw / quiz.submit 恰好 append 1 条；不传 id 由 TimelineStore 追加编号；
 * 字段 { at, kind:'quiz', op:'draw'|'submit', entryId:sessionId, sessionId, summary,
 * source, traceId?（仅非空，≤40）, lecture?（仅非空）, revision:0 }。 */
function appendQuizEvent(service, env, { op, sessionId, summary, lecture }) {
  const event = {
    at: isoNow(),
    kind: 'quiz',
    op,
    entryId: sessionId,
    sessionId,
    summary: String(summary || '').slice(0, 200),
    source: (env && env.ctx && env.ctx.caller) || 'service',
    revision: 0,
  };
  const traceId = env && env.ctx && env.ctx.traceId;
  if (typeof traceId === 'string' && traceId) event.traceId = traceId.slice(0, 40);
  if (lecture) event.lecture = lecture;
  /* W4/A-N07（D-56 终验回补 + task-25 契约收口）：quiz 会话/历史/自动收题此时已提交，quiz 显式事件
   * 只是辅助日志；append 失败经 HostServiceStore 已声明的公开方法 recordTimelineWarning 记告警
   * （有界缓冲 + logger），不得把已提交的成功伪装成 internal 错误；告警记录自身失败也不推翻成功。
   * 正常路径仍恰好追加 1 条，结果形状与时间线字段不变。 */
  try {
    service.store.timelineStore.append([event]);
  } catch (timelineError) {
    try {
      if (typeof service.store.recordTimelineWarning === 'function') {
        service.store.recordTimelineWarning('quiz', 'explicit-append', timelineError);
      }
    } catch {
      /* 告警记录本身失败也不得推翻已提交成功（辅助日志语义）。 */
    }
  }
}

function skeleton(feature, reason) {
  return () => {
    throw new OperationError('capability-unsupported', feature + '：' + reason);
  };
}

function blockOf(service, lecture, blockId) {
  const content = service.store.readContent(lecture);
  const block = ((content && content.blocks) || []).find((b) => b.id === blockId);
  if (!block) throw new OperationError('not-found', `block ${blockId} not in ${lecture}`, { lecture, blockId });
  return block;
}

/* ST-54（D54）：难度桶口径单源。审计 §6.3 实测 400 题里 147 条（36.8%）难度为空，
 * 修前落 `''` 桶，按难度看分布像「少了一类题」。这里把空值/缺失统一归 `unknown`，
 * 四桶恒在（0 也保留）——stats.overview 与 state.snapshot（phase2-handlers.mjs）共用本组函数，
 * 两处不得各写一套。 */
export const DIFFICULTY_KEYS = ['easy', 'medium', 'hard', 'unknown'];

export function emptyDifficultyBuckets() {
  return { easy: 0, medium: 0, hard: 0, unknown: 0 };
}

export function difficultyKeyOf(value) {
  const key = typeof value === 'string' ? value.trim() : '';
  return key || 'unknown';
}

/* D-30 / S-29（W5 定稿）：marks.add 的 quote 必须命中面板桥的「可定位纯文本」——渲染后
 * [data-block-id] DOM 的文本节点按文档序直接拼接：不 trim、不折叠空白、不替换零宽、不还原
 * LaTeX；跳过祖先/自身匹配 .katex、script、style、.mlp-fig-frame 的子树（公式位置为空）；
 * 现有 mark.mlp-mark 的文本不跳过。host 没有 DOM，这里用构建/导出同一套 renderLectureContent
 * 渲染当前讲义 HTML，再以 node-html-parser 取文本节点（.text 解实体；CRLF/CR 归一为 LF，
 * 等价于浏览器 HTML 解析器的换行预处理）。块内生成的标题/星标/按钮、子块文本与原始缩进换行
 * 因此都与渲染 DOM 同源。旧 plainInline（去标签补空格＋折叠空白＋保留 $...$）会拒绝跨公式
 * 与带边界空白的 W5 新引文，还会错误接受公式渲染文本（纯公式 quote）；已整体替换。
 * 缓存按 readContent 返回的 content 对象引用（WeakMap）：内容重建后对象更换即自动失效。 */
const MARK_TEXT_SKIP_CLASSES = new Set(['katex', 'mlp-fig-frame']);
const markTextModels = new WeakMap();

function markTextNodeSkipped(node) {
  let el = node && node.parentNode;
  while (el) {
    if (el.nodeType === 1) {
      const tag = String(el.rawTagName || el.tagName || '').toLowerCase();
      if (tag === 'script' || tag === 'style') return true;
      const cls = String((el.getAttribute && el.getAttribute('class')) || '');
      if (cls) {
        for (const token of cls.split(/\s+/)) if (MARK_TEXT_SKIP_CLASSES.has(token)) return true;
      }
    }
    el = el.parentNode;
  }
  return false;
}

function markTextModelOf(content) {
  let model = markTextModels.get(content);
  if (model) return model;
  const rendered = renderLectureContent(markRenderableContent(content.blocks), createParseCache());
  const root = parse(`<div data-mlp-mark-root="1">${rendered.contentHtml || ''}</div>`);
  model = { root, fallback: null, texts: new Map() };
  markTextModels.set(content, model);
  return model;
}

/* 旧测试夹具的块可能缺 content 数组（旧 blockTextOf 只拼字符串，不要求该键）；渲染前补齐为空
 * 数组，避免 renderSegs 的 block.content.map 抛错。规范内容不含此差异，结果不变。 */
function markRenderableContent(blocks) {
  return {
    blocks: blocks.map((b) => (b && !Array.isArray(b.content) ? { ...b, content: [] } : b)),
  };
}

function markBlockElementOf(root, blockId) {
  if (!root) return null;
  /* 同一 blockId 可能在 example 的按钮上重复出现（data-block-id）；按文档序取首个=块根元素。 */
  return (
    root.querySelectorAll('[data-block-id]').find((node) => node.getAttribute('data-block-id') === blockId) || null
  );
}

/* 一块（含其下嵌套子块与生成的外壳文本）在渲染 DOM 里的可定位纯文本；块不存在返回 null。 */
function blockTextOf(service, lecture, blockId) {
  if (typeof blockId !== 'string' || !blockId) return null;
  const content = service.store.readContent(lecture);
  if (!content || !Array.isArray(content.blocks)) return null;
  const model = markTextModelOf(content);
  if (model.texts.has(blockId)) return model.texts.get(blockId);
  let el = markBlockElementOf(model.root, blockId);
  if (!el) {
    /* 夹具/旧内容里可能存在未被父块 content 子引用挂接的“孤儿块”（渲染整讲时不会出现在 DOM）；
     * 回退为把目标块作为根渲染一次（与旧 blockTextOf 直接按 blockId 取块同范围），只影响此类
     * 非规范夹具，不改变规范内容的结果。 */
    if (!model.fallback) {
      const orphanBlocks = content.blocks.map((b) => (b && b.id === blockId ? { ...b, parent: null } : b));
      const orphanRendered = renderLectureContent(markRenderableContent(orphanBlocks), createParseCache());
      model.fallback = parse(`<div data-mlp-mark-root="1">${orphanRendered.contentHtml || ''}</div>`);
    }
    el = markBlockElementOf(model.fallback, blockId);
  }
  let text = null;
  if (el) {
    const parts = [];
    const walk = (node) => {
      if (!node) return;
      if (node.nodeType === 3) {
        if (!markTextNodeSkipped(node)) {
          const value = node.text == null ? '' : String(node.text);
          parts.push(value.replace(/\r\n?/g, '\n'));
        }
        return;
      }
      for (const child of node.childNodes || []) walk(child);
    };
    walk(el);
    text = parts.join('');
  }
  model.texts.set(blockId, text);
  return text;
}

/* quote 作为原始子串出现在可定位纯文本里；给了 prefix/suffix 就必须命中同一处（相邻前置/后置
 * 原样比较：保留边界空格/换行/连续空白，与 D-30 的 prefix/suffix＝modelPlain 切片一致）。
 * 不给消歧词时只要出现至少一次。 */
function quoteInBlockText(text, quote, prefix, suffix) {
  if (!quote) return false;
  let from = 0;
  while (from <= text.length) {
    const index = text.indexOf(quote, from);
    if (index < 0) return false;
    const beforeOk = !prefix || text.slice(0, index).endsWith(prefix);
    const afterOk = !suffix || text.slice(index + quote.length).startsWith(suffix);
    if (beforeOk && afterOk) return true;
    from = index + 1;
  }
  return false;
}

/* 校验失败即 bad-request，details 带三元组，消息含块 id 与 quote 摘要；不写盘、不 publish。
 * 块/讲次不存在时与 blockOf（catalog.block 读块路径）同口径回 not-found。quote 为空或全空白
 * （含 W5 纯公式选区得到的空串/只含公式旁空白的引文）一律拒绝；schema minLength 只拦空串，
 * 纯公式文本不会出现在可定位纯文本中，全空白/公式渲染文本都在此被拒绝。
 * 旧条目兼容：marksAdd 的判重幂等分支先于本校验，且本函数不读取/不改写旧 marks 条目。 */
function assertMarkQuote(service, params) {
  const block = blockOf(service, params.lecture, params.blockId);
  const text = blockTextOf(service, params.lecture, block.id);
  const quote = typeof params.quote === 'string' ? params.quote : '';
  const prefix = typeof params.prefix === 'string' ? params.prefix : '';
  const suffix = typeof params.suffix === 'string' ? params.suffix : '';
  const summary = String(params.quote || '').slice(0, 40);
  const found = Boolean(text) && quote.trim() !== '' && quoteInBlockText(text, quote, prefix, suffix);
  if (!found) {
    throw new OperationError(
      'bad-request',
      `quote "${summary}" not found in block ${params.blockId} of ${params.lecture}`,
      { lecture: params.lecture, blockId: params.blockId, quote: params.quote },
    );
  }
}

function mathTokensOf(block) {
  const html = (block.content || [])
    .filter((part) => part.k === 'html' && typeof part.html === 'string')
    .map((part) => part.html)
    .join(' ');
  const out = [];
  MATH_RE.lastIndex = 0;
  let m;
  while ((m = MATH_RE.exec(html)) !== null) {
    const latex = m[1] ?? m[2] ?? m[3] ?? m[4];
    out.push({ index: out.length, latex, display: m[1] !== undefined || m[2] !== undefined });
  }
  return out;
}

async function marksAdd(service, params, env) {
  const before = service.store.readSidecar('marks');
  const existing = (before.entries || []).find(
    (e) => e.lecture === params.lecture && e.blockId === params.blockId && e.quote === params.quote,
  );
  /* ST-53：判重幂等分支先于文本校验——同一三元组已在库中仍回 created:false，老数据不用回填。 */
  if (existing) return { entry: existing, created: false, revision: before.revision };
  const entry = {
    id: `mk-${params.lecture}-${Date.now()}`,
    lecture: params.lecture,
    blockId: params.blockId,
    quote: params.quote,
    prefix: params.prefix || '',
    suffix: params.suffix || '',
    color: params.color || 'green',
    note: params.note || '',
    createdAt: isoNow(),
  };
  const { next } = await writeEnvelope(
    service,
    env,
    'marks',
    'marks.add',
    (draft) => {
      /* ST-53：文本校验放在 mutate 内——writeEnvelope 的 thenable 护栏（TK-3）先行，坏 quote
       * 在落盘前抛出，既不写 marks、也不 publish data.marks。 */
      assertMarkQuote(service, params);
      draft.entries = [...(draft.entries || []), entry];
      return {};
    },
    before,
  );
  pushUndo(service, 'marks', { type: 'remove', ids: [entry.id] });
  publish(service, 'data.marks', { op: 'add', id: entry.id }, env);
  return { entry, created: true, revision: next.revision };
}

async function marksUpdate(service, params, env) {
  const before = service.store.readSidecar('marks');
  const current = (before.entries || []).find((e) => e.id === params.id);
  if (!current) throw new OperationError('not-found', `entry ${params.id} not in marks`, { id: params.id });
  const color = params.color !== undefined ? params.color : current.color;
  const note = params.note !== undefined ? params.note : current.note;
  if (color === current.color && note === current.note) return { entry: current, revision: before.revision };
  const snapshot = clone(current);
  const { next } = await writeEnvelope(
    service,
    env,
    'marks',
    'marks.update',
    (draft) => {
      const entry = findEntry(draft, params.id, 'marks');
      if (params.color !== undefined) entry.color = params.color;
      if (params.note !== undefined) entry.note = params.note;
      return {};
    },
    before,
  );
  pushUndo(service, 'marks', { type: 'snapshot', entries: [snapshot] });
  publish(service, 'data.marks', { op: 'update', id: params.id }, env);
  const entry = (next.entries || []).find((e) => e.id === params.id);
  return { entry, revision: next.revision };
}

async function bookmarksUpsert(service, params, env) {
  const before = service.store.readSidecar('bookmarks');
  const id = `bm-${params.lecture}-${params.blockId}`;
  const existing = (before.entries || []).find((e) => e.id === id);
  const entry = {
    ...(existing || {}),
    id,
    lecture: params.lecture,
    blockId: params.blockId,
    anchor: params.anchor !== undefined ? params.anchor : (existing && existing.anchor) || '',
    title: params.title !== undefined ? params.title : (existing && existing.title) || '',
    note: params.note !== undefined ? params.note : (existing && existing.note) || '',
    createdAt: (existing && existing.createdAt) || isoNow(),
  };
  if (existing) {
    const unchanged = ['anchor', 'title', 'note'].every((k) => entry[k] === existing[k]);
    if (unchanged) return { entry: existing, created: false, revision: before.revision };
  }
  const { next } = await writeEnvelope(
    service,
    env,
    'bookmarks',
    'bookmarks.upsert',
    (draft) => {
      const rows = (draft.entries || []).filter((e) => e.id !== id);
      draft.entries = [...rows, entry];
      return {};
    },
    before,
  );
  pushUndo(
    service,
    'bookmarks',
    existing ? { type: 'snapshot', entries: [clone(existing)] } : { type: 'remove', ids: [id] },
  );
  publish(service, 'data.bookmarks', { op: 'upsert', id }, env);
  return { entry, created: !existing, revision: next.revision };
}

/* ST-57 3b（D59）：wrongbook 条目形态单源——wrongbook.add / batchAdd / quiz 自动收错题共用
 * （id 规则 wb-<lecture>-<blockId>、首次 stage 0、REVIEW_DAYS[0] 天后到期）。 */
function newWrongbookEntry(item) {
  return {
    id: `wb-${item.lecture}-${item.blockId}`,
    lecture: item.lecture,
    blockId: item.blockId,
    label: item.label || item.blockId,
    /* difficulty 在契约里可选（仅 easy/medium/hard）：省略时不写 `difficulty: undefined`
     * （自有 undefined 键经 JSON 序列化丢失，真实工具层会判“非 lossless JSON”——A-N04/T11）。 */
    ...(item.difficulty !== undefined ? { difficulty: item.difficulty } : {}),
    note: item.note || '',
    mastered: false,
    addedAt: isoNow(),
    review: { stage: 0, lapses: 0, dueAt: new Date(Date.now() + REVIEW_DAYS[0] * DAY_MS).toISOString() },
  };
}

/* ST-57 3b（D59）：判分推进单源——wrongbook.grade 与 wrongbook.batchGrade 共用同一套
 * stage/lapse/dueAt 逻辑，不复制两套。语义与面板 gradeEntry 完全同式（client
 * 20-reading-core.js:603-624 / tests/client/tk008，D-37）：答对 stage 前进、到末级
 * （REVIEW_DAYS.length-1）置 mastered；答错 stage 归零、lapses+1、**清 mastered**；
 * 两分支都写 lastReviewedAt，并按 REVIEW_DAYS[correct?nextStage:0] 重排 dueAt。 */
function applyReviewGrade(entry, result) {
  const correct = result === 'correct';
  const review = entry.review && typeof entry.review === 'object' ? entry.review : {};
  const stage = Math.max(0, Number(review.stage) || 0);
  const lapses = Math.max(0, Number(review.lapses) || 0);
  const nextStage = correct ? Math.min(REVIEW_DAYS.length - 1, stage + 1) : 0;
  const prevMastered = entry.mastered === true;
  const now = Date.now();
  review.stage = nextStage;
  review.lapses = correct ? lapses : lapses + 1;
  review.dueAt = new Date(now + REVIEW_DAYS[correct ? nextStage : 0] * DAY_MS).toISOString();
  review.lastReviewedAt = new Date(now).toISOString();
  entry.mastered = correct ? (nextStage >= REVIEW_DAYS.length - 1 ? true : prevMastered) : false;
  entry.review = review;
}

async function wrongbookAdd(service, params, env) {
  const before = service.store.readSidecar('wrongbook');
  const id = `wb-${params.lecture}-${params.blockId}`;
  const existing = (before.entries || []).find((e) => e.id === id);
  if (existing) return { entry: existing, created: false, revision: before.revision };
  const entry = newWrongbookEntry(params);
  const { next } = await writeEnvelope(
    service,
    env,
    'wrongbook',
    'wrongbook.add',
    (draft) => {
      draft.entries = [...(draft.entries || []), entry];
      return {};
    },
    before,
  );
  pushUndo(service, 'wrongbook', { type: 'remove', ids: [id] });
  publish(service, 'data.wrongbook', { op: 'add', id }, env);
  return { entry, created: true, revision: next.revision };
}

async function wrongbookGrade(service, params, env) {
  const before = service.store.readSidecar('wrongbook');
  const current = (before.entries || []).find((e) => e.id === params.id);
  if (!current) throw new OperationError('not-found', `entry ${params.id} not in wrongbook`, { id: params.id });
  const snapshot = clone(current);
  const { next } = await writeEnvelope(
    service,
    env,
    'wrongbook',
    'wrongbook.grade',
    (draft) => {
      applyReviewGrade(findEntry(draft, params.id, 'wrongbook'), params.result);
      return {};
    },
    before,
  );
  pushUndo(service, 'wrongbook', { type: 'snapshot', entries: [snapshot] });
  publish(service, 'data.wrongbook', { op: 'grade', id: params.id, result: params.result }, env);
  const entry = (next.entries || []).find((e) => e.id === params.id);
  return { entry, revision: next.revision };
}

/* ST-57 3b（D59）：批量收错题。整批一次 writeEnvelope；已存在同 id（含批内重复）跳过并计数；
 * 无新增不写盘、不 publish。expectedRevision 优先取 params（kind/revision 形状），缺省用信封。 */
async function wrongbookBatchAdd(service, params, env) {
  const before = service.store.readSidecar('wrongbook');
  const existingIds = new Set((before.entries || []).map((entry) => entry.id));
  const additions = [];
  let skipped = 0;
  for (const item of params.items) {
    const id = `wb-${item.lecture}-${item.blockId}`;
    if (existingIds.has(id)) {
      skipped += 1;
      continue;
    }
    existingIds.add(id);
    additions.push(newWrongbookEntry(item));
  }
  if (!additions.length) return { added: 0, skipped, entries: [], revision: before.revision };
  const writeEnv = params.expectedRevision === undefined ? env : { ...env, expectedRevision: params.expectedRevision };
  const { next } = await writeEnvelope(
    service,
    writeEnv,
    'wrongbook',
    'wrongbook.batchAdd',
    (draft) => {
      draft.entries = [...(draft.entries || []), ...additions];
      return {};
    },
    before,
  );
  pushUndo(service, 'wrongbook', {
    type: 'remove',
    ids: additions.map((entry) => entry.id),
  });
  publish(service, 'data.wrongbook', { op: 'batchAdd', added: additions.length }, env);
  return { added: additions.length, skipped, entries: additions, revision: next.revision };
}

/* ST-57 3b（D59）：批量判分。先整批验存在性（任一条缺失 → not-found，整批不写），再单次
 * writeEnvelope；逐条走 applyReviewGrade（与 wrongbook.grade 同一套推进）。 */
async function wrongbookBatchGrade(service, params, env) {
  const before = service.store.readSidecar('wrongbook');
  const byId = new Map((before.entries || []).map((entry) => [entry.id, entry]));
  const missing = params.items.filter((item) => !byId.has(item.id)).map((item) => item.id);
  if (missing.length)
    throw new OperationError('not-found', `wrongbook entries not found: ${missing.join(', ')}`, { ids: missing });
  const snapshots = new Map();
  for (const item of params.items) if (!snapshots.has(item.id)) snapshots.set(item.id, clone(byId.get(item.id)));
  const { next } = await writeEnvelope(
    service,
    env,
    'wrongbook',
    'wrongbook.batchGrade',
    (draft) => {
      for (const item of params.items) applyReviewGrade(findEntry(draft, item.id, 'wrongbook'), item.result);
      return {};
    },
    before,
  );
  pushUndo(service, 'wrongbook', { type: 'snapshot', entries: [...snapshots.values()] });
  publish(service, 'data.wrongbook', { op: 'batchGrade', graded: params.items.length }, env);
  const results = params.items.map((item) => {
    const entry = (next.entries || []).find((row) => row.id === item.id) || {};
    const row = {
      id: item.id,
      result: item.result,
      mastered: entry.mastered === true,
    };
    /* 有值才落键：不给结果写自有 undefined（旧条目 review 无 lapses 时曾触发
     * “非 lossless JSON”并在写入已提交后报错，A-N04/T10/T11）。 */
    if (entry.review) {
      if (entry.review.stage !== undefined) row.stage = entry.review.stage;
      if (entry.review.lapses !== undefined) row.lapses = entry.review.lapses;
      if (entry.review.dueAt !== undefined) row.dueAt = entry.review.dueAt;
    }
    return row;
  });
  return { graded: params.items.length, results, revision: next.revision };
}

async function wrongbookUpdate(service, params, env) {
  const before = service.store.readSidecar('wrongbook');
  const current = (before.entries || []).find((e) => e.id === params.id);
  if (!current) throw new OperationError('not-found', `entry ${params.id} not in wrongbook`, { id: params.id });
  const mastered = params.mastered !== undefined ? params.mastered : current.mastered;
  const note = params.note !== undefined ? params.note : current.note;
  const difficulty = params.difficulty !== undefined ? params.difficulty : current.difficulty;
  if (mastered === current.mastered && note === current.note && difficulty === current.difficulty)
    return { entry: current, revision: before.revision };
  const snapshot = clone(current);
  const { next } = await writeEnvelope(
    service,
    env,
    'wrongbook',
    'wrongbook.update',
    (draft) => {
      const entry = findEntry(draft, params.id, 'wrongbook');
      if (params.mastered !== undefined) entry.mastered = params.mastered;
      if (params.note !== undefined) entry.note = params.note;
      if (params.difficulty !== undefined) entry.difficulty = params.difficulty;
      return {};
    },
    before,
  );
  pushUndo(service, 'wrongbook', { type: 'snapshot', entries: [snapshot] });
  publish(service, 'data.wrongbook', { op: 'update', id: params.id }, env);
  const entry = (next.entries || []).find((e) => e.id === params.id);
  return { entry, revision: next.revision };
}

async function progressSet(service, params, env) {
  const before = service.store.readSidecar('progress');
  const current = (before.lectures || {})[params.lecture];
  const unchanged =
    current &&
    current.blockId === params.blockId &&
    (current.anchor || '') === (params.anchor || '') &&
    current.scrollRatio === params.scrollRatio;
  if (unchanged) return { entry: { lecture: params.lecture, ...current }, revision: before.revision };
  const snapshot = current ? clone(current) : null;
  const { next } = await writeEnvelope(
    service,
    env,
    'progress',
    'progress.set',
    (draft) => {
      draft.lectures = { ...(draft.lectures || {}) };
      draft.lectures[params.lecture] = {
        blockId: params.blockId,
        anchor: params.anchor || '',
        scrollRatio: params.scrollRatio,
        updatedAt: isoNow(),
      };
      return {};
    },
    before,
  );
  pushUndo(service, 'progress', { type: 'progress-snapshot', lecture: params.lecture, entry: snapshot });
  publish(service, 'data.progress', { op: 'set', lecture: params.lecture }, env);
  return { entry: { lecture: params.lecture, ...next.lectures[params.lecture] }, revision: next.revision };
}

function editStacks(service, lecture) {
  service.phase3EditStacks ||= new Map();
  if (!service.phase3EditStacks.has(lecture)) service.phase3EditStacks.set(lecture, { undo: [], redo: [] });
  return service.phase3EditStacks.get(lecture);
}

/* 契约条件校验的 issues 细化：通用 validateOperationValue 对根层 anyOf 只给
 * “no anyOf branch matched”，这里按当前 op 选中对应的 anyOf 分支补出缺失键，
 * 并把 update 非空 / latex 定位键的条件错误换成可读文本（D-40；错误码统一 invalid-entry）。 */
function editContractIssues(schema, op) {
  const checked = validateOperationValue(schema, op, '$.op', false);
  if (checked.ok) return [];
  const issues = [];
  for (const message of checked.errors) {
    if (message === '$.op: no anyOf branch matched') continue;
    if (message === '$.op.update: no anyOf branch matched') {
      issues.push('$.op.update: must include at least one of content, title, label, data');
    } else if (message === '$.op.latex: no anyOf branch matched') {
      issues.push('$.op.latex: must include at least one of mathIndex, previous');
    } else if (!issues.includes(message)) {
      issues.push(message);
    }
  }
  if (schema && Array.isArray(schema.anyOf) && op && typeof op.op === 'string') {
    const branch = schema.anyOf.find(
      (item) => item && item.properties && item.properties.op && item.properties.op.const === op.op,
    );
    if (branch && Array.isArray(branch.required)) {
      for (const key of branch.required) {
        if (op[key] === undefined) {
          const message = `$.op.${key}: required`;
          if (!issues.includes(message)) issues.push(message);
        }
      }
    }
  }
  return issues.length ? issues : checked.errors;
}

/* D-39 语义防线（写入前，锁外只读）：在“当前内容 + 已应用覆盖层”的有效块表上校验
 * create 的唯一性/parent 容器，以及其余四类 op 的目标块存在性。applyEditOps 只作为纯函数
 * 重放既有合法 op 以得到有效块表（不写盘）；旧数据若无法重放则退回内容源块表，不阻断新编辑。 */
function assertEditOpApplicable(service, op, before) {
  const content = service.store.readContent(op.lecture);
  if (!content || !Array.isArray(content.blocks)) {
    throw new OperationError('not-found', `lecture ${op.lecture} has no content`, { lecture: op.lecture });
  }
  const lectureOps = (before.ops || []).filter((item) => item && item.lecture === op.lecture);
  let blocks = content.blocks;
  if (lectureOps.length) {
    try {
      const applied = applyEditOps(content, lectureOps, op.lecture, { applyLatex: false });
      if (applied && applied.content && Array.isArray(applied.content.blocks)) blocks = applied.content.blocks;
    } catch {
      /* 既有覆盖层含旧版坏 op：退回内容源块表，只让本次新 op 不因此被永久阻断 */
      blocks = content.blocks;
    }
  }
  const byId = new Map(blocks.map((block) => [block.id, block]));
  if (op.op === 'create-block') {
    const issues = [];
    if (byId.has(op.blockId)) issues.push(`$.op.blockId: block ${op.blockId} already exists`);
    const parent = op.create && op.create.parent;
    if (parent !== null && parent !== undefined) {
      const parentBlock = byId.get(parent);
      if (!parentBlock) issues.push(`$.op.create.parent: block ${parent} not found`);
      else if (!CONTAINER_TYPES.has(parentBlock.type))
        issues.push(`$.op.create.parent: block ${parent} is not a container (card/example/answer)`);
    }
    if (issues.length)
      throw new OperationError('invalid-entry', `edit op ${op.opId} violates block semantics`, {
        issues,
        opId: op.opId,
      });
    return;
  }
  if (!byId.has(op.blockId)) {
    throw new OperationError('not-found', `block ${op.blockId} not in ${op.lecture}`, {
      issues: [`$.op.blockId: block ${op.blockId} not found in ${op.lecture}`],
      opId: op.opId,
      blockId: op.blockId,
      lecture: op.lecture,
    });
  }
}

async function editApply(service, params, env) {
  const op = params.op;
  const issues = editContractIssues(service.editOpSchema, op);
  if (issues.length) throw new OperationError('invalid-entry', 'edit op fails edit-ops contract', { issues });
  if (op.lecture !== params.lecture) throw new OperationError('bad-request', 'op.lecture must match params.lecture');
  const before = service.store.readSidecar('edit-overlay');
  if ((before.ops || []).some((e) => e.opId === op.opId)) {
    return {
      opId: op.opId,
      revision: before.revision,
      undoStackDepth: editStacks(service, params.lecture).undo.length,
      redoCleared: false,
      affectedBlocks: [],
    };
  }
  assertEditOpApplicable(service, op, before);
  const stacks = editStacks(service, params.lecture);
  const { next } = await writeEnvelope(
    service,
    env,
    'edit-overlay',
    'edit.apply',
    (draft) => {
      draft.ops = [...(draft.ops || []), op];
      return {};
    },
    before,
  );
  const inverse = op.inverse || null;
  /* 栈项保存完整 op 与落库位置：redo 需要按原相对顺序把原 op 插回 ops（原报告 #2）。
   * 只有写盘成功后才压栈/清 redo（失败时内存栈不变）。 */
  stacks.undo.push({ opId: op.opId, inverse, op: clone(op), index: (next.ops || []).length - 1 });
  stacks.redo = [];
  publish(service, 'edit.apply', { opId: op.opId, lecture: params.lecture }, env);
  return {
    opId: op.opId,
    revision: next.revision,
    undoStackDepth: stacks.undo.length,
    redoCleared: true,
    affectedBlocks: [op.blockId || (op.create && op.create.blockId)].filter(Boolean),
  };
}

async function editUndo(service, params, env) {
  const stacks = editStacks(service, params.lecture);
  const direction = params.direction || 'undo';
  const source = direction === 'undo' ? stacks.undo : stacks.redo;
  if (!source.length) throw new OperationError('not-found', `${direction} stack is empty for ${params.lecture}`);
  const steps = Math.min(params.steps || 1, source.length);
  /* 先在局部副本上计算新 ops 与两栈；mutate 内不触碰 stacks，写盘成功后才一次性提交。
   * 失败（过期 expectedRevision / 锁 / 校验）时磁盘 ops 与内存两栈逐项不变。 */
  const workingUndo = stacks.undo.slice();
  const workingRedo = stacks.redo.slice();
  const from = direction === 'undo' ? workingUndo : workingRedo;
  const to = direction === 'undo' ? workingRedo : workingUndo;
  const applied = [];
  const { next } = await writeEnvelope(service, env, 'edit-overlay', 'edit.undo', (draft) => {
    const ops = Array.isArray(draft.ops) ? draft.ops.slice() : [];
    for (let i = 0; i < steps; i += 1) {
      const item = from.pop();
      applied.push(item.opId);
      if (direction === 'undo') {
        const at = ops.findIndex((e) => e && e.opId === item.opId);
        if (at >= 0) {
          ops.splice(at, 1);
          /* 记录当时在全局 ops 中的位置，供 redo 按原相对顺序插回 */
          to.push({ ...item, index: at });
        } else {
          to.push(item);
        }
      } else {
        if (!item.op || typeof item.op !== 'object')
          throw new OperationError('internal', `redo stack item ${item.opId} missing op payload`, { opId: item.opId });
        if (!ops.some((e) => e && e.opId === item.opId)) {
          const at = Math.min(Number.isInteger(item.index) ? item.index : ops.length, ops.length);
          ops.splice(Math.max(0, at), 0, clone(item.op));
        }
        to.push(item);
      }
    }
    draft.ops = ops;
    return {};
  });
  stacks.undo = workingUndo;
  stacks.redo = workingRedo;
  publish(service, 'edit.undo', { lecture: params.lecture, direction, applied }, env);
  return { applied, revision: next.revision, undoStackDepth: stacks.undo.length, redoStackDepth: stacks.redo.length };
}

function editList(service, params) {
  const envelope = service.store.readSidecar('edit-overlay');
  const ops = (envelope.ops || []).filter((op) => !params.lecture || op.lecture === params.lecture);
  const stacks = params.lecture ? editStacks(service, params.lecture) : null;
  const out = {};
  const include = params.include || ['ops', 'stacks'];
  if (include.includes('ops')) out.ops = ops;
  if (include.includes('stacks'))
    out.stacks = {
      undoStack: stacks ? stacks.undo.map((s) => s.opId) : [],
      redoStack: stacks ? stacks.redo.map((s) => s.opId) : [],
    };
  if (include.includes('preview'))
    out.preview = ops.map((op) => {
      /* 只落有值的键：自有 undefined 键经 JSON 序列化丢失，真实工具层会判“非 lossless JSON”
       * （原报告 #3；title 对 delete/convert/edit-latex 同样不存在）。 */
      const row = {
        blockId: op.blockId || (op.create && op.create.blockId) || null,
        changeKind: op.op,
      };
      const update = op.update && typeof op.update === 'object' ? op.update : {};
      const create = op.create && typeof op.create === 'object' ? op.create : {};
      const title = update.title !== undefined ? update.title : create.title;
      const label = update.label !== undefined ? update.label : create.label;
      if (title !== undefined) row.title = title;
      if (label !== undefined) row.label = label;
      return row;
    });
  out.revision = envelope.revision;
  return out;
}

async function dragApply(service, params, env) {
  const content = service.store.readContent(params.lecture);
  const blocks = (content && content.blocks) || [];
  const byId = new Map(blocks.map((b) => [b.id, b]));
  for (const move of params.moves) {
    if (!byId.has(move.blockId))
      throw new OperationError('bad-request', `block ${move.blockId} not in ${params.lecture}`, {
        blockId: move.blockId,
      });
    if (move.parent !== null && !byId.has(move.parent))
      throw new OperationError('bad-request', `parent block ${move.parent} not in ${params.lecture}`, {
        parent: move.parent,
      });
    if (move.parent !== null && !CONTAINER_TYPES.has(byId.get(move.parent).type))
      throw new OperationError('bad-request', `parent ${move.parent} is not a container block (card/example/answer)`, {
        parent: move.parent,
        type: byId.get(move.parent).type,
      });
  }
  const byBlock = new Map(params.moves.map((m) => [m.blockId, m]));
  for (const move of params.moves) {
    let guard = 0;
    let cursor = move.parent;
    while (cursor !== null) {
      if (cursor === move.blockId)
        throw new OperationError('bad-request', `drag moves contain a cycle at ${move.blockId}`);
      const nextParent = byBlock.has(cursor) ? byBlock.get(cursor).parent : byId.get(cursor).parent;
      cursor = nextParent;
      if (guard++ > blocks.length + 1)
        throw new OperationError('bad-request', `drag moves contain a cycle at ${move.blockId}`);
    }
  }
  const before = service.store.readSidecar('drag-overlay');
  const previous = (before.lectures || {})[params.lecture] || null;
  const { next } = await writeEnvelope(
    service,
    env,
    'drag-overlay',
    'drag.apply',
    (draft) => {
      draft.lectures = { ...(draft.lectures || {}) };
      draft.lectures[params.lecture] = { moves: clone(params.moves), updatedAt: isoNow() };
      return {};
    },
    before,
  );
  pushUndo(service, 'drag-overlay', {
    type: 'drag-snapshot',
    lecture: params.lecture,
    entry: previous ? clone(previous) : null,
  });
  publish(service, 'drag.apply', { lecture: params.lecture, count: params.moves.length }, env);
  return {
    lecture: params.lecture,
    applied: params.moves.length,
    revision: next.revision,
    rules: { idInvariant: true, labelInvariant: true, acyclic: true, containerOnly: true },
  };
}

function dragList(service, params) {
  const envelope = service.store.readSidecar('drag-overlay');
  const lectures = Object.entries(envelope.lectures || {})
    .filter(([key]) => !params.lecture || key === params.lecture)
    .map(([lecture, value]) => ({ lecture, moves: value.moves || [], updatedAt: value.updatedAt || null }));
  return { lectures, revision: envelope.revision };
}

/* 例题计数（TK-7，D7-#5）：真值源是汇总索引的 `lectures[].exampleCount`（构建期按块
 * `type==='example'` 统计，见 src/template/build/build.mjs）。取错题条目数会让 AI 拿到的
 * 「例题总数」恒等于错题数（覆盖率/掌握率判断全错）。
 * - `byLecture`：逐讲例题数；`byChapter`：以索引 `chapters[].id` 与 `lecture.chapterId` 归并，
 *   只出索引里登记过的章 id（讲次 chapterId 未登记在 `chapters[]` 时不计入 byChapter）；
 * - `byDifficulty`：从讲次清单 `manifest-<key>.json` 的块 `data.difficulty` 统计，清单缺失或为空时
 *   回退内容源 `content.json`——与 query.mjs 的 `exampleBlocks`（`math_lecture_examples action=list`）
 *   同一取数口径，两处难度分布因此一致；未标注难度归入 `unknown`（ST-54，不丢计数——
 *   审计 §6.3 实测 400 题里 147 条空值，修前落 `''` 桶）。
 * 读点全是同步的 store 方法，`statsOverview` 不必改成 async。 */
function exampleBlocksOf(service, lecture) {
  const manifest = service.store.readManifest(lecture.key);
  if (manifest && Array.isArray(manifest.blocks) && manifest.blocks.length) return manifest.blocks;
  const content = service.store.readContent(lecture.key);
  return content && Array.isArray(content.blocks) ? content.blocks : [];
}

/* D-37：stats.overview 的统一作用域。lecture（讲次键）与 chapter（章 id）都只在索引讲次
 * 集合上过滤，二者同时给出取交集；未知值得到空集合 → 所有计数为空/零，绝不退化为全量。
 * 无过滤时 filtered=false，所有 inScope/eventInScope 恒真，口径与旧版一致。 */
function statsScopeOf(index, params) {
  const lecture = typeof params.lecture === 'string' ? params.lecture : '';
  const chapter = typeof params.chapter === 'string' ? params.chapter : '';
  const filtered = Boolean(lecture || chapter);
  const lectures = (index.lectures || []).filter(
    (lec) => (!lecture || lec.key === lecture) && (!chapter || lec.chapterId === chapter),
  );
  const keys = new Set(lectures.map((lec) => lec.key));
  return {
    filtered,
    lectures,
    keys,
    inScope: (lectureKey) => !filtered || keys.has(lectureKey),
    eventInScope: (event) => !filtered || Boolean(event && event.lecture && keys.has(event.lecture)),
  };
}

function exampleCounts(service, scope, index) {
  const lectures = scope.lectures;
  const chapterIds = new Set((index.chapters || []).map((chapter) => chapter.id));
  const byLecture = {};
  const byChapter = {};
  const byDifficulty = emptyDifficultyBuckets();
  let total = 0;
  for (const lec of lectures) {
    const count = Number(lec.exampleCount) || 0;
    total += count;
    byLecture[lec.key] = (byLecture[lec.key] || 0) + count;
    if (chapterIds.has(lec.chapterId)) byChapter[lec.chapterId] = (byChapter[lec.chapterId] || 0) + count;
    for (const block of exampleBlocksOf(service, lec)) {
      if (!block || block.type !== 'example') continue;
      const difficulty = difficultyKeyOf(block.data && block.data.difficulty);
      byDifficulty[difficulty] = (byDifficulty[difficulty] || 0) + 1;
    }
  }
  return { total, byLecture, byChapter, byDifficulty };
}

function statsOverview(service, params) {
  const out = {};
  const include = params.include || ['counts', 'mastery', 'coverage', 'review', 'activity'];
  const index = service.store.readIndex();
  const scope = statsScopeOf(index, params);
  const wb = service.store.readSidecar('wrongbook');
  const entries = (wb.entries || []).filter((e) => scope.inScope(e.lecture));
  if (include.includes('counts')) {
    const marks = service.store.readSidecar('marks');
    const bookmarks = service.store.readSidecar('bookmarks');
    const markEntries = (marks.entries || []).filter((e) => scope.inScope(e.lecture));
    const bookmarkEntries = (bookmarks.entries || []).filter((e) => scope.inScope(e.lecture));
    const tagEntries = service.store.readSidecar('tags').entries || [];
    const scopedTags = tagEntries.filter(
      (entry) =>
        !scope.filtered ||
        (Array.isArray(entry.targets) && entry.targets.some((target) => target && scope.keys.has(target.lecture))),
    );
    const byColor = {};
    for (const e of markEntries) byColor[e.color || ''] = (byColor[e.color || ''] || 0) + 1;
    out.counts = {
      examples: exampleCounts(service, scope, index),
      wrongbook: { total: entries.length, pending: entries.filter((e) => !e.mastered).length },
      marks: { total: markEntries.length, byColor },
      bookmarks: { total: bookmarkEntries.length },
      /* ST-57 3d（D61）：tags 面已落地（tags.upsert/detach/rename/delete/query 五条 handler，
       * tags sidecar 由 NX-01 注册），total 取 sidecar 的真实条目数，不再置空、不再附 reason。
       * D-37：有 lecture/chapter 作用域时只统计至少一个 target 落在作用域讲次的标签。 */
      tags: { total: scopedTags.length },
    };
  }
  if (include.includes('mastery')) {
    const mastered = entries.filter((e) => e.mastered).length;
    out.mastery = { mastered, masteryRate: entries.length ? mastered / entries.length : 0 };
  }
  if (include.includes('coverage')) {
    const progress = service.store.readSidecar('progress');
    const rows = Object.entries(progress.lectures || {})
      .filter(([key]) => scope.inScope(key))
      .map(([lecture, entry]) => ({ lecture, ratio: entry.scrollRatio, updatedAt: entry.updatedAt }));
    out.coverage = {
      lecturesRead: rows.filter((r) => r.ratio >= 0.99).length,
      lecturesTotal: scope.lectures.length,
      avgRatio: rows.length ? rows.reduce((s, r) => s + r.ratio, 0) / rows.length : 0,
      perLecture: rows,
    };
  }
  if (include.includes('review')) {
    const today = new Date().toISOString().slice(0, 10);
    /* ST-49（W19）：dueNext / stageHistogram 接 wrongbook 真数据（修前是写死的空值）。
     * dueNext 取 `days` 天窗口内到期（含逾期）且未掌握的条目，按 dueAt 升序，最多 20 条；
     * stageHistogram 按 review.stage 计数（未带 review 的条目落 stage 0）。 */
    const days = Number.isInteger(params.days) && params.days > 0 ? params.days : 7;
    const horizon = Date.now() + days * DAY_MS;
    const dueNext = entries
      .filter((e) => !e.mastered && e.review && e.review.dueAt && Date.parse(e.review.dueAt) <= horizon)
      .sort((a, b) => String(a.review.dueAt).localeCompare(String(b.review.dueAt)))
      .map((e) => ({
        id: e.id,
        lecture: e.lecture,
        blockId: e.blockId,
        label: e.label,
        dueAt: e.review.dueAt,
        stage: e.review.stage,
      }));
    const stageHistogram = {};
    for (const e of entries) {
      const stage = e.review && Number.isInteger(e.review.stage) ? e.review.stage : 0;
      stageHistogram[stage] = (stageHistogram[stage] || 0) + 1;
    }
    out.review = {
      dueToday: entries.filter((e) => !e.mastered && e.review && String(e.review.dueAt || '').slice(0, 10) <= today)
        .length,
      dueNext: dueNext.slice(0, 20),
      dueNextTotal: dueNext.length,
      stageHistogram,
    };
  }
  if (include.includes('activity')) {
    /* ST-49（W19）：activity 接 timeline 真数据（修前恒空）。取 `days` 天窗口内的事件，
     * 按时间倒序，最多 20 条；无讲次事件照实留空串（与时间线行的加性口径一致）。 */
    const days = Number.isInteger(params.days) && params.days > 0 ? params.days : 7;
    const from = Date.now() - days * DAY_MS;
    const events = service.store.timelineStore.readEvents().events || [];
    out.activity = events
      .filter((event) => scope.eventInScope(event))
      .filter((event) => Date.parse(event.at) >= from)
      .sort((a, b) => String(b.at).localeCompare(String(a.at)))
      .slice(0, 20)
      .map((event) => ({
        at: event.at,
        kind: event.kind,
        op: event.op,
        lecture: event.lecture || '',
        entryId: event.entryId || '',
        ...(event.summary ? { summary: event.summary } : {}),
      }));
  }
  return out;
}

function aiCollect(service, params) {
  const items = [];
  const wanted = new Set(params.include);
  const limit = params.limit || 100;
  const blockFilter = (entry) => !params.blockIds || params.blockIds.includes(entry.blockId);
  /* ST-41（W19）：输出投影剔除不存在的键。书签条目没有 quote/color、标记条目没有 anchor、
   * 老错题条目可能没有 difficulty——`x: undefined` 经工具通道序列化时丢键，工具层比对原值
   * 判「非无损 JSON」后整份拒收（报告 §2.2 第二例）。只影响 AI 取数投影，sidecar 写入面不动。 */
  const definedOnly = (value) => Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined));
  if (wanted.has('wrongbook')) {
    const data = service.store.readSidecar('wrongbook');
    for (const e of data.entries || []) {
      if (params.lecture && e.lecture !== params.lecture) continue;
      if (!blockFilter(e)) continue;
      if (params.onlyPending && e.mastered) continue;
      items.push(
        definedOnly({
          source: 'wrongbook',
          lecture: e.lecture,
          blockId: e.blockId,
          label: e.label,
          difficulty: e.difficulty,
          mastered: e.mastered,
          note: e.note,
          contentRef: { key: e.lecture, blockId: e.blockId },
        }),
      );
    }
  }
  for (const kind of ['marks', 'bookmarks'].filter((k) => wanted.has(k))) {
    const data = service.store.readSidecar(kind);
    for (const e of data.entries || []) {
      if (params.lecture && e.lecture !== params.lecture) continue;
      if (!blockFilter(e)) continue;
      items.push(
        definedOnly({
          source: kind,
          lecture: e.lecture,
          blockId: e.blockId,
          anchor: e.anchor,
          quote: e.quote,
          color: e.color,
          note: e.note,
          contentRef: { key: e.lecture, blockId: e.blockId },
        }),
      );
    }
  }
  return { generatedAt: isoNow(), items: items.slice(0, limit), truncated: items.length > limit };
}

/* ST-57 3a（D58）：tags 五项 handler。tags kind 已在 NX-01 注册（lib/store.mjs 的
 * TAG_ENTRY_SCHEMA 与 schema/sidecar.schema.json 的 tagEntry 同值），本组只读写该 kind：
 * 不扩 SIDECAR_KINDS、不改 schema、不预加桥消息。
 * 口径：
 *   - targets 每项补 addedAt；唯一键 = lecture + blockId（讲次级与块级是两条不同 target）；
 *   - id 沿用 collections 的段内序号惯例：tg-<13 位毫秒时间戳>-<3 位段内序号>（tagEntry id 模式）；
 *   - 无实际变化时不写盘（不增 revision、不 publish），同名 upsert 的 merge 保留已有 target 的 addedAt。 */
const TAG_ID_RE = /^tg-([0-9]{13})-([0-9]{3})$/;

function tagTargetKey(target) {
  return `${target.lecture}\u0000${target.blockId || ''}`;
}

function tagTargetOf(value, addedAt) {
  const target = { lecture: value.lecture, addedAt };
  if (value.blockId !== undefined) target.blockId = value.blockId;
  return target;
}

function findTag(envelope, name) {
  const entry = (envelope.entries || []).find((e) => e.name === name);
  if (!entry) throw new OperationError('not-found', `tag "${name}" not in tags`, { name });
  return entry;
}

function tagIdOf(entries, now) {
  const stamp = String(now).padStart(13, '0');
  const used = new Set(
    (entries || [])
      .map((entry) => String(entry.id || '').match(TAG_ID_RE))
      .filter(Boolean)
      .filter((match) => match[1] === stamp)
      .map((match) => Number(match[2])),
  );
  let sequence = 1;
  while (used.has(sequence)) sequence += 1;
  return `tg-${stamp}-${String(sequence).padStart(3, '0')}`;
}

function normalizeTagTargets(incoming, now) {
  const out = [];
  const seen = new Set();
  for (const value of incoming || []) {
    const key = tagTargetKey(value);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(tagTargetOf(value, now));
  }
  return out;
}

/* merge：已有 target 原序保留（addedAt 不动），新 target 追加在后（addedAt=now）。 */
function mergeTagTargets(existingTargets, incoming, now) {
  const out = [];
  const seen = new Set();
  for (const target of existingTargets || []) {
    if (!target || typeof target.lecture !== 'string') continue;
    const key = tagTargetKey(target);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(tagTargetOf(target, target.addedAt || now));
  }
  for (const value of incoming || []) {
    const key = tagTargetKey(value);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(tagTargetOf(value, now));
  }
  return out;
}

const canonicalTagTargets = (targets) => (targets || []).map((t) => [t.lecture, t.blockId || '', t.addedAt || '']);

async function tagsUpsert(service, params, env) {
  const before = service.store.readSidecar('tags');
  const existing = (before.entries || []).find((entry) => entry.name === params.name);
  const now = isoNow();
  if (!existing) {
    const entry = {
      id: tagIdOf(before.entries, Date.now()),
      name: params.name,
      ...(params.color !== undefined ? { color: params.color } : {}),
      note: params.note || '',
      targets: normalizeTagTargets(params.targets, now),
      createdAt: now,
    };
    const { next } = await writeEnvelope(
      service,
      env,
      'tags',
      'tags.upsert',
      (draft) => {
        draft.entries = [...(draft.entries || []), entry];
        return {};
      },
      before,
    );
    pushUndo(service, 'tags', { type: 'remove', ids: [entry.id] });
    publish(service, 'data.tags', { op: 'upsert', id: entry.id }, env);
    return { entry, created: true, revision: next.revision };
  }
  /* 同名合并：replace 整组替换；默认 merge 保留已有 target（含 addedAt）。
   * color 无 schema 默认值（缺省=undefined=不改）；note 有默认 ''，以 rawParams 是否显式给出判「要不要改」，
   * 避免 merge 时把原有备注清空。 */
  const raw = (env && env.rawParams) || {};
  const color = params.color !== undefined ? params.color : existing.color;
  const note = raw.note !== undefined ? params.note : existing.note;
  const targets =
    params.mode === 'replace'
      ? normalizeTagTargets(params.targets, now)
      : mergeTagTargets(existing.targets, params.targets, now);
  const unchanged =
    JSON.stringify([canonicalTagTargets(existing.targets), existing.color || '', existing.note || '']) ===
    JSON.stringify([canonicalTagTargets(targets), color || '', note || '']);
  if (unchanged) return { entry: existing, created: false, revision: before.revision };
  const { next } = await writeEnvelope(
    service,
    env,
    'tags',
    'tags.upsert',
    (draft) => {
      const entry = findTag(draft, params.name);
      entry.targets = targets;
      if (color !== undefined) entry.color = color;
      else delete entry.color;
      if (note !== undefined) entry.note = note;
      else delete entry.note;
      return {};
    },
    before,
  );
  pushUndo(service, 'tags', { type: 'snapshot', entries: [clone(existing)] });
  publish(service, 'data.tags', { op: 'upsert', id: existing.id }, env);
  const entry = (next.entries || []).find((e) => e.name === params.name);
  return { entry, created: false, revision: next.revision };
}

async function tagsDetach(service, params, env) {
  const before = service.store.readSidecar('tags');
  const existing = findTag(before, params.name);
  const current = Array.isArray(existing.targets) ? existing.targets : [];
  let targets;
  if (params.all === true) {
    targets = [];
  } else {
    const wanted = new Set((params.targets || []).map(tagTargetKey));
    targets = current.filter((target) => !wanted.has(tagTargetKey(target)));
  }
  const removed = current.length - targets.length;
  if (!removed) return { entry: existing, removed: 0, revision: before.revision };
  const { next } = await writeEnvelope(
    service,
    env,
    'tags',
    'tags.detach',
    (draft) => {
      findTag(draft, params.name).targets = targets;
      return {};
    },
    before,
  );
  pushUndo(service, 'tags', { type: 'snapshot', entries: [clone(existing)] });
  publish(service, 'data.tags', { op: 'detach', id: existing.id, removed }, env);
  const entry = (next.entries || []).find((e) => e.id === existing.id);
  return { entry, removed, revision: next.revision };
}

async function tagsRename(service, params, env) {
  if (params.name === params.newName)
    throw new OperationError('bad-request', 'tags.rename newName must differ from name', {
      name: params.name,
      newName: params.newName,
    });
  const before = service.store.readSidecar('tags');
  const existing = findTag(before, params.name);
  const target = (before.entries || []).find((entry) => entry.name === params.newName && entry.id !== existing.id);
  if (target) {
    /* newName 已存在：默认 mergePolicy=reject 回 bad-request（错误码字典无 conflict 码）；merge 才合并。
     * merge 保留目标 tag 的 id/createdAt/color/note，把旧 tag 的 targets 去重追加，再删旧条目。 */
    if (params.mergePolicy !== 'merge')
      throw new OperationError('bad-request', `tag "${params.newName}" already exists`, {
        name: params.name,
        newName: params.newName,
      });
    const now = isoNow();
    const targets = mergeTagTargets(target.targets, existing.targets, now);
    const { next } = await writeEnvelope(
      service,
      env,
      'tags',
      'tags.rename',
      (draft) => {
        const keep = (draft.entries || []).find((entry) => entry.id === target.id);
        if (!keep)
          throw new OperationError('not-found', `tag "${params.newName}" not in tags`, { name: params.newName });
        keep.targets = targets;
        draft.entries = (draft.entries || []).filter((entry) => entry.id !== existing.id);
        return {};
      },
      before,
    );
    pushUndo(service, 'tags', { type: 'snapshot', entries: [clone(existing), clone(target)] });
    publish(service, 'data.tags', { op: 'rename', id: target.id, name: params.newName, merged: true }, env);
    const entry = (next.entries || []).find((e) => e.id === target.id);
    return { entry, merged: true, revision: next.revision };
  }
  const { next } = await writeEnvelope(
    service,
    env,
    'tags',
    'tags.rename',
    (draft) => {
      findTag(draft, params.name).name = params.newName;
      return {};
    },
    before,
  );
  pushUndo(service, 'tags', { type: 'snapshot', entries: [clone(existing)] });
  publish(service, 'data.tags', { op: 'rename', id: existing.id, name: params.newName }, env);
  const entry = (next.entries || []).find((e) => e.id === existing.id);
  return { entry, merged: false, revision: next.revision };
}

async function tagsDelete(service, params, env) {
  /* 危险操作：确认门先于存在性检查（与 data.removeWhere 的 danger 优先级同口径）。 */
  const acknowledged = params.acknowledge === true || !!(env && env.acknowledge);
  if (!acknowledged)
    throw new OperationError('confirmation-required', 'tags.delete requires acknowledge:true', {
      name: params.name,
    });
  const before = service.store.readSidecar('tags');
  const existing = findTag(before, params.name);
  const { next } = await writeEnvelope(
    service,
    env,
    'tags',
    'tags.delete',
    (draft) => {
      draft.entries = (draft.entries || []).filter((entry) => entry.id !== existing.id);
      return {};
    },
    before,
  );
  pushUndo(service, 'tags', { type: 'restore', entries: [clone(existing)] });
  publish(service, 'data.tags', { op: 'delete', id: existing.id }, env);
  return { removed: 1, entry: clone(existing), revision: next.revision };
}

function queryTags(service, params) {
  const envelope = service.store.readSidecar('tags');
  const rows = (envelope.entries || [])
    .filter((entry) => !params.name || entry.name === params.name)
    .filter((entry) => !params.lecture || (entry.targets || []).some((target) => target.lecture === params.lecture))
    .map((entry) => clone(entry));
  const offset = Number.isInteger(params.offset) && params.offset > 0 ? params.offset : 0;
  const limit = Number.isInteger(params.limit) && params.limit > 0 ? params.limit : 100;
  return {
    items: rows.slice(offset, offset + limit),
    total: rows.length,
    offset,
    limit,
    truncated: offset + limit < rows.length,
  };
}

/* ST-57 3b（D59）：quiz 会话/历史只放宿主进程内存，不落 sidecar（不扩 SIDECAR_KINDS、不动
 * store/schema）；进程重启即清空。状态挂模块级 WeakMap、按 service 实例隔离。
 * 刻意不新增 service 顶层字段：TK-36（D-66）契约实测 15 个成员且与 handler 访问集双向相等，
 * 新增 quizSessions / quizHistory 两个 service 顶层字段会连带 operations.mjs（本单所有权外）与契约
 * 用例漂移；WeakMap 的语义仍是「宿主进程内存」。 */
const QUIZ_SESSION_LIMIT = 64;
const quizStates = new WeakMap();

function quizStateOf(service) {
  let state = quizStates.get(service);
  if (!state) {
    state = { sessions: new Map(), history: [], sessionSeq: 0, historySeq: 0 };
    quizStates.set(service, state);
  }
  return state;
}

/* 多工作区切换（docs/workspaces-design.md §3.5）：quiz 会话/历史按 service 实例挂 WeakMap，
 * 不会随 Store/config 切换自动失效，必须显式丢弃（切区后历史为空、旧 sessionId 不可交卷）。 */
export function resetPhase3EphemeralState(service) {
  quizStates.delete(service);
}

/* 自实现 mulberry32 + Fisher-Yates：可复现路径禁止 Math.random（同 seed 必须同题同序）。 */
function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffleWithSeed(rows, seed) {
  const out = rows.slice();
  const random = mulberry32(seed);
  for (let index = out.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1));
    [out[index], out[swap]] = [out[swap], out[index]];
  }
  return out;
}

/* 候选池：wrongbook 按 entries 原序、examples 按索引讲次序＋块序（确定性洗牌的输入顺序）；
 * mixed 以 lecture+blockId 去重（错题优先），避免同一道题出两次。 */
function quizCandidates(service, params) {
  const source = params.source || 'mixed';
  const excludeMastered = params.excludeMastered !== false;
  const wrongbook = service.store.readSidecar('wrongbook');
  const rows = [];
  const seen = new Set();
  if (source === 'wrongbook' || source === 'mixed') {
    for (const entry of wrongbook.entries || []) {
      if (params.lecture && entry.lecture !== params.lecture) continue;
      if (excludeMastered && entry.mastered) continue;
      const key = difficultyKeyOf(entry.difficulty);
      if (params.difficulty && key !== params.difficulty) continue;
      seen.add(`${entry.lecture}\u0000${entry.blockId}`);
      rows.push({
        blockId: entry.blockId,
        lecture: entry.lecture,
        label: entry.label || entry.blockId,
        difficulty: key,
        source: 'wrongbook',
      });
    }
  }
  if (source === 'examples' || source === 'mixed') {
    const mastered = new Set();
    if (excludeMastered) {
      for (const entry of wrongbook.entries || [])
        if (entry.mastered) mastered.add(`${entry.lecture}\u0000${entry.blockId}`);
    }
    const index = service.store.readIndex();
    const lectureKeys = params.lecture ? [params.lecture] : (index.lectures || []).map((lecture) => lecture.key);
    for (const key of lectureKeys) {
      for (const block of exampleBlocksOf(service, { key })) {
        if (!block || block.type !== 'example' || !block.id) continue;
        const marker = `${key}\u0000${block.id}`;
        if (mastered.has(marker) || seen.has(marker)) continue;
        seen.add(marker);
        const difficultyKey = difficultyKeyOf(block.data && block.data.difficulty);
        if (params.difficulty && difficultyKey !== params.difficulty) continue;
        rows.push({
          blockId: block.id,
          lecture: key,
          label: block.label || block.title || block.id,
          difficulty: difficultyKey,
          source: 'examples',
        });
      }
    }
  }
  return rows;
}

/* 抽题：qz-<13 位毫秒>-<3 位进程内序号>；items 只带 blockId/lecture/label/difficulty/source；
 * seed 缺省用当前毫秒（显式给 seed 才可跨调用复现）。 */
async function quizDraw(service, params, env) {
  const state = quizStateOf(service);
  const now = Date.now();
  const seed = Number.isInteger(params.seed) ? params.seed : now;
  const count = Number.isInteger(params.count) ? Math.min(Math.max(params.count, 1), 50) : 5;
  const items = shuffleWithSeed(quizCandidates(service, params), seed).slice(0, count);
  state.sessionSeq = (state.sessionSeq % 999) + 1;
  const sessionId = `qz-${now}-${String(state.sessionSeq).padStart(3, '0')}`;
  const createdAt = new Date(now).toISOString();
  const session = { sessionId, createdAt, lecture: params.lecture || '', source: params.source || 'mixed', items };
  state.sessions.set(sessionId, session);
  while (state.sessions.size > QUIZ_SESSION_LIMIT) state.sessions.delete(state.sessions.keys().next().value);
  publish(service, 'quiz.draw', { sessionId, count: items.length, source: session.source }, env);
  appendQuizEvent(service, env, {
    op: 'draw',
    sessionId,
    summary: quizEventSummary({ op: 'draw', sessionId, total: items.length, source: session.source }),
    lecture: session.lecture || '',
  });
  return { sessionId, items: items.map(clone), count: items.length, createdAt };
}

async function quizSubmit(service, params, env) {
  const state = quizStateOf(service);
  const session = state.sessions.get(params.sessionId);
  if (!session)
    throw new OperationError('not-found', `quiz session ${params.sessionId} not found`, {
      sessionId: params.sessionId,
    });
  const byBlock = new Map(session.items.map((item) => [item.blockId, item]));
  const results = [];
  const seen = new Set();
  let ignored = 0;
  for (const answer of params.answers || []) {
    if (seen.has(answer.blockId)) continue;
    const item = byBlock.get(answer.blockId);
    if (!item) {
      ignored += 1;
      continue;
    }
    seen.add(answer.blockId);
    results.push({
      blockId: item.blockId,
      lecture: item.lecture,
      label: item.label,
      difficulty: item.difficulty,
      source: item.source,
      result: answer.result,
    });
  }
  const correct = results.filter((row) => row.result === 'correct').length;
  const wrongRows = results.filter((row) => row.result === 'wrong');
  let collected = 0;
  let revision;
  /* 自动收错题：与 wrongbook.add 同一套条目形态，整批一次 writeEnvelope、同 id 跳过；
   * 无新增不写盘（也就不回 revision、不 publish）。difficulty 只落 schema 允许的三值。 */
  if (params.autoCollect !== false && wrongRows.length) {
    const before = service.store.readSidecar('wrongbook');
    const existingIds = new Set((before.entries || []).map((entry) => entry.id));
    const additions = [];
    for (const row of wrongRows) {
      const id = `wb-${row.lecture}-${row.blockId}`;
      if (existingIds.has(id)) continue;
      existingIds.add(id);
      additions.push(
        newWrongbookEntry({
          lecture: row.lecture,
          blockId: row.blockId,
          label: row.label,
          difficulty: ['easy', 'medium', 'hard'].includes(row.difficulty) ? row.difficulty : undefined,
        }),
      );
    }
    if (additions.length) {
      const { next } = await writeEnvelope(
        service,
        env,
        'wrongbook',
        'quiz.submit',
        (draft) => {
          draft.entries = [...(draft.entries || []), ...additions];
          return {};
        },
        before,
      );
      pushUndo(service, 'wrongbook', {
        type: 'remove',
        ids: additions.map((entry) => entry.id),
      });
      collected = additions.length;
      revision = next.revision;
      publish(service, 'data.wrongbook', { op: 'quizCollect', added: collected }, env);
    }
  }
  const at = isoNow();
  state.historySeq += 1;
  const summary = {
    seq: state.historySeq,
    at,
    sessionId: session.sessionId,
    lecture: session.lecture || '',
    source: session.source,
    total: session.items.length,
    correct,
    wrong: wrongRows.length,
    collected,
  };
  if (revision !== undefined) summary.revision = revision;
  state.history.push(summary);
  session.submittedAt = at;
  publish(
    service,
    'quiz.submit',
    { sessionId: session.sessionId, total: session.items.length, correct, wrong: wrongRows.length, collected },
    env,
  );
  appendQuizEvent(service, env, {
    op: 'submit',
    sessionId: session.sessionId,
    summary: quizEventSummary({
      op: 'submit',
      sessionId: session.sessionId,
      total: session.items.length,
      correct,
      wrong: wrongRows.length,
      collected,
    }),
    lecture: session.lecture || '',
  });
  const data = {
    sessionId: session.sessionId,
    total: session.items.length,
    correct,
    wrong: wrongRows.length,
    collected,
    results,
    ignored,
  };
  if (revision !== undefined) data.revision = revision;
  return data;
}

function quizHistory(service, params) {
  const state = quizStateOf(service);
  let rows = state.history.slice();
  if (params.since) {
    const from = Date.parse(params.since);
    rows = rows.filter((row) => Date.parse(row.at) >= from);
  }
  if (params.lecture) rows = rows.filter((row) => row.lecture === params.lecture);
  rows.sort((a, b) => String(b.at).localeCompare(String(a.at)) || b.seq - a.seq);
  const offset = Number.isInteger(params.offset) && params.offset > 0 ? params.offset : 0;
  const limit = Number.isInteger(params.limit) && params.limit > 0 ? params.limit : 100;
  return {
    items: rows.slice(offset, offset + limit).map(clone),
    total: rows.length,
    offset,
    limit,
    truncated: offset + limit < rows.length,
  };
}

/* W23 / D62：export.run 覆盖层固化。读 sidecar → 应用 edit/drag → 构建期同一渲染器重渲染
 * main 区 → 只写 <outDir>/export/ 新文件；原讲义与 data/ 一律不动。
 * 响应严格四字段（D-134）；mathErrors 只进 export.run 事件载荷并在非空时 console.warn。 */
async function exportRun(service, params, env) {
  if (env.acknowledge !== true && params.acknowledge !== true) {
    throw new OperationError('confirmation-required', 'export.run 会写 out/export/ 新文件，须带 acknowledge:true', {
      operation: 'export.run',
    });
  }
  const config = service.config || {};
  if (!config.projectDir) throw new OperationError('internal', 'service.config.projectDir 缺失，无法定位项目根');
  const outDir = config.outDir || 'out';
  const ownIndex = service.store.readIndex();
  const entry = (ownIndex.lectures || []).find((item) => item.key === params.lecture);
  if (!entry) throw new OperationError('not-found', `讲次 ${params.lecture} 不在清单里`, { lecture: params.lecture });
  const original = service.store.readContent(params.lecture);
  if (!original || !Array.isArray(original.blocks))
    throw new OperationError('not-found', `讲次内容不存在：${params.lecture}`, { lecture: params.lecture });

  /* target 先解析：越界/绝对路径在渲染前就拒，避免无谓渲染。 */
  const absoluteTarget = resolveExportTarget(
    config.projectDir,
    path.join(outDir, 'export'),
    params.target,
    entry.outputFile,
  );

  const include = new Set(params.include || []);
  let content = original;
  let appliedOps = 0;
  const changed = [];
  const markChanged = (ids) => {
    for (const id of ids || []) if (id && !changed.includes(id)) changed.push(id);
  };
  if (include.has('edit-overlay')) {
    const sidecar = service.store.readSidecar('edit-overlay');
    /* sidecar 混放多讲 ops 是常态：只取本讲；applyEditOps 对跨讲 op 仍按 bad-request 兜底。 */
    const ops = (sidecar.ops || []).filter((item) => item.lecture === params.lecture);
    /* D-40 导出语义一致：空 update 等不再被当作成功空操作；旧盘上的非法 op 在渲染前拒绝。 */
    for (const item of ops) {
      const issues = editContractIssues(service.editOpSchema, item);
      if (issues.length) {
        throw new OperationError('invalid-entry', `edit op ${item && item.opId} fails edit-ops contract`, {
          issues,
          opId: item && item.opId,
        });
      }
    }
    const result = applyEditOps(content, ops, params.lecture, { applyLatex: params.rebuildMath !== false });
    content = result.content;
    appliedOps += result.appliedOps;
    markChanged(result.changedIds);
  }
  if (include.has('drag-overlay')) {
    const sidecar = service.store.readSidecar('drag-overlay');
    const moves = ((sidecar.lectures || {})[params.lecture] || {}).moves || [];
    const result = applyDragMoves(content, moves);
    content = result.content;
    appliedOps += result.applied;
    markChanged(result.changedIds);
  }

  const render = renderLectureContent(content, createParseCache());
  const outRoot = path.resolve(config.projectDir, outDir);
  const lecturesDir = path.join(outRoot, 'lectures');
  const builtFile = path.resolve(lecturesDir, entry.outputFile);
  const relBuilt = path.relative(lecturesDir, builtFile);
  if (!relBuilt || relBuilt.startsWith('..') || path.isAbsolute(relBuilt))
    throw new OperationError('not-found', '清单 outputFile 越出 out/lectures', { outputFile: entry.outputFile });
  if (!fs.existsSync(builtFile))
    throw new OperationError('not-found', `讲义产物不存在：${entry.outputFile}`, {
      lecture: params.lecture,
      outputFile: entry.outputFile,
    });

  const html = renderExportedHtml(fs.readFileSync(builtFile, 'utf8'), render.contentHtml);
  fs.mkdirSync(path.dirname(absoluteTarget), { recursive: true });
  fs.writeFileSync(absoluteTarget, html, 'utf8');

  const outputFile = path.relative(config.projectDir, absoluteTarget).split(path.sep).join('/');
  if (render.mathErrors.length) {
    console.warn(`[export.run] ${params.lecture} 公式重渲染失败 ${render.mathErrors.length} 处（已保留原始公式源码）`);
  }
  publish(
    service,
    'export.run',
    { lecture: params.lecture, outputFile, appliedOps, mathErrors: render.mathErrors.length },
    env,
  );
  return { outputFile, appliedOps, blockCount: content.blocks.length, contentHashChanged: changed };
}

/**
 * 建 phase3 host handler 表。
 * @param {import('./operations.mjs').HostService} service TK-36 显式 interface 实例（不依赖具体 service 类）
 * @param {{ intentQueue: object }} [options] intentQueue 为必填注入（缺失抛 TypeError，保持既有行为）
 * @returns {Record<string, Function>}
 */
export function createPhase3Handlers(service, { intentQueue } = {}) {
  if (!intentQueue) throw new TypeError('intentQueue is required');
  if (!service.editOpSchema) throw new TypeError('service.editOpSchema (EDIT_OP_SCHEMA) is required');
  const handlers = {
    'marks.add': (params, env) => marksAdd(service, params, env),
    'marks.update': (params, env) => marksUpdate(service, params, env),
    'bookmarks.upsert': (params, env) => bookmarksUpsert(service, params, env),
    'wrongbook.add': (params, env) => wrongbookAdd(service, params, env),
    'wrongbook.grade': (params, env) => wrongbookGrade(service, params, env),
    'wrongbook.update': (params, env) => wrongbookUpdate(service, params, env),
    'wrongbook.batchAdd': (params, env) => wrongbookBatchAdd(service, params, env),
    'wrongbook.batchGrade': (params, env) => wrongbookBatchGrade(service, params, env),
    'progress.set': (params, env) => progressSet(service, params, env),
    'edit.apply': (params, env) => editApply(service, params, env),
    'edit.undo': (params, env) => editUndo(service, params, env),
    'edit.list': (params) => editList(service, params),
    'drag.apply': (params, env) => dragApply(service, params, env),
    'drag.list': (params) => dragList(service, params),
    'stats.overview': (params) => statsOverview(service, params),
    'math.get': (params) => {
      const block = blockOf(service, params.lecture, params.blockId);
      const math = mathTokensOf(block);
      /* ST-48（W19）：本版内容没有独立的 math 内容片——公式以 $...$ 嵌在 html / bodyHtml 里。
       * 恒回空数组会被模型读成「这块没有公式」，故空取数时给出口径说明与替代取法；
       * action 保留（66/76 计数与 tk197① 不动），mathIndex 越界仍回 not-found。 */
      if (!math.length && params.mathIndex === undefined) {
        return {
          math: [],
          blockId: params.blockId,
          note: '本版讲义内容没有独立的 math 内容片：公式以 $...$ 源形式嵌在 html / bodyHtml 里，math.get 只扫 content[].html。要取该块公式原文，用 content.block 读 bodyHtml 或 content[].html。This content has no standalone math parts; formulas are embedded as $...$ in html/bodyHtml — read the block with content.block.',
        };
      }
      const picked = params.mathIndex !== undefined ? math.filter((m) => m.index === params.mathIndex) : math;
      if (params.mathIndex !== undefined && !picked.length)
        throw new OperationError('not-found', `math index ${params.mathIndex} not in block ${params.blockId}`);
      return { math: picked, blockId: params.blockId };
    },
    'ai.collect': (params) => aiCollect(service, params),
    'query.tags': (params) => queryTags(service, params),
    'tags.upsert': (params, env) => tagsUpsert(service, params, env),
    'tags.detach': (params, env) => tagsDetach(service, params, env),
    'tags.rename': (params, env) => tagsRename(service, params, env),
    'tags.delete': (params, env) => tagsDelete(service, params, env),
    'quiz.draw': (params, env) => quizDraw(service, params, env),
    'quiz.submit': (params, env) => quizSubmit(service, params, env),
    'quiz.history': (params) => quizHistory(service, params),
    'export.run': (params, env) => exportRun(service, params, env),
    /* TK-8（D7-#7）：打印是面板侧动作（math-action 桥），本波面板未接 handler。继续走意图队列
     * 只会在无消费者时回 client-unavailable，工具面会按「已实现」反复重试；先由骨架直拒，
     * 面板接 handler 后改回上面的意图代理。 */
    'export.print': skeleton(
      'export.print',
      '打印由面板侧承接（math-action 桥），本波未接 handler；面板接 handler 后改回意图代理',
    ),
  };
  for (const name of ['math.copy', 'math.zoom']) {
    handlers[name] = async (params, env) => {
      const result = await intentQueue.request(name, params, { source: env.ctx.caller || 'tool' });
      if (!result.ok)
        throw operationError(
          (result.error && result.error.reason) || 'internal',
          result.error && result.error.message,
          result.error && result.error.details,
        );
      return result.data;
    };
  }
  return handlers;
}
