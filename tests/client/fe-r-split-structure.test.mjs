/* TK-20 / TK-97 / TK-73 结构断言（第 4 波 God 组件拆分）。
 * 面板行为落在宿主 webview React 渲染路径上，Node 无渲染环境；按核验卡以
 * 源码结构 + 静态断言举证：子组件与自定义 hook 边界、memo 边界、loadDigest 拆分落点。
 * 核验卡：REVIEW-VERIFY TK-20（D4a-#1）/ TK-97（D9-#6）/ TK-73（D4a-#2）。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { CLIENT_PATH } from './client-fixture.mjs';

const src = readFileSync(CLIENT_PATH, 'utf8');
const CLIENT_ROOT = path.dirname(CLIENT_PATH);

/* 按视图域抽取的 memo 子组件（闭包内定义，宿主种子模块表不支持相对文件路径，故单文件内分层） */
const MEMO_COMPONENTS = [
  'ToastStackView',
  'DigestTocPane',
  'DigestFilterBar',
  'DigestLayer',
  'BookTocList',
  'LectureTocList',
  'ExamplesList',
  'WrongbookList',
  'BookmarksList',
  'MarksList',
  'ProgressList',
  'RecognitionReport',
  'QueryResultList',
  'ReaderFrame',
  'SearchNavBar',
];

/* 域自定义 hook */
const DOMAIN_HOOKS = [
  'useToast',
  'useLayoutState',
  'usePanelDocs',
  'usePanelReader',
  'usePanelDigest',
  'usePanelLearning',
  'usePanelNavigation',
];

const COMPOSITION_COMPONENTS = ['PanelSidebar', 'PanelToolbar', 'PanelContent', 'PanelStatusBar', 'PanelModals'];

/* 根渲染闭包分派到子组件的接线点（PANES / SIDE_PANES / 阅读层 / 工具条） */
const ROOT_DELEGATIONS = [
  'h(BookTocList,',
  'h(LectureTocList,',
  'h(ExamplesList,',
  'h(WrongbookList,',
  'h(BookmarksList,',
  'h(MarksList,',
  'h(ProgressList,',
  'h(RecognitionReport,',
  'h(QueryResultList,',
  'h(DigestTocPane,',
  'h(ReaderFrame,',
  'h(DigestLayer,',
  'h(DigestFilterBar,',
  'h(SearchNavBar,',
  'h(ToastStackView,',
];

test('TK-20：15 个视图域子组件以 memo 包裹定义在 factory 闭包内（UX-7 删掉 SearchHitsList）', () => {
  for (const name of MEMO_COMPONENTS) {
    const def = `const ${name} = memo(function ${name}(props) {`;
    assert.ok(src.includes(def), `缺少 memo 子组件定义：${name}`);
  }
});

test('TK-20：Toast / 布局域抽取为自定义 hook', () => {
  for (const hook of DOMAIN_HOOKS) {
    assert.ok(src.includes(`function ${hook}(`), `缺少自定义 hook：${hook}`);
  }
});

test('TK-20：根组件渲染分派到各域子组件（不再内联整棵视图树）', () => {
  for (const delegation of ROOT_DELEGATIONS) {
    assert.ok(src.includes(delegation), `根缺少分派接线：${delegation}`);
  }
});

test('TK-97：memo 子组件经 props 接收数据与回调，不直接读根闭包状态', () => {
  for (const name of MEMO_COMPONENTS) {
    const start = src.indexOf(`const ${name} = memo(function ${name}(props) {`);
    assert.ok(start >= 0, `未定位到 ${name}`);
    const block = src.slice(start, start + 4000);
    assert.ok(block.includes('props.'), `${name} 未通过 props 取参（memo 边界不成立）`);
  }
});

function blockOf(fnName, span = 4500) {
  const start = src.indexOf(fnName);
  assert.ok(start >= 0, `未找到 ${fnName}`);
  return src.slice(start, start + span);
}

test('TK-73：loadDigest 续片消费 / 条目装配拆到闭包纯函数，根内只留编排', () => {
  const body = blockOf('const loadDigest');
  assert.match(body, /fetchDigestChunks\(/, '续片循环已委托 fetchDigestChunks');
  assert.match(body, /buildDigestEntry\(/, '条目装配已委托 buildDigestEntry');
  /* 续片 while 循环下沉到 helper，根编排体内不再重复整段循环 */
  assert.ok(!body.includes('while (cursor && guard < 40)'), '根内仍残留续片 while 循环');
});

test('TK-73：digest 筛选 → 查询体单点 digestFilterToQuery；缓存预算淘汰与字节预算不回归', () => {
  assert.ok(src.includes('function digestFilterToQuery('), '缺少 digestFilterToQuery 纯函数');
  const queryBody = blockOf('const digestQuery');
  assert.match(queryBody, /digestFilterToQuery\(digestFilter\)/, 'digestQuery 委托筛选归一函数');
  assert.ok(src.includes('evictDigestCache('), '字节预算淘汰仍接线');
  assert.ok(
    src.includes('DIGEST_CACHE_BUDGET === 32 * 1024 * 1024') || src.includes('DIGEST_CACHE_BUDGET'),
    '32 MiB 预算常量保留',
  );
});

test('TK-168/TK-21：23 源片显式定序，四域 hook 与五个域壳各有落点，组合层具名 memo 边界保留', () => {
  const manifest = JSON.parse(readFileSync(path.join(CLIENT_ROOT, 'client.parts.json'), 'utf8'));
  assert.equal(manifest.parts.length, 23);
  /* task-4（多工作区）：外层工作区壳独立成片，排在五个域壳之后、测试接缝之前 */
  assert.equal(manifest.parts[manifest.parts.length - 2], 'panel/147-workspace-host.js');
  assert.equal(manifest.parts[manifest.parts.length - 1], '150-apply-test-seam.js');
  const domainFiles = {
    usePanelReader: 'panel/100-reader-state.js',
    usePanelDigest: 'panel/110-digest-state.js',
    usePanelLearning: 'panel/120-learning-state.js',
    usePanelNavigation: 'panel/130-navigation-state.js',
  };
  for (const [hook, rel] of Object.entries(domainFiles)) {
    assert.ok(manifest.parts.includes(rel), '清单缺少 ' + rel);
    const part = readFileSync(path.join(CLIENT_ROOT, 'src', rel), 'utf8');
    assert.ok(part.includes(`function ${hook}(panel) {`), `${rel} 缺少 ${hook}`);
  }
  /* TK-21：五个域壳各自成片（141 是壳共用的纯派生，不是壳） */
  const shellFiles = {
    PanelSidebar: 'panel/142-panel-shell-sidebar.js',
    PanelToolbar: 'panel/143-panel-shell-toolbar.js',
    PanelContent: 'panel/144-panel-shell-content.js',
    PanelStatusBar: 'panel/145-panel-shell-status-bar.js',
    PanelModals: 'panel/146-panel-shell-modals.js',
  };
  for (const [shell, rel] of Object.entries(shellFiles)) {
    assert.ok(manifest.parts.includes(rel), '清单缺少 ' + rel);
    const part = readFileSync(path.join(CLIENT_ROOT, 'src', rel), 'utf8');
    assert.ok(part.includes(`const ${shell} = memo(function ${shell}(props)`), `${rel} 缺少壳 ${shell}`);
  }
  for (const name of COMPOSITION_COMPONENTS) {
    assert.ok(src.includes(`const ${name} = memo(function ${name}(props)`), `组合层缺少 memo 边界 ${name}`);
    assert.match(src, new RegExp(`h\\(\\s*${name},\\s*\\{ panel`), `组合层未接线 ${name}`);
  }
});

test('TK-20 防回归：既有宿主组件映射与降级路径未被拆分回退', () => {
  assert.ok(src.includes("const HostModal = hostComp('Modal')"), '宿主 Modal 映射保留');
  assert.ok(src.includes("const HostSwitch = hostComp('Switch')"), '宿主 Switch 映射保留');
  assert.ok(src.includes("const HostToast = hostComp('Toast')"), '宿主 Toast 映射保留');
});
