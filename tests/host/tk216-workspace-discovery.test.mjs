/* 多工作区 Host（docs/workspaces-design.md §3.1/§3.2/§1.3）：发现、有效配置、旧平铺回退、
 * UI 专用 RPC 契约与冻结注册表隔离。全部夹具落系统临时目录（mkdtemp），不读写真实 data/、out/。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { remoteMethods } from '@deepseek-ai/dsh-typert-protocol';
import {
  ACTIVE_FILE,
  WORKSPACE_ID_RE,
  WORKSPACE_META_FILE,
  createWorkspaceManager,
  discoverWorkspaces,
  effectiveConfigFor,
  readActiveWorkspaceId,
  workspaceSnapshot,
  writeActiveWorkspaceId,
} from '../../src/plugin/math-lecture/lib/workspaces.mjs';
import { Store } from '../../src/plugin/math-lecture/lib/store.mjs';
import { LectureFileCache, MathLectureService, readLectureDocument } from '../../src/plugin/math-lecture/index.js';
import { ALL_MATH_LECTURE_OPERATION_SPECS, panelRemoteMethods } from '../../src/math/operations.mjs';
import {
  applyService,
  baseConfig,
  makeTempRoot,
  seedLegacyRoot,
  seedWorkspace,
  writeJson,
} from './workspace-fixture.mjs';

const HOST_INDEX = path.resolve(import.meta.dirname, '../../src/plugin/math-lecture/index.js');

function gatewayParameterNames(implementation) {
  const source = Function.prototype.toString.call(implementation);
  const open = source.indexOf('(');
  const close = source.indexOf(')', open + 1);
  const body = source.slice(open + 1, close).trim();
  if (body.length === 0) return [];
  return body.split(',').map((piece) => piece.trim());
}

test('发现：受管工作区、坏元数据跳过、排序与 lectureCount 安全读取', (t) => {
  const root = makeTempRoot(t);
  seedWorkspace(root, 'default', { name: '高数讲义', marker: 'ALPHA', lectures: ['l1', 'l2'] });
  seedWorkspace(root, 'linear-algebra', { name: '线代强化', marker: 'BETA', lectures: ['l1'] });
  seedWorkspace(root, 'empty', { name: '空工作区', built: false });
  seedWorkspace(root, 'broken-index', { name: '坏索引', marker: 'BROKEN' });
  fs.writeFileSync(path.join(root, 'out', 'broken-index', 'data', 'manifest.json'), '{not-json', 'utf8');
  seedWorkspace(root, 'mismatch', { metaId: 'other', marker: 'MISMATCH' });
  seedWorkspace(root, 'bad-json', { workspaceJson: false, marker: 'BADJSON' });
  fs.writeFileSync(path.join(root, 'out', 'bad-json', 'workspace.json'), '{oops', 'utf8');
  seedWorkspace(root, '.staging-default-1-abc', { name: 'staging' });
  seedWorkspace(root, 'UpperCase', { marker: 'UPPER' });
  seedWorkspace(root, 'no-meta', { workspaceJson: false, marker: 'NOMETA' });
  fs.writeFileSync(path.join(root, 'out', 'plain-file'), 'not a workspace', 'utf8');

  const base = baseConfig(root);
  const discovery = discoverWorkspaces(base);
  assert.equal(discovery.buildRoot, path.resolve(root, 'out'));
  assert.equal(discovery.baseSidecarDir, path.resolve(root, 'data', 'sidecar'));
  assert.deepEqual(
    discovery.workspaces.map((workspace) => workspace.id),
    ['default', 'broken-index', 'empty', 'linear-algebra'],
    '只列合法受管工作区：default 优先，其余 id 升序；坏元数据/点开头/大写/平铺无元数据项跳过',
  );
  const byId = new Map(discovery.workspaces.map((workspace) => [workspace.id, workspace]));
  assert.equal(byId.get('default').name, '高数讲义');
  assert.equal(byId.get('default').lectureCount, 2);
  assert.equal(byId.get('default').built, true);
  assert.equal(byId.get('default').legacy, false);
  assert.equal(byId.get('default').dir, path.join(root, 'out', 'default'));
  assert.equal(byId.get('linear-algebra').name, '线代强化');
  assert.equal(byId.get('linear-algebra').lectureCount, 1);
  assert.equal(byId.get('empty').built, false);
  assert.equal(byId.get('empty').lectureCount, 0);
  assert.equal(byId.get('broken-index').built, true, '损坏的 manifest 仍算 built（存在索引文件）');
  assert.equal(byId.get('broken-index').lectureCount, 0, '索引读失败按 0，不让单个坏工作区拖垮列表');
  assert.ok(discovery.workspaces.every((workspace) => workspace.legacy === false));
  assert.equal(discovery.activeId, 'default', '无指针时回落 default');

  /* 公开快照：只含五个公开字段，不泄露内部 dir/sourceDir。 */
  const snapshot = workspaceSnapshot(base);
  assert.deepEqual(Object.keys(snapshot).sort(), ['activeId', 'workspaces']);
  for (const info of snapshot.workspaces) {
    assert.deepEqual(Object.keys(info).sort(), ['built', 'id', 'lectureCount', 'legacy', 'name']);
  }
  assert.equal(JSON.stringify(snapshot).includes(root), false, '公开快照不得带出宿主机绝对路径');
  assert.equal(WORKSPACE_META_FILE, 'workspace.json');
  assert.equal(ACTIVE_FILE, 'active-workspace.json');
  assert.equal(WORKSPACE_ID_RE.test('../evil'), false);

  /* 有效配置：受管 <id> 的 outDir/contentDir/sidecarDir 分叉；default 沿用 base sidecar。 */
  const linear = effectiveConfigFor(byId.get('linear-algebra'), base);
  assert.deepEqual(Object.keys(linear).sort(), [
    'contentDir',
    'lectureSourceDir',
    'outDir',
    'projectDir',
    'sidecarDir',
  ]);
  assert.equal(linear.projectDir, root);
  assert.equal(linear.lectureSourceDir, '');
  assert.equal(path.resolve(root, linear.outDir), path.join(root, 'out', 'linear-algebra'));
  assert.equal(path.resolve(root, linear.contentDir), path.join(root, 'out', 'linear-algebra', 'content'));
  assert.equal(linear.sidecarDir, path.join(root, 'data', 'sidecar', 'workspaces', 'linear-algebra'));
  const managedDefault = effectiveConfigFor(byId.get('default'), base);
  assert.equal(path.resolve(root, managedDefault.outDir), path.join(root, 'out', 'default'));
  assert.equal(path.resolve(root, managedDefault.contentDir), path.join(root, 'out', 'default', 'content'));
  assert.equal(managedDefault.sidecarDir, 'data/sidecar', '受管 default 直接沿用 base sidecar（旧学习数据无需迁移）');
  const withSource = effectiveConfigFor({ ...byId.get('linear-algebra'), sourceDir: '/some/raw/source' }, base);
  assert.equal(withSource.lectureSourceDir, '/some/raw/source', 'sourceDir 只作识别默认目录');

  /* 活动指针：原子写、读、坏 JSON/不存在 id 回落。 */
  const payload = writeActiveWorkspaceId(discovery.baseSidecarDir, 'linear-algebra');
  assert.equal(payload.schemaVersion, '1.0.0');
  assert.equal(payload.activeId, 'linear-algebra');
  const pointerPath = path.join(root, 'data', 'sidecar', 'active-workspace.json');
  const disk = JSON.parse(fs.readFileSync(pointerPath, 'utf8'));
  assert.equal(disk.schemaVersion, '1.0.0');
  assert.equal(disk.activeId, 'linear-algebra');
  assert.equal(Number.isNaN(Date.parse(disk.updatedAt)), false);
  assert.equal(readActiveWorkspaceId(discovery.baseSidecarDir), 'linear-algebra');
  assert.equal(discoverWorkspaces(base).activeId, 'linear-algebra');

  fs.writeFileSync(pointerPath, '{broken', 'utf8');
  assert.equal(readActiveWorkspaceId(discovery.baseSidecarDir), null);
  assert.equal(discoverWorkspaces(base).activeId, 'default', '坏指针回落 default');
  writeActiveWorkspaceId(discovery.baseSidecarDir, 'ghost');
  assert.equal(discoverWorkspaces(base).activeId, 'default', '指针指向不存在 id 回落 default');
  assert.throws(() => writeActiveWorkspaceId(discovery.baseSidecarDir, '../evil'), /invalid workspace id/);

  /* 没有 default 时：失效指针回落第一个（id 升序）。 */
  fs.rmSync(path.join(root, 'out', 'default'), { recursive: true, force: true });
  assert.deepEqual(
    discoverWorkspaces(base).workspaces.map((workspace) => workspace.id),
    ['broken-index', 'empty', 'linear-algebra'],
  );
  writeActiveWorkspaceId(discovery.baseSidecarDir, 'ghost');
  assert.equal(discoverWorkspaces(base).activeId, 'broken-index', '无 default 时回落第一个工作区');

  /* manager：每次现发现，resolve 拒绝非法 id。 */
  const manager = createWorkspaceManager(base);
  assert.equal(manager.buildRoot, discovery.buildRoot);
  assert.equal(manager.baseSidecarDir, discovery.baseSidecarDir);
  assert.equal(manager.resolve('linear-algebra').id, 'linear-algebra');
  assert.equal(manager.resolve('../evil'), null);
  assert.equal(manager.resolve('ghost'), null);
});

test('legacy 根布局合成 default、全空兜底 apply 不抛、受管 default 优先于 legacy', async (t) => {
  /* legacy 平铺根：out/data/manifest.json + out/l1.html（无 workspace.json）。 */
  const legacyRoot = makeTempRoot(t);
  seedLegacyRoot(legacyRoot, { marker: 'LEGACY', lectures: ['l1'] });
  const legacyBase = baseConfig(legacyRoot);
  const legacyDiscovery = discoverWorkspaces(legacyBase);
  assert.equal(legacyDiscovery.workspaces.length, 1);
  const legacyInfo = legacyDiscovery.workspaces[0];
  assert.equal(legacyInfo.id, 'default');
  assert.equal(legacyInfo.name, '默认工作区');
  assert.equal(legacyInfo.legacy, true);
  assert.equal(legacyInfo.built, true);
  assert.equal(legacyInfo.lectureCount, 1);
  assert.equal(legacyDiscovery.activeId, 'default');
  assert.deepEqual(effectiveConfigFor(legacyInfo, legacyBase), legacyBase, 'legacy default 有效配置即基础五键');

  const legacyStore = new Store(legacyBase);
  assert.match(readLectureDocument(legacyStore, 'l1', new LectureFileCache()).html, /LEGACY BODY l1/);

  const legacyService = applyService(t, legacyBase);
  assert.equal(legacyService.activeWorkspace.id, 'default');
  assert.equal(legacyService.activeWorkspace.legacy, true);
  assert.deepEqual(legacyService.config, legacyBase);
  assert.equal(legacyService.store.outDir, path.join(legacyRoot, 'out'));
  assert.equal(legacyService.store.sidecarDir, path.join(legacyRoot, 'data', 'sidecar'));
  assert.match((await legacyService.readLectureFile('l1')).html, /LEGACY BODY l1/, '旧平铺产物经回退可读');

  /* 全空：根 out 不存在 → 未构建合成 default；apply/list/switch 均正常、不写盘、不创建 out。 */
  const emptyRoot = makeTempRoot(t);
  const emptyBase = baseConfig(emptyRoot);
  const emptyDiscovery = discoverWorkspaces(emptyBase);
  assert.equal(emptyDiscovery.workspaces.length, 1);
  const emptyInfo = emptyDiscovery.workspaces[0];
  assert.equal(emptyInfo.id, 'default');
  assert.equal(emptyInfo.built, false);
  assert.equal(emptyInfo.lectureCount, 0);
  assert.equal(emptyInfo.legacy, true);
  assert.equal(emptyDiscovery.activeId, 'default');

  const emptyService = applyService(t, emptyBase);
  assert.equal(emptyService.activeWorkspace.id, 'default');
  const listed = await emptyService.listLectures();
  assert.deepEqual(listed.index, { lectures: [], chapters: [] });
  assert.equal(listed.recognition.error, 'directory-not-found');
  const emptySnapshot = { activeId: 'default', workspaces: [emptyInfoPublic()] };
  function emptyInfoPublic() {
    return { id: 'default', name: '默认工作区', built: false, lectureCount: 0, legacy: true };
  }
  assert.deepEqual(await emptyService.listWorkspaces(), emptySnapshot);
  assert.deepEqual(await emptyService.switchWorkspace('default'), emptySnapshot, '同 id 幂等返回当前快照');
  assert.equal(
    fs.existsSync(path.join(emptyRoot, 'data', 'sidecar', 'active-workspace.json')),
    false,
    'list/幂等切换不写活动指针',
  );
  assert.equal(fs.existsSync(path.join(emptyRoot, 'out')), false, 'apply/list/幂等切换不创建 out');

  /* 没有任何 default、只有其他受管工作区：不合成 default；失效指针回落第一个。 */
  const multiRoot = makeTempRoot(t);
  seedWorkspace(multiRoot, 'beta', { name: 'Beta' });
  seedWorkspace(multiRoot, 'alpha', { name: 'Alpha' });
  const multiDiscovery = discoverWorkspaces(baseConfig(multiRoot));
  assert.deepEqual(
    multiDiscovery.workspaces.map((workspace) => workspace.id),
    ['alpha', 'beta'],
    '有受管工作区时不再合成 default',
  );
  writeActiveWorkspaceId(multiDiscovery.baseSidecarDir, 'ghost');
  assert.equal(discoverWorkspaces(baseConfig(multiRoot)).activeId, 'alpha', '无 default 时回落第一个');

  /* 受管 default 与 legacy 根索引并存：受管优先，legacy 不再单列。 */
  const bothRoot = makeTempRoot(t);
  seedLegacyRoot(bothRoot, { marker: 'LEGACY' });
  seedWorkspace(bothRoot, 'default', { name: '受管默认', marker: 'MANAGED', lectures: ['l1', 'l2'] });
  const both = discoverWorkspaces(baseConfig(bothRoot));
  assert.deepEqual(
    both.workspaces.map((workspace) => workspace.id),
    ['default'],
  );
  assert.equal(both.workspaces[0].legacy, false);
  assert.equal(both.workspaces[0].name, '受管默认');
  assert.equal(both.workspaces[0].lectureCount, 2);
});

test('readLectureDocument：标准路径优先、旧平铺回退、双缺 not-found 脱敏、路径守卫与 stamp 含命中路径', (t) => {
  const root = makeTempRoot(t);
  writeJson(path.join(root, 'out', 'data', 'manifest.json'), {
    generatedAt: '2026-12-18T00:00:00.000Z',
    chapters: [],
    lectures: [{ number: 1, key: 'l1', title: '第一讲', chapterId: 'ch1', outputFile: 'l1.html' }],
  });
  const store = new Store(baseConfig(root));
  const flatFile = path.join(root, 'out', 'l1.html');
  const stdFile = path.join(root, 'out', 'lectures', 'l1.html');

  /* 1) 仅旧平铺产物：回退可读。 */
  fs.writeFileSync(flatFile, 'FLAT-CONTENT', 'utf8');
  assert.equal(readLectureDocument(store, 'l1', new LectureFileCache()).html, 'FLAT-CONTENT');

  /* 2) 标准路径存在时优先于平铺。 */
  fs.mkdirSync(path.dirname(stdFile), { recursive: true });
  fs.writeFileSync(stdFile, 'STD-CONTENT', 'utf8');
  assert.equal(readLectureDocument(store, 'l1', new LectureFileCache()).html, 'STD-CONTENT');

  /* 3) 两处都缺：not-found；消息只列相对候选位置，不含绝对路径。 */
  fs.rmSync(stdFile);
  fs.rmSync(flatFile);
  assert.throws(
    () => readLectureDocument(store, 'l1', new LectureFileCache()),
    (err) => {
      assert.equal(err.code, 'math-lecture/not-found');
      assert.match(err.message, /lectures\/l1\.html/);
      assert.match(err.message, /l1\.html/);
      assert.equal(err.message.includes(root), false, '错误消息不得泄露宿主机绝对路径');
      assert.equal(err.message.includes(root.replaceAll('\\', '/')), false);
      assert.equal(err.details.key, 'l1');
      assert.equal(err.details.outputFile, 'l1.html');
      return true;
    },
  );

  /* 4) 路径守卫不放宽：绕开 Store.readIndex 直喂穿越/绝对路径仍 invalid-path，且不读出秘密文件。 */
  fs.writeFileSync(path.join(root, 'secret.html'), 'SECRET-OUTSIDE-BASE', 'utf8');
  for (const bad of ['../secret.html', '..\\secret.html', 'nested/l1.html', path.join(root, 'secret.html')]) {
    const patched = {
      outDir: store.outDir,
      readIndex: () => ({ lectures: [{ key: 'l1', number: 1, outputFile: bad }], chapters: [] }),
    };
    assert.throws(
      () => readLectureDocument(patched, 'l1', new LectureFileCache()),
      (err) => {
        assert.equal(err.code, 'store/invalid-path', `非法 outputFile 必须被拦：${bad}`);
        assert.doesNotMatch(err.message, /SECRET-OUTSIDE-BASE/);
        return true;
      },
    );
  }

  /* 5) 受管工作区同样支持旧平铺回退与标准优先。 */
  const managedRoot = makeTempRoot(t);
  seedWorkspace(managedRoot, 'b', { flat: true, lectures: ['l1'], marker: 'BETA' });
  const descriptor = discoverWorkspaces(baseConfig(managedRoot)).workspaces[0];
  const managedStore = new Store(effectiveConfigFor(descriptor, baseConfig(managedRoot)));
  assert.match(readLectureDocument(managedStore, 'l1', new LectureFileCache()).html, /BETA BODY l1/);
  const managedStd = path.join(managedRoot, 'out', 'b', 'lectures', 'l1.html');
  fs.mkdirSync(path.dirname(managedStd), { recursive: true });
  fs.writeFileSync(managedStd, 'STD-MANAGED', 'utf8');
  assert.equal(readLectureDocument(managedStore, 'l1', new LectureFileCache()).html, 'STD-MANAGED');

  /* 6) 缓存 stamp 含实际命中路径：同 key、同 mtime、同 size 的标准/平铺文件不串内容。 */
  const stampRoot = makeTempRoot(t);
  writeJson(path.join(stampRoot, 'out', 'data', 'manifest.json'), {
    generatedAt: '2026-12-18T00:00:00.000Z',
    chapters: [],
    lectures: [{ number: 1, key: 'l1', title: '第一讲', chapterId: 'ch1', outputFile: 'l1.html' }],
  });
  const sStd = path.join(stampRoot, 'out', 'lectures', 'l1.html');
  const sFlat = path.join(stampRoot, 'out', 'l1.html');
  fs.mkdirSync(path.dirname(sStd), { recursive: true });
  fs.writeFileSync(sStd, 'AAAA', 'utf8');
  fs.writeFileSync(sFlat, 'BBBB', 'utf8');
  const sameStamp = new Date('2026-01-01T00:00:00.000Z');
  fs.utimesSync(sStd, sameStamp, sameStamp);
  fs.utimesSync(sFlat, sameStamp, sameStamp);
  assert.equal(fs.statSync(sStd).size, fs.statSync(sFlat).size);
  const stampStore = new Store(baseConfig(stampRoot));
  const cache = new LectureFileCache();
  assert.equal(readLectureDocument(stampStore, 'l1', cache).html, 'AAAA');
  fs.rmSync(sStd);
  const viaFallback = readLectureDocument(stampStore, 'l1', cache);
  assert.equal(viaFallback.html, 'BBBB', 'mtime/size 相同但命中路径不同不得复用旧缓存');
  assert.equal(cache.map.has('l1'), true);
  assert.match(cache.map.get('l1').stamp, /^.*l1\.html:/);
});

test('RPC 契约：listWorkspaces 形状/顺序、switchWorkspace 错误码与幂等、markRemote 登记且未进冻结注册表', async (t) => {
  const root = makeTempRoot(t);
  seedWorkspace(root, 'default', { name: '高数讲义', marker: 'ALPHA', lectures: ['l1', 'l2'] });
  seedWorkspace(root, 'b', { name: '线代强化', marker: 'BETA', lectures: ['l1'] });
  const base = baseConfig(root);
  const service = applyService(t, base);

  const snapshot = await service.listWorkspaces();
  assert.deepEqual(Object.keys(snapshot).sort(), ['activeId', 'workspaces']);
  assert.deepEqual(snapshot, {
    activeId: 'default',
    workspaces: [
      { id: 'default', name: '高数讲义', built: true, lectureCount: 2, legacy: false },
      { id: 'b', name: '线代强化', built: true, lectureCount: 1, legacy: false },
    ],
  });
  for (const info of snapshot.workspaces) {
    assert.deepEqual(Object.keys(info).sort(), ['built', 'id', 'lectureCount', 'legacy', 'name']);
  }

  /* 参数校验：非字符串/空串/纯空白 → math-lecture/bad-request。 */
  for (const bad of [undefined, null, 42, {}, [], '', '   ', '\t\n']) {
    await assert.rejects(
      service.switchWorkspace(bad),
      (err) => err.code === 'math-lecture/bad-request',
      `非法 id 应落 math-lecture/bad-request：${JSON.stringify(bad)}`,
    );
  }
  /* 未知 id（含非法格式）→ math-lecture/not-found，details {id}，不泄露路径。 */
  for (const missing of ['ghost', '../evil', 'UPPER']) {
    await assert.rejects(service.switchWorkspace(missing), (err) => {
      assert.equal(err.code, 'math-lecture/not-found');
      assert.deepEqual(err.details, { id: missing });
      assert.equal(err.message.includes(root), false);
      return true;
    });
  }

  /* 与当前活动 id 相同：幂等返回当前快照，不重建缓存/队列/bus，不写盘。 */
  const before = {
    store: service.store,
    config: service.config,
    digest: service.digestCache,
    file: service.lectureFileCache,
    queue: service.intentQueue,
    bus: service.operationBus,
    active: service.activeWorkspace,
  };
  const same = await service.switchWorkspace('default');
  assert.deepEqual(same, snapshot);
  assert.strictEqual(service.store, before.store);
  assert.strictEqual(service.config, before.config);
  assert.strictEqual(service.digestCache, before.digest);
  assert.strictEqual(service.lectureFileCache, before.file);
  assert.strictEqual(service.intentQueue, before.queue);
  assert.strictEqual(service.operationBus, before.bus);
  assert.strictEqual(service.bus, before.bus);
  assert.strictEqual(service.activeWorkspace, before.active);
  assert.equal(fs.existsSync(path.join(root, 'data', 'sidecar', 'active-workspace.json')), false, '幂等切换不写盘');

  /* markRemote：Remote 描述符含两方法；网关形参名 listWorkspaces=[]、switchWorkspace=['id']。 */
  const methods = remoteMethods(Object.create(MathLectureService.prototype)).map((marker) => marker.method);
  assert.ok(methods.includes('listWorkspaces'));
  assert.ok(methods.includes('switchWorkspace'));
  assert.deepEqual(gatewayParameterNames(MathLectureService.prototype.listWorkspaces), []);
  assert.deepEqual(gatewayParameterNames(MathLectureService.prototype.switchWorkspace), ['id']);
  assert.equal(MathLectureService.prototype.switchWorkspace.length, 1);
  const source = fs.readFileSync(HOST_INDEX, 'utf8');
  assert.match(source, /markRemote\(MathLectureService\.prototype, 'listWorkspaces', 'listWorkspaces'\)/);
  assert.match(source, /markRemote\(MathLectureService\.prototype, 'switchWorkspace', 'switchWorkspace'\)/);
  assert.match(source, /for \(const op of \w+\.list\(\)\)/, '原注册循环形态保持');

  /* 两方法不进冻结操作注册表 / panelRemoteMethods / AI 工具面。 */
  assert.equal(
    ALL_MATH_LECTURE_OPERATION_SPECS.some((op) => op.name === 'listWorkspaces' || op.name === 'switchWorkspace'),
    false,
  );
  assert.equal(
    ALL_MATH_LECTURE_OPERATION_SPECS.some((op) => op.rpcName === 'listWorkspaces' || op.rpcName === 'switchWorkspace'),
    false,
  );
  const panel = panelRemoteMethods().map(([name]) => name);
  assert.equal(panel.includes('listWorkspaces'), false);
  assert.equal(panel.includes('switchWorkspace'), false);
  assert.equal(methods.length, HOST_RPC_COUNT + 2, 'Remote 描述符恰为冻结 host RPC + 两条 UI 专用工作区 RPC');
});

/* 与 w21 同口径的 host RPC 条数（70）：由注册表现算，不硬编码。 */
const HOST_RPC_COUNT = ALL_MATH_LECTURE_OPERATION_SPECS.filter(
  (op) => op.home === 'host' && (op.channels.includes('service') || op.channels.includes('rpc')),
).length;
