/* 覆盖 TK-84（D8-#4）：outputFile 路径守卫 + 索引条目 shape 校验。
 * 核验卡: REVIEW-VERIFY TK-84。锚点: host/index.js::readLectureDocument、lib/store.mjs::readIndex / resolveInside。
 * 缺陷: readLectureFile 直接 path.join(outDir,'lectures',entry.outputFile)，索引被写入
 *       '..\\..\\..\\secret.html' 一类值即按 utf8 读基目录外任意文件并整份返回面板。
 * 夹具: 系统临时目录，逐例自建自清；不读真实 out/、不写 data/。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../../src/plugin/math-lecture/lib/store.mjs';
import { readLectureDocument, LectureFileCache } from '../../src/plugin/math-lecture/index.js';

function makeProject(t, lectures) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mlp-tk84-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'out', 'data'), { recursive: true });
  fs.mkdirSync(path.join(root, 'out', 'lectures'), { recursive: true });
  fs.mkdirSync(path.join(root, 'src', 'content'), { recursive: true });
  fs.mkdirSync(path.join(root, 'data', 'sidecar'), { recursive: true });
  fs.writeFileSync(path.join(root, 'out', 'data', 'manifest.json'), JSON.stringify({ lectures, chapters: [] }), 'utf8');
  const store = new Store({ projectDir: root, outDir: 'out', contentDir: 'src/content', sidecarDir: 'data/sidecar' });
  return { root, store };
}

const OK_ENTRY = { number: 1, key: 'l1', title: '第一讲', chapterId: 'ch1', outputFile: 'l1.html' };

test('TK-84: 索引条目 key/outputFile 非字符串映射 missing-fields', (t) => {
  const bad = [
    { ...OK_ENTRY, outputFile: undefined },
    { ...OK_ENTRY, outputFile: 123 },
    { ...OK_ENTRY, key: undefined },
    { ...OK_ENTRY, key: 7 },
    null,
    'l1',
  ];
  for (const entry of bad) {
    const { store } = makeProject(t, [entry]);
    assert.throws(
      () => store.readIndex(),
      (err) => {
        assert.equal(err.code, 'store/missing-fields');
        assert.match(err.message, /lectures/, '消息应指明索引条目位置');
        return true;
      },
      `非法条目应被拒绝：${JSON.stringify(entry)}`,
    );
  }
});

test('TK-84: 索引条目 outputFile 含路径分隔符映射 invalid-path', (t) => {
  for (const outputFile of ['..\\..\\secret.html', '../../secret.html', 'sub/l1.html', 'sub\\l1.html']) {
    const { store } = makeProject(t, [{ ...OK_ENTRY, outputFile }]);
    assert.throws(
      () => store.readIndex(),
      (err) => err.code === 'store/invalid-path',
      `含分隔符的 outputFile 应被拒绝：${outputFile}`,
    );
  }
});

test('TK-84: 合法索引条目原样通过', (t) => {
  const { store } = makeProject(t, [OK_ENTRY]);
  const index = store.readIndex();
  assert.deepEqual(index.lectures, [OK_ENTRY]);
});

/* ── 取件侧最终路径守卫：索引条目 shape 之外的第二道闸（resolveInside 逐分量 realpath）。 ── */

test('TK-84: outputFile `..` 穿越被拦，基目录外文件不被读出', (t) => {
  const { root, store } = makeProject(t, [OK_ENTRY]);
  const secret = path.join(root, 'secret.html');
  fs.writeFileSync(secret, '<html>SECRET-OUTSIDE-BASE</html>', 'utf8');
  /* 绕过 readIndex 的 shape 校验，直接喂穿越值给取件函数，验证第二道闸独立成立。 */
  const raw = { lectures: [{ ...OK_ENTRY, outputFile: '../secret.html' }], chapters: [] };
  const patched = { outDir: store.outDir, readIndex: () => raw };
  assert.throws(
    () => readLectureDocument(patched, 'l1', new LectureFileCache()),
    (err) => {
      assert.equal(err.code, 'store/invalid-path');
      assert.doesNotMatch(err.message, /SECRET-OUTSIDE-BASE/);
      return true;
    },
  );
});

test('TK-84: outputFile 绝对路径被拦', (t) => {
  const { root, store } = makeProject(t, [OK_ENTRY]);
  const outside = path.join(root, 'outside.html');
  fs.writeFileSync(outside, '<html>OUTSIDE</html>', 'utf8');
  const raw = { lectures: [{ ...OK_ENTRY, outputFile: outside }], chapters: [] };
  assert.throws(
    () => readLectureDocument({ outDir: store.outDir, readIndex: () => raw }, 'l1', new LectureFileCache()),
    (err) => err.code === 'store/invalid-path',
  );
});

test('TK-84: 合法 outputFile 正常取件，缺产物落 not-found', (t) => {
  const { root, store } = makeProject(t, [OK_ENTRY]);
  assert.throws(
    () => readLectureDocument(store, 'l1', new LectureFileCache()),
    (err) => err.code === 'math-lecture/not-found',
    '产物缺失应落 not-found',
  );
  fs.writeFileSync(path.join(root, 'out', 'lectures', 'l1.html'), '<html>OK</html>', 'utf8');
  const out = readLectureDocument(store, 'l1', new LectureFileCache());
  assert.equal(out.key, 'l1');
  assert.equal(out.outputFile, 'l1.html');
  assert.equal(out.html, '<html>OK</html>');
});

test('TK-84: 讲次不在索引落 not-found', (t) => {
  const { store } = makeProject(t, [OK_ENTRY]);
  assert.throws(
    () => readLectureDocument(store, 'l9', new LectureFileCache()),
    (err) => err.code === 'math-lecture/not-found',
  );
});
