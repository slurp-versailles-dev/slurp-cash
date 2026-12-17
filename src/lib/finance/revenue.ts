import { addBusinessDays, addDays, daysInMonth, isoWeekday, monthKey, nextBusinessDay, type ISODate } from "../dates";
import { toCents, type Cents } from "../money";
import type { CompanySettings } from "../settings";

/**
 * Trois notions distinctes, jamais confondues :
 * - CA comptabilisé : ventes du jour (revenue_daily / objectifs), en TTC et HT ;
 * - CA encaissé    : sommes réellement reçues, nettes de commissions, à la date de reversement ;
 * - Versements bancaires : opérations visibles sur le relevé (bank_transactions).
 * Ce module transforme le CA (réel ou prévu) en encaissements bancaires attendus.
 */

export type Channel = "cb" | "cash" | "meal_voucher" | "other";
export const CHANNEL_LABELS: Record<Channel, string> = {
  cb: "Reversement CB",
  cash: "Dépôt d'espèces",
  meal_voucher: "Remboursement titres-restaurant",
  other: "Autres règlements",
};

export interface RevenueTarget { month: ISODate; target_ttc: number; target_ht: number }
export interface RevenueDay {
  date: ISODate;
  amount_ttc: number;
  amount_ht: number;
  cb_amount: number;
  cash_amount: number;
  meal_voucher_amount: number;
  other_amount: number;
}

/** CA mensuel TTC prévu : objectif saisi, sinon CA mensuel par défaut × coefficient de saisonnalité. */
export function monthlyTargetTTC(month: string, targets: Map<string, RevenueTarget>, s: CompanySettings): Cents {
  const t = targets.get(month);
  if (t) return toCents(t.target_ttc);
  const m = Number(month.slice(5, 7)) - 1;
  return Math.round(toCents(s.default_monthly_revenue_ttc) * (s.seasonality[m] ?? 1));
}

/** Répartit le CA mensuel sur les jours selon le poids de chaque jour de la semaine (0 = fermé). */
export function dailyTargetTTC(date: ISODate, targets: Map<string, RevenueTarget>, s: CompanySettings): Cents {
  const month = monthKey(date);
  const monthly = monthlyTargetTTC(month, targets, s);
  if (monthly === 0) return 0;
  const y = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7));
  let totalWeight = 0;
  for (let d = 1; d <= daysInMonth(y, m); d++) {
    totalWeight += s.weekday_weights[isoWeekday(`${month}-${String(d).padStart(2, "0")}`) - 1] ?? 0;
  }
  if (totalWeight === 0) return 0;
  const w = s.weekday_weights[isoWeekday(date) - 1] ?? 0;
  return Math.round((monthly * w) / totalWeight);
}

/** Date de crédit bancaire d'une vente selon le moyen de paiement. */
export function settlementDate(saleDate: ISODate, channel: Channel, s: CompanySettings): ISODate {
  switch (channel) {
    case "cb":
      return addBusinessDays(saleDate, s.cb_delay_business_days);
    case "meal_voucher":
      return nextBusinessDay(addDays(saleDate, s.meal_voucher_delay_days));
    case "cash": {
      // Dépôt au prochain jour de remise après la vente.
      let d = addDays(saleDate, 1);
      while (isoWeekday(d) !== s.cash_deposit_weekday) d = addDays(d, 1);
      return nextBusinessDay(d);
    }
    default:
      return addBusinessDays(saleDate, 1);
  }
}

export function commissionPct(channel: Channel, s: CompanySettings): number {
  if (channel === "cb") return s.cb_commission_pct;
  if (channel === "meal_voucher") return s.meal_voucher_commission_pct;
  return 0;
}

export interface SettlementLine {
  channel: Channel;
  saleDate: ISODate;
  settlementDate: ISODate;
  grossCents: Cents;
  commissionCents: Cents;
  netCents: Cents;
}

export function settleSale(saleDate: ISODate, byChannel: Record<Channel, Cents>, s: CompanySettings): SettlementLine[] {
  const out: SettlementLine[] = [];
  (Object.keys(byChannel) as Channel[]).forEach((channel) => {
    const gross = byChannel[channel];
    if (!gross) return;
    const commission = Math.round((gross * commissionPct(channel, s)) / 100);
    out.push({ channel, saleDate, settlementDate: settlementDate(saleDate, channel, s), grossCents: gross, commissionCents: commission, netCents: gross - commission });
  });
  return out;
}

export function splitByMix(ttc: Cents, s: CompanySettings): Record<Channel, Cents> {
  const mix = s.payment_mix;
  const total = mix.cb + mix.cash + mix.meal_voucher + mix.other || 1;
  const cb = Math.round((ttc * mix.cb) / total);
  const cash = Math.round((ttc * mix.cash) / total);
  const meal = Math.round((ttc * mix.meal_voucher) / total);
  return { cb, cash, meal_voucher: meal, other: ttc - cb - cash - meal };
}

export function actualByChannel(r: RevenueDay): Record<Channel, Cents> {
  return {
    cb: toCents(r.cb_amount),
    cash: toCents(r.cash_amount),
    meal_voucher: toCents(r.meal_voucher_amount),
    other: toCents(r.other_amount),
  };
}
