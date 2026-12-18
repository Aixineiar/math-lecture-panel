/* 数学学科 subject 描述符实例（ENGINE A2 / TK-169 S1）。
 * 12 处硬编码的收敛单源：学科名 / 识别规则 / 中文数字表选择 / 难度标签 /
 * 汇总标题与描述模板 / sidecar 基础 kind / 包 id 派生 / 风格包清单 / 块类型契约路径。
 * import 即自注册进 engine/node/subject 注册表（activeSubject 随之可用）；
 * 消费方（host、digest、store、constants 派生断言）只读本描述符字段，不认字面量。
 * 注意：本实例的值与改造前散落各处的现值逐字等价——tests/engineering/tk169-subject.test.mjs
 * 以「派生结果===现值」断言锁住（D138：PANEL_ID/NS 等值冻结，只改派生机制）。 */
import { registerSubject } from '../engine/node/subject.mjs';

export const MATH_SUBJECT = registerSubject({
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
});

/* 面板值派生面在 engine/node/subject.mjs（derivePanelId / deriveNamespace，D138 Q6）：
 * PANEL_ID / NS 值不变，只改「生成机制自 subject.id 派生」；本实例只登记描述符值。
 * 运行时（client bundle）由构建期注入 subject 描述符后用同一派生式取值；
 * Node 侧（测试/工具）从 engine/node/subject.mjs 取派生结果。
 *（TK-27：原此处 mathPanelId / mathNamespace 两个便捷包装全仓零引用，已删。） */
