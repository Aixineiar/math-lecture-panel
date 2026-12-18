/* AIAPI 操作总线：同一注册表驱动 host、浏览器与工具代理。
 * 旧13别名保留 invoke(name,...args) 原委托；新调用统一走 dispatch(envelope)。 */
import { deriveErrorPrefix, subjectErrorPrefix } from './subject.mjs';

export const AI_BUS_ENVELOPE_VERSION = 1;

export const OPERATION_REASONS = Object.freeze([
  'bad-request',
  'op-unknown',
  'op-deprecated',
  'not-found',
  'revision-conflict',
  'invalid-entry',
  'digest-expired',
  'config-invalid',
  'directory-not-found',
  'path-guard',
  'confirmation-required',
  'capability-unsupported',
  'bridge-timeout',
  'client-unavailable',
  'quota-exceeded',
  'idempotency-key-conflict',
  'internal',
]);

const RETRYABLE = new Set(['revision-conflict', 'digest-expired', 'bridge-timeout', 'client-unavailable']);
const BUSINESS = new Set(['not-found', 'revision-conflict', 'digest-expired', 'config-invalid']);
const INTERNAL = new Set(['bridge-timeout', 'client-unavailable', 'internal']);
/* 能力缺席（未实现骨架）独立成码：既不是参数错误，也不是内部故障，调用方据此区分「能力未上线」。 */
const CAPABILITY = new Set(['capability-unsupported']);
const ABS_PATH_RE = /[A-Za-z]:[\\/][^\s"'<>|]*|\\\\[^\s"'<>|]+|(?<=^|[\s"'(（=：,，、])\/[^\s"'<>|]+/g;

/* 业务错误码前缀由 subject.id 派生（TK-169 S2⑨）：注册表为空回落数学学科现值 'math-lecture'，
 * 值冻结由 tests/engineering/tk169-subject.test.mjs 断言（派生结果===现值）。 */
export function operationCode(reason) {
  if (BUSINESS.has(reason)) return `${deriveErrorPrefix(subjectErrorPrefix())}/${reason}`;
  if (INTERNAL.has(reason)) return 'gateway/internal';
  if (CAPABILITY.has(reason)) return 'gateway/capability-unsupported';
  return 'gateway/bad-request';
}

export function sanitizeOperationMessage(value) {
  if (value == null) return '';
  return String(value).replace(ABS_PATH_RE, '<redacted-path>');
}

export class OperationError extends Error {
  constructor(reason, message, details = {}, options = {}) {
    super(message || reason);
    this.name = 'OperationError';
    this.reason = OPERATION_REASONS.includes(reason) ? reason : 'internal';
    this.code = options.code || operationCode(this.reason);
    this.retryable = options.retryable ?? RETRYABLE.has(this.reason);
    this.details = details && typeof details === 'object' ? details : {};
  }
}

export function operationError(reason, message, details, options) {
  return new OperationError(reason, message, details, options);
}

function typeMatches(value, type) {
  if (type === 'object') return value !== null && typeof value === 'object' && !Array.isArray(value);
  if (type === 'array') return Array.isArray(value);
  if (type === 'integer') return Number.isInteger(value);
  if (type === 'null') return value === null;
  if (type === 'number') return typeof value === 'number' && Number.isFinite(value);
  if (type === 'any') return true;
  return typeof value === type;
}

/* 跨运行时 JSON Schema 子集校验。zod schema 也受支持（safeParse），浏览器不依赖 Node 包。 */
export function validateOperationValue(schema, value, path = '$', applyDefaults = false) {
  if (!schema || Object.keys(schema).length === 0) return { ok: true, value, errors: [] };
  if (typeof schema.safeParse === 'function') {
    const parsed = schema.safeParse(value);
    return parsed.success
      ? { ok: true, value: parsed.data, errors: [] }
      : { ok: false, value, errors: (parsed.error.issues || []).map((issue) => `${path}: ${issue.message}`) };
  }
  const errors = [];
  let out = value;
  if (out === undefined && schema.default !== undefined) out = JSON.parse(JSON.stringify(schema.default));
  if (schema.const !== undefined && out !== schema.const)
    errors.push(`${path}: expected constant ${JSON.stringify(schema.const)}`);
  if (schema.enum && !schema.enum.includes(out)) errors.push(`${path}: expected one of ${schema.enum.join(', ')}`);
  if (schema.anyOf) {
    const matches = schema.anyOf.some((branch) => validateOperationValue(branch, out, path, applyDefaults).ok);
    if (!matches) errors.push(`${path}: no anyOf branch matched`);
  }
  const types = schema.type ? (Array.isArray(schema.type) ? schema.type : [schema.type]) : null;
  if (out === undefined) {
    if (types) errors.push(`${path}: value is required`);
    return { ok: errors.length === 0, value: out, errors };
  }
  if (types && !types.some((type) => typeMatches(out, type))) {
    errors.push(`${path}: expected ${types.join('|')}`);
    return { ok: false, value: out, errors };
  }
  if (typeof out === 'string') {
    if (schema.minLength !== undefined && out.length < schema.minLength)
      errors.push(`${path}: shorter than ${schema.minLength}`);
    if (schema.maxLength !== undefined && out.length > schema.maxLength)
      errors.push(`${path}: longer than ${schema.maxLength}`);
    if (schema.pattern && !new RegExp(schema.pattern).test(out)) errors.push(`${path}: pattern mismatch`);
    if (schema.format === 'date-time' && !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(out)) {
      errors.push(`${path}: expected date-time`);
    }
  }
  if (typeof out === 'number') {
    if (schema.minimum !== undefined && out < schema.minimum) errors.push(`${path}: below ${schema.minimum}`);
    if (schema.maximum !== undefined && out > schema.maximum) errors.push(`${path}: above ${schema.maximum}`);
  }
  if (Array.isArray(out)) {
    if (schema.minItems !== undefined && out.length < schema.minItems)
      errors.push(`${path}: fewer than ${schema.minItems} items`);
    if (schema.maxItems !== undefined && out.length > schema.maxItems)
      errors.push(`${path}: more than ${schema.maxItems} items`);
    if (schema.items)
      out = out.map((item, index) => {
        const checked = validateOperationValue(schema.items, item, `${path}[${index}]`, applyDefaults);
        errors.push(...checked.errors);
        return checked.value;
      });
  }
  if (out && typeof out === 'object' && !Array.isArray(out)) {
    const properties = schema.properties || {};
    /* ST-43（W19）：先复制再逐键回写。工具通道传来的嵌套对象（overlay 的 op.create /
     * op.update / op.convert / op.latex）是冻结入参，旧代码在 applyDefaults=false 时不复制，
     * `out[key] = checked.value` 直接落在原对象上，抛 `Cannot assign to read only property`。
     * 只有确实会出现回写（有默认值或属性在值里）时才复制，其余路径保持返回原引用。 */
    if (applyDefaults || Object.keys(properties).some((key) => out[key] !== undefined)) {
      out = { ...out };
    }
    if (applyDefaults) {
      for (const [key, child] of Object.entries(properties)) {
        if (out[key] === undefined && child.default !== undefined) out[key] = JSON.parse(JSON.stringify(child.default));
      }
    }
    for (const key of schema.required || []) if (out[key] === undefined) errors.push(`${path}.${key}: required`);
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(out)) if (!(key in properties)) errors.push(`${path}.${key}: additional property`);
    }
    for (const [key, child] of Object.entries(properties)) {
      if (out[key] === undefined) continue;
      const checked = validateOperationValue(child, out[key], `${path}.${key}`, applyDefaults);
      errors.push(...checked.errors);
      out[key] = checked.value;
    }
  }
  return { ok: errors.length === 0, value: out, errors };
}

function reasonFromError(err) {
  if (err instanceof OperationError || (err && OPERATION_REASONS.includes(err.reason))) return err.reason || 'internal';
  const code = err && err.code;
  if (typeof code === 'string' && code.includes('/')) {
    const suffix = code.slice(code.indexOf('/') + 1);
    if (OPERATION_REASONS.includes(suffix)) return suffix;
    if (suffix === 'invalid-path') return 'path-guard';
    if (suffix === 'unreadable' || suffix === 'config-corrupt' || suffix === 'missing-fields') return 'internal';
  }
  return 'internal';
}

function normalizeError(err) {
  const reason = reasonFromError(err);
  const code =
    err && typeof err.code === 'string' && /^(?:math-lecture|gateway)\//.test(err.code)
      ? err.code
      : operationCode(reason);
  const details = { ...(err && err.details && typeof err.details === 'object' ? err.details : {}), reason };
  return {
    code,
    reason,
    message: sanitizeOperationMessage(err && err.message !== undefined ? err.message : err),
    retryable: err && typeof err.retryable === 'boolean' ? err.retryable : RETRYABLE.has(reason),
    details,
  };
}

/* 入参校验失败的自定义消息（operation.validationMessage）：注册方可给字符串常量，
 * 或 (issues, params) => string 函数按入参现场生成（如把非法值带进消息）。未指定、
 * 返回空值或函数抛错时一律回落默认固定消息；issues 明细与 bad-request 分类不变。 */
function resolveInputFailureMessage(operation, issues, params) {
  const fallback = 'operation input validation failed';
  const custom = operation && operation.validationMessage;
  if (typeof custom === 'string') return custom || fallback;
  if (typeof custom !== 'function') return fallback;
  try {
    const message = custom(issues, params);
    return typeof message === 'string' && message ? message : fallback;
  } catch {
    return fallback;
  }
}

function errorEnvelope(op, err, started) {
  return {
    v: AI_BUS_ENVELOPE_VERSION,
    ok: false,
    op,
    data: null,
    error: normalizeError(err),
    diagnostics: {
      durationMs: Date.now() - started,
      revision: null,
      replayed: false,
      truncated: false,
      nextOffset: null,
      warnings: [],
    },
  };
}

export class AiBus {
  constructor() {
    this.operations = new Map();
    this.writeMiddlewares = [];
  }

  /* NX-01：写中间件只增挂点。实际提交事件须在 handler 的 sidecar 写成功后调用 commit。 */
  use(middleware) {
    if (!middleware || typeof middleware.afterWrite !== 'function') {
      throw new TypeError('write middleware must implement afterWrite(context)');
    }
    this.writeMiddlewares.push(middleware);
    return this;
  }

  _emitWrite(context) {
    for (const middleware of this.writeMiddlewares) middleware.afterWrite(context);
  }

  define(operation) {
    if (!operation || typeof operation.name !== 'string' || !operation.name) {
      throw new TypeError('operation.name must be a non-empty string');
    }
    if (typeof operation.rpcName !== 'string' || !operation.rpcName) {
      throw new TypeError('operation.rpcName must be a non-empty string');
    }
    if (this.operations.has(operation.name)) throw new Error(`duplicate operation: ${operation.name}`);
    const home = operation.home || 'host';
    if (!['host', 'client'].includes(home)) throw new TypeError(`invalid operation home: ${operation.name}`);
    const channels = [...(operation.channels || (operation.channel ? [operation.channel] : ['service', 'rpc']))];
    this.operations.set(operation.name, {
      version: '1.0.0',
      since: '0.3.0',
      deprecated: null,
      subject: '*',
      internal: false,
      kind: 'read',
      errors: ['bad-request'],
      sideEffects: [],
      idempotent: 'natural',
      undoable: false,
      confirm: 'none',
      channelDefaults: {},
      adapt: [],
      ...operation,
      home,
      channels,
      parameters: Array.isArray(operation.parameters) ? [...operation.parameters] : [],
      input: operation.input || {},
      output: operation.output || {},
    });
    return this;
  }

  get(name) {
    return this.operations.get(name);
  }

  list() {
    return [...this.operations.values()].map((operation) => ({
      ...operation,
      parameters: [...operation.parameters],
      channels: [...operation.channels],
    }));
  }

  /* 冻结别名入口：不套新信封、不改旧service异常或返回值。 */
  invoke(name, ...args) {
    if (args.length === 1 && args[0] && typeof args[0] === 'object' && args[0].op === name) {
      return this.dispatch(args[0]);
    }
    const operation = this.get(name);
    if (!operation) throw new OperationError('op-unknown', `unknown operation: ${name}`);
    if (typeof operation.invoke !== 'function') throw new TypeError(`operation has no delegate: ${name}`);
    return operation.invoke(...args);
  }

  async dispatch(envelope) {
    const started = Date.now();
    const op = envelope && typeof envelope.op === 'string' ? envelope.op : '';
    try {
      if (!envelope || envelope.v !== AI_BUS_ENVELOPE_VERSION)
        throw new OperationError('bad-request', 'dispatch.v must be 1');
      const operation = this.get(op);
      if (!operation) throw new OperationError('op-unknown', `unknown operation: ${op}`);
      if (envelope.opVersion && String(envelope.opVersion).split('.')[0] !== operation.version.split('.')[0]) {
        throw new OperationError('bad-request', `operation major version mismatch: ${envelope.opVersion}`);
      }
      const caller = envelope.ctx && envelope.ctx.caller;
      const channel = caller === 'intent' ? 'tool' : caller;
      if (channel && channel !== 'bridge' && channel !== 'client' && !operation.channels.includes(channel)) {
        throw new OperationError('bad-request', `channel ${channel} is not available for ${op}`);
      }
      const checked = validateOperationValue(
        operation.input,
        envelope.params === undefined ? {} : envelope.params,
        '$.params',
        true,
      );
      if (!checked.ok)
        throw new OperationError(
          'bad-request',
          resolveInputFailureMessage(operation, checked.errors, envelope.params === undefined ? {} : envelope.params),
          { issues: checked.errors },
        );
      const env = {
        bus: this,
        ctx: envelope.ctx || {},
        subject: envelope.ctx && envelope.ctx.subject,
        /* NX-02：调用方**未填**的入参原样留在 rawParams（入参校验 applyDefaults 之后 params 只剩生效值）。
         * 通道级默认（channelDefaults.tool.limit=50）要靠它区分「用户没给」与「用户给了 100」。 */
        rawParams: envelope.params && typeof envelope.params === 'object' ? envelope.params : {},
        expectedRevision: envelope.expectedRevision,
        idempotencyKey: envelope.idempotencyKey,
        acknowledge: envelope.acknowledge === true || checked.value.acknowledge === true,
        dryRun: envelope.dryRun === true || checked.value.dryRun === true,
      };
      let data;
      if (operation.legacy) {
        if (typeof operation.invoke !== 'function')
          throw new OperationError('internal', `operation has no delegate: ${op}`);
        const args = operation.parameters.map((name) => checked.value[name]);
        data = await operation.invoke(...args);
      } else if (typeof operation.handler === 'function') {
        data = await operation.handler(checked.value, env);
      } else if (typeof operation.invoke === 'function') {
        data = await operation.invoke(checked.value, env);
      } else {
        throw new OperationError('internal', `operation has no handler: ${op}`);
      }
      const output = validateOperationValue(operation.output, data, '$.data', false);
      if (!output.ok)
        throw new OperationError('internal', 'operation output validation failed', { issues: output.errors });
      const diagnostics = {
        durationMs: Date.now() - started,
        revision: data && Number.isInteger(data.revision) ? data.revision : null,
        /* W2/D-35：handler 命中幂等缓存时置 env.replayed=true；未标记一律 false。 */
        replayed: env.replayed === true,
        truncated: !!(data && data.truncated),
        nextOffset: data && Number.isInteger(data.nextOffset) ? data.nextOffset : null,
        warnings: data && Array.isArray(data.warnings) ? data.warnings : [],
      };
      return { v: AI_BUS_ENVELOPE_VERSION, ok: true, op, data: output.value, error: null, diagnostics };
    } catch (err) {
      return errorEnvelope(op, err, started);
    }
  }
}

export function createAiBus(operations = []) {
  const bus = new AiBus();
  for (const operation of operations) bus.define(operation);
  return bus;
}
