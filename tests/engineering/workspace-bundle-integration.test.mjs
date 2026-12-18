/* 多工作区集成（docs/workspaces-design.md §1 / §2 / §4 / §6.3）：
 * 以「已执行 bundle:sync 的发布包产物」为被测对象，核对
 *   1) 包内 out/default 是自包含标准工作区（不再有旧平铺根 HTML / out/data）；
 *   2) 新包 Host 的发现层 + Store 能直接读真实发布产物（outDir=out/default、内容来自工作区副本）；
 *   3) 把同一批真实产物摆成旧 npm 包的平铺布局（out/data/manifest.json + out/<outputFile>）时，
 *      合成 legacy default、基础五键原样、全文经只读回退可读。
 * 只读发布包；临时项目与 sidecar 目录都在 os.tmpdir()，用完清理。真实 client.js 与源片同步由
 * tests/client/client-fixture.mjs（每次装载都比对重建结果）与 npm run merge:check 覆盖。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  discoverWorkspaces,
  effectiveConfigFor,
  WORKSPACE_META_FILE,
} from '../../src/plugin/math-lecture/lib/workspaces.mjs';
import { Store } from '../../src/plugin/math-lecture/lib/store.mjs';
import { LectureFileCache, readLectureDocument } from '../../src/plugin/math-lecture/index.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PKG = path.join(ROOT, 'src', 'plugin', 'math-lecture');
const OUT = path.join(PKG, 'out');
const WS = path.join(OUT, 'default');

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

test('发布包 out/default 是自包含标准布局：15 讲正文/清单/内容副本齐全，旧平铺根已清零', () => {
  const top = fs.readdirSync(OUT);
  assert.deepEqual(top, ['default'], '发布产物 out 只含受管 default（无旧平铺 HTML / out/data）');
  assert.equal(fs.existsSync(path.join(OUT, 'data')), false, '旧 out/data 不再存在');
  assert.equal(
    top.some((name) => name.endsWith('.html')),
    false,
    '旧 out/<文件>.html 平铺产物不再存在',
  );

  const meta = readJson(path.join(WS, WORKSPACE_META_FILE));
  assert.equal(meta.schemaVersion, '1.0.0');
  assert.equal(meta.id, 'default');
  assert.equal(meta.name, '高数讲义');
  assert.equal(meta.generator, 'math-lecture-panel/workspace-builder');
  assert.equal(meta.sourceDir, null, '--content 构建的工作区不记录原始 HTML 目录');
  assert.equal(typeof meta.createdAt, 'string');
  assert.equal(typeof meta.updatedAt, 'string');
  assert.deepEqual(
    meta.lectureKeys,
    Array.from({ length: 15 }, (_, i) => 'l' + (i + 1)),
  );

  const index = readJson(path.join(WS, 'data', 'manifest.json'));
  assert.equal(index.lectures.length, 15);
  assert.deepEqual(
    index.lectures.map((entry) => entry.key).sort((a, b) => Number(a.slice(1)) - Number(b.slice(1))),
    meta.lectureKeys,
  );
  for (const entry of index.lectures) {
    const { key, outputFile } = entry;
    assert.equal(typeof outputFile, 'string');
    assert.equal(outputFile, path.basename(outputFile), `${key} outputFile 是纯文件名`);
    assert.equal(/[\\/]/.test(outputFile), false);
    const htmlPath = path.join(WS, 'lectures', outputFile);
    const flatPath = path.join(WS, outputFile);
    assert.ok(fs.existsSync(htmlPath) && fs.statSync(htmlPath).size > 0, `标准取件路径存在：lectures/${outputFile}`);
    assert.equal(fs.existsSync(flatPath), false, `旧平铺副本不应残留：${outputFile}`);
    assert.ok(fs.existsSync(path.join(WS, 'data', `manifest-${key}.json`)), `单讲清单存在：manifest-${key}.json`);
    assert.ok(
      fs.existsSync(path.join(WS, 'data', `missing-figures-${key}.json`)),
      `单讲缺图清单存在：missing-figures-${key}.json`,
    );
    assert.deepEqual(
      fs.readFileSync(path.join(WS, 'content', key, 'content.json')),
      fs.readFileSync(path.join(PKG, 'content', key, 'content.json')),
      `${key} 内容已复制进工作区且与包内 content 逐字节一致`,
    );
  }
  assert.equal(fs.readdirSync(path.join(WS, 'content')).length, 15, '工作区 content 恰含 15 讲');
  assert.equal(fs.readdirSync(path.join(WS, 'lectures')).length, 15, '工作区 lectures 恰含 15 份正文');
});

test('真实发布产物可被 Host 发现并读取：受管 default、outDir=out/default、内容取工作区副本、sidecar 沿用 base', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mlp-ws-bundle-read-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  /* sidecar 指到临时目录：本测试只读发布包，不在仓库 data/ 或包内写任何东西。 */
  const base = {
    projectDir: PKG,
    lectureSourceDir: '',
    outDir: 'out',
    contentDir: 'content',
    sidecarDir: path.join(tmp, 'sidecar'),
  };
  const discovery = discoverWorkspaces(base);
  assert.deepEqual(
    discovery.workspaces.map((ws) => [ws.id, ws.legacy, ws.built, ws.lectureCount]),
    [['default', false, true, 15]],
  );
  assert.equal(discovery.activeId, 'default');
  const descriptor = discovery.workspaces[0];
  assert.equal(path.resolve(descriptor.dir), path.resolve(WS));

  const cfg = effectiveConfigFor(descriptor, base);
  assert.equal(cfg.projectDir, PKG);
  assert.equal(cfg.outDir, path.join('out', 'default'));
  assert.equal(cfg.contentDir, path.join('out', 'default', 'content'));
  assert.equal(cfg.sidecarDir, base.sidecarDir, '受管 default 沿用 base sidecarDir（旧学习数据无需迁移）');
  assert.equal(cfg.lectureSourceDir, '', 'sourceDir 为 null 时识别目录回落 base');

  const store = new Store(cfg);
  const index = store.readIndex();
  assert.equal(index.lectures.length, 15);
  const content = store.readContent('l1');
  assert.ok(content && Array.isArray(content.blocks) && content.blocks.length > 0, '从 out/default/content 读到块内容');
  const cache = new LectureFileCache();
  const first = index.lectures[0];
  const doc = readLectureDocument(store, first.key, cache);
  assert.equal(doc.outputFile, first.outputFile);
  assert.equal(doc.html, fs.readFileSync(path.join(WS, 'lectures', first.outputFile), 'utf8'), '取到的是真实构建产物');
  assert.ok(doc.html.length > 1000);
  const again = readLectureDocument(store, first.key, cache);
  assert.equal(again.html, doc.html, '第二次命中缓存仍返回同一正文');
  assert.equal(cache.map.has(first.key), true);
  assert.equal(fs.existsSync(path.join(tmp, 'sidecar')), false, '只读发现与取件不创建 sidecar 目录/活动指针');
});

test('旧 npm 包平铺布局兼容（真实产物副本）：合成 legacy default、基础五键原样、标准路径优先且回退可读', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mlp-ws-legacy-flat-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  /* 复刻旧包：out/data/* + out/<outputFile> 平铺，没有 out/default/workspace.json。 */
  const legacyOut = path.join(tmp, 'out');
  fs.cpSync(path.join(WS, 'data'), path.join(legacyOut, 'data'), { recursive: true });
  fs.mkdirSync(legacyOut, { recursive: true });
  const index = readJson(path.join(WS, 'data', 'manifest.json'));
  for (const entry of index.lectures) {
    fs.copyFileSync(path.join(WS, 'lectures', entry.outputFile), path.join(legacyOut, entry.outputFile));
  }
  const base = {
    projectDir: tmp,
    lectureSourceDir: '',
    outDir: 'out',
    contentDir: 'src/content',
    sidecarDir: path.join('data', 'sidecar'),
  };
  const discovery = discoverWorkspaces(base);
  assert.deepEqual(
    discovery.workspaces.map((ws) => [ws.id, ws.name, ws.legacy, ws.built, ws.lectureCount]),
    [['default', '默认工作区', true, true, 15]],
    '旧平铺根合成 legacy default',
  );
  assert.equal(discovery.activeId, 'default');
  const legacy = discovery.workspaces[0];
  assert.equal(path.resolve(legacy.dir), path.resolve(legacyOut));
  assert.deepEqual(effectiveConfigFor(legacy, base), base, 'legacy default 有效配置即基础五键');

  const store = new Store(base);
  const cache = new LectureFileCache();
  for (const key of ['l1', 'l15']) {
    const entry = store.readIndex().lectures.find((lecture) => lecture.key === key);
    const expected = fs.readFileSync(path.join(WS, 'lectures', entry.outputFile), 'utf8');
    const read = readLectureDocument(store, key, cache);
    assert.equal(read.outputFile, entry.outputFile);
    assert.equal(read.html, expected, `${key} 经旧平铺回退读到同一份真实正文`);
  }
  /* 同一 store 内把标准路径补齐：标准优先于仍存在的平铺文件。 */
  const first = store.readIndex().lectures[0];
  fs.mkdirSync(path.join(legacyOut, 'lectures'), { recursive: true });
  fs.writeFileSync(path.join(legacyOut, 'lectures', first.outputFile), 'STANDARD-PREFERRED', 'utf8');
  assert.equal(
    readLectureDocument(store, first.key, new LectureFileCache()).html,
    'STANDARD-PREFERRED',
    '标准 lectures/ 路径优先于仍残留的旧平铺文件',
  );
});
