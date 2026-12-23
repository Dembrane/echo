/** Calendar days in Europe/Amsterdam, as "YYYY-MM-DD": what every date people read means. */

/** Days without activity after which a project counts as ended. */
export const IDLE_DAYS = 30;
/** Days between the notice email and the deletion. */
export const NOTICE_DAYS = 30;

const format = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Amsterdam",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export const amsterdamDay = (at: Date): string => format.format(at);

export const addDays = (day: string, n: number): string =>
  new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Whether 30 full calendar days have passed with nothing happening. */
export const idle = (lastActivity: Date, now: Date): boolean =>
  amsterdamDay(now) > addDays(amsterdamDay(lastActivity), IDLE_DAYS);
