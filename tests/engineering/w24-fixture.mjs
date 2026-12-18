/* W4 测试夹具（非 .test 文件）：真实 Store + 真实 phase2/phase3/NX handler/bus，落系统临时目录。
 * 不写真实 data/out；每次服务独立 projectDir，t.after 清理。 */
import { tmpRoot, seedProject } from './nx02-fixture.mjs';
import { Store, EDIT_OP_SCHEMA } from '../../src/plugin/math-lecture/lib/store.mjs';
import { IntentQueue } from '../../src/engine/node/intent-queue.mjs';
import { DigestCache, createNxHandlers } from '../../src/plugin/math-lecture/index.js';
import { createMathLectureOperations } from '../../src/math/operations.mjs';
import { createPhase2Handlers } from '../../src/math/phase2-handlers.mjs';
import { createPhase3Handlers } from '../../src/math/phase3-handlers.mjs';

export function storeConfig(root) {
  return { projectDir: root, outDir: 'out', contentDir: 'src/content', sidecarDir: 'data/sidecar' };
}

export function makeStore(root, options = {}) {
  return new Store(storeConfig(root), options);
}

export function makeW24Service(t, prefix = 'mlp-w24-') {
  const root = tmpRoot(t, prefix);
  seedProject(root);
  const logs = [];
  const logger = { error: (msg, meta) => logs.push({ msg, meta }) };
  const store = makeStore(root, { logger });
  const service = {
    store,
    config: { projectDir: root, outDir: 'out' },
    digestCache: new DigestCache(),
    intentQueue: new IntentQueue(),
    editOpSchema: EDIT_OP_SCHEMA,
    phase2UndoStacks: new Map(),
    async readSidecar(kind) {
      return store.readSidecar(kind);
    },
    async writeSidecar(kind, data, expectedRevision, context) {
      return store.writeSidecar(kind, () => data, expectedRevision, context);
    },
  };
  service.bus = createMathLectureOperations(service, {
    ...createNxHandlers(service),
    ...createPhase2Handlers(service, { intentQueue: service.intentQueue }),
    ...createPhase3Handlers(service, { intentQueue: service.intentQueue }),
  });
  return { root, store, service, logs };
}

export function dispatch(service, op, params = {}, extra = {}) {
  return service.bus.dispatch({ v: 1, op, params, ctx: { caller: 'tool', traceId: 'w24' }, ...extra });
}
