import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays, startOfMonth, endOfMonth, todayParis } from "../dates";
import { toCents } from "../money";
import { computeAlerts, type AlertRule } from "../finance/alerts";
import { buildForecast, loadScenarios, toScenarioParams } from "./forecast";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Db = SupabaseClient<any, any, any>;

export async function monthlyActualByCategory(db: Db, companyId: string, from: string, to: string) {
  const { data, error } = await db.from("bank_transactions").select("category_id, amount, operation_date").eq("company_id", companyId).gte("operation_date", from).lte("operation_date", to).not("category_id", "is", null).limit(10000);
  if (error) throw new Error(error.message);
  const map = new Map<string, number>();
  for (const t of data ?? []) map.set(t.category_id, (map.get(t.category_id) ?? 0) + toCents(t.amount));
  return map; // centimes signés
}

/** Recalcule les alertes : crée les nouvelles, conserve l'état « lue / ignorée », résout celles qui ne s'appliquent plus. */
export async function refreshAlerts(db: Db, companyId: string, today = todayParis()) {
  const scenarios = await loadScenarios(db, companyId);
  const realistic = scenarios.find((s) => s.is_default) ?? scenarios.find((s) => s.kind === "realiste");
  const [{ forecast, events, balances }, rulesRes, invoicesRes, subsRes, budgetsRes, catsRes, recentTx, supplierInv] = await Promise.all([
    buildForecast(db, companyId, { horizonDays: 120, scenario: toScenarioParams(realistic), today }),
    db.from("alert_rules").select("*").eq("company_id", companyId),
    db.from("supplier_invoices").select("id, invoice_number, expected_payment_date, due_date, amount_ttc, paid_amount, status, is_credit_note, supplier:suppliers(name)").eq("company_id", companyId).in("status", ["a_payer", "partiellement_payee", "brouillon"]),
    db.from("subscriptions").select("id, name, renewal_date, commitment_end_date, is_important, status, amount_ttc").eq("company_id", companyId).eq("status", "actif"),
    db.from("budgets").select("category_id, year, month, amount").eq("company_id", companyId).eq("year", Number(today.slice(0, 4))),
    db.from("categories").select("id, name, monthly_budget, direction").eq("company_id", companyId),
    db.from("bank_transactions").select("amount, operation_date").eq("company_id", companyId).gt("operation_date", addDays(today, -7)),
    db.from("supplier_invoices").select("supplier_id, invoice_date, amount_ttc, is_credit_note, status, supplier:suppliers(name)").eq("company_id", companyId).gte("invoice_date", addDays(today, -60)).neq("status", "annulee"),
  ]);

  const month = Number(today.slice(5, 7));
  const actualByCat = await monthlyActualByCategory(db, companyId, startOfMonth(today), endOfMonth(today));
  const catName = new Map((catsRes.data ?? []).map((c: any) => [c.id, c.name]));
  const budgetsOverrun: { category_id: string; category_name: string; month: string; budget: number; actual: number }[] = [];
  const monthBudgets = new Map<string, number>();
  for (const c of catsRes.data ?? []) if (c.monthly_budget && c.direction === "out") monthBudgets.set(c.id, Number(c.monthly_budget));
  for (const b of budgetsRes.data ?? []) if (b.month === month) monthBudgets.set(b.category_id, Number(b.amount));
  for (const [catId, budget] of monthBudgets) {
    const spent = -(actualByCat.get(catId) ?? 0) / 100;
    if (budget > 0 && spent > budget) budgetsOverrun.push({ category_id: catId, category_name: catName.get(catId) ?? "Catégorie", month: today.slice(0, 7), budget, actual: spent });
  }

  const trends = new Map<string, { supplier_id: string; supplier_name: string; previous: number; current: number }>();
  for (const inv of supplierInv.data ?? []) {
    if (!inv.supplier_id) continue;
    const t = trends.get(inv.supplier_id) ?? { supplier_id: inv.supplier_id, supplier_name: (inv as any).supplier?.name ?? "Fournisseur", previous: 0, current: 0 };
    const amount = (inv.is_credit_note ? -1 : 1) * Number(inv.amount_ttc);
    if (inv.invoice_date > addDays(today, -30)) t.current += amount;
    else t.previous += amount;
    trends.set(inv.supplier_id, t);
  }

  const last7 = (recentTx.data ?? []).reduce((a: number, t: any) => a + toCents(t.amount), 0);
  const candidates = computeAlerts((rulesRes.data ?? []) as AlertRule[], {
    today,
    forecast,
    events,
    invoices: (invoicesRes.data ?? []).map((i: any) => ({ ...i, supplier_name: i.supplier?.name ?? null })),
    subscriptions: (subsRes.data ?? []) as any,
    budgetsOverrun,
    supplierTrends: [...trends.values()],
    balance7DaysAgo: balances.accounts.length ? balances.total - last7 : null,
    currentBalance: balances.total,
  });

  const { data: existing } = await db.from("alerts").select("id, dedup_key, status").eq("company_id", companyId).in("status", ["active", "lue", "ignoree"]);
  const existingKeys = new Map((existing ?? []).map((a: any) => [a.dedup_key, a]));
  const rows = candidates.map((c) => ({ company_id: companyId, ...c }));
  for (let i = 0; i < rows.length; i += 200) {
    // Les alertes déjà « lues » ou « ignorées » gardent leur statut (status non envoyé pour les existantes).
    const fresh = rows.slice(i, i + 200).filter((r) => !existingKeys.has(r.dedup_key));
    const known = rows.slice(i, i + 200).filter((r) => existingKeys.has(r.dedup_key));
    if (fresh.length) {
      const { error } = await db.from("alerts").upsert(fresh.map((r) => ({ ...r, status: "active", resolved_at: null })), { onConflict: "company_id,dedup_key" });
      if (error) throw new Error(`Alertes : ${error.message}`);
    }
    for (const r of known) {
      await db.from("alerts").update({ title: r.title, message: r.message, priority: r.priority, due_date: r.due_date, amount: r.amount }).eq("company_id", companyId).eq("dedup_key", r.dedup_key);
    }
  }
  const keys = new Set(candidates.map((c) => c.dedup_key));
  const stale = (existing ?? []).filter((a: any) => !keys.has(a.dedup_key)).map((a: any) => a.id);
  if (stale.length) await db.from("alerts").update({ status: "resolue", resolved_at: new Date().toISOString() }).in("id", stale);
  return { active: candidates.length, resolved: stale.length };
}
