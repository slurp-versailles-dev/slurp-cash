import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays, todayParis, type ISODate } from "../dates";
import { toCents, type Cents } from "../money";
import { computeForecast, DEFAULT_SCENARIO, type ScenarioParams } from "../finance/engine";
import type { FinancialEventRow } from "../finance/types";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Db = SupabaseClient<any, any, any>;

export interface AccountBalance { id: string; name: string; bank_name: string | null; balance: number; balance_at: string | null; last_transaction_date: ISODate | null; is_demo: boolean }

export async function loadBalances(db: Db, companyId: string): Promise<{ accounts: AccountBalance[]; total: Cents }> {
  const { data, error } = await db.from("bank_account_balances").select("*").eq("company_id", companyId).eq("is_active", true).order("name");
  if (error) throw new Error(`Soldes bancaires : ${error.message}`);
  const accounts = (data ?? []) as AccountBalance[];
  return { accounts, total: accounts.reduce((a, b) => a + toCents(b.balance), 0) };
}

export async function loadOpenEvents(db: Db, companyId: string, from: ISODate, to: ISODate): Promise<FinancialEventRow[]> {
  const rows: FinancialEventRow[] = [];
  // Pagination : PostgREST limite à 1000 lignes par requête.
  for (let page = 0; page < 20; page++) {
    const { data, error } = await db
      .from("financial_events")
      .select("*")
      .eq("company_id", companyId)
      .in("status", ["previsionnel", "confirme", "en_attente", "en_retard"])
      .gte("planned_date", from)
      .lte("planned_date", to)
      .order("planned_date")
      .order("id")
      .range(page * 1000, page * 1000 + 999);
    if (error) throw new Error(`Mouvements prévisionnels : ${error.message}`);
    rows.push(...((data ?? []) as FinancialEventRow[]));
    if (!data || data.length < 1000) break;
  }
  return rows;
}

export async function loadScenarios(db: Db, companyId: string) {
  const { data } = await db.from("forecast_scenarios").select("*").eq("company_id", companyId).order("revenue_factor");
  return (data ?? []) as { id: string; name: string; kind: ScenarioParams["kind"]; revenue_factor: number; extra_expense_pct: number; extra_expense_monthly: number; supplier_delay_days: number; customer_delay_days: number; is_default: boolean }[];
}

export function toScenarioParams(s: Awaited<ReturnType<typeof loadScenarios>>[number] | undefined): ScenarioParams {
  if (!s) return DEFAULT_SCENARIO;
  return {
    kind: s.kind,
    revenueFactor: Number(s.revenue_factor),
    extraExpensePct: Number(s.extra_expense_pct),
    extraExpenseMonthly: Number(s.extra_expense_monthly),
    supplierDelayDays: s.supplier_delay_days,
    customerDelayDays: s.customer_delay_days,
  };
}

export async function buildForecast(db: Db, companyId: string, opts?: { horizonDays?: number; scenario?: ScenarioParams; today?: ISODate }) {
  const today = opts?.today ?? todayParis();
  const horizonDays = opts?.horizonDays ?? 365;
  const [balances, events] = await Promise.all([
    loadBalances(db, companyId),
    loadOpenEvents(db, companyId, addDays(today, -60), addDays(today, horizonDays)),
  ]);
  const forecast = computeForecast({ referenceBalance: balances.total, today, events, horizonDays, scenario: opts?.scenario });
  return { today, balances, events, forecast };
}
