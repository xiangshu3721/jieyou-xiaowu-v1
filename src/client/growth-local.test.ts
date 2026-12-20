import { describe, expect, it } from 'vitest';
import { computeLocalMirrorStats } from './growth-local.js';
import type { QuizHistoryEntry } from './data/quizzes.js';
import type { LocalMessage } from './storage.js';

const now = Date.parse('2026-12-20T09:00:00Z');

function userMsg(id: string, content: string, daysAgo = 1): LocalMessage {
  return {
    id,
    sessionId: 'jieyou-main-session',
    role: 'user',
    content,
    issueId: 'issue-1',
    createdAt: new Date(now - daysAgo * 86400_000).toISOString(),
  };
}

function cardMsg(id: string, category: string, title: string, daysAgo = 1): LocalMessage {
  return {
    id,
    sessionId: 'jieyou-main-session',
    role: 'assistant',
    content: `抽到${title}，看看此刻心里有什么感觉？`,
    issueId: 'issue-1',
    createdAt: new Date(now - daysAgo * 86400_000).toISOString(),
    card: { id: `card-${id}`, category, title, image: 'cards/test.jpg' },
  };
}

describe('Local Mirror Insight engine', () => {
  it('returns empty stage when there are no messages, cards, or quizzes', () => {
    const stats = computeLocalMirrorStats([], [], '30d', now);
    expect(stats.stage).toBe('empty');
    expect(stats.worryDistribution).toHaveLength(0);
    expect(stats.turnsNeededForDeep).toBe(3);
  });

  it('returns initial stage with immediate worry, emotion, card, and quiz signals for 1-2 turns', () => {
    const messages = [
      cardMsg('c1', '障碍牌', '纠缠与锁链', 2),
      userMsg('u1', '最近工作加班很累，同事甩过来的事我也总是揽下来不敢拒绝。', 1),
    ];
    const quizzes: QuizHistoryEntry[] = [{
      quizId: 'anxiety',
      quizTitle: '焦虑状态自测',
      level: 'moderate',
      levelLabel: '中度紧绷',
      score: 10,
      maxScore: 21,
      createdAt: new Date(now - 86400_000).toISOString(),
    }];

    const stats = computeLocalMirrorStats(messages, quizzes, '30d', now);
    expect(stats.stage).toBe('initial');
    expect(stats.turnsNeededForDeep).toBe(2);
    expect(stats.worryDistribution.some((item) => item.key === 'boundary')).toBe(true);
    expect(stats.worryDistribution.some((item) => item.key === 'work')).toBe(true);
    expect(stats.cardResonance.total).toBe(1);
    expect(stats.cardResonance.resonanceNote).toContain('障碍牌');
    expect(stats.quizzes).toHaveLength(1);
  });

  it('unlocks deep stage at 3+ user turns and respects 7d period filtering', () => {
    const messages = [
      userMsg('old', '两个月前工作很焦虑睡不着', 45),
      userMsg('u1', '最近工作压力很大，总是担心做不好。', 4),
      userMsg('u2', '同事让我帮忙我也总是替别人扛着，好委屈。', 2),
      userMsg('u3', '聊完感觉稍微轻松一点，想明白要试着拒绝。', 1),
    ];

    const stats7d = computeLocalMirrorStats(messages, [], '7d', now);
    expect(stats7d.stage).toBe('deep');
    expect(stats7d.counts.userTurns).toBe(3);
    expect(stats7d.energyTrend).toHaveLength(3);
    expect(stats7d.energyTrend[2].moodLabel).toBe('松动释然');

    const statsAll = computeLocalMirrorStats(messages, [], 'all', now);
    expect(statsAll.counts.userTurns).toBe(4);
  });
});
