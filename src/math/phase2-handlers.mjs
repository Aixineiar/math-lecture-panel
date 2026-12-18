/* 阶段2 host 业务委托：查询、状态、sidecar写、元数据、事件与client意图代理。
 * TK-36（D13b 阶段3）：本文件的 handler 只依赖 operations.mjs 的 HostService 显式 interface
 * （JSDoc typedef + 运行时成员集合断言），不 import 具体 service 实现类（本文件对具体类零 import）；
 * service 读写面的成员全集与 store 子面见该 interface 的 HOST_SERVICE_MEMBERS / HOST_STORE_MEMBERS。 */
import { OperationError, operationError } from '../engine/node/ai-bus.mjs';
import { BRIDGE_CONTRACT, bridgeCapabilities } from '../shared/bridge-contract.mjs';
/* ST-54（D54）：难度桶口径与 stats.overview 单源共用（phase3-handlers 导出，两处不各写一套）。 */
import { difficultyKeyOf, emptyDifficultyBuckets } from './phase3-handlers.mjs';
import { MATH_SUBJECT } from './subject.mjs';

const clone = (value) => JSON.parse(JSON.stringify(value));
/* W2/A-N15（S-19）：与 plugin/lib/store.mjs 的 SIDECAR_KINDS 同源同序（基础四项取学科描述符，
 * 面板固定扩展四项）；跨树不直接 import store，由 w32 测试锁定与 SIDECAR_KINDS 逐项相等。 */
const HEALTH_SIDECAR_KINDS = Object.freeze([
  ...MATH_SUBJECT.sidecarKinds,
  'edit-overlay',
  'drag-overlay',
  'collections',
  'tags',
]);
const text = (value) =>
  String(value || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
const hasKeyword = (entry, keyword, fields) =>
  !keyword ||
  fields.some((field) =>
    String(entry[field] || '')
      .toLowerCase()
      .includes(keyword.toLowerCase()),
  );
const dueAt = (entry) => entry && entry.review && entry.review.dueAt;
const sortValue = (entry, key) =>
  key === 'dueAt' ? dueAt(entry) : key === 'stage' ? entry.review && entry.review.stage : entry[key];

/* 读点护栏（TK-4 / TK-5）：handler 直调同步的 store 读点；一旦读点被换成返回 Promise 的形态，
 * `clone(current)` 会把 Promise 序列化成 `{}`，draft 变成空草稿，随后整份覆写 sidecar——
 * 既有书签/标记/错题/进度连同 edit-overlay 已应用的 op 全部丢失。空草稿覆写无法靠
 * `draft.revision !== expected` 拦下（`undefined === undefined` 成立），也怕误伤缺字段的旧信封，
 * 故取「current 是 thenable 就抛 internal」。 */
function syncEnvelope(current, kind) {
  if (current && typeof current.then === 'function') {
    throw new OperationError('internal', `sidecar read for ${kind} returned a thenable; refusing to overwrite`, {
      kind,
    });
  }
  return current;
}

function paginate(rows, params, defaultSort = 'createdAt') {
  const sortBy = params.sortBy || defaultSort;
  const direction = params.order === 'asc' ? 1 : -1;
  const sorted = [...rows].sort((a, b) => {
    const av = sortValue(a, sortBy);
    const bv = sortValue(b, sortBy);
    const compared =
      typeof av === 'number' && typeof bv === 'number' ? av - bv : String(av ?? '').localeCompare(String(bv ?? ''));
    return compared * direction || String(a.id || a.lecture || '').localeCompare(String(b.id || b.lecture || ''));
  });
  const offset = params.offset || 0;
  const limit = params.limit || 100;
  return {
    items: sorted.slice(offset, offset + limit),
    total: sorted.length,
    offset,
    limit,
    truncated: offset + limit < sorted.length,
  };
}

function matchesFilter(entry, filter = {}) {
  /* tags 条目本身没有顶层 lecture（讲次挂在 targets 上）：lecture 过滤对 tags 按任一 target 命中。 */
  if (
    filter.lecture &&
    entry.lecture !== filter.lecture &&
    !(Array.isArray(entry.targets) && entry.targets.some((target) => target && target.lecture === filter.lecture))
  )
    return false;
  if (filter.color && entry.color !== filter.color) return false;
  if (filter.difficulty && entry.difficulty !== filter.difficulty) return false;
  if (filter.mastered !== undefined && !!entry.mastered !== filter.mastered) return false;
  if (filter.dueBefore && (!dueAt(entry) || dueAt(entry) >= filter.dueBefore)) return false;
  if (filter.name && entry.name !== filter.name) return false;
  return hasKeyword(entry, filter.keyword, ['note', 'quote', 'title', 'label', 'name']);
}

function querySidecar(service, kind, params) {
  const envelope = service.store.readSidecar(kind);
  let rows;
  if (kind === 'progress') {
    rows = Object.entries(envelope.lectures || {}).map(([lectureKey, entry]) => ({ lecture: lectureKey, ...entry }));
    rows = rows.filter(
      (entry) =>
        (!params.lecture || entry.lecture === params.lecture) &&
        (params.minRatio === undefined || entry.scrollRatio >= params.minRatio) &&
        (params.maxRatio === undefined || entry.scrollRatio <= params.maxRatio),
    );
  } else {
    rows = (envelope.entries || []).filter((entry) => matchesFilter(entry, params));
  }
  return {
    ...paginate(rows, params, kind === 'progress' ? 'updatedAt' : kind === 'wrongbook' ? 'addedAt' : 'createdAt'),
    revision: envelope.revision,
  };
}

function queryBlocks(service, params) {
  const index = service.store.readIndex();
  const rows = [];
  for (const item of index.lectures || []) {
    if (params.lecture && item.key !== params.lecture) continue;
    if (params.chapter && item.chapterId !== params.chapter) continue;
    const content = service.store.readContent(item.key);
    for (const block of (content && content.blocks) || []) {
      if (params.type && !params.type.includes(block.type)) continue;
      const plain = text(
        [block.title, block.label, block.bodyHtml, ...(block.content || []).map((part) => part.html)].join(' '),
      );
      if (params.keyword && !plain.toLowerCase().includes(params.keyword.toLowerCase())) continue;
      /* ST-41（W19）：行投影不得带 undefined 值键。l3 的 110 个块里 90 个没有 label，
       * `label: undefined` 经工具通道序列化时丢键，工具层比对原值判「非无损 JSON」整份拒收。
       * 缺省按空串落键（与 nx-row.mjs:68 的「有值才落键」相反——这里键位是稳定的行结构）。 */
      rows.push({
        lecture: item.key,
        blockId: block.id,
        type: block.type,
        title: block.title || '',
        label: block.label || '',
        snippet: plain.slice(0, 200),
      });
    }
  }
  return paginate(rows, params, 'lecture');
}

function expectedRevision(env, kind, current) {
  const expected = env.expectedRevision;
  if (expected && expected.kind !== kind)
    throw new OperationError('bad-request', `expectedRevision kind must be ${kind}`, { expected });
  return expected ? expected.revision : current.revision;
}

/* 写 sidecar 的共用信封。operationName 决定时间线动词：timeline.mjs 的 eventOp/operationForKind
 * 读 context.operation.name，data.undo 才映射成 restore、data.remove 映射成 remove。
 * 不透传就只能按 kind 猜成 update，§5.2 NX-04⑥ 要求的「undo 后 restore 事件可查」落不了地
 * ——缺的是这一处接线，不是映射表。 */
/* ST-01 边界映射（Lead D-21 确认，属 D7 预授权的最小边界映射；D-24 补齐同口径遗漏）：
 * `store.readSidecar` 入口已加 kind 白名单（抛 sidecar/invalid-entry）。ST-11 修后，
 * `data.batch` 的 step.params.kind 已按注册表声明集（9 值）在 schema 层原生收紧：注册表
 * 未声明的 kind 在进 handler 前即被拒，拒绝消息由 operation.validationMessage 生成
 * （bad-request / `unknown sidecar kind <k>`，与 index.js:1253-1255 同口径）。本映射保留为
 * 纵深防御：schema 放行但 store 读入口仍抛「未知 kind」的路径（如 host 回滚包六 kind 下的
 * tags、直连 store 的调用）仍映射回 bad-request；容器损坏等其余错误原样上抛。
 * D-24：`data.remove` / `data.removeWhere` 的直读点同样走本映射。 */
function isUnknownSidecarKindError(err) {
  return (
    !!err &&
    err.code === 'sidecar/invalid-entry' &&
    typeof err.message === 'string' &&
    err.message.startsWith('未知 sidecar 类型：')
  );
}

function readSidecarKindChecked(service, kind) {
  try {
    return service.store.readSidecar(kind);
  } catch (err) {
    if (isUnknownSidecarKindError(err)) {
      throw new OperationError('bad-request', `unknown sidecar kind ${kind}`, { kind });
    }
    throw err;
  }
}

/* ST-02（Lead D-28 批准形态；ST-11 修后保留为纵深防御）：`data.batch` 的 `step.params.kind`
 * 已按注册表声明集（9 值）在 schema 层原生收紧（phase2-operations.mjs 的 applyBatchStepKindSchema
 * 在装配完成后生效）：注册表未声明的 kind 在进 handler 前即被拒，拒绝消息由
 * operation.validationMessage 生成，与预检口径逐字一致。这里在 batch 入口按 **注册表 schema
 * 派生** 的 op 级合法 kind 集再预检
 * （`env.bus.get(step.op).input.properties.kind.enum`，单源、不另造白名单字面量）：负责 schema
 * 放行但不在该 step.op 枚举内的「跨 op 误用」分类，非法即抛
 * `bad-request` / `unknown sidecar kind <k>`（与 index.js:1253-1255 同口径），保住 tk34/tk209 锁定的
 * 外部分类与消息逐字不变。未声明 kind 枚举的 op 不校验（合法操作零拒绝）；kind 缺失或非字符串、
 * 以及其余参数错误，仍由 bus dispatch 产生既有分类与消息。tk210 锁预检独立贡献的机制不变。 */
function assertStepKindsAllowed(env, steps) {
  const bus = env && env.bus;
  if (!bus || typeof bus.get !== 'function') return;
  for (const step of steps) {
    const operation = bus.get(step.op);
    const properties = operation && operation.input ? operation.input.properties : null;
    const kindSchema = properties ? properties.kind : null;
    const allowed = kindSchema && Array.isArray(kindSchema.enum) ? kindSchema.enum : null;
    if (!allowed) continue;
    const kind = step.params && typeof step.params === 'object' ? step.params.kind : undefined;
    if (typeof kind !== 'string') continue;
    if (!allowed.includes(kind)) {
      throw new OperationError('bad-request', `unknown sidecar kind ${kind}`, { kind });
    }
  }
}

async function writeEnvelope(service, env, kind, mutate, operationName, base) {
  const current = syncEnvelope(readSidecarKindChecked(service, kind), kind);
  /* W4/A-N12：CAS 基准取“做决策时读到的信封”（调用方传入的 base 快照）；未传时用本次刚读的 current
   * （决策与读取同一时刻，无 TOCTOU 窗口）。env.expectedRevision 显式给出时仍以显式值为准（API 契约）。 */
  const expected = expectedRevision(env, kind, base || current);
  const draft = clone(current);
  const outcome = mutate(draft) || {};
  /* 没有 operation 名时保持原调用形态（不传 context），动词沿用 kind 推断 */
  const context = operationName ? { operation: { name: operationName, kind: 'write' }, env } : undefined;
  const next = await service.writeSidecar(kind, draft, expected, context);
  return { next, outcome };
}

function removeIds(draft, ids) {
  const wanted = new Set(ids);
  const removed = [];
  const retained = [];
  for (const entry of draft.entries || []) {
    if (wanted.has(entry.id)) removed.push(entry);
    else retained.push(entry);
  }
  draft.entries = retained;
  return removed;
}

function removeWhere(draft, filter) {
  const matched = (draft.entries || []).filter((entry) => matchesFilter(entry, filter));
  return removeIds(
    draft,
    matched.map((entry) => entry.id),
  );
}

/* W2/A-N03（D-34）：data.removeWhere 的 filter 按 kind 白名单校验；未知键/空对象/空 keyword 一律
 * bad-request 零写入，避免 anyObject + matchesFilter 把未识别键静默当“匹配全部”。 */
const REMOVE_WHERE_FILTER_KEYS = Object.freeze({
  marks: Object.freeze(['lecture', 'color', 'keyword']),
  bookmarks: Object.freeze(['lecture', 'keyword']),
  wrongbook: Object.freeze(['lecture', 'difficulty', 'mastered', 'dueBefore', 'keyword']),
  tags: Object.freeze(['lecture', 'name', 'keyword']),
});
const FILTER_COLORS = new Set(['green', 'amber']);
const FILTER_DIFFICULTIES = new Set(['easy', 'medium', 'hard']);
const FILTER_DATE_TIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;

function invalidFilter(kind, message, extra = {}) {
  return new OperationError('bad-request', message, { kind, ...extra });
}

function assertRemoveWhereFilter(kind, filter) {
  if (!filter || typeof filter !== 'object' || Array.isArray(filter))
    throw invalidFilter(kind, 'filter must be an object');
  const keys = Object.keys(filter);
  if (!keys.length) throw invalidFilter(kind, 'filter must not be empty');
  const allowed = REMOVE_WHERE_FILTER_KEYS[kind] || [];
  const unsupported = keys.filter((key) => !allowed.includes(key));
  if (unsupported.length)
    throw invalidFilter(
      kind,
      `unsupported filter key(s) for ${kind}: ${unsupported.join(', ')}; allowed: ${allowed.join(', ')}`,
      {
        unsupported,
        allowed: [...allowed],
      },
    );
  for (const key of keys) {
    const value = filter[key];
    const bad = () => invalidFilter(kind, `invalid filter.${key} for ${kind}`, { key });
    if (key === 'lecture') {
      if (typeof value !== 'string' || !/^l[0-9]+$/.test(value)) throw bad();
    } else if (key === 'color') {
      if (!FILTER_COLORS.has(value)) throw bad();
    } else if (key === 'difficulty') {
      if (!FILTER_DIFFICULTIES.has(value)) throw bad();
    } else if (key === 'mastered') {
      if (typeof value !== 'boolean') throw bad();
    } else if (key === 'dueBefore') {
      if (typeof value !== 'string' || !FILTER_DATE_TIME_RE.test(value) || Number.isNaN(Date.parse(value))) throw bad();
    } else if (key === 'name') {
      if (typeof value !== 'string' || value.length === 0) throw bad();
    } else if (key === 'keyword') {
      if (typeof value !== 'string' || value.trim().length === 0) throw bad();
    }
  }
}

/* W2/A-N05（D-35）：data.batch 顶层 idempotencyKey 的进程内有界缓存（10 分钟 / 256 条，不落盘，
 * 重启失效）。键为 (idempotencyKey, 去掉 idempotencyKey/acknowledge 的规范 params JSON)；
 * 仅缓存完全成功的批量结果；命中回放首次结果并置 env.replayed=true。 */
export const DATA_BATCH_IDEMPOTENCY_TTL_MS = 10 * 60 * 1000;
export const DATA_BATCH_IDEMPOTENCY_CAPACITY = 256;
const dataBatchIdempotencyStates = new WeakMap();

function dataBatchIdempotencyState(service) {
  let state = dataBatchIdempotencyStates.get(service);
  if (!state) {
    state = new Map();
    dataBatchIdempotencyStates.set(service, state);
  }
  return state;
}

/* 纯逻辑测试接缝：只读/调整缓存项过期时刻，不改变生产行为。 */
export function __dataBatchIdempotencyForTest(service) {
  return dataBatchIdempotencyState(service);
}

/* 多工作区切换（docs/workspaces-design.md §3.5）：幂等重放缓存按 service 实例挂 WeakMap，
 * 不会随 Store/config 切换自动失效，必须显式丢弃，防止 A 区的 idempotencyKey 在 B 区回放。 */
export function resetPhase2EphemeralState(service) {
  dataBatchIdempotencyStates.delete(service);
}

function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map((item) => canonicalJson(item)).join(',') + ']';
  return (
    '{' +
    Object.keys(value)
      .sort()
      .map((key) => JSON.stringify(key) + ':' + canonicalJson(value[key]))
      .join(',') +
    '}'
  );
}

function batchIdempotencyKeyOf(params) {
  return typeof params.idempotencyKey === 'string' && params.idempotencyKey.length > 0 ? params.idempotencyKey : null;
}

function batchRequestFingerprint(params) {
  const rest = { ...params };
  delete rest.idempotencyKey;
  delete rest.acknowledge;
  return canonicalJson(rest);
}

function pruneBatchIdempotency(state, now) {
  for (const [key, entry] of state) if (entry.expiresAt <= now) state.delete(key);
}

function lookupBatchIdempotency(service, key, fingerprint) {
  const state = dataBatchIdempotencyState(service);
  pruneBatchIdempotency(state, Date.now());
  const hit = state.get(key);
  if (!hit) return null;
  if (hit.fingerprint !== fingerprint)
    throw new OperationError(
      'idempotency-key-conflict',
      `idempotencyKey ${key} was already used with different params`,
      {
        idempotencyKey: key,
      },
    );
  return clone(hit.result);
}

function rememberBatchIdempotency(service, key, fingerprint, result) {
  if (!key) return;
  const state = dataBatchIdempotencyState(service);
  const now = Date.now();
  pruneBatchIdempotency(state, now);
  state.delete(key);
  while (state.size >= DATA_BATCH_IDEMPOTENCY_CAPACITY) {
    const oldest = state.keys().next().value;
    if (oldest === undefined) break;
    state.delete(oldest);
  }
  state.set(key, { fingerprint, result: clone(result), expiresAt: now + DATA_BATCH_IDEMPOTENCY_TTL_MS });
}

/* W2/A-N10（D-36）：data.undo 的逆动作执行器——按动作类型回滚；返回受影响条目供响应兼容。 */
const UNDO_ACTION_TYPES = new Set(['restore', 'remove', 'snapshot', 'progress-snapshot', 'drag-snapshot']);

function undoEntries(list) {
  return (Array.isArray(list) ? list : []).map((entry) => clone(entry));
}

function applyUndoAction(draft, action) {
  if (action.type === 'restore') {
    const existing = new Set((draft.entries || []).map((entry) => entry.id));
    const incoming = undoEntries(action.entries);
    draft.entries = [...(draft.entries || []), ...incoming.filter((entry) => !existing.has(entry.id))];
    return incoming;
  }
  if (action.type === 'remove') {
    const ids = new Set(Array.isArray(action.ids) ? action.ids : []);
    const removed = [];
    const kept = [];
    for (const entry of draft.entries || []) {
      if (ids.has(entry.id)) removed.push(entry);
      else kept.push(entry);
    }
    draft.entries = kept;
    return removed;
  }
  if (action.type === 'snapshot') {
    const incoming = undoEntries(action.entries);
    const rows = [...(draft.entries || [])];
    for (const entry of incoming) {
      const index = rows.findIndex((row) => row.id === entry.id);
      if (index >= 0) rows[index] = entry;
      else rows.push(entry);
    }
    draft.entries = rows;
    return incoming;
  }
  if (action.type === 'progress-snapshot' || action.type === 'drag-snapshot') {
    draft.lectures = { ...(draft.lectures || {}) };
    if (action.entry === null || action.entry === undefined) delete draft.lectures[action.lecture];
    else draft.lectures[action.lecture] = clone(action.entry);
    return [];
  }
  throw new OperationError('bad-request', 'unsupported undo action', { type: action && action.type });
}

function pushUndo(service, kind, action) {
  service.phase2UndoStacks ||= new Map();
  const stack = service.phase2UndoStacks.get(kind) || [];
  stack.push(action);
  while (stack.length > 64) stack.shift();
  service.phase2UndoStacks.set(kind, stack);
}

function undoStack(service, kind) {
  return (service.phase2UndoStacks && service.phase2UndoStacks.get(kind)) || [];
}

function finishSnapshot(service, params, out) {
  if (includeSnapshot(params, 'marks')) {
    const data = service.store.readSidecar('marks');
    const byColor = {};
    const byLecture = {};
    for (const entry of data.entries || []) {
      byColor[entry.color || ''] = (byColor[entry.color || ''] || 0) + 1;
      byLecture[entry.lecture] = (byLecture[entry.lecture] || 0) + 1;
    }
    out.marks = { total: (data.entries || []).length, byColor, byLecture, revision: data.revision };
  }
  if (includeSnapshot(params, 'bookmarks')) {
    const data = service.store.readSidecar('bookmarks');
    out.bookmarks = { total: (data.entries || []).length, revision: data.revision };
  }
  /* ST-57 3d（D61）：tags 面已落地（五条标签 handler 写 tags sidecar），快照改读真实数据：
   * total 为条目数、names 为标签名、revision 为 sidecar 版本号，不再置空、不再附 reason。 */
  if (includeSnapshot(params, 'tags')) {
    const data = service.store.readSidecar('tags');
    const entries = data.entries || [];
    out.tags = {
      total: entries.length,
      names: entries.map((entry) => entry.name),
      revision: data.revision,
    };
  }
  if (includeSnapshot(params, 'progress')) {
    const data = service.store.readSidecar('progress');
    const rows = Object.entries(data.lectures || {}).map(([lectureKey, entry]) => ({ lecture: lectureKey, ...entry }));
    const total = (service.store.readIndex().lectures || []).length;
    const lastRead = [...rows].sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))[0] || null;
    out.progress = {
      lecturesRead: rows.filter((entry) => entry.scrollRatio >= 0.99).length,
      lecturesTotal: total,
      avgRatio: rows.length ? rows.reduce((sum, entry) => sum + entry.scrollRatio, 0) / rows.length : 0,
      lastRead,
      revision: data.revision,
    };
  }
  if (includeSnapshot(params, 'catalog')) {
    const index = service.store.readIndex();
    out.catalog = {
      lectureCount: (index.lectures || []).length,
      chapters: (index.chapters || []).map((chapter) => ({
        id: chapter.id,
        title: chapter.title,
        lectureCount: (index.lectures || []).filter((item) => item.chapterId === chapter.id).length,
      })),
    };
  }
  return out;
}

function includeSnapshot(params, name) {
  return params.include.includes(name);
}

async function stateSnapshot(service, params) {
  const out = {};
  if (includeSnapshot(params, 'wrongbook')) {
    const summary = await service.wrongbookSummary();
    out.wrongbook = {
      total: summary.total,
      mastered: summary.mastered,
      pending: summary.pending,
      masteryRate: summary.total ? summary.mastered / summary.total : 0,
      dueQueue: (summary.dueQueue || []).slice(0, params.dueLimit),
      revision: summary.revision,
    };
  }
  if (includeSnapshot(params, 'examples')) {
    const result = await service.listExamples();
    const items = result.items || [];
    const byLecture = {};
    /* ST-54（D54）：难度桶与 stats.overview 的 exampleCounts 同源（phase3-handlers 导出单源），
     * 空值归 `unknown`，四桶恒在；修前固定 {easy,medium,hard} 且 `if (item.difficulty)` 漏计空值。 */
    const byDifficulty = emptyDifficultyBuckets();
    for (const item of items) {
      byLecture[item.lecture] = (byLecture[item.lecture] || 0) + 1;
      const difficulty = difficultyKeyOf(item.difficulty);
      byDifficulty[difficulty] = (byDifficulty[difficulty] || 0) + 1;
    }
    out.examples = { total: items.length, byLecture, byDifficulty };
  }
  return finishSnapshot(service, params, out);
}

function sanitizePaths(value, reveal) {
  if (reveal) return value;
  if (typeof value === 'string')
    return value.replace(
      /[A-Za-z]:[\\/][^\s"'<>|]*|\\\\[^\s"'<>|]+|(?<=^|[\s"'(（=：,，、])\/[^\s"'<>|]+/g,
      '<redacted-path>',
    );
  if (Array.isArray(value)) return value.map((item) => sanitizePaths(item, false));
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, sanitizePaths(item, false)]));
  return value;
}

/* ── ST-57 3a（D-122 暂存口径）：四条新增 host 读操作的 handler ──
 * 规格在 phase2-operations 的 ST57_READ_OPERATION_SPECS（本波暂不并入 PHASE2_OPERATION_SPECS，
 * 集成代理并入后本映射即生效）。内容读点复用 service.store.readContent、索引复用 readIndex、
 * sidecar 走既有 readSidecar，不另建读通道。 */
const SEGMENT_DEFAULT_COUNT = 20;
const ANSWER_DETAILS_CAPTURE = /<details\b[^>]*\bclass="[^"]*\banswer\b[^"]*"[^>]*>([\s\S]*?)<\/details>/i;
const ANSWER_DETAILS_BLOCK = /<details\b[^>]*\bclass="[^"]*\banswer\b[^"]*"[^>]*>[\s\S]*?<\/details>/gi;

function segmentItem(block) {
  const item = { id: block.id, type: block.type, parent: block.parent ?? null, order: block.order ?? 0 };
  if (block.label) item.label = block.label;
  if (block.title) item.title = block.title;
  if (typeof block.bodyHtml === 'string' && block.bodyHtml) item.bodyHtml = block.bodyHtml;
  if (Array.isArray(block.content) && block.content.length) item.content = block.content;
  return item;
}

function contentSegment(service, params) {
  const content = service.store.readContent(params.lecture);
  const blocks = content && Array.isArray(content.blocks) ? content.blocks : null;
  if (!blocks)
    throw new OperationError('not-found', `lecture ${params.lecture} has no content`, { lecture: params.lecture });
  const total = blocks.length;
  let start = 0;
  if (params.fromBlock !== undefined) {
    start = blocks.findIndex((block) => block.id === params.fromBlock);
    if (start < 0)
      throw new OperationError('not-found', `block ${params.fromBlock} not in ${params.lecture}`, {
        lecture: params.lecture,
        fromBlock: params.fromBlock,
      });
  }
  const count = params.count || SEGMENT_DEFAULT_COUNT;
  const picked = blocks.slice(start, start + count);
  return {
    lecture: params.lecture,
    fromBlock: picked.length ? picked[0].id : null,
    count: picked.length,
    total,
    items: picked.map(segmentItem),
    truncated: start + picked.length < total,
  };
}

function answerHtmlOf(bodyHtml) {
  const match = String(bodyHtml || '').match(ANSWER_DETAILS_CAPTURE);
  return match ? match[1] : '';
}

function withoutAnswerDetails(html) {
  return String(html || '').replace(ANSWER_DETAILS_BLOCK, '');
}

function contentExample(service, params) {
  const content = service.store.readContent(params.lecture);
  const found = ((content && content.blocks) || []).find((block) => block.id === params.blockId);
  if (!found || found.type !== 'example')
    throw new OperationError('not-found', `example block ${params.blockId} not in ${params.lecture}`, {
      lecture: params.lecture,
      blockId: params.blockId,
    });
  if (params.withAnswer === false) {
    const block = clone(found);
    if (typeof block.bodyHtml === 'string') block.bodyHtml = withoutAnswerDetails(block.bodyHtml);
    if (Array.isArray(block.content)) {
      block.content = block.content.map((part) =>
        part && part.k === 'html' && typeof part.html === 'string'
          ? { ...part, html: withoutAnswerDetails(part.html) }
          : part,
      );
    }
    return { block, answerHtml: '' };
  }
  return { block: found, answerHtml: answerHtmlOf(found.bodyHtml) };
}

function catalogChapter(service, params) {
  const index = service.store.readIndex();
  const chapter = (index.chapters || []).find((item) => item.id === params.id);
  if (!chapter) throw new OperationError('not-found', `chapter ${params.id} not found`, { id: params.id });
  const lectures = (index.lectures || [])
    .filter((lectureItem) => lectureItem.chapterId === chapter.id)
    .map((lectureItem) => ({
      key: lectureItem.key,
      number: lectureItem.number,
      title: lectureItem.title || '',
      exampleCount: Number(lectureItem.exampleCount) || 0,
    }));
  return { chapter: { id: chapter.id, title: chapter.title || '' }, lectures, total: lectures.length };
}

function wrongbookDue(service, params) {
  const envelope = service.store.readSidecar('wrongbook');
  const within = params.within || 7;
  const horizon = Date.now() + within * 24 * 60 * 60 * 1000;
  const items = (envelope.entries || [])
    .filter(
      (entry) =>
        (params.includeMastered === true || !entry.mastered) &&
        entry.review &&
        typeof entry.review.dueAt === 'string' &&
        !Number.isNaN(Date.parse(entry.review.dueAt)) &&
        Date.parse(entry.review.dueAt) <= horizon,
    )
    .sort((a, b) =>
      a.review.dueAt < b.review.dueAt
        ? -1
        : a.review.dueAt > b.review.dueAt
          ? 1
          : a.id < b.id
            ? -1
            : a.id > b.id
              ? 1
              : 0,
    )
    .map((entry) => ({
      id: entry.id,
      lecture: entry.lecture,
      blockId: entry.blockId,
      label: entry.label || '',
      difficulty: entry.difficulty || null,
      stage: entry.review.stage ?? 0,
      mastered: entry.mastered === true,
      dueAt: entry.review.dueAt,
      addedAt: entry.addedAt || null,
    }));
  return { items, total: items.length, within };
}

/**
 * 建 phase2 host handler 表。
 * @param {import('./operations.mjs').HostService} service TK-36 显式 interface 实例（不依赖具体 service 类）
 * @param {{ intentQueue: object }} [options] intentQueue 为必填注入（缺失抛 TypeError，保持既有行为）
 * @returns {Record<string, Function>}
 */
export function createPhase2Handlers(service, { intentQueue } = {}) {
  if (!intentQueue) throw new TypeError('intentQueue is required');
  service.intentQueue = intentQueue;
  const handlers = {
    'query.blocks': (params) => queryBlocks(service, params),
    'query.wrongbook': (params) => querySidecar(service, 'wrongbook', params),
    'query.marks': (params) => querySidecar(service, 'marks', params),
    'query.bookmarks': (params) => querySidecar(service, 'bookmarks', params),
    'query.progress': (params) => querySidecar(service, 'progress', params),
    /* ST-57 3a（D-122 暂存口径）：四条读操作的 handler；并入注册表后即可派发。 */
    'content.segment': (params) => contentSegment(service, params),
    'content.example': (params) => contentExample(service, params),
    'catalog.chapter': (params) => catalogChapter(service, params),
    'wrongbook.due': (params) => wrongbookDue(service, params),

    'state.current': (params) => {
      const snapshot = service.phase2StateSnapshot;
      if (!snapshot) throw new OperationError('client-unavailable', 'no client state report received');
      const age = Math.max(0, Date.now() - Date.parse(snapshot.at));
      const current = clone(snapshot);
      delete current.receivedAt;
      return { ...current, stale: age > params.maxAgeMs };
    },
    'state.snapshot': (params) => stateSnapshot(service, params),
    'state.report': (params, env) => {
      service.phase2StateSeq = (service.phase2StateSeq || 0) + 1;
      service.phase2StateSnapshot = { ...clone(params), receivedAt: new Date().toISOString() };
      intentQueue.publishEvent(
        'state.report',
        { seq: service.phase2StateSeq },
        { source: env.ctx.caller || 'client', traceId: env.ctx.traceId },
      );
      return { seq: service.phase2StateSeq, accepted: true };
    },

    'data.remove': async (params, env) => {
      /* W2/A-N02（D-34）：危险操作确认门先于存在性检查，无 ack 零写入（与 tags.delete 同口径）。 */
      if (!(params.acknowledge === true || (env && env.acknowledge === true)))
        throw new OperationError('confirmation-required', 'data.remove requires acknowledge:true', {
          kind: params.kind,
          ids: params.ids,
        });
      const before = readSidecarKindChecked(service, params.kind);
      const wanted = new Set(params.ids);
      const present = (before.entries || []).filter((entry) => wanted.has(entry.id));
      if (!present.length)
        throw new OperationError('not-found', 'none of the requested entries exist', { ids: params.ids });
      const { next, outcome } = await writeEnvelope(
        service,
        env,
        params.kind,
        (draft) => ({
          removed: removeIds(draft, params.ids),
        }),
        'data.remove',
        before,
      );
      pushUndo(service, params.kind, { type: 'restore', entries: outcome.removed });
      intentQueue.publishEvent(
        `data.${params.kind}`,
        { op: 'remove', ids: outcome.removed.map((entry) => entry.id) },
        { source: env.ctx.caller, traceId: env.ctx.traceId },
      );
      return { removed: outcome.removed.length, entries: outcome.removed, revision: next.revision };
    },
    'data.removeWhere': async (params, env) => {
      /* W2/A-N03（D-34）：形状先于确认门（非法 filter 永远 bad-request 零写入），确认门先于配额/写入。 */
      assertRemoveWhereFilter(params.kind, params.filter);
      if (!(params.acknowledge === true || (env && env.acknowledge === true)))
        throw new OperationError('confirmation-required', 'data.removeWhere requires acknowledge:true');
      const current = syncEnvelope(readSidecarKindChecked(service, params.kind), params.kind);
      const matched = (current.entries || []).filter((entry) => matchesFilter(entry, params.filter));
      if (matched.length > 1000)
        throw new OperationError('quota-exceeded', 'matched entries exceed 1000', { matched: matched.length });
      if (!matched.length || env.dryRun)
        return {
          matched: matched.length,
          ids: matched.map((entry) => entry.id),
          removed: 0,
          revision: current.revision,
          dryRun: env.dryRun,
        };
      const { next, outcome } = await writeEnvelope(
        service,
        env,
        params.kind,
        (draft) => ({
          removed: removeWhere(draft, params.filter),
        }),
        'data.removeWhere',
        current,
      );
      pushUndo(service, params.kind, { type: 'restore', entries: outcome.removed });
      intentQueue.publishEvent(
        `data.${params.kind}`,
        { op: 'removeWhere', count: outcome.removed.length },
        { source: env.ctx.caller, traceId: env.ctx.traceId },
      );
      return {
        matched: matched.length,
        ids: matched.map((entry) => entry.id),
        removed: outcome.removed.length,
        revision: next.revision,
        dryRun: false,
      };
    },
    'data.undo': async (params, env) => {
      const stack = undoStack(service, params.kind);
      if (!stack.length) throw new OperationError('not-found', `undo stack is empty for ${params.kind}`);
      const steps = Math.min(params.steps || 1, stack.length);
      /* 从栈顶向下选取最多 steps 个可执行动作；不可执行动作自动跳过并清理，不堵塞后续 restore/snapshot。 */
      const actions = [];
      const skipped = [];
      for (let index = stack.length - 1; index >= 0 && actions.length < steps; index -= 1) {
        const action = stack[index];
        if (action && UNDO_ACTION_TYPES.has(action.type)) actions.push(action);
        else skipped.push(action);
      }
      if (!actions.length) {
        if (skipped.length) stack.splice(-skipped.length, skipped.length);
        throw new OperationError('bad-request', 'unsupported undo action');
      }
      const touched = [];
      const { next } = await writeEnvelope(
        service,
        env,
        params.kind,
        (draft) => {
          /* 逆序（最新动作先回滚），保证“新增→修改”这类复合历史恢复等价数据。 */
          for (const action of actions) touched.push(...applyUndoAction(draft, action));
        },
        'data.undo',
      );
      stack.splice(-(actions.length + skipped.length), actions.length + skipped.length);
      intentQueue.publishEvent(
        `data.${params.kind}`,
        { op: 'undo', count: actions.length },
        { source: env.ctx.caller, traceId: env.ctx.traceId },
      );
      return { undone: actions.length, entries: touched, revision: next.revision, stackDepth: stack.length };
    },
    'data.batch': async (params, env) => {
      if (!params.steps.length) throw new OperationError('bad-request', 'steps must not be empty');
      const kinds = [...new Set(params.steps.map((step) => step.params.kind).filter(Boolean))];
      const sameKind =
        kinds.length === 1 &&
        params.steps.every((step) => ['data.remove', 'data.removeWhere'].includes(step.op) && !step.params.dryRun);
      /* W2/A-N02（D-34）：任何 data.remove / data.removeWhere 步骤都属危险删除：无确认在 kind 预检、
       * 派发与原子写之前整批拒绝且零写入；确认来自 envelope 或对应危险步骤各自的 acknowledge:true。 */
      const deleteSteps = params.steps.filter((step) => step.op === 'data.remove' || step.op === 'data.removeWhere');
      const acknowledged =
        env.acknowledge === true || deleteSteps.every((step) => !!(step.params && step.params.acknowledge === true));
      if (deleteSteps.length && !acknowledged) {
        throw new OperationError('confirmation-required', 'batch containing danger steps requires acknowledge:true');
      }
      /* ST-02（D-28）：按 step.op 注册表 schema 派生的合法 kind 集预检（保持在确认门之后）。 */
      assertStepKindsAllowed(env, params.steps);
      /* W2/A-N05（D-35）：顶层 idempotencyKey 的进程内回放/冲突检查（在全部前置门之后、任何写入之前）。 */
      const idempotencyKey = batchIdempotencyKeyOf(params);
      const fingerprint = idempotencyKey ? batchRequestFingerprint(params) : null;
      if (idempotencyKey) {
        const replayed = lookupBatchIdempotency(service, idempotencyKey, fingerprint);
        if (replayed) {
          if (env) env.replayed = true;
          return replayed;
        }
      }
      const finish = (result) => {
        rememberBatchIdempotency(service, idempotencyKey, fingerprint, result);
        return result;
      };
      if (sameKind) {
        const kind = kinds[0];
        const stepRevisions = params.steps.filter((step) => step.expectedRevision).map((step) => step.expectedRevision);
        if (stepRevisions.length && new Set(stepRevisions.map((item) => JSON.stringify(item))).size > 1)
          throw new OperationError('bad-request', 'same-kind batch steps use conflicting expected revisions');
        const expected = stepRevisions[0] || env.expectedRevision;
        const effectiveEnv = { ...env, expectedRevision: expected };
        const results = [];
        const removedAll = [];
        const { next } = await writeEnvelope(
          service,
          effectiveEnv,
          kind,
          (draft) => {
            for (const step of params.steps) {
              const removed =
                step.op === 'data.remove' ? removeIds(draft, step.params.ids) : removeWhere(draft, step.params.filter);
              removedAll.push(...removed);
              results.push({ op: step.op, ok: true, data: { removed: removed.length, entries: removed } });
            }
          },
          'data.batch',
        );
        if (!removedAll.length)
          return finish({
            results,
            committedKinds: [{ kind, revision: service.store.readSidecar(kind).revision }],
            atomic: true,
            partial: false,
            committed: params.steps.length,
            skipped: 0,
            failed: 0,
            summary: `已提交 ${params.steps.length} 步、跳过 0 步`,
          });
        pushUndo(service, kind, { type: 'restore', entries: removedAll });
        intentQueue.publishEvent(
          `data.${kind}`,
          { op: 'batch', count: removedAll.length },
          { source: env.ctx.caller, traceId: env.ctx.traceId },
        );
        return finish({
          results,
          committedKinds: [{ kind, revision: next.revision }],
          atomic: true,
          partial: false,
          committed: params.steps.length,
          skipped: 0,
          failed: 0,
          summary: `已提交 ${params.steps.length} 步、跳过 0 步`,
        });
      }
      const results = [];
      const committedKinds = [];
      for (const step of params.steps) {
        const result = await env.bus.dispatch({
          v: 1,
          op: step.op,
          params: step.params,
          ctx: env.ctx,
          expectedRevision: step.expectedRevision || env.expectedRevision,
          acknowledge: env.acknowledge,
        });
        results.push({ op: step.op, ok: result.ok, ...(result.ok ? { data: result.data } : { error: result.error }) });
        if (result.ok && result.data && result.data.revision !== undefined && step.params.kind)
          committedKinds.push({ kind: step.params.kind, revision: result.data.revision });
        if (!result.ok && params.stopOnError) break;
      }
      /* ST-52（W19）：中途失败仍回 ok:true，失败塞在 results 里，模型只看「有没有 Error」会漏。
       * 补「已提交 N 步、跳过 M 步」摘要字段与文案；W2/A-N13（D-36 关联）：partial 在循环结束后按最终
       * 计数计算——有成功且有失败或跳过才为 true（先失败后成功不再误报 false）。 */
      const committed = results.filter((entry) => entry.ok).length;
      const skipped = params.steps.length - results.length;
      const failed = results.length - committed;
      const partial = committed > 0 && (failed > 0 || skipped > 0);
      const result = {
        results,
        committedKinds,
        atomic: false,
        partial,
        committed,
        skipped,
        failed,
        summary: `已提交 ${committed} 步、跳过 ${skipped} 步`,
      };
      /* W2/A-N05：只有整批全部成功才进幂等缓存；任何失败/跳过批都不缓存，允许调用方重试。 */
      if (failed === 0 && skipped === 0) return finish(result);
      return result;
    },

    'meta.catalog': (params) => {
      const ops = service.bus
        .list()
        .filter(
          (op) =>
            (params.includeInternal || !op.internal) &&
            (!params.domain || op.name.startsWith(params.domain + '.')) &&
            (!params.channel || op.channels.includes(params.channel)) &&
            (op.subject === '*' || op.subject === params.subject),
        );
      return {
        ops: ops.map((op) => ({
          name: op.name,
          version: op.version,
          title: op.title,
          kind: op.kind,
          channels: op.channels,
          home: op.home,
          deprecated: op.deprecated,
        })),
        count: ops.length,
        subject: params.subject,
        registryVersion: '1.0.0',
      };
    },
    'meta.describe': (params) => {
      const op = service.bus.get(params.op);
      if (!op) {
        /* ST-45（W19）：消息逐字不动（既有分类面），details 补可纠正的候选——同域 op 名与
         * 全部合法域。工具层把 details 拼进它自己的异常消息，模型据此改 op。 */
        const names = service.bus.list().map((item) => item.name);
        const domain = String(params.op).split('.')[0];
        throw new OperationError('op-unknown', `unknown operation: ${params.op}`, {
          op: params.op,
          candidates: names.filter((name) => name.startsWith(domain + '.')).slice(0, 8),
          domains: [...new Set(names.map((name) => name.split('.')[0]))],
        });
      }
      const data = {};
      for (const key of [
        'name',
        'version',
        'since',
        'deprecated',
        'title',
        'description',
        'kind',
        'channels',
        'home',
        'input',
        'output',
        'errors',
        'sideEffects',
        'idempotent',
        'undoable',
        'confirm',
        'channelDefaults',
        'examples',
      ]) {
        if (op[key] !== undefined) data[key] = clone(op[key]);
      }
      if (params.format === 'zod-source') {
        data.input = JSON.stringify(data.input);
        data.output = JSON.stringify(data.output);
      }
      return data;
    },
    'meta.health': (params) => {
      const include = params.include || ['config', 'index', 'cache', 'bridge', 'subjects', 'intent', 'deferred'];
      const out = {};
      if (include.includes('config')) out.config = sanitizePaths(service.config, params.revealPaths);
      if (include.includes('index')) {
        const index = service.store.readIndex();
        out.index = {
          lectures: (index.lectures || []).length,
          chapters: (index.chapters || []).length,
          builtAt: index.generatedAt || null,
          stale: false,
        };
      }
      if (include.includes('cache'))
        out.cache = {
          digestBudgetBytes: service.digestCache.budgetBytes,
          digestResidentBytes: service.digestCache.residentBytes,
          entries: service.digestCache.size,
          hitRate: null,
        };
      if (include.includes('bridge'))
        out.bridge = {
          channel: BRIDGE_CONTRACT.channel,
          version: BRIDGE_CONTRACT.version,
          messages: BRIDGE_CONTRACT.messages.length,
          capabilities: bridgeCapabilities(),
        };
      if (include.includes('subjects'))
        out.subjects = [
          {
            id: 'math-lecture',
            displayName: '高等数学',
            sidecarKinds: [...HEALTH_SIDECAR_KINDS],
            opsCount: service.bus.list().length,
          },
        ];
      if (include.includes('intent')) out.intent = intentQueue.stats();
      if (include.includes('deferred'))
        out.deferred = {
          H1: { ready: false },
          H2: { ready: false },
          H3: { ready: false },
          H4: { ready: false },
          H5: { ready: false },
          H6: { ready: false },
          P1: { ready: false },
          P2: { ready: false },
          P3: { ready: false },
          P4: { ready: false },
        };
      return out;
    },
    'admin.reindex': async (params, env) => {
      const result = await service.reindexIndexes(params);
      intentQueue.publishEvent('admin.reindex', result, { source: env.ctx.caller, traceId: env.ctx.traceId });
      return result;
    },
    'event.poll': (params) => intentQueue.pollEvents(params),
    'intent.poll': (params) => intentQueue.pollIntents(params),
    'intent.ack': (params) => intentQueue.ack(params.seq, params.result),
  };

  /* client 半操作的意图队列代理名单（A3 机制）：rpc / tool 两个通道都经 intentQueue.request
   * 落到浏览器里的同一条面板 bus。NX-05 补 ui.result（§2.6 第十条，AI 把查询结果推给结果面）；
   * NX-R1 补 collection.open（client 半集合页签打开，host 入队后由面板 bus 承接）。
   * 名单只列 client-home 操作；面板侧未落地的消费点由面板 bus 回 client-unavailable，不在 host 侧造假结果。 */
  for (const name of [
    'nav.tab',
    'nav.jump',
    'nav.sideView',
    'nav.find',
    'nav.select',
    'ui.set',
    'ui.toast',
    'ui.result',
    'collection.open',
  ]) {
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
