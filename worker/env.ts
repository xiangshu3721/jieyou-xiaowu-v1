import type { GrowthStore } from '../server/growth-store.js';
import type { LearningStore } from '../server/learning.js';
import type { OperationsStore } from '../server/operations-analytics.js';

export interface WorkerEnv {
  DEEPSEEK_API_KEY?: string;
  DEEPSEEK_MODEL?: string;
  DEEPSEEK_BASE_URL?: string;
  // DeepSeek enables thinking by default when the request omits this field.
  // Keep the production default unchanged; staging can explicitly opt out.
  DEEPSEEK_THINKING?: string;
  FEISHU_APP_ID?: string;
  FEISHU_APP_SECRET?: string;
  FEISHU_APP_TOKEN?: string;
  FEISHU_TABLE_ID?: string;
  FEISHU_BASE_URL?: string;
  APPOINTMENT_INCLUDE_METADATA?: string;
  APPOINTMENT_SOURCE_ENVIRONMENT?: string;
  PROMPT_VERSION?: string;
  DEV_TOKEN?: string;
  CLOUDBASE_APIKEY?: string;
  CLOUDBASE_ENV_ID?: string;
  CLOUDBASE_API_ENDPOINT?: string;
  GROWTH_TABLE_PREFIX?: string;
  GROWTH_ENABLED?: string;
  LEARNING_ENABLED?: string;
  OPERATIONS_ENABLED?: string;
  OPERATIONS_API_TOKEN?: string;
  OPERATIONS_HASH_SECRET?: string;
  OPERATIONS_FEISHU_TABLE_ID?: string;
}

export interface StoredAppointmentState {
  requestId: string;
  status: 'processing' | 'submitted' | 'failed';
  recordId?: string;
  createdAt: string;
  updatedAt: string;
  error?: string;
}

export class ExternalServiceError extends Error {
  constructor(
    message: string,
    public readonly code: 'DEEPSEEK_UNAVAILABLE' | 'FEISHU_UNAVAILABLE',
    public readonly remoteCode?: number,
  ) {
    super(message);
    this.name = 'ExternalServiceError';
  }
}

export interface DeepSeekCompletion {
  content: string;
  model: string | null;
  finishReason: string | null;
}

export interface DeepSeekCompletionOptions {
  maxTokens?: number;
}

export type DeepSeekMessage = { role: 'system' | 'user' | 'assistant'; content: string };

export interface PromptBundle {
  chat: string;
  mirrorCard?: string;
  classifier: string;
  router: string;
  safety: string;
  summary: string;
  reviewer: string;
  growthEvent: string;
  growthInsight: string;
  growthLocalMirror?: string;
}

export interface PromptMetadata {
  version?: string;
  files: string[];
}

export interface HandlerDeps {
  prompts: PromptBundle;
  promptMetadata: PromptMetadata;
  allowAllOrigins?: boolean;
  skipRateLimit?: boolean;
  learningStore?: LearningStore | null;
  growthStore?: GrowthStore | null;
  operationsStore?: OperationsStore | null;
  callDeepSeekCompletion?: (
    messages: DeepSeekMessage[],
    temperature?: number,
    options?: DeepSeekCompletionOptions,
  ) => Promise<DeepSeekCompletion>;
  callDeepSeek?: (messages: DeepSeekMessage[], temperature?: number) => Promise<string>;
}

export function apiConfig(env: WorkerEnv) {
  return {
    deepseek: {
      apiKey: env.DEEPSEEK_API_KEY || '',
      model: env.DEEPSEEK_MODEL || 'deepseek-chat',
      baseUrl: env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com',
      thinkingDisabled: env.DEEPSEEK_THINKING === 'false',
    },
    feishu: {
      appId: env.FEISHU_APP_ID || '',
      appSecret: env.FEISHU_APP_SECRET || '',
      appToken: env.FEISHU_APP_TOKEN || '',
      tableId: env.FEISHU_TABLE_ID || '',
      baseUrl: env.FEISHU_BASE_URL || 'https://open.feishu.cn',
    },
  };
}

export function configurationStatus(env: WorkerEnv, deps?: Partial<HandlerDeps>) {
  const config = apiConfig(env);
  return {
    deepseekConfigured: Boolean(config.deepseek.apiKey),
    feishuConfigured: Boolean(config.feishu.appId && config.feishu.appSecret && config.feishu.appToken && config.feishu.tableId),
    learningConfigured: deps?.learningStore !== undefined
      ? Boolean(deps.learningStore)
      : env.LEARNING_ENABLED !== 'false' && Boolean(env.CLOUDBASE_APIKEY && env.CLOUDBASE_ENV_ID),
    growthConfigured: deps?.growthStore !== undefined
      ? Boolean(deps.growthStore)
      : env.GROWTH_ENABLED !== 'false' && Boolean(env.CLOUDBASE_APIKEY && env.CLOUDBASE_ENV_ID),
    operationsConfigured: env.OPERATIONS_ENABLED === 'true' && Boolean(config.feishu.appId && config.feishu.appSecret && config.feishu.appToken && env.OPERATIONS_FEISHU_TABLE_ID && env.OPERATIONS_API_TOKEN && env.OPERATIONS_HASH_SECRET),
    devConfigured: Boolean(env.DEV_TOKEN),
  };
}
