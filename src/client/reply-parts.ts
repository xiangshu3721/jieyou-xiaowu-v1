/**
 * Validate presentation-only chat bubbles before persistence or rendering.
 * The canonical reply always wins: malformed, stale, or partial parts fall back
 * to the original message content instead of hiding or crashing the message.
 */
export function validatedReplyParts(content: string, candidate: unknown): string[] | undefined {
  if (!Array.isArray(candidate) || candidate.length < 1 || candidate.length > 3) return undefined;
  if (!candidate.every((part): part is string => typeof part === 'string')) return undefined;

  const parts = candidate.map((part) => part.replace(/\r\n?/g, '\n').trim());
  if (parts.some((part) => !part)) return undefined;

  const canonical = content.trim().replace(/\r\n?/g, '\n');
  if (!canonical || parts.join('\n\n') !== canonical) return undefined;
  return parts;
}
