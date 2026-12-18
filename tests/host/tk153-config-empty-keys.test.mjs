/* 覆盖 TK-153（D7-#28）：Config 五键空值统一早失败 + 目录键默认值单源。
 * 核验卡: REVIEW-VERIFY TK-153。锚点: host/index.js::parseConfig / Config、lib/store.mjs::Store。
 * 缺陷: parseConfig 只拒 projectDir 空白，outDir/contentDir/sidecarDir/lectureSourceDir 空串静默放行；
 *       Store 构造期另有 `config.outDir || 'out'` 一类兜底，默认值两处各写一份。
 * 口径: 显式空串/纯空白一律 math-lecture/config-invalid；缺省仍走 zod 默认（TK-21/D13 保留
 *       lectureSourceDir 默认空串 + 识别报告 directory-not-found 的软错误路径）。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Config, parseConfig } from '../../src/plugin/math-lecture/index.js';
import { Store } from '../../src/plugin/math-lecture/lib/store.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const KEYS = ['projectDir', 'lectureSourceDir', 'outDir', 'contentDir', 'sidecarDir'];

test('TK-153: 五键显式空串一律 config-invalid 早失败', () => {
  for (const key of KEYS) {
    assert.throws(
      () => parseConfig({ projectDir: ROOT, [key]: '' }),
      (err) => {
        assert.equal(err.code, 'math-lecture/config-invalid', `${key} 空串应落 config-invalid`);
        assert.match(err.message, new RegExp(key), `${key} 错误消息应指明键名`);
        return true;
      },
      `${key} 空串应被拒绝`,
    );
  }
});

test('TK-153: 五键纯空白串一律 config-invalid 早失败', () => {
  for (const key of KEYS) {
    assert.throws(
      () => parseConfig({ projectDir: ROOT, [key]: '   ' }),
      (err) => err.code === 'math-lecture/config-invalid',
      `${key} 空白串应被拒绝`,
    );
  }
});

test('TK-153: 缺省配置仍走 zod 默认，五键默认值齐全（TK-21/D13 口径不变）', () => {
  const cfg = parseConfig({});
  const defaults = Config.safeParse({}).data;
  for (const key of KEYS) {
    assert.equal(typeof cfg[key], 'string', `${key} 默认值应为字符串`);
    assert.equal(cfg[key], defaults[key], `${key} 应取 zod 默认值`);
  }
  assert.equal(cfg.lectureSourceDir, '', 'lectureSourceDir 默认留空（TK-21），识别侧报 directory-not-found');
  assert.equal(cfg.outDir, 'out');
  assert.equal(cfg.contentDir, 'src/content');
  assert.equal(cfg.sidecarDir, 'data/sidecar');
});

test('TK-153: 目录键默认值只留 zod 一处，Store 构造期不再另写兜底', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src/plugin/math-lecture/lib/store.mjs'), 'utf8');
  for (const [key, lit] of [
    ['outDir', 'out'],
    ['contentDir', 'src/content'],
    ['sidecarDir', 'data/sidecar'],
  ]) {
    const re = new RegExp(`config\\.${key}\\s*\\|\\|\\s*['"]`);
    assert.equal(re.test(src), false, `store.mjs 不得再写 config.${key} || '${lit}' 兜底（默认值单源在 zod）`);
  }
});

test('TK-153: Store 目录解析取配置值，自定义目录不被默认值覆盖', () => {
  const store = new Store({
    projectDir: ROOT,
    outDir: 'custom-out',
    contentDir: 'custom-content',
    sidecarDir: 'custom-sidecar',
  });
  assert.equal(store.outDir, path.resolve(ROOT, 'custom-out'));
  assert.equal(store.contentDir, path.resolve(ROOT, 'custom-content'));
  assert.equal(store.sidecarDir, path.resolve(ROOT, 'custom-sidecar'));
});
