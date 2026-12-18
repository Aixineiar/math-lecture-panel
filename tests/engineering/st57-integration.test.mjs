/* ST-57 3d（W22 / D61）：把 3a/3b 暂存的六条 op 并入生产注册表与工具面之后的集成口径。
 *
 * 本文件是「并入」这件事本身的可执行门，锁四件事：
 *   ① 计数同源：全量注册表 82、面板/host RPC 方法表 70（两侧同名同数）、工具面 22 组 72 action；
 *   ② 六条新 op 面：home/kind/channels（service+rpc+tool）逐条、各只编进一组、派生视图同源；
 *   ③ 文案反转：tags 五条与 quiz 三条在 meta.catalog 里不再标「尚未实现 / capability-unsupported」；
 *   ④ tags 接真数据：tags.upsert 两条后 stats.overview 的 counts.tags.total=2、
 *      state.snapshot 的 tags={total,names,revision}，tags.delete 后 total 回落——两处读同一份 sidecar，
 *      且不再出现「未落地」的 reason 键。
 *
 * 修前红（基线 badbb12）：PHASE2/PHASE3 主数组各少四条/两条（82→76、70→64、72→66），
 * tags/quiz 描述仍带「尚未实现」，stats/state 的 tags 仍是置空占位＋reason。
 *
 * 数据安全：夹具写 tests/.tmp 下 st57-integration 唯一目录（.gitignore 已忽略），不读写真实 data/。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  MathLectureService,
  DigestCache,
  LectureFileCache,
  createNxHandlers,
} from '../../src/plugin/math-lecture/index.js';
import { Store, EDIT_OP_SCHEMA } from '../../src/plugin/math-lecture/lib/store.mjs';
import {
  ALL_MATH_LECTURE_OPERATION_SPECS,
  HOST_RPC_PROJECTION_NAMES,
  createMathLectureOperations,
  panelRemoteMethods,
} from '../../src/math/operations.mjs';
import { PHASE2_OPERATION_SPECS, ST57_READ_OPERATION_SPECS } from '../../src/math/phase2-operations.mjs';
import { PHASE3_OPERATION_SPECS, ST57_PHASE3_OPERATION_SPECS } from '../../src/math/phase3-operations.mjs';
import { TOOL_GROUPS, TOOL_GROUP_STATS } from '../../src/math/tool-definitions.mjs';
import { createPhase2Handlers } from '../../src/math/phase2-handlers.mjs';
import { createPhase3Handlers } from '../../src/math/phase3-handlers.mjs';
import { IntentQueue } from '../../src/engine/node/intent-queue.mjs';
import { uniqueFixtureRoot } from '../host/store-fixture.mjs';

const FIXTURE_ROOT = uniqueFixtureRoot('st57-integration');
const NOW = '2026-12-10T00:00:00.000Z';

const ST57_NEW_OPS = [
  ['content.segment', 'read', 'math_lecture_content'],
  ['content.example', 'read', 'math_lecture_content'],
  ['catalog.chapter', 'read', 'math_lecture_catalog'],
  ['wrongbook.due', 'read', 'math_lecture_wrongbook'],
  ['wrongbook.batchAdd', 'write', 'math_lecture_wrongbook'],
  ['wrongbook.batchGrade', 'write', 'math_lecture_wrongbook'],
];

function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
}

function seedProject() {
  fs.rmSync(FIXTURE_ROOT, { recursive: true, force: true });
  writeJson(path.join(FIXTURE_ROOT, 'out', 'data', 'manifest.json'), {
    schemaVersion: '1.0.0',
    generatedAt: NOW,
    chapters: [{ id: 'ch1', title: '第一章 极限与连续' }],
    lectures: [
      {
        key: 'l1',
        number: 1,
        title: '第1讲',
        chapterId: 'ch1',
        sourceFile: '第1讲.html',
        outputFile: 'lecture-l1.html',
        blockCount: 2,
        exampleCount: 1,
      },
    ],
  });
  writeJson(path.join(FIXTURE_ROOT, 'src', 'content', 'l1', 'content.json'), {
    key: 'l1',
    blocks: [
      { id: 'l1-card-1', type: 'card', parent: null, order: 0, title: '卡片一', content: [] },
      {
        id: 'l1-ex-1',
        type: 'example',
        parent: 'l1-card-1',
        order: 1,
        label: '例1.1',
        data: { difficulty: 'easy' },
        content: [],
      },
    ],
  });
}

function makeService() {
  const store = new Store({
    projectDir: FIXTURE_ROOT,
    outDir: 'out',
    contentDir: 'src/content',
    sidecarDir: 'data/sidecar',
  });
  const service = Object.create(MathLectureService.prototype);
  service.config = {
    projectDir: FIXTURE_ROOT,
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
  return { service, store };
}

function dispatch(service, op, params = {}, caller = 'tool') {
  return service.bus.dispatch({ v: 1, op, params, ctx: { caller, traceId: 'st57-integration' } });
}

/* ─────────────── ① 计数同源 ─────────────── */

test('ST-57 3d① 计数同源：全量 82 / 面板·host RPC 70 同名同数 / 工具面 22 组 72 action', () => {
  assert.equal(ALL_MATH_LECTURE_OPERATION_SPECS.length, 82, '全量注册表 76→82（并入六条）');

  /* host 半 = home:host 且 channels 含 service/rpc（index.js 登记循环、w21、w19 同一过滤式）。 */
  const hostOps = ALL_MATH_LECTURE_OPERATION_SPECS.filter(
    (op) => op.home === 'host' && (op.channels.includes('service') || op.channels.includes('rpc')),
  );
  const panel = panelRemoteMethods();
  assert.equal(hostOps.length, 70, 'host 半 RPC 条目 64→70');
  assert.equal(panel.length, 70, '面板 RPC 方法表 64→70');
  assert.equal(HOST_RPC_PROJECTION_NAMES.length, 70, 'host RPC 投影名单 64→70');
  assert.deepEqual(
    [...hostOps.map((op) => op.rpcName)].sort(),
    [...panel.map(([name]) => name)].sort(),
    '面板描述符名集与 host 半 rpcName 名集逐项相等（两侧同源）',
  );
  assert.deepEqual(
    [...HOST_RPC_PROJECTION_NAMES].sort(),
    [...hostOps.map((op) => op.name)].sort(),
    '投影名单与同一过滤式的操作名集逐项相等',
  );

  assert.equal(TOOL_GROUPS.length, 22, '工具分组仍是 22 组（只追加成员，不加组）');
  assert.equal(TOOL_GROUP_STATS.groupCount, 22);
  assert.equal(TOOL_GROUP_STATS.opCount, 72, '工具面 action 66→72');

  /* 注册表与工具面的双向一致：每个编组 op 都在注册表且声明 tool 通道；没有 op 被两组占用。 */
  const registry = new Map(ALL_MATH_LECTURE_OPERATION_SPECS.map((op) => [op.name, op]));
  const grouped = TOOL_GROUPS.flatMap((group) => group.ops);
  assert.equal(new Set(grouped).size, grouped.length, '同一操作不得被两组占用');
  for (const name of grouped) {
    const spec = registry.get(name);
    assert.ok(spec, `${name} 编组了但不在注册表`);
    assert.ok(spec.channels.includes('tool'), `${name} 编组必须声明 tool 通道`);
  }
  /* 差集仍是 10 条未编组（meta 目录里逐条登记，docs/ai 同口径）。 */
  const ungrouped = ALL_MATH_LECTURE_OPERATION_SPECS.filter((op) => !grouped.includes(op.name));
  assert.equal(ungrouped.length, 10, '未编组操作恰 10 条（82–72）');
});

/* ─────────────── ② 六条新 op 的形状与归属 ─────────────── */

test('ST-57 3d② 六条新 op：三通道、各只编进一组、派生视图与主数组同源', () => {
  for (const [name, kind, group] of ST57_NEW_OPS) {
    const spec = ALL_MATH_LECTURE_OPERATION_SPECS.find((op) => op.name === name);
    assert.ok(spec, `${name} 在全局注册表`);
    assert.equal(spec.home, 'host', `${name} 是 host 半操作`);
    assert.equal(spec.kind, kind, `${name} kind`);
    assert.deepEqual(spec.channels, ['service', 'rpc', 'tool'], `${name} 三通道（3d 加 tool）`);
    assert.ok(
      panelRemoteMethods().some(([rpcName]) => rpcName === spec.rpcName),
      `${name} 进面板方法表`,
    );
    assert.ok(HOST_RPC_PROJECTION_NAMES.includes(spec.name), `${name} 进 host RPC 投影名单`);

    const owners = TOOL_GROUPS.filter((item) => item.ops.includes(name));
    assert.equal(owners.length, 1, `${name} 只编进一组`);
    assert.equal(owners[0].name, group, `${name} 编进 ${group}`);
    const action = owners[0].actions.find((item) => item.op === name);
    assert.ok(action, `${name} 在该组有 action 名`);
    assert.deepEqual([...action.params], [...spec.parameters], `${name} 的 action 参数名取注册表`);
  }

  /* 派生视图不是第二份定义：两条 ST57 导出都指向主数组里的同一对象。 */
  for (const [view, main] of [
    [ST57_READ_OPERATION_SPECS, PHASE2_OPERATION_SPECS],
    [ST57_PHASE3_OPERATION_SPECS, PHASE3_OPERATION_SPECS],
  ]) {
    assert.ok(view.length > 0, '派生视图非空');
    for (const spec of view) {
      assert.equal(
        main.find((item) => item.name === spec.name),
        spec,
        `${spec.name} 派生视图必须引用主数组同一对象`,
      );
    }
  }
  assert.equal(PHASE2_OPERATION_SPECS.length, 30, '阶段2 26→30');
  assert.equal(PHASE3_OPERATION_SPECS.length, 29, '阶段3 27→29');
  assert.deepEqual(
    PHASE2_OPERATION_SPECS.slice(-4).map((op) => op.name),
    ['content.segment', 'content.example', 'catalog.chapter', 'wrongbook.due'],
    '阶段2 四条追加在主数组尾部',
  );
  assert.deepEqual(
    PHASE3_OPERATION_SPECS.slice(-2).map((op) => op.name),
    ['wrongbook.batchAdd', 'wrongbook.batchGrade'],
    '阶段3 两条追加在主数组尾部',
  );
});

/* ─────────────── ③ tags/quiz 文案反转 ─────────────── */

test('ST-57 3d③ meta.catalog 的 tags 五条与 quiz 三条不再标「尚未实现 / capability-unsupported」', async () => {
  seedProject();
  const { service } = makeService();
  const catalog = await dispatch(service, 'meta.catalog', {}, 'service');
  assert.equal(catalog.ok, true, JSON.stringify(catalog.error));
  const listed = catalog.data.ops;

  const implemented = [
    'tags.upsert',
    'tags.detach',
    'tags.rename',
    'tags.delete',
    'query.tags',
    'quiz.draw',
    'quiz.submit',
    'quiz.history',
  ];
  for (const name of implemented) {
    const entry = listed.find((op) => op.name === name);
    assert.ok(entry, `${name} 在 meta.catalog 里可见（非 internal）`);
    const spec = ALL_MATH_LECTURE_OPERATION_SPECS.find((op) => op.name === name);
    for (const lang of ['zh', 'en']) {
      assert.doesNotMatch(spec.description[lang], /尚未实现/, `${name} ${lang} 描述不得再标未实现`);
      assert.doesNotMatch(spec.description[lang], /capability-unsupported/, `${name} ${lang} 不得再写骨架后果`);
      assert.doesNotMatch(spec.description[lang], /not implemented/, `${name} ${lang} 不得留旧英文标注`);
    }
  }
  /* 工具面描述（模型真正读到的那一份）同样不得留旧标注：tags/quiz 两组都要干净。 */
  for (const groupName of ['math_lecture_tags', 'math_lecture_quiz']) {
    const group = TOOL_GROUPS.find((item) => item.name === groupName);
    assert.doesNotMatch(group.description, /尚未实现/, `${groupName} 工具描述不得再标未实现`);
    assert.doesNotMatch(group.description, /capability-unsupported/, `${groupName} 工具描述不得再写骨架后果`);
  }

  /* export.run 已实现、export.print 仍骨架：run 段必须干净，print 的标注必须保留，
   * 防「一刀切删标注」把 print 也清净、也防 run 回退成骨架口径。 */
  const exportGroup = TOOL_GROUPS.find((group) => group.name === 'math_lecture_export');
  const runClause = exportGroup.description.slice(0, exportGroup.description.indexOf('action=print'));
  assert.doesNotMatch(runClause, /尚未实现|capability-unsupported/, 'export.run 已实现，标注须清掉');
  assert.match(runClause, /out\/export/, 'export.run 写明产物目录');
  assert.match(exportGroup.description, /action=print[\s\S]*尚未实现/, 'export.print 仍骨架，标注保留');
});

/* ─────────────── ④ tags 接真数据 ─────────────── */

test('ST-57 3d④ tags 接真数据：stats.overview 与 state.snapshot 读同一份 tags sidecar，无 reason', async () => {
  seedProject();
  const { service } = makeService();

  const emptySnapshot = await dispatch(service, 'state.snapshot', { include: ['tags'] });
  assert.equal(emptySnapshot.ok, true, JSON.stringify(emptySnapshot.error));
  assert.deepEqual(emptySnapshot.data.tags, { total: 0, names: [], revision: 0 }, '空态三键齐备');
  assert.equal('reason' in emptySnapshot.data.tags, false, 'tags 已落地，不得再回 reason');

  for (const name of ['导数', '极限']) {
    const up = await dispatch(service, 'tags.upsert', {
      name,
      targets: [{ lecture: 'l1', blockId: 'l1-ex-1' }],
    });
    assert.equal(up.ok, true, JSON.stringify(up.error));
  }

  const stats = await dispatch(service, 'stats.overview', { include: ['counts'] });
  assert.equal(stats.ok, true, JSON.stringify(stats.error));
  assert.equal(stats.data.counts.tags.total, 2, 'counts.tags.total 是 sidecar 的真实条目数');
  assert.equal('reason' in stats.data.counts.tags, false, 'stats 侧同样不得再回 reason');

  const snapshot = await dispatch(service, 'state.snapshot', { include: ['tags'] });
  assert.equal(snapshot.data.tags.total, 2);
  assert.deepEqual(snapshot.data.tags.names, ['导数', '极限'], 'names 取每条标签的 name');
  assert.equal(snapshot.data.tags.revision, 2, '两次写后 revision=2');
  const del = await dispatch(service, 'tags.delete', { name: '极限', acknowledge: true });
  assert.equal(del.ok, true, JSON.stringify(del.error));
  const after = await dispatch(service, 'state.snapshot', { include: ['tags'] });
  assert.deepEqual(after.data.tags, { total: 1, names: ['导数'], revision: 3 }, '删除后两处同源回落');
  const statsAfter = await dispatch(service, 'stats.overview', { include: ['counts'] });
  assert.equal(statsAfter.data.counts.tags.total, 1, 'stats 与 snapshot 读同一份 sidecar');
});
