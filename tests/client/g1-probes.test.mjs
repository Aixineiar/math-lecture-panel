/* 阶段3 W1-G1（页签与生命周期）定向探针：TK-34/36/39/42/44/46/96/142/144。
 * 修法卡：REVIEW-TASKS 对应条目；核验卡：REVIEW-VERIFY 对应条目；夹具：tests/client/tk170-fixture.mjs。
 *
 * 两条手法并用：
 * ① 可渲染夹具（TK-170）真跑组件体：开页签、点按钮、发桥消息，断言节点树与 sidecar 写入；
 * ② 切函数体执行（tests/client/client-probe.mjs 同法）：针对个别在闭包里只被内部调用的动作
 *    （toggleBar / createBridge），把函数体切出来用桩作用域执行。
 * 既有探针（tk003 切 closeDoc、tk007 切 renderDocBody）的桩作用域不能新增自由标识符（D22/TK-32 经验），
 * 所以本组改动在 closeDoc / renderDocBody 里只复用它们已经给出的 ref 与方法，不引入新名字。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CLIENT_PATH } from './client-fixture.mjs';
import { loadInstrumentedClient } from './client-probe.mjs';
import { createPanelFixture, walk, textOf } from './tk170-fixture.mjs';

const SRC = readFileSync(CLIENT_PATH, 'utf8');
const DOC_TABS = 'mlp.panel.doc-tabs';
const LEVEL = 'mlp.panel.level';

/* 工具条上有两个「查询」（跨讲查询组 + 阅读组篇内查询，UX-10 改文案），
 * 按 fe-d T-7 锁定的悬停文案认出阅读组那一颗。 */
function readerSearchBtn(fx) {
  return (
    walk(fx.tree).find((node) => {
      if (!node || !node.props || typeof node.props.onClick !== 'function') return false;
      return textOf(node).trim() === '查询' && /在当前讲次内搜索关键词/.test(String(node.props.title || ''));
    }) || null
  );
}

/* ── 切函数体执行的小工具（与 client-probe.mjs 同法，另支持 async 箭头） ── */
function balancedBraces(text, openIdx) {
  let depth = 0;
  let quote = '';
  let i = openIdx;
  while (i < text.length) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === quote) quote = '';
      i += 1;
      continue;
    }
    if (ch === '/' && text[i + 1] === '/') {
      const nl = text.indexOf('\n', i);
      i = nl < 0 ? text.length : nl;
      continue;
    }
    if (ch === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end < 0 ? text.length : end + 2;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      i += 1;
      continue;
    }
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return { body: text.slice(openIdx + 1, i), end: i + 1 };
    }
    i += 1;
  }
  throw new Error('大括号未闭合：起点 ' + openIdx);
}

function splitParams(raw) {
  const text = String(raw || '')
    .replace(/^async\s*/, '')
    .trim();
  const inner = text.replace(/^\(/, '').replace(/\)$/, '');
  if (!inner.trim()) return [];
  return inner
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
}

/* `const NAME = useCallback((args) => { ... })`，async 亦可 */
function extractCallbackBody(name) {
  const head = 'const ' + name + ' = useCallback(';
  const idx = SRC.indexOf(head);
  assert.ok(idx >= 0, '找不到锚点「' + head + '」，client.js 结构变动后需要更新探针');
  const after = SRC.slice(idx + head.length);
  const arrow = after.indexOf('=>');
  assert.ok(arrow >= 0, name + ' 不是箭头函数，本探针不适用');
  const params = splitParams(after.slice(0, arrow));
  const openAbs = idx + head.length + after.indexOf('{', arrow);
  return { params, body: balancedBraces(SRC, openAbs).body };
}

function scopedFunction(extracted, scope) {
  const keys = Object.keys(scope);
  const build = new Function(
    ...keys,
    'return function (' + extracted.params.join(', ') + ') {\n' + extracted.body + '\n};',
  );
  return build(...keys.map((key) => scope[key]));
}

/* 夹具里按子组件名取根渲染的接线（列表的回调就是根传给它的那一份） */
function nodeByName(tree, name) {
  return walk(tree).find((node) => node && typeof node.type === 'function' && node.type.name === name) || null;
}

function digestBars(tree) {
  return walk(tree).filter((node) => node && typeof node.type === 'function' && node.type.name === 'DigestFilterBar');
}

/* 把两个讲次都取件完成（各有一份假正文帧），返回 [docId1, docId2] */
async function openTwoLectures(fx) {
  fx.render();
  await fx.settle();
  fx.click(fx.tabButton('第2讲'));
  await fx.settle();
  return fx.docIds();
}

/* ─────────────────── TK-46 activateDoc lecture 分支复位 view='reader' ─────────────────── */
test('TK-46：激活讲次页签保留本讲汇总面；只有显式「返回」才回正文（view 归页签，防回退）', async (t) => {
  const fx = createPanelFixture({
    storage: {
      [DOC_TABS]: JSON.stringify({ active: 0, tabs: [{ kind: 'lecture', key: 'l2', view: 'digest' }] }),
    },
  });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();

  assert.equal(digestBars(fx.tree).length, 1, '前置：旧记录的 digest 值仍认，恢复出汇总面');
  const digestBtn = fx.buttonLabel('本讲题目汇总');
  assert.ok(digestBtn, '要有「本讲题目汇总」按钮');
  assert.equal(digestBtn.props['aria-pressed'], true, '前置：这一面就是汇总面');

  const tab = fx.tabButton('第2讲');
  assert.ok(tab, '页签栏要有这一讲的页签');
  /* 激活（切走再切回）不改 view：页签离开时停在汇总面，切回来仍是汇总面 */
  fx.click(tab);
  await fx.settle();

  assert.equal(digestBars(fx.tree).length, 1, '激活讲次页签不抹掉汇总面');
  assert.equal(digestBtn.props['aria-pressed'], true, '汇总入口保持按下');
  let saved = JSON.parse(fx.storage.getItem(DOC_TABS));
  assert.equal(saved.tabs[0].view, 'summary', '激活不改 view，落盘归一为 summary');

  /* 显式「返回正文」才切回 reader（夹具不展开子组件体，直接调筛选条的返回回调） */
  const digestBar = walk(fx.tree).find((node) => node && node.type && node.type.name === 'DigestFilterBar');
  assert.ok(digestBar, '汇总筛选条在位');
  digestBar.props.onBack();
  fx.render();
  await fx.settle();
  assert.equal(digestBars(fx.tree).length, 0, '显式返回后回到正文面');
  assert.equal(fx.buttonLabel('本讲题目汇总').props['aria-pressed'], false, '汇总入口回到未按下');
  saved = JSON.parse(fx.storage.getItem(DOC_TABS));
  assert.equal(saved.tabs[0].view, 'reader', '返回正文后落盘 reader');
});

/* ─────────────────── TK-44 切页签补发 search{query:''} 清旧高亮 ─────────────────── */
test('TK-44（当前红）：切走页签时给那一份正文补发空词搜索，旧高亮不留', async (t) => {
  const fx = createPanelFixture({
    storage: {
      [DOC_TABS]: JSON.stringify({
        active: 0,
        tabs: [
          { kind: 'lecture', key: 'l1' },
          { kind: 'lecture', key: 'l2' },
        ],
      }),
    },
  });
  t.after(() => fx.dispose());
  const [doc1] = await openTwoLectures(fx);

  /* 回到第 1 讲，在正文里搜一个词：桥把 search 发给 doc1 的正文 */
  fx.click(fx.tabButton('第1讲'));
  await fx.settle();
  const find = walk(fx.tree).find((node) => node && node.props && node.props.placeholder === '本篇搜关键词');
  assert.ok(find, '阅读组要有「本篇搜关键词」输入框');
  find.props.onChange({ target: { value: '导数' } });
  fx.render();
  fx.click(readerSearchBtn(fx));
  await fx.settle();
  assert.ok(
    fx.sentTo(doc1).some((msg) => msg.type === 'search' && msg.payload.query === '导数'),
    '前置：搜索请求发给当前这一讲的正文',
  );

  fx.click(fx.tabButton('第2讲'));
  await fx.settle();

  assert.ok(
    fx.sentTo(doc1).some((msg) => msg.type === 'search' && msg.payload.query === ''),
    '切页签后，被切走的那份正文还挂着上一次的高亮与导航条，要补发空词搜索把它清掉' +
      '（现在只能靠「查询」留空再点一次，界面上没有这条路）',
  );
});

test('TK-44：清高亮这条路的提示写在要动手的那个框上', async (t) => {
  const fx = createPanelFixture();
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();

  /* 「查询」按钮的悬停文案被 fe-d T-7 逐字锁定（tests/client 只读），所以提示落在输入框上 */
  const input = walk(fx.tree).find((node) => node && node.props && node.props.placeholder === '本篇搜关键词');
  assert.ok(input, '阅读组要有「本篇搜关键词」输入框');
  assert.match(
    String(input.props.title || ''),
    /留空[\s\S]*清(掉|除)|清(掉|除)[\s\S]*留空/,
    '空词即清高亮要写在框的悬停说明里，否则用户不知道这条路存在：' + String(input.props.title || ''),
  );
});

/* ─────────────────── TK-36 openAndJump 未就绪写 pending 交 ready 消费 ─────────────────── */
test('TK-36（当前红）：目标页签还在加载时点条目，不弹超时错，ready 后自动跳', async (t) => {
  const fx = createPanelFixture({
    storage: {
      [DOC_TABS]: JSON.stringify({
        active: 0,
        tabs: [
          { kind: 'lecture', key: 'l1' },
          { kind: 'lecture', key: 'l2' },
        ],
      }),
    },
  });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();

  const ids = fx.docIds();
  const doc2 = ids[1];
  /* 侧栏切到「进度」：列表行的「继续」就是把讲次+块交给 openAndJump 的那条路径 */
  fx.click(fx.buttonLabel('进度'));
  await fx.settle();
  const progressList = nodeByName(fx.tree, 'ProgressList');
  assert.ok(progressList, '侧栏要渲染出进度列表');
  assert.equal(typeof progressList.props.onContinue, 'function', '进度行要能「继续」');

  progressList.props.onContinue({ key: 'l2', blockId: 'l2-b03', anchor: '' });
  fx.render();
  await new Promise((resolve) => {
    setTimeout(resolve, 80);
  });
  fx.render();

  assert.equal(
    fx.text().includes('正文没有回包'),
    false,
    '目标页签还没就绪时跳转无人应答，不该按超时报错（用户会以为桥坏了）',
  );

  await fx.settle();
  const frames = fx.frames;
  assert.ok(frames.has(doc2), '切过去之后第 2 讲取件完成、正文帧挂上');
  fx.emit(doc2, 'ready', { blocks: [], capabilities: [] });
  await new Promise((resolve) => {
    setTimeout(resolve, 260);
  });
  fx.render();

  assert.ok(
    fx.sentTo(doc2).some((msg) => msg.type === 'jump' && msg.payload.blockId === 'l2-b03'),
    'ready 之后要自动补跳到目标块（未就绪时写进 pending，由 ready 处理器消费）',
  );
  assert.equal(fx.text().includes('正文没有回包'), false, '补跳过程也不许弹超时错');
});

/* ─────────────────── TK-42 openAndJump 传 drill=false 保持侧栏 ─────────────────── */
test('TK-42（当前红）：从列表跳一条新讲，侧栏保持原视图不 drill 到讲内目录', async (t) => {
  const fx = createPanelFixture({
    storage: { [DOC_TABS]: JSON.stringify({ active: 0, tabs: [{ kind: 'lecture', key: 'l1' }] }) },
  });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();
  assert.equal(fx.storage.getItem(LEVEL), null, '前置：一开始没有落过目录层级');

  fx.click(fx.buttonLabel('进度'));
  await fx.settle();
  const progressList = nodeByName(fx.tree, 'ProgressList');
  assert.ok(progressList, '侧栏要渲染出进度列表');
  progressList.props.onContinue({ key: 'l7', blockId: 'l7-b02', anchor: '' });
  fx.render();
  await fx.settle();

  assert.ok(fx.tabButton('第7讲'), '新讲照常打开');
  assert.notEqual(
    fx.storage.getItem(LEVEL),
    'lecture',
    '从列表逐条过时，第一条就 drill 到讲内目录会让列表消失，第二条起才好端端留着（行为不可预测）',
  );
});

/* ─────────────────── TK-39 progress 计时器与待写数据按讲次分离 ─────────────────── */
test('TK-39（当前红）：1.5s 内两讲各上报一次，两份进度都要落盘', async (t) => {
  const fx = createPanelFixture({
    storage: {
      [DOC_TABS]: JSON.stringify({
        active: 0,
        tabs: [
          { kind: 'lecture', key: 'l1' },
          { kind: 'lecture', key: 'l2' },
        ],
      }),
    },
  });
  t.after(() => fx.dispose());
  const [doc1, doc2] = await openTwoLectures(fx);

  /* D-28：只有真实用户滚动/跳转（origin=user/jump）才持久化，测试显式标注来源。 */
  fx.emit(doc1, 'progress', { blockId: 'l1-b05', anchor: 'a5', scrollRatio: 0.3, origin: 'user' });
  fx.emit(doc2, 'progress', { blockId: 'l2-b03', anchor: 'a3', scrollRatio: 0.1, origin: 'user' });
  await new Promise((resolve) => {
    setTimeout(resolve, 1700);
  });

  const writes = fx.api.calls
    .filter((call) => call.method === 'writeSidecar' && call.args[0] === 'progress')
    .map((call) => (call.args[1] && call.args[1].lectures) || {});
  assert.equal(writes.length, 2, '两讲各一次上报，实得 ' + writes.length + ' 次');
  const keys = writes.map((lectures) => Object.keys(lectures)[0]).sort();
  assert.deepEqual(keys, ['l1', 'l2'], '第 1 讲那次上报被第 2 讲的计时器取消了，sidecar 里它就停在上一次落盘的位置');
});

/* ─────────────────── TK-144 卸载清理：延时回调 / 在飞桥请求 ─────────────────── */
test('TK-144（当前红）：页签关掉后，迟到的 iframe load 不许再给它建桥', async (t) => {
  const fx = createPanelFixture({
    storage: {
      [DOC_TABS]: JSON.stringify({
        active: 0,
        tabs: [
          { kind: 'lecture', key: 'l1' },
          { kind: 'lecture', key: 'l2' },
        ],
      }),
    },
  });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();

  const doc1 = fx.docIds()[0];
  const layer = walk(fx.tree).find(
    (node) => node && node.props && node.props.className === 'mlp-layer' && node.props.key === doc1,
  );
  assert.ok(layer, '阅读层节点要在树上');
  const frameNode = walk(layer).find((node) => node && node.props && typeof node.props.onLoad === 'function');
  assert.ok(frameNode, '正文帧要带 onLoad（load 事件由它把风格/明暗同步进正文）');
  const lateOnLoad = frameNode.props.onLoad;

  fx.click(fx.tabClose('第1讲'));
  await fx.settle();
  const before = fx.window.listenerCount('message');

  lateOnLoad();
  await new Promise((resolve) => {
    setTimeout(resolve, 260);
  });
  fx.render();

  assert.equal(
    fx.window.listenerCount('message'),
    before,
    '已关闭页签的延时回调又建了一份桥（多一个 window message 监听，闭包持有面板状态直到卸载）' +
      '，反复开关时数量线性增长',
  );
});

test('TK-144（当前红）：面板卸载时，已排上的 120ms load 定时器要被清掉', async (t) => {
  const fx = createPanelFixture({
    storage: { [DOC_TABS]: JSON.stringify({ active: 0, tabs: [{ kind: 'lecture', key: 'l1' }] }) },
  });
  t.after(() => {
    try {
      fx.dispose();
    } catch (err) {
      /* 已在用例里卸载过 */
    }
  });
  fx.render();
  await fx.settle();

  const layer = walk(fx.tree).find((node) => node && node.props && node.props.className === 'mlp-layer');
  const frameNode = walk(layer).find((node) => node && node.props && typeof node.props.onLoad === 'function');
  const lateOnLoad = frameNode.props.onLoad;

  /* 先让 load 回调排上 120ms 的定时器，再卸载：定时器必须随卸载被清掉 */
  lateOnLoad();
  fx.unmount();
  const before = fx.window.listenerCount('message');
  await new Promise((resolve) => {
    setTimeout(resolve, 260);
  });

  assert.equal(
    fx.window.listenerCount('message'),
    before,
    '面板已经卸载，onFrameLoad 的 120ms 定时器仍在跑并给页签建桥（监听器与闭包一直活到进程结束）',
  );
  assert.equal(before, 0, '卸载时所有页签的桥都该解绑');
});

test('TK-144（当前红）：桥在飞请求随页签关闭一起作废，不等超时', async () => {
  const probed = loadInstrumentedClient({ expose: ['createBridge'] });
  const createBridge = probed.helpers && probed.helpers.createBridge;
  assert.equal(typeof createBridge, 'function', 'createBridge 是工厂闭包层函数，插桩应能取到');
  assert.equal(typeof createBridge(() => null).dispose, 'function', '桥要能主动作废在飞请求（关闭页签/卸载时用）');

  const posted = [];
  const frame = { contentWindow: { postMessage: (msg) => posted.push(msg) } };
  const bridge = createBridge(() => frame);
  const startedAt = Date.now();
  const promise = bridge.request('jump', { blockId: 'l1-b05' }, 5000);
  assert.equal(posted.length, 1, '前置：请求已经发到正文');
  bridge.dispose();
  const reply = await promise;
  assert.equal(reply, null, '作废的请求按超时同口径回 null');
  assert.ok(Date.now() - startedAt < 1000, '不等 5s 超时，关闭页签时立刻收尾');
});

/* ─────────────────── TK-96 首屏默认取进度记录讲/最小讲/空封面 ─────────────────── */
test('TK-96（当前红）：无记忆时按进度记录续读最近的那一讲', async (t) => {
  const fx = createPanelFixture({
    storage: {},
    api: {
      async readSidecar(kind) {
        if (kind !== 'progress') return { revision: 1, entries: [] };
        return {
          revision: 1,
          lectures: {
            l7: { blockId: 'l7-b02', updatedAt: '2026-12-01T07:00:00.000Z' },
            l1: { blockId: 'l1-b01', updatedAt: '2026-11-30T07:00:00.000Z' },
          },
        };
      },
    },
  });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();

  assert.ok(fx.tabButton('第7讲'), '首屏该开上次读过的那一讲（l7），实得页签：' + fx.text().slice(0, 120));
  assert.equal(fx.tabButton('第1讲'), null, '不该按索引里最大的一讲开屏');
});

test('TK-96（当前红）：没有进度记录时取块数最少的一讲', async (t) => {
  const fx = createPanelFixture({ storage: {} });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();

  assert.ok(fx.tabButton('第7讲'), '三讲里 l7 的 blockCount 最少（90），首屏该开它');
  assert.equal(fx.tabButton('第1讲'), null, '不该直接开索引里的第一讲（体积与 DOM 规模都最大）');
});

test('TK-96：既没有进度也没有块数时停在空封面，不硬开一讲', async (t) => {
  const fx = createPanelFixture({
    storage: {},
    lectures: [
      { number: 1, key: 'l1', title: '函数极限与连续', chapterId: 'ch1', outputFile: 'l1.html' },
      { number: 2, key: 'l2', title: '数列极限', chapterId: 'ch1', outputFile: 'l2.html' },
    ],
  });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();

  assert.equal(fx.docIds().length, 0, '没有依据就别自动开一讲');
  assert.equal(fx.text().includes('还没有打开任何页签'), true, '停在空封面（emptyCover 已实现）');
});

/* ─────────────────── TK-142 readSavedTabs 区分无记录与空表 ─────────────────── */
test('TK-142（当前红）：用户把页签全关了，刷新后仍停在空封面', async (t) => {
  const empty = JSON.stringify({ active: 0, tabs: [] });
  const fx = createPanelFixture({ storage: { [DOC_TABS]: empty } });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();

  assert.equal(fx.docIds().length, 0, '空表是「用户有意全关」，刷新不该自己多开一讲');
  assert.equal(fx.text().includes('还没有打开任何页签'), true, '停在空封面');
  assert.equal(fx.storage.getItem(DOC_TABS), empty, '空表原样留着，下次仍不恢复');
  assert.equal(
    fx.api.calls.filter((call) => call.method === 'readLectureFile').length,
    0,
    '不该为自动打开的那一讲多取一次正文（单文件 1.8 MB 级）',
  );
});

test('TK-142：没有记录（键不存在）与坏值仍按「没有记忆」处理', async (t) => {
  const fx = createPanelFixture({ storage: { [DOC_TABS]: '{坏值' } });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();
  assert.ok(fx.docIds().length >= 1, '坏值当没有记忆，照旧自动打开一讲');
});

/* ─────────────────── TK-34 全屏窄条展开按钮禁用/不写盘 ─────────────────── */
test('TK-34（当前红）：全屏下窄条不给「展开」入口，点了也不写盘', async (t) => {
  const fx = createPanelFixture({ storage: { 'mlp.panel.fullscreen': '1' } });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();

  const stripButtons = walk(fx.tree).filter(
    (node) => node && node.props && String(node.props.className || '').includes('mlp-strip-btn'),
  );
  assert.ok(stripButtons.length >= 1, '前置：全屏下四条工具栏都是窄条');
  const expanders = stripButtons.filter((node) => /^展开/.test(String(node.props.title || '')));
  assert.equal(expanders.length, 0, '全屏时展开按钮点了界面毫无变化，却把这一条工具栏写成折叠——全屏下不该给这个入口');
  assert.equal(
    stripButtons.some((node) => /退出全屏/.test(textOf(node))),
    true,
    '退出全屏的出口要留着（Esc 之外的按钮出口）',
  );
  assert.equal(fx.storage.getItem('mlp.panel.bars'), null, '只读渲染不许写 bars');
});

test('TK-34（当前红）：toggleBar 在全屏下直接返回，不改状态也不落盘', () => {
  const extracted = extractCallbackBody('toggleBar');
  const writes = [];
  const stateChanges = [];
  const toggleBar = scopedFunction(extracted, {
    fullscreen: true,
    setBars: (updater) => {
      stateChanges.push(updater);
    },
    writeLS: (key, value) => {
      writes.push([key, value]);
    },
  });
  toggleBar('tabs');
  assert.deepEqual(writes, [], '全屏下不许把工具栏写成折叠（退出全屏后用户会以为按钮坏了）');
  assert.deepEqual(stateChanges, [], '全屏下工具栏状态由全屏本身决定，不叠加个人折叠标记');

  const writes2 = [];
  const changes2 = [];
  const toggleBarWindowed = scopedFunction(extracted, {
    fullscreen: false,
    setBars: (updater) => {
      changes2.push(updater);
    },
    writeLS: (key, value) => {
      writes2.push([key, value]);
    },
  });
  toggleBarWindowed('tabs');
  assert.equal(changes2.length, 1, '非全屏照旧切换');
});

test('TK-34 守卫：非全屏时窄条仍给展开入口', async (t) => {
  const fx = createPanelFixture({
    storage: { 'mlp.panel.bars': JSON.stringify({ query: true, tabs: true, reader: true, status: true }) },
  });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();

  const stripButtons = walk(fx.tree).filter(
    (node) => node && node.props && String(node.props.className || '').includes('mlp-strip-btn'),
  );
  assert.equal(
    stripButtons.filter((node) => /^展开/.test(String(node.props.title || ''))).length,
    4,
    '四条工具栏收着时各有一个展开入口（修复别把正常路径一起关掉）',
  );
});

/* ─────────────────── 守卫：修复别把正常路径一起关掉 ─────────────────── */
test('TK-144 守卫：页签还开着时，load 之后照常下发风格与明暗', async (t) => {
  const fx = createPanelFixture({
    storage: {
      'mlp.panel.theme': 'dark',
      [DOC_TABS]: JSON.stringify({ active: 0, tabs: [{ kind: 'lecture', key: 'l1' }] }),
    },
  });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();

  const [docId] = fx.docIds();
  const layer = walk(fx.tree).find(
    (node) => node && node.props && node.props.className === 'mlp-layer' && node.props.key === docId,
  );
  const frameNode = walk(layer).find((node) => node && node.props && typeof node.props.onLoad === 'function');
  frameNode.props.onLoad();
  await new Promise((resolve) => {
    setTimeout(resolve, 220);
  });
  fx.render();

  const sent = fx.sentTo(docId);
  assert.ok(
    sent.some((msg) => msg.type === 'theme-sync' && msg.payload.theme === 'dark'),
    'load 之后照常把明暗下发进正文（TK-144 的守卫只拦已关闭页签）',
  );
  assert.ok(
    sent.some((msg) => msg.type === 'pack-sync' && msg.payload.pack === 'lecture-paper'),
    'load 之后照常把风格下发进正文',
  );
});

test('TK-44 守卫：切页签时还没有桥的那一份不发空词搜索（不为了清高亮新建桥）', async (t) => {
  const fx = createPanelFixture({
    storage: {
      [DOC_TABS]: JSON.stringify({
        active: 0,
        tabs: [
          { kind: 'lecture', key: 'l1' },
          { kind: 'lecture', key: 'l2' },
        ],
      }),
    },
  });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();
  const before = fx.window.listenerCount('message');

  /* 切到第 2 讲：只为新的活动页签建一份桥（+1），不为「清高亮」再给谁多建 */
  fx.click(fx.tabButton('第2讲'));
  await fx.settle();
  assert.equal(
    fx.window.listenerCount('message'),
    before + 1,
    '切页签只按新的活动页签建一份桥；清高亮只在已有桥的页签上发，不新建桥',
  );
});
