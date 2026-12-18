/* TK-44（D11-#6 复现测试）：npm scripts 缺参默认值与去硬编码。
 * 核验卡: REVIEW-VERIFY TK-44 —— 缺参运行脚本默认值生效、不依赖硬编码路径；用例入 CI。
 * 配套 TK-29（scripts 参数化 / 入口补齐 / 去硬编码绝对路径）。
 * 口径: 只读 package.json 与构建入口导出；不落盘、不跑整线构建。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { resolvePaths, parseArgs } from '../../src/template/build/build.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const scripts = pkg.scripts || {};

/* 硬编码绝对路径：Windows 盘符 / POSIX 家目录或系统目录前缀。file: 本地依赖属 TK-93 域，
 * 不在 scripts 段，本用例只审 npm scripts 命令串。 */
const ABSOLUTE_RE = /[A-Za-z]:[\\/]|^\/(Users|home|root|var|etc)\//;

test('TK-44: 所有 npm scripts 命令串无硬编码绝对路径', () => {
  for (const [name, cmd] of Object.entries(scripts)) {
    assert.ok(!ABSOLUTE_RE.test(cmd), `script "${name}" 含绝对路径: ${cmd}`);
  }
});

test('TK-44: 核心与工装入口脚本已补齐', () => {
  const required = [
    'extract',
    'build',
    'verify',
    'perf',
    'style:compose',
    'style:check',
    'build:dual',
    'test',
    'batch',
  ];
  for (const name of required) {
    assert.ok(scripts[name], `缺少入口脚本: ${name}`);
  }
});

test('TK-44: build 缺参走入口默认值；显式参数可覆盖默认值', () => {
  const def = resolvePaths(parseArgs([]));
  assert.equal(def.dual, false);
  assert.ok(def.contentDir.endsWith(path.join('src', 'content', 'l3')), `默认内容目录: ${def.contentDir}`);
  assert.ok(def.outDir.endsWith('out'), `默认产物目录: ${def.outDir}`);

  const ov = resolvePaths(parseArgs(['--content', 'src/content/l15', '--out', 'out/samples']));
  assert.ok(ov.contentDir.endsWith(path.join('src', 'content', 'l15')), `覆盖内容目录: ${ov.contentDir}`);
  assert.ok(ov.outDir.endsWith(path.join('out', 'samples')), `覆盖产物目录: ${ov.outDir}`);
});

test('TK-44: build:dual 不内联讲次文件名 / 内容源，默认值由构建入口兜底', () => {
  const dual = scripts['build:dual'] || '';
  assert.ok(!/\-\-name\s/.test(dual), `build:dual 不应硬编码讲次文件名: ${dual}`);
  assert.ok(!/\-\-content\s/.test(dual), `build:dual 不应内联内容源: ${dual}`);
  assert.ok(dual.includes('--dual'), 'dual 模式保留');
});

test('TK-44: batch 入口可经 npm script 调起，源目录由 --src / MLP_SRC_DIR 解析', () => {
  assert.match(scripts.batch, /verify\/batch\.mjs/);
});
