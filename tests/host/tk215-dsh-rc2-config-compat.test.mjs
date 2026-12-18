/* DSH 0.3.0-rc.2 适配回归：Cordis 4.2.0 先以 Standard Schema 解析导出的 Config，再把回填了默认值的
 * 规范化结果传给 apply。lectureSourceDir 的默认 '' 会在这一步成为显式值；插件若对规范化结果再跑
 * parseConfig（TK-153 严格口径），就会把 schema 自己回填的默认值判成显式空串并抛 config-invalid。
 * 本卡锁定：缺省配置 / 整行 config 省略都能经「解析 → apply」启用；显式空串仍在 Config 边界被拒。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Config, apply, parseConfig } from '../../src/plugin/math-lecture/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const PATCH_CONFIG = { outDir: 'out', contentDir: 'src/content', sidecarDir: 'data/sidecar' };

function validate(input) {
  return Config['~standard'].validate(input);
}

/* 最小 Cordis 4.2.0 fiber 替身：rawConfig 是宿主保留的解析前输入；provide/effect/inject/get 只记录调用。 */
function makeCtx(rawConfig) {
  const state = { provided: null };
  const ctx = {
    fiber: { rawConfig },
    provide(key, service) {
      state.provided = { key, service };
      return () => {};
    },
    effect(fn) {
      const dispose = fn();
      return () => {
        if (typeof dispose === 'function') dispose();
      };
    },
    get() {
      return undefined;
    },
    inject() {
      return () => {};
    },
  };
  return { ctx, state };
}

test('DSH 0.3.0-rc.2: Standard Schema 解析补丁缺省配置会回填 lectureSourceDir=""', () => {
  const result = validate(PATCH_CONFIG);
  assert.equal(result.issues, undefined);
  assert.equal(result.value.lectureSourceDir, '');
  assert.equal(result.value.projectDir, ROOT);
  assert.equal(result.value.outDir, 'out');
  assert.equal(result.value.contentDir, 'src/content');
  assert.equal(result.value.sidecarDir, 'data/sidecar');
});

test('DSH 0.3.0-rc.2: 整行 config 省略（undefined）经 prefault 仍得到完整五键默认值', () => {
  const result = validate(undefined);
  assert.equal(result.issues, undefined);
  assert.equal(result.value.projectDir, ROOT);
  assert.equal(result.value.lectureSourceDir, '');
  for (const key of ['outDir', 'contentDir', 'sidecarDir']) assert.equal(typeof result.value[key], 'string');
});

test('DSH 0.3.0-rc.2: apply 收到规范化结果时按 ctx.fiber.rawConfig 校验，不再误拒默认空值', async () => {
  const resolved = validate(PATCH_CONFIG).value;
  const { ctx, state } = makeCtx(PATCH_CONFIG);
  assert.doesNotThrow(() => apply(ctx, resolved));
  assert.equal(state.provided?.key, 'mathLecture');
  const service = state.provided.service;
  assert.equal(service.config.lectureSourceDir, '');
  assert.equal(service.config.projectDir, ROOT);
  assert.equal(service.typertRemote.service, service);
  assert.equal(service.typertRemote.serviceKey, 'mathLecture');
  assert.equal(service.typertRemote.namespace, 'mathLecture');
  const list = await service.listLectures();
  assert.ok(Array.isArray(list.index.lectures));
  assert.equal(list.recognition.error, 'directory-not-found');
  await service.dispose?.();
});

test('DSH 0.3.0-rc.2: 整行 config 省略时 rawConfig 为 undefined，apply 仍按缺省配置启用', async () => {
  const resolved = validate(undefined).value;
  const { ctx, state } = makeCtx(undefined);
  assert.doesNotThrow(() => apply(ctx, resolved));
  assert.equal(state.provided?.key, 'mathLecture');
  assert.equal(state.provided.service.config.lectureSourceDir, '');
  await state.provided.service.dispose?.();
});

test('DSH 0.3.0-rc.2: 显式空串/纯空白仍在 Config 边界与 parseConfig 早失败（TK-153 不回归）', () => {
  for (const key of ['projectDir', 'lectureSourceDir', 'outDir', 'contentDir', 'sidecarDir']) {
    for (const blank of ['', '   ']) {
      const raw = { ...PATCH_CONFIG, [key]: blank };
      const result = validate(raw);
      assert.ok(
        Array.isArray(result.issues) && result.issues.length > 0,
        `${key}=${JSON.stringify(blank)} 应被 Config 拒绝`,
      );
      assert.ok(
        result.issues.some((issue) => issue.path?.includes(key)),
        `${key} 问题路径应指向该键`,
      );
      assert.throws(
        () => parseConfig(raw),
        (err) => err.code === 'math-lecture/config-invalid',
        `${key} 应落 config-invalid`,
      );
    }
  }
});

test('DSH 0.3.0-rc.2: 无 fiber/rawConfig 的旧宿主与直接调用回退到入参原始配置', () => {
  const { ctx, state } = makeCtx(undefined);
  delete ctx.fiber;
  assert.doesNotThrow(() => apply(ctx, {}));
  assert.equal(state.provided?.key, 'mathLecture');
  assert.equal(state.provided.service.config.lectureSourceDir, '');
  state.provided.service.dispose?.();
});
