/* W19（S-22 / D47）：AI 工具实测报告 §8.1 必修 13 项（ST-40…ST-52）的回归用例。
 *
 * 本文件按 ST 分组，逐条锁「修前红、修后绿」的模型可见行为：
 *   ST-40 RPC 投影登记 70/70（intent.poll / intent.ack / state.report 等 43 条一并登记；
 *         ST-57 3d 并入六条后 64→70）
 *   ST-41 输出投影不带 undefined 值键（query.blocks / ai.collect）
 *   ST-42 content 组 lecture 别名（工具面别名 + execute 归一，wire 不动）
 *   ST-43 overlay 嵌套 op 冻结入参不再回写（validateOperationValue 先复制再校验）
 *   ST-44 edit.apply 的 op 形状进注册表，meta.describe 能展示
 *   ST-45 工具层错误信封补 reason / issues / 候选
 *   ST-46 examples 顶层 lecture/difficulty + limit/offset 分页
 *   ST-47 unified 分支配额 + offset 续取
 *   ST-48 math.get 说明本版公式内嵌 html/bodyHtml
 *   ST-49 stats.overview 三块接真数据 + tags 置空原因 + 覆盖口径
 *   ST-50 locate 单份载荷 + limit 截断
 *   ST-51 catalog.list 输出脱敏绝对路径
 *   ST-52 data.batch 回传「已提交 N 步、跳过 M 步」摘要
 *
 * 数据安全：全部夹具落系统临时目录或 tests/.tmp，不读不写真实 data/sidecar。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  ALL_MATH_LECTURE_OPERATION_SPECS,
  HOST_RPC_PROJECTION_NAMES,
  createMathLectureOperations,
  panelRemoteMethods,
} from '../../src/math/operations.mjs';
import {
  MathLectureService,
  DigestCache,
  LectureFileCache,
  createNxHandlers,
} from '../../src/plugin/math-lecture/index.js';
import { Store, EDIT_OP_SCHEMA } from '../../src/plugin/math-lecture/lib/store.mjs';
import { createPhase2Handlers } from '../../src/math/phase2-handlers.mjs';
import { createPhase3Handlers } from '../../src/math/phase3-handlers.mjs';
import { IntentQueue } from '../../src/engine/node/intent-queue.mjs';
import { makeFixture, uniqueFixtureRoot } from '../host/query-fixture.mjs';
import { TOOL_GROUPS, toolParametersFor, resolveToolAction } from '../../src/math/tool-definitions.mjs';
import { buildToolDefinitions } from '../../src/plugin/math-lecture/lib/tools.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function tmpRoot(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/* 生产形态 host service（Object.create 原型 + 真实 Store + 真实 bus），与 tk7 同口径。
 * fixture 落 tests/.tmp 的唯一目录（query-fixture 负责唯一化），不碰真实 data/。 */
function hostServiceOf(t, lectures = []) {
  const root = uniqueFixtureRoot('w19-ai-tools');
  const store = makeFixture(root, lectures);
  const service = Object.create(MathLectureService.prototype);
  service.config = {
    projectDir: root,
    lectureSourceDir: '',
    outDir: 'out',
    contentDir: 'src/content',
    sidecarDir: 'data/sidecar',
  };
  service.store = store;
  service.logger = { error() {} };
  service.digestCache = new DigestCache();
  service.lectureFileCache = new LectureFileCache();
  service.chapters = [];
  service.intentQueue = new IntentQueue();
  service.editOpSchema = EDIT_OP_SCHEMA;
  service.operationBus = createMathLectureOperations(service, {
    ...createPhase2Handlers(service, { intentQueue: service.intentQueue }),
    ...createPhase3Handlers(service, { intentQueue: service.intentQueue }),
    ...createNxHandlers(service),
  });
  service.bus = service.operationBus;
  t.after(() => service.intentQueue.dispose());
  return { service, store, root };
}

function dispatchOf(service, op, params, caller = 'tool') {
  return service.bus.dispatch({ v: 1, op, params, ctx: { caller } });
}

/* 「无损 JSON」判据：工具层拿原值与 JSON 往返值逐项比，undefined 值键在序列化时丢键即判红。 */
function assertLossless(data, label) {
  assert.deepEqual(JSON.parse(JSON.stringify(data)), data, `${label} 必须无损往返（不得带 undefined 值键）`);
}

/* 工具面桩：只记下 execute 下发的信封，不碰真实 bus。 */
function toolStub() {
  const seen = [];
  const service = {
    operationBus: {
      async dispatch(envelope) {
        seen.push(envelope);
        return { ok: true, data: { ok: true } };
      },
    },
  };
  const definitions = buildToolDefinitions(service);
  return { definitions, seen };
}

/* 最小讲义夹具：一讲两块——例题（有 label/title）＋注释（没有 label）。 */
const LECTURE_FIXTURE = [
  {
    number: 1,
    key: 'l1',
    title: '讲次1',
    chapterId: 'ch1',
    examples: [
      { id: 'ex-1', anchor: 'ex-1', label: '例1.1', title: '例题一', difficulty: 'easy', bodyHtml: '<p>题干</p>' },
    ],
    notes: [{ id: 'note-1', html: '<p>注释正文</p>' }],
  },
];

/* ─────────── ST-40：RPC 投影登记 70/70 ─────────── */
test('ST-40 投影 bus 覆盖全部 host 半条目：名集 70 条与 panelRemoteMethods 恒等', () => {
  const bus = createMathLectureOperations(
    MathLectureService.prototype,
    {},
    {
      includePhase2: true,
      expose: HOST_RPC_PROJECTION_NAMES,
    },
  );
  const projected = bus.list().map((op) => op.rpcName);
  const panel = panelRemoteMethods().map(([name]) => name);

  assert.equal(projected.length, 70, '投影 bus 必须覆盖 70 条 host RPC（修前只有 21 条；ST-57 3d 并入六条后 64→70）');
  assert.deepEqual([...projected].sort(), [...panel].sort(), '投影名集与面板描述符名集逐项相等');
  assert.equal(panel.length, 70, '面板 RPC 描述符表 70 条（冻结口径 + ST-57 3d 六条）');

  /* 浏览器实际在调的 6 条（报告 §4.3）：修前全缺，意图消费者与侧栏标签/撤销整条不通。 */
  for (const name of ['intentPoll', 'intentAck', 'stateReport', 'queryTags', 'dataRemove', 'dataUndo']) {
    assert.ok(projected.includes(name), `投影 bus 必须登记 ${name}`);
  }
  /* 原型上真的长出 RPC 方法（客户端 stub 依 Remote 描述符生成，宿主缺方法即 client-unavailable）。 */
  for (const name of ['intentPoll', 'intentAck', 'stateReport']) {
    assert.equal(
      typeof MathLectureService.prototype[name],
      'function',
      `MathLectureService.prototype.${name} 必须登记`,
    );
  }
});

test('ST-40 投影循环仍由 bus.list() 驱动且 markRemote 调用形态逐字（tk167:65 静态门禁）', () => {
  const host = fs.readFileSync(path.join(ROOT, 'src/plugin/math-lecture/index.js'), 'utf8');
  assert.match(host, /for \(const op of \w+\.list\(\)\)/, '循环形态保持 for (const op of <bus>.list())');
  assert.match(
    host,
    /markRemote\(MathLectureService\.prototype, op\.rpcName, op\.rpcName\)/,
    'markRemote 调用逐字不动',
  );
  assert.match(host, /expose: HOST_RPC_PROJECTION_NAMES/, '曝光名单取单源 70 条清单');
  assert.equal(HOST_RPC_PROJECTION_NAMES.length, 70, '单源清单 70 条');
  /* 常量与注册表同源：就是 home=host 且 channels 含 service/rpc 的全部条目。 */
  const expected = ALL_MATH_LECTURE_OPERATION_SPECS.filter(
    (op) => op.home === 'host' && (op.channels.includes('service') || op.channels.includes('rpc')),
  ).map((op) => op.name);
  assert.deepEqual([...HOST_RPC_PROJECTION_NAMES], expected);
});

/* ST-40 的消费面桩：原型上的 RPC 方法真的能派发到实例 bus（意图消费者与状态回页签）。 */
test('ST-40 原型 RPC 可真正派发：intentPoll 取意图、stateReport→stateCurrent 回页签视口', async (t) => {
  const { service } = hostServiceOf(t, LECTURE_FIXTURE);

  const intents = [{ seq: 1, op: 'ui.toast', params: { text: 'hi' } }];
  const originalIntentPoll = service.intentQueue.pollIntents.bind(service.intentQueue);
  service.intentQueue.pollIntents = (params) => ({
    items: intents.slice(0, params.limit || 32),
    nextSeq: intents.length,
  });
  const polled = await service.intentPoll(0, 0, 32);
  assert.deepEqual(polled.items, intents, 'intentPoll 经原型方法派发到实例 bus 并取到意图');
  service.intentQueue.pollIntents = originalIntentPoll;

  /* RPC 方法按位置传参：stateReport(at, activeTab, openTabs, viewport, ui)。 */
  const activeTab = { kind: 'lecture', key: 'l1' };
  const reported = await service.stateReport(
    new Date().toISOString(),
    activeTab,
    [{ kind: 'lecture', key: 'l1' }],
    { scrollRatio: 0.2, visibleBlocks: [], selection: null },
    {},
  );
  assert.equal(reported.accepted, true, 'stateReport 经原型方法落态');
  const current = await service.stateCurrent(60000);
  assert.equal(current.activeTab.kind, 'lecture', 'state.current 回页签');
  assert.equal(current.activeTab.key, 'l1');
  assert.equal(current.viewport.scrollRatio, 0.2, 'state.current 回视口');
});

/* ─────────── ST-41：输出投影不带 undefined 值键 ─────────── */
test('ST-41 query.blocks 默认类型（card/note/fbox/summary）不再带 undefined 的 label', async (t) => {
  const { service } = hostServiceOf(t, LECTURE_FIXTURE);
  /* 不传 type：默认四类，note 块没有 label。修前 label:undefined → 工具层判非无损 JSON。 */
  const result = await dispatchOf(service, 'query.blocks', { limit: 2 });
  assert.equal(result.ok, true, JSON.stringify(result.error));
  assert.ok(result.data.items.length > 0, '默认查询必须能出块');
  assertLossless(result.data, 'query.blocks');
  const noteRow = result.data.items.find((row) => row.type === 'note');
  assert.ok(noteRow, '夹具里的 note 块必须被查到');
  assert.equal(noteRow.label, '', '缺 label 的块补空串而不是 undefined');
  assert.equal(noteRow.title, 'note', 'title 照旧取块标题');
});

test('ST-41 ai.collect 带书签：不存在的 quote/color 键被剔除，整封可无损序列化', async (t) => {
  const { service, store } = hostServiceOf(t, LECTURE_FIXTURE);
  store.writeSidecar(
    'bookmarks',
    () => ({
      schemaVersion: '1.0.0',
      kind: 'bookmarks',
      entries: [
        {
          id: 'bm-l1-l1-ex-1',
          lecture: 'l1',
          blockId: 'l1-ex-1',
          anchor: 'ex-1',
          title: '书签',
          note: '',
          createdAt: '2026-12-01T00:00:00.000Z',
        },
      ],
    }),
    0,
  );
  store.writeSidecar(
    'marks',
    () => ({
      schemaVersion: '1.0.0',
      kind: 'marks',
      entries: [
        {
          id: 'mk-l1-1',
          lecture: 'l1',
          blockId: 'l1-ex-1',
          quote: '题干',
          color: 'green',
          note: '',
          createdAt: '2026-12-01T00:00:00.000Z',
        },
      ],
    }),
    0,
  );

  const result = await dispatchOf(service, 'ai.collect', { include: ['bookmarks', 'marks'] });
  assert.equal(result.ok, true, JSON.stringify(result.error));
  assertLossless(result.data, 'ai.collect');
  const bookmark = result.data.items.find((item) => item.source === 'bookmarks');
  const mark = result.data.items.find((item) => item.source === 'marks');
  assert.ok(bookmark && mark);
  assert.equal('quote' in bookmark, false, '书签没有 quote 键（不当 undefined 下发）');
  assert.equal('color' in bookmark, false, '书签没有 color 键');
  assert.equal('anchor' in mark, false, '标记没有 anchor 键');
  assert.equal(bookmark.anchor, 'ex-1');
  assert.equal(mark.color, 'green');
  assert.equal(mark.quote, '题干');
});

/* ─────────── ST-42：content 组 lecture 别名 ─────────── */
test('ST-42 content 组 exec/ block 接受 lecture 并归一成 key（工具面别名，wire 不动）', async () => {
  const { definitions, seen } = toolStub();
  const content = definitions.find((def) => def.name === 'math_lecture_content');

  await content.execute({ action: 'read', lecture: 'l7' });
  assert.equal(seen[0].op, 'catalog.read');
  assert.deepEqual(seen[0].params, { key: 'l7' }, 'lecture 归一成 key，不把别名透给 handler');

  await content.execute({ action: 'block', lecture: 'l3', blockId: 'l3-note-1' });
  assert.equal(seen[1].op, 'catalog.block');
  assert.deepEqual(seen[1].params, { key: 'l3', blockId: 'l3-note-1' });

  /* 显式 key 优先：两种写法同时给时按 wire 参数走。 */
  await content.execute({ action: 'read', key: 'l9', lecture: 'l7' });
  assert.deepEqual(seen[2].params, { key: 'l9' });

  /* blocks / math 自己的 lecture 参数不被改写。 */
  await content.execute({ action: 'blocks', lecture: 'l7', limit: 2 });
  assert.equal(seen[3].op, 'query.blocks');
  assert.deepEqual(seen[3].params, { lecture: 'l7', limit: 2 });
  assert.equal('key' in seen[3].params, false);

  /* 工具 schema 里 lecture 键在位且有别名说明；注册表 parameters 未增键。 */
  const contentGroup = TOOL_GROUPS.find((group) => group.name === 'math_lecture_content');
  const params = toolParametersFor(contentGroup);
  assert.match(params.properties.lecture.description, /key/);
  assert.match(params.properties.lecture.description, /\^l\[0-9\]\+\$/);
  const readSpec = ALL_MATH_LECTURE_OPERATION_SPECS.find((op) => op.name === 'catalog.read');
  assert.deepEqual(readSpec.parameters, ['key'], '注册表 wire 参数逐字不变（tk167 冻结面）');
});

/* ─────────── ST-43：overlay 嵌套 op 冻结入参不再回写 ─────────── */
function deepFreeze(value) {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

const EDIT_AT = '2026-12-09T13:25:10.000Z';
const EDIT_OPS = [
  [
    'create-block',
    {
      opId: 'op-create',
      lecture: 'l1',
      op: 'create-block',
      at: EDIT_AT,
      blockId: 'l1-new',
      create: { type: 'note', parent: null, order: 3, content: '<p>新块</p>' },
    },
  ],
  [
    'update-block',
    {
      opId: 'op-update',
      lecture: 'l1',
      op: 'update-block',
      at: EDIT_AT,
      blockId: 'l1-ex-1',
      update: { title: '改过的标题' },
    },
  ],
  [
    'convert-type',
    {
      opId: 'op-convert',
      lecture: 'l1',
      op: 'convert-type',
      at: EDIT_AT,
      blockId: 'l1-ex-1',
      convert: { toType: 'note' },
    },
  ],
  [
    'edit-latex',
    {
      opId: 'op-latex',
      lecture: 'l1',
      op: 'edit-latex',
      at: EDIT_AT,
      blockId: 'l1-ex-1',
      latex: { mathIndex: 0, latex: 'x^2' },
    },
  ],
];

test('ST-43 overlay 四种嵌套 op 经工具通道冻结入参不再抛 readonly（delete-block 不回归）', async (t) => {
  const { service } = hostServiceOf(t, LECTURE_FIXTURE);
  for (const [kind, op] of EDIT_OPS) {
    const result = await dispatchOf(service, 'edit.apply', { lecture: 'l1', op: deepFreeze({ ...op }) });
    assert.equal(result.ok, true, `${kind}: ${JSON.stringify(result.error)}`);
    assert.equal(result.data.opId, op.opId);
  }
  /* delete-block（修前唯一能过的一种）照旧通过。 */
  const removal = await dispatchOf(service, 'edit.apply', {
    lecture: 'l1',
    op: deepFreeze({ opId: 'op-delete', lecture: 'l1', op: 'delete-block', at: EDIT_AT, blockId: 'l1-ex-1' }),
  });
  assert.equal(removal.ok, true, JSON.stringify(removal.error));

  const listed = await dispatchOf(service, 'edit.list', { lecture: 'l1' });
  assert.equal(listed.ok, true, JSON.stringify(listed.error));
  assert.deepEqual(
    listed.data.ops.map((item) => item.op),
    ['create-block', 'update-block', 'convert-type', 'edit-latex', 'delete-block'],
    '五种 op 按提交顺序落盘',
  );
});

test('ST-43 validateOperationValue 对嵌套冻结对象先复制再回写，原入参零改动', async () => {
  const { validateOperationValue } = await import('../../src/engine/node/ai-bus.mjs');
  const schema = {
    type: 'object',
    properties: { nested: { type: 'object', properties: { value: { type: 'string' } } } },
    additionalProperties: false,
  };
  const input = deepFreeze({ nested: { value: 'x' } });
  const checked = validateOperationValue(schema, input, '$.op', false);
  assert.equal(checked.ok, true);
  assert.equal(checked.value.nested.value, 'x', '值原样保留');
  assert.notEqual(checked.value, input, '返回复制件，不回写冻结入参');
  assert.equal(Object.isFrozen(checked.value), false, '返回的对象可继续被上层使用');
});

/* ─────────── ST-44：edit.apply 的 op 形状进注册表 ─────────── */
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

test('ST-44 edit.apply 的 op 形状进注册表：五种 op 枚举与嵌套键可展示', async (t) => {
  const spec = ALL_MATH_LECTURE_OPERATION_SPECS.find((op) => op.name === 'edit.apply');
  const opSchema = spec.input.properties.op;
  assert.deepEqual(opSchema.required, ['opId', 'lecture', 'op', 'at'], '根层四个必填键');
  assert.deepEqual(
    opSchema.properties.op.enum,
    ['create-block', 'update-block', 'delete-block', 'convert-type', 'edit-latex'],
    '五种 op 枚举',
  );
  assert.deepEqual(opSchema.properties.convert.properties.toType.enum, EDIT_BLOCK_TYPES, '类型转换的块类型枚举');
  /* D-39/D-40：嵌套 required 不再进总线投影（否则缺失先被总线判 bad-request）；必填/条件
   * 由 handler 的 EDIT_OP_SCHEMA 契约统一判 invalid-entry，契约镜像仍保留原有 required。 */
  assert.deepEqual(opSchema.properties.create.required, [], '嵌套 required 不进总线投影');
  assert.deepEqual(opSchema.properties.latex.required, [], '嵌套 required 不进总线投影');
  assert.deepEqual(
    EDIT_OP_SCHEMA.properties.create.required,
    ['type', 'parent', 'order', 'content'],
    'create 的四个必填键仍在 store 契约镜像',
  );
  assert.deepEqual(EDIT_OP_SCHEMA.properties.latex.required, ['latex'], 'edit-latex 必带 latex 仍在 store 契约镜像');
  assert.equal(EDIT_OP_SCHEMA.anyOf.length, 5, '五类 op 条件必填 anyOf 五分支');
  assert.equal(opSchema.additionalProperties, true, '根层额外键仍交 handler 判 invalid-entry（分类不变）');

  /* 工具面同样能看到形状（DSH 子集投影，约束降级进 description）。 */
  const overlay = TOOL_GROUPS.find((group) => group.name === 'math_lecture_overlay');
  const opParam = toolParametersFor(overlay).properties.op;
  assert.deepEqual(opParam.properties.op.enum, [...opSchema.properties.op.enum]);
  assert.ok(opParam.properties.create && opParam.properties.convert && opParam.properties.latex);
  assert.equal(opParam.properties.blockId.pattern, undefined, 'pattern 不进线上 schema（降级进 description）');
  assert.match(opParam.properties.blockId.description, /\^l\[0-9\]\+-/);

  /* meta.describe 能展示；format=zod-source 只串化同一份 JSON Schema（description 已写明）。 */
  const { service } = hostServiceOf(t);
  const described = await dispatchOf(service, 'meta.describe', { op: 'edit.apply' });
  assert.equal(described.ok, true, JSON.stringify(described.error));
  assert.deepEqual(described.data.input.properties.op.properties.op.enum, [...opSchema.properties.op.enum]);
  const zod = await dispatchOf(service, 'meta.describe', { op: 'edit.apply', format: 'zod-source' });
  assert.equal(zod.ok, true, JSON.stringify(zod.error));
  assert.equal(typeof zod.data.input, 'string', 'zod-source 只把 JSON Schema 串化成字符串');
  assert.deepEqual(JSON.parse(zod.data.input), described.data.input, '串化内容与 json-schema 档同一份');
  assert.match(spec.description.zh, /invalid-entry/, '注册表 description 说明条件必填仍由契约判');
  assert.match(spec.description.en, /invalid-entry/);
});

/* ─────────── ST-45：工具层错误信封补 reason / issues / 候选 ─────────── */
async function toolCallRejects(service, groupName, args) {
  const definition = buildToolDefinitions(service).find((def) => def.name === groupName);
  assert.ok(definition, `工具组 ${groupName} 存在`);
  try {
    await definition.execute(args);
  } catch (err) {
    return err;
  }
  assert.fail(`${groupName} 的非法调用必须被拒`);
}

test('ST-45 四类参数错误在工具层可见：reason + issues + 候选枚举', async (t) => {
  const { service } = hostServiceOf(t, LECTURE_FIXTURE);

  /* ① 缺 result：bus 的 bad-request issues 原样带进工具消息。 */
  await toolCallRejects(service, 'math_lecture_wrongbook', { action: 'grade', id: 'wb-l1-l1-ex-1' }).then((err) => {
    assert.equal(err.reason, 'bad-request', 'reason 仍是 bad-request（分类不变）');
    assert.match(err.message, /reason: bad-request/);
    assert.match(err.message, /\$\.params\.result: required/, 'issues 指出缺哪个键');
  });

  /* ② 未知 action：回合法 action 枚举。 */
  await toolCallRejects(service, 'math_lecture_stats', { action: 'bogus' }).then((err) => {
    assert.equal(err.reason, 'bad-request');
    assert.match(err.message, /unknown action for math_lecture_stats: bogus/);
    assert.match(err.message, /合法 action: overview/);
  });

  /* ③ meta.describe 传错 op：host 消息逐字不变，工具消息补相近 op 与合法域。 */
  await toolCallRejects(service, 'math_lecture_meta', { action: 'describe', op: 'query.nope' }).then((err) => {
    assert.equal(err.reason, 'op-unknown');
    assert.match(err.message, /unknown operation: query\.nope/, 'host 侧消息逐字不动');
    assert.match(err.message, /相近 op: query\.locate/);
    assert.match(err.message, /合法 op 域: .*catalog/);
  });

  /* ④ overlay.apply 错 op 形状：契约 issues（或 schema 输入 issues）可见。 */
  const rogueOp = {
    opId: 'e1',
    lecture: 'l1',
    op: 'update-block',
    at: EDIT_AT,
    blockId: 'l1-ex-1',
    update: { title: 'x' },
    rogue: true,
  };
  await toolCallRejects(service, 'math_lecture_overlay', { action: 'apply', lecture: 'l1', op: rogueOp }).then(
    (err) => {
      assert.equal(err.reason, 'invalid-entry');
      assert.match(err.message, /edit op fails edit-ops contract/);
      assert.match(err.message, /rogue/, 'issues 指出多余键名');
    },
  );
});

/* ─────────── ST-46：examples 顶层筛选 + limit/offset 分页 ─────────── */
function examplesFixture() {
  const difficulties = ['easy', 'medium', 'hard'];
  return [
    {
      number: 1,
      key: 'l1',
      title: '讲次1',
      chapterId: 'ch1',
      examples: Array.from({ length: 30 }, (unused, index) => ({
        id: `ex-${index + 1}`,
        anchor: `ex-${index + 1}`,
        label: `例1.${index + 1}`,
        title: `例题${index + 1}`,
        difficulty: difficulties[index % 3],
        bodyHtml: `<p>题干 ${index + 1}</p>`,
      })),
      notes: [],
    },
    {
      number: 2,
      key: 'l2',
      title: '讲次2',
      chapterId: 'ch1',
      examples: [
        { id: 'ex-1', anchor: 'ex-1', label: '例2.1', title: '例题一', difficulty: 'hard', bodyHtml: '<p>题干</p>' },
        { id: 'ex-2', anchor: 'ex-2', label: '例2.2', title: '例题二', difficulty: 'easy', bodyHtml: '<p>题干</p>' },
      ],
      notes: [],
    },
  ];
}

test('ST-46 examples 顶层 lecture/difficulty 生效，默认 20 条并给 nextOffset', async (t) => {
  const { service } = hostServiceOf(t, examplesFixture());
  const examples = buildToolDefinitions(service).find((def) => def.name === 'math_lecture_examples');

  /* 修前：顶层 lecture 被丢弃 → 回 32 条全量。 */
  const l2 = await examples.execute({ action: 'list', lecture: 'l2' });
  assert.equal(l2.total, 2, 'total 仍是筛选后的全量条数');
  assert.deepEqual(
    l2.items.map((item) => `${item.lecture}:${item.blockId}`),
    ['l2:l2-ex-1', 'l2:l2-ex-2'],
    '只回 l2 的例题',
  );
  assert.equal(l2.offset, 0);
  assert.equal(l2.limit, 20);
  assert.equal(l2.nextOffset, null);

  const hard = await examples.execute({ action: 'list', lecture: 'l1', difficulty: 'hard' });
  assert.equal(hard.total, 10, 'l1 的 hard 例题 10 条');
  assert.ok(hard.items.every((item) => item.difficulty === 'hard'));

  /* 默认 20 条一页；offset 续取最后 10 条。 */
  const first = await examples.execute({ action: 'list', lecture: 'l1' });
  assert.equal(first.items.length, 20, '默认每页 20 条');
  assert.equal(first.total, 30);
  assert.equal(first.truncated, true);
  assert.equal(first.nextOffset, 20, 'nextOffset＝已交付条数');
  const second = await examples.execute({ action: 'list', lecture: 'l1', offset: first.nextOffset });
  assert.equal(second.items.length, 10);
  assert.equal(second.nextOffset, null, '最后一页 nextOffset 为 null');
  assert.deepEqual(
    [...first.items, ...second.items].map((item) => item.blockId),
    Array.from({ length: 30 }, (unused, index) => `l1-ex-${index + 1}`),
    '两页拼起来恰好是全部 30 条，无重无漏',
  );

  /* 显式 filter 优先：顶层 lecture 不覆盖调用方写在 filter 里的筛选。 */
  const explicit = await examples.execute({ action: 'list', filter: { lecture: 'l2' }, lecture: 'l1' });
  assert.deepEqual(
    explicit.items.map((item) => item.lecture),
    ['l2', 'l2'],
    'filter.lecture 优先于顶层 lecture（旧传法不回归）',
  );
  /* 工具 schema 暴露四个新键，且 examples 描述不再写「不支持分页」。 */
  const group = TOOL_GROUPS.find((item) => item.name === 'math_lecture_examples');
  const params = toolParametersFor(group);
  for (const key of ['lecture', 'difficulty', 'limit', 'offset']) {
    assert.ok(params.properties[key], `examples 工具面必须有 ${key} 参数`);
  }
  assert.equal(params.properties.limit.type, 'integer');
  assert.doesNotMatch(group.description, /不支持章、关键字与分页/);
  assert.match(group.description, /nextOffset/);
});

/* ─────────── ST-47：unified 分支配额 + offset 续取 ─────────── */
function seedUnifiedSidecars(store) {
  store.writeSidecar(
    'bookmarks',
    () => ({
      schemaVersion: '1.0.0',
      kind: 'bookmarks',
      entries: [
        {
          id: 'bm-l1-l1-ex-1',
          lecture: 'l1',
          blockId: 'l1-ex-1',
          anchor: 'ex-1',
          title: '题干书签',
          note: '',
          createdAt: '2026-12-01T00:00:00.000Z',
        },
      ],
    }),
    0,
  );
  store.writeSidecar(
    'marks',
    () => ({
      schemaVersion: '1.0.0',
      kind: 'marks',
      entries: [
        {
          id: 'mk-l1-1',
          lecture: 'l1',
          blockId: 'l1-ex-1',
          quote: '题干',
          color: 'green',
          note: '',
          createdAt: '2026-12-01T00:00:00.000Z',
        },
      ],
    }),
    0,
  );
  store.writeSidecar(
    'wrongbook',
    () => ({
      schemaVersion: '1.0.0',
      kind: 'wrongbook',
      entries: [
        {
          id: 'wb-l1-l1-ex-1',
          lecture: 'l1',
          blockId: 'l1-ex-1',
          label: '题干',
          addedAt: '2026-12-01T00:00:00.000Z',
          mastered: false,
          review: { stage: 0, lapses: 0, dueAt: '2026-12-02T00:00:00.000Z' },
        },
      ],
    }),
    0,
  );
}

const unifiedKey = (type, row) => `${type}:${row.blockId || row.entryId || row.lecture || row.title || ''}`;
function unifiedRows(data) {
  return data.groups.flatMap((group) => group.items.map((row) => unifiedKey(group.type, row)));
}
const groupOfType = (data, type) => data.groups.find((group) => group.type === type);
const branchOfType = (data, type) => data.stats.branches.find((branch) => branch.type === type);

test('ST-47 unified 小 limit 轮转均配：fulltext 不被 examples 吃光，空配额有明确原因', async (t) => {
  const { service, store } = hostServiceOf(t, LECTURE_FIXTURE);
  seedUnifiedSidecars(store);

  /* 「题干」同时命中 examples / fulltext / bookmarks / marks / wrongbook 五个分支。 */
  const limited = await dispatchOf(service, 'query.unified', { text: '题干', limit: 3 });
  assert.equal(limited.ok, true, JSON.stringify(limited.error));
  assert.equal(limited.data.total, 3, 'limit 仍是本页全分支合计上限');
  assert.equal(limited.data.truncated, true, '还有候选没进页');
  assert.equal(limited.data.groups.length, 8, '八分支骨架都在（空组也占位）');
  assert.ok(
    groupOfType(limited.data, 'fulltext').items.length >= 1,
    'fulltext 必须拿到配额（修前被 examples 按分支顺序吃光）',
  );
  assert.ok(groupOfType(limited.data, 'examples').items.length >= 1);

  /* 配额字段：拿 0 配额但有候选的分支给出 quota=0/available>0 的明确空因。 */
  const starved = limited.data.stats.branches.filter((branch) => branch.available > 0 && branch.count === 0);
  assert.ok(starved.length > 0, 'limit 3 小于有候选的分支数时，必有分支拿 0 配额');
  for (const branch of starved) assert.equal(branch.quota, 0, '空因是配额为 0，不是能力缺席');
  assert.equal(
    limited.data.stats.branches.reduce((sum, branch) => sum + branch.count, 0),
    limited.data.total,
    '分支计数之和＝本页行数',
  );
  /* 工具面 schema 暴露 offset；wire 参数逐字不变。 */
  const lookup = TOOL_GROUPS.find((group) => group.name === 'math_lecture_lookup');
  assert.ok(toolParametersFor(lookup).properties.offset, 'lookup 工具面有 offset 参数');
  const unifiedSpec = ALL_MATH_LECTURE_OPERATION_SPECS.find((op) => op.name === 'query.unified');
  assert.deepEqual(unifiedSpec.parameters, ['text', 'include', 'limit'], '面板 wire 参数逐字不变');
});

test('ST-47 unified offset 续取：两页拼起来不重不漏，nextOffset 配套', async (t) => {
  const { service, store } = hostServiceOf(t, LECTURE_FIXTURE);
  seedUnifiedSidecars(store);

  const first = await dispatchOf(service, 'query.unified', { text: '题干', limit: 2 });
  assert.equal(first.ok, true, JSON.stringify(first.error));
  assert.equal(first.data.total, 2);
  assert.equal(first.data.nextOffset, 2, 'nextOffset＝offset+本页行数');

  /* 走工具面 execute：offset 由 paramsForAction 透传进 envelope（wire 不声明它）。 */
  const lookupTool = buildToolDefinitions(service).find((def) => def.name === 'math_lecture_lookup');
  const second = await lookupTool.execute({
    action: 'unified',
    text: '题干',
    limit: 2,
    offset: first.data.nextOffset,
  });
  assert.equal(second.total, 2);
  assert.equal(second.nextOffset, 4);

  const window = await dispatchOf(service, 'query.unified', { text: '题干', limit: 4 });
  assert.equal(window.data.total, 4);
  const paged = [...unifiedRows(first.data), ...unifiedRows(second)];
  assert.deepEqual(paged, unifiedRows(window.data), '两页拼起来＝一次取 4 行的窗口（顺序一致）');
  assert.equal(new Set(paged).size, paged.length, '续取不重复');
  assert.ok(
    paged.some((key) => key.startsWith('fulltext:')),
    '续取窗口里 fulltext 仍有代表',
  );

  /* 服务通道同样接受 offset（只影响本页起点，不产生 nextOffset）。 */
  const servicePage = await dispatchOf(service, 'query.unified', { text: '题干', limit: 2, offset: 2 }, 'service');
  assert.equal(servicePage.ok, true, JSON.stringify(servicePage.error));
  assert.deepEqual(unifiedRows(servicePage.data), unifiedRows(second), '同一 offset 在服务通道取到同一页');
  assert.equal(servicePage.data.nextOffset, null, '服务通道不给 nextOffset（口径不变）');
});

/* ─────────── ST-48：math.get 明示本版公式内嵌 html/bodyHtml ─────────── */
const MATH_FIXTURE = [
  {
    number: 1,
    key: 'l1',
    title: '讲次1',
    chapterId: 'ch1',
    examples: [
      {
        id: 'ex-1',
        anchor: 'ex-1',
        label: '例1.1',
        title: '例题一',
        difficulty: 'easy',
        bodyHtml: '<p>求 $x^2$ 的导数</p>',
      },
    ],
    notes: [{ id: 'note-1', title: '注释', html: '<p>由 $\\lim_{x\\to 0}\\frac{\\sin x}{x}=1$ 可得</p>' }],
  },
];

test('ST-48 math.get 对无独立 math 片的块回说明（math:[] + note），有 content html 公式时照常取', async (t) => {
  const { service } = hostServiceOf(t, MATH_FIXTURE);

  /* 例题的公式在 bodyHtml 里：handler 只扫 content[].html，空取数必须说明口径。 */
  const example = await dispatchOf(service, 'math.get', { lecture: 'l1', blockId: 'l1-ex-1' });
  assert.equal(example.ok, true, JSON.stringify(example.error));
  assert.deepEqual(example.data.math, [], '本版没有独立 math 片');
  assert.match(example.data.note, /bodyHtml/, 'note 指明公式内嵌位置');
  assert.match(example.data.note, /content\.block/, 'note 给出替代取法');
  assert.match(example.data.note, /\$\.\.\.\$/, 'note 说明 $...$ 形态');

  /* content[].html 里的公式照常取（口径没变）。 */
  const note = await dispatchOf(service, 'math.get', { lecture: 'l1', blockId: 'l1-note-1' });
  assert.equal(note.ok, true, JSON.stringify(note.error));
  assert.equal(note.data.math.length, 1);
  assert.match(note.data.math[0].latex, /sin/);
  assert.equal('note' in note.data, false, '有公式时不加说明键');

  /* mathIndex 越界仍是 not-found（既有行为不回归）。 */
  const bad = await dispatchOf(service, 'math.get', { lecture: 'l1', blockId: 'l1-ex-1', mathIndex: 0 });
  assert.equal(bad.ok, false);
  assert.equal(bad.error.reason, 'not-found');

  /* action 保留：math.get 仍在工具面与注册表里（72/82 计数不动）。 */
  const spec = ALL_MATH_LECTURE_OPERATION_SPECS.find((op) => op.name === 'math.get');
  assert.ok(spec);
  const content = TOOL_GROUPS.find((group) => group.name === 'math_lecture_content');
  assert.ok(content.ops.includes('math.get'));
  assert.match(spec.description.zh, /note/);
});

/* ─────────── ST-49：stats.overview 三块接真数据 ─────────── */
test('ST-49 stats.overview review/activity 接真数据，tags 读 sidecar 真实条目数，lecturesRead 口径写明', async (t) => {
  const { service } = hostServiceOf(t, LECTURE_FIXTURE);

  /* 走真实写路径：wrongbook.add → grade（stage 1，3 天后到期）、progress.set（0.5）。 */
  const added = await dispatchOf(service, 'wrongbook.add', {
    lecture: 'l1',
    blockId: 'l1-ex-1',
    label: '例1.1',
    difficulty: 'medium',
  });
  assert.equal(added.ok, true, JSON.stringify(added.error));
  const graded = await dispatchOf(service, 'wrongbook.grade', { id: 'wb-l1-l1-ex-1', result: 'correct' });
  assert.equal(graded.ok, true, JSON.stringify(graded.error));
  const progress = await dispatchOf(service, 'progress.set', {
    lecture: 'l1',
    blockId: 'l1-ex-1',
    scrollRatio: 0.5,
  });
  assert.equal(progress.ok, true, JSON.stringify(progress.error));

  const stats = await dispatchOf(service, 'stats.overview', {
    include: ['counts', 'mastery', 'coverage', 'review', 'activity'],
  });
  assert.equal(stats.ok, true, JSON.stringify(stats.error));
  const data = stats.data;

  /* review：dueNext 取真数据（修前恒 []），stageHistogram 按阶段计数（修前恒 {}）。 */
  assert.equal(data.review.dueNext.length, 1, '到期队列有 1 条（判分后 stage 1，3 天后到期）');
  assert.equal(data.review.dueNext[0].id, 'wb-l1-l1-ex-1');
  assert.equal(data.review.dueNext[0].stage, 1);
  assert.equal(data.review.dueNextTotal, 1);
  assert.deepEqual(data.review.stageHistogram, { 1: 1 }, '阶段直方图接错题真数据');
  assert.equal(data.review.dueToday, 0, '3 天后到期不算今天');

  /* days 窗口：默认 7 天含 3 天后到期；1 天窗口不含。 */
  const narrow = await dispatchOf(service, 'stats.overview', { include: ['review'], days: 1 });
  assert.equal(narrow.data.review.dueNext.length, 0, 'days 窗口生效');
  assert.equal(narrow.data.review.stageHistogram[1], 1, '阶段直方图不受 days 影响');

  /* activity：接 timeline（修前恒 []），按时间倒序带 kind/op/at。 */
  assert.ok(data.activity.length >= 3, `近期活动至少 3 条（实得 ${data.activity.length}）`);
  assert.ok(data.activity.some((event) => event.kind === 'wrongbook'));
  assert.ok(data.activity.some((event) => event.kind === 'progress'));
  for (const event of data.activity) {
    assert.equal(typeof event.at, 'string');
    assert.equal(typeof event.kind, 'string');
    assert.equal(typeof event.op, 'string');
  }
  assert.deepEqual(
    [...data.activity].map((event) => event.at),
    [...data.activity]
      .map((event) => event.at)
      .sort()
      .reverse(),
    '活动按时间倒序',
  );

  /* coverage：lecturesRead 是「读完」口径（strategy 0.99），当前 0.5 → 0。 */
  assert.equal(data.coverage.lecturesRead, 0, '0.5 的进度不算读完');
  assert.equal(data.coverage.lecturesTotal, 1);
  assert.equal(data.coverage.avgRatio, 0.5);

  /* ST-57 3d（D61 订正）：tags 面已落地，counts.tags.total 读 tags sidecar 的真实条目数。
   * 走真实写路径收一条标签（tags.upsert），total 必须跟着变 1，且不再有 reason 字段。 */
  const tagged = await dispatchOf(service, 'tags.upsert', {
    name: '易错',
    targets: [{ lecture: 'l1', blockId: 'l1-ex-1' }],
  });
  assert.equal(tagged.ok, true, JSON.stringify(tagged.error));
  const stats2 = await dispatchOf(service, 'stats.overview', {});
  assert.equal(stats2.ok, true);
  assert.equal(stats2.data.counts.tags.total, 1, 'tags.total 跟随 tags sidecar 的真实条目数');
  assert.equal('reason' in stats2.data.counts.tags, false, 'tags 已落地，不得再回「未落地」reason');

  /* 口径写进注册表与工具描述。 */
  const spec = ALL_MATH_LECTURE_OPERATION_SPECS.find((op) => op.name === 'stats.overview');
  assert.match(spec.description.zh, /0\.99/, 'description 写明 lecturesRead 口径');
  assert.match(spec.description.zh, /tags/, 'description 写明 tags 口径');
  assert.doesNotMatch(spec.description.zh, /恒 0/, 'description 不得再写 tags 恒 0');
  const statsGroup = TOOL_GROUPS.find((group) => group.name === 'math_lecture_stats');
  assert.match(statsGroup.description, /0\.99/);
  assert.match(statsGroup.description, /tags\.total/);
  assert.doesNotMatch(statsGroup.description, /恒 0/, '工具描述不得再写 tags.total 恒 0');
});

/* ─────────── ST-50：locate 单份载荷 + limit 真实截断 ─────────── */
test('ST-50 locate 只回单份 candidates（附 count/total），工具面 limit 真实截断', async (t) => {
  const { service } = hostServiceOf(t, examplesFixture());

  /* 服务通道：返回面只有 candidates 一份 + count/total/stats，total 是命中总数。 */
  const full = await dispatchOf(service, 'query.locate', { text: '第1讲' }, 'service');
  assert.equal(full.ok, true, JSON.stringify(full.error));
  assert.deepEqual(
    Object.keys(full.data),
    ['query', 'candidates', 'count', 'total', 'stats'],
    '单份载荷（无 hits/items 副本）',
  );
  assert.equal(full.data.total, 30, '第1讲命中 30 道例题');
  assert.equal(full.data.count, 30);

  /* 工具面：默认 20 条，total 仍是截断前的命中总数；limit=5 时回 5 行。 */
  const lookup = buildToolDefinitions(service).find((def) => def.name === 'math_lecture_lookup');
  const byDefault = await lookup.execute({ action: 'locate', text: '第1讲' });
  assert.equal(byDefault.candidates.length, 20, '默认每页 20 条');
  assert.equal(byDefault.count, 20);
  assert.equal(byDefault.total, 30, 'total 保持截断前命中总数');
  assert.equal(byDefault.truncated, true);
  assert.equal('hits' in byDefault, false);
  assert.equal('items' in byDefault, false);

  const five = await lookup.execute({ action: 'locate', text: '第1讲', limit: 5 });
  assert.equal(five.candidates.length, 5, 'limit=5 真实截断');
  assert.equal(five.count, 5);
  assert.equal(five.total, 30);
  assert.deepEqual(
    five.candidates.map((row) => row.blockId),
    full.data.candidates.slice(0, 5).map((row) => row.blockId),
    '截断取前 5 条，顺序不变',
  );

  /* 少于 limit 时 truncated=false、total=count。 */
  /* 讲次剪枝后候选数少于默认 limit：truncated=false、total=count。 */
  const small = await lookup.execute({ action: 'locate', text: '例2.1' });
  assert.equal(small.candidates.length, 2, 'l2 只有两道例题，全部低分候选都返回');
  assert.equal(small.total, 2);
  assert.equal(small.truncated, false);
});

/* ─────────── ST-51：catalog.list 输出脱敏绝对路径 ─────────── */
test('ST-51 catalog.list 输出不含盘符绝对路径（项目内相对化/项目外末级目录名），识别 RPC 仍回真实目录', async (t) => {
  const { service, root } = hostServiceOf(t, LECTURE_FIXTURE);
  const inside = path.join(root, 'src', 'lectures');
  fs.mkdirSync(inside, { recursive: true });
  fs.writeFileSync(path.join(inside, '第1讲-函数极限.html'), '<title>第1讲 函数极限</title>', 'utf8');

  /* 项目根内的目录：相对化成正斜杠路径。 */
  service.config.lectureSourceDir = inside;
  const listed = await service.listLectures();
  assert.equal(listed.recognition.dir, 'src/lectures', '项目内目录相对项目根');
  assert.doesNotMatch(JSON.stringify(listed), /[A-Za-z]:[\\/]/, '输出投影不含盘符绝对路径');

  /* 项目根外的目录：只留末级目录名。 */
  const outside = tmpRoot(t, 'w19-outside-');
  service.config.lectureSourceDir = outside;
  const outsideListed = await service.listLectures();
  assert.equal(outsideListed.recognition.dir, path.basename(outside), '项目外目录只留末级名');
  assert.doesNotMatch(JSON.stringify(outsideListed), /[A-Za-z]:[\\/]/, '项目外同样不带盘符');

  /* 面板识别页走 admin.recognize：仍回真实目录（用户要看清用的是哪个路径）。 */
  const recognized = await dispatchOf(service, 'admin.recognize', { dir: inside }, 'service');
  assert.equal(recognized.ok, true, JSON.stringify(recognized.error));
  assert.equal(recognized.data.dir, inside, '识别 RPC 的真实目录不脱敏（面板显示面）');

  /* ST-57 3d（D61）：catalog 自加 chapter 后是多 action 组，恢复 action 参数面
   * （ST-58 的单 action 摊平口径随之退出 catalog）。 */
  const catalog = TOOL_GROUPS.find((group) => group.name === 'math_lecture_catalog');
  const catalogParams = toolParametersFor(catalog);
  assert.deepEqual(catalogParams.properties.action.enum, ['list', 'chapter'], 'catalog 有 list/chapter 两 action');
  assert.ok(catalogParams.properties.id, 'catalog.chapter 的 id 参数并进参数表');
  assert.equal('list' in catalogParams.properties, false, 'catalog.list 无顶层参数，不额外造键');
  assert.equal(resolveToolAction(catalog, 'list').op, 'catalog.list', 'action=list 解析到 catalog.list');
});

/* ─────────── ST-52：data.batch 回传「已提交 N 步、跳过 M 步」 ─────────── */
test('ST-52 data.batch 中途失败回摘要字段（前步落盘事实不变，results/partial/atomic 保留）', async (t) => {
  const { service, store } = hostServiceOf(t, LECTURE_FIXTURE);

  const batch = await dispatchOf(service, 'data.batch', {
    stopOnError: true,
    steps: [
      { op: 'bookmarks.upsert', params: { lecture: 'l1', blockId: 'l1-ex-1', title: 'x' } },
      { op: 'nonexistent.op', params: {} },
      { op: 'bookmarks.upsert', params: { lecture: 'l1', blockId: 'l1-note-1', title: 'z' } },
    ],
  });
  assert.equal(batch.ok, true, JSON.stringify(batch.error));
  assert.equal(batch.data.atomic, false, '跨 op 逐步派发不是原子路径');
  assert.equal(batch.data.partial, true, '前一步已提交');
  assert.equal(batch.data.results.length, 2, '失败步也进 results');
  assert.equal(batch.data.results[0].ok, true);
  assert.equal(batch.data.results[1].ok, false);
  assert.equal(batch.data.results[1].error.reason, 'op-unknown');
  assert.equal(batch.data.committed, 1, '已提交 1 步');
  assert.equal(batch.data.skipped, 1, 'stopOnError 跳过后 1 步（不进 results）');
  assert.equal(batch.data.failed, 1);
  assert.equal(batch.data.summary, '已提交 1 步、跳过 1 步');
  assert.equal(store.readSidecar('bookmarks').entries.length, 1, '前一步的书签已落盘（既有事实不变）');

  /* stopOnError=false：全部步骤都执行，skipped=0；失败只体现在 failed/results。 */
  const all = await dispatchOf(service, 'data.batch', {
    stopOnError: false,
    steps: [
      { op: 'nonexistent.op', params: {} },
      { op: 'bookmarks.upsert', params: { lecture: 'l1', blockId: 'l1-ex-1', title: 'y' } },
    ],
  });
  assert.equal(all.ok, true);
  assert.equal(all.data.committed, 1);
  assert.equal(all.data.skipped, 0);
  assert.equal(all.data.failed, 1);
  assert.equal(all.data.summary, '已提交 1 步、跳过 0 步');

  /* 同一 kind 的删除类步骤走原子路径：也回摘要（全部提交、跳过 0）。 */
  store.writeSidecar(
    'marks',
    () => ({
      schemaVersion: '1.0.0',
      kind: 'marks',
      entries: [
        {
          id: 'mk-l1-1',
          lecture: 'l1',
          blockId: 'l1-ex-1',
          quote: '题干',
          color: 'green',
          note: '',
          createdAt: '2026-12-01T00:00:00.000Z',
        },
      ],
    }),
    0,
  );
  /* W2/D-34：删除类批量无确认先拒、带 acknowledge:true 才走原子路径。 */
  const denied = await dispatchOf(service, 'data.batch', {
    steps: [
      { op: 'data.remove', params: { kind: 'marks', ids: ['mk-l1-1'] } },
      { op: 'data.remove', params: { kind: 'marks', ids: ['mk-none'] } },
    ],
  });
  assert.equal(denied.ok, false, '无 acknowledge 的删除批必须被拒');
  assert.equal(denied.error.reason, 'confirmation-required');
  assert.equal(store.readSidecar('marks').entries.length, 1, '被拒的删除批零写入');
  const atomic = await dispatchOf(service, 'data.batch', {
    acknowledge: true,
    steps: [
      { op: 'data.remove', params: { kind: 'marks', ids: ['mk-l1-1'] } },
      { op: 'data.remove', params: { kind: 'marks', ids: ['mk-none'] } },
    ],
  });
  assert.equal(atomic.ok, true, JSON.stringify(atomic.error));
  assert.equal(atomic.data.atomic, true);
  assert.equal(atomic.data.committed, 2);
  assert.equal(atomic.data.skipped, 0);
  assert.equal(atomic.data.summary, '已提交 2 步、跳过 0 步');
});
