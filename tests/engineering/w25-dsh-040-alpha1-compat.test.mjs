/* DSH 0.4.0-alpha.1 适配回归（W25）：
 * - 插件清单的 engines.dsh / peerDependencies 与 0.4.0-alpha.1 安装对齐；
 * - 按升级指南 v0.4.0-alpha.1/cordis-associate-colon，Client 关联服务键从 remote.<namespace>
 *   迁到 remote:<namespace>：ctx.get('remote:mathLecture')；ctx.remote.mathLecture 属性访问不变，
 *   仍作为 ctx.get 未命中时的回退；
 * - 源片与构建产物 client.js 都锁定新键，旧 ctx.get('remote.mathLecture') 不再出现。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadInstrumentedClient } from '../client/client-probe.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const PLUGIN = path.join(ROOT, 'src/plugin/math-lecture');

test('W25 DSH 0.4.0-alpha.1: 插件版本、engines.dsh 与 peerDependencies 对齐', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(PLUGIN, 'package.json'), 'utf8'));
  assert.equal(pkg.name, '@aixineiar/math-lecture');
  assert.equal(pkg.version, '0.3.0');
  assert.equal(pkg.engines.node, '>=22.7');
  assert.equal(pkg.engines.dsh, '^0.4.0-alpha.1', 'engines.dsh 以运行版本 0.4.0-alpha.1 为下界');
  assert.equal(pkg.peerDependencies['@deepseek-ai/cordis'], '~4.2.2-alpha.3');
  assert.equal(pkg.peerDependencies['@deepseek-ai/dsh-typert-protocol'], '0.4.0-alpha.1');
  assert.equal(pkg.peerDependencies.zod, '~4.6.6');
  assert.ok(pkg.files.includes('CHANGELOG.md'), '变更记录随包发布');
});

test('W25 DSH 0.4.0-alpha.1: Client 源片与构建产物使用 remote:mathLecture 关联服务键', () => {
  for (const rel of ['src/transport/40-bridge-rpc.js', 'client.js']) {
    const text = fs.readFileSync(path.join(PLUGIN, rel), 'utf8');
    assert.ok(text.includes("ctx.get('remote:mathLecture')"), `${rel} 使用冒号关联服务键`);
    assert.equal(text.includes("ctx.get('remote.mathLecture')"), false, `${rel} 不得再以旧点号键调用 ctx.get`);
    assert.ok(text.includes('ctx.remote.mathLecture'), `${rel} 保留 ctx.remote.mathLecture 属性访问`);
  }
});

test('W25 DSH 0.4.0-alpha.1: createApi 经 ctx.get(remote:mathLecture) 调 RPC，属性回退仍可用', async () => {
  const { helpers } = loadInstrumentedClient({ expose: ['createApi'] });
  const calls = [];
  const gateway = {
    async listWorkspaces(...args) {
      calls.push(['listWorkspaces', args.length]);
      return { activeId: 'default', workspaces: [] };
    },
  };
  const keys = [];
  const api = helpers.createApi({
    get(key) {
      keys.push(key);
      return key === 'remote:mathLecture' ? gateway : undefined;
    },
  });
  assert.deepEqual(await api.listWorkspaces(), { activeId: 'default', workspaces: [] });
  assert.deepEqual(keys, ['remote:mathLecture'], '命名空间从新的关联服务键解析');
  assert.deepEqual(calls, [['listWorkspaces', 0]]);

  const fallbackCalls = [];
  const fallback = helpers.createApi({
    get: () => undefined,
    remote: {
      mathLecture: {
        async listWorkspaces() {
          fallbackCalls.push('listWorkspaces');
          return { activeId: 'default', workspaces: [] };
        },
      },
    },
  });
  await fallback.listWorkspaces();
  assert.deepEqual(fallbackCalls, ['listWorkspaces'], 'ctx.get 未命中时仍走 ctx.remote.mathLecture 属性回退');
});
