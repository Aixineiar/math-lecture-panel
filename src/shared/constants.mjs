/* 共享枚举与正则常量（TK-18 / TK-64 / TK-68 / TK-69 / TK-70）。
 * 本模块为纯 Node ESM，host/build/verify 可直接 import；client 浏览器 bundle 与
 * iframe 桥脚本在各自运行时保留镜像字面量，一致性由 tests/bridge、tests/client
 * 断言兜底（跨运行时不可直引，落点由 tests/bridge、tests/client 一致性用例锁定）。 */

/* 数据契约版本单源（TK-119）：运行时产物与 schema 一致性测试共用。 */
export const SCHEMA_VERSION = '1.0.0';

/* ── 难度枚举（TK-18）：例题/错题/筛选/注入脚本共用同一白名单与校验 ── */
export const DIFFICULTY = ['easy', 'medium', 'hard'];

export function isDifficulty(value) {
  return DIFFICULTY.includes(value);
}

/* ── 难度中文标签单源（TK-12 / TK-167）：hard 权威文案 '较难' ──
 * host digest 消费包内 vendor 镜像；client 留一张受控镜像，DIFF_LABEL 别名、
 * DIGEST_DIFFICULTY 与错题元信息行全部由它派生。三向逐字锁继续覆盖 shared ↔ host ↔ client。 */
export const DIFFICULTY_LABEL = { easy: '基础', medium: '中等', hard: '较难' };

/* ── 纯文本抽取跳过清单（TK-64）：公式/脚本/样式/插图帧 ── */
export const PLAINTEXT_SKIP_SELECTOR = '.katex, script, style, .mlp-fig-frame';

/* ── 公式定界符（TK-68）：$$…$$ / \[…\] / $…$ / \(…\)，katex.mjs 与 normalize.mjs 同源 ── */
export const MATH_RE = /\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\$([^$]+?)\$|\\\(([\s\S]+?)\\\)/g;

/* ── 空元素标签（TK-68）：katex.mjs 与 extract.mjs 同源 ── */
export const VOID_TAGS = new Set(['br', 'hr', 'img', 'input', 'meta', 'link', 'wbr']);

/* ── 注记变体映射（TK-68）：build.mjs 与 digest.mjs 同源；未命中回落 info ── */
export const NOTE_VARIANT = { tip: 'tip', warn: 'warn', meth: 'meth', 'note-blue': 'info' };

/* ── 块 id 模式单源（TK-66 / N-1）：`l<讲次>-<块名>`，schema 与运行期校验同一取值 ──
 * 5 处活跃 JS 位点引用本对导出：math-lecture lib/store.mjs 的 BLOCK_ID_RE 与 nxKindDefinitions、
 * src/math/operations.mjs / phase2-operations.mjs / phase3-operations.mjs 的 blockId schema；
 * 三份 JSON schema（block-manifest / sidecar / timeline）无法 import，由 tests/host/tk214 逐字锁相等。
 * 旧回滚包 src/plugin/host/lib/store.mjs 按设计分叉、保持自包含字面量（TK-27），只旁注本指针。 */
export const BLOCK_ID_PATTERN = /^l[0-9]+-[a-z0-9][a-z0-9-]*$/;
export const BLOCK_ID_PATTERN_SOURCE = '^l[0-9]+-[a-z0-9][a-z0-9-]*$';

/* ── 图号引用（TK-69 / TK-91）：图与数字间容许任意空白（图3-1、图 3-1）；
 * 容空白口径与校验侧 figKeys 同源，调用点不再做扫描前收紧。 ── */
const FIG_REF_RE = /图\s*(\d+)-(\d+)(?:\(([a-c])\))?(?:~\(([a-c])\))?/g;

export function figKey(ch, no) {
  return `图${ch}-${no}`;
}

/* 解析一段文本里的图号引用，返回 [{key, ch, no, variants, index}]（extract 口径）。 */
export function parseFigRefs(text) {
  const out = [];
  FIG_REF_RE.lastIndex = 0;
  let m;
  while ((m = FIG_REF_RE.exec(text)) !== null) {
    const variants = [];
    if (m[3]) {
      variants.push(m[3]);
      if (m[4]) {
        for (let c = m[3].charCodeAt(0) + 1; c <= m[4].charCodeAt(0); c += 1) {
          variants.push(String.fromCharCode(c));
        }
      }
    }
    out.push({ key: figKey(m[1], m[2]), ch: m[1], no: m[2], variants, index: m.index });
  }
  return out;
}

/* 校验侧图号键集合（verify 口径）：容忍「图 3-1」中的空白，去重后返回 `图3-1` 数组；
 * TK-91 起 FIG_REF_RE 与这里同容空白口径，两侧不再靠调用点补丁对齐。 */
const FIG_KEY_RE = /图\s*(\d+)-(\d+)/g;

export function figKeys(text) {
  FIG_KEY_RE.lastIndex = 0;
  const set = new Set();
  let m;
  while ((m = FIG_KEY_RE.exec(text)) !== null) {
    set.add(figKey(m[1], m[2]));
  }
  return [...set];
}

/* ── 讲次识别（TK-70 / TK-169 S2⑥ E11）──────────────────────────────────
 * 识别正则不再就地手写：值收敛到 subject 描述符（math/subject.mjs recognition 字段），
 * 这里按描述符派生。注册表为空时回落 schema 默认值（与数学学科现值逐字等价，
 * tests/engineering/tk169-subject.test.mjs 以「派生结果===现值」锁住）。
 * 文件名口径：`第3讲`（纯阿拉伯数字，recognition/batch/extract 同源）；
 * 查询文本口径：`第 三 讲` 兼容中文数字，中文→阿拉伯归一仍走 recognition.mjs 的 cnToNumber。 */
import { recognitionRulesOf } from '../engine/node/subject.mjs';

const SUBJECT_RECOGNITION = recognitionRulesOf();

export const LECTURE_FILE_RE = new RegExp(SUBJECT_RECOGNITION.filenamePattern);

/* 从文件名取讲次编号；无命中返回 NaN（调用方按既有口径判失败）。 */
export function lectureNoFromName(fileName) {
  const m = String(fileName || '').match(LECTURE_FILE_RE);
  return m ? Number(m[1]) : NaN;
}

export const LECTURE_TEXT_RE = new RegExp(SUBJECT_RECOGNITION.textPattern);

/* ── 标题前缀剥离单源（TK-14 / D2-#3）：recognition.mjs 与 extract.mjs 两处委托 ──
 * 容空白口径：「第 3 讲 · 极限与连续」与「第3讲·极限与连续」都剥成「极限与连续」；
 * 分隔符 ·/・ 可选，前缀与分隔符两侧的空白一并剥掉。剥离式由描述符 titleStrip 供值。 */
export function stripLecturePrefix(title) {
  return String(title || '').replace(new RegExp(SUBJECT_RECOGNITION.titleStrip), '');
}

/* ── 根节点明暗写入单源（TK-60 / D2-#5，E15 子集）──────────────────────────
 * 明暗三属性 data-mlp-theme / data-theme / data-ds-dark-theme 的写入动作收敛成这一份函数源码字符串。
 * 五处消费：reading-core.applyDark、chrome 引导脚本、client.applyDigestTheme 与汇总首帧封条、
 * preview（删自绘回退后走 MLP.core）。reading-core 由 build.mjs loadInputs 构建期注入本常量；
 * chrome 模板与 client 闭包无构建注入面，留逐字镜像，一致性由 tests/styles g5 门禁锁相等。
 * 全量令牌化收敛属批次4 TK-169，本组只做漂移点修复 + 属性集单源子集。 */
export const ROOT_THEME_WRITER =
  'function(r,d){r.setAttribute("data-mlp-theme",d?"dark":"light");' +
  'r.setAttribute("data-theme",d?"dark":"light");' +
  'if(d){r.setAttribute("data-ds-dark-theme","");}else{r.removeAttribute("data-ds-dark-theme");}}';
