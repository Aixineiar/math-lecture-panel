/* TK-168-A1：client 源片清单、单闭包拼接与确定性构建门。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  CLIENT_DIR,
  PARTS_PATH,
  assembleClient,
  buildClient,
  validateClientParts,
} from '../../tools/dev/build-client.mjs';

const EXPECTED_PARTS = [
  'runtime/00-bootstrap.js',
  'contract/10-panel-contract.js',
  'core/20-reading-core.js',
  'style/30-panel-css.js',
  'transport/40-bridge-rpc.js',
  'reader/50-injection.js',
  'state/60-shared-hooks.js',
  'views/70-digest.js',
  'views/90-learning.js',
  'views/95-search-reader.js',
  'panel/100-reader-state.js',
  'panel/110-digest-state.js',
  'panel/120-learning-state.js',
  'panel/130-navigation-state.js',
  'panel/140-composition.js',
  /* TK-21（W7）：五个域壳与壳共用纯派生，插在测试接缝之前（接缝须留在构建序末尾） */
  'panel/141-panel-shell-shared.js',
  'panel/142-panel-shell-sidebar.js',
  'panel/143-panel-shell-toolbar.js',
  'panel/144-panel-shell-content.js',
  'panel/145-panel-shell-status-bar.js',
  'panel/146-panel-shell-modals.js',
  /* task-4（多工作区）：外层工作区壳（列表 / 切换 / 代际管理），插在测试接缝之前 */
  'panel/147-workspace-host.js',
  '150-apply-test-seam.js',
];

/* D140 F1：被测源片与构建目标＝新包（@aixineiar/math-lecture），旧 legacy 入口不再被测试驱动。 */
const NEW_SRC_ROOT = path.resolve(import.meta.dirname, '../../src/plugin/math-lecture/src');
const NEW_PARTS_PATH = path.resolve(import.meta.dirname, '../../src/plugin/math-lecture/client.parts.json');
const NEW_PKG = '@aixineiar/math-lecture';

function fixtureCopy() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tk168-client-'));
  fs.cpSync(NEW_SRC_ROOT, path.join(dir, 'src'), { recursive: true });
  fs.copyFileSync(NEW_PARTS_PATH, path.join(dir, 'client.parts.json'));
  return dir;
}

test('TK-168：显式清单按依赖序列出全部23个非空源片', () => {
  const result = validateClientParts({ sourceRoot: NEW_SRC_ROOT, manifestPath: NEW_PARTS_PATH });
  assert.deepEqual(result.parts, EXPECTED_PARTS);
  assert.equal(new Set(result.parts).size, 23);
  for (const rel of result.parts) {
    const text = fs.readFileSync(path.join(NEW_SRC_ROOT, rel), 'utf8');
    assert.ok(text.trim(), `空源片：${rel}`);
    assert.doesNotMatch(text, /^\s*(?:import|export)\s/m, `源片不得带运行时 import/export：${rel}`);
    assert.doesNotMatch(text, /window\.__ModuleLoader__\.load\s*\(/, `源片不得自带 loader：${rel}`);
  }
});

test('TK-168：拼接产物只有一个固定 loader 与 factory(require)', () => {
  const source = assembleClient({ sourceRoot: NEW_SRC_ROOT, manifestPath: NEW_PARTS_PATH });
  assert.equal((source.match(/window\.__ModuleLoader__\.load\s*\(/g) || []).length, 1);
  assert.equal((source.match(/\bfactory\(require\) \{/g) || []).length, 1);
  /* 新包包名在 buildClientSource 重命名阶段落 '@local/math-lecture'（D140 F1 被测对象口径）。 */
  assert.ok(source.includes("id: '@local/math-lecture-panel'"));
  assert.ok(source.trimEnd().endsWith('});'));
});

test('TK-168：清单缺件、额外源片、重复路径、空片和多 loader 都判红', (t) => {
  const cases = ['missing', 'extra', 'duplicate', 'empty', 'loader'];
  for (const kind of cases) {
    const dir = fixtureCopy();
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const manifestPath = path.join(dir, 'client.parts.json');
    const sourceRoot = path.join(dir, 'src');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    if (kind === 'missing') fs.rmSync(path.join(sourceRoot, manifest.parts[manifest.parts.length - 1]));
    if (kind === 'extra') fs.writeFileSync(path.join(sourceRoot, 'extra.js'), 'const extra = true;\n');
    if (kind === 'duplicate') manifest.parts.push(manifest.parts[0]);
    if (kind === 'empty') fs.writeFileSync(path.join(sourceRoot, manifest.parts[0]), '\n');
    if (kind === 'loader') {
      fs.appendFileSync(path.join(sourceRoot, manifest.parts[0]), '\nwindow.__ModuleLoader__.load({});\n');
    }
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
    assert.throws(
      () => validateClientParts({ sourceRoot, manifestPath }),
      new RegExp(
        kind === 'missing'
          ? 'missing'
          : kind === 'extra'
            ? 'unlisted'
            : kind === 'duplicate'
              ? 'duplicate'
              : kind === 'loader'
                ? 'multiple loader'
                : 'empty',
      ),
      `${kind} 必须失败`,
    );
  }
});

test('TK-168：同 HEAD 连续构建字节相同，产物通过 node --check', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tk168-build-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const first = path.join(dir, 'client-first.js');
  const second = path.join(dir, 'client-second.js');
  buildClient({ out: first, srcRoot: NEW_SRC_ROOT, pkg: NEW_PKG });
  buildClient({ out: second, srcRoot: NEW_SRC_ROOT, pkg: NEW_PKG });
  assert.deepEqual(fs.readFileSync(first), fs.readFileSync(second));
  const syntax = spawnSync(process.execPath, ['--check', first], { encoding: 'utf8' });
  assert.equal(syntax.status, 0, syntax.stderr);
});
