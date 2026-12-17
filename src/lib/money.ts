/**
 * Calculs monétaires en centimes entiers pour éviter les erreurs d'arrondi
 * des nombres flottants. Toutes les fonctions de calcul financier travaillent
 * en centimes ; la conversion en euros ne se fait qu'à l'affichage ou à l'écriture en base.
 */
export type Cents = number;

export function toCents(value: number | string | null | undefined): Cents {
  if (value === null || value === undefined || value === "") return 0;
  const n = typeof value === "string" ? parseAmount(value) : value;
  if (n === null || !Number.isFinite(n)) return 0;
  return Math.round(n * 100);
}

export function toEuros(cents: Cents): number {
  return Math.round(cents) / 100;
}

/** Arrondi bancaire classique (demi vers le haut en valeur absolue). */
export function roundCents(value: number): Cents {
  return Math.sign(value) * Math.round(Math.abs(value));
}

/**
 * Lit un montant saisi ou importé : « 1 234,56 », « 1.234,56 », « 1234.56 », « -12,5 € », « (45,00) ».
 * Retourne null si la chaîne n'est pas un montant.
 */
export function parseAmount(input: string | number | null | undefined): number | null {
  if (input === null || input === undefined) return null;
  if (typeof input === "number") return Number.isFinite(input) ? input : null;
  let s = input.trim();
  if (!s) return null;
  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1);
  }
  s = s.replace(/[€\s\u00a0\u202f]|EUR/gi, "");
  if (s.endsWith("-")) {
    negative = !negative;
    s = s.slice(0, -1);
  }
  if (s.startsWith("+")) s = s.slice(1);
  if (s.startsWith("-")) {
    negative = !negative;
    s = s.slice(1);
  }
  const lastComma = s.lastIndexOf(",");
  const lastDot = s.lastIndexOf(".");
  if (lastComma > -1 && lastDot > -1) {
    // Le dernier séparateur est le séparateur décimal.
    if (lastComma > lastDot) s = s.replace(/\./g, "").replace(",", ".");
    else s = s.replace(/,/g, "");
  } else if (lastComma > -1) {
    const parts = s.split(",");
    s = parts.length === 2 ? parts.join(".") : s.replace(/,/g, "");
  } else if (lastDot > -1) {
    const parts = s.split(".");
    // « 1.234 » sans décimales est ambigu : on considère un séparateur de milliers si 3 chiffres après chaque point et plusieurs points.
    if (parts.length > 2) s = s.replace(/\./g, "");
  }
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return negative ? -n : n;
}

const eurFormatter = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" });
const eurFormatterRound = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", maximumFractionDigits: 0 });
const numberFormatter = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 2 });
const pctFormatter = new Intl.NumberFormat("fr-FR", { style: "percent", maximumFractionDigits: 1 });

export function formatEUR(euros: number | null | undefined, opts?: { round?: boolean; sign?: boolean }): string {
  if (euros === null || euros === undefined || !Number.isFinite(euros)) return "—";
  const f = opts?.round ? eurFormatterRound : eurFormatter;
  const s = f.format(euros);
  return opts?.sign && euros > 0 ? `+${s}` : s;
}

export function formatCents(cents: Cents | null | undefined, opts?: { round?: boolean; sign?: boolean }): string {
  if (cents === null || cents === undefined) return "—";
  return formatEUR(toEuros(cents), opts);
}

export function formatNumber(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  return numberFormatter.format(n);
}

export function formatPct(ratio: number | null | undefined): string {
  if (ratio === null || ratio === undefined || !Number.isFinite(ratio)) return "—";
  return pctFormatter.format(ratio);
}

export function sumCents(values: Cents[]): Cents {
  return values.reduce((a, b) => a + b, 0);
}
