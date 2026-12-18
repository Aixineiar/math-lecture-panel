/* 多工作区发现、活动指针与有效配置（Host 侧，无新依赖）。
 * 契约：docs/workspaces-design.md §3.1 / §3.4 / §4。
 * 目录布局：<buildRoot>/<id>/{workspace.json,lectures/,data/,content/,export/}，
 * buildRoot = path.resolve(projectDir, outDir)，默认即 <project>/out。
 * 学习数据不进 out：default（受管或 legacy）沿用 base sidecarDir；其余工作区落
 * <baseSidecarDir>/workspaces/<id>。活动指针落 <baseSidecarDir>/active-workspace.json。 */
import fs from 'node:fs';
import path from 'node:path';
import { atomicWrite } from '../vendor/shared/atomic-write.mjs';

/* 工作区 id 严格小写安全 slug：禁止路径分隔符、空格、点开头、大写。 */
export const WORKSPACE_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
export const WORKSPACE_META_FILE = 'workspace.json';
export const ACTIVE_FILE = 'active-workspace.json';
export const WORKSPACE_SCHEMA_VERSION = '1.0.0';
const ACTIVE_SCHEMA_VERSION = '1.0.0';
const DEFAULT_WORKSPACE_NAME = '默认工作区';

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function readJsonQuietly(file) {
  try {
    return { ok: true, value: JSON.parse(fs.readFileSync(file, 'utf8')) };
  } catch (err) {
    return { ok: false, error: err };
  }
}

function loggerOf(options) {
  return options && options.logger && typeof options.logger.error === 'function' ? options.logger : null;
}

/* 索引存在性：<dir>/data/manifest.json 存在即视为 built（即使内容损坏也由后续 Store.readIndex 报错）。 */
function hasIndex(dir) {
  try {
    return fs.existsSync(path.join(dir, 'data', 'manifest.json'));
  } catch {
    return false;
  }
}

/* lectureCount 从索引安全读取：单个坏工作区不让列表失败（读失败按 0）。 */
function safeLectureCount(dir) {
  const read = readJsonQuietly(path.join(dir, 'data', 'manifest.json'));
  if (!read.ok || !isObject(read.value) || !Array.isArray(read.value.lectures)) return 0;
  return read.value.lectures.length;
}

/* 活动指针读取（容错）：缺文件 / 坏 JSON / 非法结构一律 null。 */
export function readActiveWorkspaceId(baseSidecarDir) {
  if (typeof baseSidecarDir !== 'string' || baseSidecarDir === '') return null;
  const read = readJsonQuietly(path.join(baseSidecarDir, ACTIVE_FILE));
  if (!read.ok || !isObject(read.value)) return null;
  const id = read.value.activeId;
  if (typeof id !== 'string' || !WORKSPACE_ID_RE.test(id)) return null;
  return id;
}

/* 活动指针原子写：只在成功切换后调用；写失败由调用方记录日志（不回滚内存切换）。 */
export function writeActiveWorkspaceId(baseSidecarDir, id) {
  if (typeof baseSidecarDir !== 'string' || baseSidecarDir === '') {
    throw new TypeError('writeActiveWorkspaceId requires baseSidecarDir');
  }
  if (typeof id !== 'string' || !WORKSPACE_ID_RE.test(id)) {
    throw new TypeError(`writeActiveWorkspaceId: invalid workspace id ${JSON.stringify(id)}`);
  }
  const payload = {
    schemaVersion: ACTIVE_SCHEMA_VERSION,
    activeId: id,
    updatedAt: new Date().toISOString(),
  };
  fs.mkdirSync(baseSidecarDir, { recursive: true });
  atomicWrite(path.join(baseSidecarDir, ACTIVE_FILE), JSON.stringify(payload, null, 2));
  return payload;
}

/* 工作区发现：
 * - 受管：buildRoot 直接子目录（非符号链接目录）+ 合法 workspace.json；id 必须为目录名，name 仅展示；
 * - legacy 合成 default：buildRoot/data/manifest.json 存在且没有受管 default；
 * - 全空兜底：没有任何受管工作区且 legacy 索引不存在时返回未构建的合成 default；
 * - 排序：default 优先，其余按 id 升序；activeId 校验指针，失效则回落 default / 第一个。
 * 返回的内部描述符带绝对 dir（不直接暴露给 Client；workspaceSnapshot 只投影公开五键）。 */
export function discoverWorkspaces(baseConfig, options = {}) {
  const projectDir = baseConfig.projectDir;
  const buildRoot = path.resolve(projectDir, baseConfig.outDir);
  const baseSidecarDir = path.resolve(projectDir, baseConfig.sidecarDir);
  const logger = loggerOf(options);
  const workspaces = [];

  let entries = [];
  try {
    entries = fs.readdirSync(buildRoot, { withFileTypes: true });
  } catch {
    entries = [];
  }
  for (const entry of entries) {
    /* Dirent.isDirectory() 对符号链接为 false：拒绝 outRoot 内指向外部的链接工作区。 */
    if (!entry.isDirectory()) continue;
    const id = entry.name;
    if (!WORKSPACE_ID_RE.test(id)) continue;
    const dir = path.join(buildRoot, id);
    const read = readJsonQuietly(path.join(dir, WORKSPACE_META_FILE));
    if (!read.ok) {
      /* workspace.json 缺失（ENOENT）静默跳过；损坏的 JSON 记日志并跳过。 */
      if (!read.error || read.error.code !== 'ENOENT') {
        if (logger) logger.error('invalid workspace metadata, skipped', { id, reason: 'unreadable-json' });
      }
      continue;
    }
    const meta = read.value;
    if (!isObject(meta)) {
      if (logger) logger.error('invalid workspace metadata, skipped', { id, reason: 'not-an-object' });
      continue;
    }
    /* id 与目录名不一致按无效工作区处理（跳过），不信任元数据里的 id。 */
    if (meta.id !== undefined && meta.id !== id) {
      if (logger) logger.error('invalid workspace metadata, skipped', { id, reason: 'id-mismatch' });
      continue;
    }
    const name = typeof meta.name === 'string' && meta.name.trim() !== '' ? meta.name.trim() : id;
    const sourceDir = typeof meta.sourceDir === 'string' && meta.sourceDir.trim() !== '' ? meta.sourceDir : null;
    const built = hasIndex(dir);
    workspaces.push({
      id,
      name,
      dir,
      legacy: false,
      built,
      lectureCount: built ? safeLectureCount(dir) : 0,
      sourceDir,
    });
  }

  const hasManagedDefault = workspaces.some((workspace) => workspace.id === 'default');
  const hasLegacyIndex = hasIndex(buildRoot);
  if (!hasManagedDefault && hasLegacyIndex) {
    workspaces.push({
      id: 'default',
      name: DEFAULT_WORKSPACE_NAME,
      dir: buildRoot,
      legacy: true,
      built: true,
      lectureCount: safeLectureCount(buildRoot),
      sourceDir: null,
    });
  } else if (workspaces.length === 0) {
    /* 全空兜底：根 out 不存在（测试环境/旧安装）也保证有一个可用的 default 描述符。 */
    workspaces.push({
      id: 'default',
      name: DEFAULT_WORKSPACE_NAME,
      dir: buildRoot,
      legacy: true,
      built: false,
      lectureCount: 0,
      sourceDir: null,
    });
  }

  workspaces.sort((a, b) => {
    if (a.id === b.id) return 0;
    if (a.id === 'default') return -1;
    if (b.id === 'default') return 1;
    return a.id < b.id ? -1 : 1;
  });

  const pointer = readActiveWorkspaceId(baseSidecarDir);
  let activeId = '';
  if (pointer && workspaces.some((workspace) => workspace.id === pointer)) activeId = pointer;
  else if (workspaces.some((workspace) => workspace.id === 'default')) activeId = 'default';
  else if (workspaces.length > 0) activeId = workspaces[0].id;

  return { buildRoot, baseSidecarDir, workspaces, activeId };
}

/* 公开快照投影：内部字段（dir/sourceDir）不直接返回 Client。 */
export function publicWorkspaceInfo(descriptor) {
  return {
    id: descriptor.id,
    name: descriptor.name,
    built: descriptor.built === true,
    lectureCount: descriptor.lectureCount,
    legacy: descriptor.legacy === true,
  };
}

export function snapshotFromDiscovery(discovery, activeId = discovery.activeId) {
  return { activeId, workspaces: discovery.workspaces.map(publicWorkspaceInfo) };
}

/* 有效五键配置：
 * - legacy 合成 default（含全空兜底）：基础五键原样；
 * - 受管 <id>：outDir 相对 projectDir 指向 <outRoot>/<id>，contentDir 指向 <ws>/content，
 *   sidecarDir 由 id 分叉（default 沿用 base；其余 <baseSidecar>/workspaces/<id>），
 *   lectureSourceDir 优先用 workspace.json.sourceDir（仅识别默认目录用），否则回落 base。 */
export function effectiveConfigFor(descriptor, baseConfig) {
  const projectDir = baseConfig.projectDir;
  if (!descriptor || descriptor.legacy === true || typeof descriptor.dir !== 'string') {
    return {
      projectDir,
      lectureSourceDir: baseConfig.lectureSourceDir,
      outDir: baseConfig.outDir,
      contentDir: baseConfig.contentDir,
      sidecarDir: baseConfig.sidecarDir,
    };
  }
  const baseSidecarDir = path.resolve(projectDir, baseConfig.sidecarDir);
  const outDir = path.relative(projectDir, descriptor.dir);
  const sidecarDir =
    descriptor.id === 'default' ? baseConfig.sidecarDir : path.join(baseSidecarDir, 'workspaces', descriptor.id);
  return {
    projectDir,
    lectureSourceDir: descriptor.sourceDir || baseConfig.lectureSourceDir,
    outDir,
    contentDir: path.join(outDir, 'content'),
    sidecarDir,
  };
}

/* 一次现发现 + 公开快照（listWorkspaces 的纯函数底座；不写盘）。 */
export function workspaceSnapshot(baseConfig, options = {}) {
  return snapshotFromDiscovery(discoverWorkspaces(baseConfig, options));
}

/* Service 持有的工作区管理器：baseConfig 永不修改；每次 list/resolve 现发现。 */
export function createWorkspaceManager(baseConfig, options = {}) {
  const base = { ...baseConfig };
  return {
    baseConfig: base,
    buildRoot: path.resolve(base.projectDir, base.outDir),
    baseSidecarDir: path.resolve(base.projectDir, base.sidecarDir),
    list() {
      return discoverWorkspaces(base, options);
    },
    resolve(id) {
      if (typeof id !== 'string' || !WORKSPACE_ID_RE.test(id)) return null;
      const discovery = discoverWorkspaces(base, options);
      return discovery.workspaces.find((workspace) => workspace.id === id) || null;
    },
  };
}
