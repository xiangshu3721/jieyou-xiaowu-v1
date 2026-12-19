import { configurationStatus, type HandlerDeps, type WorkerEnv } from '../env.js';
import { isDevAuthorized, json } from '../http-utils.js';

export function handleDevRoutes(request: Request, url: URL, env: WorkerEnv, deps: HandlerDeps): Response | null {
  const allowAll = Boolean(deps.allowAllOrigins);

  if (request.method === 'GET' && url.pathname === '/api/health') {
    return json(200, {
      ok: true,
      service: 'jieyou-xiaowu-v1',
      promptVersion: env.PROMPT_VERSION || 'v1.9.0',
      ...configurationStatus(env, deps),
    }, request, allowAll);
  }

  if (request.method === 'GET' && url.pathname === '/api/dev/rules') {
    if (!isDevAuthorized(request, env)) return json(401, { error: '需要 /dev 调试口令' }, request, allowAll);
    return json(200, {
      promptMetadata: { ...deps.promptMetadata, version: env.PROMPT_VERSION || deps.promptMetadata.version || 'v1.9.0' },
      promptTexts: deps.prompts,
      ...configurationStatus(env, deps),
    }, request, allowAll);
  }

  return null;
}
