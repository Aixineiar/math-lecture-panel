/* TK-83（D8-#3，be-func-04）：resolveInside 校验最终读取路径 + 逐分量 realpath。
 * 核验卡 REVIEW-VERIFY TK-83：叶子符号链接绕过被拦；Windows 文件链接需特权，
 * 权限不足时降级 junction 用例（tk034 先例：无法建链接则 skip，不留假绿）。
 * 夹具落在 tests/.tmp/g11-tk83/，不碰真实 data/。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeFixtureDir, makeStore, writeJson, fixtureRoot, uniqueFixtureName } from './store-fixture.mjs';

const TK = uniqueFixtureName('tk83');

function tryLink(target, link, type) {
  try {
    fs.symlinkSync(target, link, type);
    return true;
  } catch {
    return false;
  }
}

function makeOutside() {
  const outside = path.join(fixtureRoot(TK), 'outside');
  fs.mkdirSync(outside, { recursive: true });
  return outside;
}

test('TK-83: manifest 叶子文件符号链接越界被拦（最终读取路径守卫）', (t) => {
  const root = makeFixtureDir(TK);
  const outside = makeOutside();
  writeJson(path.join(outside, 'secret.json'), { leak: true, blocks: [] });
  const link = path.join(root, 'out', 'data', 'manifest-l1.json');
  if (!tryLink(path.join(outside, 'secret.json'), link, 'file')) {
    t.skip('文件符号链接需开发者模式/特权，降级由 junction 用例覆盖');
    return;
  }
  const store = makeStore(root);
  assert.throws(
    () => store.readManifest('l1'),
    (err) => {
      assert.equal(err.code, 'store/invalid-path');
      return true;
    },
    'manifest-l1.json 叶子链接指向基目录外应被拒',
  );
});

test('TK-83: content 叶子文件符号链接越界被拦（key 目录真实也拦）', (t) => {
  const root = makeFixtureDir(TK);
  const outside = makeOutside();
  writeJson(path.join(outside, 'secret.json'), { leak: true, blocks: [] });
  const l1 = path.join(root, 'src', 'content', 'l1');
  fs.mkdirSync(l1, { recursive: true });
  const link = path.join(l1, 'content.json');
  if (!tryLink(path.join(outside, 'secret.json'), link, 'file')) {
    t.skip('文件符号链接需开发者模式/特权，降级由 junction 用例覆盖');
    return;
  }
  const store = makeStore(root);
  assert.throws(
    () => store.readContent('l1'),
    (err) => {
      assert.equal(err.code, 'store/invalid-path');
      return true;
    },
    'content.json 叶子链接指向基目录外应被拒',
  );
});

test('TK-83: 中间分量 junction 越界被拦（不存在叶子走祖先 realpath 检查）', (t) => {
  const root = makeFixtureDir(TK);
  const outside = makeOutside();
  /* outside/sub.json 存在：旧守卫只查 dataDir/key 与叶子 lstat，中间分量 junction 穿透可读外部 JSON。 */
  writeJson(path.join(outside, 'sub.json'), { leak: true, blocks: [] });
  const link = path.join(root, 'out', 'data', 'manifest-nosuch');
  if (!tryLink(outside, link, 'junction')) {
    t.skip('junction 不可创建，跳过中间分量断言');
    return;
  }
  const store = makeStore(root);
  assert.throws(
    () => store.readManifest('nosuch/sub'),
    (err) => {
      assert.equal(err.code, 'store/invalid-path');
      return true;
    },
    'manifest-nosuch 分量 junction 指向基目录外应被拒',
  );
});

test('TK-83: key 层 junction 越界仍被拦（既有守卫不回归）', (t) => {
  const root = makeFixtureDir(TK);
  const outside = makeOutside();
  writeJson(path.join(outside, 'content.json'), { leak: true, blocks: [] });
  const link = path.join(root, 'src', 'content', 'l9');
  if (!tryLink(outside, link, 'junction')) {
    t.skip('junction 不可创建，跳过 key 层断言');
    return;
  }
  const store = makeStore(root);
  assert.throws(
    () => store.readContent('l9'),
    (err) => err.code === 'store/invalid-path',
  );
});

test('TK-83: 基目录内 junction 不被误拒（合法链接正常读取）', (t) => {
  const root = makeFixtureDir(TK);
  const real = path.join(root, 'src', 'content', 'real-l2');
  writeJson(path.join(real, 'content.json'), { blocks: [{ id: 'l2-s0' }] });
  const link = path.join(root, 'src', 'content', 'l2');
  if (!tryLink(real, link, 'junction')) {
    t.skip('junction 不可创建，跳过基目录内链接断言');
    return;
  }
  const store = makeStore(root);
  const content = store.readContent('l2');
  assert.equal(content.blocks[0].id, 'l2-s0', '指向基目录内的 junction 应正常读取');
});

test('TK-83: 基目录内文件符号链接不被误拒', (t) => {
  const root = makeFixtureDir(TK);
  const dataDir = path.join(root, 'out', 'data');
  writeJson(path.join(dataDir, 'real-manifest.json'), { blocks: [{ id: 'l3-b1' }] });
  const link = path.join(dataDir, 'manifest-l3.json');
  if (!tryLink(path.join(dataDir, 'real-manifest.json'), link, 'file')) {
    t.skip('文件符号链接需开发者模式/特权，跳过基目录内链接断言');
    return;
  }
  const store = makeStore(root);
  const manifest = store.readManifest('l3');
  assert.equal(manifest.blocks[0].id, 'l3-b1', '指向基目录内的文件链接应正常读取');
});

test('TK-83: 合法读取与不存在 key 返回 null（契约回归）', () => {
  const root = makeFixtureDir(TK);
  const store = makeStore(root);
  writeJson(path.join(root, 'out', 'data', 'manifest-l1.json'), { blocks: [] });
  writeJson(path.join(root, 'src', 'content', 'l1', 'content.json'), { blocks: [{ id: 'l1-s0' }] });
  assert.deepEqual(store.readManifest('l1').blocks, []);
  assert.equal(store.readContent('l1').blocks[0].id, 'l1-s0');
  assert.equal(store.readManifest('l999'), null);
  assert.equal(store.readContent('l999'), null);
});
