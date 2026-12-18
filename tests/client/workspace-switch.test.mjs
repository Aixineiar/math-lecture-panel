/* task-4 多工作区：外层 WorkspaceHost 的挂载 / 切换 / 回退 / 防串区（design §5.1-5.2、§6.3 #12/#13/#14 的页签部分）。
 * 用 workspace-fixture.mjs（instrumented client + 真 hooks 运行时 + 内存 gateway）驱动真实组件体；
 * 不写盘、不读 data/、不覆盖发布 client.js（夹具只读 client.js 的内存副本）。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorkspaceFixture } from './workspace-fixture.mjs';
import { walk } from './tk170-fixture.mjs';

const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

function optionNodes(fx) {
  return walk(fx.selectNode()).filter((node) => node && node.type === 'option');
}

function optionTexts(fx) {
  return optionNodes(fx).map((node) =>
    walk(node)
      .map((n) => (n.text != null ? n.text : ''))
      .join(''),
  );
}

function listLecturesCalls(fx) {
  return fx.calls.filter((call) => call.method === 'listLectures');
}

/* #12 mount：调 listWorkspaces，加载中给提示；成功后渲染所有工作区、活动选中、内层面板取新工作区的索引 */
test('多工作区挂载：listWorkspaces → 工作区加载中 → 全部选项与活动选中 → 内层面板加载活动工作区讲次', async (t) => {
  const fx = createWorkspaceFixture();
  t.after(() => fx.dispose());

  fx.render();
  assert.match(fx.hostText(), /工作区加载中…/, '首次 listWorkspaces 未回前显示加载提示');
  assert.equal(fx.panelMounted, false, '加载完成前不挂内层面板');
  assert.equal(fx.selectNode().props.disabled, true, '加载中下拉禁用');

  await fx.settle();
  assert.equal(fx.calls.filter((call) => call.method === 'listWorkspaces').length, 1, 'mount 只发一次 listWorkspaces');
  const select = fx.selectNode();
  assert.ok(select, '顶部工作区栏有 select[aria-label="工作区"]');
  assert.equal(select.props.value, 'default', '活动工作区选中');
  assert.equal(select.props.disabled, false, '加载后下拉可用');
  assert.deepEqual(
    optionNodes(fx).map((node) => node.props.value),
    ['default', 'linear-algebra'],
    '选项覆盖 Host 返回的全部工作区',
  );
  assert.deepEqual(optionTexts(fx), ['高数讲义 · 2 讲', '线代强化 · 1 讲'], '选项文案带名称与可读讲数');

  const panel = fx.panelObject();
  assert.ok(panel, '内层 MathLecturePanel 已挂载');
  assert.equal(panel.api.isClosed(), false, '内层代际 api 处于打开状态');
  assert.deepEqual(
    panel.lectures.map((item) => item.title),
    ['函数极限与连续', '数列极限'],
    '内层面板读到 default 的索引',
  );
  assert.ok(listLecturesCalls(fx).length >= 1, '内层挂载后重新 listLectures');
  assert.match(fx.viewText('BookTocList'), /函数极限与连续/, '总目录列出 default 的讲次');
  assert.equal(fx.viewText('BookTocList').includes('行列式'), false, '不混入其他工作区的讲次');
});

/* #12 选择切换：调 switchWorkspace(id)，成功后是全新的内层实例并重新 listLectures；旧代际 api 永久关闭 */
test('多工作区切换：select 触发 switchWorkspace → 新 Panel/api 实例 → 新工作区讲次与选项同步', async (t) => {
  const fx = createWorkspaceFixture();
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();

  const oldPanel = fx.panelObject();
  const oldApi = oldPanel.api;
  const oldKey = fx.panelKey;
  const listBefore = listLecturesCalls(fx).length;

  fx.selectWorkspace('linear-algebra');
  fx.render();
  assert.equal(oldApi.isClosed(), true, '切换一开始旧 api 就被 close');
  assert.equal(fx.panelMounted, false, '旧 slot 先卸载（切区中不显示旧面板）');
  assert.match(fx.hostText(), /切换工作区中…/, '卸载旧面板期间显示切换提示');
  assert.equal(fx.selectNode().props.disabled, true, '切换中下拉禁用');

  await fx.settle();
  const switches = fx.calls.filter((call) => call.method === 'switchWorkspace');
  assert.equal(switches.length, 1, '只发一次 switchWorkspace');
  assert.deepEqual(switches[0].args, ['linear-algebra'], 'switchWorkspace 收目标 id');
  assert.equal(fx.selectNode().props.value, 'linear-algebra', '成功后下拉选中新活动工作区');
  assert.equal(fx.selectNode().props.disabled, false, '切换结束下拉恢复可用');

  const newPanel = fx.panelObject();
  assert.ok(newPanel, '成功切换后挂载新内层面板');
  assert.notEqual(fx.panelKey, oldKey, '新代际 gen 递增（key 变化 → 旧 Panel 卸载）');
  assert.notEqual(newPanel, oldPanel, '内层面板对象是新的');
  assert.notEqual(newPanel.api, oldApi, '内层 api 是新的');
  assert.equal(newPanel.api.isClosed(), false, '新代际 api 打开');
  assert.equal(oldApi.isClosed(), true, '旧代际 api 保持关闭、不可复用');
  assert.equal(listLecturesCalls(fx).length > listBefore, true, '新内层实例挂载后重新 listLectures');
  assert.equal(
    listLecturesCalls(fx)
      .slice(-2)
      .every((call) => call.activeId === 'linear-algebra'),
    true,
    '切换后发出的 listLectures 都落在新活动工作区',
  );
  assert.deepEqual(
    newPanel.lectures.map((item) => item.title),
    ['行列式'],
    '新内层读到 linear-algebra 的索引',
  );
  const book = fx.viewText('BookTocList');
  assert.match(book, /行列式/, '新工作区的讲次进入目录');
  assert.equal(book.includes('函数极限与连续'), false, '旧工作区讲次不残留');
});

/* #12 失败回退：switchWorkspace 失败时用旧 activeId 重建全新 api/Panel，显示错误，不把旧 api 再拿来用 */
test('多工作区切换失败：显示错误并用旧 activeId 重建全新代际（旧 api 关闭不复用）', async (t) => {
  const fx = createWorkspaceFixture();
  t.after(() => fx.dispose());
  fx.gateway.switchWorkspace = async () => {
    const error = new Error('host switch failed');
    error.code = 'math-lecture/internal';
    throw error;
  };
  fx.render();
  await fx.settle();

  const oldPanel = fx.panelObject();
  const oldApi = oldPanel.api;
  const oldKey = fx.panelKey;
  const listBefore = listLecturesCalls(fx).length;

  fx.selectWorkspace('linear-algebra');
  fx.render();
  await fx.settle();

  assert.match(fx.text(), /切换工作区失败：host switch failed/, '错误文案显示在工作区栏');
  assert.equal(fx.selectNode().props.value, 'default', '选择回到旧 activeId');
  assert.equal(fx.selectNode().props.disabled, false, '失败后下拉仍可用（可再试）');
  assert.equal(fx.hostText().includes('切换工作区中…'), false, '失败后不再停留切换中');
  assert.equal(fx.panelMounted, true, '失败后旧工作区面板重建出来');
  const rebuilt = fx.panelObject();
  assert.ok(rebuilt, '重建后的内层面板在位');
  assert.notEqual(fx.panelKey, oldKey, '失败回退也换新代际（旧 api 已关闭不能复用）');
  assert.notEqual(rebuilt, oldPanel);
  assert.notEqual(rebuilt.api, oldApi);
  assert.equal(oldApi.isClosed(), true, '旧 api 保持关闭');
  assert.equal(rebuilt.api.isClosed(), false, '重建 api 可用');
  assert.equal(listLecturesCalls(fx).length > listBefore, true, '重建后重新取旧工作区的索引');
  assert.deepEqual(
    rebuilt.lectures.map((item) => item.title),
    ['函数极限与连续', '数列极限'],
    '仍读旧工作区（default）的讲次',
  );
});

/* mount 失败：显示错误 + 重试；重试成功后正常进入面板 */
test('多工作区挂载失败：显示错误与重试；点重试后成功加载并挂载内层面板', async (t) => {
  const fx = createWorkspaceFixture();
  t.after(() => fx.dispose());
  const realList = fx.gateway.listWorkspaces;
  let attempts = 0;
  fx.gateway.listWorkspaces = async () => {
    attempts += 1;
    if (attempts === 1) throw new Error('rpc down');
    return realList();
  };
  fx.render();
  await fx.settle();

  assert.match(fx.hostText(), /工作区加载失败：rpc down/, '挂载失败显示错误');
  const retry = fx.retryButton();
  assert.ok(retry, '挂载失败提供重试按钮');
  assert.equal(fx.panelMounted, false, '挂载失败不挂内层面板');
  assert.equal(fx.selectNode().props.disabled, true, '没有工作区时下拉禁用');

  retry.props.onClick();
  await fx.settle();
  assert.equal(fx.hostText().includes('工作区加载失败'), false, '重试成功后错误消失');
  assert.equal(fx.selectNode().props.value, 'default');
  assert.equal(fx.selectNode().props.disabled, false);
  assert.ok(fx.panelObject(), '重试成功后挂载内层面板');
  fx.selectWorkspace('linear-algebra');
  await fx.settle();
  assert.equal(fx.selectNode().props.value, 'linear-algebra', '重试恢复后可以正常切换');
  assert.deepEqual(
    fx.panelObject().lectures.map((item) => item.title),
    ['行列式'],
    '切换后内层面板读新工作区',
  );
});

/* 034：切到当前 id 是 no-op；切换在飞时再选被忽略 */
test('多工作区选择边界：选当前 id 不发 RPC 不关 api；切换在飞期间再选被忽略', async (t) => {
  const fx = createWorkspaceFixture();
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();
  const beforeApi = fx.panelObject().api;
  const beforeKey = fx.panelKey;
  const beforeSwitchCalls = fx.calls.filter((call) => call.method === 'switchWorkspace').length;
  fx.selectWorkspace('default');
  await fx.settle();
  assert.equal(
    fx.calls.filter((call) => call.method === 'switchWorkspace').length,
    beforeSwitchCalls,
    '选当前 id 不发 switchWorkspace',
  );
  assert.equal(fx.panelKey, beforeKey, '选当前 id 不重建面板代际');
  assert.equal(fx.panelObject().api, beforeApi, '选当前 id 不换 api');
  assert.equal(beforeApi.isClosed(), false, '选当前 id 不关闭 api');

  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const realSwitch = fx.gateway.switchWorkspace;
  fx.gateway.switchWorkspace = async (id) => {
    await gate;
    return realSwitch(id);
  };
  fx.selectWorkspace('linear-algebra');
  fx.render();
  await tick();
  assert.equal(
    fx.calls.filter((call) => call.method === 'switchWorkspace').length,
    beforeSwitchCalls + 1,
    '首个选择已发出 switchWorkspace 并挂在闸门上',
  );
  fx.selectWorkspace('default'); /* 在飞时再选：必须被忽略 */
  await fx.settle(2);
  assert.equal(
    fx.calls.filter((call) => call.method === 'switchWorkspace').length,
    beforeSwitchCalls + 1,
    '在飞时第二次选择不触发第二个 RPC',
  );
  assert.equal(fx.selectNode().props.disabled, true, '在飞时仍在切换中');
  release();
  await fx.settle();
  assert.equal(
    fx.calls.filter((call) => call.method === 'switchWorkspace').length,
    beforeSwitchCalls + 1,
    '在飞时被忽略的选择不会在结束后补发',
  );
  assert.equal(fx.selectNode().props.value, 'linear-algebra', '最终只应用第一次选择');
});

/* #13 切换顺序（Host 级）：旧 api.close() 后残余调用被拒且不触达网关；
 * 一个在飞的 patchSidecar 的读→改→写必须在 switchWorkspace RPC 之前全部完成。 */
test('防串区：close 后旧代际 call/patchSidecar 被拒且不触达网关；在飞 patchSidecar 的读改写早于 switchWorkspace', async (t) => {
  const fx = createWorkspaceFixture();
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();

  const oldApi = fx.panelObject().api;
  let releaseRead;
  const readGate = new Promise((resolve) => {
    releaseRead = resolve;
  });
  let armGate = false;
  const realRead = fx.gateway.readSidecar;
  fx.gateway.readSidecar = async (kind) => {
    if (armGate && kind === 'progress') await readGate;
    return realRead(kind);
  };
  armGate = true;
  const startLen = fx.calls.length;
  const patch = oldApi.patchSidecar('progress', (draft) => {
    draft.lectures = { l1: { blockId: 'b09', scrollRatio: 0.2 } };
    return draft;
  });
  await tick();
  assert.equal(
    fx.calls
      .slice(startLen)
      .map((call) => call.method)
      .join(','),
    'readSidecar',
    'patch 的读已发出并挂在闸门上',
  );

  fx.selectWorkspace('linear-algebra');
  fx.render();
  await fx.settle(3);
  const beforeRelease = fx.calls.slice(startLen).map((call) => call.method);
  assert.equal(beforeRelease.includes('switchWorkspace'), false, '在飞 patch 未落完，不得发 switchWorkspace');
  assert.equal(beforeRelease.includes('writeSidecar'), false, '读还没回，不会先写');
  assert.match(fx.hostText(), /切换工作区中…/, 'drain 等待期间维持切换中');
  assert.equal(fx.panelMounted, false, '旧面板已卸载，不会在 drain 期间再发起新写');
  assert.equal(oldApi.isClosed(), true, '旧 api 已关闭');

  const callsBeforeRejected = fx.calls.length;
  await assert.rejects(
    oldApi.call('writeSidecar', 'progress', {}, 1),
    (err) => err.code === 'workspace-switched',
    'close 后直接 call 被拒',
  );
  await assert.rejects(
    oldApi.patchSidecar('progress', (draft) => draft),
    (err) => err.code === 'workspace-switched',
    'close 后新 patch 被拒',
  );
  assert.equal(fx.calls.length, callsBeforeRejected, '被拒的调用不触达网关（无新 RPC）');

  fx.selectWorkspace('default'); /* 在飞期间的二次选择必须被忽略（不能产生第二个 switchWorkspace） */
  releaseRead();
  await patch;
  await fx.settle();
  const after = fx.calls.slice(startLen);
  const switchAt = after.findIndex((call) => call.method === 'switchWorkspace');
  assert.ok(switchAt > 0, '切换成功并调用了 switchWorkspace');
  const beforeSwitch = after.slice(0, switchAt + 1).map((call) => call.method);
  assert.deepEqual(
    beforeSwitch,
    ['readSidecar', 'writeSidecar', 'switchWorkspace'],
    '顺序：读 → 写 → 切换 RPC，三者严格串行（新面板之后的读不算在内）',
  );
  const writeCall = after.find((call) => call.method === 'writeSidecar');
  assert.equal(writeCall.args[0], 'progress');
  assert.equal(writeCall.args[1].lectures.l1.blockId, 'b09', '整段 mutate 已写出的数据');
  assert.equal(writeCall.activeId, 'default', '写发生在 Host 仍活动在 default 时（switch 之前）');
  assert.equal(after.filter((call) => call.method === 'switchWorkspace').length, 1, '在飞期间被忽略的选择不补发');
  assert.deepEqual(after.find((call) => call.method === 'switchWorkspace').args, ['linear-algebra']);
  assert.equal(fx.selectNode().props.value, 'linear-algebra');
  assert.equal(oldApi.isClosed(), true, '切完后旧 api 仍关闭');
  await assert.rejects(oldApi.call('listLectures'), (err) => err.code === 'workspace-switched', '旧 api 永久不可用');
  assert.notEqual(fx.panelObject().api, oldApi, '新代际使用新 api');
});

/* #14 页签不跨区：两个工作区各自的 scoped doc-tabs 各自恢复；没有 scoped 页签的工作区不继承别区的页签 */
test('LS 作用域（页签）：default 与 linear-algebra 各恢复自己的 docTabs；没有 scoped 页签的工作区不继承别区页签', async (t) => {
  const DOC_TABS = 'mlp.panel.doc-tabs';
  const scoped = (id) => 'mlp.panel.ws.' + id + '.doc-tabs';
  const tabs = (keys) => JSON.stringify({ active: 0, tabs: keys.map((key) => ({ kind: 'lecture', key })) });

  const fx = createWorkspaceFixture({
    storage: {
      [DOC_TABS]: tabs(['l1']) /* 旧无前缀键：default 有 scoped 值时不得覆盖它 */,
      [scoped('default')]: tabs(['l2']),
      [scoped('linear-algebra')]: tabs(['l1']),
    },
  });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();
  assert.deepEqual(
    fx.panelObject().docTabs.map((doc) => doc.key),
    ['l2'],
    'default 用 scoped 的 docTabs（优先于旧无前缀键）',
  );
  const defaultScopedBefore = fx.storage.getItem(scoped('default'));

  fx.selectWorkspace('linear-algebra');
  fx.render();
  await fx.settle();
  const panel = fx.panelObject();
  assert.deepEqual(
    panel.docTabs.map((doc) => doc.key),
    ['l1'],
    'linear-algebra 用自己 scoped 的 docTabs',
  );
  assert.equal(
    panel.docTabs.some((doc) => doc.title === '数列极限'),
    false,
    '不会恢复 default 的「数列极限」页签',
  );
  assert.ok(
    fx.panelText().includes('行列式') || fx.viewText('BookTocList').includes('行列式'),
    'linear-algebra 的页签标题按本区索引解析',
  );
  assert.equal(
    fx.storage.getItem(scoped('default')),
    defaultScopedBefore,
    '切到别区不改写 default 的 scoped 页签（default 面板卸载后没有残留写）',
  );
  assert.equal(
    fx.storage.getItem(scoped('linear-algebra')).includes('数列极限'),
    false,
    'linear-algebra 的 scoped 存储不混入 default 的讲次',
  );

  /* 再切回 default：仍恢复 default 自己的 scoped 页签 */
  fx.selectWorkspace('default');
  fx.render();
  await fx.settle();
  assert.deepEqual(
    fx.panelObject().docTabs.map((doc) => doc.key),
    ['l2'],
    '切回 default 仍恢复 l2',
  );
});

test('LS 作用域（页签）：default 有 scoped 页签、目标工作区没有 scoped 值时，目标不继承 default 的页签', async (t) => {
  const DOC_TABS = 'mlp.panel.doc-tabs';
  const scoped = (id) => 'mlp.panel.ws.' + id + '.doc-tabs';
  const fx = createWorkspaceFixture({
    storage: {
      [DOC_TABS]: JSON.stringify({ active: 0, tabs: [{ kind: 'lecture', key: 'l2' }] }),
      [scoped('default')]: JSON.stringify({ active: 0, tabs: [{ kind: 'lecture', key: 'l2' }] }),
    },
  });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();
  assert.deepEqual(
    fx.panelObject().docTabs.map((doc) => doc.key),
    ['l2'],
  );

  fx.selectWorkspace('linear-algebra');
  fx.render();
  await fx.settle();
  const panel = fx.panelObject();
  assert.deepEqual(
    panel.lectures.map((item) => item.title),
    ['行列式'],
    '当前 WorkspaceHost 的活动工作是 linear-algebra',
  );
  /* 未 seed scoped 页签：readLS 回落默认值 ''（不走旧键）→ 面板自行打开本区第一讲，而不是恢复 default 的 l2 页签 */
  assert.equal(
    (panel.docTabs || []).some((doc) => doc.key === 'l2'),
    false,
    '不继承 default 的 l2 页签（linear-algebra 也没有 l2 这一讲）',
  );
  assert.equal(
    fx.storage.getItem(scoped('linear-algebra')) ===
      JSON.stringify({ active: 0, tabs: [{ kind: 'lecture', key: 'l2' }] }),
    false,
    'linear-algebra 的 scoped 存储里不出现 default 的页签',
  );
});
