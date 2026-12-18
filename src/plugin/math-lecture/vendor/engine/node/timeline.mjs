/* NX-01 时间线数据层：跨进程锁内分段、整行追加、提交后记录、坏行容错。
 * 本模块只提供存储与写入中间件；查询/统计操作由 NX-02 在消费这些原语时另行注册。 */
import fs from 'node:fs';
import path from 'node:path';
import { withFileLock } from '../../shared/atomic-write.mjs';
import { OperationError } from './ai-bus.mjs';

export const TIMELINE_CAPACITY = Object.freeze({
  maxEventsPerSegment: 5000,
  maxSegmentBytes: 4 * 1024 * 1024,
  retainedSegments: 32,
  progressThrottleMs: 600000,
  snapshotMaxBytes: 2048,
  collectionMaxEntries: 64,
  collectionMaxItems: 200,
});

export const TIMELINE_KIND_OPS = Object.freeze({
  wrongbook: Object.freeze(['add', 'remove', 'update', 'grade', 'restore']),
  bookmarks: Object.freeze(['add', 'remove', 'update', 'restore']),
  marks: Object.freeze(['add', 'remove', 'update', 'restore']),
  progress: Object.freeze(['update']),
  collections: Object.freeze(['save', 'remove', 'restore']),
  tags: Object.freeze(['add', 'update', 'remove', 'restore']),
  quiz: Object.freeze(['draw', 'submit']),
  'edit-overlay': Object.freeze(['update', 'restore']),
  'drag-overlay': Object.freeze(['update', 'restore']),
});

const SEGMENT_RE = /^timeline-(\d{6})\.jsonl$/;
const EVENT_ID_RE = /^ev-(\d{6})-(\d{6})$/;
const DATE_TIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const KINDS = new Set(Object.keys(TIMELINE_KIND_OPS));
const SOURCES = new Set(['service', 'rpc', 'tool', 'bridge', 'client', 'intent']);
const pad6 = (value) => String(value).padStart(6, '0');
const segmentName = (number) => `timeline-${pad6(number)}.jsonl`;
const clone = (value) => JSON.parse(JSON.stringify(value));
const bytes = (text) => Buffer.byteLength(text, 'utf8');
function appendText(file, text) {
  const fd = fs.openSync(file, 'a');
  try {
    fs.writeFileSync(fd, text, 'utf8');
    fs.fsyncSync(fd);
    if (process.env.MLP_NX01_DEBUG_IO) {
      console.log(
        JSON.stringify({
          op: 'append',
          file: path.basename(file),
          stat: fs.fstatSync(fd).ino,
          size: fs.fstatSync(fd).size,
        }),
      );
    }
  } finally {
    fs.closeSync(fd);
  }
}
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function invalidEntry(message, details = {}) {
  return new OperationError('invalid-entry', message, details);
}

function assertSummary(summary) {
  return typeof summary === 'string' && summary.length > 0 && summary.length <= 200
    ? summary
    : summaryOf({ kind: 'progress', op: 'update' });
}

function readJsonLines(file, warnings, logger) {
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (error && error.code === 'ENOENT') return [];
    throw error;
  }
  if (!raw) return [];
  const lines = raw.split('\n');
  const rows = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (!line) continue;
    try {
      rows.push(JSON.parse(line));
    } catch {
      const warning = {
        code: 'invalid-line',
        file: path.basename(file),
        line: index + 1,
        message: '时间线坏行已跳过',
      };
      warnings.push(warning);
      if (logger && typeof logger.error === 'function') logger.error(warning.message, warning);
    }
  }
  return rows;
}

function normalizeEvent(event, id) {
  if (!isObject(event)) throw invalidEntry('timeline event must be an object');
  const normalized = { id, ...clone(event) };
  if (!KINDS.has(normalized.kind)) throw invalidEntry('timeline event kind is not declared', { kind: normalized.kind });
  if (!Object.values(TIMELINE_KIND_OPS).flat().includes(normalized.op)) {
    throw invalidEntry('timeline event op is not declared', { op: normalized.op });
  }
  if (!TIMELINE_KIND_OPS[normalized.kind].includes(normalized.op)) {
    throw invalidEntry('timeline event op is not declared for kind', { kind: normalized.kind, op: normalized.op });
  }
  if (typeof normalized.entryId !== 'string' || !normalized.entryId) {
    throw invalidEntry('timeline event entryId is required');
  }
  if (typeof normalized.at !== 'string' || !DATE_TIME_RE.test(normalized.at)) {
    throw invalidEntry('timeline event at must be date-time');
  }
  if (!SOURCES.has(normalized.source)) throw invalidEntry('timeline event source is not declared');
  if (!Number.isInteger(normalized.revision) || normalized.revision < 0) {
    throw invalidEntry('timeline event revision must be a non-negative integer');
  }
  normalized.summary = assertSummary(normalized.summary);
  return normalized;
}

export class TimelineStore {
  constructor(sidecarDir, options = {}) {
    if (typeof sidecarDir !== 'string' || !sidecarDir) throw new TypeError('sidecarDir is required');
    this.sidecarDir = path.resolve(sidecarDir);
    this.directory = path.join(this.sidecarDir, 'timeline');
    this.currentPath = path.join(this.directory, 'timeline-current.jsonl');
    this.lockPath = path.join(this.directory, 'timeline.append.lock');
    this.logger = options.logger || null;
  }

  readEvents() {
    const warnings = [];
    const rows = [];
    let names = [];
    try {
      names = fs.readdirSync(this.directory);
    } catch (error) {
      if (error && error.code === 'ENOENT') return { events: [], warnings };
      throw error;
    }
    const sealed = names
      .map((name) => name.match(SEGMENT_RE))
      .filter(Boolean)
      .sort((a, b) => Number(a[1]) - Number(b[1]))
      .map((match) => match[0]);
    for (const name of [...sealed, 'timeline-current.jsonl']) {
      if (names.includes(name)) rows.push(...readJsonLines(path.join(this.directory, name), warnings, this.logger));
    }
    return { events: rows, warnings };
  }

  _readCurrentForAppend() {
    const { warnings } = { warnings: [] };
    let raw = '';
    try {
      raw = fs.readFileSync(this.currentPath, 'utf8');
    } catch (error) {
      if (!error || error.code !== 'ENOENT') throw error;
    }
    const events = readJsonLines(this.currentPath, warnings, this.logger);
    return { raw, events, warnings };
  }

  _sealCurrent(segment, raw, failForTest = false) {
    if (process.env.MLP_NX01_FAIL_RENAME === '1' || failForTest) {
      const failure = new Error('injected seal rename failure');
      failure.code = 'EIO';
      throw failure;
    }
    const target = path.join(this.directory, segmentName(segment));
    if (fs.existsSync(target)) throw new Error(`timeline segment already exists: ${segmentName(segment)}`);
    /* 当前段整体改名，后续追加以新文件名重新打开 current。 */
    fs.renameSync(this.currentPath, target);
  }

  _pruneSegments() {
    const sealed = fs
      .readdirSync(this.directory)
      .map((name) => name.match(SEGMENT_RE))
      .filter(Boolean)
      .map((match) => ({ name: match[0], number: Number(match[1]) }))
      .sort((a, b) => b.number - a.number);
    for (const item of sealed.slice(TIMELINE_CAPACITY.retainedSegments)) {
      fs.rmSync(path.join(this.directory, item.name), { force: true });
    }
  }

  append(inputEvents) {
    if (!Array.isArray(inputEvents) || inputEvents.length === 0) return [];
    fs.mkdirSync(this.directory, { recursive: true });
    return withFileLock(this.lockPath, () => {
      const current = this._readCurrentForAppend();
      let raw = current.raw;
      let segment = 0;
      let currentEvents = current.events;
      let currentBytes = bytes(raw);
      const ids = new Set();
      const sealed = fs.readdirSync(this.directory);
      for (const name of sealed) {
        const match = name.match(SEGMENT_RE);
        if (match) segment = Math.max(segment, Number(match[1]));
      }
      if (currentEvents.length === 0 && currentBytes === 0 && segment > 0) segment += 1;
      const last = currentEvents.at(-1);
      if (last && typeof last.id === 'string') {
        const match = last.id.match(EVENT_ID_RE);
        if (match) segment = Math.max(segment, Number(match[1]));
      }
      if (segment === 0) segment = 1;
      let sequence = 0;
      if (last && typeof last.id === 'string') {
        const match = last.id.match(EVENT_ID_RE);
        if (match && Number(match[1]) === segment) sequence = Number(match[2]);
      }
      const written = [];
      for (const input of inputEvents) {
        if (currentEvents.length > 0 && currentBytes > 0 && !raw.endsWith('\n')) {
          appendText(this.currentPath, '\n');
          raw += '\n';
          currentBytes += 1;
        }
        if (currentEvents.length > 0 && currentEvents.at(-1).id) {
          const match = currentEvents.at(-1).id.match(EVENT_ID_RE);
          if (match) {
            segment = Number(match[1]);
            sequence = Number(match[2]);
          }
        }
        if (
          currentEvents.length >= TIMELINE_CAPACITY.maxEventsPerSegment ||
          (currentBytes > 0 && currentBytes >= TIMELINE_CAPACITY.maxSegmentBytes)
        ) {
          this._sealCurrent(segment, raw);
          segment += 1;
          sequence = 0;
          currentEvents = [];
          raw = '';
          currentBytes = 0;
        }
        const event = normalizeEvent(input, `ev-${pad6(segment)}-${pad6(sequence + 1)}`);
        if (ids.has(event.id)) throw new Error(`duplicate timeline event id: ${event.id}`);
        const line = JSON.stringify(event) + '\n';
        if (currentBytes > 0 && currentBytes + bytes(line) > TIMELINE_CAPACITY.maxSegmentBytes) {
          this._sealCurrent(segment, raw);
          segment += 1;
          sequence = 0;
          currentEvents = [];
          raw = '';
          currentBytes = 0;
        }
        appendText(this.currentPath, line);
        if (process.env.MLP_NX01_DEBUG_IO && currentEvents.length < 3)
          console.log('POSTAPPEND', event.id, fs.readFileSync(this.currentPath, 'utf8').slice(-500));
        raw += line;
        currentBytes += bytes(line);
        currentEvents.push(event);
        ids.add(event.id);
        written.push(event);
        sequence += 1;
      }
      this._pruneSegments();
      return written;
    });
  }
}

function summaryOf(event) {
  const target = event.sessionId || event.label || event.entryId || event.lecture || '';
  if (event.op === 'add') return `加入${event.kind}：${target}`;
  if (event.op === 'remove') return `移除${event.kind}：${target}`;
  if (event.op === 'update') return `更新${event.kind}：${target}`;
  if (event.op === 'restore') return `恢复${event.kind}：${target}`;
  if (event.op === 'grade') return `判分${event.kind}：${target}`;
  if (event.op === 'draw')
    return `抽题${event.kind}：${target}${Number.isInteger(event.total) ? `（${event.total} 题）` : ''}`;
  if (event.op === 'submit') {
    const parts = [];
    if (Number.isInteger(event.total)) parts.push(`共 ${event.total} 题`);
    if (Number.isInteger(event.correct)) parts.push(`对 ${event.correct}`);
    if (Number.isInteger(event.wrong)) parts.push(`错 ${event.wrong}`);
    if (Number.isInteger(event.collected)) parts.push(`收错题 ${event.collected}`);
    return `提交${event.kind}：${target}${parts.length ? `（${parts.join('，')}）` : ''}`;
  }
  return `保存${event.kind}：${target}`;
}

/* W3 冻结的 quiz 显式 append 约定（W1 在 quizDraw/quizSubmit 调用）：
 * 事件字段 { at, kind:'quiz', op:'draw'|'submit', entryId: sessionId, sessionId, summary, source,
 * traceId?, lecture?（仅非空）, revision: 0 }；本函数只负责 ≤200 字的人读结果摘要。
 * 事件本体由 W1 组装后交 service.store.timelineStore.append([event])（同步、不传 id）。 */
export function quizEventSummary({ op, sessionId, total, correct, wrong, collected, source } = {}) {
  const id = String(sessionId || '');
  if (op === 'draw') {
    const count = Number.isInteger(total) ? total : 0;
    return `抽题 quiz：${id}（${count} 题${source ? `，来源 ${source}` : ''}）`;
  }
  if (op === 'submit') {
    const count = (value) => (Number.isInteger(value) ? value : 0);
    return (
      `提交 quiz：${id}（共 ${count(total)} 题，对 ${count(correct)}，错 ${count(wrong)}，` +
      `收错题 ${count(collected)}）`
    );
  }
  return `quiz：${id}`;
}

function snapshotOf(entry) {
  if (!isObject(entry)) return { snapshot: { value: entry ?? null }, snapshotTruncated: true };
  const original = clone(entry);
  if (bytes(JSON.stringify(original)) <= TIMELINE_CAPACITY.snapshotMaxBytes) return { snapshot: original };
  const result = {};
  for (const [key, value] of Object.entries(original)) {
    if (typeof value === 'string') {
      let end = value.length;
      while (end >= 0) {
        const candidate = { ...result, [key]: value.slice(0, end) };
        if (bytes(JSON.stringify(candidate)) <= TIMELINE_CAPACITY.snapshotMaxBytes) {
          result[key] = value.slice(0, end);
          break;
        }
        end = Math.max(0, end - Math.max(1, Math.ceil(end / 8)));
      }
    } else {
      const candidate = { ...result, [key]: value };
      if (bytes(JSON.stringify(candidate)) <= TIMELINE_CAPACITY.snapshotMaxBytes) result[key] = clone(value);
    }
  }
  return { snapshot: result, snapshotTruncated: true };
}

function changesOf(before, after) {
  const changes = [];
  const keys = new Set([...Object.keys(before || {}), ...Object.keys(after || {})]);
  for (const field of keys) {
    if (same(before && before[field], after && after[field])) continue;
    changes.push({ field, before: before && before[field], after: after && after[field] });
    if (changes.length >= 8) break;
  }
  return changes;
}

function eventOp(operationName, defaultOp) {
  if (typeof operationName !== 'string') return defaultOp;
  /* data.undo / edit.undo（direction=undo|redo 共用同一操作名）/ *.redo / sidecar.restore → restore。
   * data.batch 不再一律 remove：同 kind 删除批次的移除行由 diff 的移除分支 defaultOp='remove' 决定；
   * 跨 kind 批次经 bus 逐 step 派发，内层 handler 透传自己的真实操作名（新增/判分不会被误记 remove）。 */
  if (operationName === 'sidecar.restore' || operationName.endsWith('.undo') || operationName.endsWith('.redo'))
    return 'restore';
  if (operationName === 'collection.save') return 'save';
  if (operationName.endsWith('.remove') || operationName.endsWith('.removeWhere')) return 'remove';
  return defaultOp;
}

function operationForKind(name, kind, added = false) {
  if (kind === 'wrongbook') {
    if (name === 'wrongbook.grade' || name === 'wrongbook.batchGrade') return 'grade';
    if (name === 'wrongbook.update') return 'update';
    if (name === 'wrongbook.add' || name === 'wrongbook.batchAdd' || name === 'quiz.submit') return 'add';
    return 'update';
  }
  if (kind === 'bookmarks' || kind === 'marks') {
    if (name.endsWith('.add')) return 'add';
    if (name.endsWith('.upsert')) return added ? 'add' : 'update';
    if (name.endsWith('.update')) return 'update';
    return 'update';
  }
  if (kind === 'progress') return 'update';
  if (kind === 'collections') return name === 'collection.save' ? 'save' : 'update';
  if (kind === 'tags') {
    if (name === 'tags.delete') return 'remove';
    if (name === 'tags.upsert') return added ? 'add' : 'update';
    return 'update';
  }
  if (kind === 'quiz') return name === 'quiz.draw' ? 'draw' : name === 'quiz.submit' ? 'submit' : 'update';
  return 'update';
}

function sourceOf(context) {
  const value = context && context.env && context.env.ctx && context.env.ctx.caller;
  return SOURCES.has(value) ? value : 'service';
}

function traceOf(context) {
  const value = context && context.env && context.env.ctx && context.env.ctx.traceId;
  return typeof value === 'string' && value ? value.slice(0, 40) : undefined;
}

function rowsFor(kind, envelope) {
  if (kind === 'progress' || kind === 'drag-overlay') {
    return Object.entries((envelope && envelope.lectures) || {}).map(([lecture, value]) => ({
      key: lecture,
      lecture,
      value,
    }));
  }
  if (kind === 'edit-overlay') {
    return ((envelope && envelope.ops) || []).map((value) => ({ key: value.opId, value }));
  }
  return ((envelope && envelope.entries) || []).map((value) => ({ key: value.id, value }));
}

function summaryFor(kind, op, entry) {
  const label = (entry && (entry.label || entry.title || entry.name)) || '';
  return summaryOf({ kind, op, label, entryId: entry && entry.id, lecture: entry && entry.lecture });
}

export class TimelineWriteMiddleware {
  constructor(store, options = {}) {
    this.store = store;
    this.kindOps = options.kindOps || TIMELINE_KIND_OPS;
    this.logger = options.logger || store.logger;
    this.progressLast = new Map();
    this.progressLoaded = false;
  }

  afterWrite(context) {
    if (!context || !context.kind) return [];
    return this.commit(context.kind, context.before, () => context.after, context);
  }

  commit(kind, before, write, context = {}) {
    const after = write();
    if (!after) return after;
    const operation = context.operation || {};
    let events = this.diff(kind, before, after, context);
    if (events.length === 0 && operation.kind === 'write' && context.restore === true) {
      events = [this._kindRestore(kind, after, context)];
    }
    events = events.filter((event) => this._allowed(kind, event.op));
    if (kind === 'progress') events = this._throttleProgress(events);
    if (events.length) this.store.append(events);
    return after;
  }

  _allowed(kind, op) {
    return Array.isArray(this.kindOps[kind]) && this.kindOps[kind].includes(op);
  }

  _kindRestore(kind, after, context) {
    return {
      at: after.updatedAt,
      kind,
      op: 'restore',
      entryId: kind,
      summary: `恢复${kind}：备份恢复`,
      source: sourceOf(context),
      traceId: traceOf(context),
      revision: after.revision,
    };
  }

  _throttleProgress(events) {
    if (!this.progressLoaded) {
      this.progressLoaded = true;
      for (const event of this.store.readEvents().events) {
        if (event.kind === 'progress') this.progressLast.set(event.entryId, Date.parse(event.at));
      }
    }
    const accepted = [];
    for (const event of events) {
      const previous = this.progressLast.get(event.entryId);
      const at = Date.parse(event.at);
      if (
        Number.isFinite(previous) &&
        Number.isFinite(at) &&
        at >= previous &&
        at - previous < TIMELINE_CAPACITY.progressThrottleMs
      )
        continue;
      this.progressLast.set(event.entryId, at);
      accepted.push(event);
    }
    return accepted;
  }

  diff(kind, before, after, context = {}) {
    const name = (context.operation && context.operation.name) || '';
    const beforeRows = new Map(rowsFor(kind, before).map((row) => [row.key, row]));
    const afterRows = new Map(rowsFor(kind, after).map((row) => [row.key, row]));
    const events = [];
    const make = (op, row, entry, extra = {}) => {
      const value = row && row.value ? row.value : entry;
      const event = {
        at: after.updatedAt,
        kind,
        op,
        entryId: String((row && row.key) || (value && value.id) || ''),
        summary: summaryFor(kind, op, value),
        source: sourceOf(context),
        traceId: traceOf(context),
        revision: after.revision,
        ...extra,
      };
      if (row && row.lecture) event.lecture = row.lecture;
      if (value && value.lecture) event.lecture = value.lecture;
      if (value && value.blockId) event.blockId = value.blockId;
      if (value && value.label) event.label = value.label;
      if (!event.lecture && kind === 'progress') event.lecture = event.entryId;
      if (op === 'add' || op === 'remove' || op === 'restore') Object.assign(event, snapshotOf(value));
      if (op === 'update' || op === 'grade') event.changes = extra.changes || [];
      if (event.traceId === undefined) delete event.traceId;
      return event;
    };
    for (const [key, row] of beforeRows) {
      if (!afterRows.has(key)) events.push(make(eventOp(name, 'remove'), row));
    }
    for (const [key, row] of afterRows) {
      const previous = beforeRows.get(key);
      if (!previous) {
        const defaultOp = operationForKind(name, kind, true);
        events.push(make(eventOp(name, defaultOp), row));
      } else if (!same(previous.value, row.value)) {
        const defaultOp = operationForKind(name, kind, false);
        events.push(make(eventOp(name, defaultOp), row, row.value, { changes: changesOf(previous.value, row.value) }));
      }
    }
    return events;
  }
}

export function createTimelineMiddleware(options) {
  const store = options instanceof TimelineStore ? options : new TimelineStore(options.sidecarDir, options);
  return new TimelineWriteMiddleware(store, options instanceof TimelineStore ? {} : options);
}
