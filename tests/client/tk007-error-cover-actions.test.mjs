/* 2026-12-01 审查 · TK-7（fe-ux-02 补验证+复现测试，覆盖发现 T-Web-#1，P1，未运行验证项）。
 * 核验卡：REVIEW-VERIFY TK-7。修法卡：REVIEW-TASKS TK-7（前置给 TK-8）。
 *
 * 缺陷：正文取件失败时（readLectureFile 抛错 → doc.error），封面上只有标题、错误原文和一行说明，
 * 没有任何可点动作（client.js:4128-4132）；页签的关闭钮只在「多于一个页签」时渲染
 * （client.js:3968 docTabs.length > 1），所以单页签失败态既不能重试也关不掉，只能整块重开。
 *
 * 本文件断言的是正确行为：doc.error 时错误封面至少给一个恢复动作，且这个动作看得见「重试」；
 * 单页签失败态也要能关掉。
 * 手法：把真实的 renderDocBody 函数体从源码切出来，用桩 h / ReaderFrame 执行后遍历返回的组件树
 * （Node 无渲染环境，见 tests/client/client-probe.mjs）。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { clientSource, extractFunction, callWithScope } from './client-probe.mjs';

const SRC = clientSource();

/* 组件树桩：type + props + children，够遍历出文本与可点控件 */
function h(type, props, ...children) {
  return { type, props: props || {}, children: children.flat(Infinity) };
}

function walk(node, out = []) {
  if (node == null || node === false || node === true) return out;
  if (typeof node === 'string' || typeof node === 'number') {
    out.push({ text: String(node) });
    return out;
  }
  if (typeof node !== 'object') return out;
  out.push(node);
  const kids = node.children || (node.props && node.props.children) || [];
  for (const kid of Array.isArray(kids) ? kids : [kids]) walk(kid, out);
  return out;
}

function textOf(nodes) {
  return nodes.map((n) => (n.text != null ? n.text : '')).join('');
}

/* 执行真实的 renderDocBody(doc) */
function renderDocBody(doc) {
  return callWithScope(
    extractFunction('renderDocBody'),
    {
      h,
      ReaderFrame: function ReaderFrame() {},
      frameRefFor: () => () => {},
      /* UX-4：onLoad 改用稳定引用缓存 frameLoadFor（避免每帧卸挂回调 ref），作用域同步补上 */
      frameLoadFor: () => () => {},
      onFrameLoad: () => {},
    },
    [doc],
  );
}

const ERROR_DOC = {
  id: 't1',
  kind: 'lecture',
  key: 'l2',
  label: '第2讲',
  title: '导数',
  url: '',
  error: new Error('readLectureFile failed: math-lecture/not-found'),
};

test('TK-7 复现：正文取件失败时，错误封面必须有恢复动作（重试）', () => {
  const tree = renderDocBody(ERROR_DOC);
  assert.equal(tree.props.frameUrl, '', '失败态不挂正文 URL');
  const cover = tree.props.cover;
  assert.ok(cover, '失败态走封面分支');

  const nodes = walk(cover);
  const actions = nodes.filter((n) => n && n.props && typeof n.props.onClick === 'function');
  assert.ok(
    actions.length >= 1,
    '错误封面至少一个可点动作（重试），现在只有静态文案：' + JSON.stringify(textOf(nodes)),
  );
  assert.match(textOf(actions.flatMap((a) => walk(a))), /重试/, '恢复动作要写明「重试」');
});

test('TK-7 失败封面仍要交代原因：标题与错误原文不因加动作而丢', () => {
  const nodes = walk(renderDocBody(ERROR_DOC).props.cover);
  const text = textOf(nodes);
  assert.match(text, /正文取件失败/, '保留失败标题');
  assert.match(text, /not-found/, '保留错误原文（便于判断是数据问题还是临时故障）');
});

test('TK-7 加载中的封面不放动作：非失败态不引导用户点重试', () => {
  const cover = renderDocBody({
    id: 't1',
    kind: 'lecture',
    key: 'l2',
    label: '第2讲',
    title: '导数',
    url: '',
    error: null,
  }).props.cover;
  const actions = walk(cover).filter((n) => n && n.props && typeof n.props.onClick === 'function');
  assert.equal(actions.length, 0, '加载中封面不应有按钮');
});

test('TK-7 单页签失败态要能关掉：关闭钮条件包含 doc.error', () => {
  const start = SRC.indexOf("className: 'mlp-docbar'");
  assert.ok(start >= 0, '找到正文页签栏渲染块');
  const docbar = SRC.slice(start, start + 2000);
  const closeCond = docbar.match(
    /docTabs\.length\s*>\s*1[\s\S]{0,40}doc\.error|doc\.error[\s\S]{0,40}docTabs\.length\s*>\s*1/,
  );
  assert.ok(
    closeCond,
    '关闭钮的显示条件要含 doc.error（现为 docTabs.length > 1，单页签失败态没有出路）：' +
      docbar.split('\n').slice(0, 14).join(' / '),
  );
});
