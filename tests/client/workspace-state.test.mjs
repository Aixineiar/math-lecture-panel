/* task-4 多工作区：状态提示修复与 Client 侧契约（design §5.3/§5.5、§6.3 #14/#15/#16）。
 * 覆盖：LS 作用域纯函数（含 default 迁移回落与全局偏好不隔离）、statusTextOf 各分支、
 * 空索引 + 识别 15 讲时的目录/识别页/状态栏文案、activeDoc.error 状态、UI RPC 描述符与 createApi 门面、
 * api.close()/drain() 代际生命周期（长轮询不计、在飞 patch 整段等）。不写盘、不读 data/。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadClientModule, resetMemoryStorage } from './client-fixture.mjs';
import { createPanelFixture, walk, textOf } from './tk170-fixture.mjs';
import { loadInstrumentedClient, PROBE_REACT_STUB } from './client-probe.mjs';
import { panelRemoteMethods } from '../../src/math/operations.mjs';

const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

function statusNodeText(fx) {
  const node = walk(fx.tree).find((n) => n && n.props && n.props.className === 'mlp-status-text');
  return node ? textOf(node) : '';
}

/* ── #14 LS 作用域纯函数 ──────────────────────────────────────────────── */
test('LS 作用域：内容/讲次 6 键按 mlp.panel.ws.<id>.* 隔离；全局偏好保持无前缀；空作用域仍是旧键行为', async () => {
  const { helpers } = await loadClientModule();
  const { LS, readLS, writeLS, setWorkspaceLsScope } = helpers;
  assert.equal(typeof setWorkspaceLsScope, 'function', 'setWorkspaceLsScope 挂在 __mlpTest 接缝（只增）');
  assert.equal(Object.keys(LS).length, 14, 'LS 冻结 14 键不增不减');
  const scopedKey = (id, short) => 'mlp.panel.ws.' + id + '.' + short;

  resetMemoryStorage();

  /* ① 作用域为空：读写旧无前缀键，逐字同历史行为 */
  setWorkspaceLsScope('', { inheritLegacy: false });
  writeLS(LS.docTabs, 'legacy-tabs');
  writeLS(LS.lecture, 'l2');
  writeLS(LS.theme, 'dark');
  assert.equal(localStorage.getItem(LS.docTabs), 'legacy-tabs', '空作用域写旧键');
  assert.equal(localStorage.getItem(LS.lecture), 'l2');
  assert.equal(localStorage.getItem(LS.theme), 'dark');
  assert.equal(readLS(LS.docTabs, 'fallback'), 'legacy-tabs');
  assert.equal(localStorage.getItem('mlp.panel.ws.default.doc-tabs'), null, '空作用域不产生 scoped 键');
  /* LS_LEGACY 连字符旧键回退仍有效（scope 空） */
  localStorage.setItem('mlp-digest-filter', '{"scope":"wrongbook"}');
  assert.equal(readLS(LS.digestFilter, ''), '{"scope":"wrongbook"}', 'LS_LEGACY 回退保留');

  /* ② 非 default 作用域：6 个内容键全部落到 ws.<id> 命名空间，不碰旧无前缀键，也不回落它们 */
  resetMemoryStorage();
  localStorage.setItem(LS.docTabs, 'legacy-doc-tabs');
  localStorage.setItem(LS.lecture, 'legacy-lecture');
  setWorkspaceLsScope('ws-a', { inheritLegacy: true });
  assert.equal(readLS(LS.docTabs, 'fallback'), 'fallback', '非 default 工作区不回落旧无前缀 doc-tabs');
  assert.equal(readLS(LS.lecture, 'fallback'), 'fallback', '非 default 工作区不回落旧无前缀 lecture');
  writeLS(LS.docTabs, 'A-tabs');
  writeLS(LS.lecture, 'A-l9');
  writeLS(LS.dir, 'D:/A/lectures');
  writeLS(LS.digestFilter, 'A-digest');
  writeLS(LS.exampleFilter, 'A-example');
  writeLS(LS.wrongFilter, 'A-wrong');
  assert.equal(localStorage.getItem(scopedKey('ws-a', 'doc-tabs')), 'A-tabs');
  assert.equal(localStorage.getItem(scopedKey('ws-a', 'lecture')), 'A-l9');
  assert.equal(localStorage.getItem(scopedKey('ws-a', 'dir')), 'D:/A/lectures');
  assert.equal(localStorage.getItem(scopedKey('ws-a', 'digest-filter')), 'A-digest');
  assert.equal(localStorage.getItem(scopedKey('ws-a', 'example-filter')), 'A-example');
  assert.equal(localStorage.getItem(scopedKey('ws-a', 'wrongbook-filter')), 'A-wrong');
  assert.equal(localStorage.getItem(LS.docTabs), 'legacy-doc-tabs', 'scoped 写不碰旧无前缀 doc-tabs');
  assert.equal(localStorage.getItem(LS.lecture), 'legacy-lecture', 'scoped 写不碰旧无前缀 lecture');
  assert.equal(localStorage.getItem(LS.dir), null);
  assert.equal(localStorage.getItem(LS.digestFilter), null);

  /* 全局 UI 偏好一律无前缀（即使当前有工作区作用域） */
  const globalKeys = [
    ['pack', 'host'],
    ['theme', 'dark'],
    ['sidebar', '0'],
    ['fullscreen', '1'],
    ['bars', '{bad-json}'],
    ['level', 'lecture'],
    ['tocExamples', '0'],
    ['sideView', 'bookmarks'],
  ];
  for (const [prop, value] of globalKeys) {
    writeLS(LS[prop], value);
    assert.equal(localStorage.getItem(LS[prop]), value, '全局偏好保持无前缀：' + prop);
    assert.equal(
      localStorage.getItem(scopedKey('ws-a', LS[prop].slice('mlp.panel.'.length))),
      null,
      '全局偏好不落工作区命名空间：' + prop,
    );
  }

  /* ③ wsB 与 wsA 互不可见；切回 wsA 仍读自己的值 */
  setWorkspaceLsScope('ws-b', { inheritLegacy: false });
  assert.equal(readLS(LS.docTabs, 'fallback'), 'fallback', 'wsB 读不到 wsA 的页签');
  assert.equal(readLS(LS.lecture, 'fallback'), 'fallback');
  assert.equal(readLS(LS.dir, 'fallback'), 'fallback');
  writeLS(LS.docTabs, 'B-tabs');
  assert.equal(localStorage.getItem(scopedKey('ws-b', 'doc-tabs')), 'B-tabs');
  assert.equal(localStorage.getItem(scopedKey('ws-a', 'doc-tabs')), 'A-tabs', 'wsB 的写不改 wsA');
  setWorkspaceLsScope('ws-a', { inheritLegacy: false });
  assert.equal(readLS(LS.docTabs, ''), 'A-tabs', '切回 wsA 读自己的值');
  assert.equal(readLS(LS.docTabs, ''), readLS(LS.docTabs, ''), '稳定');
  assert.notEqual(readLS(LS.docTabs, ''), 'B-tabs');

  /* ④ 非法 id / 非字符串：作用域清空（写回旧键，绝不拼出越界命名空间） */
  for (const bad of ['../evil', 'A/B', '', null, 'a.b', '-x', 'x'.repeat(70)]) {
    setWorkspaceLsScope(bad, { inheritLegacy: true });
    writeLS(LS.docTabs, 'safe-' + String(bad));
    assert.equal(localStorage.getItem(LS.docTabs), 'safe-' + String(bad), '非法 id 回落旧键：' + String(bad));
    assert.equal(localStorage.getItem('mlp.panel.ws..doc-tabs'), null, '非法 id 不拼出空 slug 命名空间');
    assert.equal(localStorage.getItem('mlp.panel.ws.../evil.doc-tabs'), null, '非法 id 不拼出越界命名空间');
  }
});

test('LS 作用域 default 迁移回落：scoped 缺失时才读旧无前缀键（含连字符旧键），命中后只写 scoped、不双写', async () => {
  const { helpers } = await loadClientModule();
  const { LS, readLS, writeLS, setWorkspaceLsScope } = helpers;
  resetMemoryStorage();
  localStorage.setItem(LS.docTabs, 'legacy-tabs');
  localStorage.setItem(LS.lecture, 'legacy-lecture');
  localStorage.setItem(LS.dir, 'D:/legacy/src');
  localStorage.setItem('mlp-digest-filter', '{"scope":"wrongbook"}');

  setWorkspaceLsScope('default', { inheritLegacy: true });
  assert.equal(readLS(LS.docTabs, ''), 'legacy-tabs', 'default 缺 scoped 时回落旧无前缀 doc-tabs');
  assert.equal(readLS(LS.lecture, ''), 'legacy-lecture', 'default 缺 scoped 时回落旧无前缀 lecture');
  assert.equal(readLS(LS.dir, ''), 'D:/legacy/src', 'default 缺 scoped 时回落旧无前缀 dir');
  assert.equal(readLS(LS.digestFilter, ''), '{"scope":"wrongbook"}', 'default 回落时连字符旧键也生效');
  assert.equal(readLS(LS.exampleFilter, 'fallback'), 'fallback', '没有旧值仍走默认值');
  assert.equal(localStorage.getItem('mlp.panel.ws.default.lecture'), null, '只读回落不落盘');

  writeLS(LS.docTabs, 'scoped-tabs');
  assert.equal(localStorage.getItem('mlp.panel.ws.default.doc-tabs'), 'scoped-tabs', '写只写 scoped 键');
  assert.equal(localStorage.getItem(LS.docTabs), 'legacy-tabs', '不双写：旧无前缀键保持原值');
  assert.equal(readLS(LS.docTabs, ''), 'scoped-tabs', 'scoped 键存在后优先于旧键');
  writeLS(LS.lecture, 'l4');
  assert.equal(localStorage.getItem('mlp.panel.ws.default.lecture'), 'l4');
  assert.equal(localStorage.getItem(LS.lecture), 'legacy-lecture');

  /* inheritLegacy:false 的 default 不回落旧键；默认参数（未传 options）按 default 继承 */
  setWorkspaceLsScope('default', { inheritLegacy: false });
  assert.equal(readLS(LS.dir, 'fallback'), 'fallback', 'inheritLegacy:false 不回落旧键');
  setWorkspaceLsScope('default');
  assert.equal(readLS(LS.dir, 'fallback'), 'D:/legacy/src', 'default 未传 inheritLegacy 默认继承');

  /* 其他工作区即便传 inheritLegacy:true 也不回落（只有 default 可继承） */
  setWorkspaceLsScope('ws-c', { inheritLegacy: true });
  assert.equal(readLS(LS.lecture, 'fallback'), 'fallback', '非 default 永不回落旧键');

  /* 回到空作用域：旧键读写逐字恢复历史行为 */
  setWorkspaceLsScope('', { inheritLegacy: false });
  assert.equal(readLS(LS.docTabs, ''), 'legacy-tabs');
  writeLS(LS.docTabs, 'plain-tabs');
  assert.equal(localStorage.getItem(LS.docTabs), 'plain-tabs');
});

/* ── #15 状态文案分支 ─────────────────────────────────────────────────── */
test('statusTextOf：只有真打开了正文页签且未就绪/未报错才说「正文加载中…」；索引空 + 已识别 → 可操作的未构建提示', () => {
  const { helpers } = loadInstrumentedClient({ expose: ['statusTextOf'] });
  const statusTextOf = helpers.statusTextOf;
  const recognized = {
    dir: 'D:/lectures',
    lectures: Array.from({ length: 15 }, (_, i) => ({ key: 'l' + (i + 1) })),
    chapters: [],
    ignored: [],
    source: 'config',
  };
  const emptyRecognition = { dir: '', lectures: [], chapters: [], ignored: [], source: 'config' };
  const base = {
    activeDoc: null,
    ready: false,
    blocks: [],
    lectures: [],
    recognition: recognized,
    progressStatus: '',
    digestMode: '',
    digestLec: {},
    digestLecture: '',
    digestBook: null,
    digestBookBusy: null,
    digestBookError: '',
    digestBookSrc: '',
    digestBookShownMs: 0,
    digestBookToc: null,
  };

  assert.equal(
    statusTextOf({ ...base }),
    '已识别 15 讲，当前工作区未构建（无索引）',
    '索引空 + 识别 15 讲：明确报未构建/无索引，不再说加载中',
  );
  assert.equal(
    statusTextOf({ ...base, recognition: emptyRecognition }),
    '当前工作区没有可读讲次 · 已识别 0 讲',
    '索引空且没识别到讲：当前工作区没有可读讲次',
  );
  assert.equal(statusTextOf({ ...base, recognition: null }), '当前工作区没有可读讲次', '无识别报告时也不说加载中');
  assert.equal(
    statusTextOf({ ...base, lectures: [{ key: 'l1' }] }),
    '未打开讲次 · 已识别 15 讲',
    '有索引但没开页签 → 未打开讲次',
  );
  assert.equal(
    statusTextOf({ ...base, lectures: [{ key: 'l1' }], activeDoc: { kind: 'lecture' }, ready: false }),
    '正文加载中… · 已识别 15 讲',
    '确实打开了正文且未就绪 → 仍说正文加载中…',
  );
  assert.equal(
    statusTextOf({
      ...base,
      lectures: [{ key: 'l1' }],
      activeDoc: { kind: 'lecture' },
      ready: true,
      blocks: [{}, {}, {}],
    }),
    '正文就绪 · 3 块 · 已识别 15 讲',
    '就绪仍报块数',
  );
  assert.equal(
    statusTextOf({
      ...base,
      lectures: [{ key: 'l1' }],
      activeDoc: { kind: 'lecture', error: 'math-lecture/not-found' },
    }),
    '正文加载失败 · 已识别 15 讲',
    'activeDoc.error → 正文加载失败（不再被加载中掩盖）',
  );
  assert.equal(
    statusTextOf({
      ...base,
      lectures: [{ key: 'l1' }],
      activeDoc: { kind: 'lecture', error: 'x' },
      ready: false,
    }).includes('正文加载中'),
    false,
    'error 与 loading 互斥',
  );
  assert.equal(
    statusTextOf({
      ...base,
      recognition: { ...recognized, error: 'directory-not-found', source: 'config' },
    }),
    '当前工作区没有可读讲次 · 识别失败（配置目录不存在或路径无效）',
    '识别报错时不冒充已识别 N 讲',
  );
  /* 回归：digest 模式仍只报汇总口径（不掺正文状态） */
  assert.equal(
    statusTextOf({
      ...base,
      digestMode: 'book',
      digestBook: { items: 2, chunks: 1, totalBytes: 1048576, lectures: 1, chapters: 0 },
    }),
    '汇总 · 2 题 · 1 片 / 1.0 MiB',
    'digest 状态口径不变',
  );
});

/* ── #15 可渲染空态：lectures=[] + recognition 15 讲 ───────────────────── */
test('空索引 + 识别 15 讲（渲染）：状态栏、总目录、识别页三处都区分「识别到原件」与「可读索引 0」，不再出现「正文加载中…」', async (t) => {
  const recognized = Array.from({ length: 15 }, (_, i) => ({
    number: i + 1,
    key: 'l' + (i + 1),
    title: '第' + (i + 1) + '讲',
    file: 'l' + (i + 1) + '.html',
  }));
  let listMetaKeys = [];
  const recognizeCallArgs = [];
  const fx = createPanelFixture({
    lectures: [],
    api: {
      /* 真实 Host 形状（ST-55）：listLectures().recognition 只有脱敏元信息，**不含 lectures**。
       * 未构建工作区的可读索引为 0；识别到的 15 讲原始文件只有 recognizeFolder() 的完整报告里才有。 */
      async listLectures() {
        const recognition = {
          dir: 'D:/lectures',
          ignored: [],
          chapters: [{ id: 'ch1', title: '第一章', lectures: [1, 2] }],
          readBytes: 123,
          skipped: 0,
        };
        listMetaKeys = Object.keys(recognition);
        return { index: { lectures: [], chapters: [] }, recognition };
      },
      async recognizeFolder(...args) {
        recognizeCallArgs.push(args);
        assert.equal(args.length, 1, 'recognizeFolder 按描述符传 1 个位置实参');
        assert.equal(args[0], undefined, '无 LS.dir 覆盖时不带目录，让 Host 用活动工作区的默认目录');
        return {
          dir: 'D:/lectures',
          lectures: recognized,
          chapters: [{ id: 'ch1', title: '第一章', lectures: [1, 2] }],
          ignored: [],
          readBytes: 123,
          skipped: 0,
        };
      },
    },
  });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();

  const panel = walk(fx.tree).find(
    (n) => n && n.props && n.props.panel && typeof n.props.panel.openDigestTab === 'function',
  );
  assert.ok(panel, '面板已挂载');
  const state = panel.props.panel;
  assert.equal(state.lectures.length, 0, '可读索引确实是 0 讲');
  assert.equal(state.recognition.lectures.length, 15, '识别报告确实是 15 讲（来自 recognizeFolder 完整报告）');
  assert.equal(recognizeCallArgs.length, 1, '无 LS.dir 覆盖时挂载向 Host 默认目录取一次完整识别报告');
  assert.equal(recognizeCallArgs[0][0], undefined, '默认目录不由 Client 拼：recognizeFolder 不带目标目录');
  assert.deepEqual(
    listMetaKeys.slice().sort(),
    ['chapters', 'dir', 'ignored', 'readBytes', 'skipped'],
    'fake 的 listLectures recognition 是真实 Host 形状：脱敏元信息，不含 lectures',
  );
  assert.equal(state.activeDoc, null, '没有打开任何正文页签');

  const status = statusNodeText(fx);
  assert.equal(status.includes('正文加载中'), false, 'status bar 不再说「正文加载中…」');
  assert.match(status, /已识别 15 讲，当前工作区未构建（无索引）/, '状态栏给出未构建/无索引的可操作提示');

  const bookNode = walk(fx.tree).find((n) => n && typeof n.type === 'function' && n.type.name === 'BookTocList');
  assert.ok(bookNode, 'BookTocList 节点在树上');
  const bookProps = bookNode.props;
  assert.equal(
    bookProps.recognition && bookProps.recognition.lectures.length,
    15,
    '侧栏把已有的识别报告传给 BookTocList',
  );
  const bookText = textOf(bookNode.type(bookProps));
  assert.match(bookText, /已识别 15 讲原始文件/, '目录空态说明识别到 15 讲原件');
  assert.match(bookText, /当前工作区没有可读的已构建讲次/, '目录空态说明当前工作区没有可读的已构建讲次');
  assert.match(bookText, /npm run build:all/, '目录空态给出构建命令');
  assert.match(bookText, /切换到已构建的工作区/, '目录空态给出切换工作区的出路');
  assert.equal(bookText.includes('还没有可读的讲次。先识别数据文件夹。'), false, '不再沿用误导性的「先识别」旧空态');

  /* 直接调识别页前先切到识别视图（与 w35-recognition 的 recognitionViewText 同口径） */
  state.switchSideView('recognition');
  fx.render();
  const recogNode = walk(fx.tree).find((n) => n && typeof n.type === 'function' && n.type.name === 'RecognitionReport');
  assert.ok(recogNode, 'RecognitionReport 节点在树上（切到识别视图后）');
  assert.equal(recogNode.props.readableCount, 0, '识别页拿到已有 lectures.length = 0 为可读索引数');
  const recogText = textOf(recogNode.type(recogNode.props));
  assert.match(recogText, /识别 15 讲 \/ 1 章/, '识别数仍显示 15 讲（章数取完整报告）');
  assert.match(recogText, /可读索引 0 讲/, '识别页同时给出可读索引 0 讲');
  assert.match(recogText, /已识别 15 讲原始文件/, '识别页同样显示已识别但未构建的提示');

  assert.equal(fx.text().includes('正文加载中…'), false, '整棵面板树任何位置都不再出现「正文加载中…」');
});

test('无 LS 覆盖时 recognizeFolder 调用失败：回退到 listLectures 的脱敏元信息（保留来源归因，不冒充已识别）', async (t) => {
  const fx = createPanelFixture({
    lectures: [],
    api: {
      async listLectures() {
        return {
          index: { lectures: [], chapters: [] },
          recognition: { dir: 'D:/lectures', ignored: [], chapters: [], readBytes: 1, skipped: 0 },
        };
      },
      async recognizeFolder() {
        throw new Error('mathLecture 服务未就绪');
      },
    },
  });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();
  const panel = walk(fx.tree).find(
    (n) => n && n.props && n.props.panel && typeof n.props.panel.openDigestTab === 'function',
  );
  const state = panel.props.panel;
  assert.equal(state.lectures.length, 0);
  assert.ok(state.recognition, '仍设置识别状态（来自 listLectures 元信息兜底）');
  assert.equal(state.recognition.lectures.length, 0, '拿不到完整报告时讲次清单为空');
  assert.equal(state.recognition.dir, 'D:/lectures', '兜底保留目录归因');
  assert.equal(state.recognition.source, 'config', '兜底保留来源归因');
  assert.match(statusNodeText(fx), /已识别 0 讲/, '不冒充已识别 N 讲');
  const bookNode = walk(fx.tree).find((n) => n && typeof n.type === 'function' && n.type.name === 'BookTocList');
  assert.match(
    textOf(bookNode.type(bookNode.props)),
    /还没有可读的讲次。先识别数据文件夹。/,
    '没有识别到任何原始讲次时沿用原空态（不误报「已识别但未构建」）',
  );
});

test('识别页可选 readableCount：未传时按未知处理（旧输出原样、不渲染未构建警告）；传了正值也不告警', () => {
  /* 组件返回 vnode 树：用能建节点的最小 React（probe 默认 createElement 返回 null，textOf 读不到文本） */
  const nodeReact = {
    ...PROBE_REACT_STUB,
    createElement(type, props, ...children) {
      return { type, props: props || {}, children: children.flat(Infinity) };
    },
  };
  const { helpers } = loadInstrumentedClient({
    expose: ['RecognitionReport', 'BookTocList'],
    react: nodeReact,
  });
  const report = {
    dir: 'D:/lectures',
    lectures: Array.from({ length: 3 }, (_, i) => ({
      key: 'l' + (i + 1),
      title: '第' + (i + 1) + '讲',
      file: 'l' + (i + 1) + '.html',
    })),
    chapters: [{ id: 'ch1', title: '极限', lectures: [1, 2] }],
    ignored: [],
    source: 'config',
  };
  const legacy = textOf(helpers.RecognitionReport({ report, folder: 'D:/fallback', busy: false, onRerun: () => {} }));
  assert.match(legacy, /识别 3 讲 \/ 1 章/, '旧调用（不传 readableCount）仍输出原识别计数');
  assert.equal(legacy.includes('可读索引'), false, '未传 readableCount 不显示可读索引');
  assert.equal(legacy.includes('原始文件'), false, '未传 readableCount 不渲染未构建警告');

  const built = textOf(
    helpers.RecognitionReport({ report, folder: '', busy: false, onRerun: () => {}, readableCount: 3 }),
  );
  assert.match(built, /识别 3 讲 \/ 1 章 · 可读索引 3 讲/);
  assert.equal(built.includes('原始文件'), false, '可读索引 > 0 时不告警');

  const unbuilt = textOf(
    helpers.RecognitionReport({ report, folder: '', busy: false, onRerun: () => {}, readableCount: 0 }),
  );
  assert.match(unbuilt, /可读索引 0 讲/);
  assert.match(unbuilt, /已识别 3 讲原始文件/, 'readableCount=0 且识别 > 0 → 未构建提示');

  const empty = textOf(
    helpers.RecognitionReport({
      report: { ...report, lectures: [] },
      folder: '',
      busy: false,
      onRerun: () => {},
      readableCount: 0,
    }),
  );
  assert.equal(empty.includes('原始文件'), false, '识别 0 讲时不出现未构建提示');

  /* 目录组件：不传 recognition（旧调用）→ 仍用 g9 锁定的原空态文案 */
  const legacyBook = textOf(
    helpers.BookTocList({
      lectures: [],
      chapters: [],
      activeKey: '',
      loadError: '',
      onOpen: () => {},
      onOpenDigest: () => {},
      digestOn: false,
    }),
  );
  assert.match(legacyBook, /还没有可读的讲次。先识别数据文件夹。/, '旧调用沿用 emptyNoLectures 原值（g9 锁定）');
  assert.equal(legacyBook.includes('原始文件'), false, '未传 recognition 不产生未构建提示');
  /* 识别报告带 error 时也不冒充「已识别但未构建」 */
  const erroredBook = textOf(
    helpers.BookTocList({
      lectures: [],
      chapters: [],
      activeKey: '',
      loadError: '',
      onOpen: () => {},
      onOpenDigest: () => {},
      digestOn: false,
      recognition: { ...report, error: 'directory-not-found' },
    }),
  );
  assert.match(erroredBook, /还没有可读的讲次。先识别数据文件夹。/, '识别报错时仍用原空态（先识别）');
});

/* activeDoc.error 渲染态：状态栏「正文加载失败」 */
test('正文取件失败（渲染）：状态栏显示「正文加载失败」，不再显示「正文加载中…」', async (t) => {
  const fx = createPanelFixture({
    storage: {
      'mlp.panel.doc-tabs': JSON.stringify({ active: 0, tabs: [{ kind: 'lecture', key: 'l1' }] }),
    },
    api: {
      async readLectureFile() {
        throw new Error('readLectureFile failed: math-lecture/not-found');
      },
    },
  });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();
  const panel = walk(fx.tree).find(
    (n) => n && n.props && n.props.panel && typeof n.props.panel.openDigestTab === 'function',
  );
  assert.ok(panel.props.panel.activeDoc, '活动页签在');
  assert.ok(panel.props.panel.activeDoc.error, '取件失败已落到 activeDoc.error');
  const status = statusNodeText(fx);
  assert.match(status, /^正文加载失败/, '状态栏首段报正文加载失败');
  assert.equal(status.includes('正文加载中'), false, '失败态不得同时显示加载中');
  assert.match(fx.text(), /正文取件失败/, '正文区仍保留错误封面（既有行为）');
});

/* ── #16 UI RPC 契约 ─────────────────────────────────────────────────── */
test('UI RPC 契约：WORKSPACE_REMOTE_METHODS 单独成表（不进冻结 REMOTE_METHODS）；descriptors 合并两条且 switchWorkspace 参数为 [id]', () => {
  const { helpers } = loadInstrumentedClient({ expose: ['MATH_LECTURE_REMOTE'] });
  const baseEntries = panelRemoteMethods();
  const baseNames = baseEntries.map(([name]) => name);
  assert.equal(baseEntries.length, 70, '冻结的 70 条面板 RPC 单源不变');

  /* 原表与 panelRemoteMethods() 逐项相等且键序一致，两条工作区 RPC 不在其中 */
  assert.deepEqual(helpers.REMOTE_METHODS, Object.fromEntries(baseEntries), 'REMOTE_METHODS 原表未变');
  assert.deepEqual(Object.keys(helpers.REMOTE_METHODS), baseNames, 'REMOTE_METHODS 键序未变');
  assert.equal(baseNames.includes('listWorkspaces'), false);
  assert.equal(baseNames.includes('switchWorkspace'), false);

  assert.deepEqual(
    helpers.WORKSPACE_REMOTE_METHODS,
    { listWorkspaces: [], switchWorkspace: ['id'] },
    '独立工作区 RPC 表与契约逐字一致',
  );

  const descriptors = helpers.MATH_LECTURE_REMOTE.descriptors;
  assert.equal(descriptors.length, baseNames.length + 2, '描述符 = 冻结 70 条 + 工作区 2 条');
  assert.deepEqual(
    descriptors.slice(0, baseNames.length).map((d) => d.method),
    baseNames,
    '原 70 条描述符顺序不变',
  );
  const tail = descriptors.slice(-2);
  assert.deepEqual(
    tail.map((d) => d.method),
    ['listWorkspaces', 'switchWorkspace'],
    '两条工作区 RPC 追加在描述符尾部',
  );
  assert.deepEqual(tail[0].parameters, [], 'listWorkspaces 无参数');
  assert.deepEqual(
    tail[1].parameters.map((p) => p.name),
    ['id'],
    'switchWorkspace 参数名 id',
  );
  /* 描述符 id/codec 的包前缀由构建期投影写成当前包名（buildClientSource 会重写），形态与冻结 70 条一致 */
  const pkgPrefix = helpers.MATH_LECTURE_REMOTE.package;
  assert.ok(typeof pkgPrefix === 'string' && pkgPrefix.length > 0, 'remote 包名在位');
  for (const d of tail) {
    assert.equal(d.id, pkgPrefix + '#mathLecture/' + d.method, 'id 形态：<包名>#mathLecture/<method>');
    assert.equal(d.service, 'mathLecture');
    assert.equal(d.namespace, 'mathLecture');
    assert.deepEqual(d.invocation, { kind: 'direct' });
    assert.deepEqual(d.result, { mode: 'src-json' });
  }
  for (const p of tail[1].parameters) {
    assert.equal(p.wire, 'id');
    assert.equal(p.source, 'json');
    assert.equal(p.codec.mode, 'strict');
    assert.equal(p.codec.typeSymbol, pkgPrefix + '#src-json');
  }
});

test('createApi 门面：listWorkspaces() 无实参、switchWorkspace(id) 单实参调网关；结果值原样回传', async () => {
  const { helpers } = loadInstrumentedClient({ expose: ['createApi'] });
  const calls = [];
  const snapshot = { activeId: 'default', workspaces: [{ id: 'default', name: '高数讲义' }] };
  const gateway = {
    async listWorkspaces(...args) {
      calls.push(['listWorkspaces', args.length]);
      return snapshot;
    },
    async switchWorkspace(...args) {
      calls.push(['switchWorkspace', args.length, args[0]]);
      return snapshot;
    },
  };
  const api = helpers.createApi({ remote: { mathLecture: gateway } });
  assert.equal(typeof api.listWorkspaces, 'function', 'api.listWorkspaces 存在');
  assert.equal(typeof api.switchWorkspace, 'function', 'api.switchWorkspace 存在');
  assert.deepEqual(await api.listWorkspaces(), snapshot);
  assert.deepEqual(await api.switchWorkspace('linear-algebra'), snapshot);
  assert.deepEqual(calls, [
    ['listWorkspaces', 0],
    ['switchWorkspace', 1, 'linear-algebra'],
  ]);
  assert.equal(typeof api.close, 'function');
  assert.equal(typeof api.drain, 'function');
});

/* ── api 代际生命周期（§5.2 的 createApi 侧）──────────────────────────── */
test('api.close()/drain()：close 后 call/patchSidecar 拒绝且不发 RPC；drain 等普通在飞 call，长轮询不计入', async () => {
  const { helpers } = loadInstrumentedClient({ expose: ['createApi'] });
  const calls = [];
  let releaseRead;
  const readGate = new Promise((resolve) => {
    releaseRead = resolve;
  });
  const gateway = {
    async listLectures(...args) {
      calls.push(['listLectures', args.length]);
      return { index: { lectures: [] } };
    },
    async readSidecar(kind) {
      calls.push(['readSidecar', kind]);
      await readGate;
      return { revision: 1, entries: [] };
    },
    async writeSidecar(...args) {
      calls.push(['writeSidecar', ...args]);
      return { revision: 2 };
    },
    async intentPoll(...args) {
      calls.push(['intentPoll', args.length]);
      return new Promise(() => {});
    },
    async eventPoll(...args) {
      calls.push(['eventPoll', args.length]);
      return new Promise(() => {});
    },
  };
  const api = helpers.createApi({ remote: { mathLecture: gateway } });

  /* 普通在飞 call：close 不打断已发出的 RPC，drain 必须等它落完 */
  const pending = api.call('readSidecar', 'progress');
  assert.deepEqual(calls, [['readSidecar', 'progress']]);
  api.close();
  assert.equal(api.isClosed(), true, 'close 后 isClosed=true');
  api.close(); /* 幂等 */
  let drained = false;
  const draining = api.drain().then(() => {
    drained = true;
  });
  await tick();
  assert.equal(drained, false, '在飞 call 未回，drain 不放行');

  /* close 后：call 与 patchSidecar 都以 workspace-switched 拒绝，且不触达网关 */
  const beforeReject = calls.length;
  await assert.rejects(
    api.call('listLectures'),
    (err) => err.code === 'workspace-switched' && err.reason === 'workspace-switched',
    'close 后 call 被拒',
  );
  await assert.rejects(
    api.patchSidecar('progress', (draft) => draft),
    (err) => err.code === 'workspace-switched',
    'close 后新 patchSidecar 被拒',
  );
  await assert.rejects(api.listLectures(), (err) => err.code === 'workspace-switched', '门面方法同样被拒');
  assert.equal(calls.length, beforeReject, '被拒调用不触达网关');

  releaseRead();
  await pending;
  await draining;
  assert.equal(drained, true, '在飞 call 落完后 drain 放行');
  assert.equal(api.stats().inFlight, 0);
  assert.equal(calls.filter((c) => c[0] === 'listLectures').length, 0, 'close 后没有任何 listLectures 触达网关');

  /* 长轮询不计入 drain：挂起的 intentPoll / eventPoll 不阻止切区 */
  const api2 = helpers.createApi({ remote: { mathLecture: gateway } });
  const poll = api2.call('intentPoll', 0, 1000, 10);
  const ev = api2.call('eventPoll', 0, [], 1000, 10);
  const ev2 = api2.call('intentPoll', 0, 1000, 10); /* 重复挂起也无妨 */
  void poll;
  void ev;
  void ev2;
  await tick();
  assert.ok(calls.some((c) => c[0] === 'intentPoll'));
  assert.ok(calls.some((c) => c[0] === 'eventPoll'));
  api2.close();
  const state = await Promise.race([api2.drain().then(() => 'drained'), tick(50).then(() => 'timeout')]);
  assert.equal(state, 'drained', '长轮询不纳入 drain（挂起的 intentPoll/eventPoll 不阻塞切区）');
  assert.equal(api2.stats().inFlight, 0);
  await assert.rejects(
    api2.call('eventPoll', 0, [], 1000, 10),
    (err) => err.code === 'workspace-switched',
    '关闭后长轮询调用也被拒',
  );
});

test('api.patchSidecar 整段计入 drain：close 时已开始的「读→改→写」仍完成且先于 drain 放行；不跨过切区', async () => {
  const { helpers } = loadInstrumentedClient({ expose: ['createApi'] });
  const calls = [];
  let releaseRead;
  const readGate = new Promise((resolve) => {
    releaseRead = resolve;
  });
  let armed = false;
  const gateway = {
    async readSidecar(kind) {
      calls.push(['readSidecar', kind]);
      if (armed && kind === 'progress') await readGate;
      return { revision: 7, lectures: [] };
    },
    async writeSidecar(kind, data, expectedRevision) {
      calls.push(['writeSidecar', kind, expectedRevision]);
      return { revision: 8 };
    },
  };
  const api = helpers.createApi({ remote: { mathLecture: gateway } });
  armed = true;
  const patch = api.patchSidecar('progress', (draft) => {
    calls.push(['mutate']);
    draft.lectures = { l1: { blockId: 'b09' } };
    return draft;
  });
  await tick();
  assert.deepEqual(calls, [['readSidecar', 'progress']], 'patch 的读已发出并挂在闸门上');
  api.close();
  let drained = false;
  const draining = api.drain().then(() => {
    drained = true;
  });
  await tick();
  assert.equal(drained, false, 'patch 整段未完成时 drain 不放行（即使当前没有普通在飞 RPC）');
  assert.equal(api.stats().patchSegments, 1, 'patch 段在飞计数可见');
  releaseRead();
  const result = await patch;
  await draining;
  assert.equal(result.revision, 8, '已开始的 patch 仍完整写完');
  assert.equal(drained, true, '整段写完 drain 才放行');
  assert.deepEqual(
    calls,
    [['readSidecar', 'progress'], ['mutate'], ['writeSidecar', 'progress', 7]],
    'close 发生在读之后：mutate 与带旧 revision 的写仍走完，再由 drain 放行',
  );
  assert.equal(api.stats().inFlight, 0);
  assert.equal(api.stats().patchSegments, 0);
  await assert.rejects(
    api.patchSidecar('progress', (draft) => draft),
    (err) => err.code === 'workspace-switched',
    'close 之后新发起的 patch 不在豁免范围',
  );
  assert.equal(calls.length, 3, '被拒的新 patch 不再发任何 RPC');
});
