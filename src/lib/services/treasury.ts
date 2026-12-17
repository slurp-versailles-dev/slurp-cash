import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays, addMonths, endOfMonth, startOfMonth, startOfWeek, todayParis, type ISODate, monthKey } from "../dates";
import { toCents, toEuros, type Cents } from "../money";
import { computeForecast, type ForecastResult } from "../finance/engine";
import { monthlyTargetTTC } from "../finance/revenue";
import type { CompanySettings } from "../settings";
import { loadBalances, loadOpenEvents, loadScenarios, toScenarioParams } from "./forecast";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Db = SupabaseClient<any, any, any>;

export interface Tx { id: string; operation_date: ISODate; value_date: ISODate | null; label: string; amount: number; category_id: string | null; supplier_id: string | null; bank_account_id: string; source: string }

export async function loadTransactions(db: Db, companyId: string, from: ISODate, to: ISODate): Promise<Tx[]> {
  const out: Tx[] = [];
  for (let page = 0; page < 30; page++) {
    const { data, error } = await db.from("bank_transactions").select("id, operation_date, value_date, label, amount, category_id, supplier_id, bank_account_id, source").eq("company_id", companyId).gte("operation_date", from).lte("operation_date", to).order("operation_date").order("id").range(page * 1000, page * 1000 + 999);
    if (error) throw new Error(error.message);
    out.push(...((data ?? []) as Tx[]));
    if (!data || data.length < 1000) break;
  }
  return out;
}

/** Contexte commun aux vues : solde réel, opérations depuis `from`, prévision réaliste. */
export async function loadTreasuryBase(db: Db, companyId: string, from: ISODate, horizonDays = 400) {
  const today = todayParis();
  const start = from < today ? from : today;
  const [balances, txs, events, scenarios] = await Promise.all([
    loadBalances(db, companyId),
    loadTransactions(db, companyId, start, addDays(today, 3)),
    loadOpenEvents(db, companyId, addDays(today, -60), addDays(today, horizonDays)),
    loadScenarios(db, companyId),
  ]);
  const scenario = scenarios.find((s) => s.is_default) ?? scenarios.find((s) => s.kind === "realiste");
  const forecast = computeForecast({ referenceBalance: balances.total, today, events, horizonDays, scenario: toScenarioParams(scenario) });
  /** Solde réel en fin de journée `d` (d ≤ aujourd'hui), reconstitué à partir du solde actuel. */
  const realClosing = (d: ISODate): Cents => balances.total - txs.filter((t) => t.operation_date > d).reduce((a, t) => a + toCents(t.amount), 0);
  return { today, balances, txs, events, forecast, realClosing };
}

export interface DayRow {
  date: ISODate;
  opening: number;
  plannedIn: number;
  realIn: number;
  plannedOut: number;
  realOut: number;
  closing: number;
  isPast: boolean;
  isToday: boolean;
  events: { label: string; amount: number; reliability: string; late: boolean }[];
}

export function buildDays(base: Awaited<ReturnType<typeof loadTreasuryBase>>, from: ISODate, count: number): DayRow[] {
  const { today, txs, forecast, realClosing } = base;
  const rows: DayRow[] = [];
  const fDay = new Map(forecast.days.map((d) => [d.date, d]));
  for (let i = 0; i < count; i++) {
    const date = addDays(from, i);
    const dayTx = txs.filter((t) => t.operation_date === date);
    const realIn = dayTx.filter((t) => t.amount > 0).reduce((a, t) => a + toCents(t.amount), 0);
    const realOut = -dayTx.filter((t) => t.amount < 0).reduce((a, t) => a + toCents(t.amount), 0);
    const mv = forecast.movements.filter((m) => m.date === date);
    const plannedIn = mv.filter((m) => m.amount > 0).reduce((a, m) => a + m.amount, 0);
    const plannedOut = -mv.filter((m) => m.amount < 0).reduce((a, m) => a + m.amount, 0);
    let opening: Cents, closing: Cents;
    if (date < today) {
      closing = realClosing(date);
      opening = closing - realIn + realOut;
    } else if (date === today) {
      const f = fDay.get(date)!;
      closing = f.closing;
      opening = realClosing(addDays(date, -1));
    } else {
      const f = fDay.get(date);
      opening = f?.opening ?? 0;
      closing = f?.closing ?? 0;
    }
    rows.push({
      date,
      opening: toEuros(opening),
      closing: toEuros(closing),
      plannedIn: toEuros(plannedIn),
      plannedOut: toEuros(plannedOut),
      realIn: toEuros(realIn),
      realOut: toEuros(realOut),
      isPast: date < today,
      isToday: date === today,
      events: mv.map((m) => ({ label: m.label, amount: toEuros(m.amount), reliability: m.reliability, late: m.late })),
    });
  }
  return rows;
}

export function weekStart(d: ISODate) {
  return startOfWeek(d);
}

/** Vue mensuelle : budget / réalisé par catégorie, encaissements, décaissements, trésorerie début et fin. */
export async function loadMonthView(db: Db, companyId: string, month: ISODate) {
  const start = startOfMonth(month);
  const end = endOfMonth(month);
  const base = await loadTreasuryBase(db, companyId, start);
  const [cats, budgets] = await Promise.all([
    db.from("categories").select("id, name, family, direction, monthly_budget, annual_budget, parent_id").eq("company_id", companyId).eq("is_active", true).order("sort_order"),
    db.from("budgets").select("category_id, year, month, amount").eq("company_id", companyId).eq("year", Number(start.slice(0, 4))),
  ]);
  const m = Number(start.slice(5, 7));
  const inMonthTx = base.txs.filter((t) => t.operation_date >= start && t.operation_date <= end);
  const plannedMonth = base.forecast.movements.filter((mv) => mv.date >= start && mv.date <= end);
  const rows = (cats.data ?? []).map((c: any) => {
    const b = (budgets.data ?? []).find((x: any) => x.category_id === c.id && x.month === m);
    const annual = (budgets.data ?? []).find((x: any) => x.category_id === c.id && x.month === null);
    const budget = b ? Number(b.amount) : c.monthly_budget ? Number(c.monthly_budget) : annual ? Number(annual.amount) / 12 : c.annual_budget ? Number(c.annual_budget) / 12 : 0;
    const realC = inMonthTx.filter((t) => t.category_id === c.id).reduce((a, t) => a + toCents(t.amount), 0);
    const plannedC = plannedMonth.filter((mv) => mv.categoryId === c.id).reduce((a, mv) => a + mv.amount, 0);
    const real = Math.abs(toEuros(realC));
    const remaining = Math.abs(toEuros(plannedC));
    return { id: c.id, name: c.name, family: c.family, direction: c.direction, budget, real, remaining, gap: budget ? (c.direction === "out" ? budget - real - remaining : real + remaining - budget) : null, gapPct: budget ? (real + remaining - budget) / budget : null };
  }).filter((r) => r.budget || r.real || r.remaining);
  const today = base.today;
  const opening = start <= today ? toEuros(base.realClosing(addDays(start, -1))) : toEuros(base.forecast.days.find((d) => d.date === start)?.opening ?? 0);
  const closingDate = end;
  const closing = closingDate < today ? toEuros(base.realClosing(closingDate)) : toEuros(base.forecast.days.find((d) => d.date === closingDate)?.closing ?? 0);
  const realIn = toEuros(inMonthTx.filter((t) => t.amount > 0).reduce((a, t) => a + toCents(t.amount), 0));
  const realOut = toEuros(-inMonthTx.filter((t) => t.amount < 0).reduce((a, t) => a + toCents(t.amount), 0));
  const planIn = toEuros(plannedMonth.filter((x) => x.amount > 0).reduce((a, x) => a + x.amount, 0));
  const planOut = toEuros(-plannedMonth.filter((x) => x.amount < 0).reduce((a, x) => a + x.amount, 0));
  const uncategorized = inMonthTx.filter((t) => !t.category_id).length;
  return { start, end, rows, opening, closing, realIn, realOut, planIn, planOut, uncategorized, isFuture: start > today, isCurrent: start <= today && end >= today };
}

/** Vue annuelle : 12 mois, réalisé (banque) pour le passé, prévisionnel pour le futur. */
export async function loadYearView(db: Db, companyId: string, year: number, settings: CompanySettings) {
  const start = `${year}-01-01`;
  const end = `${year}-12-31`;
  const today = todayParis();
  const base = await loadTreasuryBase(db, companyId, start, Math.max(30, Math.min(730, (Date.parse(end) - Date.parse(today)) / 86400000 + 1)));
  const [cats, targets, revenue, installments] = await Promise.all([
    db.from("categories").select("id, name, family, is_fixed").eq("company_id", companyId),
    db.from("revenue_targets").select("month, target_ttc, target_ht").eq("company_id", companyId).gte("month", start).lte("month", end),
    db.from("revenue_daily").select("date, amount_ttc, amount_ht").eq("company_id", companyId).gte("date", start).lte("date", end),
    db.from("loan_installments").select("due_date, principal_amount, interest_amount, insurance_amount, status").eq("company_id", companyId).gte("due_date", start).lte("due_date", end),
  ]);
  const catMap = new Map((cats.data ?? []).map((c: any) => [c.id, c]));
  const targetMap = new Map((targets.data ?? []).map((t: any) => [monthKey(t.month), t]));
  const sourceFamily: Record<string, string> = { salaire: "salaires", cotisation: "cotisations", tva: "tva", tva_estimee: "tva", emprunt: "emprunts", investissement: "investissements", impot: "impots" };
  const months = [];
  let cumulative = 0;
  for (let i = 0; i < 12; i++) {
    const ms = addMonths(start, i);
    const me = endOfMonth(ms);
    const key = monthKey(ms);
    const past = me < today;
    const acc = { fixed: 0, variable: 0, salaries: 0, social: 0, vat: 0, loans: 0, investments: 0, taxes: 0, inflows: 0, outflows: 0 };
    const add = (catId: string | null, cents: Cents, sourceType?: string) => {
      if (cents > 0) { acc.inflows += cents; return; }
      const v = -cents;
      acc.outflows += v;
      const c: any = catId ? catMap.get(catId) : null;
      const fam = sourceType && sourceFamily[sourceType] ? sourceFamily[sourceType] : c?.family;
      if (fam === "salaires" || (c?.family === "personnel" && !/urssaf|cotis|retraite|mutuelle|prévoyance|charges patronales/i.test(c?.name ?? ""))) acc.salaries += v;
      else if (fam === "cotisations" || (c?.family === "personnel")) acc.social += v;
      else if (fam === "tva" || (c?.family === "fiscalite" && /tva/i.test(c?.name ?? ""))) acc.vat += v;
      else if (fam === "impots" || c?.family === "fiscalite") acc.taxes += v;
      else if (fam === "emprunts" || c?.family === "financements") acc.loans += v;
      else if (fam === "investissements" || c?.family === "investissements") acc.investments += v;
      else if (c?.is_fixed || c?.family === "charges_fixes") acc.fixed += v;
      else acc.variable += v;
    };
    // Réalisé : opérations bancaires du mois (jusqu'à aujourd'hui)
    for (const t of base.txs) if (t.operation_date >= ms && t.operation_date <= me) add(t.category_id, toCents(t.amount));
    // Prévisionnel : mouvements restants du mois (à partir d'aujourd'hui)
    if (!past) for (const m of base.forecast.movements) if (m.date >= ms && m.date <= me) add(m.categoryId, m.amount, m.sourceType);
    const loanSplit = (installments.data ?? []).filter((x: any) => x.due_date >= ms && x.due_date <= me && x.status !== "annule");
    const caForecast = targetMap.get(key) ? Number(targetMap.get(key).target_ttc) : toEuros(monthlyTargetTTC(key, new Map(), settings));
    const caReal = (revenue.data ?? []).filter((r: any) => r.date >= ms && r.date <= me).reduce((a: number, r: any) => a + Number(r.amount_ttc), 0);
    const net = acc.inflows - acc.outflows;
    cumulative += net;
    months.push({
      key, past, isCurrent: ms <= today && me >= today,
      caForecast, caReal,
      inflows: toEuros(acc.inflows), outflows: toEuros(acc.outflows), fixed: toEuros(acc.fixed), variable: toEuros(acc.variable), salaries: toEuros(acc.salaries), social: toEuros(acc.social),
      vat: toEuros(acc.vat), loans: toEuros(acc.loans), investments: toEuros(acc.investments), taxes: toEuros(acc.taxes),
      loanPrincipal: loanSplit.reduce((a: number, x: any) => a + Number(x.principal_amount), 0), loanInterest: loanSplit.reduce((a: number, x: any) => a + Number(x.interest_amount) + Number(x.insurance_amount), 0),
      net: toEuros(net), cumulative: toEuros(cumulative),
      closing: me < today ? toEuros(base.realClosing(me)) : toEuros(base.forecast.days.find((d) => d.date === me)?.closing ?? base.forecast.days[base.forecast.days.length - 1]?.closing ?? 0),
    });
  }
  return { year, months, opening: start <= today ? toEuros(base.realClosing(addDays(start, -1))) : null };
}

export type TreasuryBase = Awaited<ReturnType<typeof loadTreasuryBase>>;
export type { ForecastResult };
