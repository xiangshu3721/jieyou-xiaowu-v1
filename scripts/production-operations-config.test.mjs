import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { mergeProductionOperationsConfig, operationsKeys, operationsTableId, productionConfigUpdateArgs } from './production-operations-config.mjs';

const existing = {
  envId: 'root-journey-prod-d4d7pzd0a8f805',
  functions: [{
    name: 'jieyou-http-api',
    type: 'HTTP',
    runtime: 'Nodejs20.19',
    envVariables: Object.fromEntries([
      'CLOUDBASE_ENV_ID', 'DEEPSEEK_API_KEY', 'DEEPSEEK_BASE_URL', 'DEEPSEEK_MODEL', 'DEV_TOKEN',
      'FEISHU_APP_ID', 'FEISHU_APP_SECRET', 'FEISHU_APP_TOKEN', 'FEISHU_BASE_URL', 'FEISHU_TABLE_ID', 'PROMPT_VERSION',
    ].map((key) => [key, `original-${key}`])),
  }],
};

const additions = {
  OPERATIONS_FEISHU_TABLE_ID: operationsTableId,
  OPERATIONS_API_TOKEN: 'test-api-token',
  OPERATIONS_HASH_SECRET: 'test-hash-secret',
  OPERATIONS_ENABLED: 'false',
};

describe('production operations configuration merge', () => {
  it('updates only the production function, merging environment variables without interactive prompts', () => {
    assert.deepEqual(productionConfigUpdateArgs(), [
      'config', 'update', 'fn', 'jieyou-http-api',
      '--env-id', 'root-journey-prod-d4d7pzd0a8f805',
      '--env-mode', 'merge', '--yes', '--json',
    ]);
  });

  it('preserves every existing value and adds only the four disabled operations keys', () => {
    const { merged, diff } = mergeProductionOperationsConfig(existing, additions);
    const variables = merged.functions[0].envVariables;
    assert.deepEqual(Object.fromEntries(Object.keys(existing.functions[0].envVariables).map((key) => [key, variables[key]])), existing.functions[0].envVariables);
    assert.deepEqual(diff.changed, []);
    assert.deepEqual(diff.removed, []);
    assert.deepEqual(diff.added, operationsKeys.slice().sort());
    assert.equal(variables.OPERATIONS_ENABLED, 'false');
    assert.equal(existing.functions[0].envVariables.OPERATIONS_ENABLED, undefined);
  });

  it('refuses to overwrite an existing operations secret', () => {
    const configured = structuredClone(existing);
    configured.functions[0].envVariables.OPERATIONS_API_TOKEN = 'already-configured';
    assert.throws(() => mergeProductionOperationsConfig(configured, additions), /已经包含运营统计变量/);
  });
});
