/* ST-39：Agent 工具面注册时机回归。
 *
 * 根因：宿主启动时 Loader 并发创建 entry，tools 服务要等 systemPrompt 才 ACTIVE；
 * 插件 apply 早于该时刻时，strict 的 ctx.get('tools') 回 undefined，旧实现一次跳过
 * 即永久丢失 22 组工具。本用例锁住「取不到时交给 ctx.inject 等待子 fiber」的修复，
 * 不改 tk197 既有锁定断言。 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { registerMathLectureTools } from '../../src/plugin/math-lecture/lib/tools.mjs';
import { TOOL_GROUPS } from '../../src/math/tool-definitions.mjs';

const service = { operationBus: { dispatch: async () => ({ ok: true, data: {} }) } };
const expectedNames = TOOL_GROUPS.map((group) => group.name);

test('ST-39① tools 尚未 ACTIVE：经 ctx.inject 等待子 fiber，服务就绪后注册 22 组', () => {
  let injectDeps;
  let injectCallback;
  const ctx = {
    get: () => undefined,
    inject: (deps, callback) => {
      injectDeps = deps;
      injectCallback = callback;
      return { state: 'pending' };
    },
  };

  const result = registerMathLectureTools(ctx, service);
  assert.deepEqual(result, { registered: [], skipped: 'tools-pending' });
  assert.deepEqual(injectDeps, ['tools'], '等待子 fiber 只声明 tools');
  assert.equal(typeof injectCallback, 'function');

  const registered = [];
  injectCallback({
    tools: {
      register(definition) {
        registered.push(definition);
        return () => {};
      },
    },
  });
  assert.deepEqual(
    registered.map((definition) => definition.name),
    expectedNames,
  );
});

test('ST-39② tools 已 ACTIVE：保持同步注册路径不变', () => {
  const registered = [];
  const ctx = {
    get: (name) =>
      name === 'tools'
        ? {
            register(definition) {
              registered.push(definition);
              return () => {};
            },
          }
        : undefined,
  };

  const result = registerMathLectureTools(ctx, service);
  assert.equal(result.skipped, null);
  assert.equal(result.registered.length, 22);
  assert.deepEqual(
    registered.map((definition) => definition.name),
    expectedNames,
  );
});

test('ST-39③ 旧环境无 ctx.inject：保持 tools-unavailable 空表，不阻断面板', () => {
  const ctx = { get: () => undefined };
  assert.deepEqual(registerMathLectureTools(ctx, service), {
    registered: [],
    skipped: 'tools-unavailable',
  });
});
