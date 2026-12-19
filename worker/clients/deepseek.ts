import { apiConfig, ExternalServiceError, type DeepSeekCompletion, type DeepSeekCompletionOptions, type DeepSeekMessage, type WorkerEnv } from '../env.js';
import { timeoutSignal } from '../http-utils.js';

export async function callDeepSeekCompletion(
  env: WorkerEnv,
  messages: DeepSeekMessage[],
  temperature = 0.4,
  options: DeepSeekCompletionOptions = {},
): Promise<DeepSeekCompletion> {
  const config = apiConfig(env).deepseek;
  if (!config.apiKey) throw new ExternalServiceError('DeepSeek 尚未配置', 'DEEPSEEK_UNAVAILABLE');
  const timeout = timeoutSignal(35_000);
  try {
    const response = await fetch(`${config.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.apiKey}` },
      body: JSON.stringify({
        model: config.model,
        messages,
        temperature,
        stream: false,
        ...(config.thinkingDisabled ? { thinking: { type: 'disabled' } } : {}),
        ...(options.maxTokens ? { max_tokens: options.maxTokens } : {}),
      }),
      signal: timeout.signal,
    });
    const payload = await response.json().catch(() => null) as {
      model?: string;
      choices?: Array<{ finish_reason?: string | null; message?: { content?: string | null } }>;
      error?: { message?: string };
    } | null;
    if (!response.ok) throw new ExternalServiceError(payload?.error?.message || `DeepSeek HTTP ${response.status}`, 'DEEPSEEK_UNAVAILABLE');
    const choice = payload?.choices?.[0];
    return {
      content: choice?.message?.content?.trim() || '',
      model: typeof payload?.model === 'string' ? payload.model : null,
      finishReason: typeof choice?.finish_reason === 'string' ? choice.finish_reason : null,
    };
  } catch (error) {
    if (error instanceof ExternalServiceError) throw error;
    throw new ExternalServiceError(error instanceof Error ? error.message : 'DeepSeek 请求失败', 'DEEPSEEK_UNAVAILABLE');
  } finally {
    timeout.clear();
  }
}

export async function callDeepSeek(env: WorkerEnv, messages: DeepSeekMessage[], temperature = 0.4) {
  const completion = await callDeepSeekCompletion(env, messages, temperature);
  if (!completion.content) throw new ExternalServiceError('DeepSeek 返回内容为空', 'DEEPSEEK_UNAVAILABLE');
  return completion.content;
}
