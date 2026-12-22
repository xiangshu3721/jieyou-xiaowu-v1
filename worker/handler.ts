import { handleApiCore, type HandlerDeps, type WorkerEnv } from './core.js';
import { promptMetadata, prompts } from './prompts.js';

export type { HandlerDeps, WorkerEnv } from './core.js';

export async function handleApi(request: Request, env: WorkerEnv, deps?: Partial<HandlerDeps>): Promise<Response> {
  return handleApiCore(request, env, {
    prompts,
    promptMetadata,
    ...deps,
  });
}
