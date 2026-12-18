/* 多工作区 Host 测试共享夹具：全部落系统临时目录（mkdtemp + t.after 清理），
 * 不读写真实 data/、out/。相邻测试文件各自独立，不共享可变状态。 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { apply } from '../../src/plugin/math-lecture/index.js';

export const NOW = '2026-12-18T00:00:00.000Z';

export function makeTempRoot(t, prefix = 'mlp-workspace-') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

export function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
}

export function baseConfig(root, overrides = {}) {
  return {
    projectDir: root,
    lectureSourceDir: '',
    outDir: 'out',
    contentDir: 'src/content',
    sidecarDir: 'data/sidecar',
    ...overrides,
  };
}

/* 一讲最小内容：1 个 card（正文带 marker）+ 1 个 example（可被 digest / quiz 取到）。 */
export function lectureContent(key, marker, options = {}) {
  const blocks = [
    {
      id: `${key}-card-1`,
      type: 'card',
      parent: null,
      order: 0,
      anchor: `${key}-card-1`,
      title: `${marker} 标题`,
      content: [{ k: 'html', html: `<p>${marker} 正文 $x^2$</p>` }],
    },
  ];
  if (options.example !== false) {
    blocks.push({
      id: `${key}-ex-1`,
      type: 'example',
      parent: `${key}-card-1`,
      order: 1,
      anchor: `ex-${key}-1`,
      label: '例1.1',
      title: `${marker} 例题`,
      content: [],
      data: { difficulty: 'easy' },
    });
  }
  return { key, blocks };
}

/* 构建后双风格单文件的最小可用夹具：带 <main id="mlp-main">，可被 export.run 重渲染。 */
export function builtHtml(marker, key) {
  return `<html><body><main class="mlp-main" id="mlp-main"><p>${marker} BODY ${key}</p></main></body></html>`;
}

/* 在 root/out/<id> 种一个受管工作区：
 *   workspace.json + data/manifest.json + content/<key>/content.json + lectures/<key>.html
 * legacyFlat 只影响 HTML 位置（lectures/ 子目录 vs 旧平铺），用于回退读取用例。 */
export function seedWorkspace(root, id, options = {}) {
  const {
    name = id,
    marker = id.toUpperCase(),
    lectures = ['l1'],
    built = true,
    flat = false,
    metaId,
    workspaceJson = true,
    sourceDir = null,
    chapters = [{ id: 'ch1', title: '第一章' }],
  } = options;
  const dir = path.join(root, 'out', id);
  fs.mkdirSync(dir, { recursive: true });
  if (workspaceJson) {
    writeJson(path.join(dir, 'workspace.json'), {
      schemaVersion: '1.0.0',
      id: metaId === undefined ? id : metaId,
      name,
      sourceDir,
      lectureKeys: lectures,
      createdAt: NOW,
      updatedAt: NOW,
      generator: 'math-lecture-panel/workspace-builder',
    });
  }
  const files = {};
  if (built) {
    writeJson(path.join(dir, 'data', 'manifest.json'), {
      schemaVersion: '1.0.0',
      generatedAt: NOW,
      chapters,
      lectures: lectures.map((key, index) => ({
        number: index + 1,
        key,
        title: `${marker} ${key}`,
        chapterId: 'ch1',
        outputFile: `${key}.html`,
      })),
    });
    for (const key of lectures) {
      writeJson(path.join(dir, 'data', `manifest-${key}.json`), {
        schemaVersion: '1.0.0',
        lecture: key,
        contentHash: `hash-${marker}-${key}`,
        blocks: [],
      });
      writeJson(path.join(dir, 'content', key, 'content.json'), lectureContent(key, marker));
      const htmlFile = flat ? path.join(dir, `${key}.html`) : path.join(dir, 'lectures', `${key}.html`);
      fs.mkdirSync(path.dirname(htmlFile), { recursive: true });
      fs.writeFileSync(htmlFile, builtHtml(marker, key), 'utf8');
      files[key] = htmlFile;
    }
  }
  return {
    id,
    dir,
    name,
    marker,
    lectures,
    sidecarBase: path.join(root, 'data', 'sidecar'),
    files,
  };
}

/* 旧平铺根布局：root/out/data/manifest.json + root/out/<key>.html（无 workspace.json）。 */
export function seedLegacyRoot(root, options = {}) {
  const { marker = 'LEGACY', lectures = ['l1'], withIndex = true } = options;
  if (withIndex) {
    writeJson(path.join(root, 'out', 'data', 'manifest.json'), {
      schemaVersion: '1.0.0',
      generatedAt: NOW,
      chapters: [{ id: 'ch1', title: '第一章' }],
      lectures: lectures.map((key, index) => ({
        number: index + 1,
        key,
        title: `${marker} ${key}`,
        chapterId: 'ch1',
        outputFile: `${key}.html`,
      })),
    });
  }
  const files = {};
  for (const key of lectures) {
    fs.mkdirSync(path.join(root, 'out'), { recursive: true });
    const htmlFile = path.join(root, 'out', `${key}.html`);
    fs.writeFileSync(htmlFile, builtHtml(marker, key), 'utf8');
    files[key] = htmlFile;
  }
  return { root, marker, lectures, files };
}

/* 与 tk215 相同口径的最小 Cordis fiber 替身（rawConfig 保留解析前输入）。 */
export function makeCtx(rawConfig) {
  const state = { provided: null };
  const ctx = {
    fiber: { rawConfig },
    provide(key, service) {
      state.provided = { key, service };
      return () => {};
    },
    effect(fn) {
      const dispose = fn();
      return () => {
        if (typeof dispose === 'function') dispose();
      };
    },
    get() {
      return undefined;
    },
    inject() {
      return () => {};
    },
  };
  return { ctx, state };
}

/* apply 一个真实 MathLectureService（rawConfig 直接走 ctx.fiber.rawConfig 校验）。 */
export function applyService(t, rawConfig) {
  /* 与 DSH 0.3.0-rc.2 真机一致：原始输入里缺省的 lectureSourceDir 不显式给空串
   * （显式空串/纯空白会被 TK-153 的严格 Config 拒绝，见 tk215）。 */
  const input = { ...rawConfig };
  if (input.lectureSourceDir === '') delete input.lectureSourceDir;
  const { ctx, state } = makeCtx(input);
  apply(ctx, input);
  const service = state.provided.service;
  t.after(() => {
    try {
      service.dispose();
    } catch {
      /* 已 dispose 的队列再次 dispose 是 no-op */
    }
  });
  return service;
}

/* 经实例 operationBus 派发（与 AI 工具/远程 RPC 同一条 service 通道）。 */
export function dispatch(service, op, params = {}, extra = {}) {
  return service.operationBus.dispatch({
    v: 1,
    op,
    params,
    ctx: { caller: 'tool', traceId: 'workspace-test' },
    ...extra,
  });
}
