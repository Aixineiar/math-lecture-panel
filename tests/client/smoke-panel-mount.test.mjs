/* 挂载冒烟用例（回归门禁 · 面板整块不渲染）。
 *
 * 背景：HEAD 0befd1a 之后真机主区纯黑、无顶栏/工具栏。CDP 实抓到真实宿主 console：
 *   TypeError: Cannot read properties of null (reading 'chunks')
 *     at DigestLayer (.../plugins/@local/math-lecture/client.js)
 * 根因是常驻汇总层 DigestLayer 在 busy=null（首帧空闲实例）时先构造忙态封面、解引用 busy.chunks。
 * 本用例把「加载 client.js → 注册侧栏/主区面板 → 首帧挂出工具栏且 console 无 error」钉成门禁，
 * 防止「注册成功但首帧整树崩掉」这一类回归再次漏过。
 *
 * 运行时口径（退化方案与覆盖边界见证据 REPORT.md）：磁盘上没有独立 react/react-dom 包，
 * 本用例复用 tk170-fixture 的可执行 hooks 运行时（useState 真存值、useEffect 真跑），
 * 真实调用生产 MathLecturePanel 组件体；它不做真实 React 那样的子组件递归调和。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPanelFixture, walk, textOf } from './tk170-fixture.mjs';
import { loadInstrumentedClient } from './client-probe.mjs';

const PANEL_ID = 'math-lecture';

/* 宿主 ctx 桩：记录 slots 注册，effect/locale/remote 给可跑下去的最小实现。 */
function createHostCtx() {
  const registrations = { sidebar: [], main: [] };
  const effects = [];
  const ctx = {
    remote: { $mount: async () => () => {} },
    effect: (fn) => {
      effects.push(fn);
    },
    slots: {
      inject: (name, registerThunk) => {
        /* 与宿主一致：inject 拿到注册回调，回调里调 register 落位 */
        const entry = registerThunk();
        if (name === 'sidebar.panellist') registrations.sidebar.push(entry);
        if (name === 'main') registrations.main.push(entry);
      },
      register: (meta, component) => ({ meta, component }),
    },
    locale: { register: () => () => {}, bind: () => (k) => k },
  };
  return { ctx, registrations, effects };
}

test('冒烟：client.js 加载后 apply 注册侧栏条目与主区面板（key/id 对齐 PANEL_ID）', async () => {
  const loaded = loadInstrumentedClient({ expose: ['createPanel'] });
  const { ctx, registrations } = createHostCtx();

  await loaded.factoryExport.apply(ctx);

  assert.equal(registrations.sidebar.length, 1, '侧栏面板条目应注册 1 条');
  assert.equal(registrations.sidebar[0].meta.id, PANEL_ID, '侧栏条目 id 对齐 PANEL_ID');
  assert.equal(registrations.main.length, 1, '主区面板应注册 1 条');
  assert.equal(registrations.main[0].meta.key, PANEL_ID, '主区条目 key 对齐 PANEL_ID');
  assert.equal(typeof registrations.main[0].component, 'function', '主区条目组件是可挂载的函数组件');
});

test('冒烟：首帧挂载渲染出面板根与工具栏，工具栏按钮非空文本，console 无 error', async (t) => {
  const consoleErrors = [];
  const origConsoleError = console.error;
  console.error = (...args) => {
    consoleErrors.push(args.map((a) => (a && a.stack ? a.stack : String(a))).join(' '));
  };
  const win = globalThis.window;
  const prevOnError = win && win.onerror;
  if (win) win.onerror = (err) => consoleErrors.push('window.onerror: ' + (err && err.stack ? err.stack : String(err)));

  let fx;
  try {
    fx = createPanelFixture();
    t.after(() => fx.dispose());
    fx.render();
    await fx.settle();

    const tree = fx.tree;
    assert.ok(tree, '首帧节点树不能为空');

    const root = walk(tree).find((n) => n && n.props && n.props.className === 'mlp-root');
    assert.ok(root, '首帧要挂出 .mlp-root 面板根节点');

    const bars = walk(root).filter((n) => n && n.props && n.props.className === 'mlp-bar');
    assert.ok(bars.length >= 1, '首帧至少挂出一条工具栏（.mlp-bar）');

    const labels = walk(root)
      .filter((n) => n && n.props && typeof n.props.onClick === 'function')
      .map((n) => textOf(n).trim())
      .filter(Boolean);
    assert.ok(labels.length >= 1, '工具栏按钮要有非空文案');
    assert.ok(labels.includes('目录'), '工具栏/侧栏首帧要有「目录」入口');

    assert.equal(consoleErrors.length, 0, '首帧渲染不得出现 console.error');
  } finally {
    console.error = origConsoleError;
    if (win) win.onerror = prevOnError;
  }
});
