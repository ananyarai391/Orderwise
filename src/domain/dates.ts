/** Date helpers working on ISO yyyy-mm-dd strings in UTC to avoid timezone drift. */
export const DAY_MS = 86_400_000;

export function toDate(iso: string): Date {
  return new Date(`${iso.slice(0, 10)}T00:00:00Z`);
}
export function iso(d: Date): string {
  return d.toISOString().slice(0, 10);
}
export function addDays(isoDate: string, days: number): string {
  return iso(new Date(toDate(isoDate).getTime() + Math.round(days) * DAY_MS));
}
export function diffDays(a: string, b: string): number {
  return Math.round((toDate(a).getTime() - toDate(b).getTime()) / DAY_MS);
}
export function todayIso(): string {
  return iso(new Date());
}
/** Monday of the ISO week containing the date. */
export function weekStart(isoDate: string): string {
  const d = toDate(isoDate);
  const dow = (d.getUTCDay() + 6) % 7; // 0 = Monday
  return iso(new Date(d.getTime() - dow * DAY_MS));
}
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** '2026-12-26' → '26 Dec 2026' for explanation texts. */
export function humanDate(isoDate: string | null | undefined): string {
  if (!isoDate) return '—';
  const [y, m, d] = isoDate.slice(0, 10).split('-');
  return `${Number(d)} ${MONTHS[Number(m) - 1]} ${y}`;
}
export function maxIso(...dates: (string | null | undefined)[]): string {
  return dates.filter(Boolean).sort().at(-1) as string;
}
export function minIso(...dates: (string | null | undefined)[]): string {
  return dates.filter(Boolean).sort()[0] as string;
}
