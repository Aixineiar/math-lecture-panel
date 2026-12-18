/* NX-05 主机侧接线与 O1 行结构（21-nx-ops-spec §2.5 / §2.6 / §3.4 D152 addendum / D153 O1）。
 *
 * 覆盖三件事：
 *   ① ui.result 第十条注册表条目：client 半、channels [rpc, tool]、错误子集与副作用逐字，
 *      不生成 host Service/RPC 描述符，也不新开工具组（并入既有 math_lecture_ui）；
 *   ② host 的 client-proxy 名单登记了 ui.result：tool 通道经意图队列代理到浏览器同一条 bus
 *      （D158 认收的写作用域追认，A3 机制接线，非 ctx.tools 注册）；
 *   ③ O1（D153）空 targets 标签行：按非讲次源行出，不编造讲次，nxRow 不放宽讲次源的 pattern。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpRoot, makeService, dispatch } from './nx02-fixture.mjs';
import { seedUnified, tagEntry } from './nx03-fixture.mjs';
import { createPhase2Handlers } from '../../src/math/phase2-handlers.mjs';
import {
  ALL_MATH_LECTURE_OPERATION_SPECS,
  NX_HOST_OPERATION_NAMES,
  NX_OPERATION_SPECS,
  NX_TOOL_GROUPS,
  createMathLectureOperations,
  panelRemoteMethods,
} from '../../src/math/operations.mjs';
import { nxRow, nxTagLectureOf, NX_LECTURE_PATTERN_SOURCE } from '../../src/shared/nx-row.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function serviceOf(t, options) {
  const root = tmpRoot(t, 'mlp-nx05-');
  seedUnified(root, options);
  return makeService(root);
}
const groupOf = (data, type) => data.groups.find((group) => group.type === type);

/* ─────────── ① 注册表第十条 ─────────── */
test('NX-05① ui.result 注册表条目：client 半、channels [rpc,tool]、副作用与错误子集逐字，不生成 host 描述符', () => {
  const spec = NX_OPERATION_SPECS.find((op) => op.name === 'ui.result');
  assert.ok(spec, '§2.6 第十条 ui.result 必须在注册表内');
  assert.equal(spec.home, 'client', 'home=client（浏览器半操作）');
  assert.deepEqual(spec.channels, ['rpc', 'tool'], 'channels 只有 rpc 与 tool');
  assert.equal(spec.kind, 'write');
  assert.deepEqual(spec.errors, ['bad-request', 'client-unavailable', 'quota-exceeded'], '§2.5 errors 逐字');
  assert.deepEqual(spec.sideEffects, ['ui:queryResult', 'event:ui.result'], '§2.5 sideEffects 逐字');
  assert.deepEqual(spec.parameters, ['title', 'origin', 'rows', 'source'], '入参名取 input 属性序');
  assert.equal(spec.tool.group, 'math_lecture_ui', '并入既有 math_lecture_ui 组（§2.8：工具数不增）');
  assert.equal(spec.tool.action, 'result');
  assert.equal(NX_OPERATION_SPECS.length, 10, 'NX 十条（§1.2）');
  assert.equal(ALL_MATH_LECTURE_OPERATION_SPECS.length, 82, '全量注册表 81 + 第十条（ST-57 3d 并入六条后 76→82）');
  assert.equal(ALL_MATH_LECTURE_OPERATION_SPECS.at(-1).name, 'ui.result', '按 §2.6 表序追加在最后');

  /* client 半不生成 host 方法面；面板描述符表同样不含它（它走意图队列，不经 host RPC） */
  const panelNames = panelRemoteMethods().map(([name]) => name);
  const hostNames = ALL_MATH_LECTURE_OPERATION_SPECS.filter(
    (op) => op.home === 'host' && (op.channels.includes('service') || op.channels.includes('rpc')),
  ).map((op) => op.rpcName);
  assert.equal(panelNames.includes(spec.rpcName), false, '面板描述符表不含 uiResult');
  assert.equal(hostNames.includes(spec.rpcName), false, 'host 方法面不含 uiResult');
  assert.equal(NX_HOST_OPERATION_NAMES.length, 8, 'NX host 半仍是八条');
  /* 不新开工具组：math_lecture_ui 是 §2.8 的既有组，本波新增组仍是两个 */
  assert.deepEqual(NX_TOOL_GROUPS.map((group) => group.name).sort(), [
    'math_lecture_collection',
    'math_lecture_timeline',
  ]);
});

/* ─────────── ② host client-proxy 名单 ─────────── */
test('NX-05② phase2 client-proxy 名单登记 ui.result：tool 通道经意图队列代理，不直调浏览器', async () => {
  const seen = [];
  const handlers = createPhase2Handlers(
    {},
    {
      intentQueue: {
        request: async (op, params) => {
          seen.push({ op, params });
          return { ok: true, data: { shown: true, count: (params.rows || []).length } };
        },
        publishEvent() {},
      },
    },
  );
  assert.equal(typeof handlers['ui.result'], 'function', 'proxy 名单里有 ui.result');
  const data = await handlers['ui.result'](
    { title: 'AI 查询：例三', origin: 'ai', rows: [{ lecture: 'l1', blockId: 'l1-ex-1' }] },
    { ctx: { caller: 'tool' } },
  );
  assert.equal(seen.length, 1, '经 intentQueue.request 转发一次');
  assert.equal(seen[0].op, 'ui.result', '队列项的 op 用操作全名（§1.1：不改写方法名）');
  assert.deepEqual(data, { shown: true, count: 1 }, 'ack 的数据原样回给调用方');

  /* 端到端：host bus 派发 ui.result → handler → 队列（这里队列是桩，ack 由桩给） */
  const bus = createMathLectureOperations({}, handlers);
  const envelope = await bus.dispatch({
    v: 1,
    op: 'ui.result',
    params: { title: 'AI 查询：例三', rows: [{ lecture: 'l1', blockId: 'l1-ex-1' }] },
    ctx: { caller: 'tool' },
  });
  assert.equal(envelope.ok, true, JSON.stringify(envelope.error));
  assert.deepEqual(envelope.data, { shown: true, count: 1 });
  assert.equal(seen.length, 2, 'tool 通道同样经队列代理');

  /* 源码层口径：名单里写的是 op 全名，且注释指明这是意图队列代理（不是 ctx.tools 注册） */
  const src = fs.readFileSync(path.join(ROOT, 'src/math/phase2-handlers.mjs'), 'utf8');
  const proxy = src.slice(src.indexOf('for (const name of ['), src.indexOf('handlers[name] = async'));
  assert.ok(proxy.includes("'ui.result'"), 'client-proxy 名单逐字含 ui.result');
  assert.doesNotMatch(src, /ctx\.tools\s*(\.|\[|=)/, '不在这里注册 ctx.tools（归 TK-197）');
});

/* ─────────── ③ O1：空 targets 标签行 ─────────── */
test('NX-05③ O1 空 targets 标签行：非讲次源行（lecture:"" + lectureSource:"other"），不编造讲次', async (t) => {
  /* 纯函数：讲次派生单源，空 targets 回空串 */
  assert.equal(nxTagLectureOf({ targets: [] }), '', '空 targets 没有讲次来源');
  assert.equal(nxTagLectureOf({}), '', '缺 targets 同样没有讲次来源');
  assert.equal(nxTagLectureOf({ targets: [{ lecture: 'l2' }, { lecture: 'l3' }] }), 'l2', '取首个 target 的讲次');
  assert.equal(nxTagLectureOf({ lecture: 'l1', targets: [{ lecture: 'l2' }] }), 'l1', '条目自带讲次优先');

  /* nxRow：非讲次源行必须显式标 lectureSource:'other'，空串才放行；讲次源行不许空串 */
  const row = nxRow({ lecture: '', lectureSource: 'other', targetCount: 0, blockLabel: '易错' });
  assert.equal(row.lecture, '', '空 targets 标签行的 lecture 是空串');
  assert.equal(row.path.lectureLabel, '', 'path.lectureLabel 同样空串（D152 addendum）');
  assert.equal(row.targetCount, 0, 'targetCount 照实记 0');
  assert.throws(() => nxRow({ lecture: '', targetCount: 0 }), /lecture 不能为空/, '不标 other 的空讲次仍抛错');
  assert.throws(() => nxRow({ lecture: 'x9', lectureSource: 'other' }), /不符/, '讲次源行仍必须是 ^l[0-9]+$');
  assert.equal(NX_LECTURE_PATTERN_SOURCE, '^l[0-9]+$|^$', 'pattern 只放宽到空串（D152 addendum 逐字）');

  /* 端到端：tags 条目 targets:[] 经 query.unified 出一条合法行，不抛错、不编造讲次 */
  const service = serviceOf(t, { tags: [tagEntry({ name: '易错', targets: [] })] });
  const result = await dispatch(service, 'query.unified', { text: '易错', include: ['tags'] });
  assert.equal(result.ok, true, JSON.stringify(result.error));
  const tags = groupOf(result.data, 'tags');
  assert.equal(tags.items.length, 1, '空 targets 的标签条目仍成行（不丢条目）');
  const tagRow = tags.items[0];
  assert.equal(tagRow.lecture, '', '行内讲次为空串');
  assert.equal(tagRow.path.lectureLabel, '', 'path.lectureLabel 与行内同源（都空）');
  assert.equal(tagRow.path.chapterTitle, undefined, '无讲次就不编造章名');
  assert.equal(tagRow.targetCount, 0, 'targetCount=0');
  assert.equal(tagRow.title, '易错', '标签名照旧用 title 承载');
  /* 行结构仍只带 §3.4 的白名单字段：lectureSource 是序列化期的入参，不上 wire */
  const NX_ROW_KEYS = [
    'lecture',
    'lectureNumber',
    'lectureTitle',
    'chapterId',
    'chapterTitle',
    'blockId',
    'anchor',
    'label',
    'title',
    'snippet',
    'score',
    'entryId',
    'at',
    'op',
    'mastered',
    'color',
    'note',
    'targetCount',
    'path',
  ];
  for (const key of Object.keys(tagRow)) assert.ok(NX_ROW_KEYS.includes(key), '白名单外字段：' + key);
  assert.equal('lectureSource' in tagRow, false, 'lectureSource 不进 wire');
});
