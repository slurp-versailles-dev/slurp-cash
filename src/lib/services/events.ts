import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays, todayParis } from "../dates";
import { generateAllEvents, type GeneratorInput } from "../finance/generators";
import type { GeneratedEvent } from "../finance/types";
import type { CompanySettings } from "../settings";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Db = SupabaseClient<any, any, any>;

const AUTO_SOURCES = new Set(["abonnement", "charge_fixe", "salaire", "emprunt", "ca_previsionnel", "ca_reel", "tva_estimee"]);

async function all<T>(q: PromiseLike<{ data: T[] | null; error: { message: string } | null }>, what: string): Promise<T[]> {
  const { data, error } = await q;
  if (error) throw new Error(`Lecture ${what} : ${error.message}`);
  return data ?? [];
}

export async function loadGeneratorInput(db: Db, companyId: string, settings: CompanySettings, today = todayParis()): Promise<GeneratorInput> {
  const horizonEnd = addDays(today, settings.forecast_horizon_days);
  const since = addDays(today, -400);
  const [categories, invoices, subscriptions, recurring, employees, payroll, social, installments, vatPeriods, taxes, investments, revenueTargets, revenueDays] = await Promise.all([
    all<any>(db.from("categories").select("id, name").eq("company_id", companyId).is("parent_id", null), "catégories"),
    all<any>(db.from("supplier_invoices").select("id, supplier_id, category_id, invoice_number, invoice_date, expected_payment_date, amount_ttc, vat_amount, paid_amount, status, is_credit_note, verified, subscription_id, recurring_expense_id, supplier:suppliers(name)").eq("company_id", companyId).or(`status.in.(a_payer,partiellement_payee,brouillon),invoice_date.gte.${since}`), "factures"),
    all<any>(db.from("subscriptions").select("*").eq("company_id", companyId).eq("status", "actif"), "abonnements"),
    all<any>(db.from("recurring_expenses").select("*").eq("company_id", companyId).eq("is_active", true), "charges"),
    all<any>(db.from("employees").select("*").eq("company_id", companyId).eq("is_active", true), "personnel"),
    all<any>(db.from("payroll_forecasts").select("*").eq("company_id", companyId).gte("period_month", addDays(today, -62)), "paie"),
    all<any>(db.from("social_contributions").select("*").eq("company_id", companyId).gte("period_month", addDays(today, -400)), "cotisations"),
    all<any>(db.from("loan_installments").select("*, loan:loans(label, category_id, is_active)").eq("company_id", companyId).lte("due_date", horizonEnd).in("status", ["previsionnel", "confirme", "en_attente", "en_retard"]), "échéances de prêt"),
    all<any>(db.from("vat_periods").select("*").eq("company_id", companyId).gte("period_end", addDays(today, -400)), "TVA"),
    all<any>(db.from("tax_deadlines").select("*").eq("company_id", companyId).in("status", ["previsionnel", "confirme", "en_attente", "en_retard"]), "impôts"),
    all<any>(db.from("investments").select("*").eq("company_id", companyId).in("status", ["previsionnel", "confirme", "en_attente", "en_retard"]), "investissements"),
    all<any>(db.from("revenue_targets").select("month, target_ttc, target_ht").eq("company_id", companyId), "objectifs"),
    all<any>(db.from("revenue_daily").select("date, amount_ttc, amount_ht, cb_amount, cash_amount, meal_voucher_amount, other_amount").eq("company_id", companyId).gte("date", addDays(today, -62)), "CA"),
  ]);
  return {
    today,
    horizonEnd,
    settings,
    categoryIds: Object.fromEntries(categories.map((c) => [c.name, c.id])),
    invoices: invoices.map((i) => ({ ...i, supplier_name: i.supplier?.name ?? null })),
    subscriptions,
    recurring,
    employees,
    payroll,
    social,
    installments: installments.filter((i) => i.loan?.is_active !== false).map((i) => ({ ...i, loan_label: i.loan?.label, category_id: i.loan?.category_id })),
    vatPeriods,
    taxes,
    investments,
    revenueTargets,
    revenueDays,
  };
}

function differs(a: any, b: GeneratedEvent): boolean {
  return (
    a.label !== b.label || a.planned_date !== b.planned_date || Number(a.planned_amount) !== b.planned_amount || a.direction !== b.direction ||
    a.category_id !== b.category_id || a.supplier_id !== b.supplier_id || a.reliability !== b.reliability || a.status !== b.status ||
    Number(a.vat_amount ?? 0) !== Number(b.vat_amount ?? 0) || JSON.stringify(a.metadata ?? {}) !== JSON.stringify(b.metadata ?? {})
  );
}

/**
 * Régénère les mouvements issus des sources (idempotent).
 * Ne touche jamais : les saisies manuelles, les mouvements verrouillés (modifiés à la main),
 * les mouvements payés / encaissés / annulés, ni ceux rapprochés d'une opération bancaire.
 */
export async function regenerateEvents(db: Db, companyId: string, settings: CompanySettings, today = todayParis()) {
  const input = await loadGeneratorInput(db, companyId, settings, today);
  const desired = generateAllEvents(input);
  const existing = await all<any>(
    db.from("financial_events").select("id, source_key, source_type, label, planned_date, planned_amount, direction, category_id, supplier_id, reliability, status, vat_amount, metadata, is_locked, bank_transaction_id").eq("company_id", companyId).neq("source_type", "manuel").not("source_key", "is", null),
    "mouvements",
  );
  const byKey = new Map(existing.map((e) => [e.source_key as string, e]));
  const protectedRow = (e: any) => e.is_locked || e.bank_transaction_id || ["paye", "encaisse", "annule"].includes(e.status);

  const upserts: Record<string, unknown>[] = [];
  for (const d of desired) {
    const e = byKey.get(d.source_key);
    if (e && (protectedRow(e) || !differs(e, d))) continue;
    upserts.push({ company_id: companyId, ...d });
  }
  const desiredKeys = new Set(desired.map((d) => d.source_key));
  const deletions = existing
    .filter((e) => !desiredKeys.has(e.source_key) && !protectedRow(e))
    .filter((e) => !AUTO_SOURCES.has(e.source_type) || e.planned_date >= today || e.planned_date < addDays(today, -60))
    .map((e) => e.id as string);

  for (let i = 0; i < upserts.length; i += 500) {
    const { error } = await db.from("financial_events").upsert(upserts.slice(i, i + 500), { onConflict: "company_id,source_key" });
    if (error) throw new Error(`Écriture des prévisions : ${error.message}`);
  }
  for (let i = 0; i < deletions.length; i += 200) {
    const { error } = await db.from("financial_events").delete().in("id", deletions.slice(i, i + 200));
    if (error) throw new Error(`Nettoyage des prévisions : ${error.message}`);
  }
  return { generated: desired.length, written: upserts.length, deleted: deletions.length };
}
