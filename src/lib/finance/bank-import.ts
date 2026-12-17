import { parseAmount } from "../money";
import { parseFrenchDate, type ISODate } from "../dates";

/**
 * Import de relevés bancaires (CSV / Excel) et dédoublonnage.
 * L'empreinte d'une opération = compte + date + montant + libellé normalisé + rang d'apparition
 * de cette même combinaison dans le fichier. Ainsi deux opérations identiques le même jour
 * (ex. deux paiements de 12,50 € chez le même fournisseur) sont conservées, mais réimporter
 * le même relevé (ou un relevé qui chevauche) ne crée aucun doublon.
 */

export interface ParsedBankRow {
  operationDate: ISODate;
  valueDate: ISODate | null;
  label: string;
  amount: number; // signé
  externalId?: string | null;
  balance?: number | null;
}

export interface ColumnMapping {
  date: string;
  valueDate?: string;
  label: string;
  amount?: string; // colonne unique signée
  debit?: string; // ou colonnes séparées
  credit?: string;
  reference?: string;
  balance?: string;
}

export function normalizeLabel(label: string): string {
  return label
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** Empreinte déterministe (FNV-1a 64 bits en hexadécimal) — utilisable côté client et serveur. */
export function fingerprint(input: string): string {
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x0100019d) >>> 0;
  }
  return h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0");
}

export function withDedupHashes<T extends ParsedBankRow>(accountId: string, rows: T[]): (T & { dedupHash: string })[] {
  const seen = new Map<string, number>();
  return rows.map((r) => {
    const base = `${accountId}|${r.operationDate}|${r.amount.toFixed(2)}|${normalizeLabel(r.label)}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return { ...r, dedupHash: r.externalId ? fingerprint(`${accountId}|ext|${r.externalId}`) : fingerprint(`${base}|${n}`) };
  });
}

const HEADER_HINTS: Record<keyof ColumnMapping, RegExp> = {
  date: /^(date( d'?op[ée]ration| comptable)?|date op|op[ée]ration)$/i,
  valueDate: /date (de )?valeur/i,
  label: /(libell[ée]|description|d[ée]tail|intitul[ée]|nature)/i,
  amount: /^(montant|amount|montant \(eur\)|montant eur)$/i,
  debit: /d[ée]bit/i,
  credit: /cr[ée]dit/i,
  reference: /(r[ée]f[ée]rence|id|identifiant)/i,
  balance: /solde/i,
};

/** Devine la correspondance des colonnes à partir des en-têtes (Société Générale, Pennylane, formats courants). */
export function guessMapping(headers: string[]): Partial<ColumnMapping> {
  const m: Partial<ColumnMapping> = {};
  for (const key of Object.keys(HEADER_HINTS) as (keyof ColumnMapping)[]) {
    const h = headers.find((x) => HEADER_HINTS[key].test(x.trim()) && !Object.values(m).includes(x));
    if (h) m[key] = h;
  }
  if (!m.date) m.date = headers.find((h) => /date/i.test(h) && h !== m.valueDate);
  return m;
}

export interface ParseResult {
  rows: ParsedBankRow[];
  errors: { line: number; message: string }[];
}

export function parseBankRows(records: Record<string, unknown>[], mapping: ColumnMapping): ParseResult {
  const rows: ParsedBankRow[] = [];
  const errors: { line: number; message: string }[] = [];
  records.forEach((rec, i) => {
    const line = i + 2;
    const get = (k?: string) => (k ? rec[k] : undefined);
    const rawDate = get(mapping.date);
    const operationDate = parseFrenchDate(rawDate as string | number | Date);
    if (!operationDate) {
      if (Object.values(rec).every((v) => v === null || v === undefined || String(v).trim() === "")) return;
      errors.push({ line, message: `Date invalide : « ${String(rawDate ?? "")} »` });
      return;
    }
    let amount: number | null = null;
    if (mapping.amount) amount = parseAmount(get(mapping.amount) as string);
    else {
      const debit = parseAmount((get(mapping.debit) as string) ?? "") ?? 0;
      const credit = parseAmount((get(mapping.credit) as string) ?? "") ?? 0;
      amount = Math.abs(credit) - Math.abs(debit);
    }
    if (amount === null || amount === 0 || !Number.isFinite(amount)) {
      errors.push({ line, message: "Montant absent ou nul" });
      return;
    }
    const label = String(get(mapping.label) ?? "").trim() || "Opération sans libellé";
    rows.push({
      operationDate,
      valueDate: parseFrenchDate(get(mapping.valueDate) as string),
      label,
      amount: Math.round(amount * 100) / 100,
      externalId: mapping.reference ? String(get(mapping.reference) ?? "").trim() || null : null,
      balance: mapping.balance ? parseAmount(get(mapping.balance) as string) : null,
    });
  });
  return { rows, errors };
}
