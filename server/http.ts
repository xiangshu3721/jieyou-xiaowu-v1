import http from 'node:http';
import { hasRequiredAppointmentFields, type AppointmentInput } from '../src/shared.js';
import { handleApiCore, type WorkerEnv } from '../worker/core.js';
import { config } from './config.js';
import { callDeepSeek } from './deepseek.js';
import { FileGrowthStore } from './growth-store.js';
import { FileLearningStore } from './learning-store.js';
import { promptMetadata, prompts } from './prompts.js';

const maxBodyBytes = 1_500_000;
const learningStore = new FileLearningStore();
const growthStore = new FileGrowthStore();

export function isValidAppointmentRequest(input: AppointmentInput) {
  return hasRequiredAppointmentFields(input);
}

function readRawBody(request: http.IncomingMessage) {
  return new Promise<Buffer>((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer | string) => {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += buffer.length;
      if (size > maxBodyBytes) {
        reject(new Error('请求体过大'));
        request.destroy();
        return;
      }
      chunks.push(buffer);
    });
    request.on('end', () => resolve(Buffer.concat(chunks)));
    request.on('error', reject);
  });
}

function toWebRequest(request: http.IncomingMessage, body: Buffer) {
  const url = new URL(request.url || '/', `http://${request.headers.host || '127.0.0.1'}`);
  const headers = new Headers();
  for (const [key, value] of Object.entries(request.headers)) {
    if (typeof value === 'string') headers.set(key, value);
    else if (Array.isArray(value)) headers.set(key, value.join(','));
  }
  const method = (request.method || 'GET').toUpperCase();
  return new Request(url, {
    method,
    headers,
    body: method === 'GET' || method === 'HEAD' ? undefined : body.toString(),
  });
}

function localEnv(): WorkerEnv {
  return {
    ...process.env,
    DEEPSEEK_API_KEY: config.deepseek.apiKey,
    DEEPSEEK_MODEL: config.deepseek.model,
    DEEPSEEK_BASE_URL: config.deepseek.baseUrl,
    FEISHU_APP_ID: config.feishu.appId,
    FEISHU_APP_SECRET: config.feishu.appSecret,
    FEISHU_APP_TOKEN: config.feishu.appToken,
    FEISHU_TABLE_ID: config.feishu.tableId,
    FEISHU_BASE_URL: config.feishu.baseUrl,
    PROMPT_VERSION: config.promptVersion,
    DEV_TOKEN: config.devToken,
  };
}

export function createApiServer() {
  return http.createServer(async (incoming, outgoing) => {
    try {
      const body = await readRawBody(incoming);
      const response = await handleApiCore(toWebRequest(incoming, body), localEnv(), {
        prompts,
        promptMetadata,
        allowAllOrigins: true,
        skipRateLimit: true,
        learningStore,
        growthStore,
        callDeepSeek,
        callDeepSeekCompletion: async (messages, temperature) => ({
          content: await callDeepSeek(messages, temperature),
          model: config.deepseek.model,
          finishReason: 'stop',
        }),
      });
      outgoing.writeHead(response.status, Object.fromEntries(response.headers.entries()));
      outgoing.end(response.status === 204 || response.status === 304 ? undefined : await response.text());
    } catch (error) {
      outgoing.writeHead(500, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': '*',
      });
      outgoing.end(JSON.stringify({ error: error instanceof Error ? error.message : '服务器错误' }));
    }
  });
}
