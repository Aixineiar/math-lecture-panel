/* 覆盖 TK-80（D7-#20 / D11-#7，含 be-func-08 覆盖桩）：章表读取分类守卫。
 * 核验卡: REVIEW-VERIFY TK-80。锚点: host/index.js::loadChapters、shared/read-json.mjs::guardedRead。
 * 缺陷: 构造期 readJson 直读 schema/chapters.json，文件被改坏时抛裸 SyntaxError，
 *       整个 host 插件加载失败，无 config-invalid 分类、无「检查 chapters.json」指引。
 * 夹具: 系统临时目录，逐例自建自清；不读真实 schema/、不写 data/。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadChapters } from '../../src/plugin/math-lecture/index.js';
import { guardedRead } from '../../src/shared/read-json.mjs';

function makeProject(t, raw) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mlp-tk80-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'schema'), { recursive: true });
  if (raw !== undefined) fs.writeFileSync(path.join(root, 'schema', 'chapters.json'), raw, 'utf8');
  return root;
}

test('TK-80: 章表缺失回落空数组（与缺失同口径）', (t) => {
  assert.deepEqual(loadChapters(makeProject(t)), []);
});

test('TK-80: 章表 JSON 损坏抛 config-invalid 并指明 chapters.json', (t) => {
  const root = makeProject(t, '{ "chapters": [ <<<<<<< HEAD\n');
  assert.throws(
    () => loadChapters(root),
    (err) => {
      assert.equal(err.code, 'math-lecture/config-invalid');
      assert.match(err.message, /chapters\.json/, '消息须指明文件');
      assert.match(err.message, /检查/, '消息须给出下一步指引');
      assert.doesNotMatch(err.message, /at\s+\w+\s+\(/, '不得抛原始堆栈');
      return true;
    },
  );
});

test('TK-80: chapters 非数组抛 config-invalid（结构守卫）', (t) => {
  for (const raw of ['{"chapters":"ch1"}', '{"chapters":null}', '{"chapters":{}}', '[]', 'null']) {
    const root = makeProject(t, raw);
    assert.throws(
      () => loadChapters(root),
      (err) => err.code === 'math-lecture/config-invalid',
      `chapters 非法结构应被拒绝：${raw}`,
    );
  }
});

test('TK-80: 合法章表原样返回', (t) => {
  const chapters = [{ id: 'ch1', title: '第一章', lectures: [1, 2] }];
  const root = makeProject(t, JSON.stringify({ chapters }));
  assert.deepEqual(loadChapters(root), chapters);
});

test('TK-80: guardedRead 三态口径（缺失回落 / 合法取值 / 失败可见）', (t) => {
  const root = makeProject(t);
  const file = path.join(root, 'schema', 'chapters.json');
  const missing = guardedRead(file, { chapters: [] });
  assert.equal(missing.ok, true);
  assert.equal(missing.missing, true);
  assert.deepEqual(missing.value, { chapters: [] });

  fs.writeFileSync(file, '{"chapters":[1]}', 'utf8');
  const ok = guardedRead(file, { chapters: [] });
  assert.equal(ok.ok, true);
  assert.equal(ok.missing, false);
  assert.deepEqual(ok.value, { chapters: [1] });

  fs.writeFileSync(file, '{bad json', 'utf8');
  const bad = guardedRead(file, { chapters: [] });
  assert.equal(bad.ok, false);
  assert.ok(bad.error instanceof SyntaxError, '解析失败应保留原始错误供分类');
  assert.equal(bad.file, file);
});
