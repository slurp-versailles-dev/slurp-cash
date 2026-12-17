import { diffDays, type ISODate } from "../dates";
import { toCents } from "../money";
import { normalizeLabel } from "./bank-import";
import type { FinancialEventRow } from "./types";
import { OPEN_STATUSES } from "./types";

export interface BankTx {
  id: string;
  operation_date: ISODate;
  label: string;
  amount: number; // signé
  supplier_id: string | null;
}

export interface MatchSuggestion {
  transactionId: string;
  eventId: string;
  score: number; // 0..100
  reasons: string[];
}

/**
 * Propose des rapprochements opération bancaire ↔ mouvement prévu.
 * Rien n'est validé automatiquement : l'utilisateur confirme chaque rapprochement.
 * Critères : même sens, montant identique (ou écart ≤ 2 %), date à ± 10 jours, fournisseur / libellé.
 */
export function suggestMatches(
  transactions: BankTx[],
  events: FinancialEventRow[],
  supplierNames: Map<string, string> = new Map(),
): MatchSuggestion[] {
  const candidates = events.filter((e) => OPEN_STATUSES.includes(e.status) && !e.bank_transaction_id);
  const out: MatchSuggestion[] = [];
  for (const tx of transactions) {
    const txCents = toCents(tx.amount);
    const dir = txCents > 0 ? "in" : "out";
    const abs = Math.abs(txCents);
    const label = normalizeLabel(tx.label);
    let best: MatchSuggestion | null = null;
    for (const e of candidates) {
      if (e.direction !== dir) continue;
      const amt = toCents(e.actual_amount ?? e.planned_amount);
      const gap = Math.abs(amt - abs);
      const tolerance = Math.max(1, Math.round(amt * 0.02));
      if (gap > tolerance) continue;
      const days = Math.abs(diffDays(tx.operation_date, e.actual_date ?? e.planned_date));
      if (days > 10) continue;
      const reasons: string[] = [];
      let score = gap === 0 ? 60 : 40;
      reasons.push(gap === 0 ? "Montant identique" : "Montant proche");
      score += Math.max(0, 20 - days * 2);
      if (days <= 2) reasons.push("Date proche");
      const supplierName = e.supplier_id ? supplierNames.get(e.supplier_id) : undefined;
      if ((tx.supplier_id && tx.supplier_id === e.supplier_id) || (supplierName && label.includes(normalizeLabel(supplierName).split(" ")[0]))) {
        score += 20;
        reasons.push("Fournisseur reconnu");
      }
      if (!best || score > best.score) best = { transactionId: tx.id, eventId: e.id, score: Math.min(100, score), reasons };
    }
    if (best && best.score >= 50) out.push(best);
  }
  // Un mouvement ne peut être proposé que pour une seule opération (la meilleure).
  const byEvent = new Map<string, MatchSuggestion>();
  for (const s of out.sort((a, b) => b.score - a.score)) if (!byEvent.has(s.eventId)) byEvent.set(s.eventId, s);
  return [...byEvent.values()];
}
