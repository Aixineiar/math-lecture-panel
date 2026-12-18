/* W1b Host 标记纯文本/校验模型对齐（task-14 / D-30 / S-29）：
 * 以与构建/导出同一套 renderLectureContent + node-html-parser 复现面板桥的「可定位纯文本」：
 * 跳过 .katex/script/style/.mlp-fig-frame（公式位置为空），文本节点按 DOM 序直接拼接；不 trim、
 * 不折叠空白、不替换零宽、不还原 LaTeX；解 HTML 实体并把 CRLF/CR 归一为 LF。prefix/suffix 原样
 * 保留边界空白；跨公式普通文本可直接拼接；纯公式/空/全空白 quote 拒绝且零写入；旧含零宽/公式
 * 渲染文本的 marks 条目不重绑、不改写，仍可读取/列表。
 *
 * 夹具只写 tests/host/w1b-tmp-*（文件在本测试所在目录下，测试结束删除），不碰真实 data/out。 */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store, EDIT_OP_SCHEMA } from '../../src/plugin/math-lecture/lib/store.mjs';
import { createAiBus } from '../../src/engine/node/ai-bus.mjs';
import { IntentQueue } from '../../src/engine/node/intent-queue.mjs';
import { ALL_MATH_LECTURE_OPERATION_SPECS } from '../../src/math/operations.mjs';
import { createPhase2Handlers } from '../../src/math/phase2-handlers.mjs';
import { createPhase3Handlers } from '../../src/math/phase3-handlers.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = fs.mkdtempSync(path.join(HERE, 'w1b-tmp-'));
after(() => fs.rmSync(ROOT, { recursive: true, force: true }));
const NOW = '2026-12-17T00:00:00.000Z';

function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
}

const BLOCKS = [
  {
    id: 'l1-card-1',
    type: 'card',
    parent: null,
    order: 0,
    anchor: 'l1-card-1',
    title: '卡片一',
    data: { secLabel: 'SECTION 01' },
    content: [{ k: 'html', html: '<p>微分学中<b>经济应用</b>较多，积分学中<b>物理应用</b>较多。</p>' }],
  },
  {
    id: 'l1-ex-1',
    type: 'example',
    parent: 'l1-card-1',
    order: 1,
    anchor: 'l1-ex-1',
    label: '例 9.1',
    title: '例 9.1',
    data: { difficulty: 'easy', stars: '★' },
    bodyHtml: '<p>已知动点 $P$ 在曲线 $y=x^3$ 上运动，求变化率。</p>',
    content: [{ k: 'html', html: '<p>解析部分正文</p>' }],
  },
  {
    id: 'l1-note-1',
    type: 'note',
    parent: null,
    order: 2,
    anchor: 'l1-note-1',
    title: '注记一',
    subtype: 'info',
    content: [
      { k: 'html', html: '<div>\r\n      <p>第一段 <b>粗体</b> 后文</p>\r\n      <p>第二段</p>\r\n    </div>' },
    ],
  },
  {
    id: 'l1-note-2',
    type: 'note',
    parent: null,
    order: 3,
    anchor: 'l1-note-2',
    title: '实体',
    content: [{ k: 'html', html: '<p>A &amp; B &#x4E2D; &lt;x&gt; 结束</p>' }],
  },
  {
    id: 'l1-note-3',
    type: 'note',
    parent: null,
    order: 4,
    anchor: 'l1-note-3',
    title: '普通文本',
    content: [{ k: 'html', html: '<p>普通文本 可标记 的句子。</p>' }],
  },
  {
    id: 'l1-fig-1',
    type: 'figure-placeholder',
    parent: null,
    order: 5,
    anchor: 'l1-fig-1',
    title: '图',
    data: { figures: ['图1-1'] },
    content: [],
    captionHtml: '<p>图注文字</p>',
  },
];

let seq = 0;
function makeEnv({ blocks = BLOCKS, lecture = 'l1', seedMarks } = {}) {
  seq += 1;
  const root = path.join(ROOT, `env-${seq}`);
  writeJson(path.join(root, 'src/content', lecture, 'content.json'), { key: lecture, blocks });
  if (seedMarks) writeJson(path.join(root, 'data/sidecar/marks.json'), seedMarks);
  const config = { projectDir: root, outDir: 'out', contentDir: 'src/content', sidecarDir: 'data/sidecar' };
  const store = new Store(config);
  const intentQueue = new IntentQueue();
  const service = {
    store,
    intentQueue,
    editOpSchema: EDIT_OP_SCHEMA,
    config,
    async readSidecar(kind) {
      return store.readSidecar(kind);
    },
    async writeSidecar(kind, data, expectedRevision, context) {
      return store.writeSidecar(kind, () => data, expectedRevision, context);
    },
  };
  const handlers = {
    ...createPhase2Handlers(service, { intentQueue }),
    ...createPhase3Handlers(service, { intentQueue }),
  };
  const bus = createAiBus(
    ALL_MATH_LECTURE_OPERATION_SPECS.map((spec) => ({
      ...spec,
      ...(handlers[spec.name] ? { handler: handlers[spec.name] } : {}),
    })),
  );
  service.bus = bus;
  return { root, store, intentQueue, service, bus };
}

function addMark(env, params) {
  return env.bus.dispatch({
    v: 1,
    op: 'marks.add',
    params: { lecture: 'l1', blockId: 'l1-note-3', color: 'green', ...params },
    ctx: { caller: 'tool', traceId: 'w1b' },
  });
}
async function assertRejectedNoWrite(env, params, label) {
  const before = {
    revision: env.store.readSidecar('marks').revision,
    count: env.store.readSidecar('marks').entries.length,
  };
  const res = await addMark(env, params);
  assert.equal(res.ok, false, `${label}: 应拒绝（bad-request），实际 ${JSON.stringify(res.data)}`);
  assert.equal(res.error.reason, 'bad-request', `${label}: reason 应为 bad-request，实际 ${JSON.stringify(res.error)}`);
  const afterState = env.store.readSidecar('marks');
  assert.equal(afterState.revision, before.revision, `${label}: 拒绝不得增 revision`);
  assert.equal(afterState.entries.length, before.count, `${label}: 拒绝不得新增 marks`);
}

test('W1b 普通纯文本：标签边界直接拼接（不补空格）的 W5 quote 命中', async () => {
  const env = makeEnv();
  const res = await addMark(env, {
    blockId: 'l1-card-1',
    quote: '微分学中经济应用较多，积分学中物理应用较多。',
  });
  assert.equal(res.ok, true, JSON.stringify(res.error));
  assert.equal(res.data.created, true);
  assert.equal(res.data.revision, 1);
  /* 旧 plainInline 会在 <b> 边界插空格，拒绝不带空格的 W5 DOM 引文（修前红）。 */
  assert.equal(env.store.readSidecar('marks').entries[0].quote, '微分学中经济应用较多，积分学中物理应用较多。');
});

test('W1b 跨公式纯文本：公式位置为空、两侧普通文本直接相连；公式文本/LaTeX 源不得冒充', async () => {
  const env = makeEnv();
  const cross = await addMark(env, {
    blockId: 'l1-ex-1',
    quote: '已知动点  在曲线  上运动，求变化率。',
  });
  assert.equal(cross.ok, true, JSON.stringify(cross.error));
  assert.equal(cross.data.created, true);
  /* 公式渲染文本（x^3）与源码 LaTeX（$y=x^3$）都不是可定位纯文本（修前旧 host 会接受 x^3）。 */
  await assertRejectedNoWrite(env, { blockId: 'l1-ex-1', quote: 'y=x^3' }, '公式渲染文本');
  await assertRejectedNoWrite(env, { blockId: 'l1-ex-1', quote: '$y=x^3$' }, 'LaTeX 源码');
  /* 单空格版本不是 DOM 文本（DOM 在公式两侧各保留原空格=两个空格）。 */
  await assertRejectedNoWrite(env, { blockId: 'l1-ex-1', quote: '已知动点 在曲线 上运动' }, '折叠空白的伪引文');
  assert.equal(env.store.readSidecar('marks').entries.length, 1);
});

test('W1b prefix/suffix 原样保留边界空白/换行/连续空格；匹配同一处才通过', async () => {
  const env = makeEnv();
  await assertRejectedNoWrite(
    env,
    { blockId: 'l1-note-1', quote: '第一段 粗体 后文', prefix: '开始' },
    '不相邻的错 prefix',
  );
  await assertRejectedNoWrite(
    env,
    { blockId: 'l1-note-1', quote: '第一段 粗体 后文', suffix: '结尾' },
    '不相邻的错 suffix',
  );
  const ok = await addMark(env, {
    blockId: 'l1-note-1',
    quote: '第一段 粗体 后文',
    prefix: '\n      ',
    suffix: '\n      第二段\n    ',
  });
  assert.equal(ok.ok, true, JSON.stringify(ok.error));
  assert.equal(ok.data.created, true);
  const entry = env.store.readSidecar('marks').entries[0];
  assert.equal(entry.prefix, '\n      ', 'prefix 的换行/缩进原样持久化');
  assert.equal(entry.suffix, '\n      第二段\n    ', 'suffix 的换行/缩进原样持久化');
  assert.equal(env.store.readSidecar('marks').entries.length, 1);
});

test('W1b HTML 实体按 DOM 文本解码（命名与数字实体）；源码转义写法不作为 quote', async () => {
  const env = makeEnv();
  const ok = await addMark(env, { blockId: 'l1-note-2', quote: 'A & B 中 <x> 结束' });
  assert.equal(ok.ok, true, JSON.stringify(ok.error));
  assert.equal(ok.data.created, true);
  await assertRejectedNoWrite(env, { blockId: 'l1-note-2', quote: 'A &amp; B 中' }, '源码实体写法');
  await assertRejectedNoWrite(env, { blockId: 'l1-note-2', quote: 'A & B 中 <x> 结束​' }, '尾随零宽字符');
});

test('W1b 渲染 DOM 外壳文本（label/星标/按钮）属于可定位纯文本；.mlp-fig-frame 被跳过而图注保留', async () => {
  const env = makeEnv();
  const label = await addMark(env, { blockId: 'l1-ex-1', quote: '例 9.1' });
  assert.equal(label.ok, true, JSON.stringify(label.error));
  assert.equal(label.data.created, true);
  const stars = await addMark(env, { blockId: 'l1-ex-1', quote: '★' });
  assert.equal(stars.ok, true, JSON.stringify(stars.error));
  assert.equal(stars.data.created, true);
  const caption = await addMark(env, { blockId: 'l1-fig-1', quote: '图注文字' });
  assert.equal(caption.ok, true, JSON.stringify(caption.error));
  assert.equal(caption.data.created, true);
  /* .mlp-fig-frame 里的“缺图，待补”在 DOM 模型中被跳过。 */
  await assertRejectedNoWrite(env, { blockId: 'l1-fig-1', quote: '缺图，待补' }, '跳过子树文本');
  assert.equal(env.store.readSidecar('marks').entries.length, 3);
});

test('W1b 纯公式/空/全空白 quote 一律 bad-request 且零写入', async () => {
  const env = makeEnv();
  await assertRejectedNoWrite(env, { blockId: 'l1-ex-1', quote: 'x^3' }, '纯公式渲染文本');
  await assertRejectedNoWrite(env, { blockId: 'l1-ex-1', quote: '\\lim' }, '纯公式 LaTeX');
  await assertRejectedNoWrite(env, { blockId: 'l1-note-3', quote: '' }, '空 quote');
  await assertRejectedNoWrite(env, { blockId: 'l1-note-3', quote: '   ' }, '空格 quote');
  await assertRejectedNoWrite(env, { blockId: 'l1-note-3', quote: '\n\t\n' }, '换行空白 quote');
  assert.equal(env.store.readSidecar('marks').revision, 0);
  assert.equal(env.store.readSidecar('marks').entries.length, 0);
});

test('W1b 旧含 KaTeX/零宽标记：读取/列表兼容、不重绑不改写；判重幂等仍回 created:false；新校验只约束新写入', async () => {
  const legacy = {
    id: 'mk-l1-legacy-1',
    lecture: 'l1',
    blockId: 'l1-note-3',
    quote: '旧段落 x0\u200b+Δx 继续',
    prefix: '旧前',
    suffix: '旧后',
    color: 'amber',
    note: '旧数据',
    createdAt: '2026-12-01T00:00:00.000Z',
  };
  const seed = { schemaVersion: '1.0.0', kind: 'marks', revision: 5, updatedAt: NOW, entries: [legacy] };
  const env = makeEnv({ seedMarks: seed });
  const file = path.join(env.root, 'data/sidecar/marks.json');
  const beforeBytes = fs.readFileSync(file);
  /* 判重幂等分支先于文本校验：旧三元组重放不报错、不重写、不改 revision。 */
  const replay = await addMark(env, {
    blockId: 'l1-note-3',
    quote: legacy.quote,
    prefix: legacy.prefix,
    suffix: legacy.suffix,
    color: legacy.color,
  });
  assert.equal(replay.ok, true, JSON.stringify(replay.error));
  assert.equal(replay.data.created, false);
  assert.equal(replay.data.revision, 5);
  assert.deepEqual(fs.readFileSync(file), beforeBytes, '旧条目重放后 sidecar 字节不变');
  /* 旧引文若作为新写入（换一个块）必须按新模型被拒；不能把旧零宽/KaTeX 文本写入新条目。 */
  await assertRejectedNoWrite(env, { blockId: 'l1-note-1', quote: legacy.quote }, '旧引文新写入');
  /* 新合法写入成功；旧条目逐字段保留、不被重绑/改写。 */
  const created = await addMark(env, { blockId: 'l1-note-3', quote: '普通文本 可标记 的句子。' });
  assert.equal(created.ok, true, JSON.stringify(created.error));
  assert.equal(created.data.created, true);
  assert.equal(created.data.revision, 6);
  const afterEntries = env.store.readSidecar('marks').entries;
  assert.equal(afterEntries.length, 2);
  assert.deepEqual(afterEntries[0], legacy, '旧条目逐字段不变');
  assert.equal(afterEntries[1].quote, '普通文本 可标记 的句子。');
  const listed = await env.bus.dispatch({
    v: 1,
    op: 'query.marks',
    params: { lecture: 'l1', limit: 50, offset: 0 },
    ctx: { caller: 'tool' },
  });
  assert.equal(listed.ok, true, JSON.stringify(listed.error));
  assert.equal(listed.data.total, 2);
  assert.ok(
    listed.data.items.some((item) => item.id === legacy.id && item.quote === legacy.quote),
    'query.marks 列表兼容旧条目',
  );
});

test('W1b 真实 l7 内容样例：标签拼接/跨公式 quote 命中，纯公式与 LaTeX 源拒绝', async () => {
  const contentFile = path.join(HERE, '..', '..', 'src', 'content', 'l7', 'content.json');
  if (!fs.existsSync(contentFile)) return; // 非完整仓库环境下跳过真实内容样例
  const content = JSON.parse(fs.readFileSync(contentFile, 'utf8'));
  const env = makeEnv({ lecture: 'l7', blocks: content.blocks });
  const lean = await addMark(env, {
    lecture: 'l7',
    blockId: 'l7-note-001',
    quote: '一句话微分学中经济应用较多，积分学中物理应用较多——不会出现过于专业的问题。',
  });
  assert.equal(lean.ok, true, JSON.stringify(lean.error));
  assert.equal(lean.data.created, true);
  const cross = await addMark(env, { lecture: 'l7', blockId: 'l7-e1', quote: '已知动点  在曲线  上运动' });
  assert.equal(cross.ok, true, JSON.stringify(cross.error));
  assert.equal(cross.data.created, true);
  await assertRejectedNoWrite(env, { lecture: 'l7', blockId: 'l7-e1', quote: 'y=x^3' }, '真实 l7 纯公式');
  await assertRejectedNoWrite(env, { lecture: 'l7', blockId: 'l7-e1', quote: '$y=x^3$' }, '真实 l7 LaTeX 源');
  assert.equal(env.store.readSidecar('marks').entries.length, 2);
});

test('W1b 子块文本计入父块可定位纯文本（跨块选择起点在父块时可命中）', async () => {
  const blocks = [
    {
      id: 'l2-ex-1',
      type: 'example',
      parent: null,
      order: 0,
      anchor: 'l2-ex-1',
      label: '例 2.1',
      title: '例 2.1',
      data: { difficulty: 'easy', stars: '★' },
      bodyHtml: '<p>父块题干</p>',
      content: [{ k: 'child', id: 'l2-ans-1' }],
    },
    {
      id: 'l2-ans-1',
      type: 'answer',
      parent: 'l2-ex-1',
      order: 0,
      anchor: 'l2-ans-1',
      content: [{ k: 'html', html: '<p>子块解析文字</p>' }],
    },
  ];
  const env = makeEnv({ blocks, lecture: 'l2' });
  /* 纯子块文本写入用子块 blockId（W5 选区起点在答案块内）。 */
  const child = await addMark(env, { lecture: 'l2', blockId: 'l2-ans-1', quote: '子块解析文字' });
  assert.equal(child.ok, true, JSON.stringify(child.error));
  assert.equal(child.data.created, true);
  /* 渲染 DOM 中父块包含子块文本；直接按父块校验同一子块文本也应命中（旧 host 只看父自身 html/bodyHtml）。 */
  const parent = await addMark(env, { lecture: 'l2', blockId: 'l2-ex-1', quote: '子块解析文字' });
  assert.equal(parent.ok, true, JSON.stringify(parent.error));
  assert.equal(parent.data.created, true);
});
