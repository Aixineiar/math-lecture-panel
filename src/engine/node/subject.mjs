/* subject 描述符机制（ENGINE A2 / TK-169 S1）：核心层只认描述符字段，不认任何具体学科值。
 * 学科实例在业务层（math/subject.mjs）登记进本注册表；核心层与本模块的其它消费者
 * （shared/constants、错误前缀派生、digest 眉题等）只读注册表里登记的描述符。
 * 无学科注册时（独立单测/工具直引 shared）按 schema 默认值回落——默认值即数学学科
 * 识别规则的等价回落，tests/engineering/tk169-subject.test.mjs 断言「派生结果===现值」。
 * zod 为 peer 依赖（~4.6.6），Node 半专用；浏览器半不经本模块。 */
import { z } from 'zod';

/* 识别规则片段：正则以字符串承载（跨运行时可 JSON 化），消费方 new RegExp 编译。 */
const recognitionSchema = z.object({
  filenamePattern: z.string().min(1),
  textPattern: z.string().min(1),
  numberWords: z.string().min(1),
  titleStrip: z.string().min(1),
});

export const SubjectSchema = z.object({
  id: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-z0-9][a-z0-9-]*$/, 'subject id must be lowercase kebab'),
  displayName: z.object({ zh: z.string().min(1), en: z.string().min(1) }),
  chapters: z.object({ source: z.string().min(1) }),
  recognition: recognitionSchema,
  labels: z.object({
    difficulty: z.object({ easy: z.string().min(1), medium: z.string().min(1), hard: z.string().min(1) }),
  }),
  sourceDirDefault: z.string().nullable(),
  digest: z.object({
    title: z.string().min(1),
    description: z.string().min(1),
  }),
  content: z.object({
    blockTypes: z.string().min(1),
    renderers: z.array(z.string().min(1)).min(1),
  }),
  styles: z.object({ packs: z.array(z.string().min(1)).min(1) }),
  sidecarKinds: z.array(z.string().min(1)).min(1),
});

/* 无学科注册时的识别规则回落（与数学学科现值逐字等价，tests/engineering/tk169-subject.test.mjs 锁）。
 * 来源收敛口径：硬编码值收敛到 subject 描述符，本表只是「注册表为空」时的兼容回落，不是新副本——
 * 数学学科一经注册（math/subject.mjs 自注册），activeSubject() 即返回描述符值。 */
const FALLBACK_SUBJECT = {
  id: 'math-lecture',
  displayName: { zh: '高数讲义', en: 'Math lectures' },
  chapters: { source: 'schema/chapters.json' },
  recognition: {
    filenamePattern: '第(\\d+)讲',
    textPattern: '第\\s*([0-9一二两三四五六七八九十]+)\\s*讲',
    numberWords: 'cn',
    titleStrip: '^第\\s*\\d+\\s*讲\\s*[·・]?\\s*',
  },
  labels: { difficulty: { easy: '基础', medium: '中等', hard: '较难' } },
  sourceDirDefault: null,
  digest: { title: '题目汇总 · {count} 题', description: '{subject}题目汇总（{scope}），共 {count} 题' },
  content: { blockTypes: 'schema/block-types.json', renderers: ['katex'] },
  styles: { packs: ['lecture-paper', 'host'] },
  sidecarKinds: ['wrongbook', 'bookmarks', 'marks', 'progress'],
};

const registry = new Map();
let activeId = null;

export function registerSubject(subject) {
  const parsed = SubjectSchema.safeParse(subject);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${(i.path || []).join('.')}: ${i.message}`).join('; ');
    throw new Error(`invalid subject descriptor: ${issues}`);
  }
  const value = parsed.data;
  registry.set(value.id, value);
  if (!activeId) activeId = value.id;
  return value;
}

export function getSubject(id) {
  if (id === undefined) return activeSubject();
  return registry.get(id) || null;
}

export function activeSubject() {
  return (activeId && registry.get(activeId)) || null;
}

export function setActiveSubject(id) {
  if (!registry.has(id)) throw new Error(`unknown subject id: ${id}`);
  activeId = id;
}

export function listSubjects() {
  return [...registry.values()];
}

/* 派生面：命名空间 / 错误前缀 / LS 前缀机制自 subject.id 派生（值冻结见测试断言）。 */
export function derivePanelId(subjectId) {
  return subjectId;
}

export function deriveNamespace(subjectId) {
  return subjectId + '.panel';
}

export function deriveErrorPrefix(subjectId) {
  return subjectId;
}

/* 识别规则取值：已注册学科用描述符值，注册表为空回落 FALLBACK_SUBJECT。
 * digest 眉题模板插值由消费方完成（{count}/{scope}/{subject}）。 */
export function recognitionRulesOf(subject) {
  const s = subject || activeSubject() || FALLBACK_SUBJECT;
  return { ...s.recognition };
}

export function digestCopyOf(subject) {
  const s = subject || activeSubject() || FALLBACK_SUBJECT;
  return { ...s.digest };
}

export function difficultyLabelsOf(subject) {
  const s = subject || activeSubject() || FALLBACK_SUBJECT;
  return { ...s.labels.difficulty };
}

export function displayNameOf(subject) {
  const s = subject || activeSubject() || FALLBACK_SUBJECT;
  return { ...s.displayName };
}

export function subjectIdOf(subject) {
  return (subject || activeSubject() || FALLBACK_SUBJECT).id;
}

/* 业务错误码前缀取值（TK-169 S2⑨）：ai-bus.operationCode 消费；注册表为空回落 FALLBACK_SUBJECT.id。 */
export function subjectErrorPrefix() {
  return subjectIdOf();
}

/* 供测试与断言使用：注册表为空时的回落描述符（只读副本）。 */
export function fallbackSubject() {
  return JSON.parse(JSON.stringify(FALLBACK_SUBJECT));
}
