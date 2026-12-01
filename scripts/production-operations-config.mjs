import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const productionEnvironmentId = 'root-journey-prod-d4d7pzd0a8f805';
export const productionFunctionName = 'jieyou-http-api';
export const operationsTableId = 'tbllPhhbQ52RJsTM';

const legacyRequiredKeys = [
  'CLOUDBASE_ENV_ID',
  'DEEPSEEK_API_KEY',
  'DEEPSEEK_BASE_URL',
  'DEEPSEEK_MODEL',
  'DEV_TOKEN',
  'FEISHU_APP_ID',
  'FEISHU_APP_SECRET',
  'FEISHU_APP_TOKEN',
  'FEISHU_BASE_URL',
  'FEISHU_TABLE_ID',
  'PROMPT_VERSION',
];

export const operationsKeys = [
  'OPERATIONS_FEISHU_TABLE_ID',
  'OPERATIONS_API_TOKEN',
  'OPERATIONS_HASH_SECRET',
  'OPERATIONS_ENABLED',
];

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function fingerprint(value) {
  return createHash('sha256').update(value).digest('hex').slice(0, 16);
}

function targetFunction(config) {
  const fn = (config.functions || []).find((candidate) => candidate.name === productionFunctionName);
  if (!fn || !fn.envVariables || typeof fn.envVariables !== 'object') throw new Error(`生产函数 ${productionFunctionName} 或其环境变量不存在`);
  return fn;
}

export function mergeProductionOperationsConfig(remoteConfig, additions) {
  const merged = clone(remoteConfig);
  const current = targetFunction(remoteConfig).envVariables;
  const target = targetFunction(merged);
  const missingLegacy = legacyRequiredKeys.filter((key) => !current[key]);
  if (missingLegacy.length) throw new Error(`生产配置缺少既有变量：${missingLegacy.join(', ')}`);
  if (current.OPERATIONS_FEISHU_TABLE_ID || current.OPERATIONS_API_TOKEN || current.OPERATIONS_HASH_SECRET || current.OPERATIONS_ENABLED) {
    throw new Error('生产配置已经包含运营统计变量；拒绝覆盖或轮换现有值');
  }
  if (additions.OPERATIONS_FEISHU_TABLE_ID !== operationsTableId || additions.OPERATIONS_ENABLED !== 'false') {
    throw new Error('运营统计初始配置必须指向已验收统计表且保持关闭');
  }
  if (!additions.OPERATIONS_API_TOKEN || !additions.OPERATIONS_HASH_SECRET) throw new Error('运营统计密钥不能为空');

  target.envVariables = { ...current, ...additions };
  const beforeKeys = Object.keys(current).sort();
  const afterKeys = Object.keys(target.envVariables).sort();
  const changed = beforeKeys.filter((key) => target.envVariables[key] !== current[key]);
  const removed = beforeKeys.filter((key) => !Object.hasOwn(target.envVariables, key));
  const added = afterKeys.filter((key) => !Object.hasOwn(current, key));
  if (changed.length || removed.length || added.length !== operationsKeys.length || !operationsKeys.every((key) => added.includes(key))) {
    throw new Error('配置合并不满足仅新增四个运营变量的安全条件');
  }
  return { merged, diff: { preserved: beforeKeys, added, changed, removed } };
}

function run(command, args, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, env: process.env });
    let output = '';
    child.stdout.on('data', (chunk) => { output += chunk; });
    child.stderr.on('data', (chunk) => { output += chunk; });
    child.on('error', reject);
    child.on('exit', (code) => code === 0 ? resolve(output) : reject(new Error(`${command} exited with ${code}: ${output.slice(-1000)}`)));
  });
}

function redactedReport(diff, additions, mode) {
  return {
    mode,
    environment: productionEnvironmentId,
    function: productionFunctionName,
    preserved_variables: diff.preserved,
    added_variables: diff.added,
    changed_variables: diff.changed,
    removed_variables: diff.removed,
    additions: Object.fromEntries(Object.entries(additions).map(([key, value]) => [key, {
      configured: Boolean(value),
      fingerprint: key === 'OPERATIONS_FEISHU_TABLE_ID' || key === 'OPERATIONS_ENABLED' ? undefined : fingerprint(value),
    }])),
  };
}

function parseArgs(argv) {
  const apply = argv.includes('--apply');
  const dryRun = argv.includes('--dry-run');
  if (apply === dryRun) throw new Error('必须且只能指定 --dry-run 或 --apply');
  if (apply && process.env.CONFIRM_PRODUCTION_OPERATIONS_CONFIG !== 'add-disabled-operations-v1') {
    throw new Error('生产配置写入需要 CONFIRM_PRODUCTION_OPERATIONS_CONFIG=add-disabled-operations-v1');
  }
  return { apply };
}

function makeAdditions(apply) {
  return {
    OPERATIONS_FEISHU_TABLE_ID: operationsTableId,
    OPERATIONS_API_TOKEN: apply ? randomBytes(32).toString('base64url') : 'preview-api-token',
    OPERATIONS_HASH_SECRET: apply ? randomBytes(32).toString('base64url') : 'preview-hash-secret',
    OPERATIONS_ENABLED: 'false',
  };
}

export function productionConfigUpdateArgs() {
  // The installed CLI has no --env-mode option. The payload is the freshly pulled
  // full config plus four additions, so --yes is safe even if this update is full-replace.
  return ['config', 'update', 'fn', productionFunctionName, '--env-id', productionEnvironmentId, '--yes', '--json'];
}

async function readConfig(tcb, cwd, output) {
  await run(tcb, ['config', 'pull', 'fn', productionFunctionName, '--env-id', productionEnvironmentId, '--output', output, '--json'], cwd);
  return JSON.parse(await readFile(output, 'utf8'));
}

async function main() {
  const { apply } = parseArgs(process.argv.slice(2));
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const tcb = process.env.TCB_BIN || 'tcb';
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'jieyou-production-operations-config-'));
  try {
    const beforePath = path.join(tempDir, 'before.json');
    const before = await readConfig(tcb, root, beforePath);
    const additions = makeAdditions(apply);
    const { merged, diff } = mergeProductionOperationsConfig(before, additions);
    if (!apply) {
      console.log(JSON.stringify(redactedReport(diff, additions, 'dry-run'), null, 2));
      return;
    }

    const configPath = path.join(tempDir, 'cloudbaserc.json');
    await writeFile(configPath, JSON.stringify(merged, null, 2));
    await run(tcb, productionConfigUpdateArgs(), tempDir);
    const after = await readConfig(tcb, root, path.join(tempDir, 'after.json'));
    const afterVariables = targetFunction(after).envVariables;
    const expectedVariables = targetFunction(merged).envVariables;
    const mismatch = Object.keys(expectedVariables).filter((key) => afterVariables[key] !== expectedVariables[key])
      .concat(Object.keys(afterVariables).filter((key) => !Object.hasOwn(expectedVariables, key)));
    if (mismatch.length) throw new Error(`生产配置回读不一致：${[...new Set(mismatch)].join(', ')}`);
    console.log(JSON.stringify(redactedReport(diff, additions, 'applied-and-readback-verified'), null, 2));
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
