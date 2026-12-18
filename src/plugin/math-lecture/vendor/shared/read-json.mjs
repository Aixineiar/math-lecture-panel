/* 共享 JSON 文件读取（TK-71）。
 * 原重复模式：host/index.js、build/build.mjs、build/extract.mjs、verify/scripts/batch.mjs、
 * verify/scripts/verify.mjs 各自 `existsSync ? JSON.parse(readFileSync(...)) : fallback`。
 *   readJson(file, fallback) — 文件缺失返回 fallback；JSON 解析异常向上抛，由调用方按
 *     自身口径分类（store.mjs 的 TK-42 分类错误码路径不走这里兜底）。
 */
import fs from 'node:fs';

export function readJson(file, fallback) {
  if (!fs.existsSync(file)) return fallback;
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

/* 分类守卫读（TK-80 / D7-#20）：缺失回落 fallback；读取或解析失败返回 {ok:false,error,file}，
 * 由调用方按自身错误码分类早失败；读取或解析失败保持可见，调用方据此给出检查指引。 */
export function guardedRead(file, fallback) {
  if (!fs.existsSync(file)) return { ok: true, value: fallback, missing: true };
  try {
    return { ok: true, value: JSON.parse(fs.readFileSync(file, 'utf8')), missing: false };
  } catch (err) {
    return { ok: false, error: err, file };
  }
}
