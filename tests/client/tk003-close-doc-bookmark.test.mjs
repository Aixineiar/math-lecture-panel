/* 2026-12-01 审查 · TK-3（fe-func-03 补验证+复现测试，覆盖发现 D7-#2 / D7-#3，P1，未运行验证项）。
 * 核验卡：REVIEW-VERIFY TK-3。修法卡：REVIEW-TASKS TK-3（前置给 TK-4）。
 *
 * 缺陷：client.js:2303-2325 的 closeDoc 顺位激活右邻页签时只 setActiveKey + writeLS，
 * 不恢复 posRef.current / selRef.current（对照 activateDoc:2291-2292 是有恢复的）。
 * 于是「开两讲 → 在第1讲读到中间 → 关第1讲（自动激活第2讲）→ 加书签」时，
 * 书签的 lecture 取第2讲的 key，blockId 却还是第1讲的块。
 *
 * 本文件断言的是正确行为：书签的 lecture 与 blockId 必须同属一讲。
 * 手法：把真实的 closeDoc / openBookmarkDraft 函数体从源码切出来，用桩 ref 执行（Node 无渲染环境，
 * 见 tests/client/client-probe.mjs），走完同一串状态转移后看拿到的 draft。
 *
 * 取位接缝契约（TK-4 落地时二选一即可，本文件两条路都支持）：
 *   ① 在 closeDoc 里补 posRef/selRef 恢复（源码里不再出现「只 setActiveKey + writeLS」）；
 *   ② 把取位抽成纯函数并暴露出来，本文件优先用它：
 *      __mlpTest.bookmarkDraftOf({ lectureKey, pos, docPos, blocks, tocItems, bookmarkEntries, bmEntries })
 *        lectureKey：当前活动页签的讲次 key（closeDoc 之后是新讲）
 *        pos：posRef.current（可能残留上一讲的块）
 *        docPos：docPosRef.get(活动页签 id)（可为 null）
 *        blocks / tocItems：当前讲次的块与讲内目录
 *        bookmarkEntries：书签条目的已有列表（可空，描述性新键）
 *        bmEntries：bookmarkEntries 的兼容别名（旧键保留，只增不减）
 *        → { lecture, blockId, anchor, title, note, id } 或 null（取不到位置时）
 *      取位规则：pos.blockId 不属于 blocks 而 docPos 有值时用 docPos；都取不到返回 null。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadClientModule } from './client-fixture.mjs';
import { clientSource, extractCallback, callWithScope, loadInstrumentedClient } from './client-probe.mjs';

/* 两讲的块表：块 id 带讲次前缀，跨讲一眼能看出来源 */
const L2_BLOCKS = [
  { id: 'l2-b01', anchor: 'a1', label: '第2讲 2.1 导数' },
  { id: 'l2-b03', anchor: 'a3', label: '第2讲 2.3 求导法则' },
];
/* 第 1 讲读到中间的块（l1-b07），以及两讲各自记录在 docPosRef 里的位置 */
const L1_POS = { blockId: 'l1-b07', anchor: 'a7', scrollRatio: 0.4 };
const L2_POS = { blockId: 'l2-b03', anchor: 'a3', scrollRatio: 0.1 };

/* 组件里 closeDoc 看见的那一组 ref / setter，按 client.js 的实际用法给出桩。
 * setActiveKey 同步写 stateRef.current.activeKey：面板下一轮渲染时 stateRef 就是这个值。 */
function makePanelState() {
  const stateRef = { current: { activeKey: 'l1' } };
  const LS = { lecture: 'mlp.panel.lecture', docTabs: 'mlp.panel.doc-tabs' };
  const calls = { setActiveKey: [], writeLS: [], setDocActive: [] };
  const stubs = {
    docTabsRef: {
      current: [
        { id: 't1', kind: 'lecture', key: 'l1', url: null },
        { id: 't2', kind: 'lecture', key: 'l2', url: null },
      ],
    },
    docActiveRef: { current: 't1' },
    setDocTabs: () => {},
    setDocActive: (id) => calls.setDocActive.push(id),
    setActiveKey: (key) => {
      calls.setActiveKey.push(key);
      stateRef.current.activeKey = key;
    },
    writeLS: (key, value) => calls.writeLS.push([key, value]),
    bridgesRef: { current: new Map() },
    frameMapRef: { current: new Map() },
    selCleanupRef: { current: new Map() },
    selRef: { current: { quote: '第1讲的选区快照', blockId: 'l1-b07' } },
    posRef: { current: Object.assign({}, L1_POS) },
    docPosRef: {
      current: new Map([
        ['t1', Object.assign({}, L1_POS)],
        ['t2', Object.assign({}, L2_POS)],
      ]),
    },
    /* TK-1：closeDoc 不再撤销 Blob URL（正文 Blob 由 docBlobCacheRef 接管），桩作用域同步去掉 URL；
     * 函数体若仍引用 URL，这里会直接抛 ReferenceError。
     * TK-50：顺位激活会写回讲内目录（与 activateDoc 同口径），固定桩作用域补这三个名字。 */
    tocCacheRef: { current: new Map() },
    setTocItems: () => {},
    setTocReady: () => {},
    LS,
  };
  return { stubs, stateRef, calls };
}

/* 取「点添加书签后拿到的草稿」：有纯函数接缝就用接缝，否则执行真实的 openBookmarkDraft 函数体。 */
function bookmarkDraftAfter(panel, seam) {
  const { stubs, stateRef } = panel;
  const activeDocId = stubs.docActiveRef.current;
  if (typeof seam === 'function') {
    return seam({
      lectureKey: stateRef.current.activeKey,
      pos: stubs.posRef.current,
      docPos: stubs.docPosRef.current.get(activeDocId) || null,
      blocks: L2_BLOCKS,
      tocItems: [],
      bookmarkEntries: [],
      bmEntries: [],
    });
  }
  const extracted = extractCallback('openBookmarkDraft');
  if (/bookmarkDraftOf/.test(extracted.body)) {
    throw new Error('openBookmarkDraft 已改调 bookmarkDraftOf，请把该纯函数暴露到 __mlpTest（契约见本文件头）');
  }
  let draft = null;
  callWithScope(extracted, {
    modalTriggerRef: { current: {} },
    stateRef,
    blocks: L2_BLOCKS,
    posRef: stubs.posRef,
    bookmarkEntries: [],
    bmEntries: [],
    tocItems: [],
    setBookmarkDraft: (value) => {
      draft = value;
    },
    /* 旧名作为测试桩别名保留，防止旧调用方断链 */
    setBmDraft: (value) => {
      draft = value;
    },
    pushToast: (msg) => {
      throw new Error('取位失败走了 Toast 分支：' + msg);
    },
    document: { activeElement: null },
  });
  return draft;
}

/* 找纯函数接缝：先看 __mlpTest，再看工厂级函数（源码里有就可以插桩暴露）。都没有返回 null。 */
async function resolveBookmarkDraftOf() {
  const { helpers } = await loadClientModule();
  if (helpers && typeof helpers.bookmarkDraftOf === 'function') return helpers.bookmarkDraftOf;
  const src = clientSource();
  if (!/\bbookmarkDraftOf\b/.test(src)) return null;
  try {
    const probed = loadInstrumentedClient({ expose: ['bookmarkDraftOf'] });
    if (probed.helpers && typeof probed.helpers.bookmarkDraftOf === 'function') return probed.helpers.bookmarkDraftOf;
  } catch (err) {
    return null; /* 定义在组件体内：插桩取不到，走下面的接缝断言 */
  }
  return null;
}

test('TK-3 复现：关掉活动讲次后加书签，lecture 与 blockId 必须同属一讲', async () => {
  const panel = makePanelState();
  const seam = await resolveBookmarkDraftOf();

  callWithScope(extractCallback('closeDoc'), panel.stubs, ['t1']);

  /* 前置状态：关掉的确实是活动页签，顺位激活第 2 讲 */
  assert.equal(panel.stubs.docActiveRef.current, 't2', '关掉活动页签后应顺位激活右邻');
  assert.deepEqual(panel.calls.setActiveKey, ['l2'], '顺位激活把 activeKey 换成新讲');

  const draft = bookmarkDraftAfter(panel, seam);
  assert.ok(draft, '加书签应拿到一份草稿（取不到位置时才返回 null）');
  assert.equal(draft.lecture, 'l2', '书签讲次取当前活动讲次');
  const l2Ids = L2_BLOCKS.map((b) => b.id);
  assert.ok(
    l2Ids.indexOf(draft.blockId) >= 0,
    '书签块必须属于第 2 讲，实得 ' + draft.blockId + '（第 1 讲的块随 closeDoc 残留到新讲）',
  );
  assert.ok(
    L2_BLOCKS.some((b) => b.anchor === draft.anchor),
    '书签锚点也要落在第 2 讲，实得 ' + draft.anchor,
  );
});

test('TK-3 守卫：关掉非活动页签不改活动讲次的阅读位置（修复别误伤）', () => {
  const panel = makePanelState();
  /* 活动页签是第 2 讲，被关掉的是非活动的第 1 讲 */
  panel.stubs.docActiveRef.current = 't2';
  panel.stubs.posRef.current = Object.assign({}, L2_POS);

  callWithScope(extractCallback('closeDoc'), panel.stubs, ['t1']);

  assert.equal(panel.stubs.docActiveRef.current, 't2', '关非活动页签不改活动页签');
  assert.deepEqual(panel.calls.setActiveKey, [], '活动讲次没变就不该重写 activeKey');
  assert.deepEqual(panel.stubs.posRef.current, L2_POS, '活动讲次的阅读位置原样保留');
});

test('TK-3 接缝：bookmarkDraftOf 纯函数对「新讲 key + 旧讲残留位置」取同讲块', async () => {
  const seam = await resolveBookmarkDraftOf();
  assert.ok(
    typeof seam === 'function',
    '需要 __mlpTest.bookmarkDraftOf 纯函数接缝（TK-4 修法；入参与返回契约见本文件头）',
  );

  /* 旧讲残留位置 + 当前讲自己的位置同时给出：取当前讲的块 */
  const stalePos = seam({
    lectureKey: 'l2',
    pos: Object.assign({}, L1_POS),
    docPos: Object.assign({}, L2_POS),
    blocks: L2_BLOCKS,
    tocItems: [],
    bmEntries: [],
  });
  assert.ok(stalePos, '有可用位置时应返回草稿');
  assert.equal(stalePos.lecture, 'l2');
  assert.equal(stalePos.blockId, 'l2-b03', '残留的旧讲块不许被采用');
  assert.equal(stalePos.anchor, 'a3');

  /* 位置本来就属于当前讲：照常采用，不被上面的规则误改 */
  const normalPos = seam({
    lectureKey: 'l2',
    pos: Object.assign({}, L2_POS),
    docPos: null,
    blocks: L2_BLOCKS,
    tocItems: [],
    bmEntries: [],
  });
  assert.ok(normalPos);
  assert.equal(normalPos.blockId, 'l2-b03', '位置在当前讲内时直接用 pos');

  /* 两处都取不到位置：返回 null，由调用方给「正文还没就绪」提示 */
  assert.equal(seam({ lectureKey: 'l2', pos: null, docPos: null, blocks: [], tocItems: [], bmEntries: [] }), null);
});

test('EX-4 bookmarkDraftOf：bookmarkEntries 新键与 bmEntries 旧别名等价', async () => {
  const seam = await resolveBookmarkDraftOf();
  assert.equal(typeof seam, 'function');
  const existing = { id: 'bm-l2-l2-b03', lecture: 'l2', blockId: 'l2-b03', note: '已有备注' };
  const input = {
    lectureKey: 'l2',
    pos: Object.assign({}, L2_POS),
    docPos: null,
    blocks: L2_BLOCKS,
    tocItems: [],
  };
  const modern = seam({ ...input, bookmarkEntries: [existing] });
  const legacy = seam({ ...input, bmEntries: [existing] });
  assert.equal(modern.id, existing.id, '新 bookmarkEntries 键参与既有书签查找');
  assert.equal(modern.note, '已有备注');
  assert.deepEqual(modern, legacy, '旧 bmEntries 参数行为不变');
});
