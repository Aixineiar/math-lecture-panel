/* TK-213 / ST-11 步骤②（D-31 条件执行）：data.batch 的 step.params.kind schema 收紧。
 *
 * 机制：kind 枚举由操作注册表的 kind/kinds 枚举单源派生（注册表装配完成后由
 * applyBatchStepKindSchema 收紧）；注册表外 kind 在 schema 层被拒，消息由 step① 的
 * operation.validationMessage 生成，与 handler 预检口径逐字一致（unknown sidecar kind <k>）。
 * 「全局合法但不在该 step.op 枚举内」的 kind（如 data.remove 的 collections）由 schema 放行，
 * 仍交给 phase2-handlers 的 D-28 预检拦（tk210 锁其独立贡献）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { ALL_MATH_LECTURE_OPERATION_SPECS } from '../../src/math/operations.mjs';
import { createAiBus, validateOperationValue } from '../../src/engine/node/ai-bus.mjs';

const BATCH = ALL_MATH_LECTURE_OPERATION_SPECS.find((op) => op.name === 'data.batch');
const STEP_PARAMS = () => BATCH.input.properties.steps.items.properties.params;

/* 独立复算注册表声明集：kind/kinds 枚举（数组节点下钻 items.enum），与生产派生同源不同实现。 */
function declaredKindValues() {
  const values = new Set();
  const collect = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node.enum)) for (const value of node.enum) if (typeof value === 'string') values.add(value);
    if (node.items) collect(node.items);
  };
  for (const op of ALL_MATH_LECTURE_OPERATION_SPECS) {
    const properties = op.input && op.input.properties;
    if (!properties) continue;
    for (const key of ['kind', 'kinds']) collect(properties[key]);
  }
  return [...values];
}

test('TK-213：data.batch step.params.kind 枚举恰为注册表声明集（九值冻结）', () => {
  assert.equal(typeof BATCH.validationMessage, 'function', '自定义校验消息经 step① 机制挂载');
  const expected = declaredKindValues();
  assert.deepEqual(
    [...expected].sort(),
    ['bookmarks', 'collections', 'drag-overlay', 'edit-overlay', 'marks', 'progress', 'quiz', 'tags', 'wrongbook'],
    '注册表声明集九值齐全（D-36 把 data.undo.kind 扩为 7 值后首次声明顺序变化，本断言只锁集合不锁顺序）',
  );
  assert.deepEqual(STEP_PARAMS().properties.kind.enum, expected, '生产枚举与注册表单源复算逐值一致');
  assert.equal(STEP_PARAMS().additionalProperties, true, '其余 step 参数键仍开放（不误拒合法参数）');
});

test('TK-213：注册表外 kind 在 schema 层被拒，消息与 handler 预检口径逐字一致、issues 保留', async () => {
  let handlerCalls = 0;
  const bus = createAiBus([
    {
      ...BATCH,
      handler: () => {
        handlerCalls += 1;
        return { results: [], committedKinds: [], atomic: false, partial: false };
      },
    },
  ]);
  const result = await bus.dispatch({
    v: 1,
    op: 'data.batch',
    params: { steps: [{ op: 'data.remove', params: { kind: 'nope', ids: ['x'] } }], stopOnError: true },
    ctx: { caller: 'tool' },
  });
  assert.equal(result.ok, false);
  assert.equal(result.error.reason, 'bad-request');
  assert.equal(result.error.code, 'gateway/bad-request');
  assert.equal(result.error.message, 'unknown sidecar kind nope', 'schema 拒绝消息与预检口径逐字一致');
  assert.deepEqual(
    result.error.details.issues,
    [`$.params.steps[0].params.kind: expected one of ${declaredKindValues().join(', ')}`],
    'issues 明细保留（含失败路径）',
  );
  assert.equal(handlerCalls, 0, 'schema 层先拒，handler 不被调用');
});

test('TK-213：全局合法但不在该 op 枚举内的 kind 由 schema 放行，留给 handler 预检', () => {
  const checked = validateOperationValue(
    BATCH.input,
    { steps: [{ op: 'data.remove', params: { kind: 'collections', ids: ['col-x'] } }], stopOnError: true },
    '$.params',
    true,
  );
  assert.equal(checked.ok, true, 'collections 在注册表声明集内 → schema 不拒，D-28 预检保留独立贡献');
});

test('TK-213：非 kind 的 schema 失败仍回落默认消息（默认路径逐字不变）', async () => {
  const bus = createAiBus([{ ...BATCH, handler: () => ({}) }]);
  const result = await bus.dispatch({ v: 1, op: 'data.batch', params: { steps: [] }, ctx: { caller: 'tool' } });
  assert.equal(result.ok, false);
  assert.equal(result.error.message, 'operation input validation failed');
  assert.equal(result.error.reason, 'bad-request');
  assert.deepEqual(result.error.details.issues, ['$.params.steps: fewer than 1 items']);
});
