import { clearGrowthWatch, deleteGrowthMemory, generateGrowthSnapshot, recordGrowthEvent, recordGrowthFeedback, recentGrowth, saveGrowthWatch } from '../../server/growth-service.js';
import type { GrowthStore } from '../../server/growth-store.js';
import { emergencyReply, recentSafetyStatus, safetyClarificationReply } from '../../server/rules.js';
import { callDeepSeek } from '../clients/deepseek.js';
import type { HandlerDeps, WorkerEnv } from '../env.js';
import { createCloudBaseGrowthStore } from '../growth-store.js';
import { isDevAuthorized, json, messagesValue, readBody } from '../http-utils.js';

interface LocalMirrorPattern {
  id: string;
  title: string;
  clues: string[];
  underlyingNeed: string;
  explorePrompt: string;
  confidence: 'HIGH' | 'MEDIUM' | 'LOW';
}

function parseJsonLoose(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    const parsed = JSON.parse(trimmed.slice(start, end + 1));
    return parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

function sanitizeConfidence(value: unknown): 'HIGH' | 'MEDIUM' | 'LOW' {
  return value === 'HIGH' || value === 'LOW' ? value : 'MEDIUM';
}

function normalizeLocalMirrorInsight(
  parsed: Record<string, unknown> | null,
  period: string,
  messageSignature: string,
  userCount: number,
  topWorry: string,
) {
  const rawPatterns = Array.isArray(parsed?.patterns) ? parsed.patterns : [];
  const patterns: LocalMirrorPattern[] = rawPatterns
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .slice(0, 3)
    .map((item, index) => ({
      id: typeof item.id === 'string' && item.id.trim() ? item.id.trim().slice(0, 32) : `pattern-${index + 1}`,
      title: typeof item.title === 'string' && item.title.trim() ? item.title.trim().slice(0, 48) : '反复拉扯的内在消耗',
      clues: Array.isArray(item.clues)
        ? item.clues.filter((clue): clue is string => typeof clue === 'string' && Boolean(clue.trim())).map((clue) => clue.trim().slice(0, 36)).slice(0, 2)
        : [],
      underlyingNeed: typeof item.underlyingNeed === 'string' && item.underlyingNeed.trim()
        ? item.underlyingNeed.trim().slice(0, 140)
        : '也许真正消耗你的不只是眼前这件事本身，而是你一直没有给自己留出停下来确认感受的空间。',
      explorePrompt: typeof item.explorePrompt === 'string' && item.explorePrompt.trim()
        ? item.explorePrompt.trim().slice(0, 60)
        : '我想围绕最近反复出现的这个卡点，慢慢看清楚我真正在意的是什么。',
      confidence: sanitizeConfidence(item.confidence),
    }));

  const fallbackPatterns: LocalMirrorPattern[] = patterns.length ? patterns : [{
    id: 'pattern-fallback-1',
    title: topWorry ? `容易在「${topWorry}」里独自硬扛` : '习惯先把压力一个人消化',
    clues: [],
    underlyingNeed: '也许你已经撑了很久，真正需要的不是更努力地解决，而是先被允许停下来喘一口气。',
    explorePrompt: topWorry ? `最近「${topWorry}」这件事总让我很累，想把里面最卡我的那块理清。` : '我想看看最近一直压着我、让我很难松下来的到底是什么。',
    confidence: 'MEDIUM',
  }];

  return {
    generatedAt: new Date().toISOString(),
    messageSignature,
    period,
    headline: typeof parsed?.headline === 'string' && parsed.headline.trim()
      ? parsed.headline.trim().slice(0, 90)
      : (topWorry ? `最近你的心思多次绕回到「${topWorry}」，谢谢你愿意停下来诚实地看看自己。` : '这几次倾诉里，你正在一步步把心里模糊的消耗看得更清楚。'),
    patterns: fallbackPatterns,
    strength: typeof parsed?.strength === 'string' && parsed.strength.trim()
      ? parsed.strength.trim().slice(0, 110)
      : '即使在感到疲惫和混乱的时候，你依然愿意停下来面对自己的真实感受，这本身就是很可贵的内在力量。',
    gentleFocus: typeof parsed?.gentleFocus === 'string' && parsed.gentleFocus.trim()
      ? parsed.gentleFocus.trim().slice(0, 80)
      : '这周当心里再次发紧时，先停 3 秒问自己一句：“我现在最需要的是什么？”',
    suggestHumanMentor: parsed?.suggestHumanMentor === true || userCount >= 8,
    humanMentorNote: typeof parsed?.humanMentorNote === 'string' && parsed.humanMentorNote.trim()
      ? parsed.humanMentorNote.trim().slice(0, 90)
      : (userCount >= 8 ? '这些话题已经反复陪了你一阵子，如果想在更安全的空间里一对一理透，随时可以免费预约真人导师聊聊。' : ''),
  };
}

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

  if (request.method === 'POST' && url.pathname === '/api/growth/local-insight') {
    const body = await readBody(request);
    const period = body.period === '7d' || body.period === 'all' ? body.period : '30d';
    const messageSignature = typeof body.messageSignature === 'string' ? body.messageSignature.slice(0, 120) : '';
    const topWorry = typeof body.topWorry === 'string' ? body.topWorry.trim().slice(0, 30) : '';
    const messages = messagesValue(body.messages, true).slice(-30);
    const userMessages = messages.filter((item) => item.role === 'user');
    if (userMessages.length < 3) {
      return json(200, { ok: true, ready: false, reason: '再多聊几句后，就能为你照见背后反复出现的模式。' }, request, allowAll);
    }
    const safetyStatus = recentSafetyStatus(messages);
    if (safetyStatus !== 'NO_SIGNAL_DETECTED') {
      return json(200, {
        ok: true,
        ready: true,
        insight: {
          generatedAt: new Date().toISOString(),
          messageSignature,
          period,
          safetyPaused: true,
          safetyMessage: safetyStatus === 'URGENT' ? emergencyReply : safetyClarificationReply,
          headline: '此刻最重要的是你的安全与被稳稳接住，我们先把模式梳理放一放。',
          patterns: [],
          strength: '',
          gentleFocus: '',
          suggestHumanMentor: false,
          humanMentorNote: '',
        },
      }, request, allowAll);
    }
    const cards = Array.isArray(body.cards)
      ? body.cards.slice(0, 10).map((item: unknown) => {
        const record = item && typeof item === 'object' ? item as Record<string, unknown> : {};
        return `${String(record.category || '').slice(0, 12)}「${String(record.title || '').slice(0, 24)}」`;
      }).filter((item) => item !== '「」')
      : [];
    const quizzes = Array.isArray(body.quizzes)
      ? body.quizzes.slice(0, 6).map((item: unknown) => {
        const record = item && typeof item === 'object' ? item as Record<string, unknown> : {};
        return `${String(record.quizTitle || '').slice(0, 24)}（${String(record.levelLabel || '').slice(0, 20)}）`;
      }).filter((item) => item !== '（）')
      : [];
    const feedback = body.feedback && typeof body.feedback === 'object' ? body.feedback as Record<string, unknown> : {};
    const contextLines = [
      `时间范围：${period === '7d' ? '最近 7 天' : period === '30d' ? '最近 30 天' : '全部记录'}`,
      `用户近期表达（共 ${userMessages.length} 条，按时间顺序）：`,
      ...userMessages.slice(-18).map((item, idx) => `${idx + 1}. ${item.content.slice(0, 240)}`),
      cards.length ? `抽过的 ASVA 解忧卡：${cards.join('、')}` : '',
      quizzes.length ? `近期自测记录：${quizzes.join('、')}` : '',
      Object.keys(feedback).length ? `历史反馈参考：${JSON.stringify(feedback).slice(0, 300)}` : '',
    ].filter(Boolean).join('\n');

    try {
      const systemPrompt = deps.prompts.growthLocalMirror || deps.prompts.growthInsight;
      const raw = await invokeDeepSeek([
        { role: 'system', content: systemPrompt },
        { role: 'user', content: contextLines },
      ], 0.35);
      const parsed = parseJsonLoose(raw);
      const insight = normalizeLocalMirrorInsight(parsed, period, messageSignature, userMessages.length, topWorry);
      return json(200, { ok: true, ready: true, insight, source: parsed ? 'model' : 'fallback' }, request, allowAll);
    } catch {
      const insight = normalizeLocalMirrorInsight(null, period, messageSignature, userMessages.length, topWorry);
      return json(200, { ok: true, ready: true, insight, source: 'fallback' }, request, allowAll);
    }
  }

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
