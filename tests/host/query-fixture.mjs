/* 夹具 helper：在 tests/.tmp/ 下构造最小 Store 数据（out/data/manifest.json + manifest-l{N}.json
 * + src/content/l{N}/content.json），结构对齐真实构建产物，供 query/recognition 域测试复用。
 * 落盘按 ST-18 唯一命名的子目录（<前缀>-<pid-时间-序号-随机>/，每跑留一目录、不保证结束清理）；
 * 严禁写 data/ 运行时目录。 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from '../../src/plugin/math-lecture/lib/store.mjs';

/* ST-09：夹具根原用 process.cwd() 推导，从非仓库根 cwd 跑依赖本夹具的用例时，测试会在调用目录下
 * 另建 tests/.tmp（污染且与仓库内夹具不是同一棵树）。按本文件位置推导仓库根，任何 cwd 都落仓库内
 * tests/.tmp（写法同 ST-07 已修的 store-fixture repoRoot）。 */
const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
export const TMP_ROOT = path.join(repoRoot, 'tests', '.tmp');

export function cleanFixture(root) {
  fs.rmSync(root, { recursive: true, force: true });
}

/* ST-13：夹具根按每次运行唯一。
 * tests/.tmp 下的固定名子目录是同一测试文件被多进程并发运行时的共享命名空间：一方
 * cleanFixture 会把另一方正在构造/读取的 out/data 删掉（实测 ENOTEMPTY / ENOENT / 数据串扰）。
 * 前缀沿用原夹具名便于识别与残留排查，后缀 pid + 时间 + 序号 + 随机保证跨进程/重复调用唯一。
 * 只返回路径、不预先建目录：调用方沿用 cleanFixture → makeFixture/writeFixture 的既有建删语义，
 * 「断言目录不存在」的用例（如 tk040-missing）也可直接使用。 */
let fixtureSeq = 0;
export function uniqueFixtureRoot(prefix) {
  fixtureSeq += 1;
  const tag = `${process.pid}-${Date.now().toString(36)}-${fixtureSeq}-${Math.random().toString(36).slice(2, 6)}`;
  return path.join(TMP_ROOT, `${prefix}-${tag}`);
}

/* 讲次对象:
 * { number, key, title, chapterId, examples: [{id, anchor, label, title, difficulty, stars, bodyHtml, solutionAnchor}],
 *   notes: [{id, title, html}], answers: [{id, parent, title, html}] }
 */
export function makeFixture(root, lectures) {
  fs.mkdirSync(path.join(root, 'out', 'data'), { recursive: true });
  fs.mkdirSync(path.join(root, 'src', 'content'), { recursive: true });
  const index = { lectures: [], chapters: [] };

  for (const lec of lectures) {
    const blocks = [];
    for (const ex of lec.examples || []) {
      blocks.push({
        id: `${lec.key}-${ex.id}`,
        type: 'example',
        parent: `${lec.key}-s0`,
        order: 1,
        anchor: ex.anchor || ex.id,
        title: ex.label,
        sourceAnchor: ex.anchor || ex.id,
        label: ex.label,
        bodyHtml: ex.bodyHtml || '',
        data: {
          difficulty: ex.difficulty || 'easy',
          stars: ex.stars || '',
          ...(ex.solutionAnchor ? { solutionAnchor: ex.solutionAnchor } : {}),
        },
      });
    }
    for (const nt of lec.notes || []) {
      blocks.push({
        id: `${lec.key}-${nt.id}`,
        type: 'note',
        parent: `${lec.key}-s0`,
        order: 2,
        anchor: nt.id,
        title: nt.title || 'note',
        sourceAnchor: null,
        content: [{ k: 'html', html: nt.html }],
      });
    }
    for (const an of lec.answers || []) {
      blocks.push({
        id: `${lec.key}-${an.id}`,
        type: 'answer',
        parent: `${lec.key}-${an.parent || `${lec.key}-s0`}`,
        order: 0,
        anchor: an.id,
        title: an.title || '解析',
        sourceAnchor: null,
        content: [{ k: 'html', html: an.html }],
      });
    }

    const manifestBlocks = blocks.map((b) => ({
      id: b.id,
      type: b.type,
      parent: b.parent,
      order: b.order,
      anchor: b.anchor,
      title: b.title,
      label: b.label,
      data: b.data || {},
      contentHash: 'sha256:0',
    }));
    fs.writeFileSync(
      path.join(root, 'out', 'data', `manifest-${lec.key}.json`),
      JSON.stringify({
        schemaVersion: '1.0.0',
        lecture: { number: lec.number, key: lec.key, title: lec.title, chapterId: lec.chapterId || '' },
        blocks: manifestBlocks,
      }),
    );
    fs.mkdirSync(path.join(root, 'src', 'content', lec.key), { recursive: true });
    fs.writeFileSync(path.join(root, 'src', 'content', lec.key, 'content.json'), JSON.stringify({ blocks }));
    index.lectures.push({
      number: lec.number,
      key: lec.key,
      title: lec.title,
      chapterId: lec.chapterId || '',
      sourceFile: `第${lec.number}讲.html`,
      outputFile: `第${lec.number}讲.html`,
      manifestFile: `manifest-${lec.key}.json`,
      blockCount: blocks.length,
      exampleCount: (lec.examples || []).length,
    });
  }
  fs.writeFileSync(path.join(root, 'out', 'data', 'manifest.json'), JSON.stringify(index));
  return new Store({ projectDir: root, outDir: 'out', contentDir: 'src/content', sidecarDir: 'data/sidecar' });
}

/* 构造规模夹具：每讲 examples 条例题；返回 { store, root }。 */
export function makeScaleFixture(root, lectureCount, examplesPerLecture, opts = {}) {
  const lectures = [];
  for (let n = 1; n <= lectureCount; n++) {
    const examples = [];
    for (let e = 1; e <= examplesPerLecture; e++) {
      examples.push({
        id: `ex${n}-${e}`,
        anchor: `ex${n}-${e}`,
        label: `例${n}.${e}`,
        title: `例${n}.${e}`,
        difficulty: ['easy', 'medium', 'hard'][e % 3],
        bodyHtml: `<p>第${n}讲例题 ${e} 内容。</p>`,
      });
    }
    lectures.push({ number: n, key: `l${n}`, title: `讲${n}`, chapterId: 'ch1', examples, notes: [], answers: [] });
  }
  if (opts.notes) Object.assign(lectures[0], opts.notes(lectures[0]));
  const store = makeFixture(root, lectures);
  return { store, root };
}
