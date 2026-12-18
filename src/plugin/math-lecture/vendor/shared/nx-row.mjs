/* NX 统一行结构（21-nx-ops-spec §3.4）：统一查询分组、ui.result rows、集合目录行与
 * TK-194 深链四个消费点共用一份序列化。纯函数、无 IO、与学科无关（章名/讲次标签由调用方供值）。
 *
 * 字段口径：§3.4 的 nxRow 白名单；空值（undefined/null/''）不落键，避免 wire 里出现空字段。
 * path 恒有 lectureLabel（§3.4 required），chapterTitle 与 blockLabel 有值才落。 */

/* `lecture` 是 §3.4 的必填字段，其余按白名单收集。 */
const NX_ROW_KEYS = Object.freeze([
  'lectureNumber',
  'lectureTitle',
  'chapterId',
  'chapterTitle',
  'blockId',
  'anchor',
  'label',
  'title',
  'snippet',
  'score',
  'entryId',
  'at',
  'op',
  'mastered',
  'color',
  'note',
  'targetCount',
]);

/* 讲次显示标签：第N讲。数字非法时回空串（不编造标签）。 */
export function nxLectureLabel(lectureNumber) {
  const number = Number(lectureNumber);
  return Number.isInteger(number) && number > 0 ? `第${number}讲` : '';
}

/* §3.4 path：{chapterTitle?, lectureLabel, blockLabel?} */
function nxPath({ chapterTitle, lectureNumber, blockLabel } = {}) {
  const path = { lectureLabel: nxLectureLabel(lectureNumber) };
  if (chapterTitle) path.chapterTitle = String(chapterTitle);
  if (blockLabel) path.blockLabel = String(blockLabel);
  return path;
}

/* §3.4 讲次字段口径（D152 addendum）：讲次源行必须是 ^l[0-9]+$；
 * 非讲次源行（如 collections 的 save/remove 时间线事件）允许空串，且此时 path.lectureLabel 也空串。
 * 两者合起来即 pattern ^l[0-9]+$|^$，空串只对非讲次源行放行。 */
export const NX_LECTURE_PATTERN = /^l[0-9]+$|^$/;
export const NX_LECTURE_PATTERN_SOURCE = '^l[0-9]+$|^$';

/* 空串讲次只允许出现在声明为其他来源的行（fields.lectureSource === 'other'）。 */
function lectureOf(fields) {
  const lecture = fields.lecture == null ? '' : String(fields.lecture);
  const otherSource = fields.lectureSource === 'other';
  if (lecture === '') {
    if (!otherSource) throw new TypeError('nxRow: 讲次源行的 lecture 不能为空（非讲次源行须标 lectureSource:"other"）');
    return '';
  }
  if (!/^l[0-9]+$/.test(lecture)) throw new TypeError(`nxRow: lecture 不符 ^l[0-9]+$：${lecture}`);
  return lecture;
}

/* 一行：fields 取 §3.4 白名单，path 由 chapterTitle/lectureNumber/blockLabel 派生。
 * lectureSource:'other' 表示这一行不是讲次源（如无讲次的时间线事件），此时 lecture 与
 * path.lectureLabel 都为空串——§3.4 加性口径，不是缺字段。 */
export function nxRow(fields = {}) {
  const lecture = lectureOf(fields);
  const row = { lecture };
  for (const key of NX_ROW_KEYS) {
    const value = fields[key];
    if (value === undefined || value === null || value === '') continue;
    row[key] = value;
  }
  row.path = nxPath({
    chapterTitle: fields.chapterTitle,
    lectureNumber: fields.lectureNumber,
    blockLabel: fields.blockLabel,
  });
  return row;
}

/* 标签行的讲次派生（§3.4 D152 addendum 的 NX-05 补笔，D153 O1 / D158 准）：
 * 标签条目没有 lecture 字段，讲次取首个 target 的；targets 为空（或首项没有讲次）时
 * 这条行没有讲次来源——**不编造讲次**，返回空串，由 nxRow 的 lectureSource:'other' 按
 * 非讲次源行放行（lecture 与 path.lectureLabel 同为 ''）。标签的管理 UX 属 F2，
 * 本波不新增写入口校验：schema 无 minItems，三方一致性门（schema↔校验器↔镜像）不动。 */
export function nxTagLectureOf(entry) {
  const item = entry || {};
  if (typeof item.lecture === 'string' && item.lecture) return item.lecture;
  const first = Array.isArray(item.targets) && item.targets[0] ? item.targets[0] : null;
  return first && typeof first.lecture === 'string' ? first.lecture : '';
}
