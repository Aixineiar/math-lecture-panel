/* W5 / D-26（S-06·U-02）：错误、显式 sticky、带 action 的 toast 走自绘常驻栈并有可访问关闭钮；
 * 普通 success/info 无 action 才能走宿主 Toast 的短时提示。
 * 真实宿主 Toast 没有 sticky/关闭钮（holdMs 默认 3000+1000ms 淡出），只靠路由不能实现常驻。
 * 本用例用宿主 Toast 函数桩走真实 ToastStackView 渲染体，断言路由与关闭/action 语义。
 * 不写盘、不联网。 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { createPanelFixture, walk } from './tk170-fixture.mjs';

function panelOf(fx) {
  const node = walk(fx.tree).find(
    (n) => n && n.props && n.props.panel && typeof n.props.panel.openDigestTab === 'function',
  );
  assert.ok(node, '夹具里没有带 panel 的面板壳');
  return node.props.panel;
}

function toastStack(fx) {
  return walk(fx.tree).find((n) => n && typeof n.type === 'function' && n.type.name === 'ToastStackView') || null;
}

function textOf(node) {
  return walk(node)
    .map((n) => (n && n.text != null ? n.text : ''))
    .join('');
}

function drawnToasts(out) {
  return walk(out).filter(
    (n) =>
      n &&
      n.props &&
      String(n.props.className || '')
        .split(/\s+/)
        .includes('mlp-toast') &&
      !String(n.props.className || '')
        .split(/\s+/)
        .includes('mlp-toast-stack'),
  );
}

test('W5 D-26：宿主 Toast 在场时，error/sticky/action 走自绘常驻栈且带关闭钮；普通提示走宿主', async (t) => {
  function HostToastStub() {
    return null;
  }
  const fx = createPanelFixture({ primitives: { Toast: HostToastStub } });
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();

  const panel = panelOf(fx);
  let acted = 0;
  panel.pushToast('普通成功', 'success');
  /* 队列按设计只保留最近 4 条（prev.slice(-3)+1）；这里各留一条普通/error/sticky/action。 */
  const errorId = panel.pushToast('错误提示', 'error');
  const stickyId = panel.pushToast('显式粘性', 'info', { sticky: true });
  const actionId = panel.pushToast('已删除一条记录', 'info', {
    action: {
      label: '撤销',
      onAction: () => {
        acted += 1;
      },
    },
  });
  fx.render();

  /* fx.render 后要取新面板对象上的 toasts（旧 panel 闭包里的 toasts 是上一帧快照）。 */
  const byId = new Map(panelOf(fx).toasts.map((item) => [item.id, item]));
  assert.equal(byId.get(errorId).persistent, true, 'error toast 标 persistent');
  assert.equal(byId.get(stickyId).persistent, true, '显式 sticky toast 标 persistent');
  assert.equal(byId.get(actionId).persistent, true, '带 action 的 toast 标 persistent');
  assert.equal(
    panelOf(fx).toasts.find((toast) => toast.text === '普通成功').persistent,
    false,
    '普通 success 不标 persistent',
  );
  assert.equal(byId.get(errorId).sticky, true, 'sticky 与 persistent 同值，兼容旧读取方');

  const stack = toastStack(fx);
  assert.ok(stack, 'ToastStackView 在位');
  const out = stack.type(stack.props);
  const hostCalls = walk(out).filter((n) => n && n.type === HostToastStub);
  assert.equal(hostCalls.length, 1, '只有普通 success 交给宿主 Toast，实得 ' + hostCalls.length);
  assert.deepEqual(
    hostCalls.map((n) => n.props.text),
    ['普通成功'],
    '宿主路径只收到普通提示',
  );
  assert.equal(
    hostCalls.some((n) => n.props.tone === 'error' || n.props.tone === 'info'),
    false,
    '不把宿主不支持的 tone 原样依赖',
  );

  const drawn = drawnToasts(out);
  assert.equal(drawn.length, 3, '错误/显式 sticky/带 action 各一条自绘常驻 toast');
  for (const toast of drawn) {
    const close = walk(toast).find(
      (n) => n && n.props && typeof n.props['aria-label'] === 'string' && /^关闭提示/.test(n.props['aria-label']),
    );
    assert.ok(close, '每条自绘常驻 toast 都有可访问关闭钮：' + textOf(toast));
  }

  const actionToast = drawn.find((toast) => textOf(toast).includes('已删除一条记录'));
  assert.ok(actionToast, '带 action 的 toast 在自绘栈');
  const undo = walk(actionToast).find(
    (n) => n && n.props && typeof n.props.onClick === 'function' && textOf(n).trim() === '撤销',
  );
  assert.ok(undo, '自绘 action toast 带撤销按钮');
  undo.props.onClick();
  fx.render();
  assert.equal(acted, 1, 'action 回调被执行');
  assert.equal(
    panelOf(fx).toasts.some((toast) => toast.id === actionId),
    false,
    '执行 action 后该 toast 被消费',
  );

  const errorToast = drawn.find((toast) => textOf(toast).includes('错误提示'));
  assert.ok(errorToast, 'error toast 在自绘栈');
  const errorClose = walk(errorToast).find(
    (n) => n && n.props && typeof n.props['aria-label'] === 'string' && /^关闭提示/.test(n.props['aria-label']),
  );
  errorClose.props.onClick();
  fx.render();
  assert.equal(
    panelOf(fx).toasts.some((toast) => toast.id === errorId),
    false,
    '关闭钮移除 error toast',
  );
});

test('W5 D-26：宿主 Toast 不可用时全部 toast 走自绘栈且均可关闭（回退面不丢 error/action）', async (t) => {
  const fx = createPanelFixture();
  t.after(() => fx.dispose());
  fx.render();
  await fx.settle();
  const panel = panelOf(fx);
  const id = panel.pushToast('回退错误', 'error');
  panel.pushToast('回退信息', 'info');
  fx.render();
  const stack = toastStack(fx);
  const out = stack.type(stack.props);
  const drawn = drawnToasts(out);
  assert.equal(drawn.length, 2, '无宿主 Toast 时全部走自绘栈');
  for (const toast of drawn) {
    assert.ok(
      walk(toast).some(
        (n) => n && n.props && typeof n.props['aria-label'] === 'string' && /^关闭提示/.test(n.props['aria-label']),
      ),
      '每条自绘 toast 都有可访问关闭钮',
    );
  }
  const errorToast = drawn.find((toast) => textOf(toast).includes('回退错误'));
  assert.ok(errorToast, '错误 toast 在自绘栈');
  const close = walk(errorToast).find(
    (n) => n && n.props && typeof n.props['aria-label'] === 'string' && /^关闭提示/.test(n.props['aria-label']),
  );
  close.props.onClick();
  fx.render();
  assert.equal(
    panelOf(fx).toasts.some((toast) => toast.id === id),
    false,
    '关闭钮移除回退 error toast',
  );
});
