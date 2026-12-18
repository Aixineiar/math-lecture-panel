/* 覆盖 TK-52（D1-#5）parseQuery 死导出清理
 * 核验卡: 导出删除或接线；方法: grep 消费点。
 * 核实结论: 全仓 grep 仅 query.mjs 内部 locate 消费；TK-13 全文检索不消费 parseQuery
 * （全文检索走独立 token 索引，不解析「第N讲 例N.N」查询语义）。处置: 收回 export，保留内部调用。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as query from '../../src/plugin/math-lecture/lib/query.mjs';

test('TK-52: parseQuery 不再作为导出符号（内部私有保留）', () => {
  assert.equal(Object.prototype.hasOwnProperty.call(query, 'parseQuery'), false);
  assert.equal(query.parseQuery, undefined);
  // 既有定位能力仍在
  assert.equal(typeof query.locate, 'function');
  assert.equal(typeof query.listExamples, 'function');
  assert.equal(typeof query.searchFulltext, 'function');
});
