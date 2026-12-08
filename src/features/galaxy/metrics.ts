export function formatStreak(start: number, end: number) {
  const first = new Date(start).toISOString().slice(0, 10).replaceAll('-', '.');
  const last = new Date(end).toISOString().slice(0, 10).replaceAll('-', '.');
  if (first === last) return first;
  return `${first} — ${first.slice(0, 4) === last.slice(0, 4) ? last.slice(5) : last}`;
}
