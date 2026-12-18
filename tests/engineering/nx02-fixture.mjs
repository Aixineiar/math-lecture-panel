/* NX-02 测试夹具（非 .test 文件，不进 runner）：
 * 落系统临时目录的真实 Store + sidecar + 内容源，服务替身只补 Service 方法面（readSidecar/
 * writeSidecar 均按生产形态异步），handler 与注册表用真实实现。用完递归删除。 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../../src/plugin/math-lecture/lib/store.mjs';
import { DigestCache, createNxHandlers } from '../../src/plugin/math-lecture/index.js';
import { createMathLectureOperations } from '../../src/math/operations.mjs';
import { IntentQueue } from '../../src/engine/node/intent-queue.mjs';

export function tmpRoot(t, prefix = 'mlp-nx02-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
}

/* 三讲各三题＝验收里的「九题夹具」；第三章名与讲次章号对齐 chapters 单源。 */
export const NINE_ITEMS = [
  { lecture: 'l1', blockId: 'l1-ex-1' },
  { lecture: 'l1', blockId: 'l1-ex-2' },
  { lecture: 'l1', blockId: 'l1-ex-3' },
  { lecture: 'l2', blockId: 'l2-ex-1' },
  { lecture: 'l2', blockId: 'l2-ex-2' },
  { lecture: 'l2', blockId: 'l2-ex-3' },
  { lecture: 'l3', blockId: 'l3-ex-1' },
  { lecture: 'l3', blockId: 'l3-ex-2' },
  { lecture: 'l3', blockId: 'l3-ex-3' },
];

function exampleBlock(lecture, index) {
  return {
    id: `${lecture}-ex-${index}`,
    type: 'example',
    label: `例${lecture.slice(1)}.${index}`,
    anchor: `ex-${lecture}-${index}`,
    bodyHtml: `<p>求 $f(x)=x^{${index}}$ 的导数。</p>`,
    data: { difficulty: index === 1 ? 'easy' : index === 2 ? 'medium' : 'hard', stars: '★★' },
    content: [{ k: 'html', html: '<p>解析：按幂函数求导法则。</p>' }],
  };
}

/* 建一个最小但真实的项目目录：out/data/manifest.json + src/content/<key>/content.json + sidecar。 */
export function seedProject(root, options = {}) {
  const lectures = options.lectures || ['l1', 'l2', 'l3'];
  const chapters = options.chapters || [{ id: 'c1', title: '第一章 极限与连续' }];
  const index = {
    generatedAt: '2026-12-02T00:00:00.000Z',
    chapters,
    lectures: lectures.map((key, position) => ({
      key,
      number: position + 1,
      title: `讲次${position + 1}`,
      chapterId: 'c1',
      outputFile: `lecture-${key}.html`,
    })),
  };
  writeJson(path.join(root, 'out', 'data', 'manifest.json'), index);
  for (const key of lectures) {
    const blocks = options[`blocks_${key}`] || [1, 2, 3].map((n) => exampleBlock(key, n));
    writeJson(path.join(root, 'src', 'content', key, 'content.json'), { key, blocks });
  }
  writeJson(path.join(root, 'data', 'sidecar', 'wrongbook.json'), {
    schemaVersion: '1.0.0',
    kind: 'wrongbook',
    revision: 0,
    updatedAt: '2026-12-02T00:00:00.000Z',
    entries: [],
  });
  return root;
}

/* 服务替身：真 Store + 真 DigestCache + 真 IntentQueue + NX handler + 真注册表 bus。
 * readSidecar/writeSidecar 与生产 Service 同形（异步、writeSidecar 可选第四参透传时间线口径）。 */
export function makeService(root, options = {}) {
  const store = new Store({
    projectDir: root,
    outDir: 'out',
    contentDir: 'src/content',
    sidecarDir: 'data/sidecar',
  });
  const service = {
    store,
    digestCache: options.cache || new DigestCache(),
    intentQueue: new IntentQueue(),
    phase2UndoStacks: new Map(),
    readSidecar: async (kind) => store.readSidecar(kind),
    writeSidecar: async (kind, data, expectedRevision, context) =>
      store.writeSidecar(kind, () => data, expectedRevision, context),
  };
  service.bus = createMathLectureOperations(service, createNxHandlers(service));
  return service;
}

export function dispatch(service, op, params = {}, caller = 'rpc') {
  return service.bus.dispatch({ v: 1, op, params, ctx: { caller, traceId: 'nx02' } });
}

/* 时间线种子：走真实 TimelineStore.append（含 kind/op 声明校验与 id 编段）。 */
export function seedTimeline(store, events) {
  return store.timelineStore.append(events);
}

export const AT = Object.freeze({
  day1: '2026-11-24T08:00:00.000Z',
  day2: '2026-11-26T09:30:00.000Z',
  day3: '2026-11-29T10:15:00.000Z',
  day4: '2026-12-01T23:00:00.000Z',
});
