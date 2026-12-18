/* AIAPI 阶段3操作注册表（TK-169 S7 起 27 条；ST-57 3d 并入 wrongbook.batchAdd/batchGrade 后 29 条）：
 * 仅声明元数据与跨运行时 JSON Schema。
 * host 写操作经 phase3-handlers 落既有 sidecar kind；tags 已按 NX-01 的 tagEntry kind 落地，
 * quiz 三件用宿主进程内存会话（ST-57 3b，不落 sidecar、不扩 kind），export.run 属 P2 编辑通道
 * ——后者仍只落注册表＋分发骨架，handler 回 capability-unsupported。 */
import { BLOCK_ID_PATTERN_SOURCE } from '../shared/constants.mjs';
const object = (properties = {}, required = [], extra = {}) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
  ...extra,
});
const string = (extra = {}) => ({ type: 'string', ...extra });
const integer = (minimum = 0, maximum, extra = {}) => ({
  type: 'integer',
  minimum,
  ...(maximum === undefined ? {} : { maximum }),
  ...extra,
});
const boolean = (extra = {}) => ({ type: 'boolean', ...extra });
const array = (items, extra = {}) => ({ type: 'array', items, ...extra });
const number = (minimum, maximum, extra = {}) => ({
  type: 'number',
  minimum,
  ...(maximum === undefined ? {} : { maximum }),
  ...extra,
});
const anyObject = object({}, [], { additionalProperties: true });
const lecture = string({ pattern: '^l[0-9]+$' });
const blockId = string({ pattern: BLOCK_ID_PATTERN_SOURCE });
const difficulty = { enum: ['easy', 'medium', 'hard'] };
const color = { enum: ['green', 'amber'] };
const resultObject = object({}, [], { additionalProperties: true });
const hostChannels = ['service', 'rpc', 'tool'];
const clientChannels = ['rpc', 'tool'];
const toolDefaults = { tool: { limit: 50 } };

/* ST-44（W19）：edit.apply 的 op 形状（五种 op 的枚举与嵌套键，DSH 工具 schema 受支持子集内）。
 * 口径（D-40 / g-edit-contract 起投影不再重复嵌套 required）：
 *   - 根层必填 opId/lecture/op/at，`op` 取五种枚举；根层 additionalProperties 保持开放——
 *     多余键仍交给 handler 的 EDIT_OP_SCHEMA（store 契约镜像）判 invalid-entry；
 *   - 嵌套 create/update/convert/latex 只投影类型/枚举/属性描述；all 必填/条件必填
 *     （create 四键、convert.toType、latex.latex、mathIndex/previous 至少一个、update 非空）
 *     统一由 handler 的契约校验抛 invalid-entry 并附 issues——若在总线入参层写 required，
 *     缺失会先变成 bad-request，与契约“违反回 invalid-entry”不一致；
 *   - 五种 op 的条件必填（如 create-block 需 blockId+create、update-block 需 blockId+update）
 *     由 lib/store.mjs EDIT_OP_SCHEMA.anyOf 与 handler 校验共同裁决，本 schema 是模型可见投影。 */
const EDIT_BLOCK_TYPES = [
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
];
const editOpSchema = object(
  {
    opId: string({ minLength: 1 }),
    lecture,
    op: {
      enum: ['create-block', 'update-block', 'delete-block', 'convert-type', 'edit-latex'],
      description: '五种编辑操作之一；各操作必带的键见 create/update/convert/latex',
    },
    at: string({ format: 'date-time' }),
    blockId: { ...blockId, description: '目标块；create-block 时为新建块 id（须全讲唯一）' },
    create: object(
      {
        type: { enum: [...EDIT_BLOCK_TYPES] },
        subtype: string(),
        parent: { type: ['string', 'null'] },
        order: integer(0),
        title: string(),
        label: string(),
        content: string({ description: '内容 HTML 片段，公式以 $...$ 源形式' }),
      },
      [],
      { description: 'create-block 必填载荷；四键 type/parent/order/content 缺一即 invalid-entry' },
    ),
    update: object({ content: string(), title: string(), label: string(), data: { type: 'object' } }, [], {
      description: 'update-block 必填载荷；至少包含 content/title/label/data 之一，空对象被拒（invalid-entry）',
    }),
    convert: object({ toType: { enum: [...EDIT_BLOCK_TYPES] }, toSubtype: string() }, [], {
      description: 'convert-type 必填载荷；必填 toType；块 id 不变，内容保留，编号标签保持原样',
    }),
    latex: object(
      {
        mathIndex: { ...integer(0), description: '块内第几个公式（按文档序）' },
        latex: string({ description: '新 LaTeX 源' }),
        previous: string({ description: '原 LaTeX 源，供逆操作与保真回溯' }),
      },
      [],
      {
        description: 'edit-latex 必填载荷；必填 latex，且 mathIndex/previous 至少给一个（缺一即 invalid-entry）',
      },
    ),
    inverse: anyObject,
  },
  ['opId', 'lecture', 'op', 'at'],
  { additionalProperties: true },
);

function spec(name, rpcName, home, kind, input, output = resultObject, extra = {}) {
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
    channels: home === 'client' ? [...clientChannels] : [...hostChannels],
    parameters: Object.keys(input.properties || {}),
    input,
    output,
    errors: ['bad-request'],
    sideEffects: [],
    idempotent: 'natural',
    undoable: false,
    confirm: kind === 'read' ? 'none' : kind === 'danger' ? 'risk-confirmation' : 'tool-policy',
    channelDefaults: toolDefaults,
    adapt: [],
    ...extra,
  };
}

const pageOutput = object(
  { items: array(anyObject), total: integer(0), offset: integer(0), limit: integer(0), truncated: boolean() },
  ['items', 'total', 'offset', 'limit', 'truncated'],
  { additionalProperties: true },
);
/* ST-57 3b 的 `expectedRevision` 形状（与 data.batch 的 step 同式）：kind/revision 两键全必填。 */
const revision = object({ kind: string(), revision: integer(0) }, ['kind', 'revision']);

export const PHASE3_OPERATION_SPECS = [
  spec(
    'query.tags',
    'queryTags',
    'host',
    'read',
    object({ name: string(), lecture, offset: integer(0), limit: integer(1, 500, { default: 100 }) }),
    pageOutput,
    {
      errors: ['bad-request', 'not-found'],
    },
  ),
  spec(
    'marks.add',
    'marksAdd',
    'host',
    'write',
    object(
      {
        lecture,
        blockId,
        quote: string({ minLength: 1 }),
        prefix: string({ maxLength: 32, default: '' }),
        suffix: string({ maxLength: 32, default: '' }),
        color,
        note: string({ default: '' }),
      },
      ['lecture', 'blockId', 'quote'],
    ),
    resultObject,
    { undoable: true, sideEffects: ['sidecar:marks', 'bridge:mark', 'event:data.marks'] },
  ),
  spec(
    'marks.update',
    'marksUpdate',
    'host',
    'write',
    object({ id: string({ minLength: 1 }), color, note: string() }, ['id']),
    resultObject,
    { undoable: true, sideEffects: ['sidecar:marks', 'bridge:mark', 'event:data.marks'] },
  ),
  spec(
    'bookmarks.upsert',
    'bookmarksUpsert',
    'host',
    'write',
    /* D-33：anchor 不设 schema default——省略=保留现有值；显式 anchor:""=清空（handler 判 undefined）。 */
    object({ lecture, blockId, anchor: string(), title: string(), note: string() }, ['lecture', 'blockId']),
    resultObject,
    { undoable: true, sideEffects: ['sidecar:bookmarks', 'event:data.bookmarks'] },
  ),
  spec(
    'wrongbook.add',
    'wrongbookAdd',
    'host',
    'write',
    object({ lecture, blockId, label: string(), difficulty, note: string({ default: '' }) }, ['lecture', 'blockId']),
    resultObject,
    { undoable: true, sideEffects: ['sidecar:wrongbook', 'event:data.wrongbook'] },
  ),
  spec(
    'wrongbook.grade',
    'wrongbookGrade',
    'host',
    'write',
    object({ id: string({ minLength: 1 }), result: { enum: ['correct', 'wrong'] } }, ['id', 'result']),
    resultObject,
    { idempotent: false, undoable: true, sideEffects: ['sidecar:wrongbook', 'event:data.wrongbook'] },
  ),
  spec(
    'wrongbook.update',
    'wrongbookUpdate',
    'host',
    'write',
    object({ id: string({ minLength: 1 }), mastered: boolean(), note: string(), difficulty }, ['id']),
    resultObject,
    { undoable: true, sideEffects: ['sidecar:wrongbook', 'event:data.wrongbook'] },
  ),
  spec(
    'tags.upsert',
    'tagsUpsert',
    'host',
    'write',
    object(
      {
        name: string({ minLength: 1, maxLength: 32 }),
        color: string(),
        note: string({ default: '' }),
        targets: array(object({ lecture, blockId }, ['lecture'])),
        mode: { enum: ['merge', 'replace'], default: 'merge' },
      },
      ['name'],
    ),
    resultObject,
    { undoable: true, sideEffects: ['sidecar:tags', 'event:data.tags'] },
  ),
  spec(
    'tags.detach',
    'tagsDetach',
    'host',
    'write',
    object(
      {
        name: string({ minLength: 1 }),
        targets: array(object({ lecture, blockId }, ['lecture'])),
        all: boolean({ default: false }),
      },
      ['name'],
    ),
    resultObject,
    { undoable: true, sideEffects: ['sidecar:tags', 'event:data.tags'] },
  ),
  spec(
    'tags.rename',
    'tagsRename',
    'host',
    'write',
    object(
      {
        name: string({ minLength: 1 }),
        newName: string({ minLength: 1, maxLength: 32 }),
        mergePolicy: { enum: ['merge', 'reject'], default: 'reject' },
      },
      ['name', 'newName'],
    ),
    resultObject,
    { idempotent: false, undoable: true, sideEffects: ['sidecar:tags', 'event:data.tags'] },
  ),
  spec(
    'tags.delete',
    'tagsDelete',
    'host',
    'danger',
    object({ name: string({ minLength: 1 }), acknowledge: boolean({ default: false }) }, ['name']),
    resultObject,
    { idempotent: false, undoable: true, sideEffects: ['sidecar:tags', 'event:data.tags'] },
  ),
  spec(
    'progress.set',
    'progressSet',
    'host',
    'write',
    object({ lecture, blockId, anchor: string({ default: '' }), scrollRatio: number(0, 1) }, [
      'lecture',
      'blockId',
      'scrollRatio',
    ]),
    resultObject,
    { undoable: true, sideEffects: ['sidecar:progress', 'event:data.progress'] },
  ),
  spec(
    'edit.apply',
    'editApply',
    'host',
    'write',
    object({ lecture, op: editOpSchema }, ['lecture', 'op']),
    resultObject,
    {
      undoable: true,
      sideEffects: ['sidecar:edit-overlay', 'bridge:overlay', 'event:edit.apply'],
      /* ST-44 / D-39 / D-40：op 的形状进注册表后 meta.describe 可展示；结构、条件必填与
       * 目标块语义（存在/唯一/parent 容器）统一由 handler 的 EDIT_OP_SCHEMA 校验裁决。 */
      description: {
        zh: '编辑覆盖层提交一条 op。op 的形状（五种 op 的枚举与嵌套键）见 input.properties.op；条件必填与语义由 edit-ops 契约校验：create-block 须 blockId+create（blockId 不重复、parent 为 null 或已存在的容器块），update-block 须 blockId+非空 update（至少一个可更新键），delete-block 须 blockId，convert-type 须 blockId+convert（含 toType），edit-latex 须 blockId+latex（含 latex 且 mathIndex/previous 至少一个）；并校验目标块存在。违反条件/语义回 invalid-entry（目标块不存在回 not-found）并附 issues，均不写盘、不增 revision。',
        en: 'Submit one overlay edit op. The op shape (five-op enum and nested keys) is exposed in input.properties.op; conditional requirements and block semantics are enforced by the edit-ops contract: create-block needs blockId+create (blockId must be new, parent null or an existing container), update-block needs blockId plus a non-empty update (at least one updatable key), delete-block needs blockId, convert-type needs blockId+convert (with toType), edit-latex needs blockId+latex (latex plus at least one of mathIndex/previous); target blocks must exist. Violations answer invalid-entry (missing target blocks answer not-found) with issues and write nothing (no revision bump, no ops).',
      },
    },
  ),
  spec(
    'edit.undo',
    'editUndo',
    'host',
    'write',
    object({ lecture, direction: { enum: ['undo', 'redo'], default: 'undo' }, steps: integer(1, 64, { default: 1 }) }, [
      'lecture',
    ]),
    resultObject,
    { idempotent: false, undoable: false, sideEffects: ['sidecar:edit-overlay', 'bridge:overlay', 'event:edit.undo'] },
  ),
  spec(
    'edit.list',
    'editList',
    'host',
    'read',
    object({ lecture, include: array({ enum: ['ops', 'stacks', 'preview'] }, { default: ['ops', 'stacks'] }) }),
    resultObject,
  ),
  spec(
    'drag.apply',
    'dragApply',
    'host',
    'write',
    object(
      {
        lecture,
        moves: array(
          object({ blockId, parent: { type: ['string', 'null'] }, order: integer(0) }, ['blockId', 'parent', 'order']),
          { minItems: 1 },
        ),
      },
      ['lecture', 'moves'],
    ),
    resultObject,
    { undoable: true, sideEffects: ['sidecar:drag-overlay', 'bridge:overlay', 'event:drag.apply'] },
  ),
  spec('drag.list', 'dragList', 'host', 'read', object({ lecture }), resultObject),
  spec(
    'export.run',
    'exportRun',
    'host',
    'danger',
    object(
      {
        lecture,
        include: array({ enum: ['edit-overlay', 'drag-overlay'] }, { minItems: 1 }),
        target: string(),
        rebuildMath: boolean({ default: true }),
        acknowledge: boolean({ default: false }),
      },
      ['lecture', 'include'],
    ),
    resultObject,
    { idempotent: 'natural', undoable: false, sideEffects: ['fs:out/export', 'event:export.run'] },
  ),
  spec(
    'export.print',
    'exportPrint',
    'client',
    'write',
    object({ scope: { enum: ['lecture', 'digest'], default: 'lecture' }, lecture }, []),
    resultObject,
    { sideEffects: ['ui:print', 'bridge:beforeprint'] },
  ),
  spec(
    'quiz.draw',
    'quizDraw',
    'host',
    'read',
    object(
      {
        count: integer(1, 50, { default: 5 }),
        source: { enum: ['wrongbook', 'examples', 'mixed'], default: 'mixed' },
        lecture,
        difficulty,
        excludeMastered: boolean({ default: true }),
        seed: integer(0),
      },
      [],
    ),
    resultObject,
    {
      idempotent: 'key',
      sideEffects: ['event:quiz.draw'],
      /* ST-57 3b（D59）：会话不落 sidecar（去掉 sidecar:quiz），只存在宿主进程内存。 */
      description: {
        zh: '自测抽题：按 source（wrongbook/examples/mixed）、lecture、difficulty 取候选，excludeMastered（默认 true）排除已掌握错题及其对应例题块；count 1..50（默认 5），seed 做确定性洗牌（同 seed 同题同序），生成 qz-<13位毫秒>-<3位序号> 会话。items 只带 blockId/lecture/label/difficulty/source。会话只存在宿主进程内存，重启后清空（历史一并清空）；错题由 quiz.submit 自动收集落 wrongbook。',
        en: 'Draw a quiz: candidates come from source (wrongbook/examples/mixed), lecture and difficulty; excludeMastered (true by default) drops mastered wrongbook entries and their example blocks; count is 1..50 (5 by default) and seed makes the shuffle deterministic. Creates a session qz-<13-digit ms>-<3-digit seq>; items carry blockId/lecture/label/difficulty/source. Sessions live only in host process memory and are lost on restart (history too); wrong answers are auto-collected into wrongbook by quiz.submit.',
      },
    },
  ),
  spec(
    'quiz.submit',
    'quizSubmit',
    'host',
    'write',
    object(
      {
        sessionId: string({ minLength: 1 }),
        answers: array(object({ blockId, result: { enum: ['correct', 'wrong'] } }, ['blockId', 'result']), {
          minItems: 1,
        }),
        autoCollect: boolean({ default: true }),
      },
      ['sessionId', 'answers'],
    ),
    resultObject,
    {
      undoable: true,
      sideEffects: ['sidecar:wrongbook', 'event:quiz.submit'],
      /* ST-57 3b（D59）：交卷会话在进程内存，不写 sidecar:quiz；错题自动收集落 wrongbook。 */
      description: {
        zh: '自测交卷：按 sessionId 取内存会话（不存在回 not-found）；answers 按 blockId 与会话题目匹配计分（不属于会话的答案计入 ignored）。autoCollect（默认 true）把错题按 wrongbook.add 形态批量写入 wrongbook（同 id 已存在跳过），返回 collected 与 revision（无写入则无 revision）。每次交卷把一条摘要（at/sessionId/lecture/total/correct/wrong/collected）推入进程内历史，重启后历史清空。',
        en: 'Submit a quiz: load the in-memory session by sessionId (not-found when absent); answers are matched to session items by blockId (answers outside the session count as ignored). autoCollect (true by default) batch-writes wrong answers into wrongbook in the wrongbook.add shape, skipping existing ids, and returns collected plus revision (no revision when nothing was written). Each submit pushes a summary (at/sessionId/lecture/total/correct/wrong/collected) into in-process history, which is cleared on restart.',
      },
    },
  ),
  spec(
    'quiz.history',
    'quizHistory',
    'host',
    'read',
    object({
      lecture,
      since: string({ format: 'date-time' }),
      offset: integer(0),
      limit: integer(1, 500, { default: 100 }),
    }),
    pageOutput,
    {
      /* ST-57 3b（D59）：历史只在进程内存，不落 sidecar（sideEffects 保持空）。 */
      description: {
        zh: '自测历史：从宿主进程内存的历史分页读取（since 起点、lecture 过滤、offset/limit 默认 100，按时间倒序），返回 items/total/offset/limit/truncated。历史只存在进程内存，重启后清空，不落 sidecar。',
        en: 'Quiz history: paginate the in-process history (since, lecture filter, offset/limit with 100 default, newest first) and return items/total/offset/limit/truncated. History lives only in process memory, is cleared on restart and never written to a sidecar.',
      },
    },
  ),
  spec(
    'stats.overview',
    'statsOverview',
    'host',
    'read',
    object(
      {
        lecture,
        chapter: string({
          description: '章 id（如 ch1）；与 lecture 同时给出时取交集；未知章返回空/零统计（不会退化为全量）。',
        }),
        include: array({ enum: ['counts', 'mastery', 'coverage', 'review', 'activity'] }),
        days: integer(1, 90, { default: 7 }),
      },
      [],
    ),
    resultObject,
    {
      /* ST-49（W19）：口径写进 description——尤其 lecturesRead 是「读完」不是「有进度」，
       * 以及 review/activity 的数据来源。ST-57 3d（D61）：tags.total 改为 tags sidecar 的真实
       * 条目数（tags 面已落地），不再置空、不再附 reason。 */
      description: {
        zh: '学习统计总览：计数、掌握率、覆盖度、复习排期与近期活动。lecture/chapter 是作用域过滤：两者同时给出时取交集并应用到全部计数、mastery/coverage/review/activity；未知 lecture/chapter 返回空/零统计而非全量；不传过滤时口径与旧版一致。coverage.lecturesRead 口径＝scrollRatio ≥ 0.99 的「读完」讲数，不是「有进度」的讲数；lecturesTotal 是过滤后讲次集合大小。review.dueNext 取 days 天窗口内到期（含逾期）的未掌握条目（最多 20 条，dueNextTotal 是全量），stageHistogram 按复习阶段计数。activity 取 timeline 的 days 天窗口事件（最多 20 条，按时间倒序）。counts.tags.total 是作用域内 tags sidecar 的真实标签条目数（至少一个 target 落在作用域讲次；五条标签 handler 已落地）；counts.bookmarks.total 同样按讲次作用域过滤。',
        en: 'Study overview: counts, mastery, coverage, review schedule and recent activity. lecture/chapter scope every count and mastery/coverage/review/activity (intersection when both are given); an unknown lecture/chapter yields empty/zero stats, never the unfiltered totals; omitting both keeps the previous all-data semantics. coverage.lecturesRead counts lectures read to the end (scrollRatio >= 0.99), not lectures with any progress; lecturesTotal is the size of the filtered lecture set. review.dueNext lists unmastered entries due within the days window (overdue included, at most 20; dueNextTotal is the full count) and stageHistogram counts entries by review stage. activity reads timeline events within the days window (at most 20, newest first). counts.tags.total is the real tags-sidecar entry count in scope (a tag counts when at least one target lecture is in scope; the five tag handlers are implemented); counts.bookmarks.total is scoped the same way.',
      },
    },
  ),
  spec(
    'math.get',
    'mathGet',
    'host',
    'read',
    object({ lecture, blockId, mathIndex: integer(0) }, ['lecture', 'blockId']),
    resultObject,
    {
      errors: ['bad-request', 'not-found'],
      /* ST-48（W19）：本版内容结构里没有独立的 math 内容片（k:'math'）。公式以 $...$ 嵌在
       * html/bodyHtml；空取数时 handler 回 note 说明口径与替代取法，不裸回空数组误导模型。 */
      description: {
        zh: '取某块里指定序号的公式 LaTeX。本版内容没有独立 math 内容片：handler 只扫 content[].html 的 $...$ 片段，公式多内嵌在 html/bodyHtml 里。空取数时回 math:[] 并附 note（口径说明＋改用 content.block 读 bodyHtml）；mathIndex 越界仍回 not-found。',
        en: 'Read the LaTeX of one formula in a block. This content version has no standalone math parts: the handler scans $...$ fragments in content[].html only, while formulas mostly live inline in html/bodyHtml. An empty result answers math:[] with a note (explanation plus the content.block fallback); an out-of-range mathIndex still answers not-found.',
      },
    },
  ),
  spec(
    'math.copy',
    'mathCopy',
    'client',
    'write',
    object({ lecture, blockId, mathIndex: integer(0) }, ['lecture', 'blockId', 'mathIndex']),
    resultObject,
    {
      sideEffects: ['clipboard:write', 'ui:copyFeedback'],
      /* TK-8（D7-#7）：面板侧尚未接 handler，meta.describe 是模型侧唯一可见面，在此按 action
       * 级标注未实现，面板接 handler 后改回。
       * ST-59（W22）：工具通道已移除——22 组工具面没有 math.copy 的 action，声明 tool 通道只会
       * 让 meta.catalog 的通道筛选把一条工具面根本到不了的操作算进「声明 tool 通道」。rpc 保留
       * （面板侧仍按 RPC 形状派发），意图代理路径不变。 */
      channels: ['rpc'],
      description: {
        zh: 'math copy：action=copy 尚未实现（面板接 handler 后改回；当前经意图队列，面板未接时回 client-unavailable）',
        en: 'math copy: action=copy is not implemented yet (switch back once the panel handler lands; currently proxied through the intent queue and returns client-unavailable without a panel handler)',
      },
    },
  ),
  spec(
    'math.zoom',
    'mathZoom',
    'client',
    'write',
    object({ lecture, blockId, mathIndex: integer(0), scale: number(1, 4, { default: 2 }) }, [
      'lecture',
      'blockId',
      'mathIndex',
    ]),
    resultObject,
    {
      sideEffects: ['ui:modal'],
      /* ST-59（W22）：与 math.copy 同口径——工具面没有对应 action，去掉未编组的 tool 通道声明，
       * 只留 rpc（面板侧仍按 RPC 形状派发）。 */
      channels: ['rpc'],
      description: {
        zh: 'math zoom：action=zoom 尚未实现（面板接 handler 后改回；当前经意图队列，面板未接时回 client-unavailable）',
        en: 'math zoom: action=zoom is not implemented yet (switch back once the panel handler lands; currently proxied through the intent queue and returns client-unavailable without a panel handler)',
      },
    },
  ),
  spec(
    'ai.collect',
    'aiCollect',
    'host',
    'read',
    object(
      {
        include: array({ enum: ['wrongbook', 'marks', 'bookmarks'] }, { minItems: 1 }),
        lecture,
        blockIds: array(string({ minLength: 1 })),
        onlyPending: boolean({ default: false }),
        limit: integer(1, 500, { default: 100 }),
      },
      ['include'],
    ),
    resultObject,
    /* ST-59（W22）：去掉 internal:true。这条操作编在 math_lecture_ai 工具组里、模型可直接调，
     * 再标内部会让 meta.catalog 默认藏起一条工具面可见的操作（internal 只该留给不进工具面的
     * digest.* / intent.* / state.report）。channels 保持 host 三通道原样。 */
  ),

  /* ── ST-57 3d（D61 集成；3b 的 D-122 暂存口径自此撤销）────────────────────
   * wrongbook 批量收判两条写 op 并入主数组尾部：全量注册表 76→82、面板/host RPC 方法表
   * 64→70，channels 加 'tool' 后进 math_lecture_wrongbook 组（22 组不变，opCount 66→72）。
   * 输入面 `expectedRevision`（batchAdd）是可选项，形状见上方 revision 常量：handler 优先
   * 用它，缺省沿用信封的 expectedRevision。两条 handler 由 createPhase3Handlers 映射注册（3b 已落）。 */
  spec(
    'wrongbook.batchAdd',
    'wrongbookBatchAdd',
    'host',
    'write',
    object(
      {
        items: array(
          object({ lecture, blockId, label: string(), difficulty, note: string() }, ['lecture', 'blockId']),
          { minItems: 1, maxItems: 200 },
        ),
        expectedRevision: revision,
      },
      ['items'],
    ),
    object(
      {
        added: integer(0),
        skipped: integer(0),
        entries: array(anyObject),
        revision: integer(0),
      },
      ['added', 'skipped', 'entries', 'revision'],
      { additionalProperties: true },
    ),
    {
      undoable: true,
      channels: ['service', 'rpc', 'tool'],
      sideEffects: ['sidecar:wrongbook', 'event:data.wrongbook'],
      errors: ['bad-request', 'not-found', 'revision-conflict'],
      title: { zh: '批量收错题', en: 'Wrongbook Batch Add' },
      description: {
        zh: '批量收错题：items 1..200，每条按 wrongbook.add 的 id 规则 wb-<lecture>-<blockId> 落库；已存在同 id（含批内重复）跳过并计入 skipped，整批一次写盘、一次 revision，只发一条 data.wrongbook 汇总事件（op=batchAdd）。expectedRevision 可显式带读到的 revision（kind=wrongbook），缺省沿用信封。',
        en: 'Batch-add wrongbook entries: 1..200 items, each stored under the wrongbook.add id rule wb-<lecture>-<blockId>; existing ids (including duplicates inside the batch) are skipped and counted in skipped. The whole batch is one write with one revision and one data.wrongbook summary event (op=batchAdd). expectedRevision may carry the revision read for kind=wrongbook; otherwise the envelope value is used.',
      },
    },
  ),
  spec(
    'wrongbook.batchGrade',
    'wrongbookBatchGrade',
    'host',
    'write',
    object(
      {
        items: array(
          object({ id: string({ minLength: 1 }), result: { enum: ['correct', 'wrong'] } }, ['id', 'result']),
          {
            minItems: 1,
            maxItems: 200,
          },
        ),
      },
      ['items'],
    ),
    object(
      {
        graded: integer(0),
        results: array(anyObject),
        revision: integer(0),
      },
      ['graded', 'results', 'revision'],
      { additionalProperties: true },
    ),
    {
      undoable: true,
      channels: ['service', 'rpc', 'tool'],
      sideEffects: ['sidecar:wrongbook', 'event:data.wrongbook'],
      errors: ['bad-request', 'not-found'],
      title: { zh: '批量判分', en: 'Wrongbook Batch Grade' },
      description: {
        zh: '批量判分：items 1..200，每条 {id,result}；stage/lapse/dueAt 推进与 wrongbook.grade 同一套逻辑（答对 stage+1、到顶置 mastered 并封顶；答错 stage 归零、lapses+1）。任一条 id 不存在 → not-found 且整批不写；成功时整批一次写盘、一次 revision，只发一条 data.wrongbook 汇总事件（op=batchGrade），返回逐条 results（stage/lapses/mastered/dueAt）。',
        en: 'Batch-grade wrongbook entries: 1..200 items of {id,result}; stage/lapse/dueAt advance exactly like wrongbook.grade (a correct answer bumps stage and reaches mastered at the top with the stage capped; a wrong answer resets stage and bumps lapses). A missing id answers not-found and writes nothing; on success the whole batch is one write with one revision and one data.wrongbook summary event (op=batchGrade), returning per-item results (stage/lapses/mastered/dueAt).',
      },
    },
  ),
];

/* ── ST-57 3d（D61 集成）：两条批量收判写 op 已并入 PHASE3_OPERATION_SPECS 尾部 ──────────
 * 3b 的 D-122 暂存口径（独立数组、不并入主数组、channels 只 service+rpc）在本单撤销：
 * 并入后全量注册表 76→82、面板/host RPC 方法表 64→70，channels 加 'tool' 后进
 * math_lecture_wrongbook 组（22 组不变，TOOL_GROUP_STATS.opCount 66→72）。
 * 本常量**保留为派生视图**（按名单从主数组过滤），只供测试与源码定位引用，不再是独立
 * 定义源：要改这两条的形状，改主数组里的条目，不要在这里另写一份。 */
export const ST57_PHASE3_OPERATION_NAMES = Object.freeze(['wrongbook.batchAdd', 'wrongbook.batchGrade']);
export const ST57_PHASE3_OPERATION_SPECS = PHASE3_OPERATION_SPECS.filter((op) =>
  ST57_PHASE3_OPERATION_NAMES.includes(op.name),
);
