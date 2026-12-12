import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleApi, type WorkerEnv } from './handler.js';

const fixture = JSON.parse(readFileSync(new URL('../tests/dialogue-v3-fixtures.v1.json', import.meta.url), 'utf8')) as {
  cases: Array<{ id: string; checks: Array<{ kind: string; expected?: Record<string, any> }> }>;
  trajectories: Array<{ id: string; checks: Array<{ kind: string; expected?: Record<string, any> }> }>;
};

const baseEnv: WorkerEnv = {
  DEEPSEEK_API_KEY: 'mock-deepseek-key',
  DEEPSEEK_MODEL: 'deepseek-chat',
  DEEPSEEK_BASE_URL: 'https://deepseek.test',
  FEISHU_APP_ID: 'mock-app-id',
  FEISHU_APP_SECRET: 'mock-app-secret',
  FEISHU_APP_TOKEN: 'mock-base-token',
  FEISHU_TABLE_ID: 'tbl-staging-test',
  FEISHU_BASE_URL: 'https://feishu.test',
  APPOINTMENT_INCLUDE_METADATA: 'true',
  APPOINTMENT_SOURCE_ENVIRONMENT: 'staging',
  PROMPT_VERSION: 'dialogue-v3-fixture',
  CLOUDBASE_ENV_ID: 'root-journey-prod-d4d7pzd0a8f805',
  CLOUDBASE_APIKEY: 'mock-cloudbase-key',
  GROWTH_ENABLED: 'false',
  LEARNING_ENABLED: 'false',
};

let fetchMock: ReturnType<typeof vi.fn>;
let sequence = 0;

function request() {
  sequence += 1;
  return new Request('https://staging.test/api/chat', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': `203.0.113.${sequence}` },
    body: JSON.stringify({
      sessionId: `dialogue-v3-fixture-${sequence}`,
      messages: [{ role: 'user', content: '我只是想继续聊刚才那件事。' }],
    }),
  });
}

function deepSeekResponse(content: string | null, finishReason: string | null = 'stop') {
  return new Response(JSON.stringify({
    model: 'deepseek-chat',
    choices: [{ finish_reason: finishReason, message: { content } }],
  }), { status: 200, headers: { 'content-type': 'application/json' } });
}

async function body(response: Response) {
  return await response.json() as Record<string, any>;
}

describe('D8-T31 / D8-MT-H：模型空输出与截断的 Worker HTTP 契约', () => {
  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('D8-T31：空模型输出返回 502，不伪装成成功', async () => {
    fetchMock.mockResolvedValueOnce(deepSeekResponse(null));
    const response = await handleApi(request(), baseEnv);
    const result = await body(response);
    const expected = fixture.cases.find((item) => item.id === 'D8-T31')?.checks.find((item) => item.kind === 'worker_contract')?.expected;

    expect(expected).toBeTruthy();
    expect(response.status).toBe(expected?.emptyStatus);
    expect(result.code).toBe(expected?.emptyCode);
    expect(fetchMock).toHaveBeenCalledTimes(expected?.maxCalls);
    expect(result.diagnostics).toMatchObject({ codes: ['MODEL_SUCCESS', 'MODEL_EMPTY'], fallback_used: false });
  });

  it('D8-T31 / D8-MT-H：截断输出返回 502，单次请求不触发无界重试', async () => {
    fetchMock.mockResolvedValueOnce(deepSeekResponse('{"assistant_reply":"没有说完"', 'length'));
    const response = await handleApi(request(), baseEnv);
    const result = await body(response);
    const single = fixture.cases.find((item) => item.id === 'D8-T31')?.checks.find((item) => item.kind === 'worker_contract')?.expected;
    const trajectory = fixture.trajectories.find((item) => item.id === 'D8-MT-H')?.checks.find((item) => item.kind === 'worker_contract')?.expected;

    expect(single).toBeTruthy();
    expect(trajectory).toBeTruthy();
    expect(response.status).toBe(single?.truncatedStatus);
    expect(result.code).toBe(single?.truncatedCode);
    expect(fetchMock).toHaveBeenCalledTimes(trajectory?.maxCalls);
    expect(result.diagnostics).toMatchObject({ codes: ['MODEL_SUCCESS', 'MODEL_OUTPUT_TRUNCATED'], finish_reason: 'length', fallback_used: false });
  });
});
