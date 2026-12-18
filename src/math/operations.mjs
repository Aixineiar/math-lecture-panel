/* AIAPI：旧13冻结别名、阶段2与阶段3操作的唯一权威注册表。
 * 旧别名 rpcName/parameters/client 与 TK-167 逐字一致，invoke 仍直调原 service。 */
import { createAiBus } from '../engine/node/ai-bus.mjs';
import { BLOCK_ID_PATTERN_SOURCE } from '../shared/constants.mjs';
import { PHASE2_OPERATION_SPECS, applyBatchStepKindSchema } from './phase2-operations.mjs';
import { PHASE3_OPERATION_SPECS } from './phase3-operations.mjs';

const host = ['service', 'rpc', 'tool'];
const legacy = (name, rpcName, parameters, client, kind = 'read', channels = host) => ({
  name,
  rpcName,
  parameters,
  client,
  legacy: true,
  home: 'host',
  kind,
  channels,
  version: '1.0.0',
  since: '0.3.0',
  deprecated: null,
  subject: '*',
  internal: false,
  title: { zh: name, en: name },
  description: { zh: name, en: name },
  input: { type: 'object', properties: {}, additionalProperties: true },
  output: {},
  errors: ['bad-request'],
  sideEffects: [],
  idempotent: 'natural',
  undoable: false,
  confirm: kind === 'read' ? 'none' : 'tool-policy',
  channelDefaults: {},
  adapt: [],
});

const LEGACY_OPERATION_SPECS = [
  legacy('catalog.list', 'listLectures', [], true),
  legacy('catalog.read', 'readLecture', ['key'], true),
  legacy('catalog.file', 'readLectureFile', ['key'], true, 'read', ['service', 'rpc']),
  legacy('catalog.block', 'readBlock', ['key', 'blockId'], true),
  legacy('query.locate', 'query', ['text'], true),
  legacy('query.examples', 'listExamples', ['filter'], true),
  legacy('query.fulltext', 'searchFulltext', ['text', 'filter'], false),
  legacy('wrongbook.summary', 'wrongbookSummary', [], true),
  legacy('data.read', 'readSidecar', ['kind'], true),
  legacy('data.write', 'writeSidecar', ['kind', 'data', 'expectedRevision'], true, 'danger', ['service', 'rpc']),
  legacy('admin.recognize', 'recognizeFolder', ['dir'], true),
  { ...legacy('digest.render', 'renderDigest', ['filter'], true, 'read', ['service', 'rpc']), internal: true },
  { ...legacy('digest.chunk', 'renderDigestChunk', ['cursor'], true, 'read', ['service', 'rpc']), internal: true },
];

/* ── NX 波次条目（21-nx-ops-spec 冻结，D101）─────────────────────────
 * NX-02（W11）落 §2.1 timeline 三条、§2.2 collection 四条、§2.4 digest.renderCollection，
 * 另按 §4.2 第二步的期望值落 query.unified 的条目与 Service/RPC 面（分支扇出随 NX-03）。
 * 八条 host 半条目一律 client:false —— 与 legacy `query.fulltext` 同一机制，表示面板方法表
 * 本波仍为冻结 12 项（§4.2），面板挂载由 NX-03 收口后 hostOnly 回到 ['searchFulltext']。
 * 工具分组定义只在 §2.8 元数据层，ctx.tools 注册归 TK-197，本波不接线。 */
const nxObject = (properties = {}, required = [], extra = {}) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
  ...extra,
});
const nxStr = (extra = {}) => ({ type: 'string', ...extra });
const nxInt = (minimum = 0, maximum, extra = {}) => ({
  type: 'integer',
  minimum,
  ...(maximum === undefined ? {} : { maximum }),
  ...extra,
});
const nxBool = (extra = {}) => ({ type: 'boolean', ...extra });
const nxArr = (items, extra = {}) => ({ type: 'array', items, ...extra });
const nxAnyObject = nxObject({}, [], { additionalProperties: true });
const nxLecture = nxStr({ pattern: '^l[0-9]+$' });
const nxBlockId = nxStr({ pattern: BLOCK_ID_PATTERN_SOURCE });
const nxDateTime = nxStr({ format: 'date-time' });
/* 选择集：有序 {lecture, blockId} 列表，1..200 项（§2.0/§3.2 collectionItem）。 */
const nxSelection = nxArr(nxObject({ lecture: nxLecture, blockId: nxBlockId }, ['lecture', 'blockId']), {
  minItems: 1,
  maxItems: 200,
});
/* 时间线 kind/op 枚举：九 kind 取 §2.0（六既有 + collections + tags + quiz），
 * op 取 §3.1 已声明动词集（add/remove/update/restore/grade/save）。 */
const NX_TIMELINE_KINDS = Object.freeze([
  'wrongbook',
  'bookmarks',
  'marks',
  'progress',
  'collections',
  'tags',
  'quiz',
  'edit-overlay',
  'drag-overlay',
]);
const NX_TIMELINE_OPS = Object.freeze(['add', 'remove', 'update', 'restore', 'grade', 'save', 'draw', 'submit']);
/* 分页输出：§2.1 在 A2.0 公共分页面上加 nextOffset（工具通道截断后续取；未截断为 null）。 */
const nxPageOutput = nxObject(
  {
    items: nxArr(nxAnyObject),
    total: nxInt(0),
    offset: nxInt(0),
    limit: nxInt(0),
    truncated: nxBool(),
    nextOffset: { type: ['integer', 'null'], minimum: 0 },
  },
  ['items', 'total', 'offset', 'limit', 'truncated'],
  { additionalProperties: true },
);

function nxSpec(name, rpcName, home, kind, input, output = nxAnyObject, extra = {}) {
  const zh = name.split('.').join(' ');
  return {
    name,
    rpcName,
    version: '1.0.0',
    since: '0.3.0',
    deprecated: null,
    home,
    subject: '*',
    internal: false,
    title: { zh, en: name },
    description: { zh, en: name },
    kind,
    channels: home === 'client' ? ['rpc', 'tool'] : ['service', 'rpc', 'tool'],
    parameters: Object.keys(input.properties || {}),
    input,
    output,
    errors: ['bad-request'],
    sideEffects: [],
    idempotent: 'natural',
    undoable: false,
    confirm: kind === 'read' ? 'none' : 'tool-policy',
    channelDefaults: { tool: { limit: 50 } },
    adapt: [],
    ...extra,
  };
}

export const NX_OPERATION_SPECS = [
  nxSpec(
    'timeline.query',
    'timelineQuery',
    'host',
    'read',
    nxObject({
      kinds: nxArr({ enum: [...NX_TIMELINE_KINDS] }),
      ops: nxArr({ enum: [...NX_TIMELINE_OPS] }),
      lecture: nxLecture,
      entryId: nxStr({ minLength: 1 }),
      from: nxDateTime,
      to: nxDateTime,
      offset: nxInt(0, undefined, { default: 0 }),
      limit: nxInt(1, 500, { default: 100 }),
      order: { enum: ['asc', 'desc'], default: 'desc' },
    }),
    nxPageOutput,
    {
      errors: ['bad-request', 'quota-exceeded'],
      adapt: [6, 9, 32, 33, 41],
      tool: { group: 'math_lecture_timeline', action: 'query', level: 'read' },
    },
  ),
  nxSpec(
    'timeline.get',
    'timelineGet',
    'host',
    'read',
    nxObject({
      id: nxStr({ minLength: 1 }),
      entryId: nxStr({ minLength: 1 }),
      op: nxStr({ minLength: 1 }),
    }),
    nxObject(
      {
        event: { type: ['object', 'null'], additionalProperties: true },
        events: nxArr(nxAnyObject),
        total: nxInt(0),
      },
      ['event'],
      { additionalProperties: true },
    ),
    {
      errors: ['bad-request', 'not-found'],
      adapt: [6, 9, 32, 33],
      tool: { group: 'math_lecture_timeline', action: 'get', level: 'read' },
    },
  ),
  nxSpec(
    'timeline.stats',
    'timelineStats',
    'host',
    'read',
    nxObject({
      from: nxDateTime,
      to: nxDateTime,
      groupBy: { enum: ['kind', 'op', 'day'], default: 'kind' },
      kinds: nxArr({ enum: [...NX_TIMELINE_KINDS] }),
    }),
    nxObject(
      {
        groups: nxArr(nxAnyObject),
        total: nxInt(0),
        from: { type: ['string', 'null'] },
        to: { type: ['string', 'null'] },
      },
      /* 区间两端恒有键（可为 null），故不进 required：tk27 的 bare-import 扫描器按
       * /from\s*['"]…/ 粗匹配，把这两个字段名写成带引号的 required 项会被误判成一条 import。 */
      ['groups', 'total'],
      { additionalProperties: true },
    ),
    {
      errors: ['bad-request'],
      adapt: [6, 9, 32, 43],
      tool: { group: 'math_lecture_timeline', action: 'stats', level: 'read' },
    },
  ),
  nxSpec(
    'collection.save',
    'collectionSave',
    'host',
    'write',
    nxObject({ title: nxStr({ minLength: 1, maxLength: 40 }), items: nxSelection, source: nxAnyObject }, [
      'title',
      'items',
    ]),
    nxObject({ entry: nxAnyObject, created: nxBool(), revision: nxInt(0) }, ['entry', 'created', 'revision'], {
      additionalProperties: true,
    }),
    {
      errors: ['bad-request', 'invalid-entry', 'revision-conflict', 'quota-exceeded'],
      sideEffects: ['sidecar:collections', 'event:data.collections', 'timeline:save'],
      undoable: true,
      adapt: [6, 9, 32, 33],
      tool: { group: 'math_lecture_collection', action: 'save', level: 'write' },
    },
  ),
  nxSpec(
    'collection.list',
    'collectionList',
    'host',
    'read',
    nxObject({ offset: nxInt(0, undefined, { default: 0 }), limit: nxInt(1, 64, { default: 64 }) }),
    nxObject({ items: nxArr(nxAnyObject), total: nxInt(0), revision: nxInt(0) }, ['items', 'total', 'revision'], {
      additionalProperties: true,
    }),
    {
      errors: ['bad-request'],
      adapt: [6, 9, 32, 33],
      tool: { group: 'math_lecture_collection', action: 'list', level: 'read' },
    },
  ),
  nxSpec(
    'collection.remove',
    'collectionRemove',
    'host',
    'write',
    nxObject({ id: nxStr({ pattern: '^col-[0-9]{13}-[0-9]{3}$' }) }, ['id']),
    nxObject(
      { removed: nxBool(), entry: { type: ['object', 'null'], additionalProperties: true }, revision: nxInt(0) },
      ['removed', 'revision'],
      { additionalProperties: true },
    ),
    {
      errors: ['bad-request', 'not-found', 'revision-conflict'],
      sideEffects: ['sidecar:collections', 'event:data.collections', 'timeline:remove'],
      undoable: true,
      adapt: [6, 9, 32, 33],
      tool: { group: 'math_lecture_collection', action: 'remove', level: 'write' },
    },
  ),
  nxSpec(
    'collection.open',
    'collectionOpen',
    'client',
    'write',
    nxObject({ title: nxStr({ minLength: 1, maxLength: 40 }), items: nxSelection, source: nxAnyObject }, [
      'title',
      'items',
    ]),
    nxObject(
      {
        tabId: nxStr(),
        title: nxStr(),
        count: nxInt(1),
        savedId: { type: ['string', 'null'] },
        activated: nxBool(),
      },
      ['tabId', 'title', 'count', 'savedId', 'activated'],
      { additionalProperties: true },
    ),
    {
      errors: ['bad-request', 'not-found', 'client-unavailable', 'bridge-timeout', 'quota-exceeded'],
      sideEffects: ['ui:docTabs', 'rpc:digest.renderCollection', 'event:collection.open'],
      confirm: 'tool-policy',
      adapt: [11, 12, 20, 28, 37],
      tool: { group: 'math_lecture_collection', action: 'open', level: 'write' },
    },
  ),
  nxSpec(
    'digest.renderCollection',
    'renderCollection',
    'host',
    'read',
    nxObject({ items: nxSelection, title: nxStr({ maxLength: 40 }) }, ['items']),
    nxObject(
      {
        mode: { enum: ['full', 'chunked'] },
        html: nxStr(),
        items: nxInt(0),
        wrongItems: nxInt(0),
        lectures: nxInt(0),
        chapters: nxInt(0),
        mathCount: nxInt(0),
        mathErrors: nxInt(0),
        toc: nxArr(nxAnyObject),
        warnings: nxArr(nxAnyObject),
        bytes: nxInt(0),
        totalBytes: nxInt(0),
      },
      ['mode', 'html', 'items'],
      { additionalProperties: true },
    ),
    {
      internal: true,
      channels: ['service', 'rpc'],
      errors: ['bad-request', 'not-found', 'digest-expired'],
      sideEffects: ['cache:digest'],
      adapt: [6, 9, 32, 43],
    },
  ),
  nxSpec(
    'query.unified',
    'queryUnified',
    'host',
    'read',
    nxObject(
      {
        text: nxStr({ minLength: 1 }),
        include: nxArr({
          enum: ['lectures', 'examples', 'fulltext', 'bookmarks', 'marks', 'wrongbook', 'tags', 'timeline'],
        }),
        limit: nxInt(1, 500, { default: 200 }),
        /* ST-47（W19）：工具面的续取起点（上一页 nextOffset）。只进 input 供 envelope 校验，
         * 不进 parameters/面板 wire 描述符——面板 RPC 按位置传参，本版不需要 offset；工具通道
         * 走 envelope，execute 侧显式透传。 */
        offset: nxInt(0, undefined, {
          default: 0,
          description: '续取起点（上一页返回的 nextOffset）；0 表示从头取。',
        }),
      },
      ['text'],
    ),
    nxObject(
      {
        text: nxStr(),
        groups: nxArr(nxAnyObject),
        total: nxInt(0),
        truncated: nxBool(),
        /* 工具通道 64KiB 截断后的续取锚点（已交付行数口径，§3.4 R11）。 */
        nextOffset: { type: ['integer', 'null'], minimum: 0 },
        stats: nxAnyObject,
      },
      ['text', 'groups', 'total', 'truncated'],
      { additionalProperties: true },
    ),
    {
      /* D150 观察①：errors 子集补 capability-unsupported（tags 等分支能力缺席时的降级出口；
       * 当前实现走「空组 + skipped」，词表项先落位，避免将来加项漂移 A1.4）。 */
      errors: ['bad-request', 'quota-exceeded', 'capability-unsupported'],
      adapt: [6, 9, 32, 35],
      tool: { group: 'math_lecture_lookup', action: 'unified', level: 'read' },
      /* ST-47（W19）：offset 只进 input 供 envelope 校验，不进 parameters/面板 wire 描述符——
       * 面板 RPC 按位置传参、本版不需要它；工具通道走 envelope，execute 侧显式透传。
       * parameters 逐字保持 text/include/limit（tk120/nx03 的等长与差集门禁）。 */
      parameters: ['text', 'include', 'limit'],
    },
  ),
  /* §2.5 / §2.6 第十条（NX-05）：ui.result 是 client 半操作——没有 host Service/RPC 描述符，
   * 工具通道经意图队列代理到浏览器执行（host 侧在 phase2 的 client-proxy 名单里登记同名 op）。
   * rows 按 §3.4 的 nxRow 形状，超 200 行按 §2.7 回 quota-exceeded；结果面不落 LS。 */
  nxSpec(
    'ui.result',
    'uiResult',
    'client',
    'write',
    nxObject(
      {
        title: nxStr({ minLength: 1, maxLength: 40 }),
        origin: { enum: ['ai', 'user'], default: 'ai' },
        rows: nxArr(nxAnyObject, { maxItems: 200 }),
        source: nxAnyObject,
      },
      ['title', 'rows'],
    ),
    nxObject({ shown: nxBool(), count: nxInt(0) }, ['shown', 'count'], { additionalProperties: true }),
    {
      errors: ['bad-request', 'client-unavailable', 'quota-exceeded'],
      sideEffects: ['ui:queryResult', 'event:ui.result'],
      adapt: [11, 12, 20, 28, 37],
      tool: { group: 'math_lecture_ui', action: 'result', level: 'write' },
    },
  ),
];

/* §2.8 工具分组：本波新增两组，只落定义与操作清单，ctx.tools 注册归 TK-197。
 * 动作顺序按 §2.8 分组表的列举顺序（collection 组 open 在前），字段由条目自身 tool 元数据供值。 */
const nxToolAction = (op) => {
  const spec = NX_OPERATION_SPECS.find((item) => item.name === op);
  if (!spec || !spec.tool) throw new Error(`tool group references unknown operation: ${op}`);
  return Object.freeze({ action: spec.tool.action, op: spec.name, kind: spec.kind, level: spec.tool.level });
};

export const NX_TOOL_GROUPS = Object.freeze([
  Object.freeze({
    name: 'math_lecture_timeline',
    riskLevel: 'read',
    actions: Object.freeze(['timeline.query', 'timeline.get', 'timeline.stats'].map(nxToolAction)),
  }),
  Object.freeze({
    name: 'math_lecture_collection',
    riskLevel: 'write',
    actions: Object.freeze(
      ['collection.open', 'collection.save', 'collection.list', 'collection.remove'].map(nxToolAction),
    ),
  }),
]);

/* host 半 NX 条目名单：NX 波的口径与用例仍按这份八条清单核对（tests/engineering/nx05-unified-wire）。
 * RPC 面投影的曝光名单见下方的 HOST_RPC_PROJECTION_NAMES（ST-40 起覆盖全部 host 半条目）。 */
export const NX_HOST_OPERATION_NAMES = Object.freeze(
  NX_OPERATION_SPECS.filter((op) => op.home === 'host' && op.channels.includes('rpc')).map((op) => op.name),
);

export const MATH_LECTURE_OPERATION_SPECS = LEGACY_OPERATION_SPECS;
export const ALL_MATH_LECTURE_OPERATION_SPECS = [
  ...LEGACY_OPERATION_SPECS,
  ...PHASE2_OPERATION_SPECS,
  ...PHASE3_OPERATION_SPECS,
  ...NX_OPERATION_SPECS,
];
/* ST-11 步骤②：完整注册表装配后收紧 data.batch 的 step.params.kind 枚举（单源扫描本清单）。 */
applyBatchStepKindSchema(ALL_MATH_LECTURE_OPERATION_SPECS);

/* ST-40（W19）：RPC 投影 bus 的曝光名单＝**全部** home=host 且 channels 含 service/rpc 的条目
 * （64 条 = 13 冻结别名 + phase2/3 43 条 + NX host 8 条）。修前只曝光 NX 八条，phase2/3 的
 * 43 条（含 intent.poll / intent.ack / state.report）从未登记到原型，浏览器侧的方法面因此整条不通。
 * 名单与 panelRemoteMethods() 用同一个过滤式：两处名集恒等（顺序不同——面板表把末挂全文放尾部），
 * 差集门禁 tests/engineering/w19-ai-tools.test.mjs 锁这一点。 */
export const HOST_RPC_PROJECTION_NAMES = Object.freeze(
  ALL_MATH_LECTURE_OPERATION_SPECS.filter(
    (op) => op.home === 'host' && (op.channels.includes('service') || op.channels.includes('rpc')),
  ).map((op) => op.name),
);
export { PHASE2_OPERATION_SPECS, PHASE3_OPERATION_SPECS };

/* ── 面板 RPC 描述符的权威投影（21-nx-ops-spec §4.2 第三四步）───────────────
 * 冻结要求：「既有 12 项的名称与顺序不得改动，新增项一律追加在尾部」。
 * 第三步：NX host 八条不再标 client:false，按注册表顺序进面板表（12 → 20）；
 * 第四步（末挂全文，PX-1=a）：legacy searchFulltext 挂到**面板表尾**。
 * 别名条目本身保持 client:false（13 别名逐字冻结；tests/host/tk167-ai-bus 的
 * 「client===false 恰为 searchFulltext」断言保持绿），挂载决策由本清单承载，
 * wire 形态（rpcName + parameters）仍逐字取自注册表条目。 */
export const PANEL_APPENDED_ALIASES = Object.freeze(['searchFulltext']);

/* 面板描述符清单：可挂载 host 条目（注册表序）＋ 末位追加的冻结别名。
 * tools/dev/build-client.mjs 的 REMOTE_METHODS 投影与差集门禁共读本函数，
 * 顺序只在此处定义一次（两处各写一遍必然漂移）。 */
export function panelRemoteMethods() {
  const pairs = ALL_MATH_LECTURE_OPERATION_SPECS.filter(
    (op) => op.home === 'host' && op.channels.includes('rpc') && op.client !== false,
  ).map((op) => [op.rpcName, [...op.parameters]]);
  const seen = new Set(pairs.map(([name]) => name));
  for (const rpcName of PANEL_APPENDED_ALIASES) {
    if (seen.has(rpcName)) continue;
    const spec = ALL_MATH_LECTURE_OPERATION_SPECS.find((op) => op.rpcName === rpcName);
    if (!spec) throw new Error(`panel appended alias is not in the registry: ${rpcName}`);
    pairs.push([rpcName, [...spec.parameters]]);
    seen.add(rpcName);
  }
  return pairs;
}

export function createMathLectureOperations(service, handlers = {}, options = {}) {
  const specs =
    options.includePhase2 || Object.keys(handlers).length
      ? ALL_MATH_LECTURE_OPERATION_SPECS
      : MATH_LECTURE_OPERATION_SPECS;
  /* TK-169 S7：无 handler 的非 legacy 操作不进实例 bus（旧回滚包只挂 phase2 handler，
   * 不暴露新阶段端点；全量注册表清单由 ALL_MATH_LECTURE_OPERATION_SPECS 另供投影）。
   * NX-02：expose 显式曝光名单供模块级 RPC 投影 bus 使用——实例 bus 以 handlers 为准，
   * 投影 bus 无需真 handler 也要把 NX host 七条 + query.unified 登记到 markRemote。
   * ST-40（W19）：投影 bus 的名单改由 HOST_RPC_PROJECTION_NAMES 供值（全部 64 条 host 半
   * 条目），实例 bus 的 dispatchable 口径不变。 */
  const expose = new Set(Array.isArray(options.expose) ? options.expose : []);
  const dispatchable = specs.filter(
    (spec) => spec.legacy || handlers[spec.name] || (expose.size > 0 && expose.has(spec.name)),
  );
  return createAiBus(
    dispatchable.map((spec) => ({
      ...spec,
      ...(spec.legacy ? { invoke: (...args) => service[spec.rpcName](...args) } : {}),
      ...(!spec.legacy && handlers[spec.name] ? { handler: handlers[spec.name] } : {}),
    })),
  );
}

/* ── TK-36（D13b 阶段3）interface start：Host handler 读写面的显式 interface（学科无关面）──
 * 目的：handler（phase2-handlers / phase3-handlers / index.js 的 createNxHandlers）只依赖
 * 本清单声明的 service 成员，不 import MathLectureService 具体类；service 增删成员时先在
 * 这里改契约，由运行时断言与契约用例把关，不再靠测试替身按实现形态手抄。
 *
 * 口径（D-63②，仓内无 tsc）：JSDoc @typedef 显式成员声明 + 运行时成员集合契约断言。
 *   - HOST_SERVICE_MEMBERS 是 handler 实际访问的 service 顶层成员全集。当前树实测 15
 *     （基线卡面写 16：TK-4 把 readIndex / readContent / readSidecar 三个读点收敛到
 *     service.store 后由 store 一个成员承接），逐项差异见 fix-tk36-RESULTS 成员枚举表。
 *   - HOST_STORE_MEMBERS 是 handler 经 service.store.* 访问的 store 子面（同步读点 + 公开的
 *     时间线告警记录入口 recordTimelineWarning）。
 *   - 4 个惰性槽（phase2StateSeq / phase2StateSnapshot / phase2UndoStacks / phase3EditStacks）
 *     在 service 构造时可能尚未创建；断言只在「已出现时校验类型」，缺失不判红。
 *   - assertHostServiceShape 在生产装配点（MathLectureService 构造函数）实跑：成员缺失或
 *     类型不符即抛 TypeError，不静默降级。
 *
 * 学科无关边界（引擎化方向约束）：本清单只列通用读写面成员；sidecar kind 的基础四项由
 * 学科描述符供值、讲义/块 id 正则留在 store 侧，本清单不复制这些常量。
 * 成员用途（按函数名锚定；行号随树漂移，不写在契约里）：
 *   bus                 meta.catalog / meta.describe / meta.health
 *   config              meta.health
 *   digestCache         meta.health / digest.renderCollection
 *   editOpSchema        createPhase3Handlers 前置校验 / edit.apply
 *   intentQueue         handler 事件发布与 client-home 意图代理（构造时注入）
 *   listExamples        state.snapshot（include examples）
 *   phase2StateSeq      state.report / state.current（惰性槽）
 *   phase2StateSnapshot state.report / state.current（惰性槽）
 *   phase2UndoStacks    data.remove / data.removeWhere / data.batch / data.undo 与
 *                       collection.save / collection.remove 共用撤销栈（惰性槽）
 *   phase3EditStacks    edit.apply / edit.undo / edit.list（惰性槽）
 *   readSidecar         collection.list / collection.save / collection.remove（async 门面）
 *   reindexIndexes      admin.reindex
 *   store               全部同步读点（见 HostServiceStore）
 *   writeSidecar        全部写路径（async 门面，调用方保持 await）
 *   wrongbookSummary    state.snapshot（include wrongbook）
 */

/**
 * Host handler 允许访问的 store 子面（同步读点 + 公开的告警记录入口）。
 * @typedef {Object} HostServiceStore
 * @property {() => object} readIndex 预建索引（lectures / chapters）
 * @property {(key: string) => (object|null)} readContent 单讲内容源（blocks）
 * @property {(key: string) => (object|null)} readManifest 单讲清单
 * @property {(kind: string) => object} readSidecar sidecar 信封（同步）
 * @property {HostTimelineReader} timelineStore 时间线读原语
 * @property {(kind: string, stage: string, error: unknown) => object} recordTimelineWarning
 *   记录一次时间线追加失败的公开告警（有界 50 条缓冲 + logger.error；返回告警对象）；
 *   仅在已提交成功后的辅助日志失败路径调用，不改变成功结果。
 */

/**
 * 时间线读原语（engine/node/timeline.mjs 的 TimelineStore 读面）。
 * @typedef {Object} HostTimelineReader
 * @property {() => { events: object[], warnings?: object[] }} readEvents
 */

/**
 * 操作总线只读面（ai-bus 的 get / list）。
 * @typedef {Object} HostOperationRegistry
 * @property {(name: string) => (object|undefined)} get
 * @property {() => object[]} list
 */

/**
 * 意图队列（engine/node/intent-queue.mjs）的 handler 依赖面。
 * @typedef {Object} HostIntentQueue
 * @property {(topic: string, payload: object, meta?: object) => void} publishEvent
 * @property {Function} request client-home 操作代理
 * @property {Function} pollEvents
 * @property {Function} pollIntents
 * @property {Function} ack
 * @property {Function} stats
 */

/**
 * digest 缓存的可观测面（meta.health 的 cache 段）。
 * @typedef {Object} HostDigestCacheStats
 * @property {number} budgetBytes
 * @property {number} residentBytes
 * @property {number} size
 */

/**
 * Host service 读写面：handler 只依赖本 interface（JSDoc），不 import 具体 service 类。
 * @typedef {Object} HostService
 * @property {object} config 运行配置（meta.health 脱敏输出）
 * @property {HostServiceStore} store
 * @property {HostOperationRegistry} bus
 * @property {HostDigestCacheStats} digestCache
 * @property {object} editOpSchema edit op 契约（store 的 EDIT_OP_SCHEMA 供值）
 * @property {HostIntentQueue} intentQueue
 * @property {(filter?: object) => Promise<object>} listExamples
 * @property {number} [phase2StateSeq] 惰性槽（state.report 首次写入时创建）
 * @property {object} [phase2StateSnapshot] 惰性槽（同上）
 * @property {Map<string, object[]>} [phase2UndoStacks] 惰性槽（撤销栈）
 * @property {Map<string, { undo: object[], redo: object[] }>} [phase3EditStacks] 惰性槽（编辑栈）
 * @property {(kind: string) => Promise<object>} readSidecar
 * @property {(params?: object) => object} reindexIndexes
 * @property {(kind: string, data: object, expectedRevision: (object|number), context?: object) => Promise<object>} writeSidecar
 * @property {() => Promise<object>} wrongbookSummary
 */

/* handler 实际访问的 service 顶层成员全集（升序，契约用例逐项比较；卡面 16 的漂移见文件头）。 */
export const HOST_SERVICE_MEMBERS = Object.freeze([
  'bus',
  'config',
  'digestCache',
  'editOpSchema',
  'intentQueue',
  'listExamples',
  'phase2StateSeq',
  'phase2StateSnapshot',
  'phase2UndoStacks',
  'phase3EditStacks',
  'readSidecar',
  'reindexIndexes',
  'store',
  'writeSidecar',
  'wrongbookSummary',
]);

/* 构造时可能尚未创建的惰性槽：缺失不判红，已出现时按下面的类型校验。 */
export const HOST_SERVICE_LAZY_MEMBERS = Object.freeze([
  'phase2StateSeq',
  'phase2StateSnapshot',
  'phase2UndoStacks',
  'phase3EditStacks',
]);

/* 必须是函数的成员（生产实现：prototype 方法或自有方法）。 */
export const HOST_SERVICE_FUNCTION_MEMBERS = Object.freeze([
  'listExamples',
  'readSidecar',
  'reindexIndexes',
  'writeSidecar',
  'wrongbookSummary',
]);

/* 惰性槽里必须是 Map 的两个撤销/编辑栈。 */
export const HOST_SERVICE_MAP_MEMBERS = Object.freeze(['phase2UndoStacks', 'phase3EditStacks']);

/* handler 经 service.store.* 访问的 store 子面（升序）。 */
export const HOST_STORE_MEMBERS = Object.freeze([
  'recordTimelineWarning',
  'readContent',
  'readIndex',
  'readManifest',
  'readSidecar',
  'timelineStore',
]);

/* store 子面里必须是函数的同步读点与公开告警记录入口。 */
export const HOST_STORE_FUNCTION_MEMBERS = Object.freeze([
  'recordTimelineWarning',
  'readContent',
  'readIndex',
  'readManifest',
  'readSidecar',
]);

function storeShapeProblems(store) {
  if (!store || typeof store !== 'object' || Array.isArray(store)) return ['store must be an object'];
  const problems = [];
  for (const name of HOST_STORE_MEMBERS) {
    const value = store[name];
    if (value == null) problems.push(`store.${name} is missing`);
    else if (HOST_STORE_FUNCTION_MEMBERS.includes(name) && typeof value !== 'function')
      problems.push(`store.${name} must be a function`);
  }
  const timeline = store.timelineStore;
  if (timeline != null && (typeof timeline !== 'object' || typeof timeline.readEvents !== 'function'))
    problems.push('store.timelineStore.readEvents must be a function');
  return problems;
}

/* 运行时 store 子面断言：返回 true 或抛 TypeError（列出全部问题，便于一次修齐）。 */
export function assertHostStoreShape(store, label = 'host service.store') {
  const problems = storeShapeProblems(store);
  if (problems.length) throw new TypeError(`${label}: host store interface contract violated: ${problems.join('; ')}`);
  return true;
}

/* 运行时 service 成员集合断言（TK-36）：成员缺失/类型不符即抛，不静默降级。
 * 惰性槽缺失放行；已出现时按声明类型校验。 */
export function assertHostServiceShape(service, label = 'host service') {
  if (!service || (typeof service !== 'object' && typeof service !== 'function'))
    throw new TypeError(`${label}: service must be an object`);
  const problems = [];
  for (const name of HOST_SERVICE_MEMBERS) {
    const value = service[name];
    if (HOST_SERVICE_LAZY_MEMBERS.includes(name) && value === undefined) continue;
    if (value == null) {
      problems.push(`${name} is missing`);
      continue;
    }
    if (HOST_SERVICE_FUNCTION_MEMBERS.includes(name)) {
      if (typeof value !== 'function') problems.push(`${name} must be a function`);
      continue;
    }
    if (name === 'phase2StateSeq') {
      if (typeof value !== 'number') problems.push('phase2StateSeq must be a number when present');
      continue;
    }
    if (HOST_SERVICE_MAP_MEMBERS.includes(name)) {
      if (!(value instanceof Map)) problems.push(`${name} must be a Map when present`);
      continue;
    }
    if (typeof value !== 'object' && typeof value !== 'function') problems.push(`${name} must be an object`);
  }
  if (service.store != null) problems.push(...storeShapeProblems(service.store));
  if (problems.length)
    throw new TypeError(`${label}: host service interface contract violated: ${problems.join('; ')}`);
  return true;
}
/* ── TK-36 interface end ─────────────────────────────────────────────────────────── */
