/* 共享错误分类与错误码注册表（TK-19 / TK-80）。
 *
 * 前缀约定（BEQUAL-#23 / D5-#3 终裁口径）：
 *   - `math-lecture/*` 业务错误：宿主侧业务拒绝（未找到、版本冲突、摘要过期、配置非法）；
 *   - `gateway/*` 协议/参数错误：请求参数非法、未分类内部错误（RPC 出口固定清单）；
 *   - `store/*`、`sidecar/*` 内部分类码：仅在 host/store 内部与 RPC 映射层使用，
 *     不对外承诺为稳定 RPC 契约；出 RPC 时由 mapStoreError 按既有规则映射/透传/回落。
 *
 * errText 为错误文案归一化共享入口：兼容 Error 对象、裸字符串、空值/非标准异常，
 * 不再二次抛 TypeError。client 浏览器 bundle 不能直引本文件，其 errText 镜像由
 * 一致性测试兜底（tests/client 一致性用例锁定）。 */

export const PREFIX = {
  BUSINESS: 'math-lecture',
  PROTOCOL: 'gateway',
  STORE: 'store',
  SIDECAR: 'sidecar',
};

/* RPC 出口允许的业务错误码（前缀 + 名称固定清单）。 */
const BUSINESS_CODES = ['config-invalid', 'not-found', 'revision-conflict', 'digest-expired'];

/* RPC 出口允许的协议/参数错误码（前缀 + 名称固定清单）。 */
const PROTOCOL_CODES = ['bad-request', 'internal'];

/* 内部分类码前缀：不进入 RPC 对外契约，仅供 host/store 内部分类与映射层识别。 */
const INTERNAL_PREFIXES = [PREFIX.STORE, PREFIX.SIDECAR];

export function errorCode(prefix, name) {
  return `${prefix}/${name}`;
}

/* 错误码归类：business / protocol / internal / unknown。 */
export function classifyCode(code) {
  if (!code || typeof code !== 'string') return 'unknown';
  const slash = code.indexOf('/');
  if (slash === -1) return 'unknown';
  const prefix = code.slice(0, slash);
  const name = code.slice(slash + 1);
  if (prefix === PREFIX.BUSINESS) return BUSINESS_CODES.includes(name) ? 'business' : 'unknown';
  if (prefix === PREFIX.PROTOCOL) return PROTOCOL_CODES.includes(name) ? 'protocol' : 'unknown';
  if (INTERNAL_PREFIXES.includes(prefix)) return 'internal';
  return 'unknown';
}

/* 错误文案归一化：Error 取 message，裸值直接 String；null / undefined 统一回落 ''（TK-167 EX-3），
 * 不再经 String 得 'undefined'/'null'。 */
export function errText(err) {
  if (err == null) return '';
  if (err && err.message !== undefined) return String(err.message);
  return String(err);
}
