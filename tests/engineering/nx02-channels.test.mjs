/* NX-02 验收⑤⑥＋子项②③④：service/rpc/tool 三通道同操作同结果；13 冻结别名的 wire 面逐字不变；
 * collection.open 只落注册表条目（不实现）；两个新工具组的定义（不注册 ctx.tools）；
 * 方法面差集第二步的 12/21 口径在注册表侧的自洽性。
 * 规格：21-nx-ops-spec §1.1/§2.6/§2.8/§4.2/§4.6。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ALL_MATH_LECTURE_OPERATION_SPECS,
  NX_OPERATION_SPECS,
  NX_TOOL_GROUPS,
  NX_HOST_OPERATION_NAMES,
  createMathLectureOperations,
} from '../../src/math/operations.mjs';
import { tmpRoot, seedProject, makeService, dispatch, seedTimeline, AT, NINE_ITEMS } from './nx02-fixture.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SELECTION = NINE_ITEMS.slice(0, 3);

const WIRE_SEED = [
  {
    at: AT.day1,
    kind: 'wrongbook',
    op: 'add',
    entryId: 'wb-l1-l1-ex-1',
    lecture: 'l1',
    blockId: 'l1-ex-1',
    summary: '加入 wrongbook：例1.1',
    source: 'service',
    revision: 1,
    snapshot: { id: 'wb-l1-l1-ex-1', label: '例1.1' },
  },
  {
    at: AT.day2,
    kind: 'bookmarks',
    op: 'add',
    entryId: 'bm-l2-l2-ex-2',
    lecture: 'l2',
    blockId: 'l2-ex-2',
    summary: '加入 bookmarks：例2.2',
    source: 'rpc',
    revision: 2,
    snapshot: { id: 'bm-l2-l2-ex-2', label: '例2.2' },
  },
];

/* 每个通道各自一套同构夹具：同输入下结果必须逐字相同（不是同一实例的缓存串味）。
 * 写操作会带时间戳（条目 id 的毫秒段、createdAt），比较前把这两类易变值归一。 */
function freshService(t) {
  const root = seedProject(tmpRoot(t));
  const service = makeService(root);
  seedTimeline(service.store, WIRE_SEED);
  return service;
}

const VOLATILE_ID_RE = /^col-[0-9]{13}-[0-9]{3}$/;

function stabilized(value) {
  if (Array.isArray(value)) return value.map(stabilized);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, child] of Object.entries(value)) {
      if (key === 'id' && typeof child === 'string' && VOLATILE_ID_RE.test(child)) {
        out[key] = 'col-<stamp>-<seq>';
        continue;
      }
      if (key === 'createdAt' || key === 'updatedAt') {
        out[key] = '<date-time>';
        continue;
      }
      out[key] = stabilized(child);
    }
    return out;
  }
  return value;
}

test('NX-02⑤ service / rpc / tool 三通道同操作同结果', async (t) => {
  const calls = [
    ['timeline.query', { kinds: ['wrongbook'], order: 'desc', limit: 10 }],
    ['timeline.get', { entryId: 'wb-l1-l1-ex-1', op: 'add' }],
    ['timeline.stats', { groupBy: 'kind' }],
    ['collection.list', { limit: 10 }],
    ['collection.save', { title: '三通道', items: SELECTION }],
    ['collection.remove', { id: 'col-1764590000000-001' }],
  ];
  for (const [op, params] of calls) {
    const results = [];
    for (const channel of ['service', 'rpc', 'tool']) {
      const service = freshService(t);
      const result = await dispatch(service, op, params, channel);
      assert.equal(result.ok, true, `${op}@${channel}: ${JSON.stringify(result.error)}`);
      results.push({ channel, data: result.data });
    }
    for (const channel of ['rpc', 'tool']) {
      const other = results.find((item) => item.channel === channel);
      assert.deepEqual(
        stabilized(other.data),
        stabilized(results[0].data),
        `${op}：${channel} 通道的结果与服务通道逐字相同（同定义、同信封、同错误出口；时间戳与条目 id 易变段归一后比较）`,
      );
    }
  }

  /* digest.renderCollection 的通道是 service/rpc（§2.4：不进工具通道）。 */
  const spec = ALL_MATH_LECTURE_OPERATION_SPECS.find((item) => item.name === 'digest.renderCollection');
  assert.deepEqual(spec.channels, ['service', 'rpc'], 'renderCollection 不进工具通道');
  const serviceA = freshService(t);
  const serviceB = freshService(t);
  const viaService = await dispatch(serviceA, 'digest.renderCollection', { items: SELECTION }, 'service');
  const viaRpc = await dispatch(serviceB, 'digest.renderCollection', { items: SELECTION }, 'rpc');
  assert.equal(viaService.ok, true, JSON.stringify(viaService.error));
  assert.deepEqual(viaRpc.data, viaService.data, 'renderCollection：service 与 rpc 通道同结果');
  const viaTool = await dispatch(serviceA, 'digest.renderCollection', { items: SELECTION }, 'tool');
  assert.equal(viaTool.ok, false);
  assert.equal(viaTool.error.reason, 'bad-request', '未声明的通道由总线拒绝（channel is not available）');
});

test('NX-02⑥ 13 冻结别名的名称与参数名逐字不变（wire 面）', () => {
  /* §4.2 冻结表逐字：方法名 → 参数名。顺序即冻结顺序。 */
  const FROZEN_RPC = [
    ['listLectures', []],
    ['readLecture', ['key']],
    ['readLectureFile', ['key']],
    ['readBlock', ['key', 'blockId']],
    ['query', ['text']],
    ['listExamples', ['filter']],
    ['searchFulltext', ['text', 'filter']],
    ['wrongbookSummary', []],
    ['readSidecar', ['kind']],
    ['writeSidecar', ['kind', 'data', 'expectedRevision']],
    ['recognizeFolder', ['dir']],
    ['renderDigest', ['filter']],
    ['renderDigestChunk', ['cursor']],
  ];
  const legacy = ALL_MATH_LECTURE_OPERATION_SPECS.filter((op) => op.legacy);
  assert.equal(legacy.length, 13, '冻结别名仍是 13 条');
  assert.deepEqual(
    legacy.map((op) => [op.rpcName, op.parameters]),
    FROZEN_RPC,
    '名称与参数名逐字不变（NX 波次只追加新条目，不改旧条目）',
  );
  for (const op of legacy) {
    assert.equal(op.channels.includes('rpc'), true, `${op.name} 仍在 RPC 通道`);
    assert.equal(op.home, 'host');
  }
  /* 旧别名仍走 invoke 原委托：dispatch 的 legacy 分支不套新 handler，wire 形态不变。 */
  const bus = createMathLectureOperations({ listLectures: () => ({ marker: 'legacy' }) }, {});
  assert.deepEqual(bus.invoke('catalog.list'), { marker: 'legacy' }, '旧别名仍直调原 service');
  assert.equal(bus.get('timeline.query'), undefined, '未带 handler 的实例 bus 不暴露 NX 端点（旧回滚包口径）');
});

test('NX-02 子项② collection.open：只落注册表条目，不实现', async () => {
  const spec = NX_OPERATION_SPECS.find((op) => op.name === 'collection.open');
  assert.ok(spec, 'collection.open 必须在注册表内');
  assert.equal(spec.home, 'client', '§2.6：client 半操作');
  assert.deepEqual(spec.channels, ['rpc', 'tool'], 'client 半不进 service 通道');
  assert.equal(spec.kind, 'write');
  assert.deepEqual(spec.errors, ['bad-request', 'not-found', 'client-unavailable', 'bridge-timeout', 'quota-exceeded']);
  assert.deepEqual(spec.sideEffects, ['ui:docTabs', 'rpc:digest.renderCollection', 'event:collection.open']);
  assert.equal(spec.tool.group, 'math_lecture_collection');
  assert.equal(spec.tool.action, 'open');

  /* host 方法面不生成它：§2.6「client 半不生成 host 方法」 */
  const hostNames = ALL_MATH_LECTURE_OPERATION_SPECS.filter(
    (op) => op.home === 'host' && (op.channels.includes('service') || op.channels.includes('rpc')),
  ).map((op) => op.rpcName);
  assert.equal(hostNames.includes(spec.rpcName), false, 'client 半不产生 host Service/RPC 描述符');

  /* 面板侧：注册表镜像里有条目，但 handler 未实现 → client-unavailable。
   * 口径与 phase3 的 client-home 骨架一致（面板未接新 UI 前由总线回明确 reason，不造假结果）。 */
  const { loadClientModule } = await import('../client/client-fixture.mjs');
  const { helpers } = await loadClientModule();
  const mirrored = helpers.MATH_LECTURE_OPERATION_SPECS.find((op) => op.name === 'collection.open');
  assert.ok(mirrored, '浏览器注册表镜像随构建投影带上 collection.open');
  assert.equal(mirrored.home, 'client');
  const bus = helpers.createPanelOperationBus({
    rpc: async () => {
      throw new Error('collection.open 不应走 host RPC');
    },
  });
  const missing = await bus.dispatch({ v: 1, op: 'collection.open', params: { title: 't', items: SELECTION } });
  assert.equal(missing.ok, false);
  assert.equal(missing.error.reason, 'client-unavailable', '本波不实现：面板 handler 不可用即明确拒绝');
});

test('NX-02 子项③ 两个新工具组：定义在位、不注册 ctx.tools', () => {
  assert.equal(NX_TOOL_GROUPS.length, 2, '§2.8：新增两组工具');
  const timeline = NX_TOOL_GROUPS.find((group) => group.name === 'math_lecture_timeline');
  const collection = NX_TOOL_GROUPS.find((group) => group.name === 'math_lecture_collection');
  assert.ok(timeline && collection);
  assert.equal(timeline.riskLevel, 'read');
  assert.equal(collection.riskLevel, 'write');
  assert.deepEqual(
    timeline.actions.map((action) => [action.action, action.op, action.kind]),
    [
      ['query', 'timeline.query', 'read'],
      ['get', 'timeline.get', 'read'],
      ['stats', 'timeline.stats', 'read'],
    ],
    '§2.8：math_lecture_timeline 承载 timeline 三条',
  );
  assert.deepEqual(
    collection.actions.map((action) => [action.action, action.op, action.kind]),
    [
      ['open', 'collection.open', 'write'],
      ['save', 'collection.save', 'write'],
      ['list', 'collection.list', 'read'],
      ['remove', 'collection.remove', 'write'],
    ],
    '§2.8：math_lecture_collection 承载 collection 四条（含 client 半的 open）',
  );
  /* 工具总数 20→22 的分组口径：两个新组各算一组，其余十八组零改动（本表只列新增两组）。 */
  assert.deepEqual(NX_TOOL_GROUPS.map((group) => group.name).sort(), [
    'math_lecture_collection',
    'math_lecture_timeline',
  ]);
  /* digest.renderCollection 与 digest.render 同口径：internal 且不出现在任何工具组里。 */
  const renderCollection = NX_OPERATION_SPECS.find((op) => op.name === 'digest.renderCollection');
  assert.equal(renderCollection.tool, undefined, '内部操作不挂工具');
  assert.equal(renderCollection.internal, true);

  /* 本波不注册 ctx.tools（TK-197 承载）：源码里没有实际的工具注册调用
   * （按调用形态判：`ctx.tools.` / `ctx.tools[` / `ctx.tools =`；注释里提到不算）。 */
  const sources = [path.join(ROOT, 'src/math/operations.mjs'), path.join(ROOT, 'src/plugin/math-lecture/index.js')].map(
    (file) => fs.readFileSync(file, 'utf8'),
  );
  for (const [index, source] of sources.entries()) {
    assert.doesNotMatch(source, /ctx\.tools\s*(\.|\[|=)/, `源 ${index} 不得注册 ctx.tools（归 TK-197）`);
    assert.doesNotMatch(source, /\.tools\.register\s*\(/, `源 ${index} 不得注册工具`);
  }
});

test('NX-02④ host 方法面：NX host 八条按显式曝光名单进 RPC，旧回滚口径不变', async (t) => {
  assert.equal(
    NX_HOST_OPERATION_NAMES.length,
    8,
    'NX host 半八条（timeline 3 + collection 3 + renderCollection + queryUnified）',
  );
  assert.deepEqual(
    [...NX_HOST_OPERATION_NAMES],
    [
      'timeline.query',
      'timeline.get',
      'timeline.stats',
      'collection.save',
      'collection.list',
      'collection.remove',
      'digest.renderCollection',
      'query.unified',
    ],
    '曝光名单顺序取注册表顺序（追加在尾部）',
  );

  /* 投影 bus（与 index.js 模块级同参）：NX 八条在 RPC 面，phase2/3 的 43 条不因本波被一并曝光。 */
  const projection = createMathLectureOperations({}, {}, { includePhase2: true, expose: NX_HOST_OPERATION_NAMES });
  const rpcNames = projection
    .list()
    .filter((op) => op.home === 'host' && (op.channels.includes('service') || op.channels.includes('rpc')))
    .map((op) => op.rpcName);
  assert.equal(rpcNames.length, 13 + 8, '冻结别名 13 + NX 八条 = 21（§4.2 第二步的 host 口径）');
  for (const name of [
    'timelineQuery',
    'timelineGet',
    'timelineStats',
    'collectionSave',
    'collectionList',
    'collectionRemove',
    'renderCollection',
    'queryUnified',
  ]) {
    assert.ok(rpcNames.includes(name), `投影 bus 应登记 ${name}`);
  }
  assert.equal(rpcNames.includes('queryBlocks'), false, '未在曝光名单里的 phase2 操作不被本波登记');

  /* query.unified：NX-02 只落注册表骨架，八分支扇出在 NX-03 落实现（D90 只增演进：
   * 原「回 capability-unsupported」断言随实现到位改为「可派发且给出分组结果」，覆盖不减）。 */
  assert.equal(
    ALL_MATH_LECTURE_OPERATION_SPECS.filter((op) => op.name === 'query.unified').length,
    1,
    'query.unified 条目在注册表内（§4.2 第二步 hostOnly 期望值要求）',
  );
  const service = freshService(t);
  const unified = await dispatch(service, 'query.unified', { text: '例三' }, 'rpc');
  assert.equal(unified.ok, true, JSON.stringify(unified.error));
  assert.ok(Array.isArray(unified.data.groups) && unified.data.groups.length === 8, '八分支分组齐备（NX-03）');
  assert.equal(unified.data.text, '例三');
});
