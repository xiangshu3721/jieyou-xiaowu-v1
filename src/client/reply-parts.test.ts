import { describe, expect, it } from 'vitest';
import { validatedReplyParts } from './reply-parts.js';

describe('validatedReplyParts', () => {
  it('accepts two or three exact presentation segments', () => {
    const two = '第一段完整内容。\n\n第二段完整内容。';
    expect(validatedReplyParts(two, ['第一段完整内容。', '第二段完整内容。']))
      .toEqual(['第一段完整内容。', '第二段完整内容。']);

    const three = '第一段。\n\n第二段。\n\n第三段。';
    expect(validatedReplyParts(three, ['第一段。', '第二段。', '第三段。']))
      .toEqual(['第一段。', '第二段。', '第三段。']);
  });

  it('normalizes CRLF consistently without changing canonical text', () => {
    expect(validatedReplyParts('第一段。\r\n\r\n第二段。', ['第一段。\r\n', '第二段。']))
      .toEqual(['第一段。', '第二段。']);
  });

  it('rejects non-arrays, empty arrays, blank parts, and non-string values', () => {
    const canonical = '完整回复。';
    expect(validatedReplyParts(canonical, null)).toBeUndefined();
    expect(validatedReplyParts(canonical, [])).toBeUndefined();
    expect(validatedReplyParts(canonical, [''])).toBeUndefined();
    expect(validatedReplyParts(canonical, ['完整回复。', null])).toBeUndefined();
    expect(validatedReplyParts(canonical, ['完整回复。', 42])).toBeUndefined();
  });

  it('rejects stale, partial, reordered, and over-limit segments', () => {
    const canonical = '第一段。\n\n第二段。';
    expect(validatedReplyParts(canonical, ['第一段。', '旧的第二段。'])).toBeUndefined();
    expect(validatedReplyParts(canonical, ['第一段。'])).toBeUndefined();
    expect(validatedReplyParts(canonical, ['第二段。', '第一段。'])).toBeUndefined();
    expect(validatedReplyParts('第一。\n\n第二。\n\n第三。\n\n第四。', ['第一。', '第二。', '第三。', '第四。']))
      .toBeUndefined();
  });

  it('rejects empty canonical content', () => {
    expect(validatedReplyParts('  ', ['内容'])).toBeUndefined();
  });
});
