import { addDays, diffDays, formatDate, type ISODate } from "../dates";
import { formatCents, toCents, type Cents } from "../money";
import type { ForecastResult } from "./engine";
import type { FinancialEventRow } from "./types";

export type Priority = "critique" | "haute" | "moyenne" | "basse";
export const PRIORITY_ORDER: Record<Priority, number> = { critique: 0, haute: 1, moyenne: 2, basse: 3 };
export const PRIORITY_LABELS: Record<Priority, string> = { critique: "Critique", haute: "Haute", moyenne: "Moyenne", basse: "Basse" };

export interface AlertRule {
  rule_type: string;
  label: string;
  threshold: number | null;
  days_ahead: number;
  priority: Priority;
  is_enabled: boolean;
}

export interface AlertCandidate {
  rule_type: string;
  priority: Priority;
  title: string;
  message: string;
  due_date: ISODate | null;
  amount: number | null;
  related_table: string | null;
  related_id: string | null;
  dedup_key: string;
}

export interface AlertContext {
  today: ISODate;
  forecast: ForecastResult;
  events: FinancialEventRow[];
  invoices: { id: string; supplier_name: string | null; invoice_number: string | null; expected_payment_date: ISODate; due_date: ISODate | null; amount_ttc: number; paid_amount: number; status: string; is_credit_note: boolean }[];
  subscriptions: { id: string; name: string; renewal_date: ISODate | null; commitment_end_date: ISODate | null; is_important: boolean; status: string; amount_ttc: number }[];
  budgetsOverrun: { category_id: string; category_name: string; month: string; budget: number; actual: number }[];
  supplierTrends: { supplier_id: string; supplier_name: string; previous: number; current: number }[];
  balance7DaysAgo: Cents | null;
  currentBalance: Cents;
}

/** Calcule les alertes à partir de la prévision et des données. Chaque alerte a une clé de déduplication stable. */
export function computeAlerts(rules: AlertRule[], ctx: AlertContext): AlertCandidate[] {
  const out: AlertCandidate[] = [];
  const rule = (t: string) => rules.find((r) => r.rule_type === t && r.is_enabled);
  const within = (d: ISODate, days: number) => d >= ctx.today && d <= addDays(ctx.today, days);

  const neg = rule("solde_negatif");
  if (neg) {
    const limit = addDays(ctx.today, neg.days_ahead);
    const d = ctx.forecast.firstNegativeDate;
    if (d && d <= limit) {
      const point = ctx.forecast.days.find((x) => x.date === d)!;
      out.push({
        rule_type: "solde_negatif", priority: neg.priority,
        title: "Risque de trésorerie négative",
        message: `Le solde prévisionnel devient négatif le ${formatDate(d)} (${formatCents(point.closing)}). Point bas : ${formatCents(ctx.forecast.minBalance.amount)} le ${formatDate(ctx.forecast.minBalance.date)}.`,
        due_date: d, amount: point.closing / 100, related_table: null, related_id: null, dedup_key: `solde_negatif:${d.slice(0, 7)}`,
      });
    }
  }
  for (const t of ["seuil_minimum", "seuil_bas"] as const) {
    const r = rule(t);
    if (!r || r.threshold === null) continue;
    const d = ctx.forecast.firstBelow(toCents(r.threshold));
    if (d && d <= addDays(ctx.today, r.days_ahead) && !(ctx.forecast.firstNegativeDate && t === "seuil_bas")) {
      out.push({
        rule_type: t, priority: r.priority,
        title: `Solde prévisionnel inférieur à ${formatCents(toCents(r.threshold), { round: true })}`,
        message: `Le solde passe sous ${formatCents(toCents(r.threshold), { round: true })} le ${formatDate(d)} (dans ${diffDays(d, ctx.today)} jour(s)).`,
        due_date: d, amount: r.threshold, related_table: null, related_id: null, dedup_key: `${t}:${r.threshold}:${d.slice(0, 7)}`,
      });
    }
  }

  const soon = rule("facture_bientot_echue");
  const late = rule("facture_en_retard");
  for (const inv of ctx.invoices) {
    if (inv.is_credit_note || !["a_payer", "partiellement_payee", "brouillon"].includes(inv.status)) continue;
    const due = inv.due_date ?? inv.expected_payment_date;
    const remaining = toCents(inv.amount_ttc) - toCents(inv.paid_amount);
    const name = `${inv.supplier_name ?? "Fournisseur"}${inv.invoice_number ? ` n° ${inv.invoice_number}` : ""}`;
    if (late && due < ctx.today) {
      out.push({
        rule_type: "facture_en_retard", priority: late.priority, title: `Facture en retard : ${name}`,
        message: `Échue le ${formatDate(due)} (${diffDays(ctx.today, due)} jour(s) de retard), reste à payer ${formatCents(remaining)}.`,
        due_date: due, amount: remaining / 100, related_table: "supplier_invoices", related_id: inv.id, dedup_key: `facture_en_retard:${inv.id}`,
      });
    } else if (soon && within(due, soon.days_ahead)) {
      out.push({
        rule_type: "facture_bientot_echue", priority: soon.priority, title: `Facture bientôt échue : ${name}`,
        message: `Échéance le ${formatDate(due)}, ${formatCents(remaining)} à régler.`,
        due_date: due, amount: remaining / 100, related_table: "supplier_invoices", related_id: inv.id, dedup_key: `facture_bientot_echue:${inv.id}`,
      });
    }
  }

  const eventRules: { type: string; match: (e: FinancialEventRow) => boolean; title: (e: FinancialEventRow) => string }[] = [
    { type: "echeance_pret", match: (e) => e.source_type === "emprunt", title: (e) => `Échéance de prêt : ${e.label}` },
    { type: "echeance_sociale", match: (e) => e.source_type === "cotisation", title: (e) => `Échéance sociale : ${e.label}` },
    { type: "tva_a_payer", match: (e) => e.source_type === "tva" || e.source_type === "tva_estimee", title: (e) => e.label },
    { type: "prelevement_abonnement", match: (e) => e.source_type === "abonnement", title: (e) => `Prélèvement imminent : ${e.label}` },
  ];
  for (const er of eventRules) {
    const r = rule(er.type);
    if (!r) continue;
    for (const m of ctx.forecast.movements) {
      if (!within(m.date, r.days_ahead)) continue;
      const e = ctx.events.find((x) => x.id === m.id);
      if (!e || !er.match(e)) continue;
      out.push({
        rule_type: er.type, priority: r.priority, title: er.title(e),
        message: `${formatCents(Math.abs(m.amount))} prévu le ${formatDate(m.date)}${e.reliability === "estime" ? " (montant estimé)" : ""}.`,
        due_date: m.date, amount: Math.abs(m.amount) / 100, related_table: "financial_events", related_id: e.id, dedup_key: `${er.type}:${e.source_key ?? e.id}`,
      });
    }
  }

  const big = rule("prelevement_important");
  if (big && big.threshold) {
    for (const m of ctx.forecast.movements) {
      if (m.amount >= 0 || -m.amount < toCents(big.threshold) || !within(m.date, big.days_ahead)) continue;
      out.push({
        rule_type: "prelevement_important", priority: big.priority, title: `Décaissement important : ${m.label}`,
        message: `${formatCents(-m.amount)} prévu le ${formatDate(m.date)}.`,
        due_date: m.date, amount: -m.amount / 100, related_table: "financial_events", related_id: m.id, dedup_key: `prelevement_important:${m.id}`,
      });
    }
  }

  const renew = rule("renouvellement_abonnement");
  if (renew) {
    for (const s of ctx.subscriptions) {
      if (s.status !== "actif") continue;
      const d = s.renewal_date ?? s.commitment_end_date;
      if (!d || !within(d, renew.days_ahead) || !s.is_important) continue;
      out.push({
        rule_type: "renouvellement_abonnement", priority: renew.priority, title: `Renouvellement : ${s.name}`,
        message: `Renouvellement ou fin d'engagement le ${formatDate(d)}. Pensez à résilier ou renégocier si nécessaire.`,
        due_date: d, amount: s.amount_ttc, related_table: "subscriptions", related_id: s.id, dedup_key: `renouvellement_abonnement:${s.id}:${d}`,
      });
    }
  }

  const budget = rule("depassement_budget");
  if (budget) {
    for (const b of ctx.budgetsOverrun) {
      out.push({
        rule_type: "depassement_budget", priority: budget.priority, title: `Budget dépassé : ${b.category_name}`,
        message: `${b.month} : ${formatCents(toCents(b.actual))} dépensés pour un budget de ${formatCents(toCents(b.budget))} (+${Math.round(((b.actual - b.budget) / b.budget) * 100)} %).`,
        due_date: null, amount: b.actual - b.budget, related_table: "categories", related_id: b.category_id, dedup_key: `depassement_budget:${b.category_id}:${b.month}`,
      });
    }
  }

  const drop = rule("baisse_anormale");
  if (drop && drop.threshold && ctx.balance7DaysAgo !== null && ctx.balance7DaysAgo > 0) {
    const pct = ((ctx.balance7DaysAgo - ctx.currentBalance) / ctx.balance7DaysAgo) * 100;
    if (pct >= drop.threshold) {
      out.push({
        rule_type: "baisse_anormale", priority: drop.priority, title: "Baisse anormale de trésorerie",
        message: `Le solde bancaire a baissé de ${Math.round(pct)} % en 7 jours (${formatCents(ctx.balance7DaysAgo)} → ${formatCents(ctx.currentBalance)}).`,
        due_date: ctx.today, amount: (ctx.currentBalance - ctx.balance7DaysAgo) / 100, related_table: null, related_id: null, dedup_key: `baisse_anormale:${ctx.today}`,
      });
    }
  }

  const trend = rule("hausse_fournisseur");
  if (trend && trend.threshold) {
    for (const s of ctx.supplierTrends) {
      if (s.previous <= 0) continue;
      const pct = ((s.current - s.previous) / s.previous) * 100;
      if (pct < trend.threshold || s.current - s.previous < 100) continue;
      out.push({
        rule_type: "hausse_fournisseur", priority: trend.priority, title: `Hausse des dépenses : ${s.supplier_name}`,
        message: `${formatCents(toCents(s.current))} sur 30 jours contre ${formatCents(toCents(s.previous))} les 30 jours précédents (+${Math.round(pct)} %).`,
        due_date: null, amount: s.current - s.previous, related_table: "suppliers", related_id: s.supplier_id, dedup_key: `hausse_fournisseur:${s.supplier_id}:${ctx.today.slice(0, 7)}`,
      });
    }
  }

  return out.sort((a, b) => PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority] || (a.due_date ?? "9999").localeCompare(b.due_date ?? "9999"));
}
