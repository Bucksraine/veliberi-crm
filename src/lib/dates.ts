// Бизнес-день считается по Москве. В Москве нет перехода на летнее время, смещение всегда +3 ч.
const MSK_OFFSET_MS = 3 * 60 * 60 * 1000;
export const DAY_MS = 24 * 60 * 60 * 1000;
const TZ = "Europe/Moscow";

/** Формат поля date в московском календаре. */
export function mskDateInput(d: Date): string {
  return new Date(d.getTime() + MSK_OFFSET_MS).toISOString().slice(0, 10);
}

/** Начало московского дня, в который попадает момент `d` (возвращается как UTC-момент). */
export function startOfDay(d: Date): Date {
  const shifted = d.getTime() + MSK_OFFSET_MS;
  return new Date(Math.floor(shifted / DAY_MS) * DAY_MS - MSK_OFFSET_MS);
}

export function addDays(d: Date, n: number): Date {
  return new Date(d.getTime() + n * DAY_MS);
}

/** Сколько московских дней от `from` до `to` (to − from), по календарю, а не по 24-часовым интервалам. */
export function dayDiff(from: Date, to: Date): number {
  return Math.round((startOfDay(to).getTime() - startOfDay(from).getTime()) / DAY_MS);
}

export function mskHour(d: Date): number {
  return new Date(d.getTime() + MSK_OFFSET_MS).getUTCHours();
}

/** 25.10 */
export function fmtDayMonth(d: Date): string {
  return new Intl.DateTimeFormat("ru-RU", { timeZone: TZ, day: "2-digit", month: "2-digit" }).format(d);
}

/** 25.10.2026 */
export function fmtDate(d: Date): string {
  return new Intl.DateTimeFormat("ru-RU", { timeZone: TZ, day: "2-digit", month: "2-digit", year: "numeric" }).format(d);
}

/** 26 октября */
export function fmtDayMonthLong(d: Date): string {
  return new Intl.DateTimeFormat("ru-RU", { timeZone: TZ, day: "numeric", month: "long" }).format(d);
}

/** Воскресенье, 25 октября */
export function fmtWeekdayLong(d: Date): string {
  const s = new Intl.DateTimeFormat("ru-RU", { timeZone: TZ, weekday: "long", day: "numeric", month: "long" }).format(d);
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** 09:12 */
export function fmtTime(d: Date): string {
  return new Intl.DateTimeFormat("ru-RU", { timeZone: TZ, hour: "2-digit", minute: "2-digit" }).format(d);
}

/** Число московского дня (для подписей графика). */
export function fmtDayNum(d: Date): string {
  return new Intl.DateTimeFormat("ru-RU", { timeZone: TZ, day: "numeric" }).format(d);
}

export function plural(n: number, one: string, few: string, many: string): string {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

/** 1 день, 3 дня, 6 дней */
export function daysText(n: number): string {
  return `${n} ${plural(n, "день", "дня", "дней")}`;
}

/** «2 мин назад», «3 ч назад» — для отметки GPS. */
export function agoText(d: Date, now = new Date()): string {
  const min = Math.max(0, Math.round((now.getTime() - d.getTime()) / 60000));
  if (min < 1) return "только что";
  if (min < 60) return `${min} мин назад`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} ч назад`;
  return `${daysText(Math.round(h / 24))} назад`;
}
