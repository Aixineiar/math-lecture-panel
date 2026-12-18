/* TK-169 S8：英语第二 subject 开闭性（ENGINE A2 操作序列 + D138 Q1/Q5 裁决）。
 * 只加夹具描述符＋tmp/tests 夹具 content，不写真实 src/content；engine/ 层零改动。
 * 判据（机检）：注册夹具描述符＋夹具 content 后 `git diff --stat src/engine/` 输出与
 * 注册前完全一致（英语学科不引入任何 engine 层改动）。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import {
  registerSubject,
  activeSubject,
  setActiveSubject,
  recognitionRulesOf,
  digestCopyOf,
  derivePanelId,
  deriveNamespace,
} from '../../src/engine/node/subject.mjs';
import { buildClientSource } from '../../tools/dev/build-client.mjs';
import '../../src/math/subject.mjs';

const ROOT = path.resolve(import.meta.dirname, '../..');

/* D140 S8 强度：engine 源文件 SHA 清单（比 git diff 稳健——新文件未被 git 跟踪、注册为内存操作）。
 * 注册英语夹具描述符＋夹具 content 前后，src/engine/ 各源文件 SHA 逐一 unchanged。 */
function engineShaSnapshot() {
  const out = {};
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.mjs') || e.name.endsWith('.js')) {
        const rel = path.relative(path.join(ROOT, 'src/engine'), p).split(path.sep).join('/');
        out[rel] = createHash('sha256').update(fs.readFileSync(p)).digest('hex');
      }
    }
  };
  walk(path.join(ROOT, 'src/engine'));
  return out;
}
import { recognizeFolder } from '../../src/shared/recognition.mjs';
import { IntentQueue } from '../../src/engine/node/intent-queue.mjs';
import { createAiBus } from '../../src/engine/node/ai-bus.mjs';
import { PHASE2_OPERATION_SPECS } from '../../src/math/phase2-operations.mjs';
import { createPhase2Handlers } from '../../src/math/phase2-handlers.mjs';
import { EDIT_OP_SCHEMA, Store } from '../../src/plugin/math-lecture/lib/store.mjs';

test('S8 开闭性判据（D140 强化）：注册英语夹具前后 engine/ 各源文件 SHA 逐一 unchanged', () => {
  const before = engineShaSnapshot();
  registerSubject(ENGLISH_SUBJECT);
  const after = engineShaSnapshot();
  assert.deepEqual(after, before, '英语第二 subject 不得引入任何 engine/ 源文件字节变化');
  setActiveSubject('english-lecture');
  assert.equal(activeSubject().id, 'english-lecture');
  setActiveSubject('math-lecture');
});

test('S8 客户端 bundle 真实生效（D140 F2）：英语夹具经 SUBJECT 注入驱动客户端派生面', async () => {
  const built = buildClientSource({
    srcRoot: path.join(ROOT, 'src/plugin/math-lecture/src'),
    pkg: '@aixineiar/math-lecture',
    subject: ENGLISH_SUBJECT,
  });
  assert.ok(!built.source.includes('/*__MLP_SUBJECT__*/'), 'placeholder 必须已被注入替换');
  const injected = built.source.match(/const SUBJECT = (\{[^;]*\});/);
  assert.ok(injected, 'SUBJECT JSON 注入在产物中');
  // eslint-disable-next-line no-new-func
  const descriptor = new Function(`return (${injected[1]})`)();
  assert.equal(descriptor.id, 'english-lecture');
  /* 派生实算：客户端 bundle 里的 SUBJECT 驱动 PANEL_ID/NS 派生面（与 merge:check 同式）。 */
  assert.equal(derivePanelId(descriptor.id), 'english-lecture');
  assert.equal(deriveNamespace(descriptor.id), 'english-lecture.panel');

  /* 客户端模块级执行（loader 桩＋factory）：字典 panel 键取英语夹具值。 */
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tk169-english-bundle-'));
  try {
    const file = path.join(tmp, 'client.js');
    fs.writeFileSync(file, built.source);
    const mods = [];
    globalThis.window = {
      __ModuleLoader__: {
        load(mod) {
          mods.push(mod);
        },
      },
    };
    globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
    await import(pathToFileURL(file).href);
    const ReactStub = {
      useState: () => [null, () => {}],
      useEffect: () => {},
      useRef: (initial) => ({ current: initial }),
      useCallback: (fn) => fn,
      useMemo: (fn) => fn(),
      createElement: () => null,
    };
    const stubRequire = (name) => {
      if (name === 'react') return ReactStub;
      throw new Error('stub missing: ' + name);
    };
    const factoryExport = mods[0].factory(stubRequire);
    assert.equal(
      factoryExport.__mlpTest.LOCALE_DICT.zh.panel,
      '英语讲义',
      '客户端字典 panel 键由夹具 displayName 供值',
    );
    assert.equal(factoryExport.__mlpTest.LOCALE_DICT.en.panel, 'English lectures');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

/* 英语夹具描述符：只交字段值，核心机制零改动。 */
const ENGLISH_SUBJECT = {
  id: 'english-lecture',
  displayName: { zh: '英语讲义', en: 'English lectures' },
  chapters: { source: 'schema/chapters.json' },
  recognition: {
    filenamePattern: 'Unit (\\d+)',
    textPattern: 'Unit\\s*(\\d+)',
    numberWords: 'cn',
    titleStrip: '^Unit\\s*\\d+\\s*[·\\-]?\\s*',
  },
  labels: { difficulty: { easy: 'Basic', medium: 'Medium', hard: 'Hard' } },
  sourceDirDefault: null,
  digest: { title: 'English collection · {count} items', description: '{subject} collection ({scope}), {count} items' },
  content: { blockTypes: 'schema/block-types.json', renderers: ['none'] },
  styles: { packs: ['lecture-paper', 'host'] },
  sidecarKinds: ['wrongbook', 'bookmarks', 'marks', 'progress'],
};

test('S8 英语夹具 content：识别（Unit N）＋章聚类＋标题剥离同一套核心', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tk169-english-'));
  try {
    fs.writeFileSync(
      path.join(dir, 'Unit 1 Reading.html'),
      '<html><head><title>Unit 1 · Reading A</title></head><body><p>fixture</p></body></html>',
    );
    fs.writeFileSync(
      path.join(dir, 'Unit 2 Listening.html'),
      '<html><head><title>Unit 2 · Listening</title></head><body></body></html>',
    );
    fs.writeFileSync(path.join(dir, 'readme.md'), 'not a lecture');
    const report = recognizeFolder(dir, [{ id: 'ch1', title: 'Units 1-2', lectures: [1, 2] }], {
      rules: recognitionRulesOf(ENGLISH_SUBJECT),
    });
    assert.equal(report.lectures.length, 2);
    assert.deepEqual(
      report.lectures.map((l) => l.title),
      ['Reading A', 'Listening'],
    );
    assert.equal(report.lectures[0].chapterId, 'ch1');
    assert.deepEqual(report.ignored, ['readme.md']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('S8 英语 sidecar/查询走同一套核心（phase2 处理器＋真实 IntentQueue＋夹具 service）', async () => {
  /* TK-11 第一步（桩形态对齐）：包一个真实 Store 并暴露 `store` 字段，不再手写同步
   * `readSidecar` / `readIndex`——手写同步桩让 handler 的同步读法永远正确，D7-#1 因此穿过全绿测试。
   * 落盘指向系统临时目录，不写真实 data/sidecar。 */
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mlp-tk169-english-'));
  fs.mkdirSync(path.join(root, 'out', 'data'), { recursive: true });
  fs.writeFileSync(
    path.join(root, 'out', 'data', 'manifest.json'),
    JSON.stringify({
      generatedAt: '2026-12-01T00:00:00.000Z',
      chapters: [],
      lectures: [{ key: 'l1', number: 1, title: 'Unit 1', chapterId: undefined, outputFile: 'l1.html' }],
    }),
    'utf8',
  );
  const store = new Store({
    projectDir: root,
    outDir: 'out',
    contentDir: 'src/content',
    sidecarDir: 'data/sidecar',
  });
  const service = {
    store,
    intentQueue: new IntentQueue(),
    editOpSchema: EDIT_OP_SCHEMA,
    /* 与生产 Service 同形：读点异步、写点异步；handler 的读一律直调 service.store.* */
    async readSidecar(kind) {
      return store.readSidecar(kind);
    },
    async writeSidecar(kind, data, expectedRevision, context) {
      return store.writeSidecar(kind, () => data, expectedRevision, context);
    },
  };
  const bus = createAiBus(
    PHASE2_OPERATION_SPECS.map((spec) => ({
      ...spec,
      handler: createPhase2Handlers(service, { intentQueue: service.intentQueue })[spec.name],
    })),
  );
  const read = await bus.dispatch({ v: 1, op: 'query.marks', params: { lecture: 'l1' }, ctx: { caller: 'tool' } });
  assert.equal(read.ok, true, JSON.stringify(read.error));
  assert.deepEqual(read.data.items, []);
  assert.equal(read.data.total, 0);
  const snap = await bus.dispatch({
    v: 1,
    op: 'state.snapshot',
    params: { include: ['marks', 'bookmarks', 'tags', 'progress', 'catalog'], dueLimit: 10 },
    ctx: { caller: 'tool' },
  });
  assert.equal(snap.ok, true, JSON.stringify(snap.error));
  assert.equal(snap.data.catalog.lectureCount, 1);
  fs.rmSync(root, { recursive: true, force: true });
});

test('S8 英语汇总眉题模板：digest 插值机制同路径（{count}/{scope}/{subject}）', () => {
  const copy = digestCopyOf(ENGLISH_SUBJECT);
  const fill = (tpl) =>
    tpl
      .split('{count}')
      .join('12')
      .split('{scope}')
      .join('all')
      .split('{subject}')
      .join(ENGLISH_SUBJECT.displayName.zh);
  assert.equal(fill(copy.title), 'English collection · 12 items');
  assert.equal(fill(copy.description), '英语讲义 collection (all), 12 items');
});

test('S8 数学学科回落不受影响：activeSubject 复位后描述符仍数学', () => {
  assert.equal(activeSubject().id, 'math-lecture');
  assert.equal(activeSubject().displayName.zh, '高数讲义');
});
