/** True when the custom period starts after it ends in the year, so it runs over New Year. */
export function periodWraps(p: { startMonth: number; startDay: number; endMonth: number; endDay: number }): boolean {
  return p.startMonth * 100 + p.startDay > p.endMonth * 100 + p.endDay;
}
