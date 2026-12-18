/* 多工作区构建器共享实现（docs/workspaces-design.md §2）。
 *
 * 低层 build.mjs 的 --out / --manifest-dir 语义保持不变（直接落盘目录）；本模块是“工作区布局层”：
 *   <outRoot>/<id>/
 *     workspace.json
 *     lectures/<outputFile>.html
 *     data/manifest.json / manifest-l<N>.json / missing-figures-l<N>.json
 *     content/l<N>/content.json
 *
 * 规则：
 *  - id 必须匹配 WORKSPACE_ID_RE；在任何写盘之前校验。name 只进 workspace.json，绝不参与路径。
 *  - --content <已抽取内容根> 或 --source <原始 HTML 目录> 二选一。
 *  - 所有构建先落到 <outRoot>/.staging-<id>-<pid>-<stamp>/；全部成功后才替换该工作区的
 *    content/lectures/data 三个生成目录并原子写 workspace.json。失败只清理暂存区。
 *  - 绝不 rmSync(<ws>) 或 rmSync(outRoot)；不触碰 <ws>/sidecar、项目 sidecar 或用户数据。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { recognizeFolder } from '../../../src/shared/recognition.mjs';
import { atomicWrite } from '../../../src/shared/atomic-write.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(__dirname, '../../..');

/* 与 Host 的 Workspace 发现规则同一口径（workspaces design §2.1）。 */
export const WORKSPACE_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
export const WORKSPACE_META_FILE = 'workspace.json';
export const WORKSPACE_SCHEMA_VERSION = '1.0.0';
export const WORKSPACE_GENERATOR = 'math-lecture-panel/workspace-builder';
/* 重建时被整体替换的已知生成目录；sidecar 等任何其他目录/文件永不在此列。 */
export const GENERATED_DIRS = ['content', 'lectures', 'data'];

const LECTURE_DIR_RE = /^l([1-9]\d*)$/;
const CHILD_OUTPUT_LIMIT = 6000;

export class WorkspaceBuildError extends Error {
  constructor(message, extra) {
    super(message);
    this.name = 'WorkspaceBuildError';
    if (extra && typeof extra === 'object') Object.assign(this, extra);
  }
}

export function assertWorkspaceId(id) {
  if (typeof id !== 'string' || !WORKSPACE_ID_RE.test(id)) {
    throw new WorkspaceBuildError(
      `非法工作区 id：${JSON.stringify(id)}。须匹配 ${WORKSPACE_ID_RE}（小写字母/数字开头，仅小写字母、数字、-、_，1–64 位；禁止路径分隔符、空格与点开头）。`,
    );
  }
  return id;
}

function cleanString(value, label) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new WorkspaceBuildError(`${label}必须是非空字符串。`);
  }
  return value.trim();
}

function normalizeOptions(raw = {}) {
  if (!raw || typeof raw !== 'object') throw new WorkspaceBuildError('buildWorkspace 选项必须是对象。');
  const projectRoot = raw.projectRoot ? path.resolve(String(raw.projectRoot)) : REPO_ROOT;

  /* id 最先校验：非法 id 不得产生任何目录/文件，也不得触发内容或源目录读取。 */
  const id = assertWorkspaceId(raw.id);

  let name;
  if (raw.name === undefined || raw.name === null) name = id;
  else name = cleanString(raw.name, 'name ');

  const hasContent = raw.contentDir !== undefined && raw.contentDir !== null && raw.contentDir !== '';
  const hasSource = raw.sourceDir !== undefined && raw.sourceDir !== null && raw.sourceDir !== '';
  if (hasContent === hasSource) {
    throw new WorkspaceBuildError('必须且只能提供 contentDir（--content）或 sourceDir（--source）之一。');
  }
  const contentDir = hasContent ? path.resolve(projectRoot, cleanString(raw.contentDir, 'contentDir ')) : null;
  const sourceDir = hasSource ? path.resolve(projectRoot, cleanString(raw.sourceDir, 'sourceDir ')) : null;

  const outRaw = raw.outRoot === undefined || raw.outRoot === null || raw.outRoot === '' ? 'out' : raw.outRoot;
  const outRoot = path.resolve(projectRoot, cleanString(outRaw, 'outRoot '));

  return { id, name, projectRoot, outRoot, contentDir, sourceDir };
}

/* 列出内容根下的 l<N>/content.json；无有效讲义或目录缺 content.json 即失败。 */
export function listContentLectures(contentDir) {
  if (!fs.existsSync(contentDir) || !fs.statSync(contentDir).isDirectory()) {
    throw new WorkspaceBuildError(`内容目录不存在或不是目录：${contentDir}`);
  }
  const lectures = [];
  for (const entry of fs.readdirSync(contentDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const matched = LECTURE_DIR_RE.exec(entry.name);
    if (!matched) continue;
    const key = entry.name;
    const contentFile = path.join(contentDir, key, 'content.json');
    if (!fs.existsSync(contentFile) || !fs.statSync(contentFile).isFile()) {
      throw new WorkspaceBuildError(`内容目录 ${contentDir} 的 ${key} 缺少 content.json。`);
    }
    lectures.push({ key, number: Number(matched[1]), contentFile });
  }
  lectures.sort((a, b) => a.number - b.number || a.key.localeCompare(b.key));
  if (!lectures.length) {
    throw new WorkspaceBuildError(`内容目录没有可构建的讲义（需要 l<N>/content.json）：${contentDir}`);
  }
  return lectures;
}

function readProjectChapters(projectRoot) {
  const file = path.join(projectRoot, 'schema', 'chapters.json');
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    throw new WorkspaceBuildError(`无法读取章表 ${file}：${err.message}`);
  }
  if (!parsed || !Array.isArray(parsed.chapters)) {
    throw new WorkspaceBuildError(`章表格式非法（缺少 chapters 数组）：${file}`);
  }
  return parsed.chapters;
}

function recognizeSource(sourceDir, projectRoot) {
  if (!fs.existsSync(sourceDir) || !fs.statSync(sourceDir).isDirectory()) {
    throw new WorkspaceBuildError(`原始 HTML 目录不存在或不是目录：${sourceDir}`);
  }
  const chapters = readProjectChapters(projectRoot);
  let report;
  try {
    report = recognizeFolder(sourceDir, chapters);
  } catch (err) {
    throw new WorkspaceBuildError(`识别原始目录失败（${sourceDir}）：${err.message}`);
  }
  if (report.error) {
    throw new WorkspaceBuildError(`识别原始目录失败（${report.error}）：${sourceDir}`);
  }
  if (!Array.isArray(report.lectures) || report.lectures.length === 0) {
    throw new WorkspaceBuildError(`未从原始 HTML 目录识别到任何讲义（需符合“第N讲”命名规则）：${sourceDir}`);
  }
  return report.lectures.map((lecture) => ({ key: lecture.key, number: lecture.number, file: lecture.file }));
}

function tailOutput(text) {
  const value = String(text || '').trim();
  if (value.length <= CHILD_OUTPUT_LIMIT) return value;
  return value.slice(0, 1500) + '\n…（中间输出已省略）…\n' + value.slice(-(CHILD_OUTPUT_LIMIT - 1500));
}

function runNodeScript(script, args, { projectRoot, label }) {
  if (!fs.existsSync(script)) throw new WorkspaceBuildError(`缺少构建脚本：${script}`);
  const result = spawnSync(process.execPath, [script, ...args], {
    cwd: projectRoot,
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 32 * 1024 * 1024,
  });
  if (result.error) {
    throw new WorkspaceBuildError(`${label} 启动失败：${result.error.message}`);
  }
  if (result.status !== 0) {
    const detail = tailOutput([result.stderr, result.stdout].filter(Boolean).join('\n'));
    throw new WorkspaceBuildError(
      `${label} 失败（exit ${result.status === null ? result.signal : result.status}）` +
        (detail ? `：\n${detail}` : '（无输出）'),
    );
  }
  return result;
}

function snapshotLectureKeys(index) {
  return index.lectures.map((entry) => ({ key: entry.key, number: entry.number }));
}

function validateStagedOutput(stage, expectedLectures) {
  const { stageContent, stageLectures, stageData } = stage;
  const stagedLectures = listContentLectures(stageContent);
  const expectedKeys = expectedLectures.map((lecture) => lecture.key).sort();
  const stagedKeys = stagedLectures.map((lecture) => lecture.key).sort();
  if (expectedKeys.length !== stagedKeys.length || expectedKeys.some((key, i) => key !== stagedKeys[i])) {
    throw new WorkspaceBuildError(
      `暂存内容与输入讲义不一致：期望 [${expectedKeys.join(', ')}]，实际 [${stagedKeys.join(', ')}]。`,
    );
  }

  const indexPath = path.join(stageData, 'manifest.json');
  let index;
  try {
    index = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
  } catch (err) {
    throw new WorkspaceBuildError(`暂存构建缺少可读的 data/manifest.json：${err.message}`);
  }
  if (!index || !Array.isArray(index.lectures)) {
    throw new WorkspaceBuildError('暂存构建的 data/manifest.json 缺少 lectures 数组。');
  }

  const builtKeys = index.lectures.map((entry) => entry.key).sort();
  if (builtKeys.length !== expectedKeys.length || builtKeys.some((key, i) => key !== expectedKeys[i])) {
    throw new WorkspaceBuildError(
      `构建索引与输入讲义不一致：期望 [${expectedKeys.join(', ')}]，实际 [${builtKeys.join(', ')}]。` +
        '请检查各讲 content.json 的 lecture.key 是否与目录 l<N> 一致。',
    );
  }
  for (const entry of index.lectures) {
    const outputFile = entry.outputFile;
    if (
      typeof outputFile !== 'string' ||
      !outputFile ||
      outputFile !== path.basename(outputFile) ||
      outputFile === '.' ||
      outputFile === '..' ||
      /[\\/]/.test(outputFile)
    ) {
      throw new WorkspaceBuildError(`索引条目的 outputFile 不是纯文件名：${JSON.stringify(outputFile)}`);
    }
    const htmlPath = path.join(stageLectures, outputFile);
    if (!fs.existsSync(htmlPath) || !fs.statSync(htmlPath).isFile()) {
      throw new WorkspaceBuildError(`构建索引指向的正文不存在：lectures/${outputFile}`);
    }
    const manifestName = entry.manifestFile || `manifest-${entry.key}.json`;
    if (!fs.existsSync(path.join(stageData, manifestName))) {
      throw new WorkspaceBuildError(`缺少单讲清单：data/${manifestName}`);
    }
    const missingName = `missing-figures-${entry.key}.json`;
    if (!fs.existsSync(path.join(stageData, missingName))) {
      throw new WorkspaceBuildError(`缺少单讲缺图清单：data/${missingName}`);
    }
  }
  return index;
}

function readExistingCreatedAt(metaPath) {
  try {
    const raw = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    if (raw && typeof raw.createdAt === 'string' && raw.createdAt.trim()) return raw.createdAt;
  } catch {
    /* 首次构建或旧元数据损坏：不保留 createdAt，不影响构建。 */
  }
  return null;
}

/* 提交阶段：仅替换已知生成目录，最后原子写 workspace.json；任何一步失败按逆序回滚。
 * 返回 warnings（旧目录备份清理失败仅告警，不让已成功的构建失败）。 */
function commitWorkspace(stageDir, workspaceDir, meta) {
  const warnings = [];
  const tx = `${process.pid}-${Date.now().toString(36)}-${randomBytes(4).toString('hex')}`;
  const entries = [];
  fs.mkdirSync(workspaceDir, { recursive: true });
  try {
    for (const name of GENERATED_DIRS) {
      const source = path.join(stageDir, name);
      const target = path.join(workspaceDir, name);
      const backup = path.join(workspaceDir, `.backup-${name}-${tx}`);
      const item = { name, target, backup: null, placed: false };
      entries.push(item);
      if (fs.existsSync(target)) {
        fs.renameSync(target, backup);
        item.backup = backup;
      }
      fs.renameSync(source, target);
      item.placed = true;
    }
    atomicWrite(path.join(workspaceDir, WORKSPACE_META_FILE), JSON.stringify(meta, null, 2) + '\n');
  } catch (err) {
    const rollbackErrors = [];
    for (const item of [...entries].reverse()) {
      try {
        if (item.placed && fs.existsSync(item.target)) {
          /* 只删除本次刚从暂存区移入的生成目录，不触碰任何其他数据。 */
          fs.rmSync(item.target, { recursive: true, force: true });
        }
        if (item.backup) {
          if (fs.existsSync(item.target)) {
            throw new Error(`回滚目标已存在，无法恢复旧 ${item.name}：${item.target}`);
          }
          fs.renameSync(item.backup, item.target);
        }
      } catch (rollbackErr) {
        rollbackErrors.push(rollbackErr);
      }
    }
    const message =
      `提交工作区失败：${err.message}` +
      (rollbackErrors.length ? `；回滚未完整完成（${rollbackErrors.length} 项）` : '');
    throw new WorkspaceBuildError(message, { cause: err, rollbackErrors });
  }
  for (const item of entries) {
    if (!item.backup) continue;
    try {
      fs.rmSync(item.backup, { recursive: true, force: true });
    } catch (err) {
      warnings.push(`旧生成目录备份清理失败（${path.basename(item.backup)}）：${err.message}`);
    }
  }
  return warnings;
}

/* 构建一个工作区，返回摘要对象；失败抛 WorkspaceBuildError（校验/识别/构建/提交）。 */
export function buildWorkspace(rawOptions = {}) {
  const options = normalizeOptions(rawOptions);
  const { id, name, projectRoot, outRoot, contentDir, sourceDir } = options;
  const mode = contentDir ? 'content' : 'source';

  /* 输入校验/识别全部在首次写盘之前完成。 */
  let inputLectures = [];
  let recognized = [];
  if (mode === 'content') {
    inputLectures = listContentLectures(contentDir);
  } else {
    recognized = recognizeSource(sourceDir, projectRoot);
    inputLectures = recognized.map((lecture) => ({ key: lecture.key, number: lecture.number }));
  }
  if (fs.existsSync(outRoot) && !fs.statSync(outRoot).isDirectory()) {
    throw new WorkspaceBuildError(`输出根不是目录：${outRoot}`);
  }

  const buildScript = path.join(projectRoot, 'src', 'template', 'build', 'build.mjs');
  const extractScript = path.join(projectRoot, 'src', 'template', 'build', 'extract.mjs');
  const workspaceDir = path.join(outRoot, id);
  const stamp = `${Date.now().toString(36)}-${randomBytes(4).toString('hex')}`;
  const stageDir = path.join(outRoot, `.staging-${id}-${process.pid}-${stamp}`);
  const stage = {
    dir: stageDir,
    content: path.join(stageDir, 'content'),
    lectures: path.join(stageDir, 'lectures'),
    data: path.join(stageDir, 'data'),
  };
  const stageContent = stage.content;
  const stageLectures = stage.lectures;
  const stageData = stage.data;
  let createdStage = false;
  const warnings = [];

  try {
    fs.mkdirSync(outRoot, { recursive: true });
    fs.mkdirSync(stageDir);
    createdStage = true;
    fs.mkdirSync(stageContent);
    fs.mkdirSync(stageLectures);
    fs.mkdirSync(stageData);

    if (mode === 'content') {
      /* 内容复制进工作区，使运行/读取自包含；只复制本次识别的 l<N> 目录。 */
      for (const lecture of inputLectures) {
        fs.cpSync(path.join(contentDir, lecture.key), path.join(stageContent, lecture.key), {
          recursive: true,
          dereference: true,
        });
      }
    } else {
      /* 原始 HTML 目录只读；抽取产物写暂存区，不写 src/content。 */
      for (const lecture of recognized) {
        runNodeScript(
          extractScript,
          ['--source', path.join(sourceDir, lecture.file), '--out', stageContent, '--lecture', String(lecture.number)],
          { projectRoot, label: `抽取 ${lecture.key}（${lecture.file}）` },
        );
      }
    }

    const stagedLectures = listContentLectures(stageContent);
    for (const lecture of stagedLectures) {
      runNodeScript(
        buildScript,
        [
          '--dual',
          '--content',
          path.join(stageContent, lecture.key),
          '--out',
          stageLectures,
          '--manifest-dir',
          stageData,
        ],
        { projectRoot, label: `构建 ${lecture.key}` },
      );
    }

    const index = validateStagedOutput(
      { stageContent, stageLectures, stageData },
      inputLectures.map((lecture) => ({ key: lecture.key, number: lecture.number })),
    );

    const now = new Date().toISOString();
    const metaPath = path.join(workspaceDir, WORKSPACE_META_FILE);
    const createdAt = readExistingCreatedAt(metaPath) || now;
    const lectureKeys = snapshotLectureKeys(index)
      .sort((a, b) => a.number - b.number || a.key.localeCompare(b.key))
      .map((lecture) => lecture.key);
    const meta = {
      schemaVersion: WORKSPACE_SCHEMA_VERSION,
      id,
      name,
      sourceDir: mode === 'source' ? sourceDir : null,
      lectureKeys,
      createdAt,
      updatedAt: now,
      generator: WORKSPACE_GENERATOR,
    };

    warnings.push(...commitWorkspace(stageDir, workspaceDir, meta));

    return {
      id,
      name,
      mode,
      outRoot,
      workspaceDir,
      workspaceJson: metaPath,
      sourceDir: meta.sourceDir,
      lectureKeys,
      lectures: index.lectures.length,
      createdAt,
      updatedAt: now,
      warnings,
    };
  } catch (err) {
    if (err instanceof WorkspaceBuildError) throw err;
    throw new WorkspaceBuildError(`工作区构建失败（${id}）：${err.message}`, { cause: err });
  } finally {
    /* 失败只清理本次暂存目录；成功时 content/lectures/data 已被移走，剩余空壳同样清理。 */
    if (createdStage) {
      try {
        fs.rmSync(stageDir, { recursive: true, force: true });
      } catch (err) {
        warnings.push(`暂存目录清理失败（${path.basename(stageDir)}）：${err.message}`);
      }
    }
  }
}
