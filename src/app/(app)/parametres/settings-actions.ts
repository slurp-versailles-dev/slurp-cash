"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin, requireWriter } from "@/lib/context";
import { createServiceClient } from "@/lib/supabase/server";
import { fetchBankAccounts, pennylaneConfigured, syncPennylane, testConnection } from "@/lib/integrations/pennylane";
import { regenerateEvents } from "@/lib/services/events";
import { refreshAlerts } from "@/lib/services/alerts";
import { rebuildLoanSchedule } from "@/lib/services/hooks";
import { addDays, addMonths, isValidISODate, startOfMonth, todayParis, isoWeekday } from "@/lib/dates";
import { toCents, toEuros } from "@/lib/money";

type Result = { ok: true; message?: string; data?: unknown } | { ok: false; error: string };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const err = (e: unknown): Result => ({ ok: false, error: e instanceof Error ? e.message : String(e) });

async function recompute(ctx: Awaited<ReturnType<typeof requireWriter>>) {
  await regenerateEvents(ctx.supabase, ctx.company.id, ctx.settings);
  await refreshAlerts(ctx.supabase, ctx.company.id);
  revalidatePath("/", "layout");
}

/* ---------------- Pennylane ---------------- */

export async function pennylaneTest(): Promise<Result> {
  try {
    await requireAdmin();
    if (!pennylaneConfigured()) return { ok: false, error: "Aucun jeton configuré. Ajoutez PENNYLANE_API_TOKEN dans les variables d'environnement sécurisées de Vercel." };
    const r = await testConnection();
    if (!r.ok) return { ok: false, error: r.error };
    const accounts = await fetchBankAccounts();
    return { ok: true, message: `Connexion réussie${r.company ? ` (société « ${r.company} »)` : ""} : ${accounts.length} compte(s) bancaire(s) trouvé(s).`, data: accounts.map((a) => ({ id: a.id, name: a.name, balance: a.balance })) };
  } catch (e) {
    return err(e);
  }
}

export async function pennylaneConfigure(input: { linked: boolean; auto_sync: boolean; sync_from: string; account_map: Record<string, string>; accounts?: { id: number; name: string; balance: string | null }[] }): Promise<Result> {
  try {
    const ctx = await requireAdmin();
    if (!isValidISODate(input.sync_from)) throw new Error("Date de début invalide.");
    const { data: locals } = await ctx.supabase.from("bank_accounts").select("id").eq("company_id", ctx.company.id);
    const allowed = new Set((locals ?? []).map((a) => a.id));
    const map: Record<string, string> = {};
    for (const [k, v] of Object.entries(input.account_map ?? {})) {
      if (!/^\d+$/.test(k)) continue;
      if (v === "ignore" || allowed.has(v)) map[k] = v;
    }
    if (input.linked) {
      // Un même jeton Pennylane ne doit alimenter qu'un seul établissement.
      const svc = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY ? createServiceClient() : null;
      if (svc) {
        const { data: others } = await svc.from("integration_connections").select("company_id, settings").eq("provider", "pennylane").neq("company_id", ctx.company.id);
        if ((others ?? []).some((o) => (o.settings as { linked?: boolean })?.linked)) throw new Error("Pennylane est déjà activé pour un autre établissement.");
      }
    }
    const { data: current } = await ctx.supabase.from("integration_connections").select("settings").eq("company_id", ctx.company.id).eq("provider", "pennylane").single();
    const settings = { ...((current?.settings as object) ?? {}), linked: input.linked, sync_from: input.sync_from, account_map: map, ...(input.accounts ? { accounts: input.accounts } : {}) };
    const { error } = await ctx.supabase.from("integration_connections").update({ settings, auto_sync: input.auto_sync, status: input.linked ? "actif" : "desactive" }).eq("company_id", ctx.company.id).eq("provider", "pennylane");
    if (error) throw new Error(error.message);
    revalidatePath("/parametres");
    return { ok: true, message: "Configuration Pennylane enregistrée." };
  } catch (e) {
    return err(e);
  }
}

export async function pennylaneSyncNow(): Promise<Result> {
  try {
    const ctx = await requireAdmin();
    if (!pennylaneConfigured()) throw new Error("Aucun jeton Pennylane configuré.");
    const { summary, errors } = await syncPennylane(ctx.supabase, ctx.company.id, { trigger: "manuel", userId: ctx.userId });
    await recompute(ctx);
    const s = Object.values(summary).reduce((a, c) => ({ created: a.created + c.created, updated: a.updated + c.updated }), { created: 0, updated: 0 });
    if (errors.length) return { ok: false, error: `Synchronisation partielle : ${errors.join(" · ")}` };
    return { ok: true, message: `Synchronisation terminée : ${s.created} élément(s) créé(s), ${s.updated} mis à jour.` };
  } catch (e) {
    return err(e);
  }
}

/* ---------------- Utilisateurs ---------------- */

export async function inviteMember(email: string, role: "admin" | "dirigeant" | "consultation"): Promise<Result> {
  try {
    const ctx = await requireAdmin();
    const clean = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) throw new Error("Adresse e-mail invalide.");
    if (!["admin", "dirigeant", "consultation"].includes(role)) throw new Error("Rôle invalide.");
    if (!process.env.SUPABASE_SERVICE_ROLE_KEY && !process.env.SUPABASE_SECRET_KEY) throw new Error("L'invitation nécessite la clé serveur Supabase (SUPABASE_SECRET_KEY) dans les variables d'environnement.");
    const admin = createServiceClient();
    const site = process.env.NEXT_PUBLIC_SITE_URL ?? "";
    // Utilisateur existant ? Sinon, invitation par e-mail (lien de création de mot de passe).
    let userId: string | null = null;
    const { data: existing } = await admin.from("profiles").select("id").ilike("email", clean).maybeSingle();
    if (existing) userId = existing.id;
    else {
      const { data, error } = await admin.auth.admin.inviteUserByEmail(clean, { redirectTo: site ? `${site}/auth/callback?type=invite` : undefined });
      if (error) throw new Error(`Invitation impossible : ${error.message}`);
      userId = data.user?.id ?? null;
    }
    if (!userId) throw new Error("Utilisateur introuvable.");
    const { error } = await ctx.supabase.from("company_members").upsert({ company_id: ctx.company.id, user_id: userId, role }, { onConflict: "company_id,user_id" });
    if (error) throw new Error(error.message);
    revalidatePath("/parametres");
    return { ok: true, message: existing ? "Accès ajouté." : "Invitation envoyée par e-mail." };
  } catch (e) {
    return err(e);
  }
}

export async function updateMemberRole(userId: string, role: "admin" | "dirigeant" | "consultation"): Promise<Result> {
  try {
    const ctx = await requireAdmin();
    if (!UUID.test(userId) || !["admin", "dirigeant", "consultation"].includes(role)) throw new Error("Données invalides.");
    if (userId === ctx.userId && role !== "admin") {
      const { count } = await ctx.supabase.from("company_members").select("user_id", { count: "exact", head: true }).eq("company_id", ctx.company.id).eq("role", "admin");
      if ((count ?? 0) <= 1) throw new Error("Vous êtes le seul administrateur : nommez d'abord un autre administrateur.");
    }
    const { error } = await ctx.supabase.from("company_members").update({ role }).eq("company_id", ctx.company.id).eq("user_id", userId);
    if (error) throw new Error(error.message);
    revalidatePath("/", "layout");
    return { ok: true, message: "Rôle mis à jour." };
  } catch (e) {
    return err(e);
  }
}

export async function removeMember(userId: string): Promise<Result> {
  try {
    const ctx = await requireAdmin();
    if (!UUID.test(userId)) throw new Error("Utilisateur invalide.");
    if (userId === ctx.userId) throw new Error("Vous ne pouvez pas retirer votre propre accès.");
    const { error } = await ctx.supabase.from("company_members").delete().eq("company_id", ctx.company.id).eq("user_id", userId);
    if (error) throw new Error(error.message);
    revalidatePath("/parametres");
    return { ok: true, message: "Accès retiré." };
  } catch (e) {
    return err(e);
  }
}

/* ---------------- Données de démonstration ---------------- */

const DEMO_TABLES = ["financial_events", "supplier_product_prices", "payroll_forecasts", "social_contributions", "loan_installments", "investments", "loans", "supplier_invoices", "bank_transactions", "revenue_daily", "revenue_targets", "budgets", "vat_periods", "tax_deadlines", "recurring_expenses", "subscriptions", "employees", "suppliers", "bank_accounts"];

export async function loadDemoData(): Promise<Result> {
  try {
    const ctx = await requireAdmin();
    const db = ctx.supabase;
    const cid = ctx.company.id;
    const { count } = await db.from("suppliers").select("id", { count: "exact", head: true }).eq("company_id", cid).eq("is_demo", true);
    if ((count ?? 0) > 0) throw new Error("Les données de démonstration sont déjà chargées.");
    const today = todayParis();
    const base = { company_id: cid, is_demo: true };
    const { data: cats } = await db.from("categories").select("id, name").eq("company_id", cid);
    const cat = (n: string) => (cats ?? []).find((c) => c.name.toLowerCase().startsWith(n.toLowerCase()))?.id ?? null;
    const ins = async (table: string, rows: Record<string, unknown>[]) => {
      const { data, error } = await db.from(table).insert(rows.map((r) => ({ ...base, ...r }))).select("id");
      if (error) throw new Error(`${table} : ${error.message}`);
      return (data ?? []).map((d) => d.id as string);
    };
    const [account] = await ins("bank_accounts", [{ name: "[DÉMO] Compte courant", bank_name: "Banque de démonstration", balance_mode: "calcule", initial_balance: 18500, initial_balance_date: addDays(today, -60) }]);
    const supNames = [["[DÉMO] Primeur du marché", "j30_fdm", "Matières premières"], ["[DÉMO] Torréfacteur", "j30", "Café"], ["[DÉMO] Crèmerie", "j15", "Produits laitiers"], ["[DÉMO] Cave nature", "j45", "Vins"]] as const;
    const supIds = await ins("suppliers", supNames.map(([name, term, c]) => ({ name, payment_term: term, category_id: cat(c) })));
    // Factures : passées payées (rapprochées par paiement), récentes à payer.
    const invoices: Record<string, unknown>[] = [];
    supIds.forEach((sid, k) => {
      for (let m = 0; m < 3; m++) {
        const date = addDays(today, -10 - m * 20 - k * 3);
        const ttc = [620, 380, 290, 1450][k] * (1 + m * 0.05);
        const rate = k === 3 ? 20 : 5.5;
        const ttcC = toCents(ttc), htC = Math.round((ttcC * 100) / (100 + rate));
        invoices.push({ supplier_id: sid, invoice_number: `DEMO-${k}${m}`, invoice_date: date, amount_ttc: toEuros(ttcC), amount_ht: toEuros(htC), vat_amount: toEuros(ttcC - htC), verified: true, status: "a_payer", source: "manuel", expected_payment_date: addDays(date, [30, 30, 15, 45][k]) });
      }
    });
    await ins("supplier_invoices", invoices);
    await ins("recurring_expenses", [
      { name: "[DÉMO] Loyer", amount_ht: 3200, vat_amount: 640, amount_ttc: 3840, frequency: "mensuelle", day_of_month: 5, start_date: startOfMonth(addMonths(today, -6)), payment_method: "virement", is_fixed: true, category_id: cat("Loyer") },
      { name: "[DÉMO] Électricité", amount_ht: 750, vat_amount: 150, amount_ttc: 900, frequency: "mensuelle", day_of_month: 12, start_date: startOfMonth(addMonths(today, -6)), payment_method: "prelevement", is_fixed: false, category_id: cat("Électricité") },
      { name: "[DÉMO] Expert-comptable", amount_ht: 350, vat_amount: 70, amount_ttc: 420, frequency: "mensuelle", day_of_month: 10, start_date: startOfMonth(addMonths(today, -6)), payment_method: "prelevement", is_fixed: true, category_id: cat("Expert") },
    ]);
    await ins("subscriptions", [
      { name: "[DÉMO] Logiciel de caisse", amount_ht: 69, vat_amount: 13.8, amount_ttc: 82.8, frequency: "mensuelle", next_debit_date: addDays(today, 8), payment_method: "prelevement", is_important: true, status: "actif", category_id: cat("Logiciel") },
      { name: "[DÉMO] Musique d'ambiance", amount_ht: 25, vat_amount: 5, amount_ttc: 30, frequency: "mensuelle", next_debit_date: addDays(today, 15), payment_method: "cb", is_important: false, status: "actif" },
    ]);
    await ins("employees", [
      { first_name: "Camille", last_name: "[DÉMO] Serveuse", job_title: "Serveuse", contract_type: "CDI", hire_date: addMonths(today, -14), gross_monthly: 2100, net_monthly: 1650, employer_charges_monthly: 680, pay_day: 31, is_active: true },
      { first_name: "Hugo", last_name: "[DÉMO] Barista", job_title: "Barista", contract_type: "CDI", hire_date: addMonths(today, -8), gross_monthly: 2000, net_monthly: 1570, employer_charges_monthly: 650, pay_day: 31, is_active: true },
    ]);
    const [loanId] = await ins("loans", [{ label: "[DÉMO] Prêt travaux", lender: "Banque de démonstration", loan_type: "bancaire", principal: 60000, annual_rate: 3.9, duration_months: 60, deferral_months: 0, disbursement_date: addMonths(today, -13), first_installment_date: addMonths(today, -12), is_active: true }]);
    await rebuildLoanSchedule(db, cid, loanId);
    // Ventes des 30 derniers jours et opérations bancaires cohérentes (encaissements CB, achats).
    const sales: Record<string, unknown>[] = [];
    const txs: Record<string, unknown>[] = [];
    for (let d = 30; d >= 1; d--) {
      const date = addDays(today, -d);
      const wd = isoWeekday(date);
      const ttc = Math.round([900, 1000, 1100, 1100, 1450, 1800, 1550][wd - 1] * (0.9 + ((d * 37) % 20) / 100));
      const vatC = toCents(ttc) - Math.round((toCents(ttc) * 100) / 110.5);
      sales.push({ date, cb_amount: Math.round(ttc * 0.82), cash_amount: ttc - Math.round(ttc * 0.82), meal_voucher_amount: 0, other_amount: 0, amount_ttc: ttc, vat_amount: toEuros(vatC), amount_ht: toEuros(toCents(ttc) - vatC) });
      txs.push({ bank_account_id: account, operation_date: addDays(date, 1), label: `[DÉMO] Remise CB ${date}`, amount: toEuros(Math.round(toCents(ttc * 0.82) * 0.988)), source: "manuel", dedup_hash: `demo-cb-${date}` });
    }
    await ins("revenue_daily", sales);
    txs.push({ bank_account_id: account, operation_date: addDays(today, -25), label: "[DÉMO] Loyer", amount: -3840, source: "manuel", dedup_hash: "demo-loyer" });
    txs.push({ bank_account_id: account, operation_date: addDays(today, -18), label: "[DÉMO] Salaires", amount: -3220, source: "manuel", dedup_hash: "demo-salaires" });
    await ins("bank_transactions", txs);
    await ins("revenue_targets", Array.from({ length: 12 }, (_, k) => {
      const month = startOfMonth(addMonths(today, k));
      const ttc = 36000;
      return { month, target_ttc: ttc, target_ht: toEuros(Math.round((toCents(ttc) * 100) / 110.5)) };
    }));
    await recompute(ctx);
    return { ok: true, message: "Données de démonstration chargées. Elles sont préfixées [DÉMO] et supprimables en un clic." };
  } catch (e) {
    return err(e);
  }
}

export async function purgeDemoData(): Promise<Result> {
  try {
    const ctx = await requireAdmin();
    let total = 0;
    // Mouvements générés à partir de sources de démonstration : supprimés avec elles.
    const demoIds: string[] = [];
    for (const t of ["supplier_invoices", "recurring_expenses", "subscriptions", "employees", "loans", "loan_installments", "revenue_targets", "revenue_daily", "investments"]) {
      const { data } = await ctx.supabase.from(t).select("id").eq("company_id", ctx.company.id).eq("is_demo", true);
      demoIds.push(...(data ?? []).map((r) => r.id as string));
    }
    for (let i = 0; i < demoIds.length; i += 200) {
      const { count } = await ctx.supabase.from("financial_events").delete({ count: "exact" }).eq("company_id", ctx.company.id).in("source_id", demoIds.slice(i, i + 200));
      total += count ?? 0;
    }
    for (const t of DEMO_TABLES) {
      const { count, error } = await ctx.supabase.from(t).delete({ count: "exact" }).eq("company_id", ctx.company.id).eq("is_demo", true);
      if (error) throw new Error(`${t} : ${error.message}`);
      total += count ?? 0;
    }
    await recompute(ctx);
    return { ok: true, message: `${total} élément(s) de démonstration supprimé(s).` };
  } catch (e) {
    return err(e);
  }
}
