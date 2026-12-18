/* 测试骨架种子（TK-112 入口）。
 * 约定见 tests/README.md。运行：npm test（node --test tests/）。
 * 本文件只断言核心模块入口可加载、关键导出存在；
 * 各 TK 的复现/验收用例放 tests/<area>/tk<NNN>-<slug>.test.mjs。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import * as digest from '../src/plugin/math-lecture/lib/digest.mjs';
import * as query from '../src/plugin/math-lecture/lib/query.mjs';
import * as recognition from '../src/plugin/math-lecture/lib/recognition.mjs';
import { Store } from '../src/plugin/math-lecture/lib/store.mjs';
import { Config } from '../src/plugin/math-lecture/index.js';

test('digest 构建入口导出存在', () => {
  assert.equal(typeof digest.collectDigestItems, 'function');
  assert.equal(typeof digest.buildDigestDocument, 'function');
  assert.equal(typeof digest.assembleDigest, 'function');
});

test('query 查询入口导出存在', () => {
  assert.equal(typeof query.locate, 'function');
  assert.equal(typeof query.listExamples, 'function');
});

test('recognition 识别入口导出存在', () => {
  assert.equal(typeof recognition.recognizeFolder, 'function');
  assert.equal(typeof recognition.cnToNumber, 'function');
});

test('store 读取入口（Store 类）存在', () => {
  assert.equal(typeof Store, 'function');
});

test('配置校验入口（Config zod schema）可用', () => {
  assert.equal(typeof Config.safeParse, 'function');
  const r = Config.safeParse({});
  assert.equal(typeof r.success, 'boolean');
});
