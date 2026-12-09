import { describe, expect, it } from 'vitest';
import { FIRST_WELCOME_MESSAGE, FIRST_WELCOME_MESSAGE_ID, messagesForDisplay, canShowBookingCtaForMessage, replyPartsForDisplay } from './chat-messages.js';
import type { LocalMessage } from './storage.js';

const session = { id: 'jieyou-main-session', createdAt: '2026-10-31T00:00:00.000Z', currentIssueId: 'issue-001' };

function businessMessage(content: string): LocalMessage {
  return { id: 'business-001', sessionId: session.id, role: 'user', content, createdAt: '2026-10-31T00:01:00.000Z', issueId: session.currentIssueId };
}

describe('first welcome message', () => {
  it('adds one presentation-only assistant message before business messages', () => {
    const messages = [businessMessage('最近有点累')];
    const visible = messagesForDisplay(session, messages);

    expect(visible.map((message) => message.id)).toEqual([FIRST_WELCOME_MESSAGE_ID, 'business-001']);
    expect(visible[0]).toMatchObject({ role: 'assistant', content: FIRST_WELCOME_MESSAGE, sessionId: session.id, issueId: session.currentIssueId });
    expect(messages).toHaveLength(1);
  });

  it('keeps one welcome message after refresh-like reconstruction and after clearing business messages', () => {
    const welcomeOnly = messagesForDisplay(session, []);
    const reconstructed = messagesForDisplay(session, [welcomeOnly[0], businessMessage('继续说说')]);

    expect(welcomeOnly.filter((message) => message.id === FIRST_WELCOME_MESSAGE_ID)).toHaveLength(1);
    expect(reconstructed.filter((message) => message.id === FIRST_WELCOME_MESSAGE_ID)).toHaveLength(1);
    expect(reconstructed[1].content).toBe('继续说说');
  });
});

describe('historical booking CTA stays with its own issue', () => {
  const issues = {
    'issue-a': { status: 'PAUSED' as const },
    'issue-b': { status: 'ACTIVE' as const },
    'issue-booked': { status: 'BOOKING_SUBMITTED' as const },
  };
  const message = (issueId: string): LocalMessage => ({
    id: 'cta-' + issueId, sessionId: session.id, role: 'assistant', issueId,
    content: '如果你愿意可以预约真人。', bookingCta: true, createdAt: session.createdAt,
  });

  it('inactive old issue CTA is hidden; returning to it re-enables the original CTA', () => {
    expect(canShowBookingCtaForMessage(message('issue-a'), { currentIssueId: 'issue-b', issues } as any)).toBe(false);
    expect(canShowBookingCtaForMessage(message('issue-a'), { currentIssueId: 'issue-a', issues } as any)).toBe(true);
  });

  it('booked issue never reuses old CTA, and user messages do not get CTA', () => {
    expect(canShowBookingCtaForMessage(message('issue-booked'), { currentIssueId: 'issue-booked', issues } as any)).toBe(false);
    expect(canShowBookingCtaForMessage({ ...message('issue-a'), role: 'user' }, { currentIssueId: 'issue-a', issues } as any)).toBe(false);
  });
});

describe('assistant turn bubble recovery', () => {
  it('uses persisted parts when present and stays compatible with old records', () => {
    const assistant = { ...businessMessage('第一条\n\n第二条'), role: 'assistant' as const, replyParts: ['第一条', '第二条'] };
    expect(replyPartsForDisplay(assistant)).toEqual(['第一条', '第二条']);
    expect(replyPartsForDisplay({ ...assistant, replyParts: [] })).toEqual(['第一条\n\n第二条']);
    expect(replyPartsForDisplay(businessMessage('用户消息'))).toEqual(['用户消息']);
  });

  it('falls back to canonical content when persisted presentation parts are malformed or stale', () => {
    const content = '第一条完整内容。\n\n第二条完整内容。';
    const assistant = { ...businessMessage(content), role: 'assistant' as const, replyParts: ['第一条完整内容。', '第二条完整内容。'] };
    expect(replyPartsForDisplay({ ...assistant, replyParts: ['第一条完整内容。', null] as any })).toEqual([content]);
    expect(replyPartsForDisplay({ ...assistant, replyParts: ['第一条完整内容。', '旧的第二条。'] })).toEqual([content]);
    expect(replyPartsForDisplay({ ...assistant, replyParts: ['第一条完整内容。'] })).toEqual([content]);
    expect(replyPartsForDisplay({ ...assistant, replyParts: ['第一条完整内容。', '第二条完整内容。', '第三条。', '第四条。'] })).toEqual([content]);
  });

  it('accepts persisted parts when CRLF normalization preserves the canonical reply', () => {
    const content = '第一条。\r\n\r\n第二条。';
    const assistant = { ...businessMessage(content), role: 'assistant' as const, replyParts: ['第一条。\r\n', '第二条。'] };
    expect(replyPartsForDisplay(assistant)).toEqual(['第一条。', '第二条。']);
  });
});
