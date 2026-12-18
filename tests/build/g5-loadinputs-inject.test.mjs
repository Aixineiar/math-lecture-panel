/* 阶段3 W5-G5（主题单源与嵌入态）TK-60 / TK-110 构建期注入门禁：build.mjs loadInputs。
 * 覆盖发现 D2-#5 / T-Plugin-#5；核验卡 REVIEW-VERIFY TK-60 / TK-110。
 *
 * loadInputs 把 reading-core 的逐字镜像替换成 shared 单源（ROOT_THEME_WRITER），并按实际内联的
 * CSS 提取宿主令牌清单注入（TK-110）。汇总文档直读 raw reading-core 不经此路，镜像由 tests/styles 锁。
 * 夹具用系统临时目录放最小 content.json，风格资产读真实源（只读），不写真实 out/、不读 data/。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadInputs } from '../../src/template/build/build.mjs';
import { ROOT_THEME_WRITER } from '../../src/shared/constants.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const STYLES = path.join(ROOT, 'src/template/styles');

function minimalInputs(t, opts = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mlp-g5-loadinputs-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  fs.writeFileSync(path.join(tmp, 'content.json'), JSON.stringify({ blocks: [] }));
  return loadInputs({
    contentDir: tmp,
    styleDir: opts.styleDir || path.join(STYLES, 'lecture-paper'),
    outDir: tmp,
    manifestDir: tmp,
    dual: !!opts.dual,
  });
}

test('TK-60：loadInputs 把 reading-core 明暗写入注入为 ROOT_THEME_WRITER 单源', (t) => {
  const { readingCore } = minimalInputs(t);
  assert.ok(
    readingCore.includes('/*__MLP_ROOT_THEME_WRITER__*/' + ROOT_THEME_WRITER + ';'),
    'loadInputs 输出须含构建期注入的共享写入器（marker + 常量）',
  );
  const idx = readingCore.indexOf('function(r,d){r.setAttribute("data-mlp-theme"');
  assert.ok(idx >= 0, '注入后仍是一份紧凑写入函数');
  assert.equal(readingCore.slice(idx, readingCore.indexOf('}}', idx) + 2), ROOT_THEME_WRITER);
});

test('TK-110：loadInputs 按内联 CSS 提取 --dsw-alias-* 清单注入 reading-core', (t) => {
  const { readingCore, styleCss } = minimalInputs(t, { styleDir: path.join(STYLES, 'host') });
  const expected = [...new Set([...styleCss.matchAll(/var\(\s*(--dsw-alias-[a-z0-9-]+)/gi)].map((m) => m[1]))].sort();
  assert.ok(expected.length >= 20, 'host 包内联 CSS 应引用至少 20 个宿主调色板令牌');
  const m = readingCore.match(/\/\*__MLP_HOST_TOKENS__\*\/(\[[^\]]*\])/);
  assert.ok(m, 'loadInputs 输出保留 HOST_TOKENS 注入占位');
  const injected = JSON.parse(m[1]);
  assert.deepEqual(injected, expected, '注入清单须等于实际内联 CSS 的 alias 引用集（精确集）');
});

test('TK-110：讲义纸风单包零 alias 引用，注入空清单（纸风自包含，不跟随宿主）', (t) => {
  const { readingCore } = minimalInputs(t, { styleDir: path.join(STYLES, 'lecture-paper') });
  const injected = JSON.parse(readingCore.match(/\/\*__MLP_HOST_TOKENS__\*\/(\[[^\]]*\])/)[1]);
  assert.deepEqual(injected, [], 'lecture-paper 不引用宿主 alias 令牌，注入空集');
});

test('TK-110：dual 构建注入两包并集令牌（汇总同口径）', (t) => {
  const { readingCore, styleCss } = minimalInputs(t, { dual: true, styleDir: path.join(STYLES, 'lecture-paper') });
  const expected = [...new Set([...styleCss.matchAll(/var\(\s*(--dsw-alias-[a-z0-9-]+)/gi)].map((m) => m[1]))].sort();
  const injected = JSON.parse(readingCore.match(/\/\*__MLP_HOST_TOKENS__\*\/(\[[^\]]*\])/)[1]);
  assert.deepEqual(injected, expected, 'dual.css 内联时注入两包并集');
});
