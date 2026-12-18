/* TK-197（D160）：host 侧 Agent 工具注册。
 *
 * 挂点（AIAPI A1.1 第 45 行）：apply 内 `ctx.tools.register(definition, options)`。
 * cordis 4.1 的 inject 没有「可选」语义（Inject.resolve 把数组转成 {name:null}，
 * Fiber._refresh 要求每个注入名都有实现，缺一个整条 fiber 停在 INACTIVE），所以把 tools
 * 写进 `export const inject` 会让面板 host 半在没有 tools 服务的宿主里整体不激活、连供数
 * RPC 一起失效。可选注入的运行时正确形态是 `ctx.get('tools')`（cordis 的 ReflectService.get
 * 走 strict=true 取当前活实现），取不到就跳过注册，面板其余能力不受影响。
 *
 * 分工：定义与参数在 src/math/tool-definitions.mjs（22 组单源，跨运行时无 Node 依赖），
 * 本模块只做三件事：把模型参数收窄成该 action 认的键、经 operationBus 派发（caller:'tool'）、
 * 把失败翻译成 ToolArgsError / 普通 Error 交给 tools 管线。
 *
 * 注册时机（ST-39）：宿主启动时 Loader 并发 create 全部 entry，tools 服务自身还要等
 * systemPrompt（dsh-tools/src/index.ts:114）就绪才 ACTIVE；本插件只 inject typertGateway，
 * apply 可能早于 tools 的 ACTIVE 时刻。cordis 的 ReflectService.get 默认 strict=true，
 * provider fiber 未 ACTIVE 时回 undefined（reflect.ts:280-289），所以一次 ctx.get('tools')
 * 取不到就永久跳过是本缺陷的根因。取不到时改用 ctx.inject(['tools'], …) 建一个等待子
 * fiber：服务就绪后再注册；宿主没有 tools 服务时子 fiber 只是 PENDING，面板主 fiber 不受影响。
 */
import {
  TOOL_GROUPS,
  TOOL_OUTPUT_SCHEMA,
  toolParametersFor,
  resolveToolAction,
} from '../vendor/math/tool-definitions.mjs';
import { OperationError } from '../vendor/engine/node/ai-bus.mjs';

/* 单次工具调用的执行预算：与既有工具面的 cooperative timeout 同量级。
 * 面板查询走本地磁盘，5s 足够；意图队列代理的长轮询由操作自身的 waitMs 兜底。 */
const TOOL_TIMEOUT_MS = 30000;

/* 参数收窄：合并工具的参数表是并集，派发前只留该 action 指向的操作真正声明的键，
 * 免得把另一个 action 的键当成本 action 的入参（会被 operation.input 的
 * additionalProperties:false 判成 bad-request）。成员参数与工具面 action 撞名时
 * 在工具面改名为 <域>Action，这里按同一规则映射回去。 */
function memberKeyOf(opName, key) {
  if (key !== 'action') return key;
  return `${opName.split('.')[0]}Action`;
}

/* 工具面参数别名（ST-42 / W19）：别名键 → 操作参数键。
 * 只在该操作声明了目标键、且没有声明同名参数时才归一（query.blocks / math.get 自己的
 * lecture 原样透传）；显式 wire 参数优先，旧传法不回归。 */
const TOOL_PARAM_ALIASES = { lecture: 'key' };

function paramsForAction(action, args) {
  const params = {};
  for (const key of action.params) {
    const from = memberKeyOf(action.op, key);
    if (args && args[from] !== undefined) params[key] = args[from];
  }
  for (const [alias, target] of Object.entries(TOOL_PARAM_ALIASES)) {
    if (!action.params.includes(target) || action.params.includes(alias)) continue;
    if (params[target] !== undefined) continue;
    if (!args || args[alias] === undefined) continue;
    params[target] = args[alias];
  }
  /* ST-46（W19）：examples 的顶层 lecture/difficulty 归并进 wire 的 filter 自由对象。
   * 显式 filter 里的同名键优先（旧传法不回归）；两个顶层键在 wire 上不存在，不会透传。 */
  if (action.op === 'query.examples') {
    const filter = { ...(params.filter && typeof params.filter === 'object' ? params.filter : {}) };
    for (const key of ['lecture', 'difficulty']) {
      if (filter[key] === undefined && args && args[key] !== undefined) filter[key] = args[key];
    }
    params.filter = filter;
  }
  /* ST-47（W19）：unified 的 offset 只进注册表 input（供 envelope 校验），不在 wire parameters 里；
   * 工具通道走 envelope，这里显式透传给 handler 作续取起点。 */
  if (action.op === 'query.unified' && args && args.offset !== undefined) params.offset = args.offset;
  return params;
}

/* ST-46（W19）：examples 的分页投影。wire 的 listExamples 回全量单份（items 一份、
 * total 为全量条数，tk7 的 total 判据不回归）；工具面按 limit/offset 截断这一页，并给
 * nextOffset 供续取。默认每页 20 条——400 条例题一次回 49.9 KB 是不可用的默认值。
 * ST-55（W22）：投影不再另写 examples/count 两个与 items/本页条数同值的副本（报告 §6.5）；
 * 返回面是 items（本页）＋total（全量）＋offset/limit/truncated/nextOffset。 */
const EXAMPLES_DEFAULT_LIMIT = 20;
const EXAMPLES_MAX_LIMIT = 500;
/* ST-50（W19）：locate 默认回 20 条（修前一次 20–28 行、11.9 KB，且 limit 不生效）。 */
const LOCATE_DEFAULT_LIMIT = 20;

function projectToolData(action, args, data) {
  if (action.op === 'query.locate') {
    const candidates = Array.isArray(data.candidates) ? data.candidates : [];
    const rawLimit = args && Number.isInteger(args.limit) && args.limit > 0 ? args.limit : LOCATE_DEFAULT_LIMIT;
    const page = candidates.slice(0, Math.min(rawLimit, EXAMPLES_MAX_LIMIT));
    /* 单份载荷：candidates + count/total（handler 修后不再有 hits/items 两份副本）。 */
    return {
      ...data,
      candidates: page,
      count: page.length,
      total: candidates.length,
      truncated: page.length < candidates.length,
    };
  }
  if (action.op !== 'query.examples') return data;
  const all = Array.isArray(data.items) ? data.items : [];
  const rawOffset = args && Number.isInteger(args.offset) && args.offset >= 0 ? args.offset : 0;
  const rawLimit = args && Number.isInteger(args.limit) && args.limit > 0 ? args.limit : EXAMPLES_DEFAULT_LIMIT;
  const offset = Math.min(rawOffset, all.length);
  const limit = Math.min(rawLimit, EXAMPLES_MAX_LIMIT);
  const page = all.slice(offset, offset + limit);
  const nextOffset = offset + page.length < all.length ? offset + page.length : null;
  return {
    ...data,
    items: page,
    total: all.length,
    offset,
    limit,
    truncated: nextOffset !== null,
    nextOffset,
  };
}

/* ST-45（W19）：工具管线只把 error.message 交给模型，reason / details.issues / 候选清单会被丢掉。
 * 这里把可纠正信息拼进工具层自己的异常消息（host 侧 OperationError 的分类与消息逐字不动，
 * tk34/tk209 锁定面不受影响）：模型因此能一次看到「缺哪个键、合法值是什么、相近 op 叫什么」。 */
function errorHintOf(reason, details) {
  const parts = [`reason: ${reason}`];
  if (Array.isArray(details.issues) && details.issues.length) parts.push(`issues: ${details.issues.join('; ')}`);
  if (Array.isArray(details.actions) && details.actions.length)
    parts.push(`合法 action: ${details.actions.join(', ')}`);
  if (Array.isArray(details.candidates) && details.candidates.length)
    parts.push(`相近 op: ${details.candidates.join(', ')}`);
  if (Array.isArray(details.domains) && details.domains.length) parts.push(`合法 op 域: ${details.domains.join(', ')}`);
  if (Array.isArray(details.errors) && details.errors.length) parts.push(`细节: ${details.errors.join('; ')}`);
  return parts.join('；');
}

/* 失败翻译：bus 的错误信封 → 可读异常。确认类错误带上动作名，便于模型改参数重试。 */
function toolErrorOf(action, error) {
  const reason = (error && error.reason) || 'internal';
  const message = (error && error.message) || reason;
  const details = (error && error.details) || {};
  const hint = errorHintOf(reason, details);
  if (reason === 'confirmation-required') {
    return new OperationError(
      'confirmation-required',
      `${action.op} requires user confirmation: pass acknowledge:true only after the user approves this destructive action (${message}；${hint})`,
      details,
    );
  }
  return new OperationError(reason, `${message}（${hint}）`, details);
}

/* 一个工具的 execute：按 action 查操作 → 派发 → 返回数据。
 * ST-58（W22）：单 action 组不带 action 参数，resolveToolAction 把「不带 action」解析到
 * 唯一操作；带该 action 名也照旧接受，其余值按未知 action 报错。
 * acknowledge 只从调用方显式参数取（危险动作的确认由用户机制给，工具不代填）。 */
function executeTool(service, group, args) {
  const action = resolveToolAction(group, args && args.action);
  if (!action) {
    const details = { actions: group.actions.map((item) => item.action) };
    return Promise.reject(
      new OperationError(
        'bad-request',
        `unknown action for ${group.name}: ${args && args.action}（reason: bad-request；合法 action: ${details.actions.join(', ')}）`,
        details,
      ),
    );
  }
  const params = paramsForAction(action, args);
  const envelope = {
    v: 1,
    op: action.op,
    params,
    ctx: { caller: 'tool' },
  };
  if (args && args.acknowledge === true) envelope.acknowledge = true;
  if (args && args.dryRun === true) envelope.dryRun = true;
  if (args && args.expectedRevision && typeof args.expectedRevision === 'object') {
    envelope.expectedRevision = args.expectedRevision;
  }
  /* D-35：幂等键双通道转发（params 已随 action.params 带上；envelope 供 bus/diagnostics 读取）。 */
  if (args && typeof args.idempotencyKey === 'string') envelope.idempotencyKey = args.idempotencyKey;
  return service.operationBus.dispatch(envelope).then((result) => {
    if (!result.ok) throw toolErrorOf(action, result.error);
    return projectToolData(action, args, result.data);
  });
}

/* 工具描述：name/description/parameters 来自单源；output 用开放对象（形状随 action 变）。
 * render 把数据序列化成一段 JSON 文本——工具结果进模型上下文，不做视觉投影。 */
export function buildToolDefinitions(service) {
  return TOOL_GROUPS.map((group) => ({
    name: group.name,
    description: group.description,
    parameters: toolParametersFor(group),
    output: {
      schema: { ...TOOL_OUTPUT_SCHEMA },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    timeoutMs: TOOL_TIMEOUT_MS,
    isConcurrencySafe: () => group.riskLevel === 'read',
    execute: (args) => executeTool(service, group, args),
  }));
}

/* 注册全部 22 个工具，返回 disposer 列表（注册 effect 绑在调用方 fiber 上）。
 * 有 ctx.inject 时始终交给等待子 fiber：tools 已 ACTIVE 则下一拍注册，未 ACTIVE 则
 * 等它出现；服务重载时子 fiber 随依赖变化重注册。仅旧 mock/非 cordis 环境退回同步
 * 读取；宿主没有 tools 服务时回空表，面板照旧可用。 */
export function registerMathLectureTools(ctx, service) {
  const tools = typeof ctx.get === 'function' ? ctx.get('tools') : undefined;
  if (typeof ctx.inject === 'function') {
    ctx.inject(['tools'], (scope) => {
      registerAll(scope.tools, service);
    });
    return { registered: [], skipped: tools && typeof tools.register === 'function' ? null : 'tools-pending' };
  }
  if (tools && typeof tools.register === 'function') {
    return { registered: registerAll(tools, service), skipped: null };
  }
  return { registered: [], skipped: 'tools-unavailable' };
}

function registerAll(tools, service) {
  return buildToolDefinitions(service).map((definition) => tools.register(definition));
}
