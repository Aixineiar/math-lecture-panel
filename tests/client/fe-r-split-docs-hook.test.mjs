/* TK-32（fe-code-22 / D4a-#1）结构断言：主函数按域抽 hook 试点 usePanelDocs。
 * 核验卡：REVIEW-VERIFY TK-32；修法卡：REVIEW-TASKS TK-32。
 *
 * 面板行为落在宿主 webview 的 React 渲染路径上，Node 里没有渲染环境，所以这一条按核验卡口径
 * 用源码结构举证：页签/正文/桥域的状态与动作已从主函数体内移出，主函数按同名解构取回，
 * 探针锚点与 __mlpTest 接缝保持原形状。行为不回归由既有探针用例兜住（tk003 切 closeDoc 函数体、
 * tk007 切 renderDocBody 函数体执行），本文件只锁结构，不重复断言行为。
 *
 * 全量域拆分属批次4 TK-168，本文件只锁 TK-32 抽掉的那一域，后续批次再抽其他域不会碰这些断言。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CLIENT_PATH } from './client-fixture.mjs';

const src = readFileSync(CLIENT_PATH, 'utf8');

/* 括号扫描：跳过字符串与注释，返回 openIdx 处 { 对应的结束位置（与 tests/client/client-probe.mjs 同法） */
function balancedBraces(text, openIdx) {
  let depth = 0;
  let quote = '';
  let i = openIdx;
  while (i < text.length) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === quote) quote = '';
      i += 1;
      continue;
    }
    if (ch === '/' && text[i + 1] === '/') {
      const nl = text.indexOf('\n', i);
      i = nl < 0 ? text.length : nl;
      continue;
    }
    if (ch === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end < 0 ? text.length : end + 2;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      i += 1;
      continue;
    }
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
    i += 1;
  }
  throw new Error('大括号未闭合：锚点 ' + openIdx);
}

/* 按锚点取出「函数体（含首尾大括号）」的源码文本 */
function bodyOf(anchor) {
  const idx = src.indexOf(anchor);
  assert.ok(idx >= 0, '找不到锚点：' + anchor);
  const open = src.indexOf('{', idx + anchor.length - 1);
  assert.ok(open > idx, '锚点后没跟函数体：' + anchor);
  return src.slice(open, balancedBraces(src, open) + 1);
}

/* 逗号或空白分隔的标识符清单 */
function namesOf(text) {
  return text
    .split(/[,\s]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .sort();
}

const HOOK_ANCHOR = 'function usePanelDocs(';
const MAIN_ANCHOR = 'return function MathLecturePanel() {';

/* 体块按需取：锚点缺失时只有相关的那几条红，整个文件不会加载即失败 */
const hookBody = () => bodyOf(HOOK_ANCHOR);
const mainBody = () => bodyOf(MAIN_ANCHOR);

/* 主函数行数预算（D52 棘轮，D107 新结构门）：历史上限依次为 G5 2730 → G6 2799 → G9 2805，
 * G7 格式化后为3910。历次只降不升记录保留；TK-168-A1 真拆四域后实测313行，新上限收紧到360。
 * 旧断言「main−hook>1900」只用于试点期，防止过早整域搬走；全量拆分后它会反向误报，故由
 * 四域 hook 定义、调用、最小承载行数和主函数禁留域动作共同接替，原行数与 usePanelDocs 覆盖不减少。 */
const MAIN_LINES_CEILING = 360;

/* 主函数里「调用 usePanelDocs 并解构」的那一段的起点 */
function callSiteOf(body) {
  const callIdx = body.indexOf('= usePanelDocs({');
  assert.ok(callIdx >= 0, '主函数没有调用 usePanelDocs 并解构回本域状态与动作');
  return {
    callIdx,
    destrIdx: body.lastIndexOf('const {', callIdx),
    destrEnd: body.lastIndexOf('}', callIdx),
    depsOpen: body.indexOf('{', callIdx),
    depsEnd: body.indexOf('});', callIdx),
  };
}

test('TK-32：usePanelDocs 定义在 factory 闭包层，主函数按同名解构取回本域状态与动作', () => {
  assert.match(
    src,
    /^ {4}function usePanelDocs\(deps\) \{$/m,
    'usePanelDocs 要定义在 factory 闭包层（4 空格缩进），与 useToast / useLayoutState 同级：' +
      '定义放进主函数体内会随每次渲染重建，也拿不到下面的同名解构',
  );

  const body = mainBody();
  const at = callSiteOf(body);
  assert.ok(at.destrIdx > 0 && at.destrEnd > at.destrIdx, '主函数解构块取不到边界');
  const destructured = namesOf(body.slice(at.destrIdx + 'const {'.length, at.destrEnd));

  const hook = hookBody();
  const retIdx = hook.indexOf('return {');
  assert.ok(retIdx >= 0, 'usePanelDocs 没有回传对象');
  const returned = namesOf(hook.slice(retIdx + 'return {'.length, hook.indexOf('};', retIdx)));

  assert.deepEqual(destructured, returned, '主函数解构的名字与 hook 回传的键必须一一对应（改名会静默丢状态）');
  assert.ok(returned.length >= 25, '本域回传的状态与动作不足 25 项，实为 ' + returned.length);
});

test('TK-32：deps 在调用处传齐，hook 只声明自己用到的跨域协作者', () => {
  const at = callSiteOf(mainBody());
  const passed = namesOf(mainBody().slice(at.depsOpen + 1, at.depsEnd));
  const hook = hookBody();
  const depsIdx = hook.indexOf('} = deps;');
  assert.ok(depsIdx >= 0, 'usePanelDocs 没有解构 deps 参数');
  const declared = namesOf(hook.slice(hook.indexOf('const {') + 'const {'.length, hook.lastIndexOf('}', depsIdx)));
  assert.deepEqual(passed, declared, '调用处传入的 deps 与 hook 解构的键必须一致');
  for (const name of ['setActiveKey', 'tocCacheRef', 'setTocItems', 'setTocReady', 'setTab']) {
    assert.ok(declared.includes(name), 'activateDoc / closeDoc 用到的跨域状态漏传：' + name);
  }
});

test('TK-32：页签/正文/桥域的状态与动作已不在主函数体内声明', () => {
  const EXTRACTED = [
    'const [docTabs, setDocTabs] = useState([]);',
    "const [docActive, setDocActive] = useState('');",
    'const bridgeRef = useRef(NO_BRIDGE);',
    'const frameMapRef = useRef(new Map());',
    'const bridgesRef = useRef(new Map());',
    'const handlersRef = useRef({});',
    'const docTabsRef = useRef([]);',
    "const docActiveRef = useRef('');",
    'const docSeqRef = useRef(0);',
    'const docHadTabsRef = useRef(false);',
    'const selCleanupRef = useRef(new Map());',
    'const posRef = useRef({ blockId:',
    'const docPosRef = useRef(new Map());',
    'const selRef = useRef(null);',
    'const bridgeFor = useCallback(',
    'const patchDoc = useCallback(',
    'const patchActive = useCallback(',
    'const activateDoc = useCallback(',
    'const closeDoc = useCallback(',
  ];
  const body = mainBody();
  const hook = hookBody();
  for (const decl of EXTRACTED) {
    assert.ok(!body.includes(decl), '主函数里还留着已抽走的声明：' + decl);
    assert.ok(hook.includes(decl), 'usePanelDocs 里缺少本域声明：' + decl);
  }
});

test('TK-32/TK-168：主函数收紧到组合预算，reader/digest/learning/navigation 四域实拆', () => {
  const mainLines = mainBody().split('\n').length;
  const hookLines = hookBody().split('\n').length;
  assert.ok(
    mainLines <= MAIN_LINES_CEILING,
    '主函数行数超出新结构预算（D52/D107 只降不升）：预算 ' + MAIN_LINES_CEILING + ' 行，现在 ' + mainLines + ' 行',
  );
  assert.ok(hookLines >= 100, 'usePanelDocs 原覆盖保留，当前 ' + hookLines + ' 行');
  const domains = [
    ['usePanelReader', 'const openLecture = useCallback(', 500],
    ['usePanelDigest', 'const loadDigest = useCallback(', 200],
    ['usePanelLearning', 'const markBlock = useCallback(', 400],
    ['usePanelNavigation', 'const runQuery = useCallback(', 250],
  ];
  for (const [name, action, minimum] of domains) {
    const body = bodyOf('function ' + name + '(panel) {');
    assert.ok(body.split('\n').length >= minimum, name + ' 未承载完整域实现');
    assert.ok(body.includes(action), name + ' 缺少域动作 ' + action);
    assert.ok(!mainBody().includes(action), '主函数仍内联域动作 ' + action);
    assert.equal(mainBody().split(name + '(panel);').length - 1, 1, '主函数只调用一次 ' + name);
  }
});

test('TK-32 接缝：探针锚点与 __mlpTest 导出只增不减', () => {
  /* tests/client/tk003 用 extractCallback('closeDoc') 切函数体、tk007 用 extractFunction('renderDocBody')，
   * 两者的锚点形状是「const NAME = useCallback(」与「function NAME(」，抽 hook 不许改形状。 */
  assert.ok(src.includes('const closeDoc = useCallback('), 'tk003 探针锚点「const closeDoc = useCallback(」丢了');
  assert.ok(src.includes('function renderDocBody('), 'tk007 探针锚点「function renderDocBody(」丢了');
  assert.ok(
    src.includes('const activateDoc = useCallback(') && src.includes('const openLecture = useCallback('),
    '页面其余页签动作的原形状要保留（后续按符号定位用）',
  );
  assert.ok(src.includes('return function MathLecturePanel() {'), '主函数入口形状变了，符号定位会全部漂移');

  /* D8：__mlpTest 只增不减（链A/链B 加的三项必须在） */
  const seam = src.slice(src.indexOf('__mlpTest: {'));
  for (const name of ['bookmarkDraftOf', 'digestDocument', 'digestScaleBudget', 'LS', 'writeLS']) {
    assert.ok(seam.includes(name), '__mlpTest 接缝少了 ' + name);
  }
  const seamBody = seam.slice(seam.indexOf('{') + 1, seam.indexOf('\n      },'));
  const items = seamBody
    .split('\n')
    .map((line) => line.replace(/\/\*[\s\S]*?\*\//g, '').trim())
    .filter((line) => line && !line.startsWith('*'))
    .map((line) => line.replace(/,$/, '').trim())
    .filter(Boolean);
  assert.ok(items.length >= 27, '__mlpTest 接缝只增不减，现为 ' + items.length + ' 项（基线 27）');
});
