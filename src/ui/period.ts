/** True when the custom period starts after it ends in the year, so it runs over New Year. */
export function periodWraps(p: { startMonth: number; startDay: number; endMonth: number; endDay: number }): boolean {
  return p.startMonth * 100 + p.startDay > p.endMonth * 100 + p.endDay;
}

/** Days per month in the non-leap year the sun analyses use. */
export const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/** Clamps the start and end day of a custom period to their month ("31 Apr" becomes 30 Apr). Returns a copy. */
export function clampPeriodDays<T extends { startMonth: number; startDay: number; endMonth: number; endDay: number }>(p: T): T {
  const cap = (m: number, d: number) => Math.max(1, Math.min(d, MONTH_DAYS[m - 1] ?? 31));
  return { ...p, startDay: cap(p.startMonth, p.startDay), endDay: cap(p.endMonth, p.endDay) };
}
