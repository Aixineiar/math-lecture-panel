/* TK-169 S1–S3 验收：subject 三层骨架、12 硬编码收敛、E11 识别规则供值。
 * 核心判据（D138）：值冻结面「派生结果===现值」——PANEL_ID/NS/SIDECAR_KINDS/识别正则/
 * 汇总标题模板/错误前缀派生结果与改造前字面量逐字一致；描述符是唯一单源。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { MATH_SUBJECT } from '../../src/math/subject.mjs';
import {
  SubjectSchema,
  registerSubject,
  recognitionRulesOf,
  digestCopyOf,
  fallbackSubject,
  derivePanelId,
  deriveNamespace,
  deriveErrorPrefix,
  subjectIdOf,
} from '../../src/engine/node/subject.mjs';
import { LECTURE_FILE_RE, LECTURE_TEXT_RE, stripLecturePrefix, DIFFICULTY_LABEL } from '../../src/shared/constants.mjs';
import { cnToNumber } from '../../src/shared/recognition.mjs';
import { SIDECAR_KINDS } from '../../src/plugin/math-lecture/lib/store.mjs';
import { PREFIX, errorCode } from '../../src/shared/errors.mjs';
import { operationCode, OperationError } from '../../src/engine/node/ai-bus.mjs';

test('S1 描述符过 zod schema 注册，实例值即收敛单源', () => {
  assert.equal(registerSubject(MATH_SUBJECT).id, 'math-lecture');
  assert.throws(() => registerSubject({ id: 'Bad_Id' }), /invalid subject descriptor/);
});

test('S2⑩ PANEL_ID/NS 派生机制：派生结果===冻结现值（D138 Q6）', () => {
  assert.equal(derivePanelId(MATH_SUBJECT.id), 'math-lecture');
  assert.equal(deriveNamespace(MATH_SUBJECT.id), 'math-lecture.panel');
  assert.equal(MATH_SUBJECT.id, 'math-lecture');
});

test('S2⑥ 识别正则派生：source 与值冻结口径逐字一致', () => {
  assert.equal(LECTURE_FILE_RE.source, '第(\\d+)讲');
  assert.equal(LECTURE_TEXT_RE.source, '第\\s*([0-9一二两三四五六七八九十]+)\\s*讲');
  assert.equal(LECTURE_FILE_RE.test('第3讲_x'), true);
  assert.equal(LECTURE_FILE_RE.test('讲义x'), false);
});

test('S2⑥ 剥离前缀派生：容空白口径不回归（TK-14 原判据）', () => {
  assert.equal(stripLecturePrefix('第 3 讲 · 极限与连续'), '极限与连续');
  assert.equal(stripLecturePrefix('第3讲·极限与连续'), '极限与连续');
  assert.equal(stripLecturePrefix('第三讲 · 无编号剥不掉'), '第三讲 · 无编号剥不掉');
});

test('S2⑦ 中文数字表参数化：cn 表值与改造前逐字一致，未知表显式报错', () => {
  assert.equal(cnToNumber('十'), 10);
  assert.equal(cnToNumber('二十三'), 23);
  assert.equal(cnToNumber('两'), 2);
  assert.equal(cnToNumber('7'), 7);
  assert.equal(cnToNumber('百'), null);
  assert.throws(() => cnToNumber('一', 'en'), /unknown numberWords table/);
});

test('S2⑨ SIDECAR_KINDS 派生：旧六 kind 前缀逐字保持，NX-01 追加 collections/tags 至八', () => {
  /* D138 冻结的是旧六 kind 逐字与顺序；NX-01（规格 §3.2＋D125 N1）授权只增两值，
   * 故此处演化为「旧六前缀不变＋追加两项」，追加项与顺序一并锁定。 */
  assert.deepEqual([...SIDECAR_KINDS].slice(0, 6), [
    'wrongbook',
    'bookmarks',
    'marks',
    'progress',
    'edit-overlay',
    'drag-overlay',
  ]);
  assert.deepEqual(
    [...SIDECAR_KINDS],
    ['wrongbook', 'bookmarks', 'marks', 'progress', 'edit-overlay', 'drag-overlay', 'collections', 'tags'],
  );
  assert.ok(Object.isFrozen(SIDECAR_KINDS));
});

test('S2⑨ 错误前缀派生：business 前缀 === math-lecture（6 码冻结面）', () => {
  assert.equal(deriveErrorPrefix(MATH_SUBJECT.id), 'math-lecture');
  assert.equal(PREFIX.BUSINESS, 'math-lecture');
  assert.equal(errorCode(PREFIX.BUSINESS, 'not-found'), 'math-lecture/not-found');
  assert.equal(operationCode('not-found'), 'math-lecture/not-found');
  const err = new OperationError('not-found', 'x');
  assert.equal(err.code, 'math-lecture/not-found');
});

test('S2⑧ 汇总标题/描述模板插值：结果与改造前字面量逐字一致', () => {
  const copy = digestCopyOf(MATH_SUBJECT);
  const fill = (tpl) =>
    tpl
      .split('{count}')
      .join('400')
      .split('{scope}')
      .join('全部例题')
      .split('{subject}')
      .join(MATH_SUBJECT.displayName.zh);
  assert.equal(fill(copy.title), '题目汇总 · 400 题');
  assert.equal(fill(copy.description), '高数讲义题目汇总（全部例题），共 400 题');
});

test('S2③ 学科名收敛：displayName zh/en 与原字面量一致', () => {
  assert.equal(MATH_SUBJECT.displayName.zh, '高数讲义');
  assert.equal(MATH_SUBJECT.displayName.en, 'Math lectures');
});

test('S1 三层 R5：描述符字段齐备（recognition/digest/content/styles/sidecarKinds）', () => {
  assert.deepEqual(recognitionRulesOf(MATH_SUBJECT), MATH_SUBJECT.recognition);
  assert.equal(MATH_SUBJECT.chapters.source, 'schema/chapters.json');
  assert.deepEqual(MATH_SUBJECT.content.renderers, ['katex']);
  assert.deepEqual(MATH_SUBJECT.styles.packs, ['lecture-paper', 'host']);
  assert.deepEqual(MATH_SUBJECT.sidecarKinds, ['wrongbook', 'bookmarks', 'marks', 'progress']);
  assert.equal(MATH_SUBJECT.sourceDirDefault, null);
  assert.deepEqual(DIFFICULTY_LABEL, MATH_SUBJECT.labels.difficulty);
});

test('S1 回落一致性：注册表空回落与数学描述符逐字段相等（派生===现值兜底）', () => {
  const fb = fallbackSubject();
  for (const key of [
    'id',
    'displayName',
    'recognition',
    'labels',
    'digest',
    'sidecarKinds',
    'content',
    'styles',
    'sourceDirDefault',
    'chapters',
  ]) {
    assert.deepEqual(fb[key], MATH_SUBJECT[key], `fallback.${key} 须与数学描述符相等`);
  }
  assert.equal(subjectIdOf(null), 'math-lecture');
});

test('S1 多学科注册与切换：english 描述符可注册（S8 夹具同构），activeSubject 跟随', async () => {
  const {
    registerSubject: reg,
    setActiveSubject,
    getSubject,
    activeSubject,
  } = await import('../../src/engine/node/subject.mjs');
  const english = reg({
    id: 'english-lecture',
    displayName: { zh: '英语讲义', en: 'English lectures' },
    chapters: { source: 'schema/chapters.json' },
    recognition: {
      filenamePattern: 'Unit (\\d+)',
      textPattern: 'Unit\\s*(\\d+)',
      numberWords: 'cn',
      titleStrip: '^Unit\\s*\\d+\\s*[·\\-]?\\s*',
    },
    labels: { difficulty: { easy: 'Basic', medium: 'Medium', hard: 'Hard' } },
    sourceDirDefault: null,
    digest: { title: 'Collection · {count} items', description: '{subject} collection ({scope}), {count} items' },
    content: { blockTypes: 'schema/block-types.json', renderers: ['none'] },
    styles: { packs: ['lecture-paper', 'host'] },
    sidecarKinds: ['wrongbook', 'bookmarks', 'marks', 'progress'],
  });
  assert.equal(getSubject('english-lecture').id, 'english-lecture');
  assert.equal(recognitionRulesOf(english).filenamePattern, 'Unit (\\d+)');
  setActiveSubject('english-lecture');
  assert.equal(activeSubject().id, 'english-lecture');
  setActiveSubject('math-lecture');
  assert.equal(activeSubject().id, 'math-lecture');
});

test('S3 E11 识别规则供值：recognizeFolder 显式传英语 rules 即识别 Unit N（开闭性供值路径）', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { recognizeFolder } = await import('../../src/shared/recognition.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tk169-en-'));
  try {
    fs.writeFileSync(
      path.join(dir, 'Unit 3 Reading.html'),
      '<html><head><title>Unit 3 · Reading</title></head><body></body></html>',
    );
    fs.writeFileSync(path.join(dir, 'notes.txt'), 'ignored');
    const report = recognizeFolder(dir, [{ id: 'ch1', title: 'C1', lectures: [3] }], {
      rules: {
        filenamePattern: 'Unit (\\d+)',
        textPattern: 'Unit\\s*(\\d+)',
        numberWords: 'cn',
        titleStrip: '^Unit\\s*\\d+\\s*[·\\-]?\\s*',
      },
    });
    assert.equal(report.lectures.length, 1);
    assert.equal(report.lectures[0].number, 3);
    assert.equal(report.lectures[0].title, 'Reading');
    assert.equal(report.lectures[0].chapterId, 'ch1');
    assert.deepEqual(report.ignored, ['notes.txt']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
