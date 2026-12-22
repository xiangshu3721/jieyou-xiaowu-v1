import { describe, expect, it } from 'vitest';
import { evaluateQuiz, LIGHT_QUIZZES } from './data/quizzes.js';

describe('V2 light self-check quizzes', () => {
  it('provides exactly 3 lightweight non-clinical self-check quizzes', () => {
    expect(LIGHT_QUIZZES.map((q) => q.id)).toEqual(['anxiety', 'mood', 'sleep']);
    for (const quiz of LIGHT_QUIZZES) {
      expect(quiz.questions.length).toBe(7);
      expect(quiz.options.length).toBe(4);
    }
  });

  it('classifies mild, moderate, and high levels accurately and generates booking prefill', () => {
    const mild = evaluateQuiz('anxiety', [0, 1, 0, 1, 0, 1, 0]);
    expect(mild.score).toBe(3);
    expect(mild.level).toBe('mild');

    const moderate = evaluateQuiz('mood', [2, 1, 2, 1, 1, 1, 1]);
    expect(moderate.score).toBe(9);
    expect(moderate.level).toBe('moderate');
    expect(moderate.bookingPrefill).toContain('情绪低落自测');

    const high = evaluateQuiz('sleep', [3, 2, 2, 3, 2, 2, 2]);
    expect(high.score).toBe(16);
    expect(high.level).toBe('high');
    expect(high.bookingPrefill).toContain('睡眠质量自测');
  });
});
