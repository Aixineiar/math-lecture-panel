/* AIAPI 阶段2操作注册表：仅声明元数据与跨运行时 JSON Schema，不含 Node/浏览器实现。 */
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
const any = {};
const anyObject = object({}, [], { additionalProperties: true });
const lecture = string({ pattern: '^l[0-9]+$' });
const blockId = string({ pattern: BLOCK_ID_PATTERN_SOURCE });
const offset = integer(0, undefined, { default: 0 });
const limit = integer(1, 500, { default: 100 });
const order = { enum: ['asc', 'desc'], default: 'desc' };
const pageOutput = object(
  { items: array(any), total: integer(0), offset: integer(0), limit: integer(0), truncated: boolean() },
  ['items', 'total', 'offset', 'limit', 'truncated'],
  { additionalProperties: true },
);
const resultObject = object({}, [], { additionalProperties: true });
const hostChannels = ['service', 'rpc', 'tool'];
const clientChannels = ['rpc', 'tool'];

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
    channelDefaults: { tool: { limit: 50 } },
    adapt: [],
    ...extra,
  };
}

const queryCommon = { lecture, keyword: string(), offset, limit, order };
const wrongbookFilter = {
  ...queryCommon,
  difficulty: { enum: ['easy', 'medium', 'hard'] },
  mastered: boolean(),
  dueBefore: string({ format: 'date-time' }),
  sortBy: { enum: ['addedAt', 'dueAt', 'lecture', 'stage'], default: 'addedAt' },
};
const marksFilter = {
  ...queryCommon,
  color: { enum: ['green', 'amber'] },
  sortBy: { enum: ['createdAt', 'lecture', 'blockId'], default: 'createdAt' },
};
const bookmarksFilter = { ...queryCommon, sortBy: { enum: ['createdAt', 'lecture'], default: 'createdAt' } };
const progressFilter = {
  lecture,
  minRatio: { type: 'number', minimum: 0, maximum: 1 },
  maxRatio: { type: 'number', minimum: 0, maximum: 1 },
  sortBy: { enum: ['updatedAt', 'scrollRatio', 'lecture'], default: 'updatedAt' },
  order,
  offset,
  limit,
};
const removeKind = { enum: ['marks', 'bookmarks', 'wrongbook', 'tags'] };
const revision = object({ kind: string(), revision: integer(0) }, ['kind', 'revision']);

export const PHASE2_OPERATION_SPECS = [
  spec(
    'query.blocks',
    'queryBlocks',
    'host',
    'read',
    object({
      lecture,
      chapter: string(),
      type: array(
        {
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
        { default: ['card', 'note', 'fbox', 'summary'] },
      ),
      keyword: string(),
      offset,
      limit,
      sortBy: { enum: ['lecture', 'blockId', 'type'], default: 'lecture' },
      order,
    }),
    pageOutput,
  ),
  spec('query.wrongbook', 'queryWrongbook', 'host', 'read', object(wrongbookFilter), pageOutput),
  spec('query.marks', 'queryMarks', 'host', 'read', object(marksFilter), pageOutput),
  spec('query.bookmarks', 'queryBookmarks', 'host', 'read', object(bookmarksFilter), pageOutput),
  spec('query.progress', 'queryProgress', 'host', 'read', object(progressFilter), pageOutput),

  spec(
    'nav.tab',
    'navTab',
    'client',
    'write',
    object(
      {
        action: { enum: ['open', 'activate', 'close'] },
        target: { enum: ['lecture', 'digest'] },
        key: string(),
        view: { enum: ['text', 'digest'], default: 'text' },
      },
      ['action', 'target'],
    ),
    resultObject,
    {
      sideEffects: ['ui:docTabs', 'event:nav.tab'],
      description: {
        zh: '页签管理（open/activate/close 讲次或汇总页签）。close 的回执 openTabs 是从剩余页签同步投影的关闭后列表（不含已关闭页签），activeKey 是关闭后的实际活动页签；活动页签或页签集合发生变化时 changed:true。',
        en: 'Tab management (open/activate/close lecture or digest tabs). The close reply projects openTabs synchronously from the remaining tabs (excluding the closed one); activeKey is the effective active tab afterwards, and changed is true whenever the active tab or the tab set changed.',
      },
    },
  ),
  spec(
    'nav.jump',
    'navJump',
    'client',
    'write',
    object(
      {
        lecture,
        blockId,
        anchor: string(),
        ratio: { type: 'number', minimum: 0, maximum: 1 },
        behavior: { enum: ['smooth', 'auto'], default: 'auto' },
        highlight: boolean({ default: true }),
      },
      ['lecture'],
      { anyOf: [{ required: ['blockId'] }, { required: ['anchor'] }, { required: ['ratio'] }] },
    ),
    resultObject,
    {
      sideEffects: ['bridge:jump', 'event:nav.jump'],
      description: {
        zh: '跳转到指定讲次。目标优先级固定为 blockId > anchor > ratio，同时给多个时只采用最高优先级的一个。found:true 仅表示动作已确认生效（blockId/anchor 以桥回执成功为准；ratio 仅在桥回报 applied===true 时成立）；新开、隐藏或尚未就绪的页签先排队、就绪后执行，当次返回 found:false,pending:true,tabOpened 等（不算失败）；已就绪活动页签定位失败即时返回 found:false,pending:false。回执建议字段 found/pending/applied?/tabOpened/blockId/lecture；behavior（smooth/auto）保留。',
        en: 'Jump within a lecture. Target precedence is fixed: blockId > anchor > ratio; when several are given only the highest-priority one is used. found:true means the action was confirmed to take effect (bridge success for blockId/anchor; ratio only when the bridge reports applied===true). New, hidden or not-yet-ready tabs queue the action and run it once ready, answering found:false,pending:true,tabOpened,... for that call (not a failure); a ready active tab that cannot resolve fails immediately with found:false,pending:false. Reply fields found/pending/applied?/tabOpened/blockId/lecture; behavior (smooth/auto) is preserved.',
      },
    },
  ),
  spec(
    'nav.sideView',
    'navSideView',
    'client',
    'write',
    object(
      {
        view: {
          /* UX-7 + W5 接口面：侧栏搜索视图已删；fulltext/stats 在 handler 回 capability-unsupported，
           * 枚举只保留实际可用的 5 个侧栏视图与 2 个页签映射值，避免工具面留死入口。 */
          enum: ['toc', 'bookmarks', 'marks', 'progress', 'recognition', 'examples', 'wrongbook'],
        },
        level: { enum: ['book', 'lecture'] },
        tab: { enum: ['toc', 'examples', 'wrongbook'] },
      },
      ['view'],
    ),
    resultObject,
    {
      sideEffects: ['ui:sideView', 'event:nav.view'],
      description: {
        zh: '切换侧栏视图：toc/bookmarks/marks/progress/recognition 为五个侧栏视图；examples/wrongbook 实际切到对应页签（总目录/例题/错题）。fulltext/stats 已从枚举移除，不再作为合法值。',
        en: 'Switch the sidebar view: toc/bookmarks/marks/progress/recognition are the five sidebar views; examples/wrongbook switch to the matching tab. fulltext/stats are no longer accepted enum values.',
      },
    },
  ),
  spec(
    'nav.find',
    'navFind',
    'client',
    'write',
    object(
      {
        text: string(),
        lecture,
        caseSensitive: boolean({ default: false }),
        limit: integer(1, 200, { default: 200 }),
        goto: { enum: ['first', 'next', 'prev'], default: 'first' },
      },
      ['text'],
    ),
    resultObject,
    { sideEffects: ['bridge:search', 'event:nav.find'] },
  ),
  spec(
    'nav.select',
    'navSelect',
    'client',
    'write',
    object(
      {
        lecture,
        blockId,
        quote: string({ minLength: 1 }),
        prefix: string({ maxLength: 32, default: '' }),
        suffix: string({ maxLength: 32, default: '' }),
      },
      ['lecture', 'blockId', 'quote'],
    ),
    resultObject,
    { sideEffects: ['bridge:select', 'event:nav.select'] },
  ),

  spec(
    'state.current',
    'stateCurrent',
    'host',
    'read',
    object({ maxAgeMs: integer(0, undefined, { default: 60000 }) }),
    resultObject,
    {
      errors: ['bad-request', 'client-unavailable'],
      description: {
        zh: '读取最近一次客户端状态上报（无上报回 client-unavailable；stale 按 maxAgeMs 判定）。ui.bars 为四键 {query,tabs,reader,status}，true=显示/展开、false=折叠，与 ui.set bars 的 value 同向；全屏时四键有效状态均为 false；bars 改变后客户端即时上报，不等心跳。',
        en: 'Read the latest client state report (client-unavailable when none; stale is judged by maxAgeMs). ui.bars is the four-key {query,tabs,reader,status} object where true=visible/expanded and false=collapsed, matching ui.set bars values; under fullscreen all four effective values are false; bars changes are reported immediately without waiting for the heartbeat.',
      },
    },
  ),
  spec(
    'state.snapshot',
    'stateSnapshot',
    'host',
    'read',
    object({
      include: array(
        { enum: ['wrongbook', 'examples', 'marks', 'bookmarks', 'tags', 'progress', 'catalog'] },
        { default: ['wrongbook', 'examples', 'marks', 'bookmarks', 'tags', 'progress', 'catalog'] },
      ),
      dueLimit: integer(1, 30, { default: 10 }),
    }),
    resultObject,
  ),
  spec(
    'state.report',
    'stateReport',
    'host',
    'write',
    object(
      {
        at: string({ format: 'date-time' }),
        activeTab: any,
        openTabs: array(any),
        viewport: object(
          { scrollRatio: { type: 'number', minimum: 0, maximum: 1 }, visibleBlocks: array(any), selection: any },
          ['scrollRatio', 'visibleBlocks', 'selection'],
        ),
        ui: object({}, [], {
          additionalProperties: true,
          description:
            '界面状态。ui.bars 为四键 {query,tabs,reader,status} 的展开标记：true=显示/展开、false=折叠，与 ui.set bars 的 value 同向；全屏时四键有效状态均为 false；bars 改变须即时上报，不等心跳。',
        }),
      },
      ['at', 'activeTab', 'openTabs', 'viewport', 'ui'],
    ),
    resultObject,
    {
      internal: true,
      channels: ['rpc'],
      sideEffects: ['host:stateCache'],
      description: {
        zh: '客户端状态上报（仅 rpc）：保存最近一次 activeTab/openTabs/viewport/ui 快照供 state.current 读取。ui.bars 语义为展开（true=显示、false=折叠），与 ui.set bars 的 value 同向；全屏时四键有效值均为 false；bars 改变后即时上报，不等心跳。',
        en: 'Client state report (rpc only): stores the latest activeTab/openTabs/viewport/ui snapshot for state.current. ui.bars uses the expanded meaning (true=shown, false=collapsed), matching ui.set bars values; under fullscreen all four effective values are false; bars changes are reported immediately without waiting for the heartbeat.',
      },
    },
  ),
  spec(
    'ui.set',
    'uiSet',
    'client',
    'write',
    object(
      {
        key: { enum: ['pack', 'theme', 'fullscreen', 'sidebar', 'bars', 'tocExamples', 'editMode', 'panelFocus'] },
        value: any,
      },
      ['key', 'value'],
    ),
    resultObject,
    {
      sideEffects: ['ui:setting', 'event:ui.set'],
      description: {
        zh: '界面开关。key=bars 时 value 必须是四键齐全对象 {query:boolean,tabs:boolean,reader:boolean,status:boolean}：true=显示/展开、false=折叠，与 state.current.ui.bars 同向；applied 仅在真实状态改变时为 true（同值再次设置回 applied:false）；全屏时四键有效状态均按 false 处理，尝试修改 bars 返回 applied:false（可带 blocked）且不改存储、不写 LS，退出全屏恢复个人设置。其他 key（pack=lecture-paper|host、theme=light|dark、fullscreen、sidebar、tocExamples）同值也为 applied:false；editMode/panelFocus 回 capability-unsupported，非法 pack/theme 回 bad-request。',
        en: 'UI switch. For key=bars, value must be the complete four-key object {query:boolean,tabs:boolean,reader:boolean,status:boolean}: true=visible/expanded, false=collapsed, matching state.current.ui.bars; applied is true only when state really changed (setting the same value answers applied:false). Under fullscreen all four effective values are false; attempts to change bars answer applied:false (optionally with blocked) without writing storage or LS, and personal settings return after leaving fullscreen. Other keys (pack=lecture-paper|host, theme=light|dark, fullscreen, sidebar, tocExamples) also answer applied:false on no-op; editMode/panelFocus answer capability-unsupported; invalid pack/theme answer bad-request.',
      },
    },
  ),
  spec(
    'ui.toast',
    'uiToast',
    'client',
    'write',
    object(
      {
        text: string({ maxLength: 200 }),
        tone: { enum: ['success', 'info', 'error'], default: 'info' },
        sticky: boolean({
          default: false,
          description: 'true=常驻直到用户关闭；error 或带 action 同样常驻（由客户端自绘栈承接）',
        }),
        action: object({ label: string(), op: { const: 'data.undo' }, params: anyObject }, ['label', 'op', 'params']),
      },
      ['text'],
    ),
    resultObject,
    {
      description: {
        zh: '弹出一条面板提示。tone=error、显式 sticky:true 或带 action 的 toast 由面板自绘栈常驻，直到用户手动关闭或执行 action；普通 success/info 且无 sticky/action 可走宿主短时提示。sticky 语义为常驻直到关闭（不是延长延时）。回执保留 shown/toastId，并增加 persistent:boolean 表示是否常驻。',
        en: 'Show a panel toast. tone=error, explicit sticky:true or a toast with action stays in the panel-drawn stack until the user closes it or runs the action; plain success/info without sticky/action may use the short-lived host toast. sticky means persistent until dismissed (not an extended timeout). The reply keeps shown/toastId and adds persistent:boolean.',
      },
    },
  ),

  spec(
    'data.remove',
    'dataRemove',
    'host',
    'danger',
    object(
      {
        kind: removeKind,
        ids: array(string({ minLength: 1 }), { minItems: 1, maxItems: 200 }),
        acknowledge: boolean({ default: false }),
      },
      ['kind', 'ids'],
    ),
    resultObject,
    {
      undoable: true,
      sideEffects: ['sidecar:<kind>', 'event:data.<kind>'],
      description: {
        zh: '按 id 删除一个或多个 sidecar 条目（1..200 个；危险操作：须带 acknowledge:true，由用户确认后才执行；无 ack 回 confirmation-required 且零写入，检查早于存在性）。被删条目压入撤销栈，可用 data.undo 恢复。',
        en: 'Delete one or more sidecar entries by id (1..200; destructive: requires acknowledge:true after user confirmation; without it answers confirmation-required and writes nothing, before any existence check). Removed entries are pushed to the undo stack and can be restored with data.undo.',
      },
    },
  ),
  spec(
    'data.removeWhere',
    'dataRemoveWhere',
    'host',
    'danger',
    object(
      {
        kind: removeKind,
        filter: {
          ...anyObject,
          description:
            '按 kind 白名单的过滤对象：marks 支持 lecture/color/keyword；bookmarks 支持 lecture/keyword；wrongbook 支持 lecture/difficulty/mastered/dueBefore/keyword；tags 支持 lecture/name/keyword。未知键、空对象、空或纯空白 keyword 均回 bad-request 且零写入。',
        },
        dryRun: boolean({ default: false }),
        acknowledge: boolean({ default: false }),
      },
      ['kind', 'filter'],
    ),
    resultObject,
    {
      undoable: true,
      sideEffects: ['sidecar:<kind>', 'event:data.<kind>'],
      description: {
        zh: '按筛选批量删除（危险操作：须带 acknowledge:true 且 filter 非空、只含该 kind 白名单键；dryRun 仅回 matched/ids 不写盘）。未知键、空对象、空或纯空白 keyword 一律 bad-request 且零写入；成功删除的条目压入撤销栈，可用 data.undo 恢复。',
        en: 'Bulk delete by filter (destructive: requires acknowledge:true and a non-empty filter using only that kind whitelist; dryRun only reports matched/ids without writing). Unknown keys, an empty object, or an empty/whitespace-only keyword answer bad-request with no write; removed entries go on the undo stack for data.undo.',
      },
    },
  ),
  spec(
    'data.undo',
    'dataUndo',
    'host',
    'write',
    object(
      {
        kind: { enum: ['marks', 'bookmarks', 'wrongbook', 'tags', 'progress', 'drag-overlay', 'collections'] },
        steps: integer(1, 64, { default: 1 }),
      },
      ['kind'],
    ),
    resultObject,
    {
      idempotent: false,
      description: {
        zh: '撤销该 kind 最近 steps 个写动作（按逆序逐条回滚）：支持 restore（恢复删除）、remove（撤销新增）、snapshot（回写修改前快照，含标记/书签/错题/标签合并）、progress-snapshot 与 drag-snapshot（恢复上一版或删除原无记录）、collections 的新增与删除。栈空回 not-found；不可执行动作自动跳过并清理，不堵塞可撤销动作。',
        en: 'Undo the latest steps write actions of one kind, newest first: restore (restore deletions), remove (undo additions), snapshot (write back pre-change snapshots for marks/bookmarks/wrongbook/tags), progress-snapshot and drag-snapshot (restore the previous version or delete when none existed), and collections save/remove. An empty stack answers not-found; unsupported actions are skipped and cleaned instead of blocking valid ones.',
      },
    },
  ),
  /* ST-11 修后口径：下面的 `params: anyObject` 只是注册表装配前的字面量形态；
   * applyBatchStepKindSchema（本文件末尾）在装配完成后把 step.params.kind 收紧到注册表声明集
   * （9 值），schema 层原生拒绝未声明 kind，拒绝消息由 operation.validationMessage 生成、
   * 与 D-28 预检口径逐字一致。D-28 预检保留为纵深防御，负责「全局合法但不在该 step.op 枚举内」
   * 的跨 op 误用分类；tk210 锁其独立贡献不变。 */
  spec(
    'data.batch',
    'dataBatch',
    'host',
    'write',
    object(
      {
        steps: array(object({ op: string(), params: anyObject, expectedRevision: revision }, ['op', 'params']), {
          minItems: 1,
          maxItems: 100,
        }),
        stopOnError: boolean({ default: true }),
        idempotencyKey: string({
          minLength: 1,
          description:
            '幂等键：同键且规范参数相同（忽略本键与 acknowledge）在 10 分钟 / 256 条进程内缓存内只执行一次，重放首次成功结果并在 diagnostics.replayed 标记 true；同键不同参数回 idempotency-key-conflict；失败结果不缓存；缓存不落盘，进程重启失效。',
        }),
        acknowledge: boolean({ default: false }),
      },
      ['steps'],
    ),
    resultObject,
    {
      idempotent: 'key',
      undoable: true,
      /* ST-52（W19）：中途失败仍 ok:true（失败在 results 里），故回报 committed/skipped/failed
       * 与「已提交 N 步、跳过 M 步」摘要；stopOnError 跳过的步不进 results。 */
      description: {
        zh: '多步提交（同一 kind 的删除类步骤走原子路径；其余逐步派发）。任一步为 data.remove 或 data.removeWhere 时，整批须带 acknowledge:true（或每个步骤各自带 acknowledge:true），否则在 kind 预检/派发/原子写前回 confirmation-required 且零写入。返回 results（逐步结果）、committedKinds、atomic、partial（最终计数口径：有成功且有失败或跳过才为 true），并附 committed/skipped/failed 计数与「已提交 N 步、跳过 M 步」摘要。stopOnError 为 true 时，跳到失败步即停，后续步骤不进 results。idempotencyKey 仅作用于顶层批量：10 分钟 / 256 条进程内缓存内，同键同规范参数（忽略 idempotencyKey 与 acknowledge）重放首次成功结果并置 diagnostics.replayed=true，不重复执行；同键不同参数回 idempotency-key-conflict；失败不缓存；不落盘、进程重启失效。',
        en: 'Multi-step submit (removal steps over one kind use the atomic path; other steps dispatch one by one). If any step is data.remove or data.removeWhere, the batch requires acknowledge:true (top-level or on every step), otherwise confirmation-required with no kind precheck, dispatch or atomic write. Returns results, committedKinds, atomic and partial (computed from final counts: true only when some steps succeeded and some failed or were skipped), plus committed/skipped/failed counts and a "committed N, skipped M" summary. With stopOnError the loop stops at the failing step; later steps are not dispatched and do not appear in results. idempotencyKey applies to the top-level batch only: within an in-process cache of 10 minutes / 256 entries, the same key with canonically equal params (ignoring idempotencyKey and acknowledge) replays the first successful result with diagnostics.replayed=true without re-executing; the same key with different params answers idempotency-key-conflict; failures are not cached; the cache is memory-only and lost on restart.',
      },
    },
  ),

  spec(
    'meta.catalog',
    'metaCatalog',
    'host',
    'read',
    object({
      domain: string(),
      channel: { enum: ['service', 'rpc', 'tool'] },
      includeInternal: boolean({ default: false }),
      subject: string({ default: 'math-lecture' }),
    }),
    resultObject,
  ),
  spec(
    'meta.describe',
    'metaDescribe',
    'host',
    'read',
    object({ op: string({ minLength: 1 }), format: { enum: ['json-schema', 'zod-source'], default: 'json-schema' } }, [
      'op',
    ]),
    resultObject,
    {
      errors: ['bad-request', 'op-unknown', 'op-deprecated'],
      /* ST-44（W19）：format=zod-source 本版只把同一份 JSON Schema 串化成字符串，不产出 zod 源码。
       * 如实写进 description，模型不会再把它当作可粘贴的 zod 定义。 */
      description: {
        zh: '取单个操作的完整定义（含 input/output schema 与错误子集）。format=json-schema 回结构化 JSON Schema；format=zod-source 本版只把同一份 JSON Schema 序列化成字符串，不产出可用的 zod 源码。未知 op 回 op-unknown。',
        en: 'Describe one operation (input/output schema and error subset). format=json-schema returns the structured JSON Schema; format=zod-source only stringifies that same JSON Schema in this version, it does not produce zod source. Unknown ops answer op-unknown.',
      },
    },
  ),
  spec(
    'meta.health',
    'metaHealth',
    'host',
    'read',
    object({
      include: array({ enum: ['config', 'index', 'cache', 'bridge', 'subjects', 'intent', 'deferred'] }),
      revealPaths: boolean({ default: false }),
    }),
    resultObject,
  ),
  spec(
    'admin.reindex',
    'adminReindex',
    'host',
    'write',
    object({ scope: { enum: ['examples', 'fulltext', 'all'], default: 'all' }, force: boolean({ default: false }) }),
    resultObject,
    { sideEffects: ['cache:queryIndex', 'event:admin.reindex'] },
  ),
  spec(
    'event.poll',
    'eventPoll',
    'host',
    'read',
    object({
      sinceSeq: integer(0, undefined, { default: 0 }),
      topics: array(string(), { default: ['*'] }),
      waitMs: integer(0, 25000, { default: 0 }),
      limit: integer(1, 200, { default: 50 }),
    }),
    resultObject,
  ),
  spec(
    'intent.poll',
    'intentPoll',
    'host',
    'read',
    object({
      sinceSeq: integer(0, undefined, { default: 0 }),
      waitMs: integer(0, 25000, { default: 25000 }),
      limit: integer(1, 32, { default: 32 }),
    }),
    resultObject,
    { internal: true, channels: ['rpc'] },
  ),
  spec(
    'intent.ack',
    'intentAck',
    'host',
    'write',
    object({ seq: integer(1), result: anyObject }, ['seq', 'result']),
    resultObject,
    { internal: true, channels: ['rpc'], sideEffects: ['host:intentQueue'] },
  ),

  /* ── ST-57 3d（D61 集成；3a 的 D-122 暂存口径自此撤销）───────────────────
   * 内容分段 / 例题解析 / 章目录 / 复习到期四条 host 读操作并入主数组**尾部**：
   * 并入后全量注册表 76→82、panelRemoteMethods 与 HOST_RPC_PROJECTION_NAMES 64→70，
   * 六条新 op 的 channels 加 'tool'（保留 service+rpc）后进工具分组（22 组不变，
   * TOOL_GROUP_STATS.opCount 66→72）。handler 由 createPhase2Handlers 映射注册（3a 已落）。 */
  spec(
    'content.segment',
    'contentSegment',
    'host',
    'read',
    object({ lecture, fromBlock: blockId, count: integer(1, 100, { default: 20 }) }),
    object(
      {
        lecture: string(),
        fromBlock: { type: ['string', 'null'] },
        count: integer(0),
        total: integer(0),
        items: array(anyObject),
        truncated: boolean(),
      },
      ['lecture', 'fromBlock', 'count', 'total', 'items', 'truncated'],
      { additionalProperties: true },
    ),
    {
      errors: ['bad-request', 'not-found'],
      channels: ['service', 'rpc', 'tool'],
      title: { zh: '内容分段', en: 'Content Segment' },
      description: {
        zh: '按块分段读一讲正文：从 fromBlock（缺省第一块）起取 count 块（默认 20，1..100）。items 每项只带渲染必需字段（id/type/label/title/parent/order/bodyHtml/content），避免整讲体积；返回 total（全讲块数）与 truncated（后面还有块）。fromBlock 不存在或整讲无内容回 not-found。',
        en: 'Read one lecture in block segments: start at fromBlock (first block by default) and take count blocks (20 by default, 1..100). Items carry only render fields (id/type/label/title/parent/order/bodyHtml/content) to avoid the whole-lecture payload; total is the full block count and truncated says more blocks follow. A missing fromBlock or a lecture without content answers not-found.',
      },
    },
  ),
  spec(
    'content.example',
    'contentExample',
    'host',
    'read',
    object({ lecture, blockId, withAnswer: boolean({ default: true }) }, ['lecture', 'blockId']),
    object({ block: anyObject, answerHtml: string() }, ['block', 'answerHtml'], { additionalProperties: true }),
    {
      errors: ['bad-request', 'not-found'],
      channels: ['service', 'rpc', 'tool'],
      title: { zh: '例题解析', en: 'Example Answer' },
      description: {
        zh: '读一条例题块：返回 block 与 answerHtml（从 bodyHtml 的 <details class="answer">…</details> 内抽取，没有 details 时回空串）。withAnswer:false 时返回去掉答案 details 的题干，answerHtml 为空串。块不存在或不是 example 回 not-found。',
        en: 'Read one example block: returns block plus answerHtml extracted from the <details class="answer">…</details> inside bodyHtml (empty string when absent). With withAnswer:false the block is returned with answer details stripped and answerHtml is empty. A missing block or a non-example block answers not-found.',
      },
    },
  ),
  spec(
    'catalog.chapter',
    'catalogChapter',
    'host',
    'read',
    object({ id: string({ minLength: 1 }) }, ['id']),
    object(
      {
        chapter: object({ id: string(), title: string() }, ['id', 'title']),
        lectures: array(anyObject),
        total: integer(0),
      },
      ['chapter', 'lectures', 'total'],
      { additionalProperties: true },
    ),
    {
      errors: ['bad-request', 'not-found'],
      channels: ['service', 'rpc', 'tool'],
      title: { zh: '章目录', en: 'Chapter Catalog' },
      description: {
        zh: '读一章目录：返回 chapter（id/title）、本章 lectures（key/number/title/exampleCount）与 total。章 id 不存在回 not-found。',
        en: 'Read one chapter: returns chapter (id/title), its lectures (key/number/title/exampleCount) and total. An unknown chapter id answers not-found.',
      },
    },
  ),
  spec(
    'wrongbook.due',
    'wrongbookDue',
    'host',
    'read',
    object({ within: integer(1, 365, { default: 7 }), includeMastered: boolean({ default: false }) }),
    object({ items: array(anyObject), total: integer(0), within: integer(1) }, ['items', 'total', 'within'], {
      additionalProperties: true,
    }),
    {
      errors: ['bad-request'],
      channels: ['service', 'rpc', 'tool'],
      title: { zh: '复习到期', en: 'Due Reviews' },
      description: {
        zh: '读复习队列：默认只取未掌握；within（天数，默认 7，1..365）取 dueAt 不晚于 now+within 天（含逾期）；includeMastered:true 时并入已掌握。items 按 dueAt 升序、同一时刻按 id 排序，每项带 id/lecture/blockId/label/difficulty/stage/mastered/dueAt/addedAt。',
        en: 'Read the review queue: unmastered entries by default; within (days, 7 by default, 1..365) keeps dueAt no later than now+within (overdue included); includeMastered:true also returns mastered entries. Items sort by dueAt then id, each carrying id/lecture/blockId/label/difficulty/stage/mastered/dueAt/addedAt.',
      },
    },
  ),
];

/* ── ST-57 3d（D61 集成）：四条读操作已并入 PHASE2_OPERATION_SPECS 尾部 ──────────────
 * 3a 的 D-122 暂存口径（独立常量、不并入主数组、channels 只 service+rpc）在本单撤销：
 * 四条 op 进主数组后全量注册表 76→82、panelRemoteMethods 与 HOST_RPC_PROJECTION_NAMES
 * 64→70，channels 加 'tool' 后进工具分组（22 组不变，TOOL_GROUP_STATS.opCount 66→72）。
 * 本常量**保留为派生视图**（按名单从主数组过滤），只供测试与源码定位引用，不再是独立
 * 定义源：要改这四条的形状，改主数组里的条目，不要在这里另写一份。 */
export const ST57_READ_OPERATION_NAMES = Object.freeze([
  'content.segment',
  'content.example',
  'catalog.chapter',
  'wrongbook.due',
]);
export const ST57_READ_OPERATION_SPECS = PHASE2_OPERATION_SPECS.filter((op) =>
  ST57_READ_OPERATION_NAMES.includes(op.name),
);

/* ST-11 步骤②（D-31 条件执行）：`data.batch` 的 `step.params` 是 anyObject，注册表外的
 * 未知 kind 绕过 schema 直进 handler。此处把 `step.params.kind` 收紧到**操作注册表声明**
 * 的合法 kind 集：枚举从各操作 input 的 `kind` / `kinds` 枚举单源派生（不另写字面量），
 * schema 拒绝消息由 step① 的 `operation.validationMessage` 生成，与 handler 预检口径
 * 逐字一致（`unknown sidecar kind <k>`）。只拒注册表未声明的 kind；「全局合法但不在该
 * step.op 枚举内」的 kind 仍由 phase2-handlers 的 D-28 预检拦，保住 tk210 预检独立贡献。
 * 需在完整注册表装配完成后调用（phase2 单模块看不到 NX 条目的 `kinds` 枚举）。 */
export function applyBatchStepKindSchema(specs) {
  const declared = new Set();
  const collect = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node.enum)) for (const value of node.enum) if (typeof value === 'string') declared.add(value);
    if (node.items) collect(node.items);
  };
  for (const op of specs) {
    const properties = op && op.input && op.input.properties;
    if (!properties) continue;
    for (const key of ['kind', 'kinds']) collect(properties[key]);
  }
  const allowed = [...declared];
  const batch = specs.find((op) => op && op.name === 'data.batch');
  const steps = batch && batch.input && batch.input.properties && batch.input.properties.steps;
  const params = steps && steps.items && steps.items.properties && steps.items.properties.params;
  if (!params || params.additionalProperties !== true) throw new Error('data.batch step.params schema shape changed');
  steps.items.properties.params = object({ kind: { enum: allowed } }, [], { additionalProperties: true });
  batch.validationMessage = (_issues, paramsValue) => {
    const stepsValue = paramsValue && Array.isArray(paramsValue.steps) ? paramsValue.steps : [];
    for (const step of stepsValue) {
      const kind = step && step.params && typeof step.params === 'object' ? step.params.kind : undefined;
      if (typeof kind === 'string' && !allowed.includes(kind)) return `unknown sidecar kind ${kind}`;
    }
    return undefined;
  };
  return allowed;
}
