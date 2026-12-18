/* 数据读取与 sidecar 读写。讲义 HTML 不因 sidecar 改动（契约 schema/sidecar.schema.json）。 */
import fs from 'node:fs';
import path from 'node:path';
import { PREFIX, errorCode } from '../vendor/shared/errors.mjs';
import {
  isDifficulty,
  SCHEMA_VERSION,
  BLOCK_ID_PATTERN,
  BLOCK_ID_PATTERN_SOURCE,
} from '../vendor/shared/constants.mjs';
import { atomicWrite, withFileLock } from '../vendor/shared/atomic-write.mjs';
import { MATH_SUBJECT } from '../vendor/math/subject.mjs';
import { TimelineStore, TimelineWriteMiddleware } from '../vendor/engine/node/timeline.mjs';

/* sidecar kind 白名单（TK-169 S2⑨；NX-01 加性扩展）：基础 kind 由学科描述符供值，
 * 编辑/拖拽覆盖层是面板固定扩展，collections/tags 按 D125 N1 在旧六值之后追加。
 * SCHEMA_VERSION 与既有六 kind 校验结构保持 1.0.0，盘上存量无需迁移。 */
export const SIDECAR_KINDS = Object.freeze([
  ...MATH_SUBJECT.sidecarKinds,
  'edit-overlay',
  'drag-overlay',
  'collections',
  'tags',
]);

/* 每 kind 备份保留份数（TK-99，D11-#4）：滚动清理，超出按最旧删除。 */
export const SIDECAR_BACKUP_KEEP = 50;

const LECTURE_KEY_RE = /^l[0-9]+$/;
/* 块 id 模式不在此手写：取值收敛到 shared/constants.mjs 的 BLOCK_ID_PATTERN（经 vendor 镜像引入，TK-66）。 */
const BLOCK_ID_RE = BLOCK_ID_PATTERN;
const DATE_TIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;

/* edit-ops 预留契约 op 定义（TK-69）：逐字镜像 schema/reserved/edit-ops.schema.json 的 definitions.op。
 * edit-overlay 校验器由本键集/约束生成（见下方 compileSchemaNode），不再手写四键白名单。
 * 三方一致性（本镜像 ↔ sidecar.schema.json editOpStub ↔ reserved/edit-ops.schema.json）由
 * tests/host/tk69-store-editops.test.mjs 锁定：改契约不同步此处即红。host 包自包含（TK-27），
 * 运行期不读仓库 schema 文件，契约以本镜像为准、镜像由测试对源锁定。 */
export const EDIT_OP_SCHEMA = {
  type: 'object',
  required: ['opId', 'lecture', 'op', 'at'],
  additionalProperties: false,
  /* 五类 op 的条件必填（D-40 / g-edit-contract）：
   * - create-block：新建块必须给 blockId 与完整 create；
   * - update-block：必须给 blockId 且 update 至少一个可更新键（下述 update.anyOf）；
   * - delete-block：必须给 blockId；
   * - convert-type：必须给 blockId 与 convert（convert 自身仍必填 toType）；
   * - edit-latex：必须给 blockId 与 latex，且 latex 给 mathIndex 或 previous 之一。
   * 分支以 properties.op.const 选中，compileSchemaNode 只报告选中分支的缺项。 */
  anyOf: [
    { properties: { op: { const: 'create-block' } }, required: ['blockId', 'create'] },
    { properties: { op: { const: 'update-block' } }, required: ['blockId', 'update'] },
    { properties: { op: { const: 'delete-block' } }, required: ['blockId'] },
    { properties: { op: { const: 'convert-type' } }, required: ['blockId', 'convert'] },
    { properties: { op: { const: 'edit-latex' } }, required: ['blockId', 'latex'] },
  ],
  properties: {
    opId: { type: 'string' },
    lecture: { type: 'string', pattern: '^l[0-9]+$' },
    op: { enum: ['create-block', 'update-block', 'delete-block', 'convert-type', 'edit-latex'] },
    at: { type: 'string', format: 'date-time' },
    blockId: { type: 'string', minLength: 1, description: '目标块；create-block 时为新建块 id（须全讲唯一）' },
    create: {
      type: 'object',
      required: ['type', 'parent', 'order', 'content'],
      additionalProperties: false,
      properties: {
        type: {
          enum: [
            'card',
            'example',
            'answer',
            'note',
            'fbox',
            'map-box',
            'summary',
            'table',
            'figure-placeholder',
            'signature',
          ],
        },
        subtype: { type: 'string' },
        parent: { type: ['string', 'null'] },
        order: { type: 'integer', minimum: 0 },
        title: { type: 'string' },
        label: { type: 'string' },
        content: { type: 'string', description: '内容 HTML 片段，公式以 $...$ 源形式' },
      },
    },
    update: {
      type: 'object',
      anyOf: [{ required: ['content'] }, { required: ['title'] }, { required: ['label'] }, { required: ['data'] }],
      additionalProperties: false,
      properties: {
        content: { type: 'string' },
        title: { type: 'string' },
        label: { type: 'string' },
        data: { type: 'object' },
      },
    },
    convert: {
      type: 'object',
      required: ['toType'],
      additionalProperties: false,
      properties: {
        toType: {
          enum: [
            'card',
            'example',
            'answer',
            'note',
            'fbox',
            'map-box',
            'summary',
            'table',
            'figure-placeholder',
            'signature',
          ],
        },
        toSubtype: { type: 'string' },
      },
      description: '类型转换：块 id 不变，内容保留，渲染组件按新类型；编号标签保持原样',
    },
    latex: {
      type: 'object',
      required: ['latex'],
      anyOf: [{ required: ['mathIndex'] }, { required: ['previous'] }],
      additionalProperties: false,
      properties: {
        mathIndex: {
          type: 'integer',
          minimum: 0,
          description: '块内第几个公式（按文档序）；省略表示整块内容里的公式逐个替换由编辑器定位',
        },
        latex: { type: 'string', description: '新 LaTeX 源；导出固化时据此重新预渲染' },
        previous: { type: 'string', description: '原 LaTeX 源，供逆操作与保真回溯' },
      },
    },
    inverse: {
      $ref: '#/definitions/op',
      description: '本操作的逆操作（create↔delete，update/convert/latex 携带旧值）',
    },
  },
};

/* NX-01 新 kind 契约镜像：与 schema/sidecar.schema.json 的三个 definitions 逐字同值。
 * compileSchemaNode 从这些镜像生成 registerKind 校验器；三方一致性测试直接比较对象并做合法/非法写。 */
export const COLLECTION_ENTRY_SCHEMA = {
  type: 'object',
  required: ['id', 'title', 'items', 'createdAt'],
  additionalProperties: false,
  properties: {
    id: {
      type: 'string',
      pattern: '^col-[0-9]{13}-[0-9]{3}$',
      description: 'col-毫秒时间戳-3 位段内序号',
    },
    title: { type: 'string', minLength: 1, maxLength: 40 },
    items: {
      type: 'array',
      minItems: 1,
      maxItems: 200,
      items: { $ref: '#/definitions/collectionItem' },
    },
    source: { type: 'object', description: '来源操作与参数摘要，只用于展示与审计' },
    createdAt: { type: 'string', format: 'date-time' },
  },
  description: '已保存的集合定义：只存选择集，重开时按当前内容重新渲染，缺失块跳过并提示。',
};

export const COLLECTION_ITEM_SCHEMA = {
  type: 'object',
  required: ['lecture', 'blockId'],
  additionalProperties: false,
  properties: {
    lecture: { $ref: '#/definitions/lectureKey' },
    blockId: { $ref: '#/definitions/blockId' },
  },
};

export const TAG_ENTRY_SCHEMA = {
  type: 'object',
  required: ['id', 'name', 'targets', 'createdAt'],
  additionalProperties: false,
  properties: {
    id: { type: 'string', pattern: '^tg-[0-9]{13}-[0-9]{3}$' },
    name: { type: 'string', minLength: 1, maxLength: 32 },
    color: { type: 'string', maxLength: 24, description: '色键，白名单由 subject 注入' },
    note: { type: 'string', maxLength: 200 },
    targets: {
      type: 'array',
      maxItems: 500,
      items: {
        type: 'object',
        required: ['lecture', 'addedAt'],
        additionalProperties: false,
        properties: {
          lecture: { $ref: '#/definitions/lectureKey' },
          blockId: { $ref: '#/definitions/blockId', description: '省略即讲次级标签' },
          addedAt: { type: 'string', format: 'date-time' },
        },
      },
    },
    createdAt: { type: 'string', format: 'date-time' },
  },
  description: '标签最小形态：只够查询分支反查 targets 与列表展示，管理 UX 留 F2。',
};

/* 错误分类码：前缀/名称取自 shared/errors.mjs 注册表（TK-19/80）；store/sidecar 为内部分类码前缀。 */
function makeError(code, message, details) {
  const err = new Error(message);
  err.code = code;
  if (details) {
    for (const [k, v] of Object.entries(details)) err[k] = v;
  }
  return err;
}

/* 错误文案按文件类型措辞（TK-163，D5-#7）：schema 一类配置称「配置文件」，
 * 构建产物/内容源/sidecar 属「数据文件」，不再把数据文件误称配置文件。 */
function fileNoun(file) {
  return /[\\/]schema[\\/]/.test(String(file)) ? '配置文件' : '数据文件';
}

function classifyReadError(err, file) {
  const noun = fileNoun(file);
  if (err instanceof SyntaxError) {
    return makeError(
      errorCode(PREFIX.STORE, 'config-corrupt'),
      `${noun}损坏（JSON 解析失败）：${file}；请检查文件内容后重试，必要时从备份恢复。`,
      { path: file, cause: err },
    );
  }
  const code = err && err.code;
  if (code === 'ENOENT') {
    return makeError(
      errorCode(PREFIX.STORE, 'unreadable'),
      `${noun}不可读：${file}（文件不存在或已被移动）；请确认构建产物已生成后重试。`,
      { path: file, cause: err },
    );
  }
  return makeError(
    errorCode(PREFIX.STORE, 'unreadable'),
    `${noun}不可读：${file}（${code || err.message}）；请检查文件权限后重试。`,
    { path: file, cause: err },
  );
}

function isObj(v) {
  return v != null && typeof v === 'object' && !Array.isArray(v);
}

/* ---- kind 校验器注册表（TK-69）----
 * registerKind(kind, validator) 接管该 kind 的条目级校验；未注册的 kind 走 _validateEntry 内置分支。
 * validator(entry, label) 返回错误消息数组（空数组=合法），与内置分支同契约。 */
const KIND_VALIDATORS = new Map();

export function registerKind(kind, validator) {
  if (!SIDECAR_KINDS.includes(kind)) {
    throw makeError(
      errorCode(PREFIX.SIDECAR, 'invalid-entry'),
      `未知 sidecar 类型：${kind}；允许值：${SIDECAR_KINDS.join(', ')}。`,
      { kind },
    );
  }
  if (typeof validator !== 'function') {
    throw makeError(errorCode(PREFIX.SIDECAR, 'invalid-entry'), `registerKind(${kind}) 的校验器必须为函数。`, { kind });
  }
  KIND_VALIDATORS.set(kind, validator);
}

/* 由契约 schema 节点生成结构化校验器（TK-69）：只解释 edit-ops 契约用到的 JSON Schema 子集
 * （type/required/additionalProperties/properties/enum/const/anyOf/pattern/minimum/minLength/format/$ref），
 * 编译一次、递归复用；inverse 的 $ref 经 resolveRef 懒解析回 op 自身，支持任意深度逆操作链。
 * anyOf 的报错口径：根层操作分支用 properties.op.const 选中当前 op 的分支，只报该分支缺项；
 * 无 op 选择器的 anyOf（update 非空 / latex 定位键）在全部失败时列出各分支 required 供修正。 */
function compileSchemaNode(schema, resolveRef) {
  if (schema.$ref) {
    const lazy = resolveRef(schema.$ref);
    return (value, label, errs) => lazy()(value, label, errs);
  }
  const types = schema.type ? (Array.isArray(schema.type) ? schema.type : [schema.type]) : null;
  const required = schema.required || [];
  const closed = schema.additionalProperties === false;
  const propKeys = new Set(Object.keys(schema.properties || {}));
  const subs = Object.entries(schema.properties || {}).map(([k, sub]) => [k, compileSchemaNode(sub, resolveRef)]);
  const itemCheck = schema.items ? compileSchemaNode(schema.items, resolveRef) : null;
  const anyOf = Array.isArray(schema.anyOf)
    ? schema.anyOf.map((branch) => ({
        check: compileSchemaNode(branch, resolveRef),
        opConst: branch && branch.properties && branch.properties.op ? branch.properties.op.const : undefined,
        required: Array.isArray(branch && branch.required) ? branch.required : [],
      }))
    : null;
  const re = schema.pattern ? new RegExp(schema.pattern) : null;
  const typeOk = (value, t) =>
    t === 'object'
      ? isObj(value)
      : t === 'array'
        ? Array.isArray(value)
        : t === 'integer'
          ? Number.isInteger(value)
          : t === 'null'
            ? value === null
            : typeof value === t;
  return (value, label, errs) => {
    if (types && !types.some((t) => typeOk(value, t))) {
      errs.push(`${label} 类型不符（应为 ${types.join('|')}）`);
      return;
    }
    if (schema.enum && !schema.enum.includes(value)) {
      errs.push(`${label} 取值非法（允许：${schema.enum.join(', ')}）`);
    }
    if (schema.const !== undefined && value !== schema.const) {
      errs.push(`${label} 取值非法（允许：${JSON.stringify(schema.const)}）`);
    }
    if (anyOf && anyOf.length) {
      let anyMatched = false;
      let selectedErrors = null;
      for (const branch of anyOf) {
        const branchErrors = [];
        branch.check(value, label, branchErrors);
        if (branchErrors.length === 0) {
          anyMatched = true;
          break;
        }
        if (!selectedErrors && branch.opConst !== undefined && isObj(value) && value.op === branch.opConst) {
          selectedErrors = branchErrors;
        }
      }
      if (!anyMatched) {
        if (selectedErrors) {
          errs.push(...selectedErrors);
        } else {
          const hints = anyOf.map((branch) => branch.required.join('+')).filter(Boolean);
          errs.push(hints.length ? `${label} 须至少满足以下之一：${hints.join(' 或 ')}` : `${label} 不符合条件约束`);
        }
      }
    }
    if (re && typeof value === 'string' && !re.test(value)) errs.push(`${label} 不符模式 ${schema.pattern}`);
    if (schema.format === 'date-time' && typeof value === 'string' && !DATE_TIME_RE.test(value)) {
      errs.push(`${label} 应为 date-time 字符串`);
    }
    if (schema.minimum !== undefined && typeof value === 'number' && value < schema.minimum) {
      errs.push(`${label} 不得小于 ${schema.minimum}`);
    }
    if (schema.maximum !== undefined && typeof value === 'number' && value > schema.maximum) {
      errs.push(`${label} 不得大于 ${schema.maximum}`);
    }
    if (typeof value === 'string') {
      if (schema.minLength !== undefined && value.length < schema.minLength)
        errs.push(`${label} 少于 ${schema.minLength} 字`);
      if (schema.maxLength !== undefined && value.length > schema.maxLength)
        errs.push(`${label} 超过 ${schema.maxLength} 字`);
    }
    if (Array.isArray(value)) {
      if (schema.minItems !== undefined && value.length < schema.minItems)
        errs.push(`${label} 少于 ${schema.minItems} 项`);
      if (schema.maxItems !== undefined && value.length > schema.maxItems)
        errs.push(`${label} 超过 ${schema.maxItems} 项`);
      if (itemCheck) value.forEach((item, index) => itemCheck(item, `${label}[${index}]`, errs));
    }
    if (isObj(value)) {
      for (const f of required) if (value[f] === undefined) errs.push(`${label} 缺必需字段 \`${f}\``);
      if (closed) for (const k of Object.keys(value)) if (!propKeys.has(k)) errs.push(`${label} 含额外属性 \`${k}\``);
      for (const [k, check] of subs) if (value[k] !== undefined) check(value[k], `${label}.\`${k}\``, errs);
    }
  };
}

/* edit-overlay 校验器：由 EDIT_OP_SCHEMA（reserved/edit-ops 契约 op 键集）生成，registerKind 接管。 */
const nxKindDefinitions = {
  '#/definitions/lectureKey': { type: 'string', pattern: '^l[0-9]+$' },
  '#/definitions/blockId': { type: 'string', pattern: BLOCK_ID_PATTERN_SOURCE },
  '#/definitions/collectionItem': COLLECTION_ITEM_SCHEMA,
};
function compileNxKind(schema) {
  let checker = null;
  const resolveRef = (ref) => {
    const definition = nxKindDefinitions[ref];
    if (!definition) throw new Error(`NX sidecar schema 未知 $ref：${ref}`);
    const compiled = compileSchemaNode(definition, resolveRef);
    return () => compiled;
  };
  checker = compileSchemaNode(schema, resolveRef);
  return (entry, label) => {
    const errs = [];
    checker(entry, label, errs);
    return errs;
  };
}
registerKind('collections', compileNxKind(COLLECTION_ENTRY_SCHEMA));
registerKind('tags', compileNxKind(TAG_ENTRY_SCHEMA));

let editOpChecker = null;
editOpChecker = compileSchemaNode(EDIT_OP_SCHEMA, (ref) => {
  if (ref !== '#/definitions/op') throw new Error(`EDIT_OP_SCHEMA 未知 $ref：${ref}`);
  return () => editOpChecker;
});
registerKind('edit-overlay', (entry, label) => {
  const errs = [];
  editOpChecker(entry, label, errs);
  return errs;
});

/** 校验标识 rel 解析后仍在 base 之内：拒绝空值/绝对路径/`..` 穿越/符号链接越界。 */
export function resolveInside(base, rel) {
  if (typeof rel !== 'string' || rel.trim() === '') {
    throw makeError(errorCode(PREFIX.STORE, 'invalid-path'), '路径入参为空：请提供合法的讲次/文件标识。');
  }
  if (path.isAbsolute(rel)) {
    throw makeError(
      errorCode(PREFIX.STORE, 'invalid-path'),
      `路径入参为绝对路径，已拒绝：${rel}；仅允许基目录内的相对标识。`,
      { input: rel },
    );
  }
  const baseResolved = path.resolve(base);
  const resolved = path.resolve(baseResolved, rel);
  if (resolved !== baseResolved && !resolved.startsWith(baseResolved + path.sep)) {
    throw makeError(
      errorCode(PREFIX.STORE, 'invalid-path'),
      `路径越出基目录，已拒绝：${rel}；不允许包含 .. 或指向基目录之外。`,
      { input: rel },
    );
  }
  /* TK-83（D8-#3）：统一 realpath 比对基目录，覆盖叶子符号链接与中间分量链接/junction；
   * 路径不存在时向上找最近存在祖先比对，防中间分量被链接穿透后读到基目录外文件。 */
  const insideReal = (real, realBase) => real === realBase || real.startsWith(realBase + path.sep);
  let realBase = baseResolved;
  try {
    realBase = fs.realpathSync(baseResolved);
  } catch {
    /* 基目录不存在时退回词汇包含（上方已查） */
  }
  let st = null;
  try {
    st = fs.lstatSync(resolved);
  } catch {
    /* 不存在的条目走祖先检查 */
  }
  if (st) {
    const real = fs.realpathSync(resolved);
    if (!insideReal(real, realBase)) {
      throw makeError(errorCode(PREFIX.STORE, 'invalid-path'), `符号链接指向基目录之外，已拒绝：${rel}。`, {
        input: rel,
        resolved: real,
      });
    }
  } else {
    let ancestor = path.dirname(resolved);
    while (ancestor !== baseResolved && ancestor.startsWith(baseResolved + path.sep)) {
      let ast = null;
      try {
        ast = fs.lstatSync(ancestor);
      } catch {
        /* 继续上溯 */
      }
      if (ast) {
        const real = fs.realpathSync(ancestor);
        if (!insideReal(real, realBase)) {
          throw makeError(errorCode(PREFIX.STORE, 'invalid-path'), `路径分量符号链接指向基目录之外，已拒绝：${rel}。`, {
            input: rel,
            resolved: real,
          });
        }
        break;
      }
      ancestor = path.dirname(ancestor);
    }
  }
  return resolved;
}

function missingFieldsError(file, what, field) {
  return makeError(
    errorCode(PREFIX.STORE, 'missing-fields'),
    `${what} 缺字段或类型不符：${file} 的 \`${field}\` 应为合法结构，请检查配置文件后重试。`,
    { path: file },
  );
}

export class Store {
  constructor(config, options = {}) {
    this.projectDir = config.projectDir;
    /* 目录键默认值单源在 host/index.js 的 Config（TK-153）：此处直接取配置值，不再另写兜底。 */
    this.outDir = path.resolve(this.projectDir, config.outDir);
    this.dataDir = path.resolve(this.outDir, 'data');
    this.contentDir = path.resolve(this.projectDir, config.contentDir);
    this.sidecarDir = path.resolve(this.projectDir, config.sidecarDir);
    /* 按 key 的读缓存：manifest/content/sidecar 解析结果复用；写后失效、mtime 变更后失效。 */
    this._readCache = new Map();
    /* 派生索引版本号（TK-100）：index/manifest/content 任一实际重读即自增，query 侧据此重建索引。 */
    this._dataVersion = 0;
    this._indexGeneratedAt = undefined;
    this.logger = options.logger || null;
    /* NX-01：store 是旧 data.write 与域操作共用的提交点，时间线只在原子写成功后追加。 */
    this.timelineStore = options.timelineStore || new TimelineStore(this.sidecarDir, { logger: this.logger });
    this.timelineMiddleware =
      options.timelineMiddleware || new TimelineWriteMiddleware(this.timelineStore, { logger: this.logger });
    /* W4/A-N07：时间线为辅助日志——追加失败时写盘已提交成功，告警留在这里（有界缓冲）供诊断/测试观察。 */
    this.timelineWarnings = [];
  }

  /* W4/A-N07 公开入口（TK-36 HostServiceStore 声明）：handler 在已提交后记录时间线告警。
   * 与内部 _recordTimelineWarning 同一实现：有界 50 条缓冲 + logger.error，返回告警对象。 */
  recordTimelineWarning(kind, stage, error) {
    return this._recordTimelineWarning(kind, stage, error);
  }

  /* W4/A-N07：记录一次时间线追加失败。告警不进入工具 JSON 形状（调用方仍返回已提交结果）。 */
  _recordTimelineWarning(kind, stage, error) {
    const warning = {
      at: new Date().toISOString(),
      kind,
      stage,
      code: (error && error.code) || 'timeline-append-failed',
      message: String((error && error.message) || error || 'timeline append failed').slice(0, 300),
    };
    this.timelineWarnings.push(warning);
    while (this.timelineWarnings.length > 50) this.timelineWarnings.shift();
    if (this.logger && typeof this.logger.error === 'function') {
      this.logger.error('时间线事件追加失败（sidecar 已写入，继续返回成功）', {
        kind,
        stage,
        code: warning.code,
      });
    }
    return warning;
  }

  /* 读取最近的时间线追加告警副本（不消费/不清空）。 */
  getTimelineWarnings() {
    return this.timelineWarnings.map((warning) => ({ ...warning }));
  }

  get dataVersion() {
    return this._dataVersion;
  }

  /* 派生索引失效探测（TK-100，D11-#5）：以汇总索引为重建世代。readIndex 内部已 stat 比对
   * mtime+size，索引换代（batch 重建必重写 out/data/manifest.json）即自增 dataVersion，
   * query 侧例题/全文索引随之重建。探测成本并非严格 O(1)：缓存命中时仍需 stat 比对，
   * 且 readIndex 每次调用都会逐讲执行条目 shape 校验循环（O(讲次数)）；TK-38 规模延迟比
   * 断言约束的是 query 侧整体延迟比例，不代表探测本身不随讲次数增长。 */
  probeDataVersion() {
    this.readIndex();
    return this._dataVersion;
  }

  _warn(msg, meta) {
    if (this.logger) this.logger.error(msg, meta);
  }

  _readJsonFile(file, cacheKey) {
    /* 运行期失效探测（TK-100，D11-#5）：读缓存前比对 mtime+size，宿主运行期间重建内容即失效重读。
     * stat 成本远低于整份读盘与解析；未变更时仍返回同一解析结果引用（TK-37 口径）。 */
    let stamp = null;
    try {
      const st = fs.statSync(file);
      stamp = `${st.mtimeMs}:${st.size}`;
    } catch {
      /* stat 失败交由 readFileSync 走分类错误路径 */
    }
    const hit = this._readCache.get(cacheKey);
    if (hit !== undefined && stamp !== null && hit.stamp === stamp) return hit.data;
    let raw;
    try {
      raw = fs.readFileSync(file, 'utf8');
    } catch (err) {
      throw classifyReadError(err, file);
    }
    let data;
    try {
      data = JSON.parse(raw);
    } catch (err) {
      throw classifyReadError(err, file);
    }
    this._readCache.set(cacheKey, { stamp, data });
    if (cacheKey === 'index' || cacheKey.startsWith('manifest:') || cacheKey.startsWith('content:')) {
      this._dataVersion += 1;
    }
    return data;
  }

  readIndex() {
    const p = path.join(this.dataDir, 'manifest.json');
    if (!fs.existsSync(p)) return { lectures: [], chapters: [] };
    const data = this._readJsonFile(p, 'index');
    if (!isObj(data)) throw missingFieldsError(p, '汇总索引', 'root');
    if (!Array.isArray(data.lectures) || !Array.isArray(data.chapters)) {
      throw missingFieldsError(p, '汇总索引', 'lectures/chapters');
    }
    /* 条目级 shape 校验（TK-84，D8-#4）：key/outputFile 须为字符串，outputFile 只允许
     * out/lectures 内的文件名，含路径分隔符即拒绝，取件侧再经 resolveInside 守卫最终路径。 */
    for (let i = 0; i < data.lectures.length; i += 1) {
      const l = data.lectures[i];
      if (!isObj(l) || typeof l.key !== 'string' || typeof l.outputFile !== 'string') {
        throw missingFieldsError(p, '汇总索引', `lectures[${i}].key/outputFile`);
      }
      if (/[\\/]/.test(l.outputFile)) {
        throw makeError(
          errorCode(PREFIX.STORE, 'invalid-path'),
          `汇总索引条目 outputFile 含路径分隔符，已拒绝：${l.outputFile}；仅允许 out/lectures 内的文件名。`,
          { input: l.outputFile },
        );
      }
    }
    /* 重建告警（TK-100，D11-#5）：generatedAt 变化说明宿主运行期间跑过 batch，
     * 派生索引已按新内容失效重建，告警让操作者知道供数已换代表。 */
    if (this._indexGeneratedAt !== undefined && this._indexGeneratedAt !== data.generatedAt) {
      this._warn('content index rebuilt at runtime, derived caches invalidated', {
        previous: this._indexGeneratedAt,
        generatedAt: data.generatedAt,
      });
    }
    this._indexGeneratedAt = data.generatedAt;
    return data;
  }

  readManifest(key) {
    resolveInside(this.dataDir, key);
    /* 守卫最终读取路径（TK-83）：manifest-<key>.json 叶子链接同样被拦。 */
    const p = resolveInside(this.dataDir, `manifest-${key}.json`);
    if (!fs.existsSync(p)) return null;
    const data = this._readJsonFile(p, `manifest:${key}`);
    if (!isObj(data)) throw missingFieldsError(p, '讲次清单', 'root');
    if (!Array.isArray(data.blocks)) throw missingFieldsError(p, '讲次清单', 'blocks');
    return data;
  }

  readContent(key) {
    resolveInside(this.contentDir, key);
    /* 守卫最终读取路径（TK-83）：key/content.json 叶子链接同样被拦。 */
    const p = resolveInside(this.contentDir, path.join(key, 'content.json'));
    if (!fs.existsSync(p)) return null;
    const data = this._readJsonFile(p, `content:${key}`);
    if (!isObj(data)) throw missingFieldsError(p, '讲次内容', 'root');
    /* 读路径 shape 校验（TK-79，D7-#19）：缺 blocks/非数组抛分类错误码，
     * 不再让下游 query/digest 的 blocks.find/for...of 抛裸 TypeError。 */
    if (!Array.isArray(data.blocks)) throw missingFieldsError(p, '讲次内容', 'blocks');
    return data;
  }

  sidecarPath(kind) {
    return path.join(this.sidecarDir, `${kind}.json`);
  }

  readSidecar(kind) {
    /* ST-01：读入口与写入口（writeSidecar）同形的 kind 白名单，堵住 `sidecarDir/${kind}.json`
     * 的路径穿越（只读泄露面）。名单复用 SIDECAR_KINDS，不另造；合法 kind 行为不变。 */
    if (!SIDECAR_KINDS.includes(kind)) {
      throw makeError(
        errorCode(PREFIX.SIDECAR, 'invalid-entry'),
        `未知 sidecar 类型：${kind}；允许值：${SIDECAR_KINDS.join(', ')}。`,
        { kind },
      );
    }
    const p = this.sidecarPath(kind);
    if (!fs.existsSync(p)) {
      /* 空信封占位（TK-149，D7-#26）：updatedAt 给 epoch ISO 合法 date-time，
       * 使缺文件时的默认信封也满足 sidecar.schema（原 null 违反 updatedAt 约束）。 */
      return {
        schemaVersion: SCHEMA_VERSION,
        kind,
        revision: 0,
        updatedAt: '1970-01-01T00:00:00.000Z',
        entries: [],
        lectures: {},
        ops: [],
      };
    }
    let data;
    try {
      data = this._readJsonFile(p, `sidecar:${kind}`);
      if (!isObj(data)) throw missingFieldsError(p, 'sidecar 信封', 'root');
      this._checkSidecarContainer(kind, data, p);
    } catch (err) {
      /* 损坏/不可读错误附最新可用备份完整路径（TK-99），恢复可直接执行。 */
      const latest = this.latestSidecarBackup(kind);
      if (latest) {
        err.message += ` 最新可用备份：${latest}（可用 restoreSidecar('${kind}', 备份路径) 恢复）。`;
      }
      throw err;
    }
    return data;
  }

  /* 读路径容器 shape 校验（TK-79，D7-#19）：与写路径对称，kind 自身容器损坏/缺失抛
   * sidecar/invalid-entry 并指路 backup/ 快照，不再让下游 for...of/entries.map 抛裸 TypeError。
   * 取卡「至少容器 shape 检查」口径：只查容器类型，条目级约束仍由写路径校验器保证。 */
  _checkSidecarContainer(kind, data, file) {
    if (!SIDECAR_KINDS.includes(kind)) return;
    const container =
      kind === 'progress' || kind === 'drag-overlay' ? 'lectures' : kind === 'edit-overlay' ? 'ops' : 'entries';
    const value = data[container];
    const ok = container === 'lectures' ? isObj(value) : Array.isArray(value);
    if (!ok) {
      throw makeError(
        errorCode(PREFIX.SIDECAR, 'invalid-entry'),
        `sidecar 容器损坏：${file} 的 \`${container}\` 应为${container === 'lectures' ? '对象' : '数组'}；请检查文件内容，必要时从 backup/ 目录最新快照恢复。`,
        { kind, path: file },
      );
    }
  }

  /* ---- 备份治理与恢复（TK-99，D11-#4） ---- */

  /* 滚动清理：每 kind 只保留最近 SIDECAR_BACKUP_KEEP 份快照，按 mtime 新→旧排序删最旧。 */
  _pruneSidecarBackups(kind, backupDir) {
    const entries = fs
      .readdirSync(backupDir)
      .filter((n) => n.startsWith(`${kind}-rev-`) && n.endsWith('.json'))
      .map((n) => ({ name: n, mtime: fs.statSync(path.join(backupDir, n)).mtimeMs }))
      .sort((a, b) => b.mtime - a.mtime || (a.name < b.name ? 1 : a.name > b.name ? -1 : 0));
    for (const e of entries.slice(SIDECAR_BACKUP_KEEP)) {
      fs.rmSync(path.join(backupDir, e.name), { force: true });
    }
  }

  /* 最新可用备份完整路径：按 mtime 新→旧，无备份返回 null。 */
  latestSidecarBackup(kind) {
    const backupDir = path.join(this.sidecarDir, 'backup');
    let names;
    try {
      names = fs.readdirSync(backupDir);
    } catch {
      return null;
    }
    const entries = names
      .filter((n) => n.startsWith(`${kind}-rev-`) && n.endsWith('.json'))
      .map((n) => ({ name: n, mtime: fs.statSync(path.join(backupDir, n)).mtimeMs }))
      .sort((a, b) => b.mtime - a.mtime || (a.name < b.name ? 1 : a.name > b.name ? -1 : 0));
    return entries.length ? path.join(backupDir, entries[0].name) : null;
  }

  /* 恢复路径：把 backup/ 内指定快照恢复为主文件。备份路径守卫在 backup 基目录内，
   * 损坏备份按读路径同口径分类；恢复后 revision 跟随备份值，时间戳命名保证后续快照不覆盖旧份。 */
  restoreSidecar(kind, backupFile) {
    if (!SIDECAR_KINDS.includes(kind)) {
      throw makeError(
        errorCode(PREFIX.SIDECAR, 'invalid-entry'),
        `未知 sidecar 类型：${kind}；允许值：${SIDECAR_KINDS.join(', ')}。`,
        { kind },
      );
    }
    const backupDir = path.join(this.sidecarDir, 'backup');
    const src = resolveInside(backupDir, path.relative(backupDir, path.resolve(backupFile)));
    let data;
    try {
      data = JSON.parse(fs.readFileSync(src, 'utf8'));
    } catch (err) {
      throw classifyReadError(err, src);
    }
    if (!isObj(data)) throw missingFieldsError(src, 'sidecar 备份', 'root');
    if (data.kind !== kind) {
      throw makeError(
        errorCode(PREFIX.SIDECAR, 'invalid-entry'),
        `备份 kind 不符：${src} 为 ${data.kind}，不能恢复到 ${kind}。`,
        { kind, path: src },
      );
    }
    const p = this.sidecarPath(kind);
    fs.mkdirSync(this.sidecarDir, { recursive: true });
    /* W4 低风险加固：恢复同样走跨进程锁 + 原子写，避免与并发写交错留下半写主文件；
     * revision 仍按备份内容（契约不变），时间线为辅助日志（失败告警不报错）。 */
    return withFileLock(p + '.lock', () => {
      atomicWrite(p, JSON.stringify(data, null, 2));
      this._readCache.delete(`sidecar:${kind}`);
      try {
        this.timelineMiddleware.commit(kind, null, () => data, {
          operation: { name: 'sidecar.restore', kind: 'write' },
          restore: true,
          env: { ctx: { caller: 'service' } },
        });
      } catch (timelineError) {
        this._recordTimelineWarning(kind, 'restore', timelineError);
      }
      return data;
    });
  }

  /* ---- sidecar 条目级校验（对照 schema/sidecar.schema.json，只读参照） ---- */

  _validateEntry(kind, entry, label) {
    /* 注册校验器优先（TK-69）：edit-overlay 由契约键集生成的校验器接管。 */
    const registered = KIND_VALIDATORS.get(kind);
    if (registered) return registered(entry, label);
    const errs = [];
    if (!isObj(entry)) {
      return [`${label} 必须为对象`];
    }
    const str = (f) => {
      if (entry[f] !== undefined && typeof entry[f] !== 'string') errs.push(`${label}.\`${f}\` 应为字符串`);
    };
    const date = (f) => {
      if (entry[f] !== undefined && !(typeof entry[f] === 'string' && DATE_TIME_RE.test(entry[f]))) {
        errs.push(`${label}.\`${f}\` 应为 date-time 字符串`);
      }
    };
    const lectureKey = (f) => {
      if (entry[f] !== undefined && !LECTURE_KEY_RE.test(entry[f])) {
        errs.push(`${label}.\`${f}\` 不符讲次键模式 l<N>`);
      }
    };
    const blockId = (f) => {
      if (entry[f] !== undefined && !BLOCK_ID_RE.test(entry[f])) {
        errs.push(`${label}.\`${f}\` 不符块 id 模式 l<N>-<key>`);
      }
    };

    if (kind === 'wrongbook') {
      const allowed = ['id', 'lecture', 'blockId', 'label', 'difficulty', 'addedAt', 'mastered', 'note', 'review'];
      for (const f of ['id', 'lecture', 'blockId', 'label', 'addedAt', 'mastered', 'review']) {
        if (entry[f] === undefined) errs.push(`${label} 缺必需字段 \`${f}\``);
      }
      for (const k of Object.keys(entry)) if (!allowed.includes(k)) errs.push(`${label} 含额外属性 \`${k}\``);
      str('id');
      str('label');
      str('note');
      lectureKey('lecture');
      blockId('blockId');
      date('addedAt');
      if (entry.mastered !== undefined && typeof entry.mastered !== 'boolean')
        errs.push(`${label}.\`mastered\` 应为布尔值`);
      if (entry.difficulty !== undefined && !isDifficulty(entry.difficulty))
        errs.push(`${label}.\`difficulty\` 取值非法`);
      if (isObj(entry.review)) {
        const r = entry.review;
        /* review 层白名单与 schema additionalProperties:false 对齐（TK-149，D3-#16）。 */
        for (const k of Object.keys(r)) {
          if (!['stage', 'dueAt', 'lastReviewedAt', 'lapses'].includes(k))
            errs.push(`${label}.review 含额外属性 \`${k}\``);
        }
        if (r.stage === undefined) errs.push(`${label}.review 缺 \`stage\``);
        else if (!Number.isInteger(r.stage) || r.stage < 0) errs.push(`${label}.review.\`stage\` 应为非负整数`);
        if (r.dueAt === undefined) errs.push(`${label}.review 缺 \`dueAt\``);
        else if (!DATE_TIME_RE.test(r.dueAt)) errs.push(`${label}.review.\`dueAt\` 应为 date-time`);
        if (
          r.lastReviewedAt !== undefined &&
          r.lastReviewedAt !== null &&
          !(typeof r.lastReviewedAt === 'string' && DATE_TIME_RE.test(r.lastReviewedAt))
        ) {
          errs.push(`${label}.review.\`lastReviewedAt\` 应为 date-time 字符串或 null`);
        }
        if (r.lapses !== undefined && (!Number.isInteger(r.lapses) || r.lapses < 0)) {
          errs.push(`${label}.review.\`lapses\` 应为非负整数`);
        }
      } else if (entry.review !== undefined) {
        errs.push(`${label}.\`review\` 应为对象`);
      }
    } else if (kind === 'bookmarks') {
      const allowed = ['id', 'lecture', 'blockId', 'anchor', 'title', 'note', 'createdAt'];
      for (const f of ['id', 'lecture', 'blockId', 'anchor', 'createdAt']) {
        if (entry[f] === undefined) errs.push(`${label} 缺必需字段 \`${f}\``);
      }
      for (const k of Object.keys(entry)) if (!allowed.includes(k)) errs.push(`${label} 含额外属性 \`${k}\``);
      str('id');
      str('anchor');
      str('title');
      str('note');
      lectureKey('lecture');
      blockId('blockId');
      date('createdAt');
    } else if (kind === 'marks') {
      const allowed = ['id', 'lecture', 'blockId', 'quote', 'prefix', 'suffix', 'color', 'note', 'createdAt'];
      for (const f of ['id', 'lecture', 'blockId', 'quote', 'createdAt']) {
        if (entry[f] === undefined) errs.push(`${label} 缺必需字段 \`${f}\``);
      }
      for (const k of Object.keys(entry)) if (!allowed.includes(k)) errs.push(`${label} 含额外属性 \`${k}\``);
      str('id');
      str('prefix');
      str('suffix');
      str('color');
      str('note');
      lectureKey('lecture');
      blockId('blockId');
      date('createdAt');
      if (typeof entry.quote === 'string' && entry.quote.length === 0) errs.push(`${label}.\`quote\` 不能为空串`);
      /* prefix/suffix 上下文至多 32 字，与 schema maxLength:32 同步（TK-149，D3-#16）。 */
      for (const f of ['prefix', 'suffix']) {
        if (typeof entry[f] === 'string' && entry[f].length > 32) errs.push(`${label}.\`${f}\` 超过 32 字上限`);
      }
    } else if (kind === 'progress') {
      const allowed = ['blockId', 'anchor', 'scrollRatio', 'updatedAt'];
      for (const f of ['blockId', 'anchor', 'scrollRatio', 'updatedAt']) {
        if (entry[f] === undefined) errs.push(`${label} 缺必需字段 \`${f}\``);
      }
      for (const k of Object.keys(entry)) if (!allowed.includes(k)) errs.push(`${label} 含额外属性 \`${k}\``);
      blockId('blockId');
      str('anchor');
      date('updatedAt');
      if (
        entry.scrollRatio !== undefined &&
        (typeof entry.scrollRatio !== 'number' || entry.scrollRatio < 0 || entry.scrollRatio > 1)
      ) {
        errs.push(`${label}.\`scrollRatio\` 应为 0~1 数值`);
      }
    } else if (kind === 'drag-overlay') {
      const allowed = ['moves', 'updatedAt'];
      if (entry.moves === undefined) errs.push(`${label} 缺必需字段 \`moves\``);
      for (const k of Object.keys(entry)) if (!allowed.includes(k)) errs.push(`${label} 含额外属性 \`${k}\``);
      if (Array.isArray(entry.moves)) {
        entry.moves.forEach((m, i) => {
          const ml = `${label}.moves[${i}]`;
          if (!isObj(m)) {
            errs.push(`${ml} 必须为对象`);
            return;
          }
          for (const f of ['blockId', 'parent', 'order']) if (m[f] === undefined) errs.push(`${ml} 缺 \`${f}\``);
          for (const k of Object.keys(m))
            if (!['blockId', 'parent', 'order'].includes(k)) errs.push(`${ml} 含额外属性 \`${k}\``);
          if (m.blockId !== undefined && !BLOCK_ID_RE.test(m.blockId)) errs.push(`${ml}.\`blockId\` 不符块 id 模式`);
          if (m.parent !== undefined && m.parent !== null && typeof m.parent !== 'string')
            errs.push(`${ml}.\`parent\` 应为字符串或 null`);
          if (m.order !== undefined && (!Number.isInteger(m.order) || m.order < 0))
            errs.push(`${ml}.\`order\` 应为非负整数`);
        });
      } else if (entry.moves !== undefined) {
        errs.push(`${label}.\`moves\` 应为数组`);
      }
    }
    return errs;
  }

  _validateSidecarEnvelope(kind, env) {
    const errors = [];
    if (env.schemaVersion !== SCHEMA_VERSION) errors.push('schemaVersion 必须为 "1.0.0"');
    if (!Number.isInteger(env.revision) || env.revision < 0) errors.push('revision 必须为非负整数');
    if (typeof env.updatedAt !== 'string' || !DATE_TIME_RE.test(env.updatedAt))
      errors.push('updatedAt 必须为 date-time 字符串');

    if (kind === 'progress' || kind === 'drag-overlay') {
      if (!isObj(env.lectures)) errors.push('`lectures` 必须为对象（progress/drag-overlay 容器）');
      else
        for (const [lk, e] of Object.entries(env.lectures))
          errors.push(...this._validateEntry(kind, e, `lectures.${lk}`));
      if (Array.isArray(env.entries) && env.entries.length > 0)
        errors.push('`entries` 不属于 progress/drag-overlay 容器（应使用 `lectures`）');
      if (Array.isArray(env.ops) && env.ops.length > 0)
        errors.push('`ops` 不属于 progress/drag-overlay 容器（应使用 `lectures`）');
    } else if (kind === 'edit-overlay') {
      if (!Array.isArray(env.ops)) errors.push('`ops` 必须为数组（edit-overlay 容器）');
      else env.ops.forEach((o, i) => errors.push(...this._validateEntry(kind, o, `ops[${i}]`)));
      if (Array.isArray(env.entries) && env.entries.length > 0) errors.push('`entries` 不属于 edit-overlay 容器');
      if (isObj(env.lectures) && Object.keys(env.lectures).length > 0)
        errors.push('`lectures` 不属于 edit-overlay 容器');
    } else {
      if (!Array.isArray(env.entries)) errors.push('`entries` 必须为数组（条目容器）');
      else env.entries.forEach((e, i) => errors.push(...this._validateEntry(kind, e, `entries[${i}]`)));
      if (isObj(env.lectures) && Object.keys(env.lectures).length > 0) errors.push('`lectures` 不属于条目容器');
      if (Array.isArray(env.ops) && env.ops.length > 0) errors.push('`ops` 不属于条目容器');
    }

    /* W4/A-N12 唯一性兜底：即使上层判重被并发绕过，锁内最终校验也不允许同 id / 同名 / 同 opId 落盘。 */
    if (Array.isArray(env.entries)) {
      const ids = new Set();
      const names = new Set();
      env.entries.forEach((entry, index) => {
        if (!isObj(entry)) return;
        if (typeof entry.id === 'string') {
          if (ids.has(entry.id)) errors.push(`entries[${index}] 条目 id 重复：${entry.id}`);
          ids.add(entry.id);
        }
        if (kind === 'tags' && typeof entry.name === 'string') {
          if (names.has(entry.name)) errors.push(`entries[${index}] 标签 name 重复：${entry.name}`);
          names.add(entry.name);
        }
      });
    }
    if (kind === 'edit-overlay' && Array.isArray(env.ops)) {
      const opIds = new Set();
      env.ops.forEach((op, index) => {
        if (!isObj(op) || typeof op.opId !== 'string') return;
        if (opIds.has(op.opId)) errors.push(`ops[${index}] opId 重复：${op.opId}`);
        opIds.add(op.opId);
      });
    }

    if (errors.length) {
      const summary = errors.slice(0, 3).join('；') + (errors.length > 3 ? `；等 ${errors.length} 处` : '');
      throw makeError(errorCode(PREFIX.SIDECAR, 'invalid-entry'), `sidecar 条目校验失败（${kind}）：${summary}`, {
        kind,
        errors,
      });
    }
  }

  /* 写回带乐观并发：expectedRevision 必填（TK-150，D10-#8，D36 裁决 fail-closed），
   * 与当前 revision 不符即拒绝。写前快照备份，写后失效读缓存。
   * NX-02：可选第四参 context = {operation, env}，只影响**时间线事件的动词与来源**
   * （collection.save/remove 须落 save/remove 两类事件，缺省仍按 data.write + service，既有调用零变化）。 */
  writeSidecar(kind, mutate, expectedRevision, context = {}) {
    if (!SIDECAR_KINDS.includes(kind)) {
      throw makeError(
        errorCode(PREFIX.SIDECAR, 'invalid-entry'),
        `未知 sidecar 类型：${kind}；允许值：${SIDECAR_KINDS.join(', ')}。`,
        { kind },
      );
    }
    /* 必填检查在 kind 检查之后（D36）：省略 expectedRevision 即盲写，会静默覆盖他人更新，一律拒绝；首写传 0。 */
    if (expectedRevision == null) {
      throw makeError(
        errorCode(PREFIX.SIDECAR, 'bad-request'),
        `expectedRevision 必填：写入 ${kind} 须携带读到的 revision（首写传 0）；盲写已拒绝，防丢失更新。`,
        { kind },
      );
    }
    const p = this.sidecarPath(kind);
    fs.mkdirSync(this.sidecarDir, { recursive: true });
    return withFileLock(p + '.lock', () => {
      /* 锁内重读权威版本：其他进程可能已在本实例读缓存之后完成写入。 */
      this._readCache.delete(`sidecar:${kind}`);
      const current = this.readSidecar(kind);
      if (expectedRevision !== current.revision) {
        throw makeError(
          errorCode(PREFIX.SIDECAR, 'revision-conflict'),
          `sidecar revision conflict: expected ${expectedRevision}, current ${current.revision}`,
          { kind },
        );
      }
      const next = mutate(current);
      if (!isObj(next)) {
        throw makeError(errorCode(PREFIX.SIDECAR, 'invalid-entry'), 'sidecar 写入内容必须为对象。', { kind });
      }
      next.kind = kind;
      next.schemaVersion = SCHEMA_VERSION;
      next.revision = (current.revision || 0) + 1;
      next.updatedAt = new Date().toISOString();
      this._validateSidecarEnvelope(kind, next);

      let existed = false;
      try {
        existed = fs.existsSync(p);
      } catch {
        existed = false;
      }
      if (existed) {
        /* 写前快照（TK-99，D11-#4）：时间戳命名避免 rev 复用覆盖旧快照；每 kind 保留最近 N 份滚动清理。 */
        const backupDir = path.join(this.sidecarDir, 'backup');
        fs.mkdirSync(backupDir, { recursive: true });
        const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('.', '');
        let backupName = `${kind}-rev-${current.revision}-${stamp}.json`;
        for (let n = 2; fs.existsSync(path.join(backupDir, backupName)); n += 1) {
          backupName = `${kind}-rev-${current.revision}-${stamp}-${n}.json`;
        }
        fs.copyFileSync(p, path.join(backupDir, backupName));
        this._pruneSidecarBackups(kind, backupDir);
      }

      atomicWrite(p, JSON.stringify(next, null, 2));
      this._readCache.delete(`sidecar:${kind}`);
      /* W4/A-N07：时间线是辅助日志。sidecar 已原子写盘成功，append 失败不得把“已提交”伪装成失败：
       * 记录日志 + 有界告警缓冲（store.timelineWarnings / logger），返回已提交 next；handler 继续
       * pushUndo/publish，事件缺口由 W6/维护者可观察，后续写入可正常补记。 */
      try {
        this.timelineMiddleware.commit(kind, current, () => next, {
          operation: (context && context.operation) || { name: 'data.write', kind: 'write' },
          env: (context && context.env) || { ctx: { caller: 'service' } },
        });
      } catch (timelineError) {
        const warning = this._recordTimelineWarning(kind, 'write', timelineError);
        try {
          Object.defineProperty(next, 'timelineWarning', {
            value: warning,
            enumerable: false,
            configurable: true,
            writable: true,
          });
        } catch {
          /* 不可扩展的返回对象：告警仍留在 store.timelineWarnings 与日志 */
        }
      }
      return next;
    });
  }
}
