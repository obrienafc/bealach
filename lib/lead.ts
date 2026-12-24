/** Notices up to this long are shown whole. */
const SHORT = 280;
const LEAD = 230;

/**
 * The start of a long notice, for when it has no summary: whole sentences or
 * list lines up to LEAD characters, else cut at a word. Null when it's short.
 */
export function lead(text: string): string | null {
  if (text.length <= SHORT) return null;
  // A full stop ends a sentence unless it follows "St", "No" or the like.
  const parts = text.split(/(?<=(?<!\b(?:St|No|Rd|Ave|Co|Dr))[.!?])\s+(?=[A-Z•])|\n/);
  let out = '';
  for (const p of parts) {
    const next = out ? `${out} ${p}` : p;
    if (next.length > LEAD) break;
    out = next;
  }
  // Nothing fitted, or only a scrap like "Stop closed:" did.
  if (out.length < 40) out = `${text.replace(/\n/g, ' ').slice(0, LEAD).replace(/\s+\S*$/, '').replace(/[,;:]$/, '')}…`;
  return out.replace(/:$/, '…');
}
