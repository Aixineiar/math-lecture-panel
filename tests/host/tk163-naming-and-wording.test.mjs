/* 覆盖 TK-163（D5-#5 / D5-#6 / D5-#7）：测试命名 / 日志前缀 / 错误文案风格统一。
 * 核验卡: REVIEW-VERIFY TK-163。锚点: tests/README.md::命名约定、host/index.js::createHostLogger、
 *       host/lib/store.mjs::classifyReadError、shared/recognition.mjs::recognizeFolder。
 * 缺陷: query- / recognition- / g11- 前缀使用例被 `tk*` glob 漏掉；日志前缀各工具自定；
 *       数据文件（构建产物/内容源/sidecar）被称「配置文件」，recognition.error 裸字符串无口径说明。
 * 口径: 前缀统一 tk 开头保证 glob 全覆盖；数字段沿用台账写法不强制补零（README 登记）；
 *       recognition.error 保持软错误字段（client 消费面冻结），源码注明口径。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHostLogger } from '../../src/plugin/math-lecture/index.js';
import { Store } from '../../src/plugin/math-lecture/lib/store.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const HOST_TESTS = path.join(ROOT, 'tests/host');

test('TK-163: tests/host 全部用例文件以 tk 开头（`tk*` glob 全覆盖）', () => {
  const cases = fs.readdirSync(HOST_TESTS).filter((n) => n.endsWith('.test.mjs'));
  assert.ok(cases.length > 0, '前置：tests/host 应有用例文件');
  const offConvention = cases.filter((n) => !/^tk\d+-[a-z0-9-]+\.test\.mjs$/.test(n));
  assert.deepEqual(offConvention, [], `命名偏离约定的用例文件：${JSON.stringify(offConvention)}`);
});

test('TK-163: 重命名后用例总数不减（只改名不动断言）', () => {
  const cases = fs.readdirSync(HOST_TESTS).filter((n) => n.endsWith('.test.mjs'));
  let total = 0;
  for (const n of cases) {
    const src = fs.readFileSync(path.join(HOST_TESTS, n), 'utf8');
    total += [...src.matchAll(/^test\(/gm)].length;
  }
  assert.ok(total >= 60, `tests/host 用例总数应不低于重命名前，实得 ${total}`);
});

test('TK-163: README 登记数字段宽度口径与手动探针命名规则', () => {
  const readme = fs.readFileSync(path.join(ROOT, 'tests/README.md'), 'utf8');
  assert.match(readme, /不强制补零/, '应登记数字段不强制补零的口径');
  assert.match(readme, /探针/, '应登记手动探针命名规则');
  assert.match(readme, /tk\*/, '应说明 tk* glob 覆盖口径');
});

test('TK-163: host 日志前缀统一为 [mlp:host]', () => {
  const lines = [];
  const original = console.error;
  console.error = (...args) => lines.push(args);
  try {
    createHostLogger().error('boom', { kind: 'wrongbook' });
  } finally {
    console.error = original;
  }
  assert.equal(lines.length, 1);
  assert.equal(lines[0][0], '[mlp:host]', '默认 sink 前缀应为 [mlp:host]');
});

test('TK-163: 数据文件损坏/不可读文案称「数据文件」，不再误称配置文件', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mlp-tk163-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'out', 'data'), { recursive: true });
  fs.mkdirSync(path.join(root, 'src', 'content'), { recursive: true });
  fs.mkdirSync(path.join(root, 'data', 'sidecar'), { recursive: true });
  const store = new Store({ projectDir: root, outDir: 'out', contentDir: 'src/content', sidecarDir: 'data/sidecar' });
  const manifest = path.join(root, 'out', 'data', 'manifest-l1.json');
  fs.writeFileSync(manifest, '{oops', 'utf8');
  assert.throws(
    () => store.readManifest('l1'),
    (err) => {
      assert.equal(err.code, 'store/config-corrupt');
      assert.match(err.message, /数据文件/, '构建产物应称数据文件');
      assert.doesNotMatch(err.message, /配置文件/);
      assert.match(err.message, /检查|重试|备份|权限/, '下一步指引保持');
      return true;
    },
  );
});

test('TK-163: classifyReadError 按文件类型分流措辞（schema 配置仍称配置文件）', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src/plugin/math-lecture/lib/store.mjs'), 'utf8');
  assert.match(src, /schema/, '应按 schema 路径区分配置文件');
  assert.match(src, /数据文件/, '数据文件措辞应在位');
  assert.match(src, /配置文件/, '配置文件措辞应保留给 schema 一类');
});

test('TK-163: recognition 软错误字段口径在源码注明', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src/shared/recognition.mjs'), 'utf8');
  assert.match(src, /软错误/, '应注明 report.error 为软错误字段');
  assert.match(src, /directory-not-found/, '软错误取值应在位');
  assert.match(src, /unreadable/, '软错误取值应在位');
});
