export type QuizId = 'anxiety' | 'mood' | 'sleep';
export type QuizLevel = 'mild' | 'moderate' | 'high';

export interface QuizOption {
  label: string;
  score: number;
}

export interface QuizDefinition {
  id: QuizId;
  title: string;
  subtitle: string;
  duration: string;
  tag: string;
  questions: string[];
  options: QuizOption[];
  thresholds: { moderate: number; high: number };
}

export interface QuizResult {
  quizId: QuizId;
  quizTitle: string;
  score: number;
  maxScore: number;
  level: QuizLevel;
  levelLabel: string;
  summary: string;
  tips: string[];
  bookingPrefill: string;
}

export interface TriageDraft {
  source: 'quiz' | 'card' | 'growth';
  label: string;
  summary: string;
  createdAt: string;
}

export type BookingAttributionSource = '卡牌聊天引导' | '聊天直达' | '3分钟自测' | '最近的我' | '首页直约';

export interface BookingAttribution {
  source: BookingAttributionSource;
  cardLabel?: string;
  quizLabel?: string;
  updatedAt: string;
}

export interface QuizHistoryEntry {
  quizId: QuizId;
  quizTitle: string;
  level: QuizLevel;
  levelLabel: string;
  score: number;
  maxScore: number;
  createdAt: string;
}

const TRIAGE_DRAFT_KEY = 'jieyou_v2_triage_draft';
const QUIZ_HISTORY_KEY = 'jieyou_v2_quiz_history';
const BOOKING_ATTRIBUTION_KEY = 'jieyou_v2_booking_attribution';

const frequencyOptions: QuizOption[] = [
  { label: '几乎没有', score: 0 },
  { label: '偶尔几天', score: 1 },
  { label: '超过一半时间', score: 2 },
  { label: '几乎每天', score: 3 },
];

const sleepSeverityOptions: QuizOption[] = [
  { label: '没有困扰', score: 0 },
  { label: '轻微影响', score: 1 },
  { label: '比较明显', score: 2 },
  { label: '非常困扰', score: 3 },
];

export const LIGHT_QUIZZES: QuizDefinition[] = [
  {
    id: 'anxiety',
    title: '焦虑状态自测',
    subtitle: '了解最近两周的紧张、担忧与思绪紧绷程度',
    duration: '约 1 分钟 · 7 题',
    tag: '情绪紧绷',
    options: frequencyOptions,
    thresholds: { moderate: 8, high: 14 },
    questions: [
      '最近两周，你是否经常感到紧张、坐立不安或心里发紧？',
      '是否觉得一旦开始担心某件事，就很难让脑子停下来？',
      '是否会对工作、关系或未来里的很多事情反复担忧？',
      '即使有空档，是否也很难真正放松下来？',
      '是否因为心神不宁，很难静下心专注做一件事？',
      '是否比平时更容易烦躁、没耐心或被小事点着？',
      '是否会隐约担心“好像要出什么不好的事”？',
    ],
  },
  {
    id: 'mood',
    title: '情绪低落自测',
    subtitle: '了解最近两周的心力消耗、动力与情绪明亮度',
    duration: '约 1 分钟 · 7 题',
    tag: '心力消耗',
    options: frequencyOptions,
    thresholds: { moderate: 8, high: 14 },
    questions: [
      '最近两周，是否对平时喜欢做的事提不起兴趣或觉得没意思？',
      '是否经常感到心情低落、委屈、发闷或心里空落落的？',
      '是否觉得身体发沉、精力不够，做什么都要硬撑？',
      '是否容易对自己失望，觉得自己做得不够好或拖累了别人？',
      '是否在看书、工作或聊天时，发现注意力很难集中？',
      '是否觉得生活节奏变慢、不太想见人，只想把自己藏起来？',
      '是否觉得眼前的困扰压着自己，一时看不到轻松起来的办法？',
    ],
  },
  {
    id: 'sleep',
    title: '睡眠质量自测',
    subtitle: '了解最近两周的入睡、夜间易醒与白天精力状态',
    duration: '约 1 分钟 · 7 题',
    tag: '睡眠节律',
    options: sleepSeverityOptions,
    thresholds: { moderate: 8, high: 14 },
    questions: [
      '晚上躺下后，入睡困难或脑子停不下来的情况有多明显？',
      '半夜容易醒来，而且醒后不太容易再睡着的情况有多明显？',
      '是否经常比计划时间早醒很多，醒来后心里发慌或疲惫？',
      '总体来说，你对最近两周的睡眠质量有多不满意？',
      '睡眠问题对白天精力、情绪或工作效率的影响有多明显？',
      '白天是否常常感到困倦、头沉，需要靠硬撑度过？',
      '一到临近睡觉，你是否就开始担心“今晚又睡不好”？',
    ],
  },
];

export function getQuizById(id: string | null | undefined): QuizDefinition | null {
  return LIGHT_QUIZZES.find((quiz) => quiz.id === id) || null;
}

export function evaluateQuiz(quizId: QuizId, answers: number[]): QuizResult {
  const quiz = getQuizById(quizId);
  if (!quiz) throw new Error(`Unknown quiz: ${quizId}`);
  const maxScore = quiz.questions.length * 3;
  const score = quiz.questions.reduce((sum, _, index) => {
    const raw = Number(answers[index] ?? 0);
    return sum + Math.max(0, Math.min(3, Number.isFinite(raw) ? Math.round(raw) : 0));
  }, 0);

  let level: QuizLevel = 'mild';
  if (score >= quiz.thresholds.high) level = 'high';
  else if (score >= quiz.thresholds.moderate) level = 'moderate';

  const levelLabel = level === 'high' ? '消耗偏重 · 建议尽快获得支持' : level === 'moderate' ? '中度消耗 · 值得好好梳理' : '轻度波动 · 整体较平稳';

  const summary = level === 'high'
    ? `你在「${quiz.title}」中的得分为 ${score}/${maxScore}，说明最近这段时间的消耗已经比较明显，不建议一个人继续硬扛。`
    : level === 'moderate'
      ? `你在「${quiz.title}」中的得分为 ${score}/${maxScore}，最近已经积累了一定压力或疲惫，适合停下来把最卡住的一件事理清楚。`
      : `你在「${quiz.title}」中的得分为 ${score}/${maxScore}，目前整体处于轻度波动范围，说明你仍有不错的自我调节空间。`;

  const tips = level === 'high'
    ? [
        '先把对自己的要求降下来，不必强迫自己立刻把所有事都处理完美。',
        '这类持续消耗很适合和真人导师一对一梳理；如果同时伴随明显失眠、躯体不适或撑不住的念头，请及时联系线下医院或专业心理医疗人员。',
      ]
    : level === 'moderate'
      ? [
          '把脑子里反复打转的几件事写下来，今天只先处理最具体的一小步。',
          '可以先抽一张解忧卡做 5 分钟闪电梳理，也可以直接预约真人导师一对一聊聊。',
        ]
      : [
          '保持规律的作息与呼吸留白，留意哪些具体小事最容易让你耗电。',
          '如果想获得一点温和的日常灵感，可以去抽一张解忧卡。',
        ];

  const bookingPrefill = `【轻测评参考：${quiz.title}｜${levelLabel}（${score}/${maxScore}）】\n最近在这方面感到比较消耗，希望和真人导师一对一梳理一下当下的处境和调整方向。`;

  return {
    quizId: quiz.id,
    quizTitle: quiz.title,
    score,
    maxScore,
    level,
    levelLabel,
    summary,
    tips,
    bookingPrefill,
  };
}

export function saveTriageDraft(draft: TriageDraft) {
  try {
    sessionStorage.setItem(TRIAGE_DRAFT_KEY, JSON.stringify(draft));
  } catch { /* ignore storage errors in restricted webviews */ }
}

export function readTriageDraft(): TriageDraft | null {
  try {
    const raw = sessionStorage.getItem(TRIAGE_DRAFT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<TriageDraft>;
    if ((parsed.source === 'quiz' || parsed.source === 'card' || parsed.source === 'growth') && typeof parsed.summary === 'string' && parsed.summary.trim()) {
      return {
        source: parsed.source,
        label: typeof parsed.label === 'string' ? parsed.label : '',
        summary: parsed.summary,
        createdAt: typeof parsed.createdAt === 'string' ? parsed.createdAt : new Date().toISOString(),
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function clearTriageDraft() {
  try {
    sessionStorage.removeItem(TRIAGE_DRAFT_KEY);
  } catch { /* ignore */ }
}

export function recordQuizHistory(result: QuizResult): QuizHistoryEntry[] {
  const entry: QuizHistoryEntry = {
    quizId: result.quizId,
    quizTitle: result.quizTitle,
    level: result.level,
    levelLabel: result.levelLabel,
    score: result.score,
    maxScore: result.maxScore,
    createdAt: new Date().toISOString(),
  };
  const next = [entry, ...listQuizHistory()].slice(0, 20);
  try {
    localStorage.setItem(QUIZ_HISTORY_KEY, JSON.stringify(next));
  } catch { /* ignore */ }
  return next;
}

export function listQuizHistory(): QuizHistoryEntry[] {
  try {
    const raw = localStorage.getItem(QUIZ_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is QuizHistoryEntry => Boolean(item && typeof item.quizId === 'string' && typeof item.quizTitle === 'string'));
  } catch {
    return [];
  }
}

export function clearQuizHistory() {
  try {
    localStorage.removeItem(QUIZ_HISTORY_KEY);
  } catch { /* ignore */ }
}

export function saveBookingAttribution(input: Omit<BookingAttribution, 'updatedAt'>) {
  const value: BookingAttribution = { ...input, updatedAt: new Date().toISOString() };
  try {
    sessionStorage.setItem(BOOKING_ATTRIBUTION_KEY, JSON.stringify(value));
  } catch { /* ignore */ }
}

export function readBookingAttribution(): BookingAttribution | null {
  try {
    const raw = sessionStorage.getItem(BOOKING_ATTRIBUTION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<BookingAttribution>;
    if (typeof parsed.source === 'string' && parsed.source.trim()) {
      return {
        source: parsed.source as BookingAttributionSource,
        cardLabel: typeof parsed.cardLabel === 'string' && parsed.cardLabel.trim() ? parsed.cardLabel.trim() : undefined,
        quizLabel: typeof parsed.quizLabel === 'string' && parsed.quizLabel.trim() ? parsed.quizLabel.trim() : undefined,
        updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function clearBookingAttribution() {
  try {
    sessionStorage.removeItem(BOOKING_ATTRIBUTION_KEY);
  } catch { /* ignore */ }
}

export function formatBookingConcernWithAttribution(concern: string, attribution: BookingAttribution | null): string {
  const trimmed = concern.trim();
  if (!attribution || !trimmed) return trimmed;
  if (/^【来源：/.test(trimmed)) return trimmed;
  const parts = [`来源：${attribution.source}`];
  if (attribution.cardLabel) parts.push(`最近抽卡：${attribution.cardLabel}`);
  if (attribution.quizLabel) parts.push(`自测：${attribution.quizLabel}`);
  return `【${parts.join('｜')}】\n${trimmed}`;
}
