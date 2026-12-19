import { deleteLearningSession, learningDashboard, recordLearningEvent, recordMentorFeedback, reviewConversation, runLearningInsights } from '../../server/learning-service.js';
import type { LearningStore } from '../../server/learning.js';
import { callDeepSeek } from '../clients/deepseek.js';
import type { HandlerDeps, WorkerEnv } from '../env.js';
import { isDevAuthorized, json, readBody } from '../http-utils.js';
import { createCloudBaseLearningStore } from '../learning-store.js';

let learningStoreCache: { key: string; store: LearningStore | null } | null = null;

function learningStoreFor(env: WorkerEnv, deps: HandlerDeps): LearningStore | null {
  if (deps.learningStore !== undefined) return deps.learningStore;
  if (env.LEARNING_ENABLED === 'false') return null;
  const key = `${env.CLOUDBASE_ENV_ID || ''}:${env.CLOUDBASE_APIKEY || ''}`;
  if (learningStoreCache?.key === key) return learningStoreCache.store;
  const store = createCloudBaseLearningStore(env);
  learningStoreCache = { key, store };
  return store;
}

export async function handleLearningRoutes(request: Request, url: URL, env: WorkerEnv, deps: HandlerDeps): Promise<Response | null> {
  if (!url.pathname.startsWith('/api/learning/')) return null;
  const allowAll = Boolean(deps.allowAllOrigins);
  const store = learningStoreFor(env, deps);
  const invokeDeepSeek = deps.callDeepSeek || ((messages, temperature) => callDeepSeek(env, messages, temperature));

  if (request.method === 'POST' && url.pathname === '/api/learning/events') {
    const body = await readBody(request);
    const result = await recordLearningEvent(body, store);
    return json(result.status, result.body, request, allowAll);
  }

  if (request.method === 'POST' && url.pathname === '/api/learning/review') {
    const body = await readBody(request);
    const result = await reviewConversation(body, store, invokeDeepSeek, deps.prompts.reviewer);
    return json(result.status, result.body, request, allowAll);
  }

  if (request.method === 'POST' && url.pathname === '/api/learning/session/delete') {
    const body = await readBody(request);
    const result = await deleteLearningSession(body, store);
    return json(result.status, result.body, request, allowAll);
  }

  if (request.method === 'GET' && url.pathname === '/api/learning/dashboard') {
    if (!isDevAuthorized(request, env)) return json(401, { error: '需要 /dev 调试口令' }, request, allowAll);
    const result = await learningDashboard(store, env.PROMPT_VERSION || 'v1.9.0');
    return json(result.status, result.body, request, allowAll);
  }

  if (request.method === 'POST' && url.pathname === '/api/learning/insights/run') {
    if (!isDevAuthorized(request, env)) return json(401, { error: '需要 /dev 调试口令' }, request, allowAll);
    const result = await runLearningInsights(store, env.PROMPT_VERSION || 'v1.9.0');
    return json(result.status, result.body, request, allowAll);
  }

  if (request.method === 'POST' && url.pathname === '/api/learning/mentor-feedback') {
    if (!isDevAuthorized(request, env)) return json(401, { error: '需要 /dev 调试口令' }, request, allowAll);
    const body = await readBody(request);
    const result = await recordMentorFeedback(body, store);
    return json(result.status, result.body, request, allowAll);
  }

  return null;
}
