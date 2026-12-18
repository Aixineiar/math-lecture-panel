/* 多工作区构建器测试（docs/workspaces-design.md §2 / §6.3 第 8–11 项）。
 * 所有构建输出、content 输入与原始 HTML 源目录都在系统临时目录；不写真实 out/、
 * 不改 src/content、不碰包内 src/plugin/math-lecture/out。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { buildWorkspace, WORKSPACE_ID_RE } from '../../tools/dev/lib/workspace-build.mjs';
import { makeProjectCopy, cleanProjectCopy } from '../verify/project-copy-fixture.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');
const CLI = path.join(REPO_ROOT, 'tools', 'dev', 'build-workspace.mjs');
const ORIGINAL_L3 = path.join(
  REPO_ROOT,
  'backup',
  'pre-replace-20261130-102442-867',
  'original',
  '第3讲_一元函数微分学的概念_v3.html',
);
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

function makeTemp(t, prefix = 'mlp-wsbuild-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/* 从真实 src/content 只复制指定讲次到临时内容根（读真实内容，不写）。 */
function seedContent(root, keys) {
  for (const key of keys) {
    const dst = path.join(root, key);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.cpSync(path.join(REPO_ROOT, 'src', 'content', key), dst, { recursive: true });
  }
  return root;
}

function runCli(args) {
  return spawnSync(process.execPath, [CLI, ...args], { cwd: REPO_ROOT, encoding: 'utf8' });
}

function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

/* 目录树快照：相对路径 → 文件 sha256 / 'dir'。用于断言失败重建后旧工作区逐字节不变。 */
function treeSnapshot(dir) {
  const out = {};
  const walk = (abs, rel) => {
    for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
      const relPath = rel ? `${rel}/${entry.name}` : entry.name;
      const full = path.join(abs, entry.name);
      if (entry.isDirectory()) {
        out[`${relPath}/`] = 'dir';
        walk(full, relPath);
      } else if (entry.isFile()) {
        out[relPath] = sha256File(full);
      }
    }
  };
  if (fs.existsSync(dir)) walk(dir, '');
  return out;
}

function workspaceMeta(ws) {
  return JSON.parse(fs.readFileSync(path.join(ws, 'workspace.json'), 'utf8'));
}

function assertStandardWorkspace(ws, expectedKeys) {
  const meta = workspaceMeta(ws);
  assert.equal(meta.schemaVersion, '1.0.0');
  assert.equal(meta.generator, 'math-lecture-panel/workspace-builder');
  assert.deepEqual(meta.lectureKeys, expectedKeys);
  assert.match(meta.createdAt, ISO_RE);
  assert.match(meta.updatedAt, ISO_RE);

  const index = JSON.parse(fs.readFileSync(path.join(ws, 'data', 'manifest.json'), 'utf8'));
  assert.deepEqual(
    index.lectures.map((l) => l.key),
    expectedKeys,
  );
  assert.deepEqual(
    index.lectures.map((l) => l.number),
    [...index.lectures.map((l) => l.number)].sort((a, b) => a - b),
  );
  const lectureFiles = fs.readdirSync(path.join(ws, 'lectures')).sort();
  assert.deepEqual(lectureFiles, index.lectures.map((l) => l.outputFile).sort(), 'lectures 目录应恰好是索引指向的正文');
  for (const entry of index.lectures) {
    assert.ok(!/[\\/]/.test(entry.outputFile), 'outputFile 必须是纯文件名');
    const htmlPath = path.join(ws, 'lectures', entry.outputFile);
    assert.ok(fs.existsSync(htmlPath), `正文应位于 lectures/ 下：${entry.outputFile}`);
    assert.ok(fs.statSync(htmlPath).isFile());
    const html = fs.readFileSync(htmlPath, 'utf8');
    assert.ok(html.includes('data-mlp-packs="lecture-paper host"'), '工作区构建统一 --dual');
    assert.ok(fs.existsSync(path.join(ws, 'data', `manifest-${entry.key}.json`)));
    assert.ok(fs.existsSync(path.join(ws, 'data', `missing-figures-${entry.key}.json`)));
    assert.ok(fs.existsSync(path.join(ws, 'content', entry.key, 'content.json')));
  }
  /* data/ 只放清单/索引，不放正文；工作区根也不放平铺正文。 */
  assert.ok(!fs.readdirSync(path.join(ws, 'data')).some((name) => name.endsWith('.html')));
  assert.ok(!fs.readdirSync(ws).some((name) => name.endsWith('.html')));
  return { meta, index };
}

test('工作区构建：--content 构建出 out/<id>/{workspace.json,lectures,data,content} 标准布局', async (t) => {
  const tmp = makeTemp(t);
  const contentRoot = seedContent(path.join(tmp, 'input-content'), ['l3', 'l4']);
  const outRoot = path.join(tmp, 'out-root');
  const res = runCli(['--id', 'demo', '--name', '演示 工作区', '--content', contentRoot, '--out', outRoot]);
  assert.equal(res.status, 0, res.stderr || res.stdout);

  const summary = JSON.parse(res.stdout);
  assert.equal(summary.id, 'demo');
  assert.equal(summary.name, '演示 工作区');
  assert.equal(summary.mode, 'content');
  assert.equal(summary.lectures, 2);
  assert.deepEqual(summary.lectureKeys, ['l3', 'l4']);
  assert.deepEqual(summary.warnings, []);
  assert.equal(path.resolve(summary.workspaceDir), path.join(outRoot, 'demo'));

  const ws = path.join(outRoot, 'demo');
  assert.deepEqual(fs.readdirSync(outRoot), ['demo'], '输出根下只有工作区目录，无根级平铺产物/暂存残留');
  assert.ok(!fs.existsSync(path.join(outRoot, 'lectures')));
  assert.ok(!fs.existsSync(path.join(outRoot, 'data')));

  const { meta, index } = assertStandardWorkspace(ws, ['l3', 'l4']);
  assert.equal(meta.id, 'demo');
  assert.equal(meta.name, '演示 工作区');
  assert.equal(meta.sourceDir, null);
  assert.equal(index.lectures.length, 2);
  assert.deepEqual(meta.lectureKeys, ['l3', 'l4']);

  for (const key of ['l3', 'l4']) {
    const src = fs.readFileSync(path.join(contentRoot, key, 'content.json'));
    const dst = fs.readFileSync(path.join(ws, 'content', key, 'content.json'));
    assert.deepEqual(dst, src, `工作区 content/${key} 应与输入逐字节一致`);
  }

  /* 工作区自包含：输入内容目录删除后，工作区 content/ 与正文仍完整（读取不依赖 src/content）。 */
  fs.rmSync(contentRoot, { recursive: true, force: true });
  assert.ok(fs.existsSync(path.join(ws, 'content', 'l3', 'content.json')));
  assert.ok(fs.existsSync(path.join(ws, 'lectures', index.lectures[0].outputFile)));
  assert.ok(fs.existsSync(path.join(ws, 'data', 'manifest.json')));
});

test('工作区构建：--source 复用识别规则抽取原始 HTML 并构建，源目录与 src/content 不变', async (t) => {
  const tmp = makeTemp(t);
  const sourceDir = path.join(tmp, 'source');
  fs.mkdirSync(sourceDir);
  fs.copyFileSync(ORIGINAL_L3, path.join(sourceDir, path.basename(ORIGINAL_L3)));

  const beforeSource = treeSnapshot(sourceDir);
  const repoSrc = path.join(REPO_ROOT, 'src', 'content');
  const repoL3 = path.join(repoSrc, 'l3', 'content.json');
  const beforeL3 = { hash: sha256File(repoL3), mtimeMs: fs.statSync(repoL3).mtimeMs, size: fs.statSync(repoL3).size };
  const beforeContentKeys = fs.readdirSync(repoSrc).sort();

  const outRoot = path.join(tmp, 'out-root');
  const res = runCli(['--id', 'from-source', '--source', sourceDir, '--out', outRoot]);
  assert.equal(res.status, 0, res.stderr || res.stdout);
  const summary = JSON.parse(res.stdout);
  assert.equal(summary.mode, 'source');
  assert.equal(summary.name, 'from-source', '缺省 --name 取 id');
  assert.equal(summary.sourceDir, path.resolve(sourceDir));
  assert.deepEqual(summary.lectureKeys, ['l3']);

  const ws = path.join(outRoot, 'from-source');
  const { meta, index } = assertStandardWorkspace(ws, ['l3']);
  assert.equal(meta.id, 'from-source');
  assert.equal(meta.name, 'from-source');
  assert.equal(meta.sourceDir, path.resolve(sourceDir));
  assert.equal(index.lectures[0].key, 'l3');
  assert.equal(index.lectures[0].number, 3);
  assert.deepEqual(fs.readdirSync(outRoot), ['from-source']);

  /* 源目录只读：文件清单与内容哈希不变。 */
  assert.deepEqual(treeSnapshot(sourceDir), beforeSource);
  assert.deepEqual(fs.readdirSync(sourceDir), [path.basename(ORIGINAL_L3)]);
  /* 不写仓库 src/content。 */
  assert.equal(sha256File(repoL3), beforeL3.hash);
  assert.equal(fs.statSync(repoL3).mtimeMs, beforeL3.mtimeMs);
  assert.equal(fs.statSync(repoL3).size, beforeL3.size);
  assert.deepEqual(fs.readdirSync(repoSrc).sort(), beforeContentKeys);
});

test('工作区构建：--source 目录 0 讲/不存在时失败且不创建输出目录', async (t) => {
  const tmp = makeTemp(t);
  const emptySource = path.join(tmp, 'empty-source');
  fs.mkdirSync(emptySource);
  fs.writeFileSync(path.join(emptySource, '说明.txt'), 'no lectures', 'utf8');
  const outRoot = path.join(tmp, 'out-root-empty');
  assert.throws(
    () => buildWorkspace({ id: 'empty', sourceDir: emptySource, outRoot, projectRoot: REPO_ROOT }),
    /未从原始 HTML 目录识别到任何讲义/,
  );
  assert.equal(fs.existsSync(outRoot), false, '识别失败不应创建输出根/暂存区');

  const missingOut = path.join(tmp, 'out-root-missing');
  assert.throws(
    () =>
      buildWorkspace({
        id: 'missing',
        sourceDir: path.join(tmp, 'no-such-dir'),
        outRoot: missingOut,
        projectRoot: REPO_ROOT,
      }),
    /原始 HTML 目录不存在或不是目录/,
  );
  assert.equal(fs.existsSync(missingOut), false);
});

test('工作区重建：整体替换生成目录并保留 createdAt、sidecar 哨兵、其他工作区与根级文件', async (t) => {
  const tmp = makeTemp(t);
  const contentRoot = seedContent(path.join(tmp, 'input-content'), ['l3']);
  const outRoot = path.join(tmp, 'out-root');
  const first = buildWorkspace({ id: 'demo', name: '旧名', contentDir: contentRoot, outRoot, projectRoot: REPO_ROOT });
  const ws = first.workspaceDir;

  /* 用户数据/无关文件/其他工作区/输出根旧文件：重建后都必须原样保留。 */
  fs.mkdirSync(path.join(ws, 'sidecar'), { recursive: true });
  fs.writeFileSync(path.join(ws, 'sidecar', 'progress.json'), '{"keep":"sidecar"}', 'utf8');
  fs.writeFileSync(path.join(ws, 'user-note.txt'), 'keep note', 'utf8');
  fs.mkdirSync(path.join(outRoot, 'other-workspace', 'data'), { recursive: true });
  fs.writeFileSync(path.join(outRoot, 'other-workspace', 'data', 'keep.txt'), 'other workspace', 'utf8');
  fs.writeFileSync(path.join(outRoot, 'legacy-root.html'), 'legacy root file', 'utf8');
  /* 生成目录内部的过期文件应随目录整体替换消失。 */
  fs.writeFileSync(path.join(ws, 'lectures', 'stale-old.html'), 'stale', 'utf8');
  fs.writeFileSync(path.join(ws, 'data', 'stale-old.json'), '{}', 'utf8');

  /* 固定旧 createdAt，验证重建沿用它而不是当前时间。 */
  const metaPath = path.join(ws, 'workspace.json');
  const oldMeta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
  oldMeta.createdAt = '2020-01-01T00:00:00.000Z';
  fs.writeFileSync(metaPath, JSON.stringify(oldMeta, null, 2), 'utf8');

  seedContent(contentRoot, ['l4']);
  const second = buildWorkspace({ id: 'demo', name: '新名', contentDir: contentRoot, outRoot, projectRoot: REPO_ROOT });
  assert.deepEqual(second.lectureKeys, ['l3', 'l4']);
  assert.equal(second.createdAt, '2020-01-01T00:00:00.000Z');
  assert.notEqual(second.updatedAt, second.createdAt);

  const { meta, index } = assertStandardWorkspace(ws, ['l3', 'l4']);
  assert.equal(meta.id, 'demo');
  assert.equal(meta.name, '新名');
  assert.equal(meta.createdAt, '2020-01-01T00:00:00.000Z');
  assert.equal(meta.updatedAt, second.updatedAt);
  assert.equal(index.lectures.length, 2);

  assert.equal(fs.readFileSync(path.join(ws, 'sidecar', 'progress.json'), 'utf8'), '{"keep":"sidecar"}');
  assert.equal(fs.readFileSync(path.join(ws, 'user-note.txt'), 'utf8'), 'keep note');
  assert.equal(fs.readFileSync(path.join(outRoot, 'other-workspace', 'data', 'keep.txt'), 'utf8'), 'other workspace');
  assert.equal(fs.readFileSync(path.join(outRoot, 'legacy-root.html'), 'utf8'), 'legacy root file');
  assert.ok(!fs.existsSync(path.join(ws, 'lectures', 'stale-old.html')), '旧讲次正文不应残留在 lectures');
  assert.ok(!fs.existsSync(path.join(ws, 'data', 'stale-old.json')), '旧清单不应残留在 data');

  const outNames = fs.readdirSync(outRoot);
  assert.ok(!outNames.some((name) => name.startsWith('.staging-')), '不应残留 .staging 目录');
  const wsNames = fs.readdirSync(ws);
  assert.ok(!wsNames.some((name) => name.startsWith('.backup-')), '不应残留旧目录备份');
  assert.ok(outNames.includes('other-workspace'));
});

test('工作区构建失败：子进程失败或后置校验失败都只清暂存区，旧工作区逐字节不变', async (t) => {
  const tmp = makeTemp(t);
  const goodRoot = seedContent(path.join(tmp, 'good-content'), ['l3']);
  const outRoot = path.join(tmp, 'out-root');
  const first = buildWorkspace({ id: 'demo', name: '初始', contentDir: goodRoot, outRoot, projectRoot: REPO_ROOT });
  const ws = first.workspaceDir;
  fs.mkdirSync(path.join(ws, 'sidecar'), { recursive: true });
  fs.writeFileSync(path.join(ws, 'sidecar', 'progress.json'), '{"keep":true}', 'utf8');
  fs.mkdirSync(path.join(outRoot, 'other'), { recursive: true });
  fs.writeFileSync(path.join(outRoot, 'other', 'keep.txt'), 'sibling', 'utf8');

  const beforeWs = treeSnapshot(ws);
  const beforeOut = fs.readdirSync(outRoot).sort();

  /* 1) 子进程失败：l3 已在暂存区构建成功，l4 的 content.json 损坏导致 build.mjs 退出非零。 */
  const badRoot = seedContent(path.join(tmp, 'bad-content'), ['l3']);
  fs.mkdirSync(path.join(badRoot, 'l4'), { recursive: true });
  fs.writeFileSync(path.join(badRoot, 'l4', 'content.json'), '{ this is not json', 'utf8');
  assert.throws(
    () => buildWorkspace({ id: 'demo', name: '坏构建', contentDir: badRoot, outRoot, projectRoot: REPO_ROOT }),
    /构建 l4 失败/,
  );
  assert.deepEqual(treeSnapshot(ws), beforeWs, '失败的子进程构建不得改动旧 lectures/data/content/workspace.json');
  assert.deepEqual(fs.readdirSync(outRoot).sort(), beforeOut, '失败后不得残留 .staging 目录');
  assert.equal(workspaceMeta(ws).name, '初始');

  /* 2) 后置校验失败：l4 的 content.json 实际是 l3（lecture.key 与目录不符），
   *    两个 build 子进程都成功，但索引 key 集合不匹配 → 必须拒绝提交并清暂存区。 */
  const mismatchRoot = seedContent(path.join(tmp, 'mismatch-content'), ['l3', 'l4']);
  fs.copyFileSync(
    path.join(REPO_ROOT, 'src', 'content', 'l3', 'content.json'),
    path.join(mismatchRoot, 'l4', 'content.json'),
  );
  assert.throws(
    () => buildWorkspace({ id: 'demo', name: '不一致', contentDir: mismatchRoot, outRoot, projectRoot: REPO_ROOT }),
    /构建索引与输入讲义不一致/,
  );
  assert.deepEqual(treeSnapshot(ws), beforeWs, '后置校验失败不得改动旧工作区');
  assert.deepEqual(fs.readdirSync(outRoot).sort(), beforeOut, '失败后不得残留 .staging 目录');

  /* 3) --source 抽取中途失败：l1 抽取成功、l2 原件缺少 <main> → 失败且源目录/旧工作区不变。 */
  const sourceDir = path.join(tmp, 'source-fail');
  fs.mkdirSync(sourceDir);
  const originalL1 = path.join(
    REPO_ROOT,
    'backup',
    'pre-replace-20261130-102442-867',
    'original',
    '第1讲-函数极限与连续-v3.html',
  );
  fs.copyFileSync(originalL1, path.join(sourceDir, path.basename(originalL1)));
  fs.writeFileSync(
    path.join(sourceDir, '第2讲_坏原件.html'),
    '<html><head><title>第2讲 坏原件</title></head><body>no main</body></html>',
    'utf8',
  );
  const beforeSource = treeSnapshot(sourceDir);
  assert.throws(
    () => buildWorkspace({ id: 'demo', name: '抽取失败', sourceDir, outRoot, projectRoot: REPO_ROOT }),
    /抽取 l2.*失败/,
  );
  assert.deepEqual(treeSnapshot(sourceDir), beforeSource);
  assert.deepEqual(treeSnapshot(ws), beforeWs);
  assert.deepEqual(fs.readdirSync(outRoot).sort(), beforeOut);
});

test('提交阶段失败（workspace.json 不可替换）时回滚生成目录，保留旧工作区与用户文件', async (t) => {
  const tmp = makeTemp(t);
  const contentRoot = seedContent(path.join(tmp, 'input-content'), ['l3']);
  const outRoot = path.join(tmp, 'out-root');
  const first = buildWorkspace({ id: 'demo', name: '初始', contentDir: contentRoot, outRoot, projectRoot: REPO_ROOT });
  const ws = first.workspaceDir;
  fs.mkdirSync(path.join(ws, 'sidecar'), { recursive: true });
  fs.writeFileSync(path.join(ws, 'sidecar', 'progress.json'), '{"keep":true}', 'utf8');

  /* 把 workspace.json 换成目录，令最后的原子写必然失败，触发已替换目录的回滚。 */
  const metaPath = path.join(ws, 'workspace.json');
  fs.rmSync(metaPath, { force: true });
  fs.mkdirSync(metaPath);
  fs.writeFileSync(path.join(metaPath, 'blocker.txt'), 'cannot replace directory with file', 'utf8');

  const beforeWs = treeSnapshot(ws);
  const beforeOut = fs.readdirSync(outRoot).sort();
  seedContent(contentRoot, ['l4']);
  assert.throws(
    () => buildWorkspace({ id: 'demo', name: '新名', contentDir: contentRoot, outRoot, projectRoot: REPO_ROOT }),
    /提交工作区失败/,
  );

  assert.deepEqual(treeSnapshot(ws), beforeWs, '提交失败应回滚 content/lectures/data 到旧版本');
  assert.deepEqual(fs.readdirSync(outRoot).sort(), beforeOut, '提交失败后不得残留 .staging 目录');
  assert.ok(!fs.readdirSync(ws).some((name) => name.startsWith('.backup-')), '回滚后不应残留 .backup 目录');
});

test('工作区 id/参数校验：非法 id 与错误参数在任何写盘前失败，name 不参与路径', async (t) => {
  const tmp = makeTemp(t);
  const contentRoot = seedContent(path.join(tmp, 'input-content'), ['l3']);
  assert.equal(WORKSPACE_ID_RE.source, '^[a-z0-9][a-z0-9_-]{0,63}$');

  const badIds = ['../escape', 'Upper', 'a/b', 'a b', '.hidden', '-dash', 'a\\b', 'x'.repeat(65), '', '中文'];
  badIds.forEach((id, index) => {
    const outRoot = path.join(tmp, `out-bad-${index}`);
    assert.throws(
      () => buildWorkspace({ id, contentDir: contentRoot, outRoot, projectRoot: REPO_ROOT }),
      /非法工作区 id/,
      `非法 id 应拒绝：${JSON.stringify(id)}`,
    );
    assert.equal(fs.existsSync(outRoot), false, `非法 id 不得写盘：${JSON.stringify(id)}`);
  });

  const invalidCli = runCli(['--id', '../escape', '--content', contentRoot, '--out', path.join(tmp, 'out-cli-bad')]);
  assert.notEqual(invalidCli.status, 0);
  assert.match(invalidCli.stderr, /非法工作区 id/);
  assert.equal(fs.existsSync(path.join(tmp, 'out-cli-bad')), false);

  const cases = [
    { args: ['--content', contentRoot, '--out', 'OUT'], pattern: /缺少 --id/ },
    { args: ['--id', 'x', '--content', contentRoot, '--source', contentRoot, '--out', 'OUT'], pattern: /二选一/ },
    { args: ['--id', 'x', '--out', 'OUT'], pattern: /二选一/ },
    { args: ['--id', '--content', contentRoot, '--out', 'OUT'], pattern: /--id 缺少参数值/ },
    { args: ['--id', 'x', '--content', 'NO_SUCH_CONTENT', '--out', 'OUT'], pattern: /内容目录不存在/ },
    { args: ['--id', 'x', '--bogus', '1', '--content', contentRoot, '--out', 'OUT'], pattern: /未知参数：--bogus/ },
    { args: ['--id', 'x', '--name', '--content', contentRoot, '--out', 'OUT'], pattern: /--name 缺少参数值/ },
  ];
  cases.forEach((entry, index) => {
    const outDir = path.join(tmp, `out-cli-case-${index}`);
    const args = entry.args.map((arg) =>
      arg === 'OUT' ? outDir : arg === 'NO_SUCH_CONTENT' ? path.join(tmp, 'nope') : arg,
    );
    const res = runCli(args);
    assert.notEqual(res.status, 0, `应失败：${args.join(' ')}`);
    assert.match(res.stderr, entry.pattern);
    assert.equal(fs.existsSync(outDir), false, `参数错误不得写盘：${args.join(' ')}`);
  });

  const help = runCli(['--help']);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /--id <id>/);

  /* name 仅展示：带 ../ 的显示名不得影响输出路径。 */
  const namedOut = path.join(tmp, 'out-named');
  const named = buildWorkspace({
    id: 'named',
    name: '../evil/展示名称',
    contentDir: contentRoot,
    outRoot: namedOut,
    projectRoot: REPO_ROOT,
  });
  assert.equal(path.resolve(named.workspaceDir), path.join(namedOut, 'named'));
  assert.equal(workspaceMeta(path.join(namedOut, 'named')).name, '../evil/展示名称');
  assert.deepEqual(fs.readdirSync(namedOut), ['named']);
  assert.equal(fs.existsSync(path.join(tmp, 'evil')), false);
});

test('npm scripts 接线：build:all/build:workspace 走新入口，build:dual/verify/batch 原样', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'));
  const scripts = pkg.scripts;
  assert.equal(scripts['build:workspace'], 'node tools/dev/build-workspace.mjs');
  const buildAll = scripts['build:all'];
  for (const part of [
    'node tools/dev/build-workspace.mjs',
    '--id default',
    '--name "高数讲义"',
    '--content src/content',
    '--out out',
  ]) {
    assert.ok(buildAll.includes(part), `build:all 应包含 ${part}：${buildAll}`);
  }
  assert.equal(scripts['build:dual'], 'node src/template/build/build.mjs --dual --out out/samples');
  assert.equal(scripts.verify, 'node src/template/verify/verify.mjs');
  assert.equal(scripts.batch, 'node src/template/verify/batch.mjs');
  assert.equal(scripts['bundle:sync'], 'node tools/dev/sync-npm-bundle.mjs');

  /* 兼容入口 build-all.mjs 委托共享构建器：不再清空 out、不再平铺构建。 */
  const buildAllSrc = fs.readFileSync(path.join(REPO_ROOT, 'tools', 'dev', 'build-all.mjs'), 'utf8');
  assert.match(buildAllSrc, /buildWorkspace/);
  assert.match(buildAllSrc, /id: 'default'/);
  assert.match(buildAllSrc, /name: '高数讲义'/);
  assert.doesNotMatch(buildAllSrc, /rmSync/);
  assert.doesNotMatch(buildAllSrc, /for \(let n = 1/);

  /* bundle:sync 复用共享构建器构建发布产物 out/default，不再调用低层 build.mjs 平铺。 */
  const syncSrc = fs.readFileSync(path.join(REPO_ROOT, 'tools', 'dev', 'sync-npm-bundle.mjs'), 'utf8');
  assert.match(syncSrc, /buildWorkspace/);
  assert.match(syncSrc, /id: 'default'/);
  assert.match(syncSrc, /contentDir: contentDst/);
  assert.match(syncSrc, /outRoot: outDst/);
  assert.doesNotMatch(syncSrc, /'build', 'build\.mjs'/);
});

test('build-all 兼容入口在临时项目副本里生成 out/default（不产生根级平铺产物）', async (t) => {
  const copy = makeProjectCopy('mlp-wsbuild-all');
  t.after(() => cleanProjectCopy(copy));
  fs.mkdirSync(path.join(copy, 'tools', 'dev', 'lib'), { recursive: true });
  fs.copyFileSync(
    path.join(REPO_ROOT, 'tools', 'dev', 'build-all.mjs'),
    path.join(copy, 'tools', 'dev', 'build-all.mjs'),
  );
  fs.copyFileSync(
    path.join(REPO_ROOT, 'tools', 'dev', 'lib', 'workspace-build.mjs'),
    path.join(copy, 'tools', 'dev', 'lib', 'workspace-build.mjs'),
  );
  fs.copyFileSync(
    path.join(REPO_ROOT, 'tools', 'dev', 'build-workspace.mjs'),
    path.join(copy, 'tools', 'dev', 'build-workspace.mjs'),
  );

  const res = spawnSync(process.execPath, ['tools/dev/build-all.mjs'], { cwd: copy, encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr || res.stdout);
  const summary = JSON.parse(res.stdout);
  assert.equal(summary.id, 'default');
  assert.equal(summary.name, '高数讲义');
  assert.deepEqual(summary.lectureKeys, ['l3']);
  assert.equal(path.resolve(summary.workspaceDir), path.join(copy, 'out', 'default'));

  const outRoot = path.join(copy, 'out');
  assert.deepEqual(fs.readdirSync(outRoot), ['default']);
  assert.ok(!fs.readdirSync(outRoot).some((name) => name.endsWith('.html')));
  assertStandardWorkspace(path.join(outRoot, 'default'), ['l3']);

  /* CLI 缺省 --out 为仓库根 out；相对 --content 按仓库根（项目根）解析，而非当前 cwd。 */
  const cliRes = spawnSync(
    process.execPath,
    [path.join(copy, 'tools', 'dev', 'build-workspace.mjs'), '--id', 'demo', '--content', 'src/content'],
    { cwd: os.tmpdir(), encoding: 'utf8' },
  );
  assert.equal(cliRes.status, 0, cliRes.stderr || cliRes.stdout);
  const cliSummary = JSON.parse(cliRes.stdout);
  assert.equal(path.resolve(cliSummary.workspaceDir), path.join(outRoot, 'demo'));
  assert.deepEqual(fs.readdirSync(outRoot).sort(), ['default', 'demo'], '新工作区不删除已有 default 工作区');
  assertStandardWorkspace(path.join(outRoot, 'demo'), ['l3']);
});
