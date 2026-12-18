/* TK-34（复现测试）→ TK-3 [D8-#1] readManifest 路径白名单与基目录校验。
 * 核验卡 REVIEW-VERIFY TK-34 / TK-3：`..`/绝对路径/符号链接越界入参被拒；合法相对路径正常读取；
 * 读取结果不越出 data 基目录。夹具全部落在 tests/.tmp/tk034/，不碰真实 data/。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeFixtureDir, makeStore, writeJson, fixtureRoot, uniqueFixtureName } from './store-fixture.mjs';

const TK = uniqueFixtureName('tk034');

test('TK-34: `..` 目录穿越入参被拒绝（manifest/content 两路）', () => {
  const root = makeFixtureDir(TK);
  const store = makeStore(root);
  /* 反斜杠只在 Windows 是路径分隔符；POSIX 下它是合法文件名字符，不能当穿越，也不应要求被拒。 */
  const traversals = ['../escape', '../../etc/passwd', 'l1/../../escape'];
  if (process.platform === 'win32') traversals.push('..\\escape');
  for (const rel of traversals) {
    assert.throws(
      () => store.readManifest(rel),
      (err) => {
        assert.equal(err.code, 'store/invalid-path', `manifest 入参 ${rel} 应判 invalid-path，实得 ${err.code}`);
        return true;
      },
      `readManifest(${rel}) 应拒绝目录穿越`,
    );
    assert.throws(
      () => store.readContent(rel),
      (err) => {
        assert.equal(err.code, 'store/invalid-path');
        return true;
      },
      `readContent(${rel}) 应拒绝目录穿越`,
    );
  }
  if (process.platform !== 'win32') {
    /* 安全断言不放宽：POSIX 下反斜杠文件名仍必须被解析在 data 基目录内，不能越出。 */
    const dataDir = path.join(root, 'out', 'data');
    const resolved = path.resolve(dataDir, '..\\escape');
    assert.ok(resolved.startsWith(dataDir + path.sep), 'POSIX 下反斜杠只是普通文件名，不得被当成分隔符越出基目录');
    assert.equal(store.readManifest('..\\escape'), null);
  }
});

test('TK-34: 绝对路径入参被拒绝', () => {
  const root = makeFixtureDir(TK);
  const store = makeStore(root);
  /* 绝对路径必须按当前平台语义构造：Windows 的 D:/C: 路径在 POSIX 只是普通相对文件名。 */
  const absolutes =
    process.platform === 'win32'
      ? ['/etc/passwd', 'D:\\Windows\\win.ini', 'C:/work/secret']
      : ['/etc/passwd', '/Windows/win.ini', '/work/secret'];
  for (const rel of absolutes) {
    assert.throws(
      () => store.readManifest(rel),
      (err) => {
        assert.equal(err.code, 'store/invalid-path');
        return true;
      },
      `readManifest(${rel}) 应拒绝绝对路径`,
    );
  }
});

test('TK-34: 符号链接越界指向基目录之外时被拒绝', () => {
  const root = makeFixtureDir(TK);
  const dataDir = path.join(root, 'out', 'data');
  const outside = path.join(fixtureRoot(TK), 'outside');
  fs.mkdirSync(outside, { recursive: true });
  fs.writeFileSync(path.join(outside, 'secret.json'), '{"leak":true}', 'utf8');
  const link = path.join(dataDir, 'link-outside');
  let linked = false;
  let linkErr = null;
  // Windows 上普通 symlink 需开发者模式/权限；junction 无需特权，优先尝试。
  for (const type of ['junction', 'dir']) {
    try {
      fs.symlinkSync(outside, link, type);
      linked = true;
      break;
    } catch (err) {
      linkErr = err;
    }
  }
  if (!linked) {
    // 无法建链接：跳过本用例，不留假绿。
    test.skip?.(`symlink/junction 不可创建（${linkErr && linkErr.code}），跳过符号链接越界断言`);
    return;
  }
  const store = makeStore(root);
  assert.throws(
    () => store.readManifest('link-outside'),
    (err) => {
      assert.equal(err.code, 'store/invalid-path');
      return true;
    },
    '指向基目录之外的符号链接应被拒绝',
  );
});

test('TK-34: 合法相对标识正常读取，结果不越出基目录', () => {
  const root = makeFixtureDir(TK);
  const store = makeStore(root);
  writeJson(path.join(root, 'out', 'data', 'manifest-l1.json'), { lecture: { key: 'l1' }, blocks: [] });
  writeJson(path.join(root, 'src', 'content', 'l1', 'content.json'), { blocks: [{ id: 'l1-s0' }] });

  const manifest = store.readManifest('l1');
  assert.deepEqual(manifest.blocks, []);
  const content = store.readContent('l1');
  assert.equal(content.blocks[0].id, 'l1-s0');

  // 不存在的合法 key 仍返回 null（既有契约 F-SVC-14/15 不变）。
  assert.equal(store.readManifest('l999'), null);
  assert.equal(store.readContent('l999'), null);
});
