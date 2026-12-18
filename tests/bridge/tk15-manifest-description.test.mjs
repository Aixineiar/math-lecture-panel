/* TK-15 [D3-#3] block-manifest lecture.description 字段契约声明核对。
 * 核验卡 REVIEW-VERIFY TK-15：description 类型/可选性/来源在 schema 声明；两侧对齐；非法信封校验失败。
 * 仓库无 ajv，校验器按 block-manifest.schema.json 的 required / additionalProperties / 类型规则逐条镜像。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const schema = JSON.parse(fs.readFileSync(path.join(ROOT, 'schema/block-manifest.schema.json'), 'utf8'));
const lectureSchema = schema.properties.lecture;

test('TK-15: lecture.description 已声明为可选字符串，来源注释齐备', () => {
  const desc = lectureSchema.properties.description;
  assert.ok(desc, 'lecture.properties.description 应存在');
  assert.equal(desc.type, 'string');
  assert.match(desc.description, /meta name="description"/, '注释应说明来源（抽取期原件 meta）');
  assert.ok(!lectureSchema.required.includes('description'), 'description 为可选字段，不在 required');
});

function checkLecture(lecture) {
  const errors = [];
  for (const k of lectureSchema.required) {
    if (!(k in lecture)) errors.push(`missing ${k}`);
  }
  for (const k of Object.keys(lecture)) {
    if (!(k in lectureSchema.properties)) errors.push(`additional ${k}`);
  }
  if ('description' in lecture && typeof lecture.description !== 'string') {
    errors.push('description not string');
  }
  return errors;
}

const baseLecture = {
  number: 1,
  key: 'l1',
  title: '函数极限与连续',
  chapterId: 'ch1',
  sourceFile: '第1讲-函数极限与连续-v3.html',
  outputFile: '第1讲_函数极限与连续.html',
};

test('TK-15: 带 description 的合法信封通过', () => {
  const errors = checkLecture({ ...baseLecture, description: '掌握函数极限的概念与特性…' });
  assert.deepEqual(errors, []);
});

test('TK-15: 省略 description 的合法信封通过（可选性）', () => {
  assert.deepEqual(checkLecture(baseLecture), []);
});

test('TK-15: 夹带未声明额外字段被拒（additionalProperties:false）', () => {
  const errors = checkLecture({ ...baseLecture, description: 'x', hacked: true });
  assert.ok(errors.some((e) => e.includes('hacked')));
});

test('TK-15: description 非字符串被拒', () => {
  const errors = checkLecture({ ...baseLecture, description: 123 });
  assert.ok(errors.some((e) => e.includes('description')));
});

test('TK-15: 真实产物 manifest-l1.json 的 lecture 符合契约（只读冒烟）', () => {
  /* 多工作区：默认工作区的构建产物在 out/default/（build:all），旧根平铺 out/data 已不再生成。 */
  const file = path.join(ROOT, 'out', 'default', 'data', 'manifest-l1.json');
  if (!fs.existsSync(file)) return; // 产物被清理时跳过
  const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual(checkLecture(manifest.lecture), []);
  assert.equal(typeof manifest.lecture.description, 'string');
});
