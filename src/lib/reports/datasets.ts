import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays, addMonths, formatMonth, startOfMonth, todayParis } from "../dates";
import { toEuros } from "../money";
import { aggregateSeries } from "../finance/engine";
import { STATUS_LABELS, SOURCE_LABELS } from "../finance/types";
import { buildForecast, loadScenarios, toScenarioParams } from "../services/forecast";
import { loadMonthView } from "../services/treasury";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Db = SupabaseClient<any, any, any>;

export type Cell = string | number | null;
export interface Dataset { title: string; subtitle: string; columns: { label: string; money?: boolean }[]; rows: Cell[][] }

export const REPORTS = {
  previsions: "Prévision de trésorerie mensuelle (3 scénarios)",
  echeancier: "Échéancier des décaissements et encaissements (90 jours)",
  fournisseurs: "Dépenses par fournisseur (12 mois)",
  budgets: "Budget et réalisé du mois",
  operations: "Opérations bancaires (12 mois)",
  emprunts: "Échéancier des emprunts",
} as const;
export type ReportKey = keyof typeof REPORTS;

export async function buildDataset(db: Db, companyId: string, key: ReportKey, opts: { month?: string } = {}): Promise<Dataset> {
  const today = todayParis();
  switch (key) {
    case "previsions": {
      const scenarios = await loadScenarios(db, companyId);
      const kinds = ["prudent", "realiste", "optimiste"] as const;
      const series = await Promise.all(kinds.map(async (k) => {
        const s = scenarios.find((x) => x.kind === k) ?? (k === "realiste" ? scenarios.find((x) => x.is_default) : undefined);
        const { forecast } = await buildForecast(db, companyId, { scenario: toScenarioParams(s), horizonDays: 366 });
        return aggregateSeries(forecast.days, "month");
      }));
      const rows: Cell[][] = series[1].slice(0, 13).map((m, i) => [
        formatMonth(m.start), toEuros(m.opening), toEuros(m.inflows), toEuros(m.outflows),
        toEuros(series[0][i]?.closing ?? 0), toEuros(m.closing), toEuros(series[2][i]?.closing ?? 0), toEuros(m.min),
      ]);
      return { title: REPORTS.previsions, subtitle: `Au ${today}. Montants TTC, hors encaissements non encore réalisés dans le solde de départ.`,
        columns: [{ label: "Mois" }, { label: "Solde début (réaliste)", money: true }, { label: "Encaissements", money: true }, { label: "Décaissements", money: true }, { label: "Fin prudent", money: true }, { label: "Fin réaliste", money: true }, { label: "Fin optimiste", money: true }, { label: "Point bas réaliste", money: true }], rows };
    }
    case "echeancier": {
      const { data } = await db.from("financial_events").select("planned_date, label, direction, planned_amount, status, reliability, source_type, category:categories(name), supplier:suppliers(name)")
        .eq("company_id", companyId).in("status", ["previsionnel", "confirme", "en_attente", "en_retard"]).is("bank_transaction_id", null).gte("planned_date", addDays(today, -30)).lte("planned_date", addDays(today, 90)).order("planned_date").limit(5000);
      return { title: REPORTS.echeancier, subtitle: `Du ${addDays(today, -30)} au ${addDays(today, 90)} (mouvements ouverts).`,
        columns: [{ label: "Date" }, { label: "Libellé" }, { label: "Catégorie" }, { label: "Tiers" }, { label: "Montant", money: true }, { label: "Statut" }, { label: "Source" }],
        rows: (data ?? []).map((e: any) => [e.planned_date, e.label, e.category?.name ?? "", e.supplier?.name ?? "", (e.direction === "in" ? 1 : -1) * Number(e.planned_amount), (STATUS_LABELS as any)[e.status] ?? e.status, (SOURCE_LABELS as any)[e.source_type] ?? e.source_type]) };
    }
    case "fournisseurs": {
      const from = startOfMonth(addMonths(today, -11));
      const { data } = await db.from("supplier_invoices").select("amount_ht, amount_ttc, paid_amount, is_credit_note, status, supplier:suppliers(name)").eq("company_id", companyId).neq("status", "annulee").gte("invoice_date", from);
      const map = new Map<string, { ht: number; ttc: number; open: number; n: number }>();
      for (const i of (data ?? []) as any[]) {
        const k = i.supplier?.name ?? "Sans fournisseur";
        const s = map.get(k) ?? { ht: 0, ttc: 0, open: 0, n: 0 };
        const sign = i.is_credit_note ? -1 : 1;
        s.ht += sign * Number(i.amount_ht); s.ttc += sign * Number(i.amount_ttc); s.n++;
        if (!i.is_credit_note && ["a_payer", "partiellement_payee", "brouillon"].includes(i.status)) s.open += Number(i.amount_ttc) - Number(i.paid_amount);
        map.set(k, s);
      }
      const r2 = (n: number) => Math.round(n * 100) / 100;
      return { title: REPORTS.fournisseurs, subtitle: `Factures datées depuis le ${from}, avoirs déduits.`,
        columns: [{ label: "Fournisseur" }, { label: "Factures" }, { label: "Total HT", money: true }, { label: "Total TTC", money: true }, { label: "Reste à payer", money: true }],
        rows: [...map.entries()].sort((a, b) => b[1].ttc - a[1].ttc).map(([k, s]) => [k, s.n, r2(s.ht), r2(s.ttc), r2(s.open)]) };
    }
    case "budgets": {
      const month = opts.month && /^\d{4}-\d{2}$/.test(opts.month) ? `${opts.month}-01` : startOfMonth(today);
      const v = await loadMonthView(db, companyId, month);
      return { title: `${REPORTS.budgets} : ${formatMonth(month)}`, subtitle: "Réalisé = opérations bancaires catégorisées ; reste prévu = mouvements ouverts du mois.",
        columns: [{ label: "Catégorie" }, { label: "Sens" }, { label: "Budget", money: true }, { label: "Réalisé", money: true }, { label: "Reste prévu", money: true }, { label: "Écart", money: true }],
        rows: v.rows.map((r) => [r.name, r.direction === "in" ? "Encaissement" : "Décaissement", r.budget, r.real, r.remaining, r.gap === null ? null : Math.round(r.gap * 100) / 100]) };
    }
    case "operations": {
      const { data } = await db.from("bank_transactions").select("operation_date, label, amount, source, account:bank_accounts(name), category:categories(name), supplier:suppliers(name)").eq("company_id", companyId).gte("operation_date", addDays(today, -365)).order("operation_date", { ascending: false }).limit(20000);
      return { title: REPORTS.operations, subtitle: "Historique réel issu des imports et de Pennylane.",
        columns: [{ label: "Date" }, { label: "Compte" }, { label: "Libellé" }, { label: "Catégorie" }, { label: "Tiers" }, { label: "Montant", money: true }, { label: "Source" }],
        rows: (data ?? []).map((t: any) => [t.operation_date, t.account?.name ?? "", t.label, t.category?.name ?? "", t.supplier?.name ?? "", Number(t.amount), t.source]) };
    }
    case "emprunts": {
      const { data } = await db.from("loan_installments").select("due_date, installment_number, principal_amount, interest_amount, insurance_amount, total_amount, remaining_principal, status, loan:loans(label)").eq("company_id", companyId).order("due_date").limit(5000);
      return { title: REPORTS.emprunts, subtitle: "Capital, intérêts et assurance distingués.",
        columns: [{ label: "Emprunt" }, { label: "N°" }, { label: "Échéance" }, { label: "Capital", money: true }, { label: "Intérêts", money: true }, { label: "Assurance", money: true }, { label: "Total", money: true }, { label: "Capital restant", money: true }, { label: "Statut" }],
        rows: (data ?? []).map((i: any) => [i.loan?.label ?? "", i.installment_number, i.due_date, Number(i.principal_amount), Number(i.interest_amount), Number(i.insurance_amount), Number(i.total_amount), Number(i.remaining_principal), (STATUS_LABELS as any)[i.status] ?? i.status]) };
    }
  }
}
