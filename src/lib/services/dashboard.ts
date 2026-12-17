import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays, addMonths, endOfMonth, startOfMonth, todayParis } from "../dates";
import { toCents, toEuros } from "../money";
import { computeForecast, cashRunwayDays, HORIZONS } from "../finance/engine";
import { loadBalances, loadOpenEvents, loadScenarios, toScenarioParams } from "./forecast";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Db = SupabaseClient<any, any, any>;

const FREQ_PER_MONTH: Record<string, number> = { hebdomadaire: 52 / 12, mensuelle: 1, bimestrielle: 0.5, trimestrielle: 1 / 3, semestrielle: 1 / 6, annuelle: 1 / 12 };
export const monthlyEquivalent = (amount: number, frequency: string) => amount * (FREQ_PER_MONTH[frequency] ?? 1);

export async function loadDashboard(db: Db, companyId: string) {
  const today = todayParis();
  const yearAgo = addDays(today, -365);
  const [balances, events, scenarios, txRes, invoicesRes, recRes, subsRes, empRes, revRes, alertsRes, catsRes, lastSync] = await Promise.all([
    loadBalances(db, companyId),
    loadOpenEvents(db, companyId, addDays(today, -60), addDays(today, 366)),
    loadScenarios(db, companyId),
    db.from("bank_transactions").select("amount, operation_date, category_id").eq("company_id", companyId).gte("operation_date", startOfMonth(addMonths(today, -12))).limit(20000),
    db.from("supplier_invoices").select("amount_ttc, paid_amount, status, is_credit_note, invoice_date, expected_payment_date").eq("company_id", companyId).neq("status", "annulee").or(`status.in.(a_payer,partiellement_payee,brouillon),invoice_date.gte.${addDays(today, -60)}`),
    db.from("recurring_expenses").select("amount_ht, amount_ttc, frequency, is_fixed").eq("company_id", companyId).eq("is_active", true),
    db.from("subscriptions").select("amount_ht, amount_ttc, frequency").eq("company_id", companyId).eq("status", "actif"),
    db.from("employees").select("gross_monthly, employer_charges_monthly, other_monthly_costs").eq("company_id", companyId).eq("is_active", true),
    db.from("revenue_daily").select("date, amount_ttc, amount_ht").eq("company_id", companyId).gte("date", yearAgo),
    db.from("alerts").select("*").eq("company_id", companyId).eq("status", "active").order("created_at", { ascending: false }).limit(50),
    db.from("categories").select("id, family").eq("company_id", companyId),
    db.from("sync_logs").select("provider, finished_at, status").eq("company_id", companyId).order("started_at", { ascending: false }).limit(1),
  ]);

  const realistic = scenarios.find((s) => s.is_default) ?? scenarios.find((s) => s.kind === "realiste");
  const prudent = scenarios.find((s) => s.kind === "prudent");
  const optimistic = scenarios.find((s) => s.kind === "optimiste");
  const fReal = computeForecast({ referenceBalance: balances.total, today, events, horizonDays: 365, scenario: toScenarioParams(realistic) });
  const fPru = computeForecast({ referenceBalance: balances.total, today, events, horizonDays: 365, scenario: toScenarioParams(prudent) });
  const fOpt = computeForecast({ referenceBalance: balances.total, today, events, horizonDays: 365, scenario: toScenarioParams(optimistic) });

  const series = fReal.days
    .map((d, i) => ({ date: d.date, realiste: toEuros(d.closing), prudent: toEuros(fPru.days[i].closing), optimiste: toEuros(fOpt.days[i].closing) }))
    .filter((_, i) => i <= 31 || i % 3 === 0);

  const tx = txRes.data ?? [];
  const todayTx = tx.filter((t) => t.operation_date === today);
  const inToday = todayTx.filter((t) => t.amount > 0).reduce((a, t) => a + toCents(t.amount), 0);
  const outToday = -todayTx.filter((t) => t.amount < 0).reduce((a, t) => a + toCents(t.amount), 0);
  const plannedToday = fReal.movements.filter((m) => m.date === today);

  const invoices = invoicesRes.data ?? [];
  const toPay = invoices.filter((i) => !i.is_credit_note && ["a_payer", "partiellement_payee", "brouillon"].includes(i.status)).reduce((a, i) => a + toCents(i.amount_ttc) - toCents(i.paid_amount), 0);
  const overdue = fReal.movements.filter((m) => m.late && m.amount < 0).reduce((a, m) => a - m.amount, 0);
  const next30Out = fReal.movements.filter((m) => m.amount < 0 && m.date <= addDays(today, 30) && m.reliability !== "estime").reduce((a, m) => a - m.amount, 0);
  const vatProvision = fReal.movements.filter((m) => (m.sourceType === "tva" || m.sourceType === "tva_estimee") && m.date <= addDays(today, 62)).reduce((a, m) => a - m.amount, 0);
  const socialProvision = fReal.movements.filter((m) => m.sourceType === "cotisation" && m.date <= addDays(today, 45)).reduce((a, m) => a - m.amount, 0);

  // Indicateurs complémentaires (mensuels, HT pour les ratios)
  const fixedMonthlyHT = (recRes.data ?? []).filter((r) => r.is_fixed).reduce((a, r) => a + monthlyEquivalent(Number(r.amount_ht), r.frequency), 0)
    + (subsRes.data ?? []).reduce((a, s) => a + monthlyEquivalent(Number(s.amount_ht), s.frequency), 0);
  const fixedMonthlyTTC = (recRes.data ?? []).filter((r) => r.is_fixed).reduce((a, r) => a + monthlyEquivalent(Number(r.amount_ttc), r.frequency), 0)
    + (subsRes.data ?? []).reduce((a, s) => a + monthlyEquivalent(Number(s.amount_ttc), s.frequency), 0);
  const variableRecurringTTC = (recRes.data ?? []).filter((r) => !r.is_fixed).reduce((a, r) => a + monthlyEquivalent(Number(r.amount_ttc), r.frequency), 0);
  const staffMonthly = (empRes.data ?? []).reduce((a, e) => a + Number(e.gross_monthly) + Number(e.employer_charges_monthly) + Number(e.other_monthly_costs), 0);
  const suppliers30 = invoices.filter((i) => i.invoice_date > addDays(today, -30)).reduce((a, i) => a + (i.is_credit_note ? -1 : 1) * Number(i.amount_ttc), 0);
  const revenue30 = (revRes.data ?? []).filter((r) => r.date > addDays(today, -30));
  const ca30HT = revenue30.reduce((a, r) => a + Number(r.amount_ht), 0);
  const fixedRatio = ca30HT > 0 ? (fixedMonthlyHT + staffMonthly) / ca30HT : null;

  const out90 = -tx.filter((t) => t.amount < 0 && t.operation_date > addDays(today, -90)).reduce((a, t) => a + toCents(t.amount), 0);
  const daysCovered = new Set(tx.map((t) => t.operation_date)).size > 20 ? 90 : null;
  const runway = daysCovered ? cashRunwayDays(balances.total, Math.round(out90 / daysCovered)) : (fixedMonthlyTTC + staffMonthly > 0 ? cashRunwayDays(balances.total, Math.round(toCents(fixedMonthlyTTC + staffMonthly + suppliers30) / 30)) : null);

  // Évolution mensuelle : CA réalisé et trésorerie fin de mois (reconstituée depuis le solde actuel)
  const families = new Map((catsRes.data ?? []).map((c) => [c.id, c.family]));
  const months: { key: string; ca: number; tresorerie: number; inflows: number; outflows: number }[] = [];
  for (let i = 11; i >= 0; i--) {
    const m = startOfMonth(addMonths(today, -i));
    const end = endOfMonth(m);
    const after = tx.filter((t) => t.operation_date > end).reduce((a, t) => a + toCents(t.amount), 0);
    const inMonth = tx.filter((t) => t.operation_date >= m && t.operation_date <= end);
    months.push({
      key: m.slice(0, 7),
      ca: (revRes.data ?? []).filter((r) => r.date >= m && r.date <= end).reduce((a, r) => a + Number(r.amount_ttc), 0),
      tresorerie: toEuros(balances.total - after),
      inflows: toEuros(inMonth.filter((t) => t.amount > 0).reduce((a, t) => a + toCents(t.amount), 0)),
      outflows: toEuros(-inMonth.filter((t) => t.amount < 0).reduce((a, t) => a + toCents(t.amount), 0)),
    });
  }
  const variable30 = -tx.filter((t) => t.amount < 0 && t.operation_date > addDays(today, -30) && t.category_id && families.get(t.category_id) === "achats").reduce((a, t) => a + toCents(t.amount), 0);

  const PRIO = { critique: 0, haute: 1, moyenne: 2, basse: 3 } as Record<string, number>;
  const alerts = (alertsRes.data ?? []).sort((a, b) => PRIO[a.priority] - PRIO[b.priority]);

  return {
    today,
    balances,
    hasData: balances.accounts.length > 0 || events.length > 0,
    current: {
      balance: toEuros(balances.total),
      available: toEuros(balances.total - overdue),
      overdue: toEuros(overdue),
      inToday: toEuros(inToday),
      outToday: toEuros(outToday),
      netToday: toEuros(inToday - outToday),
      plannedInToday: toEuros(plannedToday.filter((m) => m.amount > 0).reduce((a, m) => a + m.amount, 0)),
      plannedOutToday: toEuros(-plannedToday.filter((m) => m.amount < 0).reduce((a, m) => a + m.amount, 0)),
      invoicesToPay: toEuros(toPay),
      upcoming30: toEuros(next30Out),
      vatProvision: toEuros(vatProvision),
      socialProvision: toEuros(socialProvision),
    },
    horizons: HORIZONS.map((h) => ({ days: h, real: toEuros(fReal.horizons[h]), prudent: toEuros(fPru.horizons[h]), optimistic: toEuros(fOpt.horizons[h]), date: addDays(today, h) })),
    series,
    minBalance: { date: fReal.minBalance.date, amount: toEuros(fReal.minBalance.amount) },
    firstNegative: fReal.firstNegativeDate,
    prudentFirstNegative: fPru.firstNegativeDate,
    lateCount: fReal.lateCount,
    toReconcile: fReal.toReconcile.filter((e) => e.planned_date >= addDays(today, -31)).length,
    indicators: {
      fixedMonthly: Math.round(fixedMonthlyTTC * 100) / 100,
      variableMonthly: toEuros(variable30 || toCents(variableRecurringTTC)),
      staffMonthly: Math.round(staffMonthly * 100) / 100,
      suppliersMonthly: Math.round(suppliers30 * 100) / 100,
      fixedRatio,
      runway,
      ca30: Math.round(revenue30.reduce((a, r) => a + Number(r.amount_ttc), 0) * 100) / 100,
    },
    months,
    alerts,
    lastSync: lastSync.data?.[0] ?? null,
  };
}
