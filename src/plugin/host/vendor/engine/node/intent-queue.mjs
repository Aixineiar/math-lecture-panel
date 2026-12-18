/* host→client 意图与事件共用环形队列：512条、seq续读、长轮询、ack等待与超时。 */
export const INTENT_QUEUE_CAPACITY = 512;
export const INTENT_WAIT_MS_MAX = 25000;
const DEFAULT_ACK_TIMEOUT_MS = 8000;
const CONSUMER_LEASE_MS = 30000;

export class IntentQueueError extends Error {
  constructor(reason, message, details = {}) {
    super(message || reason);
    this.name = 'IntentQueueError';
    this.reason = reason;
    this.details = { ...details, reason };
    this.code = ['bridge-timeout', 'client-unavailable'].includes(reason)
      ? 'gateway/internal'
      : reason === 'not-found'
        ? 'math-lecture/not-found'
        : 'gateway/bad-request';
    this.retryable = ['bridge-timeout', 'client-unavailable'].includes(reason);
  }
}

function boundedInteger(value, name, min, max, fallback) {
  const out = value === undefined ? fallback : value;
  if (!Number.isInteger(out) || out < min || out > max) {
    throw new IntentQueueError('bad-request', `${name} must be an integer in [${min}, ${max}]`, { [name]: out });
  }
  return out;
}

function clone(value) {
  if (value === undefined) return undefined;
  return JSON.parse(JSON.stringify(value));
}

function summarizePayload(payload, maxBytes = 2048) {
  const raw = JSON.stringify(payload === undefined ? null : payload);
  if (Buffer.byteLength(raw, 'utf8') <= maxBytes) return clone(payload);
  return { truncated: true, json: raw.slice(0, maxBytes), originalBytes: Buffer.byteLength(raw, 'utf8') };
}

export class IntentQueue {
  constructor(options = {}) {
    this.capacity = options.capacity || INTENT_QUEUE_CAPACITY;
    if (this.capacity !== INTENT_QUEUE_CAPACITY) throw new Error('intent queue capacity is frozen at 512');
    this.now = options.now || Date.now;
    this.ring = new Array(this.capacity);
    this.seq = 0;
    this.size = 0;
    this.nextSlot = 0;
    this.pollWaiters = new Set();
    this.ackWaiters = new Map();
    this.completedAcks = new Map();
    this.expiredAcks = new Set();
    this.consumerLeaseUntil = 0;
    this.activePolls = 0;
    this.lastAckAt = null;
    this.disposed = false;
  }

  _assertOpen() {
    if (this.disposed) throw new IntentQueueError('client-unavailable', 'intent queue is disposed');
  }

  _append(entry) {
    this._assertOpen();
    this.seq += 1;
    const item = { ...entry, seq: this.seq, at: entry.at || new Date(this.now()).toISOString() };
    this.ring[this.nextSlot] = item;
    this.nextSlot = (this.nextSlot + 1) % this.capacity;
    this.size = Math.min(this.size + 1, this.capacity);
    this._flushPolls();
    return item;
  }

  publishEvent(topic, payload, options = {}) {
    if (typeof topic !== 'string' || !topic) throw new IntentQueueError('bad-request', 'event topic is required');
    return this._append({
      kind: 'event',
      topic,
      payload: summarizePayload(payload),
      op: options.op || topic,
      source: options.source || 'service',
      traceId: options.traceId,
    });
  }

  publishIntent(op, params, options = {}) {
    if (typeof op !== 'string' || !op) throw new IntentQueueError('bad-request', 'intent op is required');
    const item = this._append({ kind: 'intent', op, params: clone(params || {}), source: options.source || 'tool' });
    item.replyTo = item.seq;
    return item;
  }

  request(op, params, options = {}) {
    this._assertOpen();
    if (!this._hasConsumer()) throw new IntentQueueError('client-unavailable', 'no mounted panel consumer');
    const timeoutMs = boundedInteger(options.timeoutMs, 'timeoutMs', 1, 60000, DEFAULT_ACK_TIMEOUT_MS);
    const item = this.publishIntent(op, params, options);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.ackWaiters.delete(item.seq);
        this.expiredAcks.add(item.seq);
        reject(
          new IntentQueueError('bridge-timeout', `intent ack timed out after ${timeoutMs}ms`, {
            seq: item.seq,
            timeoutMs,
          }),
        );
      }, timeoutMs);
      this.ackWaiters.set(item.seq, { resolve, reject, timer });
    });
  }

  _hasConsumer() {
    return this.activePolls > 0 || this.now() < this.consumerLeaseUntil;
  }

  _items() {
    const first = this.seq - this.size + 1;
    const out = [];
    for (let seq = Math.max(1, first); seq <= this.seq; seq += 1) {
      const item = this.ring[(seq - 1) % this.capacity];
      if (item && item.seq === seq) out.push(item);
    }
    return out;
  }

  _page({ sinceSeq, limit, eventsOnly, topics }) {
    const oldest = this.seq - this.size + 1;
    /* 环已覆盖 sinceSeq 之后的条目时才算溢出：sinceSeq=0 且 oldest>1 同样丢过条目，必须报 true。 */
    const overflow = sinceSeq < oldest - 1;
    const isSettledIntent = (item) =>
      item.kind === 'intent' && (this.completedAcks.has(item.seq) || this.expiredAcks.has(item.seq));
    const matchTopic = (topic) =>
      topics.includes('*') ||
      topics.some((pattern) => (pattern.endsWith('.*') ? topic.startsWith(pattern.slice(0, -1)) : topic === pattern));
    const items = [];
    let scannedSeq = sinceSeq;
    for (const item of this._items()) {
      if (item.seq <= sinceSeq) continue;
      scannedSeq = item.seq;
      /* A-N08：已 ack（含重复 ack 幂等）或已超时过期的 intent 不再下发；未 ack 的仍可被
       * sinceSeq=0 的新 consumer 接管。eventsOnly 页本来就不含 intent，此过滤对其无影响。 */
      if (isSettledIntent(item)) continue;
      if (eventsOnly && (item.kind !== 'event' || !matchTopic(item.topic))) continue;
      items.push(clone(item));
      if (items.length >= limit) break;
    }
    return { items, overflow, nextSeq: scannedSeq > sinceSeq ? scannedSeq : this.seq };
  }

  async _waitForPage(options, eventsOnly) {
    this._assertOpen();
    const immediate = this._page({ ...options, eventsOnly });
    if (immediate.items.length || options.waitMs === 0 || this.disposed) return immediate;
    const started = this.now();
    this.activePolls += 1;
    try {
      return await new Promise((resolve) => {
        const waiter = { options, eventsOnly, resolve, timer: null };
        waiter.timer = setTimeout(() => {
          this.pollWaiters.delete(waiter);
          const page = this._page({ ...options, eventsOnly });
          resolve({ ...page, waitedMs: Math.max(0, this.now() - started) });
        }, options.waitMs);
        this.pollWaiters.add(waiter);
      });
    } finally {
      this.activePolls = Math.max(0, this.activePolls - 1);
    }
  }

  async pollIntents(params = {}) {
    const sinceSeq = boundedInteger(params.sinceSeq, 'sinceSeq', 0, Number.MAX_SAFE_INTEGER, 0);
    const waitMs = boundedInteger(params.waitMs, 'waitMs', 0, INTENT_WAIT_MS_MAX, 25000);
    const limit = boundedInteger(params.limit, 'limit', 1, 32, 32);
    this.consumerLeaseUntil = this.now() + CONSUMER_LEASE_MS;
    const page = await this._waitForPage({ sinceSeq, waitMs, limit, topics: ['*'] }, false);
    return { items: page.items, nextSeq: page.nextSeq, overflow: page.overflow, waitedMs: page.waitedMs || 0 };
  }

  async pollEvents(params = {}) {
    const sinceSeq = boundedInteger(params.sinceSeq, 'sinceSeq', 0, Number.MAX_SAFE_INTEGER, 0);
    const waitMs = boundedInteger(params.waitMs, 'waitMs', 0, INTENT_WAIT_MS_MAX, 0);
    const limit = boundedInteger(params.limit, 'limit', 1, 200, 50);
    const topics = params.topics === undefined ? ['*'] : params.topics;
    if (!Array.isArray(topics) || !topics.length || topics.some((topic) => typeof topic !== 'string' || !topic)) {
      throw new IntentQueueError('bad-request', 'topics must be a non-empty string array');
    }
    const page = await this._waitForPage({ sinceSeq, waitMs, limit, topics }, true);
    return { events: page.items, nextSeq: page.nextSeq, overflow: page.overflow, waitedMs: page.waitedMs || 0 };
  }

  _flushPolls() {
    for (const waiter of [...this.pollWaiters]) {
      const page = this._page({ ...waiter.options, eventsOnly: waiter.eventsOnly });
      if (!page.items.length) continue;
      clearTimeout(waiter.timer);
      this.pollWaiters.delete(waiter);
      waiter.resolve({ ...page, waitedMs: 0 });
    }
  }

  ack(seq, result) {
    this._assertOpen();
    if (!Number.isInteger(seq) || seq < 1 || seq > this.seq)
      throw new IntentQueueError('bad-request', `invalid ack seq: ${seq}`, { seq });
    if (!result || typeof result !== 'object' || typeof result.ok !== 'boolean') {
      throw new IntentQueueError('bad-request', 'ack result must be a result envelope', { seq });
    }
    const fingerprint = JSON.stringify(result);
    if (this.completedAcks.has(seq)) {
      if (this.completedAcks.get(seq) !== fingerprint)
        throw new IntentQueueError('bad-request', `conflicting duplicate ack: ${seq}`, { seq });
      return { accepted: true, duplicate: true };
    }
    const waiter = this.ackWaiters.get(seq);
    if (!waiter) {
      const queued = this._items().find((item) => item.seq === seq);
      if (queued && queued.kind !== 'intent')
        throw new IntentQueueError('bad-request', `event seq cannot be acked: ${seq}`, { seq });
      if (this.expiredAcks.has(seq) || !queued) {
        throw new IntentQueueError('not-found', `ack seq expired or unknown: ${seq}`, { seq });
      }
      throw new IntentQueueError('bad-request', `seq is not awaiting ack: ${seq}`, { seq });
    }
    clearTimeout(waiter.timer);
    this.ackWaiters.delete(seq);
    this.completedAcks.set(seq, fingerprint);
    this.expiredAcks.delete(seq);
    while (this.completedAcks.size > this.capacity) this.completedAcks.delete(this.completedAcks.keys().next().value);
    this.lastAckAt = this.now();
    waiter.resolve(result);
    return { accepted: true, duplicate: false };
  }

  stats() {
    return {
      seq: this.seq,
      size: this.size,
      capacity: this.capacity,
      pending: this.ackWaiters.size,
      waiters: this.pollWaiters.size,
      consumers: this._hasConsumer() ? Math.max(1, this.activePolls) : 0,
      lastAckAt: this.lastAckAt,
      disposed: this.disposed,
    };
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const waiter of this.pollWaiters) {
      clearTimeout(waiter.timer);
      waiter.resolve({ items: [], nextSeq: this.seq, overflow: false, waitedMs: 0 });
    }
    this.pollWaiters.clear();
    for (const waiter of this.ackWaiters.values()) {
      clearTimeout(waiter.timer);
      waiter.reject(new IntentQueueError('client-unavailable', 'intent queue disposed'));
    }
    this.ackWaiters.clear();
    this.activePolls = 0;
    this.consumerLeaseUntil = 0;
  }
}
