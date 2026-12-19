import { clearGrowthWatch, deleteGrowthMemory, generateGrowthSnapshot, recordGrowthEvent, recordGrowthFeedback, recentGrowth, saveGrowthWatch } from '../../server/growth-service.js';
import type { GrowthStore } from '../../server/growth-store.js';
import { callDeepSeek } from '../clients/deepseek.js';
import type { HandlerDeps, WorkerEnv } from '../env.js';
import { createCloudBaseGrowthStore } from '../growth-store.js';
import { isDevAuthorized, json, readBody } from '../http-utils.js';

let growthStoreCache: { key: string; store: GrowthStore | null } | null = null;

export function growthStoreFor(env: WorkerEnv, deps?: HandlerDeps): GrowthStore | null {
  if (deps?.growthStore !== undefined) return deps.growthStore;
  if (env.GROWTH_ENABLED === 'false') return null;
  const key = `${env.CLOUDBASE_ENV_ID || ''}:${env.CLOUDBASE_APIKEY || ''}:${env.GROWTH_TABLE_PREFIX || ''}`;
  if (growthStoreCache?.key === key) return growthStoreCache.store;
  const store = createCloudBaseGrowthStore(env);
  growthStoreCache = { key, store };
  return store;
}

export async function handleGrowthRoutes(request: Request, url: URL, env: WorkerEnv, deps: HandlerDeps): Promise<Response | null> {
  if (!url.pathname.startsWith('/api/growth/')) return null;
  const allowAll = Boolean(deps.allowAllOrigins);
  const store = growthStoreFor(env, deps);
  const invokeDeepSeek = deps.callDeepSeek || ((messages, temperature) => callDeepSeek(env, messages, temperature));

  if (request.method === 'POST' && url.pathname === '/api/growth/events') {
    const body = await readBody(request);
    const result = await recordGrowthEvent(body, store, invokeDeepSeek, deps.prompts.growthEvent);
    return json(result.status, result.body, request, allowAll);
  }

  if (request.method === 'GET' && url.pathname === '/api/growth/recent') {
    const result = await recentGrowth({ growthId: url.searchParams.get('growthId') || '', consent: url.searchParams.get('consent') === 'true' }, store);
    return json(result.status, result.body, request, allowAll);
  }

  if (request.method === 'GET' && url.pathname === '/api/growth/admin') {
    if (!isDevAuthorized(request, env)) return json(401, { error: '需要内部调试口令' }, request, allowAll);
    const result = await recentGrowth({ growthId: url.searchParams.get('growthId') || '', consent: true }, store);
    return json(result.status, result.body, request, allowAll);
  }

  if (request.method === 'POST' && url.pathname === '/api/growth/generate') {
    const body = await readBody(request);
    const result = await generateGrowthSnapshot(body, store, invokeDeepSeek, deps.prompts.growthInsight);
    return json(result.status, result.body, request, allowAll);
  }

  const growthFeedbackMatch = url.pathname.match(/^\/api\/growth\/insights\/([^/]+)\/feedback$/);
  if (request.method === 'POST' && growthFeedbackMatch) {
    const body = await readBody(request);
    const result = await recordGrowthFeedback({ ...body, snapshotId: body.snapshotId || decodeURIComponent(growthFeedbackMatch[1]) }, store);
    return json(result.status, result.body, request, allowAll);
  }

  if (request.method === 'POST' && url.pathname === '/api/growth/watch') {
    const body = await readBody(request);
    const result = await saveGrowthWatch(body, store);
    return json(result.status, result.body, request, allowAll);
  }

  if (request.method === 'GET' && url.pathname === '/api/growth/watch/active') {
    const result = await recentGrowth({ growthId: url.searchParams.get('growthId') || '', consent: url.searchParams.get('consent') === 'true' }, store);
    if (result.status !== 200) return json(result.status, result.body, request, allowAll);
    return json(200, { ok: true, watch: (result.body as { watch?: unknown }).watch || null }, request, allowAll);
  }

  if (request.method === 'DELETE' && url.pathname === '/api/growth/watch') {
    const body = await readBody(request);
    const result = await clearGrowthWatch(body, store);
    return json(result.status, result.body, request, allowAll);
  }

  if (request.method === 'DELETE' && url.pathname === '/api/growth/memory') {
    const body = await readBody(request);
    const result = await deleteGrowthMemory(body, store);
    return json(result.status, result.body, request, allowAll);
  }

  return null;
}
