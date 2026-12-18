/* NX-06：docs/ai 手册生成器（唯一权威来源＝注册表）。
 *
 * 输入只有两处：
 *   1. src/math/operations.mjs 的 ALL_MATH_LECTURE_OPERATION_SPECS（82 条操作，其中 72 条
 *      编进工具分组）；
 *   2. src/math/tool-definitions.mjs 的 TOOL_GROUPS / buildToolSchemas（22 个工具分组）。
 * 因此「手册与注册表零漂移」可以做成可执行门：重新生成 → 与 docs/ai 逐字节比对。
 *
 * 用法：
 *   node tools/dev/gen-ai-docs.mjs                 生成到 docs/ai（默认）
 *   node tools/dev/gen-ai-docs.mjs --check         只比对不写盘；有漂移 exit 1
 *   node tools/dev/gen-ai-docs.mjs --out <dir>     生成到指定目录（破坏性复证用，避免写仓库）
 *   node tools/dev/gen-ai-docs.mjs --check --out <dir>
 *
 * 退出码：0=一致/写盘成功；1=漂移或多出未登记文件；2=用法错误。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ALL_MATH_LECTURE_OPERATION_SPECS, panelRemoteMethods } from '../../src/math/operations.mjs';
import { TOOL_GROUPS, TOOL_GROUP_STATS, buildToolSchemas } from '../../src/math/tool-definitions.mjs';
import { INTENT_QUEUE_CAPACITY, INTENT_WAIT_MS_MAX } from '../../src/engine/node/intent-queue.mjs';
import { measureToolTokens } from './tool-token-count.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const HEADER =
  '<!-- 自动生成，勿手改：来源 src/math/operations.mjs + src/math/tool-definitions.mjs；重新生成 node tools/dev/gen-ai-docs.mjs -->';

const OPS = ALL_MATH_LECTURE_OPERATION_SPECS;
const TOOL_OPS = new Set(TOOL_GROUPS.flatMap((group) => group.ops));
const DANGER_OPS = OPS.filter((op) => op.kind === 'danger').map((op) => op.name);
const DOMAINS = [...new Set(OPS.map((op) => op.name.split('.')[0]))];
const ERRORS = [
  ['math-lecture/config-invalid', '业务', '配置非法（路径、键缺失或越界）'],
  ['math-lecture/not-found', '业务', '目标不存在（讲次、块、条目、产物文件）'],
  ['math-lecture/revision-conflict', '业务', 'sidecar 乐观并发冲突（expectedRevision 不符）'],
  ['math-lecture/digest-expired', '业务', '汇总缓存条目已被淘汰，须重新发起'],
  ['gateway/bad-request', '协议', '参数非法（缺必填、类型或取值越界）'],
  ['gateway/capability-unsupported', '能力', '操作尚未实现（骨架占位），调用即回 capability-unsupported'],
  ['gateway/internal', '协议', '未分类内部错误'],
];

/* ADV-02/NX-R1：未实现骨架操作。注册表条目已在位，handler 兜底回 capability-unsupported
 * （错误码 gateway/capability-unsupported），不扩 sidecar kind、不预加桥消息。
 * 与 src/math/phase3-handlers.mjs 的 skeleton 兜底一一对应；math.copy/math.zoom 是例外：
 * 工具通道保留声明但面板侧未接 handler，仍走意图代理（无消费者回 client-unavailable），
 * 只按「未实现」登记，面板接 handler 后改回。新增骨架时同步本表。
 * ST-57（W22）：tags 五条与 quiz 三条已由 3a/3b 落真实 handler（D58/D59），本表在 3d 集成时
 * 移除这八条；W23（D62）再移除 export.run（真实 handler 落地），只留 export.print 与
 * math.copy/math.zoom。 */
const SKELETON_OPS = Object.freeze([
  {
    name: 'export.print',
    reason: '打印由面板侧承接（math-action 桥），本波面板未接 handler，先由骨架直拒；面板接 handler 后改回意图代理',
  },
  {
    name: 'math.copy',
    reason: '面板侧尚未接 handler；当前经意图队列回 client-unavailable，面板接 handler 后改回',
  },
  {
    name: 'math.zoom',
    reason: '面板侧尚未接 handler；当前经意图队列回 client-unavailable，面板接 handler 后改回',
  },
]);
const SKELETON_NAMES = new Set(SKELETON_OPS.map((item) => item.name));

const zh = (title, fallback) => (title && (title.zh || title.en)) || fallback || '';

function constraints(schema) {
  if (!schema || typeof schema !== 'object') return '';
  const parts = [];
  if (Array.isArray(schema.enum)) parts.push(`取值 ${schema.enum.map((v) => JSON.stringify(v)).join(' / ')}`);
  if (schema.const !== undefined) parts.push(`固定 ${JSON.stringify(schema.const)}`);
  if (schema.pattern) parts.push(`格式 ${schema.pattern}`);
  if (schema.format) parts.push(`格式 ${schema.format}`);
  if (schema.minimum !== undefined) parts.push(`≥ ${schema.minimum}`);
  if (schema.maximum !== undefined) parts.push(`≤ ${schema.maximum}`);
  if (schema.minLength !== undefined) parts.push(`长度 ≥ ${schema.minLength}`);
  if (schema.minItems !== undefined) parts.push(`至少 ${schema.minItems} 项`);
  if (schema.maxItems !== undefined) parts.push(`至多 ${schema.maxItems} 项`);
  return parts.join('；');
}
function typeOf(schema) {
  if (!schema || typeof schema !== 'object') return '';
  if (Array.isArray(schema.type)) return schema.type.join('|');
  if (schema.type === 'array' && schema.items) return `array<${typeOf(schema.items) || 'any'}>`;
  return schema.type || (schema.oneOf ? 'oneOf' : '');
}
function paramRows(op) {
  const input = op.input || {};
  const required = new Set(input.required || []);
  return Object.entries(input.properties || {}).map(([name, schema]) => ({
    name,
    type: typeOf(schema),
    required: required.has(name),
    note: constraints(schema),
    desc: (schema && schema.description) || '',
  }));
}
function escapeCell(text) {
  return String(text == null ? '' : text)
    .replace(/\|/g, '\\|')
    .replace(/\n/g, ' ');
}
function opByName(name) {
  const op = OPS.find((item) => item.name === name);
  if (!op) throw new Error(`unknown operation in generator: ${name}`);
  return op;
}
function channelText(op) {
  return op.channels.join(', ');
}
function ownerText(op) {
  return op.client ? '面板可见' : '仅 host';
}

function renderReadme() {
  const withTool = OPS.filter((op) => op.channels.includes('tool'));
  /* TK-18：`client` 是旧 13 别名时代的面板可见标记，不等于 `home: client` 的 12 条面板动作。
   * 两个口径分开登记，避免「面板可见 12」被误读成全部面板动作只有 12 条。 */
  const clientTrue = OPS.filter((op) => op.client === true);
  const notClientTrue = OPS.filter((op) => op.client !== true);
  const homeClient = notClientTrue.filter((op) => op.home === 'client');
  const panelMethodNames = new Set(panelRemoteMethods().map(([rpcName]) => rpcName));
  const hostInPanel = notClientTrue.filter(
    (op) => op.home === 'host' && op.client !== false && panelMethodNames.has(op.rpcName),
  );
  const onlyClientFalse = notClientTrue.filter((op) => op.client === false);
  const ungrouped = withTool.filter((op) => !TOOL_OPS.has(op.name)).map((op) => op.name);
  const noToolChannel = OPS.filter((op) => !op.channels.includes('tool')).map((op) => op.name);
  /* ST-59（W22）：math.copy/math.zoom 去掉未编组的 tool 通道后，ungrouped 恒为空——空清单不再
   * 输出「另有 0 条…（）」这种空括号病句，只在真有未编组操作时登记。 */
  const ungroupedNote = ungrouped.length
    ? `，另有 ${ungrouped.length} 条声明了 tool 通道但未编入工具分组（${ungrouped.map((name) => `\`${name}\``).join('、')}，属 D165 登记口径）`
    : '';
  return `${HEADER}
# 数学讲义面板 AI 手册

本目录由注册表生成，描述 DSH 的数学讲义面板插件（\`@aixineiar/math-lecture\`）暴露给 AI 的操作面、工具面与调用约定。手册与代码同源，改注册表后跑 \`node tools/dev/gen-ai-docs.mjs\` 再生成；\`--check\` 比对不一致即报漂移。

## 1. 规模与文件

| 项 | 数量 | 说明 |
|---|---|---|
| 注册表操作 | ${OPS.length} | \`src/math/operations.mjs\` 的唯一清单 |
| 声明 tool 通道 | ${withTool.length} | \`channels\` 含 \`tool\` 的操作 |
| 纳入工具分组 | ${TOOL_GROUP_STATS.opCount} | 22 个 \`math_lecture_*\` 工具实际可执行的 action 数 |
| \`client: true\` 标记 | ${clientTrue.length} | 旧 13 别名里的面板可见标记（\`client\` 字段），不是全部面板动作 | 旧 13 别名里的面板可见标记（\`client\` 字段），不是全部面板动作 |
| 未标 \`client: true\` | ${notClientTrue.length} | ${homeClient.length} 条 \`home: client\` 面板动作 + ${hostInPanel.length} 条仍在面板 RPC 表内的 host 条目 + ${onlyClientFalse.length} 条 \`client: false\`（${onlyClientFalse.map((op) => `\`${op.rpcName}\``).join('、')}） |
| 面板 RPC 方法表 | ${panelMethodNames.size} | \`panelRemoteMethods()\` 的投影（12 条 \`client: true\` + ${hostInPanel.length} 条 host + 表尾追加项） |
| 危险操作 | ${DANGER_OPS.length} | 须显式 \`acknowledge: true\` |

差集 ${OPS.length} − ${TOOL_GROUP_STATS.opCount} = ${OPS.length - TOOL_GROUP_STATS.opCount} 条可以在注册表里判定归属：${noToolChannel.length} 条没有 tool 通道（${noToolChannel.map((name) => `\`${name}\``).join('、')}）${ungroupedNote}。

| 文件 | 内容 |
|---|---|
| \`README.md\` | 本页：约定、错误码、意图队列与预算 |
| \`operations.md\` | ${OPS.length} 条操作的全量表与参数索引 |
| \`tools.md\` | ${TOOL_GROUPS.length} 个工具分组的 action 映射与 token 预算 |
| \`ops/timeline.md\` | timeline.query / get / stats 的时间线查询口径 |
| \`ops/collection.md\` | collection.open / save / list / remove 与 digest.renderCollection |
| \`ops/query-unified.md\` | query.unified 的八分支扇出与 query.locate / query.fulltext |
| \`ops/ui-intent.md\` | nav / ui / state 的意图队列代理、waitMs 与 ack |

## 2. 三通道投影

同一条操作按 \`channels\` 投影到三个调用面：\`service\`（host Service 方法，面板经 RPC 消费）、\`rpc\`（\`ctx.remote.mathLecture\` 的 Remote 方法）、\`tool\`（模型工具面）。三个通道共用同一份输入校验与错误映射，同参数同结果。\`client: false\` 的操作不进面板方法表（当前值为 \`searchFulltext\`），\`internal: true\` 的操作不出现在工具的 \`meta.catalog\` 里。

## 3. 返回信封与错误码

工具通道与 RPC 通道返回同一形状：\`{ ok: true, data }\` 或 \`{ ok: false, error: { code, message, details } }\`。对外只出现七个错误码：

| 错误码 | 类别 | 触发 |
|---|---|---|
${ERRORS.map(([code, kind, why]) => `| \`${code}\` | ${kind} | ${why} |`).join('\n')}

## 4. 意图队列与 waitMs

面板动作（\`nav.*\`、\`ui.*\`、\`state.report\`、\`collection.open\`）由 host 写入意图队列，浏览器里的面板轮询取走并回 ack。队列容量 ${INTENT_QUEUE_CAPACITY}，单条载荷超过 2048 字节时截断为 \`{ truncated: true, json, originalBytes }\`。\`waitMs\` 取值 0..${INTENT_WAIT_MS_MAX}，默认 0（立即返回）；工具侧要等面板执行完再返回时给 ${INTENT_WAIT_MS_MAX}，网关按该值等待，不用 3 秒短轮询替代。

## 5. 结果面与截断

\`ui.result\` 把查询结果推成面板结果面：面板最多 ${200} 行，工具输出最多 ${50} 行，单次输出上限 64 KiB，超出时截断并给 \`nextOffset\`（结果面不设 \`offset\` 入参，见 \`21-nx-ops-spec\` §5.2 O2）。\`timeline.query\` 的行数与输出上限同此口径，\`offset\` 用上一页的 \`nextOffset\` 续取；\`query.unified\` 同样接受 \`offset\` 续取（工具面透传，面板 RPC 参数表不变）。

## 6. 缓存预算

汇总文档与集合文档共享 32 MiB 缓存预算，按条目 FIFO 淘汰；8 MiB 以下一次返回全文（\`mode: 'full'\`），超过时按讲次边界切片并给 \`nextCursor\`（\`mode: 'chunked'\`）。

## 7. 口径澄清（2026-12-17 冻结实测）

- **D-42 / query.unified 的 skipped**：tags 分支没有可汇总的标签数据时回 \`items: []\` 且 \`skipped: "capability-unsupported"\`。这是规格 §2.3 约定的空数据标记，不表示标签能力缺失（tags 的 query/upsert/rename/delete 等操作均可用）；有标签命中或仅未命中时不置 skipped。
- **D-41 / export.run 的 contentHashChanged**：只记录本次导出中新增或修改了内容的块 id（含 update/convert/edit-latex/drag 等产生的变化）；\`delete-block\` 不计入该数组，删除结果仍体现在导出正文。消费方勿用该字段判断被删块。
- **D-39 / D-40 / edit.apply 契约**：五类 op 的条件必填与语义在 handler 的 edit-ops 契约上校验——create-block 须 \`blockId + create\`（blockId 不重复、parent 为 null 或已存在的容器块 card/example/answer）；update-block 须 \`blockId + 非空 update\`（至少一个可更新键 content/title/label/data，允许有意清空值）；delete-block 须 \`blockId\`；convert-type 须 \`blockId + convert.toType\`；edit-latex 须 \`blockId + latex\` 且 \`mathIndex\`/\`previous\` 至少一个。条件或语义不满足回 \`invalid-entry\` 并附 issues；目标块不存在回 \`not-found\`；均不写盘、不增 revision。
- **undo / count**：\`data.undo\` 的 kind 枚举为 marks/bookmarks/wrongbook/tags/progress/drag-overlay/collections，支持 restore/remove/snapshot/progress-snapshot/drag-snapshot，多步按逆序逐条回滚；回执 \`undone\` 是实际回滚动作数，\`stackDepth\` 是剩余栈深，发布的事件 \`data.<kind>\` 为 \`{op:"undo", count: 实际动作数}\`。不可执行动作自动跳过并清理，不堵塞可撤销动作。\`data.batch\` 回执带 \`committed/skipped/failed\` 计数与「已提交 N 步、跳过 M 步」摘要，\`partial\` 仅在既有成功又有失败/跳过时为 true；幂等缓存仅存成功结果（10 分钟 / 256 条、进程内、不落盘，重启失效）。
- **edit.undo / edit.list 的 undo/redo 栈**：两栈只存在宿主进程内存（按 service 实例隔离），宿主重启后 \`ops\` 仍在 sidecar 而两栈为空；redo 按原相对顺序把完整 op 插回 ops；写盘失败时 ops 与两栈逐项不变。这是本版已知限制，不持久化栈。
- **export.run 与旧盘 bad op**：\`export.run\` 在渲染前按新契约校验本讲 ops，存量坏 op（如缺条件必填或空 update）会回 \`invalid-entry\` 并不写盘、不改 out/export；不自动迁移或改写旧 sidecar，需先备份后人工修复旧 op。
- **timeline 是辅助日志**：sidecar 写盘成功后追加时间线；追加失败不会把已提交的写盘伪装成失败，告警只留在进程内 \`store.timelineWarnings\`（有界 50 条）与 logger，不落盘、不进 JSON diagnostics，不自动补事件。词表与 quiz 事件见 \`ops/timeline.md\`。
`;
}

function renderOperations() {
  const byDomain = DOMAINS.map((domain) => {
    const ops = OPS.filter((op) => op.name.split('.')[0] === domain);
    return { domain, ops };
  });
  const summaryRows = byDomain
    .map(
      ({ domain, ops }) =>
        `| \`${domain}\` | ${ops.length} | ${ops.filter((op) => op.channels.includes('tool')).length} | ${ops
          .map((op) => op.name)
          .join(', ')} |`,
    )
    .join('\n');
  const tableRows = OPS.map((op) => {
    const required = ((op.input && op.input.required) || []).join(', ') || '—';
    return `| \`${op.name}\` | ${op.channels.join('/')} | ${op.kind} | ${ownerText(op)} | ${
      op.internal ? '是' : '否'
    } | ${op.kind === 'danger' ? '是' : '否'} | ${escapeCell(required)} | ${escapeCell(zh(op.title, op.name))} |`;
  }).join('\n');
  const paramBlocks = OPS.map((op) => {
    const rows = paramRows(op);
    if (!rows.length) return `### \`${op.name}\`\n\n无顶层参数（\`additionalProperties: true\`）。\n`;
    const body = rows
      .map(
        (row) =>
          `| \`${row.name}\` | ${row.type} | ${row.required ? '必填' : '可选'} | ${escapeCell(row.note) || '—'} | ${escapeCell(row.desc) || '—'} |`,
      )
      .join('\n');
    return `### \`${op.name}\`\n\n| 参数 | 类型 | 必填 | 约束 | 说明 |\n|---|---|---|---|---|\n${body}\n`;
  }).join('\n');
  return `${HEADER}
# 操作全量表

${OPS.length} 条操作，按域分 ${DOMAINS.length} 组；\`tool\` 列数字为带工具通道的操作数。

| 域 | 操作数 | 工具通道 | 操作 |
|---|---|---|---|
${summaryRows}

## 全量清单

| 操作 | 通道 | kind | 归属 | 内部 | 危险 | 必填 | 说明 |
|---|---|---|---|---|---|---|---|
${tableRows}

## 未实现骨架（capability-unsupported）

以下操作已在注册表登记，但本波尚未落地实现；除 \`math.copy\`/\`math.zoom\` 两个「面板未接 handler 的意图代理」动作（面板无消费者时回 \`client-unavailable\`）外，调用即回错误 reason \`capability-unsupported\`、错误码 \`gateway/capability-unsupported\`，不产生写副作用、不扩 sidecar kind：

| 操作 | 域 | 未实现原因 |
|---|---|---|
${SKELETON_OPS.map((item) => `| \`${item.name}\` | ${item.name.split('.')[0]} | ${escapeCell(item.reason)} |`).join('\n')}

## 参数索引

参数类型与约束直接来自注册表的 \`input\`；host 侧对必填项做二次校验，缺失时回 \`gateway/bad-request\`。

${paramBlocks}`;
}

function renderTools() {
  const measured = measureToolTokens();
  const actionRows = TOOL_GROUPS.map((group) => {
    const actions = group.actions
      .map((entry) => `${entry.action}=${entry.op}${entry.dangerous ? '（危险）' : ''}`)
      .join('<br>');
    return `| \`${group.name}\` | ${actions} | ${escapeCell(group.description || '')} |`;
  }).join('\n');
  const detail = TOOL_GROUPS.map((group) => {
    const rows = group.actions
      .map((entry) => {
        const op = opByName(entry.op);
        const required = ((op.input && op.input.required) || []).join(', ') || '—';
        const skeleton = SKELETON_NAMES.has(entry.op) ? '（未实现）' : '';
        return `| \`${entry.action}\`${skeleton} | \`${entry.op}\` | ${op.kind} | ${op.channels.join('/')} | ${escapeCell(
          required,
        )} | ${entry.dangerous ? '是' : '否'} |`;
      })
      .join('\n');
    return `### \`${group.name}\`\n\n${group.description || ''}\n\n| action | 操作 | kind | 通道 | 必填 | 危险 |\n|---|---|---|---|---|---|\n${rows}\n`;
  }).join('\n');
  const skeletonRows = TOOL_GROUPS.flatMap((group) =>
    group.actions.filter((entry) => SKELETON_NAMES.has(entry.op)).map((entry) => ({ group: group.name, ...entry })),
  )
    .map((entry) => `| \`${entry.group}\` | \`${entry.action}\` | \`${entry.op}\` |`)
    .join('\n');
  const schemas = buildToolSchemas();
  const names = schemas.map((schema) => schema.name);
  return `${HEADER}
# 工具面（${TOOL_GROUPS.length} 组 / ${TOOL_GROUP_STATS.opCount} 操作）

模型看到的工具名固定为 \`math_lecture_*\`，每个工具有一个 \`action\` 参数选择具体操作，其余参数按成员操作合并。参数表只把 \`action\` 列为必填，各 action 自己的必填项由 host 侧校验；\`dangerous: true\` 的 action 须显式传 \`acknowledge: true\`，否则回 \`confirmation-required\` 而不执行。

## 首轮提示 token（AIAPI A3.1 口径）

| 项 | 值 |
|---|---|
| 分组数 | ${measured.groupCount} |
| 工具操作数 | ${measured.opCount} |
| tokens22 | ${measured.tokens22} |
| tokens20（基线二十组） | ${measured.tokens20} |
| 净增 | ${measured.tokens22 - measured.tokens20} |
| schema 长度（UTF-16 码元，度量分子） | ${measured.schemaCodeUnits22} |
| schema 大小（UTF-8 字节，体积参考） | ${measured.schemaBytes22} |

度量式：\`ceil(JSON.stringify(tools).length / 4) + 4\`（\`estimateToolsTokens\`，CHARS_PER_TOKEN=4，BLOCK_OVERHEAD=4）。分子用的是字符串长度，即 UTF-16 码元数；把码元数当字节数会得到偏大的 24212 一类数字，两者不可混用。

## 分组总表

| 工具 | action 映射 | 说明 |
|---|---|---|
${actionRows}

## 分组明细

${detail}

## 未实现骨架（工具面）

下列工具动作已在组内登记，但本波尚未落地；调用即回 reason \`capability-unsupported\`、错误码 \`gateway/capability-unsupported\`，不产生写副作用：

| 工具组 | action | 操作 |
|---|---|---|
${skeletonRows}

## 工具名清单

${names.map((name) => `- \`${name}\``).join('\n')}
`;
}

function paramTable(op, only) {
  const rows = paramRows(op).filter((row) => !only || only.includes(row.name));
  if (!rows.length) return '无。\n';
  return `| 参数 | 类型 | 必填 | 约束 | 说明 |\n|---|---|---|---|---|\n${rows
    .map(
      (row) =>
        `| \`${row.name}\` | ${row.type} | ${row.required ? '必填' : '可选'} | ${escapeCell(row.note) || '—'} | ${escapeCell(row.desc) || '—'} |`,
    )
    .join('\n')}\n`;
}

function opSection(name, intro) {
  const op = opByName(name);
  return `## \`${name}\`

${intro || zh(op.description, '')}

- 通道：${channelText(op)}；kind：${op.kind}；归属：${ownerText(op)}；内部：${op.internal ? '是' : '否'}
- 必填：${((op.input && op.input.required) || []).join(', ') || '无'}

${paramTable(op)}
`;
}

function renderTimeline() {
  return `${HEADER}
# 时间线查询（timeline.*）

时间线是追加日志，一条事件对应一次保存类操作（新增、移除、更新、恢复、判分、保存集合）。三个操作都只读，写事件发生在各域操作的提交路径上，AI 侧不要直接写时间线。

${opSection('timeline.query', '按 kind、op、讲次、条目与时间区间分页查事件。返回行带 \`entryId\`、操作名、时间与载荷快照。')}
${opSection('timeline.get', '按事件 id 取一条事件；按 \`entryId\` + \`op\`（如 \`remove\`）取该条目最近一次的对应事件。add 与 remove 事件带条目快照，可用来还原被删内容。')}
${opSection('timeline.stats', '按 kind、op 或天聚合计数，用于概览与趋势。')}
## 事件词表（冻结，D-38）

| kind | 允许的 op |
|---|---|
| wrongbook | add、remove、update、grade、restore |
| bookmarks | add、remove、update、restore |
| marks | add、remove、update、restore |
| progress | update |
| collections | save、remove、restore |
| tags | add、update、remove、restore |
| quiz | draw、submit |
| edit-overlay | update、restore |
| drag-overlay | update、restore |

- 映射：\`tags.upsert\` 新增→add、已有→update（merge 并入旧条目按 diff 记 remove）；\`tags.detach\`/\`tags.rename\`→update；\`tags.delete\`→remove；\`edit.apply\`/\`drag.apply\`→update；\`edit.undo\`/\`edit.redo\`（edit.undo direction=redo）与 sidecar.restore→restore；\`collection.save\`→save、\`collection.remove\`→remove；\`wrongbook.add\`/\`wrongbook.batchAdd\`/quiz 自动收题→add，单条 \`wrongbook.grade\`/批量 \`wrongbook.batchGrade\`→grade，\`wrongbook.update\`→update。
- quiz 事件由 \`quiz.draw\` / \`quiz.submit\` 显式追加，一条成功操作一条事件：\`{kind:'quiz', op:'draw'|'submit', entryId: sessionId, sessionId, summary, source, traceId?, lecture?（仅非空）, revision: 0}\`；draw 携带抽题总数与来源摘要，submit 携带总题数/对/错/自动收错题数，\`summary\` ≤ 200 字。quiz 不改写其它 kind 的事件，旧事件保持可读。
- 全局 op 并集：add / remove / update / restore / grade / save / draw / submit；kind/op 组合按上表校验（schema 只锁 op 全集），\`timeline.stats groupBy=op\` 与同名并集一致。\`sessionId\` 仅 quiz 事件携带。

## 调用约定

- \`from\` 晚于 \`to\` 时回 \`gateway/bad-request\`，不返回空页。
- \`kinds\` 与 \`ops\` 都省略时查全部；两者同时给时取交集。
- 分页用 \`offset\` + \`limit\`；\`limit\` 默认 50，上限按工具输出 64 KiB 截断。
- 事件来源（\`source\`）取调用者原值，AI 触发的事件记为 \`intent\`，属内部来源标签。
`;
}

function renderCollection() {
  return `${HEADER}
# 题目集合（collection.*）

集合是“选择集 + 标题”的持久定义：\`items\` 为有序的 \`{ lecture, blockId }\`，1..200 项。集合页签在浏览器里渲染，\`collection.open\` 经 host 意图队列代理到面板 bus（host 代理名单已含同名操作）；集合文档与全量汇总共享同一渲染管线与 32 MiB 缓存预算。

${opSection('collection.open', '按选择集开一个集合页签，页签名默认取 \`title\`。该操作走意图队列：host 入队，面板取走并调 \`openCollectionTab\` 渲染后回 ack，工具侧给 \`waitMs: 25000\` 等待结果；面板无消费者时按意图超时回 \`client-unavailable\` / \`bridge-timeout\`，不静默成功。')}
${opSection('collection.save', '保存集合定义，同标题同选择集时返回既有条目而不新建。')}
${opSection('collection.list', '分页查已保存的集合定义。')}
${opSection('collection.remove', '删除集合定义；已打开的实例不受影响。')}
${opSection('digest.renderCollection', '把选择集渲染成自包含的集合文档（同一 digest 管线的锚点、公式、toc 与 warnings 口径与全量汇总一致）。该操作是内部操作，不进工具面。')}
## 全链路示例（AI 工具序列）

1. \`math_lecture_timeline\` 调 \`action=query\`，\`kinds=['wrongbook']\`，取最近一批新增错题，得到 \`entryId\` 与块路径。
2. 把结果按讲次分组，组出 \`items\`（每条 \`{ lecture, blockId }\`）。
3. \`math_lecture_collection\` 调 \`action=open\`，带 \`title\`、\`items\` 与 \`waitMs: 25000\`。host 入队后由面板 bus 承接、渲染页签并回 ack，工具调用在 25 秒内返回 \`{ opened: true, tabId }\`；面板不在线或无消费者时按意图超时回 \`client-unavailable\` / \`bridge-timeout\`，不静默成功。
`;
}

function renderQueryUnified() {
  const unified = opByName('query.unified');
  const include = unified.input.properties.include;
  const branches = include && include.items && include.items.enum ? include.items.enum : [];
  return `${HEADER}
# 统一查询（query.unified）

一次调用同时扇出到八个分支，每行带完整层级路径（章 → 讲 → 块标签），可直接用于面板跳转或组装集合。

分支枚举：${branches.map((b) => `\`${b}\``).join('、')}。

${opSection('query.unified', '按输入文本在各分支检索；\`include\` 省略时跑默认分支集，\`limit\` 为本页全分支合计上限，按「每轮各支各取一行」轮转分配。返回 \`stats.branches\` 数组，每项带 \`type\`、\`count\`、\`quota\`、\`available\`、\`ms\` 与 \`skipped\`（无数据的标签分支置 \`skipped: "capability-unsupported"\` 并回空组，见下）。')}
${opSection('query.locate', '把「第3讲」「例三」「洛必达」这类输入解析成讲次与例题候选；裸序号按讲次升序返回候选，不带讲次上下文。')}
${opSection('query.fulltext', '全文检索，落到块级；空查询回 \`gateway/bad-request\`。')}
## 口径

- \`branches\` 的 \`count\` 之和＝本页交付行数；有候选但没进页的分支 \`quota: 0\`（空组的明确原因）；单行超预算时回 \`quota-exceeded\`。
- \`offset\` 用上一页返回的 \`nextOffset\` 续取（工具面透传；面板 RPC 参数表仍是 \`text\` / \`include\` / \`limit\`）。
- 路径元信息与 \`index.chapters\` 同源，讲次排序与目录一致。
- \`tags\` 分支的 \`skipped: "capability-unsupported"\` 只表示当前没有可汇总的标签数据（规格 §2.3 的既有空数据标记，D-42），不是标签能力不可用；tags 的五个操作与分支在存在标签时正常返回，仅未命中时不置 skipped。
`;
}

function renderUiIntent() {
  return `${HEADER}
# 面板动作与意图队列（nav / ui / state）

面板动作不直接改浏览器状态：host 把动作写成意图，面板轮询 \`intent.poll\` 取走执行，再 \`intent.ack\` 回报。工具调用可以带 \`waitMs\` 等面板执行完。

${opSection('nav.tab')}
${opSection('nav.jump')}
${opSection('nav.sideView')}
${opSection('nav.find', '篇内查找。')}
${opSection('nav.select', '定位并选中一段原文，供标记与引用。')}
${opSection('ui.set')}
${opSection('ui.toast')}
${opSection('ui.result', '把一批查询结果推成面板结果面：带 AI 徽章，关闭叉回原视图，最多 200 行，超过 200 行回 \`gateway/bad-request\`。')}
${opSection('state.current', '取最近一次上报的当前页签、视口与 UI 状态。')}
${opSection('state.snapshot', '取错题、例题、标记、书签、进度与目录的聚合快照。')}
${opSection('event.poll', '面板事件流：长轮询，waitMs 同上限 25000。')}
${opSection('intent.poll', '取走待执行的面板意图；内部操作，面板专用。')}
${opSection('intent.ack', '回报意图执行结果；内部操作，面板专用。')}
## 导航与 UI 语义（D-29 冻结）

- \`nav.sideView\` 合法取值只有 7 个：\`toc\`、\`bookmarks\`、\`marks\`、\`progress\`、\`recognition\` 是五个侧栏视图；\`examples\`、\`wrongbook\` 实际切到对应页签；\`fulltext\`、\`stats\` 已从枚举移除，不再接受。
- \`ui.set\` key=bars 的 value 是四键齐全对象 \`{query,tabs,reader,status}\`：true=显示/展开、false=折叠，与 \`state.current.ui.bars\` 同向；\`applied\` 仅在真实状态改变时为 true（同值回 \`applied:false\`）；全屏时四键有效状态均为 false，尝试修改 bars 回 \`applied:false\`（可带 blocked）且不改存储，退出全屏恢复个人设置。
- \`ui.toast\`：tone=error、显式 sticky:true 或带 action 的 toast 由客户端自绘栈常驻，直到用户手动关闭或执行 action；普通 success/info 且无 sticky/action 可走宿主短时提示；回执带 \`persistent:boolean\`。
- \`nav.jump\`：目标优先级固定 blockId > anchor > ratio；新开、隐藏或未就绪页签返回 \`found:false, pending:true\`（就绪后补跳，不是失败）；已就绪活动页仅在桥回执成功（blockId/anchor 成功、ratio 的 \`applied===true\`）时 \`found:true\`；已就绪定位失败 \`found:false,pending:false\`。
- \`nav.tab close\`：回执 \`openTabs\` 是从剩余页签同步投影的关闭后列表（不含被关页签），\`activeKey\` 是关闭后的实际活动页签；活动页签或页签集合变化即 \`changed:true\`。

## 等待与超时

- \`waitMs\` 取值 0..${INTENT_WAIT_MS_MAX}（\`INTENT_WAIT_MS_MAX\`），默认 0；给 ${INTENT_WAIT_MS_MAX} 表示“等到面板执行完或超时”。
- 队列容量 512（\`INTENT_QUEUE_CAPACITY\`）；单条载荷超过 2048 字节时截断为 \`{ truncated: true, json, originalBytes }\`。
- 面板不在线时意图留在队列，工具调用按 \`waitMs\` 超时回报，不伪造成功。
`;
}

export function renderAiDocs() {
  return new Map([
    ['README.md', renderReadme()],
    ['operations.md', renderOperations()],
    ['tools.md', renderTools()],
    ['ops/timeline.md', renderTimeline()],
    ['ops/collection.md', renderCollection()],
    ['ops/query-unified.md', renderQueryUnified()],
    ['ops/ui-intent.md', renderUiIntent()],
  ]);
}

export function writeAiDocs(outDir) {
  const docs = renderAiDocs();
  const written = [];
  for (const [rel, content] of docs) {
    const abs = path.join(outDir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, 'utf8');
    written.push(rel);
  }
  return written;
}

export function checkAiDocs(outDir) {
  const docs = renderAiDocs();
  const problems = [];
  for (const [rel, content] of docs) {
    const abs = path.join(outDir, rel);
    if (!fs.existsSync(abs)) {
      problems.push({ file: rel, kind: 'missing' });
      continue;
    }
    const onDisk = fs.readFileSync(abs, 'utf8');
    if (onDisk !== content) {
      const a = onDisk.split('\n');
      const b = content.split('\n');
      let line = 0;
      while (line < Math.max(a.length, b.length) && a[line] === b[line]) line += 1;
      problems.push({ file: rel, kind: 'drift', line: line + 1 });
    }
  }
  if (fs.existsSync(outDir)) {
    const allowed = new Set(docs.keys());
    const walk = (dir, prefix) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
          walk(path.join(dir, entry.name), rel);
          continue;
        }
        if (!/\.md$/.test(entry.name)) continue;
        if (!allowed.has(rel)) problems.push({ file: rel, kind: 'unexpected' });
      }
    };
    walk(outDir, '');
  }
  return problems;
}

const invoked = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) {
  const argv = process.argv.slice(2);
  const check = argv.includes('--check');
  const outIndex = argv.indexOf('--out');
  const outArg = outIndex >= 0 ? argv[outIndex + 1] : null;
  if (outIndex >= 0 && !outArg) {
    console.error('gen-ai-docs: --out needs a directory');
    process.exitCode = 2;
  } else {
    const outDir = path.resolve(outArg || path.join(ROOT, 'docs/ai'));
    if (check) {
      const problems = checkAiDocs(outDir);
      if (problems.length) {
        for (const problem of problems) {
          console.error(`[ai-docs] ${problem.kind}: ${problem.file}${problem.line ? ` (line ${problem.line})` : ''}`);
        }
        console.error(`[ai-docs] drift=${problems.length} — 手册与注册表不一致，重新生成`);
        process.exitCode = 1;
      } else {
        console.log(`[ai-docs] ok files=${renderAiDocs().size} drift=0`);
      }
    } else {
      const written = writeAiDocs(outDir);
      console.log(`[ai-docs] wrote ${written.length} files to ${outDir}`);
    }
  }
}
