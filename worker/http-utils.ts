import type { ChatMessage } from '../src/shared.js';
import type { WorkerEnv } from './env.js';

const jsonHeaders = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
};

export const productionOrigin = 'https://xiangshu3721.github.io';

const requestCounts = new Map<string, { count: number; resetAt: number }>();

export function json(status: number, body: unknown, request?: Request, allowAllOrigins = false) {
  const corsHeaders: Record<string, string> = allowAllOrigins
    ? { 'Access-Control-Allow-Origin': '*' }
    : request?.headers.get('Origin') === productionOrigin
      ? { 'Access-Control-Allow-Origin': productionOrigin }
      : {};
  return new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: {
      ...jsonHeaders,
      ...corsHeaders,
      'Access-Control-Allow-Headers': 'Content-Type, X-Dev-Token',
      'Access-Control-Allow-Methods': 'DELETE, GET, POST, OPTIONS',
    },
  });
}

export function stringValue(value: unknown, max = 4_000) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

export function messagesValue(value: unknown, preserveIssueHistory = false): ChatMessage[] {
  if (!Array.isArray(value)) return [];
  const valid = value.filter((item): item is ChatMessage => Boolean(item && typeof item === 'object'
    && ((item as ChatMessage).role === 'user' || (item as ChatMessage).role === 'assistant')
    && typeof (item as ChatMessage).content === 'string'));
  let selected: ChatMessage[];
  if (!preserveIssueHistory) {
    selected = valid.slice(-40);
  } else {
    // Keep a bounded sample of each old Issue even when many newer chat turns
    // push it out of the global last-40 window. Keep the first two facts and
    // the latest 18 exchanges per Issue, plus the latest 40 messages overall.
    const keep = new Set<number>();
    const byIssue = new Map<string, number[]>();
    valid.forEach((item, index) => {
      const key = item.issueId || 'issue-legacy';
      const indices = byIssue.get(key) || [];
      indices.push(index);
      byIssue.set(key, indices);
    });
    for (const indices of byIssue.values()) {
      for (const index of [...indices.slice(0, 2), ...indices.slice(-18)]) keep.add(index);
    }
    for (let index = Math.max(0, valid.length - 40); index < valid.length; index++) keep.add(index);
    // A single request is already capped at 1.5 MB; bound retained chat rows too.
    selected = [...keep].sort((a, b) => a - b).slice(-400).map((index) => valid[index]);
  }
  return selected.map((item) => ({
    role: item.role, content: item.content.slice(0, 4_000),
    id: typeof item.id === 'string' ? item.id.slice(0, 120) : undefined,
    issueId: typeof item.issueId === 'string' ? item.issueId.slice(0, 120) : undefined,
    createdAt: typeof item.createdAt === 'string' ? item.createdAt.slice(0, 40) : undefined,
  }));
}

export function conversationText(messages: ChatMessage[]) {
  return messages.map((message) => `${message.role === 'user' ? '用户' : 'AI'}：${message.content}`).join('\n').slice(-18_000);
}

export async function readBody(request: Request) {
  const bodyText = await request.text();
  if (new TextEncoder().encode(bodyText).byteLength > 1_500_000) throw new Error('请求体过大');
  try {
    return JSON.parse(bodyText || '{}') as Record<string, unknown>;
  } catch {
    throw new Error('请求格式不正确');
  }
}

export function timeoutSignal(milliseconds: number) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), milliseconds);
  return { signal: controller.signal, clear: () => clearTimeout(timeout) };
}

function clientKey(request: Request) {
  return request.headers.get('CF-Connecting-IP') || request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim() || 'anonymous';
}

export function rateLimit(request: Request, pathname: string, allowAllOrigins = false) {
  if (!['/api/chat', '/api/safety-gate', '/api/booking-summary', '/api/appointments', '/api/learning/events', '/api/learning/review', '/api/growth/events', '/api/growth/generate'].includes(pathname)) return null;
  const key = `${clientKey(request)}:${pathname}`;
  const now = Date.now();
  const current = requestCounts.get(key);
  if (!current || current.resetAt <= now) {
    requestCounts.set(key, { count: 1, resetAt: now + 10 * 60_000 });
    return null;
  }
  current.count += 1;
  if (current.count > 30) return json(429, { error: '请求过于频繁，请稍后再试', code: 'RATE_LIMITED' }, request, allowAllOrigins);
  return null;
}

export function isDevAuthorized(request: Request, env: WorkerEnv) {
  return Boolean(env.DEV_TOKEN && request.headers.get('X-Dev-Token') === env.DEV_TOKEN);
}

export function isOperationsAuthorized(request: Request, env: WorkerEnv) {
  return Boolean(env.OPERATIONS_API_TOKEN && request.headers.get('Authorization') === `Bearer ${env.OPERATIONS_API_TOKEN}`);
}
