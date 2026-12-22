import type { HandlerDeps, WorkerEnv } from './env.js';
import { json, rateLimit } from './http-utils.js';
import { handleAppointmentRoutes } from './routes/appointments.js';
import { handleChatRoutes } from './routes/chat.js';
import { handleDevRoutes } from './routes/dev.js';
import { handleGrowthRoutes } from './routes/growth.js';
import { handleLearningRoutes } from './routes/learning.js';
import { handleOperationsRoutes } from './routes/operations.js';

export type { HandlerDeps, WorkerEnv } from './env.js';

export async function handleApiCore(request: Request, env: WorkerEnv, deps: HandlerDeps): Promise<Response> {
  const url = new URL(request.url);
  const allowAll = Boolean(deps.allowAllOrigins);

  if (request.method === 'OPTIONS') return json(204, {}, request, allowAll);

  if (!deps.skipRateLimit) {
    const limited = rateLimit(request, url.pathname, allowAll);
    if (limited) return limited;
  }

  const devResponse = handleDevRoutes(request, url, env, deps);
  if (devResponse) return devResponse;

  const learningResponse = await handleLearningRoutes(request, url, env, deps);
  if (learningResponse) return learningResponse;

  const operationsResponse = await handleOperationsRoutes(request, url, env, deps);
  if (operationsResponse) return operationsResponse;

  const growthResponse = await handleGrowthRoutes(request, url, env, deps);
  if (growthResponse) return growthResponse;

  const chatResponse = await handleChatRoutes(request, url, env, deps);
  if (chatResponse) return chatResponse;

  const appointmentResponse = await handleAppointmentRoutes(request, url, env, deps);
  if (appointmentResponse) return appointmentResponse;

  return json(404, { error: '接口不存在' }, request, allowAll);
}
