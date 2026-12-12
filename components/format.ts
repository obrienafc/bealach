export function delayText(delay: number | undefined) {
  if (delay === undefined) return null;
  if (delay === 0) return 'On time';
  if (delay < 0) return `${-delay} min early`;
  return `${delay} min late`;
}

export function ago(date: Date, now: number) {
  const s = Math.max(0, Math.round((now - date.getTime()) / 1000));
  if (s < 10) return 'just now';
  if (s < 60) return `${s}s ago`;
  return `${Math.round(s / 60)} min ago`;
}

/** "Now", "4 min", "1h 5m". */
export function inMinutes(m: number) {
  if (m <= 0) return 'Now';
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ''}`;
}
