/**
 * Dates calendaires au format ISO « AAAA-MM-JJ », interprétées dans le fuseau Europe/Paris.
 * Les calculs se font en UTC sur des dates pures pour éviter les décalages d'heure d'été.
 */
export const TIMEZONE = "Europe/Paris";
export type ISODate = string;

const isoFormatter = new Intl.DateTimeFormat("en-CA", { timeZone: TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit" });

export function todayParis(now: Date = new Date()): ISODate {
  return isoFormatter.format(now);
}

export function parseISO(d: ISODate): Date {
  const [y, m, day] = d.slice(0, 10).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, day));
}

export function toISO(d: Date): ISODate {
  return d.toISOString().slice(0, 10);
}

export function isValidISODate(d: string | null | undefined): d is ISODate {
  if (!d || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  return toISO(parseISO(d)) === d;
}

export function addDays(d: ISODate, n: number): ISODate {
  const x = parseISO(d);
  x.setUTCDate(x.getUTCDate() + n);
  return toISO(x);
}

export function diffDays(a: ISODate, b: ISODate): number {
  return Math.round((parseISO(a).getTime() - parseISO(b).getTime()) / 86400000);
}

export function daysInMonth(year: number, month1: number): number {
  return new Date(Date.UTC(year, month1, 0)).getUTCDate();
}

/** Ajoute n mois en conservant le jour, borné au dernier jour du mois (31/01 + 1 mois = 28/02 ou 29/02). */
export function addMonths(d: ISODate, n: number, day?: number): ISODate {
  const x = parseISO(d);
  const targetDay = day ?? x.getUTCDate();
  const total = x.getUTCFullYear() * 12 + x.getUTCMonth() + n;
  const y = Math.floor(total / 12);
  const m = total - y * 12;
  const dd = Math.min(targetDay, daysInMonth(y, m + 1));
  return toISO(new Date(Date.UTC(y, m, dd)));
}

export function startOfMonth(d: ISODate): ISODate {
  return d.slice(0, 8) + "01";
}

export function endOfMonth(d: ISODate): ISODate {
  const x = parseISO(d);
  return toISO(new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1, 0)));
}

export function monthKey(d: ISODate): string {
  return d.slice(0, 7);
}

/** Jour de la semaine ISO : 1 = lundi … 7 = dimanche. */
export function isoWeekday(d: ISODate): number {
  const w = parseISO(d).getUTCDay();
  return w === 0 ? 7 : w;
}

export function startOfWeek(d: ISODate): ISODate {
  return addDays(d, 1 - isoWeekday(d));
}

/** Jours fériés français (métropole) d'une année, calcul de Pâques par l'algorithme de Meeus. */
export function frenchHolidays(year: number): Set<ISODate> {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100;
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  const easter = toISO(new Date(Date.UTC(year, month - 1, day)));
  const fixed = ["01-01", "05-01", "05-08", "07-14", "08-15", "11-01", "11-11", "12-25"].map((md) => `${year}-${md}`);
  return new Set([...fixed, addDays(easter, 1), addDays(easter, 39), addDays(easter, 50)]);
}

export function isBankBusinessDay(d: ISODate): boolean {
  if (isoWeekday(d) >= 6) return false;
  return !frenchHolidays(Number(d.slice(0, 4))).has(d);
}

/** Décale une date au prochain jour ouvré bancaire (les virements ne sont pas crédités le week-end). */
export function nextBusinessDay(d: ISODate): ISODate {
  let x = d;
  while (!isBankBusinessDay(x)) x = addDays(x, 1);
  return x;
}

export function addBusinessDays(d: ISODate, n: number): ISODate {
  let x = d;
  let left = n;
  while (left > 0) {
    x = addDays(x, 1);
    if (isBankBusinessDay(x)) left--;
  }
  return nextBusinessDay(x);
}

const longFmt = new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", day: "numeric", month: "long", year: "numeric" });
const shortFmt = new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", day: "2-digit", month: "2-digit", year: "numeric" });
const dayFmt = new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" });
const monthFmt = new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", month: "long", year: "numeric" });
const monthShortFmt = new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", month: "short" });
const dateTimeFmt = new Intl.DateTimeFormat("fr-FR", { timeZone: TIMEZONE, dateStyle: "short", timeStyle: "short" });

export const formatDate = (d: ISODate | null | undefined) => (d ? shortFmt.format(parseISO(d)) : "—");
export const formatDateLong = (d: ISODate | null | undefined) => (d ? longFmt.format(parseISO(d)) : "—");
export const formatDayLabel = (d: ISODate) => dayFmt.format(parseISO(d));
export const formatMonth = (d: ISODate) => monthFmt.format(parseISO(d));
export const formatMonthShort = (d: ISODate) => monthShortFmt.format(parseISO(d)).replace(".", "");
export const formatDateTime = (ts: string | null | undefined) => (ts ? dateTimeFmt.format(new Date(ts)) : "—");

/** Lit une date de relevé ou de facture : « 31/12/2026 », « 31-12-26 », « 2026-12-31 », « 31.12.2026 », ou un numéro de série Excel. */
export function parseFrenchDate(input: string | number | Date | null | undefined): ISODate | null {
  if (input === null || input === undefined || input === "") return null;
  if (input instanceof Date) return Number.isNaN(input.getTime()) ? null : toISO(new Date(Date.UTC(input.getFullYear(), input.getMonth(), input.getDate())));
  if (typeof input === "number") {
    if (input > 20000 && input < 80000) return addDays("1899-12-30", Math.floor(input));
    return null;
  }
  const s = input.trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return isValidISODate(`${m[1]}-${m[2]}-${m[3]}`) ? `${m[1]}-${m[2]}-${m[3]}` : null;
  m = s.match(/^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2,4})$/);
  if (m) {
    const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    const iso = `${y}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
    return isValidISODate(iso) ? iso : null;
  }
  return null;
}

/** Recule au jour ouvré précédent (ex. virement des salaires avant un week-end). */
export function previousBusinessDay(d: ISODate): ISODate {
  let x = d;
  while (!isBankBusinessDay(x)) x = addDays(x, -1);
  return x;
}
