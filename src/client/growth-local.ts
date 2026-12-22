import type { QuizHistoryEntry } from './data/quizzes.js';
import type { LocalMessage } from './storage.js';

export type InsightPeriod = '7d' | '30d' | 'all';
export type MirrorStage = 'empty' | 'initial' | 'deep';

export interface WorryBucket {
  key: string;
  label: string;
  count: number;
  percent: number;
  snippets: string[];
  focusPrompt: string;
}

export interface EmotionBucket {
  key: string;
  label: string;
  count: number;
  percent: number;
  tone: 'tense' | 'heavy' | 'stuck' | 'foggy' | 'relief';
}

export interface EnergyPoint {
  index: number;
  label: string;
  weight: number;
  moodLabel: string;
}

export interface DrawnCardRecord {
  id: string;
  category: string;
  title: string;
  image?: string;
  createdAt: string;
}

export interface CardResonanceSummary {
  total: number;
  recentCards: DrawnCardRecord[];
  byCategory: Array<{ category: string; count: number; percent: number }>;
  resonanceNote: string;
}

export interface HiddenPattern {
  id: string;
  title: string;
  clues: string[];
  underlyingNeed: string;
  explorePrompt: string;
  confidence: 'HIGH' | 'MEDIUM' | 'LOW';
}

export interface DeepMirrorInsight {
  generatedAt: string;
  messageSignature: string;
  period: InsightPeriod;
  safetyPaused?: boolean;
  safetyMessage?: string;
  headline: string;
  patterns: HiddenPattern[];
  strength: string;
  gentleFocus: string;
  suggestHumanMentor?: boolean;
  humanMentorNote?: string;
}

export interface LocalWatchItem {
  text: string;
  savedAt: string;
}

export interface LocalMirrorStats {
  period: InsightPeriod;
  stage: MirrorStage;
  counts: {
    userTurns: number;
    drawnCards: number;
    quizzes: number;
  };
  worryDistribution: WorryBucket[];
  emotionLandscape: EmotionBucket[];
  energyTrend: EnergyPoint[];
  cardResonance: CardResonanceSummary;
  quizzes: QuizHistoryEntry[];
  messageSignature: string;
  fallbackHeadline: string;
  turnsNeededForDeep: number;
}

const CACHE_KEY_PREFIX = 'jieyou_v2_mirror_insight:';
const FEEDBACK_KEY = 'jieyou_v2_mirror_feedback';
const WATCH_KEY = 'jieyou_v2_mirror_watch';
const LAST_SEEN_KEY = 'jieyou_v2_mirror_last_seen';

const WORRY_RULES: Array<{ key: string; label: string; pattern: RegExp; focusPrompt: string }> = [
  {
    key: 'boundary',
    label: '自我边界与承责',
    pattern: /边界|拒绝|不好意思|讨好|揽|扛|替别人|委屈自己|不敢说不|照顾别人|迎合|体谅|兜底/,
    focusPrompt: '我想看看自己在「边界与替别人扛事」这件事上，最近为什么这么累。',
  },
  {
    key: 'work',
    label: '工作与学业',
    pattern: /工作|上班|加班|老板|领导|同事|职场|绩效|离职|辞职|项目|KPI|学习|考试|考研|毕业|论文|实习|赚钱|收入|失业|求职/,
    focusPrompt: '最近工作或学业上的压力反复冒出来，想把这件事理一理。',
  },
  {
    key: 'relationship',
    label: '亲密与人际关系',
    pattern: /伴侣|老公|老婆|男友|女友|恋爱|结婚|离婚|分手|前任|父母|妈妈|爸爸|家人|家庭|孩子|婆媳|朋友|社交|孤独|吵架|冷战|关系/,
    focusPrompt: '想聊聊最近这段让我心里发紧的关系，看看我真正在意的是什么。',
  },
  {
    key: 'direction',
    label: '方向与迷茫',
    pattern: /迷茫|不知道怎么办|没方向|选择|纠结|犹豫|拖延|意义|未来|规划|卡住|瓶颈|找不到|想改变|停滞/,
    focusPrompt: '我最近有点迷茫、不知道往哪走，想把眼前卡住我的那块看清楚。',
  },
  {
    key: 'sleep_body',
    label: '睡眠与身体消耗',
    pattern: /失眠|睡不着|早醒|熬夜|做梦|头疼|头痛|胸闷|心慌|胃|身体|没精力|累瘫|疲惫|精疲力竭|撑不住/,
    focusPrompt: '最近身体和睡眠消耗得有点厉害，想看看是什么一直在拉紧我。',
  },
  {
    key: 'emotion',
    label: '情绪内耗',
    pattern: /焦虑|紧张|害怕|恐惧|担心|难过|委屈|压抑|烦躁|崩溃|哭|低落|空虚|内耗|自责|愧疚|后悔|敏感|胡思乱想|生气|愤怒/,
    focusPrompt: '最近情绪内耗有点重，想慢慢看清这股情绪背后到底在提醒我什么。',
  },
];

const EMOTION_RULES: Array<{ key: string; label: string; tone: EmotionBucket['tone']; weight: number; pattern: RegExp }> = [
  { key: 'tense', label: '紧绷焦虑', tone: 'tense', weight: 4.2, pattern: /焦虑|紧张|害怕|恐惧|担心|心慌|慌|急|绷|停不下来|胡思乱想|压力/ },
  { key: 'heavy', label: '疲惫消耗', tone: 'heavy', weight: 4.0, pattern: /累|疲惫|消耗|撑不住|没劲|没精力|困|失眠|睡不着|掏空|倦怠|不想动/ },
  { key: 'stuck', label: '委屈压抑', tone: 'stuck', weight: 4.4, pattern: /委屈|压抑|憋屈|难过|崩溃|想哭|低落|自责|愧疚|烦躁|生气|愤怒|无力|孤单/ },
  { key: 'foggy', label: '迷茫犹豫', tone: 'foggy', weight: 3.1, pattern: /迷茫|纠结|犹豫|不知道|困惑|卡住|拖延|矛盾|拿不准|没方向/ },
  { key: 'relief', label: '松动释然', tone: 'relief', weight: 1.8, pattern: /好一点|轻松|明白|想通|释然|平静|感谢|谢谢|清晰|踏实|愿意试试|松了一口气/ },
];

const CATEGORY_RESONANCE: Record<string, string> = {
  障碍牌: '最近抽到「障碍牌」偏多，也许此刻正是把一直绕不开的卡点摊在阳光下看清的时候。',
  疗愈牌: '最近与「疗愈牌」很有共鸣，内在似乎正在寻找一处可以停下来歇口气、接纳自己的空间。',
  能量牌: '最近抽到「能量牌」较多，你在消耗之中其实也在积蓄重新启动的火苗。',
  神牌: '最近频频遇见「神牌」，也许眼前的烦恼正在邀请你换一个更大的视角重新认识自己。',
  高维牌: '最近抽到「高维牌」较多，跳出当下纠缠的细节往高处看一眼，往往会松开许多。',
  超维牌: '最近遇见了稀有的「超维牌」，也许一段旧的循环正在悄悄迎来转弯。',
};

function cutoffForPeriod(period: InsightPeriod, now = Date.now()): number {
  if (period === '7d') return now - 7 * 24 * 60 * 60 * 1000;
  if (period === '30d') return now - 30 * 24 * 60 * 60 * 1000;
  return 0;
}

function shortSnippet(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > 26 ? `${clean.slice(0, 26)}…` : clean;
}

function moodForTurn(text: string): { weight: number; moodLabel: string } {
  const matched = EMOTION_RULES.filter((rule) => rule.pattern.test(text));
  if (!matched.length) return { weight: 2.6, moodLabel: '平稳叙述' };
  const avg = matched.reduce((sum, item) => sum + item.weight, 0) / matched.length;
  return { weight: Number(avg.toFixed(1)), moodLabel: matched[0].label };
}

export function computeLocalMirrorStats(
  messages: LocalMessage[],
  quizHistory: QuizHistoryEntry[],
  period: InsightPeriod = '30d',
  now = Date.now(),
): LocalMirrorStats {
  const cutoff = cutoffForPeriod(period, now);
  const inPeriodMessages = messages.filter((message) => {
    const ts = Date.parse(message.createdAt);
    return !cutoff || Number.isNaN(ts) || ts >= cutoff;
  });
  const userMessages = inPeriodMessages.filter((message) => message.role === 'user' && message.content.trim().length > 0);
  const drawnCards: DrawnCardRecord[] = inPeriodMessages
    .filter((message) => message.role === 'assistant' && Boolean(message.card?.id))
    .map((message) => ({
      id: message.card!.id,
      category: message.card!.category,
      title: message.card!.title,
      image: message.card!.image,
      createdAt: message.createdAt,
    }));
  const quizzes = quizHistory.filter((entry) => {
    const ts = Date.parse(entry.createdAt);
    return !cutoff || Number.isNaN(ts) || ts >= cutoff;
  });

  const userTurns = userMessages.length;
  const stage: MirrorStage = userTurns >= 3
    ? 'deep'
    : userTurns >= 1 || drawnCards.length > 0 || quizzes.length > 0
      ? 'initial'
      : 'empty';

  // Worry distribution
  const worryMap = new Map<string, { label: string; count: number; snippets: string[]; focusPrompt: string }>();
  for (const message of userMessages) {
    const text = message.content.trim();
    const matched = WORRY_RULES.filter((rule) => rule.pattern.test(text));
    const targets = matched.length ? matched : [{
      key: 'daily',
      label: '日常心事',
      focusPrompt: '我想接着聊聊最近心里反复惦记的那件日常心事。',
    }];
    for (const target of targets) {
      const existing = worryMap.get(target.key) || { label: target.label, count: 0, snippets: [], focusPrompt: target.focusPrompt };
      existing.count += 1;
      if (existing.snippets.length < 2) existing.snippets.push(shortSnippet(text));
      worryMap.set(target.key, existing);
    }
  }
  // Fold quiz themes gently if user has quizzes and few messages
  for (const quiz of quizzes) {
    const mapKey = quiz.quizId === 'anxiety' ? 'emotion' : quiz.quizId === 'sleep' ? 'sleep_body' : 'emotion';
    const rule = WORRY_RULES.find((item) => item.key === mapKey)!;
    const existing = worryMap.get(rule.key) || { label: rule.label, count: 0, snippets: [], focusPrompt: rule.focusPrompt };
    existing.count += 1;
    if (existing.snippets.length < 2) existing.snippets.push(`自测：${quiz.quizTitle}（${quiz.levelLabel}）`);
    worryMap.set(rule.key, existing);
  }
  const totalWorryHits = [...worryMap.values()].reduce((sum, item) => sum + item.count, 0) || 1;
  const worryDistribution: WorryBucket[] = [...worryMap.entries()]
    .map(([key, item]) => ({
      key,
      label: item.label,
      count: item.count,
      percent: Math.round((item.count / totalWorryHits) * 100),
      snippets: item.snippets,
      focusPrompt: item.focusPrompt,
    }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 5);

  // Emotion landscape
  const emotionMap = new Map<string, { label: string; tone: EmotionBucket['tone']; count: number }>();
  for (const message of userMessages) {
    const text = message.content.trim();
    const matched = EMOTION_RULES.filter((rule) => rule.pattern.test(text));
    for (const rule of matched) {
      const existing = emotionMap.get(rule.key) || { label: rule.label, tone: rule.tone, count: 0 };
      existing.count += 1;
      emotionMap.set(rule.key, existing);
    }
  }
  if (emotionMap.size === 0 && userMessages.length > 0) {
    emotionMap.set('foggy', { label: '思绪整理中', tone: 'foggy', count: userMessages.length });
  }
  const totalEmotionHits = [...emotionMap.values()].reduce((sum, item) => sum + item.count, 0) || 1;
  const emotionLandscape: EmotionBucket[] = [...emotionMap.entries()]
    .map(([key, item]) => ({
      key,
      label: item.label,
      tone: item.tone,
      count: item.count,
      percent: Math.round((item.count / totalEmotionHits) * 100),
    }))
    .sort((a, b) => b.count - a.count);

  const energyTrend: EnergyPoint[] = userMessages.slice(-8).map((message, index) => {
    const mood = moodForTurn(message.content);
    return {
      index: index + 1,
      label: `第 ${index + 1} 次`,
      weight: mood.weight,
      moodLabel: mood.moodLabel,
    };
  });

  // Card resonance
  const categoryCount = new Map<string, number>();
  for (const card of drawnCards) {
    categoryCount.set(card.category, (categoryCount.get(card.category) || 0) + 1);
  }
  const totalCards = drawnCards.length || 1;
  const byCategory = [...categoryCount.entries()]
    .map(([category, count]) => ({
      category,
      count,
      percent: Math.round((count / totalCards) * 100),
    }))
    .sort((a, b) => b.count - a.count);
  const topCategory = byCategory[0]?.category;
  const resonanceNote = drawnCards.length === 0
    ? '还没有抽过解忧卡，去聊天里抽一张，看看此刻会照见什么。'
    : (topCategory && CATEGORY_RESONANCE[topCategory]) || `最近抽过 ${drawnCards.length} 张解忧卡，每一张都在帮你把心里模糊的感受具象化。`;

  const latestId = userMessages.at(-1)?.id || drawnCards.at(-1)?.id || quizzes[0]?.createdAt || 'none';
  const messageSignature = `${period}:${userTurns}:${drawnCards.length}:${quizzes.length}:${latestId}`;

  const topWorry = worryDistribution[0]?.label;
  const topEmotion = emotionLandscape[0]?.label;
  const fallbackHeadline = stage === 'empty'
    ? '这里是一面只属于你的温和镜子，等你聊过几句，它会慢慢照见你的节奏。'
    : topWorry && topEmotion
      ? `最近你的思绪多半停留在「${topWorry}」，底色里带着一些「${topEmotion}」，谢谢你愿意把它说出来。`
      : drawnCards.length > 0
        ? `你已经抽过 ${drawnCards.length} 张解忧卡，正在一步步把心里说不清的感受变得清晰。`
        : '你已经迈出了看见自己的第一步，继续按舒服的节奏慢慢聊就好。';

  return {
    period,
    stage,
    counts: {
      userTurns,
      drawnCards: drawnCards.length,
      quizzes: quizzes.length,
    },
    worryDistribution,
    emotionLandscape,
    energyTrend,
    cardResonance: {
      total: drawnCards.length,
      recentCards: [...drawnCards].reverse().slice(0, 6),
      byCategory,
      resonanceNote,
    },
    quizzes: [...quizzes].slice(0, 5),
    messageSignature,
    fallbackHeadline,
    turnsNeededForDeep: Math.max(0, 3 - userTurns),
  };
}

export function readCachedDeepInsight(period: InsightPeriod): DeepMirrorInsight | null {
  try {
    const raw = localStorage.getItem(`${CACHE_KEY_PREFIX}${period}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<DeepMirrorInsight>;
    if (typeof parsed.headline !== 'string' || !Array.isArray(parsed.patterns)) return null;
    return parsed as DeepMirrorInsight;
  } catch {
    return null;
  }
}

export function saveCachedDeepInsight(insight: DeepMirrorInsight) {
  try {
    localStorage.setItem(`${CACHE_KEY_PREFIX}${insight.period}`, JSON.stringify(insight));
  } catch { /* best effort */ }
}

export function readPatternFeedback(): Record<string, 'ACCURATE' | 'INACCURATE'> {
  try {
    const raw = localStorage.getItem(FEEDBACK_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as Record<string, 'ACCURATE' | 'INACCURATE'>;
  } catch {
    return {};
  }
}

export function savePatternFeedback(patternId: string, value: 'ACCURATE' | 'INACCURATE') {
  try {
    const current = readPatternFeedback();
    current[patternId] = value;
    localStorage.setItem(FEEDBACK_KEY, JSON.stringify(current));
  } catch { /* best effort */ }
}

export function readLocalWatch(): LocalWatchItem | null {
  try {
    const raw = localStorage.getItem(WATCH_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LocalWatchItem>;
    if (typeof parsed.text !== 'string' || !parsed.text.trim()) return null;
    return { text: parsed.text.trim(), savedAt: parsed.savedAt || new Date().toISOString() };
  } catch {
    return null;
  }
}

export function saveLocalWatch(text: string): LocalWatchItem {
  const item: LocalWatchItem = { text: text.trim(), savedAt: new Date().toISOString() };
  try {
    localStorage.setItem(WATCH_KEY, JSON.stringify(item));
  } catch { /* best effort */ }
  return item;
}

export function clearLocalWatch() {
  try { localStorage.removeItem(WATCH_KEY); } catch { /* best effort */ }
}

export function markMirrorSeen(signature: string) {
  try { localStorage.setItem(LAST_SEEN_KEY, signature); } catch { /* best effort */ }
}

export function hasUnreadMirrorInsight(messages: LocalMessage[], quizHistory: QuizHistoryEntry[]): boolean {
  const stats = computeLocalMirrorStats(messages, quizHistory, '30d');
  if (stats.stage === 'empty') return false;
  try {
    const seen = localStorage.getItem(LAST_SEEN_KEY);
    return seen !== stats.messageSignature;
  } catch {
    return false;
  }
}

export function clearLocalMirrorData() {
  try {
    for (const period of ['7d', '30d', 'all'] as const) {
      localStorage.removeItem(`${CACHE_KEY_PREFIX}${period}`);
    }
    localStorage.removeItem(FEEDBACK_KEY);
    localStorage.removeItem(WATCH_KEY);
    localStorage.removeItem(LAST_SEEN_KEY);
  } catch { /* best effort */ }
}
