import type {
  ConversationAnalysis,
  CurrentJobShadow,
  DialogueStrategy,
  TriageRouting,
} from '../src/shared.js';

/**
 * D9 / D8-S1: non-invasive method-selection shadow.
 *
 * This pure function compares the already-authoritative server strategy with
 * one conservative method hint. It never changes ConversationAnalysis,
 * routing, question permissions, prompts, HTTP responses, or model calls.
 * The result is for deterministic tests/offline evaluation only.
 */
export type MethodHint =
  | 'MM-02'
  | 'MM-04'
  | 'MM-05-Q06'
  | 'MM-06'
  | 'MM-08'
  | 'NONE';

export type MethodHintReason =
  | 'STRATEGY_LISTEN'
  | 'STRATEGY_MIRROR'
  | 'STRATEGY_EMPATHIZE'
  | 'STRATEGY_CLARIFY_FACT'
  | 'STRATEGY_CLARIFY_GOAL'
  | 'STRATEGY_REFRAME'
  | 'SAFETY_BOUNDARY'
  | 'PROFESSIONAL_BOUNDARY'
  | 'HUMAN_HANDOFF'
  | 'QUESTION_NOT_ALLOWED'
  | 'NO_UNAMBIGUOUS_METHOD';

export interface MethodHintShadow {
  current_job: CurrentJobShadow['current_job'];
  current_job_confidence: CurrentJobShadow['confidence'];
  primary_response_strategy: DialogueStrategy;
  method_hint: MethodHint;
  reason: MethodHintReason;
}

type MethodHintInput = Pick<
  ConversationAnalysis,
  'primary_response_strategy' | 'routing' | 'safety_status' | 'no_more_questions'
> & {
  currentJob: CurrentJobShadow;
};

/**
 * Maps only unambiguous existing strategies.
 * Ambiguous strategies (e.g. QUANTIFY: one scale vs multiple factors) remain
 * NONE until a distinct, evidence-backed selector is designed and evaluated.
 */
export function selectMethodHintShadow(input: MethodHintInput): MethodHintShadow {
  const base = {
    current_job: input.currentJob.current_job,
    current_job_confidence: input.currentJob.confidence,
    primary_response_strategy: input.primary_response_strategy,
  };

  // The existing safety/professional/handoff routes own these turns.
  if (input.safety_status !== 'NO_SIGNAL_DETECTED' || input.routing === 'SAFETY_SUPPORT') {
    return { ...base, method_hint: 'NONE', reason: 'SAFETY_BOUNDARY' };
  }
  if (input.routing === 'PROFESSIONAL_REFERRAL') {
    return { ...base, method_hint: 'NONE', reason: 'PROFESSIONAL_BOUNDARY' };
  }
  if (input.routing === 'HUMAN_MENTOR' || input.primary_response_strategy === 'HANDOFF') {
    return { ...base, method_hint: 'NONE', reason: 'HUMAN_HANDOFF' };
  }

  switch (input.primary_response_strategy) {
    case 'LISTEN':
      return { ...base, method_hint: 'MM-06', reason: 'STRATEGY_LISTEN' };
    case 'MIRROR':
      return { ...base, method_hint: 'MM-06', reason: 'STRATEGY_MIRROR' };
    case 'EMPATHIZE':
      return { ...base, method_hint: 'MM-08', reason: 'STRATEGY_EMPATHIZE' };
    case 'CLARIFY_FACT':
      return input.no_more_questions
        ? { ...base, method_hint: 'NONE', reason: 'QUESTION_NOT_ALLOWED' }
        : { ...base, method_hint: 'MM-04', reason: 'STRATEGY_CLARIFY_FACT' };
    case 'CLARIFY_GOAL':
      return input.no_more_questions
        ? { ...base, method_hint: 'NONE', reason: 'QUESTION_NOT_ALLOWED' }
        : { ...base, method_hint: 'MM-02', reason: 'STRATEGY_CLARIFY_GOAL' };
    case 'REFRAME':
      return input.no_more_questions
        ? { ...base, method_hint: 'NONE', reason: 'QUESTION_NOT_ALLOWED' }
        : { ...base, method_hint: 'MM-05-Q06', reason: 'STRATEGY_REFRAME' };
    default:
      return { ...base, method_hint: 'NONE', reason: 'NO_UNAMBIGUOUS_METHOD' };
  }
}
