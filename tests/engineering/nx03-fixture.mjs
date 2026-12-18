/* NX-03 统一查询夹具（非 .test 文件）：三讲九题＋章表两章＋四种 sidecar，
 * 其中 l2-ex-2 正文含「洛必达」供全文分支命中。落系统临时目录，结束递归删除。 */
import fs from 'node:fs';
import path from 'node:path';

function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
}

const CHAPTER_TITLE = { c1: '极限与连续', c2: '导数与微分' };
const LECTURE_CHAPTER = { l1: 'c1', l2: 'c2', l3: 'c2' };

function exampleBlock(lecture, index) {
  const withLhopital = lecture === 'l2' && index === 2;
  return {
    id: `${lecture}-ex-${index}`,
    type: 'example',
    label: `例${lecture.slice(1)}.${index}`,
    anchor: `ex-${lecture}-${index}`,
    bodyHtml: withLhopital
      ? '<p>用 $\\lim_{x\\to 0}\\frac{\\sin x}{x}$ 验证洛必达法则的适用条件。</p>'
      : `<p>求 $f(x)=x^{${index}}$ 的导数。</p>`,
    data: { difficulty: index === 1 ? 'easy' : index === 2 ? 'medium' : 'hard', stars: '★★' },
    content: [{ k: 'html', html: '<p>解析：按幂函数求导法则。</p>' }],
  };
}

export function seedUnified(root, options = {}) {
  const index = {
    generatedAt: '2026-12-02T00:00:00.000Z',
    chapters: [
      { id: 'c1', title: CHAPTER_TITLE.c1, lectures: [1] },
      { id: 'c2', title: CHAPTER_TITLE.c2, lectures: [2, 3] },
    ],
    lectures: ['l1', 'l2', 'l3'].map((key, position) => ({
      key,
      number: position + 1,
      title: `讲次${position + 1}`,
      chapterId: LECTURE_CHAPTER[key],
      outputFile: `lecture-${key}.html`,
    })),
  };
  writeJson(path.join(root, 'out', 'data', 'manifest.json'), index);
  for (const key of ['l1', 'l2', 'l3']) {
    writeJson(path.join(root, 'src', 'content', key, 'content.json'), {
      key,
      blocks: [1, 2, 3].map((n) => exampleBlock(key, n)),
    });
  }
  writeJson(path.join(root, 'data', 'sidecar', 'wrongbook.json'), {
    schemaVersion: '1.0.0',
    kind: 'wrongbook',
    revision: 0,
    updatedAt: '2026-12-02T00:00:00.000Z',
    entries: options.wrongbook || [
      { id: 'wb-l2-l2-ex-2', lecture: 'l2', blockId: 'l2-ex-2', label: '例2.2', mastered: false },
    ],
  });
  writeJson(path.join(root, 'data', 'sidecar', 'bookmarks.json'), {
    schemaVersion: '1.0.0',
    kind: 'bookmarks',
    revision: 0,
    updatedAt: '2026-12-02T00:00:00.000Z',
    entries: options.bookmarks || [
      { id: 'bm-l1-l1-ex-1', lecture: 'l1', blockId: 'l1-ex-1', anchor: 'ex-l1-1', title: '洛必达的作用', note: '' },
    ],
  });
  writeJson(path.join(root, 'data', 'sidecar', 'marks.json'), {
    schemaVersion: '1.0.0',
    kind: 'marks',
    revision: 0,
    updatedAt: '2026-12-02T00:00:00.000Z',
    entries: options.marks || [
      {
        id: 'mk-l3-l3-ex-3',
        lecture: 'l3',
        blockId: 'l3-ex-3',
        quote: '洛必达',
        color: 'green',
        note: '条件要看清',
        createdAt: '2026-12-02T00:00:00.000Z',
      },
    ],
  });
  if (options.tags) {
    writeJson(path.join(root, 'data', 'sidecar', 'tags.json'), {
      schemaVersion: '1.0.0',
      kind: 'tags',
      revision: 0,
      updatedAt: '2026-12-02T00:00:00.000Z',
      entries: options.tags,
    });
  }
  return { index, chapterTitle: CHAPTER_TITLE };
}

/* 一条合法标签条目（targets 两讲）。 */
export function tagEntry(overrides = {}) {
  return {
    id: 'tg-1764590000000-001',
    name: '洛必达专题',
    color: 'amber',
    note: '极限题常用',
    targets: [
      { lecture: 'l2', blockId: 'l2-ex-2', addedAt: '2026-12-02T00:00:00.000Z' },
      { lecture: 'l3', addedAt: '2026-12-02T00:00:00.000Z' },
    ],
    createdAt: '2026-12-02T00:00:00.000Z',
    ...overrides,
  };
}

/* 大批书签条目（每条 title 200 字）：用于工具通道 64KiB 截断的取证。 */
export function bulkBookmarks(count) {
  return Array.from({ length: count }, (unused, index) => ({
    id: `bm-l1-bulk-${index}`,
    lecture: index % 2 === 0 ? 'l1' : 'l2',
    blockId: index % 2 === 0 ? 'l1-ex-1' : 'l2-ex-1',
    anchor: `ex-bulk-${index}`,
    title: `洛必达批量命中 ${String(index).padStart(3, '0')} ${'x'.repeat(180)}`,
    note: '',
  }));
}
