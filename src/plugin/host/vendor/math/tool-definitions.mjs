/* TK-197（D160 批准）：Agent 工具面单源 —— 22 个工具分组的定义、描述与参数投影。
 *
 * 权威：21-nx-ops-spec §2.8（新增两组＋query.unified 并入 lookup＋ui.result 并入 ui）与
 * 41-ai-api A3.1（映射规则）/A3.2（20 组基线表）。22 = A3.2 的 20 组 ＋ 尾部追加
 * math_lecture_timeline / math_lecture_collection 两组。ST-57 3d（D61 集成）只在 A3.2 的
 * catalog / content / wrongbook 三组**尾部追加成员**（chapter、segment/example、due/
 * batchAdd/batchGrade 六条新 op），组名、组序与 22 组总数不变。
 *
 * 分工：
 *   - 本模块只产出**模型可见的工具描述**（name/description/parameters），不碰 ctx、不注册；
 *   - host 的 apply 用 `ctx.get('tools')` 取服务后逐条 register（见 index.js registerMathLectureTools）；
 *   - tools/dev/tool-token-count.mjs 读同一份 schema 计首轮提示 token（A3.1 度量口径）。
 * 参数来源：每个 action 指向注册表里的操作名，参数按该操作的 input 取；合并组把成员操作的
 * 顶层参数并成一个参数表（A3.1「同域相关操作合并为一个工具加 action 参数」）。
 */
import { ALL_MATH_LECTURE_OPERATION_SPECS } from './operations.mjs';

/* DSH 工具 schema 的受支持子集（@deepseek-ai/dsh-tools/src/json-schema.ts）：
 * type / oneOf / properties / required / additionalProperties / items / enum / const
 * ＋注解 description / title / default / examples。其余关键字一律不得出现在线上 schema 里，
 * 越界会被 assertSupportedJsonSchema 直接抛错。约束类关键字降级进 description 文本
 * （tool-design.md:12「参数规则放参数的 description 上」）。 */
const SUBSET_KEYS = new Set([
  'type',
  'oneOf',
  'properties',
  'required',
  'additionalProperties',
  'items',
  'enum',
  'const',
  'description',
  'title',
  'default',
  'examples',
]);
const CONSTRAINT_TEXT = [
  ['pattern', (v) => `格式 ${v}`],
  ['minLength', (v) => `长度 ≥ ${v}`],
  ['maxLength', (v) => `长度 ≤ ${v}`],
  ['minimum', (v) => `取值 ≥ ${v}`],
  ['maximum', (v) => `取值 ≤ ${v}`],
  ['minItems', (v) => `至少 ${v} 项`],
  ['maxItems', (v) => `至多 ${v} 项`],
  ['format', (v) => (v === 'date-time' ? 'ISO 8601 时间（如 2026-12-02T15:00:00.000Z）' : `格式 ${v}`)],
];
const TYPE_NAMES = new Set(['object', 'array', 'string', 'number', 'integer', 'boolean', 'null']);

function enumType(values) {
  if (!Array.isArray(values) || !values.length) return null;
  if (values.every((v) => typeof v === 'string')) return 'string';
  if (values.every((v) => typeof v === 'number' && Number.isInteger(v))) return 'integer';
  if (values.every((v) => typeof v === 'number')) return 'number';
  if (values.every((v) => typeof v === 'boolean')) return 'boolean';
  if (values.every((v) => v === null)) return 'null';
  return null;
}

function constraintNote(node) {
  const parts = [];
  for (const [key, format] of CONSTRAINT_TEXT) {
    if (node[key] === undefined) continue;
    parts.push(format(node[key]));
  }
  return parts.join('，');
}

function withNote(node, note) {
  if (!note) return node;
  const text = node.description ? `${node.description}（${note}）` : note;
  return { ...node, description: text };
}

/* 单个 schema 节点 → 受支持子集节点。类型数组降级成 oneOf（子集不接受 type 数组）。 */
function toToolSchema(node) {
  if (!node || typeof node !== 'object') return {};
  if (Array.isArray(node)) return {};
  if (node.oneOf) {
    const branches = node.oneOf.map((branch) => toToolSchema(branch)).filter((branch) => Object.keys(branch).length);
    const out = { oneOf: branches.length >= 2 ? branches : [{ type: 'string' }, { type: 'null' }] };
    if (node.description) out.description = node.description;
    return out;
  }
  const note = constraintNote(node);
  if (Array.isArray(node.type)) {
    const types = node.type.filter((type) => TYPE_NAMES.has(type));
    const branches = types.map((type) => {
      const branch = { type };
      if (node.enum && node.enum.every((value) => typeof value === types[0])) branch.enum = [...node.enum];
      if (node.const !== undefined) branch.const = node.const;
      return branch;
    });
    const out = { oneOf: branches.length >= 2 ? branches : [{ type: types[0] || 'string' }] };
    if (branches.length < 2 && branches[0]) {
      delete out.oneOf;
      Object.assign(out, branches[0]);
    }
    return withNote(out, note);
  }
  const type = TYPE_NAMES.has(node.type) ? node.type : node.enum ? enumType(node.enum) : null;
  const out = {};
  if (type) out.type = type;
  if (node.description) out.description = node.description;
  if (node.title) out.title = node.title;
  if (node.default !== undefined) out.default = node.default;
  if (node.examples !== undefined) out.examples = node.examples;
  if (node.enum && type) out.enum = [...node.enum];
  if (node.const !== undefined && type) out.const = node.const;
  if (type === 'object' || node.properties) {
    const properties = {};
    for (const [key, child] of Object.entries(node.properties || {})) properties[key] = toToolSchema(child);
    out.type = 'object';
    if (Object.keys(properties).length) out.properties = properties;
    const required = (node.required || []).filter((key) => key in properties);
    if (required.length) out.required = required;
    /* 合并工具的参数根是开放的：成员操作各自只认自己的键，多余键由 execute 侧按
     * operation.parameters 过滤掉，不在 schema 层拒绝。 */
    out.additionalProperties = node.additionalProperties === false ? false : true;
    if (node.additionalProperties === false && !Object.keys(properties).length) out.additionalProperties = true;
  }
  if (type === 'array' || node.items) {
    out.type = 'array';
    if (node.items) out.items = toToolSchema(node.items);
  }
  return withNote(out, note);
}

/* 参数表合并：成员参数并成一个表，工具面 action 之外的键全部可选。
 *
 * 为什么不全按各操作声明的 required 求并集：合并工具的参数根是各 action 共用的，把
 * 「grade 要 id/result」「add 要 lecture/blockId」并起来，会让任何一个 action 都被要求
 * 同时给齐所有 action 的必填项，合法调用在 schema 层就被挡住。必填校验留在 host 侧
 * operation.input（已有 bad-request 报错并给出缺失项），工具面多 action 组只约束 action。
 *
 * 单 action 组摊平（ST-58 / W22）：组里只有一个 action 时没有选择余地，action 参数（含
 * default）只是白占首轮提示预算。这类组的参数表不输出 action 属性、也不把 action 列进
 * required（成员必填同样留 host 校验），模型直接按该唯一 action 调用。resolveToolAction
 * 把「不带 action」「给唯一 action 名」解析到同一操作，其余值仍按未知 action 报错。
 *
 * 两处投影特例：
 *   ① 冻结别名（legacy 条目）只声明 parameters 名单、input.properties 为空（wire 面逐字冻结），
 *      这类参数按无约束 JSON 投影——凭猜测给类型会挡住合法调用；
 *   ② 成员参数与工具面 action 同名时（nav.tab 自己的 action=open/activate/close）改名为
 *      `<域>Action`，免得两个语义撞在一个键上。 */
const ACTION_KEY = 'action';
function memberKeyOf(opName, key) {
  if (key !== ACTION_KEY) return key;
  return `${opName.split('.')[0]}Action`;
}

/* 工具面参数别名说明（ST-42 / W19）：成员参数并集里已有的键补一段 description；并集里没有的键
 * 新增（string 类型）。`content` 组的 `read` / `block` 两个 action 只认 wire 参数 `key`，
 * 模型按工具描述传 `lecture` 会踩空（报告 §5.2 第一坑）。工具面因此同时接受两种写法，
 * execute 侧归一成 `key`（见 lib/tools.mjs 的 TOOL_PARAM_ALIASES）；注册表 parameters 与
 * 面板 RPC 描述符逐字不动（tk184/tk120 冻结面）。 */
const GROUP_PARAMETER_ALIASES = {
  math_lecture_content: {
    lecture: {
      description:
        '讲次键（格式 ^l[0-9]+$）。action=read 与 action=block 时与本工具的 key 等价，两者任给其一；action=blocks 时按讲次筛选。',
    },
  },
  /* ST-46（W19）：examples 的顶层筛选与分页。wire 的 query.examples 只认 filter 自由对象，
   * 顶层 lecture/difficulty 此前被静默丢弃（要 l15 难题回 400 行全量）。这里把两个筛选键
   * 与 limit/offset 暴露到工具面，execute 侧归并进 filter 并在投影层截断。 */
  math_lecture_examples: {
    lecture: { type: 'string', description: '按讲次筛选（讲次键 l7 或讲次号 15），等价于 filter.lecture。' },
    difficulty: {
      type: 'string',
      description:
        '按难度筛选（easy / medium / hard / unknown），等价于 filter.difficulty；unknown 选未标注难度的例题。',
    },
    limit: { type: 'integer', description: '本页返回条数（默认 20，取值 1..500）；还有剩余时用 nextOffset 续取。' },
    offset: { type: 'integer', description: '跳过前 offset 条（默认 0）；用上一页返回的 nextOffset 续取。' },
  },
};

/* 同名参数投影的并集（TK-46）。三种真实形态：
 *   - 旧别名参数是无约束 {}（`parameters` 只给名单、没给 input schema）：并集回落为 {}，
 *     不收紧（例如 data 组的 kind 先由 data.read 的 parameters 投影成 {}）；
 *   - 类型冲突（data.undo 的 steps 是 integer、data.batch 的 steps 是 array）：用 oneOf 并列，
 *     SUBSET_KEYS 已支持 oneOf；
 *   - 枚举冲突（nav.tab 的 view 是 text/digest、nav.sideView 的 view 是 9 个视图）：取并集，
 *     default 只在两边一致时保留——`text` 只对 nav.tab 成立，并集后必须丢弃。
 * 同类型且不冲突时保持先到者的约束（约束文本不重复堆叠）。 */
function mergeProjected(existing, incoming) {
  const isEmpty = (schema) => schema && Object.keys(schema).length === 0;
  if (isEmpty(existing) || isEmpty(incoming)) return {};
  if (existing.oneOf || incoming.oneOf) {
    return { oneOf: [...(existing.oneOf || [existing]), ...(incoming.oneOf || [incoming])] };
  }
  if (!existing.type || !incoming.type || existing.type !== incoming.type) {
    return { oneOf: [existing, incoming] };
  }
  const merged = { ...existing };
  if (Array.isArray(existing.enum) && Array.isArray(incoming.enum)) {
    const union = [...existing.enum];
    for (const value of incoming.enum) if (!union.includes(value)) union.push(value);
    if (union.length !== existing.enum.length) {
      merged.enum = union;
      if (existing.default !== incoming.default) delete merged.default;
    }
  } else if (existing.enum || incoming.enum) {
    /* 一边有枚举一边没有：并集是该类型的无约束面，删枚举与默认值，避免错误收紧。 */
    delete merged.enum;
    delete merged.default;
  }
  if (!merged.description && incoming.description) merged.description = incoming.description;
  return merged;
}

function mergeParameters(ops) {
  const properties = {};
  const order = [];
  for (const op of ops) {
    const input = op.input || {};
    for (const [key, child] of Object.entries(input.properties || {})) {
      const target = memberKeyOf(op.name, key);
      const projected = toToolSchema(child);
      if (target in properties) {
        properties[target] = mergeProjected(properties[target], projected);
        continue;
      }
      if (target !== key) {
        const note = `本工具的 action 已被分组占用，${op.name} 的这个参数改在此键（取值 ${JSON.stringify(
          (child && child.enum) || [],
        )}）`;
        projected.description = projected.description ? `${projected.description}。${note}` : note;
      }
      properties[target] = projected;
      order.push(target);
    }
    for (const key of op.parameters || []) {
      const target = memberKeyOf(op.name, key);
      /* 已由 input.properties 投影过的键不再走名单（名单是同一个 input 的派生，重复并集只会把类型放宽成 {}）。 */
      if (target in properties) continue;
      properties[target] = {};
      order.push(target);
    }
  }
  const ordered = {};
  for (const key of order) ordered[key] = properties[key];
  return { ordered };
}

const specIndex = new Map(ALL_MATH_LECTURE_OPERATION_SPECS.map((op) => [op.name, op]));

function opOf(name) {
  const op = specIndex.get(name);
  if (!op) throw new Error(`tool group references unknown operation: ${name}`);
  return op;
}

/* 分组表：A3.2 的 20 组按原顺序与原名照抄（ST-57 3d 在三组尾部追加成员，不动组序），
 * 尾部追加 §2.8 的两组。
 * description 是工具面唯一权威文案（A3.1：title.zh 首句 + 行为描述，只写做什么与返回什么）。 */
const GROUP_TABLE = [
  {
    name: 'math_lecture_lookup',
    riskLevel: 'read',
    description:
      '按「第3讲」「例三」「洛必达」这类输入在讲义里找位置。action=locate 回讲次与例题候选（单份 candidates＋count/total，默认 20 条，用 limit 调整）；action=fulltext 在正文、注释、答案里做全文检索；action=unified 一次扇出到讲次、例题、全文、书签、标记、错题、标签与时间线八个分支，每行带章名/讲次/块标签路径。',
    actions: [
      ['locate', 'query.locate'],
      ['fulltext', 'query.fulltext'],
      ['unified', 'query.unified'],
    ],
  },
  {
    name: 'math_lecture_catalog',
    riskLevel: 'read',
    description:
      '列讲义目录。action=list 回讲次清单、章归属与数据文件夹识别报告；action=chapter 按章 id 读本章目录（章名与本章各讲）。',
    actions: [
      ['list', 'catalog.list'],
      ['chapter', 'catalog.chapter'],
    ],
  },
  {
    name: 'math_lecture_content',
    riskLevel: 'read',
    description:
      '取内容。action=read 读一讲的块清单与内容源；action=block 只读单块（讲次大时优先用它）；action=blocks 跨讲按类型与关键字查块；action=math 取某块 content[].html 里的公式 LaTeX（本版公式多内嵌 $...$，空取数时回 note 说明改用 content.block）；action=segment 按块分段读一讲正文（大讲优先，避免整讲体积，回 total 与 truncated）；action=example 读一条例题块的题干与答案 HTML（withAnswer:false 只回题干）。action=read/block 的讲次可写 lecture 或 key（等价，任给其一）。',
    actions: [
      ['read', 'catalog.read'],
      ['block', 'catalog.block'],
      ['blocks', 'query.blocks'],
      ['math', 'math.get'],
      ['segment', 'content.segment'],
      ['example', 'content.example'],
    ],
  },
  {
    name: 'math_lecture_examples',
    riskLevel: 'read',
    description:
      '列全部例题，可按讲次（lecture）与难度（difficulty）筛选；不支持章与关键字。返回 items 与 total，默认每页 20 条，用 limit/offset 分页并按 nextOffset 续取。',
    actions: [['list', 'query.examples']],
  },
  {
    name: 'math_lecture_wrongbook',
    riskLevel: 'write',
    description:
      '错题本。action=summary 取计数与到期队列（只读）；action=query 按讲次/难度/掌握态分页查条目（只读）；action=due 按 within 天数取到期复习队列（只读，默认 7 天含逾期）；action=add 收一道题；action=batchAdd 批量收题（1..200 条，一次写盘一次 revision）；action=grade 判分并推进复习阶段；action=batchGrade 批量判分（1..200 条，任一条 id 不存在整批不写）；action=update 改掌握态或备注。',
    actions: [
      ['add', 'wrongbook.add'],
      ['grade', 'wrongbook.grade'],
      ['update', 'wrongbook.update'],
      ['summary', 'wrongbook.summary'],
      ['query', 'query.wrongbook'],
      ['due', 'wrongbook.due'],
      ['batchAdd', 'wrongbook.batchAdd'],
      ['batchGrade', 'wrongbook.batchGrade'],
    ],
  },
  {
    name: 'math_lecture_marks',
    riskLevel: 'write',
    description:
      '正文标记（选中文字后的绿/黄高亮）。action=add 新增一条，action=update 改颜色或备注，action=query 分页查条目。',
    actions: [
      ['add', 'marks.add'],
      ['update', 'marks.update'],
      ['query', 'query.marks'],
    ],
  },
  {
    name: 'math_lecture_bookmarks',
    riskLevel: 'write',
    description: '书签。action=upsert 写入或更新某处书签，action=query 分页查条目。',
    actions: [
      ['upsert', 'bookmarks.upsert'],
      ['query', 'query.bookmarks'],
    ],
  },
  {
    name: 'math_lecture_tags',
    riskLevel: 'danger',
    description:
      '标签。action=upsert 写入或合并标签（targets 带讲次/块、mode 选 merge/replace），action=detach 摘除目标，action=rename 改名（默认冲突即拒，mergePolicy=merge 可并入同名标签），action=delete 删除标签（高风险：须带 acknowledge:true，由用户确认后才执行），action=query 分页查标签。五条均已实现，标签落 tags sidecar（stats.overview 的 counts.tags 与 state.snapshot 的 tags 读同一份数据）。',
    actions: [
      ['upsert', 'tags.upsert'],
      ['detach', 'tags.detach'],
      ['rename', 'tags.rename'],
      ['delete', 'tags.delete'],
      ['query', 'query.tags'],
    ],
  },
  {
    name: 'math_lecture_progress',
    riskLevel: 'write',
    description: '阅读进度。action=set 记录某讲的块与滚动比例，action=query 分页查各讲进度。',
    actions: [
      ['set', 'progress.set'],
      ['query', 'query.progress'],
    ],
  },
  {
    name: 'math_lecture_data',
    riskLevel: 'danger',
    description:
      '通用 sidecar 数据面。action=read 读一个 kind 的信封（只读）；action=remove 按 id 删条目（破坏性：须带 acknowledge:true，由用户确认后才执行）；action=removeWhere 按筛选批量删（高风险：须带 acknowledge:true 且 filter 非空、只含该 kind 的白名单键，未知键或空/纯空白 keyword 回 bad-request）；action=undo 撤销最近一次写操作（支持新增 remove、修改 snapshot、进度/拖拽快照与 collections 增删，空栈回 not-found）；action=batch 多步提交（任一步为 data.remove 或 data.removeWhere 时整批同样须 acknowledge:true；返回 committed/skipped/failed 与「已提交 N 步、跳过 M 步」摘要，中途失败的步骤在 results 里，stopOnError 时后续步骤不进 results；顶层 idempotencyKey 在 10 分钟/256 条进程内缓存内同键同参只执行一次并可重放）。整份覆写不在工具面（危险且无域语义），AI 写走各域操作。',
    actions: [
      ['read', 'data.read'],
      ['remove', 'data.remove'],
      ['removeWhere', 'data.removeWhere'],
      ['undo', 'data.undo'],
      ['batch', 'data.batch'],
    ],
  },
  {
    name: 'math_lecture_nav',
    riskLevel: 'write',
    description:
      '面板导航与界面动作（在浏览器里执行，host 经意图队列转发）。action=tab 开关页签（close 回执的 openTabs 是关闭后剩余页签，activeKey/changed 同步反映真实状态）；action=jump 跳转（目标优先级 blockId>anchor>ratio 只取最高；found:true 仅在 blockId/anchor 桥确认成功或 ratio 回报 applied===true 时成立；新开/隐藏/未就绪页签先排队并回 found:false,pending:true,tabOpened，已就绪活动页签即时失败回 found:false,pending:false；behavior 保留）；action=sideView 切侧栏视图（view 取 toc/bookmarks/marks/progress/recognition/examples/wrongbook）；action=find 篇内查找；action=select 定位并选中一段原文。',
    actions: [
      ['tab', 'nav.tab'],
      ['jump', 'nav.jump'],
      ['sideView', 'nav.sideView'],
      ['find', 'nav.find'],
      ['select', 'nav.select'],
    ],
  },
  {
    name: 'math_lecture_state',
    riskLevel: 'read',
    description:
      '面板状态。action=current 取最近一次上报的当前页签、视口与 UI 状态（ui.bars 为四键 {query,tabs,reader,status} 的展开标记：true=显示/展开、false=折叠，与 ui.set bars 同向；全屏时四键均为 false；bars 改变即时上报，不等心跳）；action=snapshot 取错题、例题、标记、书签、标签、进度与目录的聚合快照，其中 tags 读 tags sidecar 的真实统计（total 为标签条目数、names 为标签名、revision 为版本号）。',
    actions: [
      ['current', 'state.current'],
      ['snapshot', 'state.snapshot'],
    ],
  },
  {
    name: 'math_lecture_ui',
    riskLevel: 'write',
    description:
      '界面动作（在浏览器里执行）。action=set 改一个界面开关（主题、风格、全屏、侧栏、bars、tocExamples；bars 的 value 为四键齐全对象 {query,tabs,reader,status}，true=显示/展开、false=折叠，与 state.current.ui.bars 同向，无变化或全屏下尝试改 bars 回 applied:false 且不写存储/LS，editMode/panelFocus 回 capability-unsupported）；action=toast 弹一条提示（tone=error、sticky:true 或带 action 的提示由面板自绘栈常驻到用户关闭或执行 action，回执含 persistent:boolean；普通 success/info 可短时）；action=result 把一批查询结果推成面板结果面（AI 徽章、关闭叉回原视图，最多 200 行）。',
    actions: [
      ['set', 'ui.set'],
      ['toast', 'ui.toast'],
      ['result', 'ui.result'],
    ],
  },
  {
    name: 'math_lecture_meta',
    riskLevel: 'write',
    description:
      '能力发现与运维。action=catalog 列操作清单（按域、通道、是否含内部操作过滤）；action=describe 取单个操作的完整定义（format=zod-source 本版只把 JSON Schema 串化，不产出 zod 源码）；action=health 取配置、索引、缓存、桥、学科、意图队列与暂缓功能状态；action=recognize 重新识别数据文件夹；action=reindex 重建查询索引。',
    actions: [
      ['catalog', 'meta.catalog'],
      ['describe', 'meta.describe'],
      ['health', 'meta.health'],
      ['recognize', 'admin.recognize'],
      ['reindex', 'admin.reindex'],
    ],
  },
  {
    name: 'math_lecture_overlay',
    riskLevel: 'write',
    description:
      '正文覆盖层。action=apply 提交一条编辑操作，action=undo 撤销或重做，action=list 列已应用操作与撤销栈，action=dragApply 提交拖拽移动，action=dragList 列拖拽结果。',
    actions: [
      ['apply', 'edit.apply'],
      ['undo', 'edit.undo'],
      ['list', 'edit.list'],
      ['dragApply', 'drag.apply'],
      ['dragList', 'drag.list'],
    ],
  },
  {
    name: 'math_lecture_export',
    riskLevel: 'danger',
    description:
      '导出。action=run 把编辑/拖拽覆盖层写回并导出 out/export/ 新单文件（高风险：须带 acknowledge:true；原讲义与 data/ 不动；target 只许项目内 out/export/）；action=print 触发打印（本波尚未实现，调用回 capability-unsupported；面板接 handler 后改回）。',
    actions: [
      ['run', 'export.run'],
      ['print', 'export.print'],
    ],
  },
  {
    name: 'math_lecture_quiz',
    riskLevel: 'write',
    description:
      '自测。action=draw 抽一组题，action=submit 交卷（可自动收错题），action=history 分页查历史。三条均已实现：会话只存在宿主进程内存，宿主重启即清空（历史一并清空）；交卷时错题自动收进错题本（wrongbook），可用 math_lecture_wrongbook 复查。',
    actions: [
      ['draw', 'quiz.draw'],
      ['submit', 'quiz.submit'],
      ['history', 'quiz.history'],
    ],
  },
  {
    name: 'math_lecture_stats',
    riskLevel: 'read',
    description:
      '学习统计总览：计数、掌握率、覆盖度、复习排期与近期活动。coverage.lecturesRead 是「读完」讲数（scrollRatio ≥ 0.99），不是有进度的讲数；tags.total 是 tags sidecar 的真实标签条目数；review 与 activity 按 days 窗口取真数据。',
    actions: [['overview', 'stats.overview']],
  },
  {
    name: 'math_lecture_events',
    riskLevel: 'read',
    description:
      '长轮询取事件流（data.* / nav.* / ui.* / edit.* / quiz.* / admin.*），可按 sinceSeq 续读。只覆盖进程内环形队列，宿主重启后序号归零；要查更早的落盘历史用 `math_lecture_timeline`。',
    actions: [['poll', 'event.poll']],
  },
  {
    name: 'math_lecture_ai',
    riskLevel: 'read',
    description: '按当前筛选取一份 AI 可读的学习数据摘要（错题、标记、书签）。',
    actions: [['collect', 'ai.collect']],
  },
  /* ── §2.8 新增两组（尾部追加，A3.2 的 20 组顺序不变）── */
  {
    name: 'math_lecture_timeline',
    riskLevel: 'read',
    description:
      '时间线（追加日志）。action=query 按 kind/op/讲次/条目/时间区间分页查事件；action=get 按事件 id 或条目 id 取事件（add 与 remove 事件带条目快照）；action=stats 按 kind、op 或天聚合计数。数据来自落盘追加日志，可追溯更早；要看本次进程内实时事件流用 `math_lecture_events`。',
    actions: [
      ['query', 'timeline.query'],
      ['get', 'timeline.get'],
      ['stats', 'timeline.stats'],
    ],
  },
  {
    name: 'math_lecture_collection',
    riskLevel: 'write',
    description:
      '题目集合。action=open 按选择集开一个集合页签（在浏览器里渲染，经意图队列代理）；action=save 保存集合定义；action=list 分页查已保存的集合；action=remove 删定义（打开中的实例不受影响）。',
    actions: [
      ['open', 'collection.open'],
      ['save', 'collection.save'],
      ['list', 'collection.list'],
      ['remove', 'collection.remove'],
    ],
  },
];

/* 危险动作清单：这些 action 在工具面必须显式带 acknowledge:true 才下发，
 * 否则回 confirmation-required 让调用方去走用户确认（D160：只定义元数据，
 * 确认由用户机制完成，工具不自动执行）。 */
const DANGER_ACTIONS = new Set(['tags.delete', 'data.remove', 'data.removeWhere', 'export.run']);

export const TOOL_GROUPS = Object.freeze(
  GROUP_TABLE.map((group) => {
    const actions = group.actions.map(([action, op]) => {
      const spec = opOf(op);
      return Object.freeze({
        action,
        op,
        kind: spec.kind,
        confirm: spec.confirm,
        dangerous: DANGER_ACTIONS.has(op),
        params: Object.freeze([...spec.parameters]),
      });
    });
    return Object.freeze({
      name: group.name,
      riskLevel: group.riskLevel,
      description: group.description,
      actions: Object.freeze(actions),
      ops: Object.freeze(actions.map((item) => item.op)),
      dangerous: actions.some((item) => item.dangerous),
    });
  }),
);

/* 分组自检：组名唯一、action 唯一、操作不重复占用、每组至少一个 action。 */
function validateGroups(groups) {
  if (groups.length !== 22) throw new Error(`tool groups must be 22, got ${groups.length}`);
  const names = new Set();
  const ops = new Set();
  for (const group of groups) {
    if (names.has(group.name)) throw new Error(`duplicate tool group: ${group.name}`);
    names.add(group.name);
    if (!group.actions.length) throw new Error(`tool group has no action: ${group.name}`);
    const localActions = new Set();
    for (const action of group.actions) {
      if (localActions.has(action.action)) throw new Error(`duplicate action in ${group.name}: ${action.action}`);
      localActions.add(action.action);
      if (ops.has(action.op)) throw new Error(`operation mapped twice: ${action.op}`);
      ops.add(action.op);
    }
  }
  return { groupCount: groups.length, opCount: ops.size };
}
export const TOOL_GROUP_STATS = Object.freeze(validateGroups(TOOL_GROUPS));

/* 工具参数表：多 action 组把 action 枚举放最前，其后是成员操作参数的并集；
 * 单 action 组（ST-58）不带 action 属性，只有成员参数的并集。 */
export function toolParametersFor(group) {
  const ops = group.actions.map((item) => opOf(item.op));
  const { ordered } = mergeParameters(ops);
  for (const [key, alias] of Object.entries(GROUP_PARAMETER_ALIASES[group.name] || {})) {
    const existing = ordered[key];
    ordered[key] = existing
      ? withNote(existing, alias.description)
      : { type: alias.type || 'string', description: alias.description };
  }
  /* 单 action 组摊平：action 没有可选值，输出它只会让模型多填一个废话参数。 */
  if (group.actions.length === 1) {
    return { type: 'object', properties: ordered, additionalProperties: true };
  }
  const actionSchema = {
    type: 'string',
    enum: group.actions.map((item) => item.action),
    description: `要执行的动作：${group.actions.map((item) => `${item.action}=${item.op}`).join('，')}`,
  };
  const properties = { action: actionSchema, ...ordered };
  return { type: 'object', properties, required: ['action'], additionalProperties: true };
}

/* 模型可见的工具 schema（name/description/parameters）——首轮提示 token 计数的输入，
 * 也是 host 注册时的 definition 主体。 */
export function buildToolSchemas(groups = TOOL_GROUPS) {
  return groups.map((group) => ({
    name: group.name,
    description: group.description,
    parameters: toolParametersFor(group),
  }));
}

/* 输出 schema：工具通道回的是操作的数据信封，形状随 action 变，故用开放对象；
 * 逐行裁剪由各操作自己的 channelDefaults.tool 与 64KiB 截断负责（§3.4 R11）。 */
export const TOOL_OUTPUT_SCHEMA = Object.freeze({ type: 'object', additionalProperties: true });

/* 某个 action 名对应的操作名；未知 action 回 null。
 * 单 action 组（ST-58 摊平）：不带 action（undefined / null / 空串）或给该唯一 action 名
 * 都解析到唯一操作，其余值回 null；多 action 组按名字精确匹配。 */
export function resolveToolAction(group, action) {
  if (!group) return null;
  if (group.actions.length === 1) {
    const only = group.actions[0];
    return action === undefined || action === null || action === '' || action === only.action ? only : null;
  }
  const hit = group.actions.find((item) => item.action === action);
  return hit || null;
}

export { SUBSET_KEYS };
