/* TK-8（D7-#7）：未实现面的行为与元数据同口径。
 *
 * ① export.print 从意图队列代理挪到 `skeleton` 直拒。理由：打印是面板侧动作，本波面板没接
 *    handler；走意图队列只会回 client-unavailable，工具面会按「已实现」反复重试。
 *    W23（D62）后 export.run 已落真实 handler，本用例的 run 断言反转为成功导出。
 * ② math.copy/math.zoom 保留注册表条目与 rpc 通道（ST-59/W22 去掉了未编组的 tool 通道：工具面
 *    没有对应 action），spec description 按 action 级标注未实现并注明「面板接 handler 后改回」
 *    ——meta.describe 是模型侧唯一可见面。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ALL_MATH_LECTURE_OPERATION_SPECS } from '../../src/math/operations.mjs';
import { createPhase3Handlers } from '../../src/math/phase3-handlers.mjs';
import { EDIT_OP_SCHEMA, Store } from '../../src/plugin/math-lecture/lib/store.mjs';
import { IntentQueue } from '../../src/engine/node/intent-queue.mjs';
import { createAiBus } from '../../src/engine/node/ai-bus.mjs';

const tmpRoots = [];
test.after(() => {
  for (const dir of tmpRoots) fs.rmSync(dir, { recursive: true, force: true });
});

function service() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mlp-tk008-'));
  tmpRoots.push(root);
  fs.mkdirSync(path.join(root, 'out', 'data'), { recursive: true });
  fs.writeFileSync(
    path.join(root, 'out', 'data', 'manifest.json'),
    JSON.stringify({
      generatedAt: '2026-01-01T00:00:00.000Z',
      chapters: [],
      lectures: [{ key: 'l1', number: 1, title: 'One', chapterId: 'ch1', outputFile: 'l1.html' }],
    }),
    'utf8',
  );
  fs.mkdirSync(path.join(root, 'src', 'content', 'l1'), { recursive: true });
  fs.writeFileSync(
    path.join(root, 'src', 'content', 'l1', 'content.json'),
    JSON.stringify({
      key: 'l1',
      blocks: [
        {
          id: 'l1-card-1',
          anchor: 'l1-card-1',
          type: 'card',
          parent: null,
          order: 0,
          title: 'A',
          label: '',
          content: [{ k: 'html', html: '<p>$x^2$</p>' }],
          data: {},
        },
      ],
    }),
    'utf8',
  );
  /* W23：export.run 已实现，夹具补一份 built HTML（main 槽可替换即可）。 */
  fs.mkdirSync(path.join(root, 'out', 'lectures'), { recursive: true });
  fs.writeFileSync(
    path.join(root, 'out', 'lectures', 'l1.html'),
    '<!doctype html><html><body><main class="mlp-main" id="mlp-main">\n<p>old</p>\n    </main></body></html>',
    'utf8',
  );
  const store = new Store({ projectDir: root, outDir: 'out', contentDir: 'src/content', sidecarDir: 'data/sidecar' });
  const svc = {
    store,
    /* W23：export.run 走 service.config.projectDir/outDir（与生产 Service 同形）。 */
    config: { projectDir: root, outDir: 'out' },
    intentQueue: new IntentQueue(),
    editOpSchema: EDIT_OP_SCHEMA,
    async readSidecar(kind) {
      return store.readSidecar(kind);
    },
    async writeSidecar(kind, data, expectedRevision, context) {
      return store.writeSidecar(kind, () => data, expectedRevision, context);
    },
  };
  const handlers = createPhase3Handlers(svc, { intentQueue: svc.intentQueue });
  svc.bus = createAiBus(
    ALL_MATH_LECTURE_OPERATION_SPECS.map((spec) => (spec.legacy ? spec : { ...spec, handler: handlers[spec.name] })),
  );
  return svc;
}

const dispatch = (bus, op, params = {}, caller = 'tool') =>
  bus.dispatch({ v: 1, op, params, ctx: { caller, traceId: 'tk008' } });

test('TK-8① export.print 走骨架直拒（capability-unsupported）；export.run 已落真实 handler', async () => {
  const svc = service();
  const result = await dispatch(svc.bus, 'export.print', { scope: 'lecture', lecture: 'l1' });
  assert.equal(result.ok, false);
  assert.equal(result.error.reason, 'capability-unsupported', '不再是 client-unavailable');
  assert.match(result.error.message, /面板侧/, '错误文案说明由面板侧承接');
  assert.match(result.error.message, /面板接 handler 后改回/, '文案写明改回条件');

  /* W23（D62）：export.run 已实现——acknowledge 齐全时真实导出成功，不再回骨架码。 */
  const run = await dispatch(svc.bus, 'export.run', { lecture: 'l1', include: ['edit-overlay'], acknowledge: true });
  assert.equal(run.ok, true, run.error && run.error.message);
  assert.equal(run.data.outputFile, 'out/export/l1.html');
  assert.equal(run.data.blockCount, 1);
  assert.equal(fs.existsSync(path.join(svc.store.projectDir, 'out', 'export', 'l1.html')), true, '导出件已落盘');
  for (const op of ['math.copy', 'math.zoom']) {
    /* tool 通道已移除：caller:'tool' 在总线校验层被判 channel-not-available。 */
    const viaTool = await dispatch(svc.bus, op, { lecture: 'l1', blockId: 'l1-card-1', mathIndex: 0 }, 'tool');
    assert.equal(viaTool.error.reason, 'bad-request', `${op} 不再接受 tool 通道`);
    assert.match(viaTool.error.message, /channel tool is not available/, '通道校验给出明确原因');
    /* rpc 通道仍走意图代理：无面板消费者回 client-unavailable（既有口径不变）。 */
    const proxied = await dispatch(svc.bus, op, { lecture: 'l1', blockId: 'l1-card-1', mathIndex: 0 }, 'rpc');
    assert.equal(proxied.error.reason, 'client-unavailable', `${op} 的意图代理通道保留`);
  }
});

test('TK-8② math.copy/math.zoom 的 spec description 按 action 级标注未实现', async () => {
  const svc = service();
  for (const op of ['math.copy', 'math.zoom']) {
    const described = svc.bus.get(op);
    assert.ok(described, `${op} 仍在注册表里（工具通道声明不删）`);
    const zh = described.description.zh;
    assert.match(zh, /尚未实现/, `${op} 的元数据标注未实现`);
    assert.match(zh, /面板接 handler 后改回/, `${op} 注明改回条件`);
  }
});
