/* 覆盖 TK-43 / TK-4：非法 Config 兜底与明确报错。
 * 发现: D11-#2（Config zod 声明后从未 parse，projectDir 无兜底）。
 * 核验卡: REVIEW-VERIFY TK-43（复现测试）/ TK-4（修复验收）。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Config, parseConfig } from '../../src/plugin/math-lecture/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');

test('缺 projectDir 走 schema 默认兜底，不抛错', () => {
  const cfg = parseConfig({});
  const defaults = Config.safeParse({}).data;
  assert.equal(cfg.projectDir, defaults.projectDir);
  assert.equal(typeof cfg.projectDir, 'string');
  assert.ok(cfg.projectDir.length > 0);
});

test('projectDir 非法类型拒绝，错误码明确、不含原始堆栈', () => {
  assert.throws(
    () => parseConfig({ projectDir: 123 }),
    (err) => {
      assert.equal(err.code, 'math-lecture/config-invalid');
      assert.match(err.message, /projectDir|configuration/i);
      assert.doesNotMatch(err.message, /at\s+\w+\s+\(/);
      return true;
    },
  );
});

test('空白 projectDir 拒绝并提示', () => {
  assert.throws(
    () => parseConfig({ projectDir: '   ' }),
    (err) => err.code === 'math-lecture/config-invalid',
  );
});

test('合法配置原样通过，行为不变', () => {
  const cfg = parseConfig({ projectDir: ROOT });
  assert.equal(cfg.projectDir, ROOT);
});

/* ── TK-20（D11-#2 / be-perf-08 复现）：配置跨平台 fail-open ──────────────────
 * 核验卡: REVIEW-VERIFY TK-20。前置修复 TK-21（projectDir 按 import.meta.url 推导 + 存在性早失败）。
 * 缺陷: zod 默认 projectDir 硬编码 'D:\work\math-lecture-panel'；parseConfig 只校验非空串，
 *       不校验目录存在性。POSIX 下该默认值是相对路径且不存在，目录缺失/搬盘后宿主正常启动但书目为空，
 *       无任何「配置指向不存在目录」提示（fail-open）。 */

test('TK-20: projectDir 指向不存在目录应抛 config-invalid 并附指引（当前红）', () => {
  const missing = path.join(os.tmpdir(), 'mlp-tk20-no-such-project-dir');
  fs.rmSync(missing, { recursive: true, force: true });
  assert.throws(
    () => parseConfig({ projectDir: missing }),
    (err) => {
      assert.equal(err.code, 'math-lecture/config-invalid');
      assert.match(err.message, /projectDir/i, '错误消息须附 projectDir 指引');
      return true;
    },
  );
});

test('TK-20: projectDir 默认值不得为硬编码跨平台绝对路径字面量（POSIX fail-open 根因，当前红）', () => {
  /* 跨平台回归守卫：默认值若为硬编码绝对路径字面量，在 POSIX 语义下会退化为不存在的相对路径。
   * 正确行为是按 import.meta.url 推导（平台自适应），源码中不得出现盘符/POSIX 根开头的字面量默认值。
   * 该断言在 Windows 与 POSIX 上修复后均绿；纯 POSIX 运行时断言只能在 POSIX runner 上成立，
   * 故此处以源码机制守卫兜住根因，动态 POSIX 语义仅作佐证记录。 */
  const hostIndex = path.join(ROOT, 'src/plugin/math-lecture/index.js');
  const src = fs.readFileSync(hostIndex, 'utf8');
  const line = src.split('\n').find((l) => /projectDir:\s*z\.string\(\)/.test(l));
  assert.ok(line, 'host/index.js 应含 projectDir zod 声明');
  const lit = line.match(/\.default\(\s*(['"])([\s\S]*?)\1\s*\)/);
  if (lit) {
    const v = lit[2];
    const hardcodedAbs = /^[A-Za-z]:[\\/]/.test(v) || /^\//.test(v);
    assert.equal(
      hardcodedAbs,
      false,
      'projectDir 默认值不得是硬编码绝对路径字面量（POSIX 下解析为不存在相对路径，须按 import.meta.url 推导）',
    );
  }
  const d = Config.safeParse({}).data.projectDir;
  const posixAbs = path.posix.isAbsolute(d);
  const posixResolvedExists = fs.existsSync(path.posix.resolve(d));
  console.log(
    `[TK-20] 默认 projectDir=${JSON.stringify(d)} posix.isAbsolute=${posixAbs} posix.resolve存在=${posixResolvedExists}`,
  );
  assert.equal(typeof d, 'string');
});
