/* 2026-12-01 审查 · TK-18（be-dsh-01 补验证+复现测试，覆盖发现 T-Plugin-#1，P1，未运行验证项）。
 * 核验卡：REVIEW-VERIFY TK-18。修法卡：REVIEW-TASKS TK-18（前置给 TK-19）。
 *
 * 缺陷：client.js:40-45 的 hostComp 只收 `typeof c === 'function'` 的组件。宿主 primitives 表里
 * Input 是 React.forwardRef 的产物（对象，$$typeof = react.forward_ref），所以 hostComp('Input')
 * 恒为 null，书签弹层的宿主 Input 分支（client.js:4186-4194）是死代码。
 *
 * ① 宿主 dist 核对结论（只读取证，2026-12-01）：
 *    $DSH_INSTALL\resources\app\dsh\node_modules\@deepseek-ai\dsh-web-frontend\dist\assets\index-Ciz7DZxv.js
 *    - 种子表 qJ() 把 @deepseek-ai/dsh-client-ui-primitives 映射到 DK 命名空间（偏移 1061133）；
 *    - DK 里 Input: DH（偏移 1004233），而 `const DH=x.forwardRef(function({icon:t,className:r,...i},n){...})`（偏移 781317）；
 *    - 同表 Button: Pi 也是 forwardRef（`const Pi=x.forwardRef(...)`，偏移 751193）；
 *    - Tooltip: Gn、Toast: RZ、Modal: db、Switch: OH 是普通 function 声明（偏移 757024 / 900586 / 791884 / 779414）。
 *    结论：Input 与 Button 的 typeof 是 'object'，被现实现拒绝；另四个能取到。缺陷成立。
 *
 * 本文件用与 dist 同形态的 react 桩断言 hostComp 的接受面（「② react 桩断言 hostComp('Input') 非 null」）。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadInstrumentedClient, PROBE_REACT_STUB } from './client-probe.mjs';

/* 普通函数声明的宿主组件（Tooltip/Toast/Modal/Switch 在 dist 里就是这个形态） */
function plainFn() {
  return function Component() {
    return null;
  };
}

/* 与宿主 dist 同形态的 primitives 表：Input/Button 是 forwardRef 对象，其余是普通函数 */
function hostPrimitives() {
  return {
    Input: PROBE_REACT_STUB.forwardRef(function Input() {
      return null;
    }),
    Button: PROBE_REACT_STUB.forwardRef(function Button() {
      return null;
    }),
    Tooltip: plainFn(),
    Toast: plainFn(),
    Modal: plainFn(),
    Switch: plainFn(),
  };
}

function loadHostComp(primitives) {
  const { helpers } = loadInstrumentedClient({ expose: ['hostComp'], primitives });
  assert.ok(helpers && typeof helpers.hostComp === 'function', '插桩应取到工厂级 hostComp');
  return helpers.hostComp;
}

test('TK-18 前置核对：宿主桩表的形态与 dist 一致（Input/Button 为 forwardRef 对象）', () => {
  const table = hostPrimitives();
  assert.equal(typeof table.Input, 'object', 'forwardRef 产物是对象，不是函数');
  assert.equal(table.Input.$$typeof, Symbol.for('react.forward_ref'));
  assert.equal(typeof table.Input.render, 'function', 'forwardRef 对象把组件体放在 render');
  assert.equal(typeof table.Button, 'object');
  assert.equal(typeof table.Tooltip, 'function', 'Tooltip 是普通函数声明');
});

test('TK-18 缺陷复现：hostComp 必须接受 forwardRef 包装的宿主组件', () => {
  const hostComp = loadHostComp(hostPrimitives());
  /* 基线：普通函数组件今天就能取到，说明 primitives 表本身是通的 */
  assert.notEqual(hostComp('Tooltip'), null, '普通函数组件应取到（基线对照）');
  assert.notEqual(
    hostComp('Input'),
    null,
    'hostComp 只收 typeof === function，forwardRef 的 Input 被拒 → 书签弹层的宿主 Input 分支是死代码',
  );
  assert.notEqual(hostComp('Button'), null, 'Button 同样是 forwardRef，将来取用也会被拒');
});

test('TK-18 memo 包装的宿主组件也应被接受', () => {
  const hostComp = loadHostComp(hostPrimitives());
  const prism = {
    Memoish: {
      $$typeof: Symbol.for('react.memo'),
      type: function Inner() {
        return null;
      },
    },
  };
  const only = loadInstrumentedClient({ expose: ['hostComp'], primitives: prism });
  assert.notEqual(only.helpers.hostComp('Memoish'), null, 'memo 对象（$$typeof + type）应被接受');
  assert.notEqual(hostComp('Tooltip'), null);
});

test('TK-18 放宽后仍要拒绝取不到渲染入口的值，不能把任意对象当组件', () => {
  const hostComp = loadHostComp({ NotAComponent: { label: '正文' }, AlsoNot: 'Input', Num: 42 });
  assert.equal(hostComp('NotAComponent'), null, '没有 $$typeof/render/type 的对象不是组件');
  assert.equal(hostComp('AlsoNot'), null, '字符串不是组件');
  assert.equal(hostComp('Num'), null, '数字不是组件');
  assert.equal(hostComp('Missing'), null, '表里没有的名字回退 null（面板走自绘控件）');
});

test('TK-18 宿主未提供 primitives 时 hostComp 回退 null，不抛错', () => {
  const { helpers } = loadInstrumentedClient({ expose: ['hostComp'], primitives: null });
  assert.equal(helpers.hostComp('Input'), null);
  assert.equal(helpers.hostComp('Tooltip'), null);
});
