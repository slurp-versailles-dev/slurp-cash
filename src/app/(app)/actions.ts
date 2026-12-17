"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { after } from "next/server";
import { COMPANY_COOKIE, getContext, requireAdmin, requireWriter } from "@/lib/context";
import { RESOURCES } from "@/lib/resources";
import { validateResource, ValidationError } from "@/lib/validation";
import { beforeSave, rebuildLoanSchedule } from "@/lib/services/hooks";
import { regenerateEvents } from "@/lib/services/events";
import { refreshAlerts } from "@/lib/services/alerts";
import { companySettingsSchema } from "@/lib/settings";
import { isValidISODate, todayParis } from "@/lib/dates";
import { toCents, toEuros } from "@/lib/money";

export type ActionResult<T = unknown> = { ok: true; data?: T; message?: string } | { ok: false; error: string; fieldErrors?: Record<string, string> };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function fail(e: unknown): ActionResult<never> {
  if (e instanceof ValidationError) return { ok: false, error: e.message, fieldErrors: e.fieldErrors };
  const msg = e instanceof Error ? e.message : String(e);
  if (/duplicate key|unique/i.test(msg)) return { ok: false, error: "Cet élément existe déjà (doublon détecté)." };
  if (/row-level security|permission denied/i.test(msg)) return { ok: false, error: "Vous n'avez pas les droits pour cette action." };
  if (/violates foreign key.*restrict|still referenced/i.test(msg)) return { ok: false, error: "Suppression impossible : des éléments y sont encore rattachés (ex. factures d'un fournisseur)." };
  return { ok: false, error: msg };
}

/** Recalcule prévisions puis alertes. Les prévisions sont recalculées immédiatement ; les alertes juste après la réponse. */
async function refreshAll() {
  const ctx = await getContext();
  await regenerateEvents(ctx.supabase, ctx.company.id, ctx.settings);
  after(async () => {
    try {
      await refreshAlerts(ctx.supabase, ctx.company.id);
    } catch (e) {
      console.error("Rafraîchissement des alertes", e);
    }
  });
  revalidatePath("/", "layout");
}

export async function saveRecord(resource: string, id: string | null, input: Record<string, unknown>): Promise<ActionResult<{ id: string }>> {
  try {
    const def = RESOURCES[resource];
    if (!def) throw new Error("Ressource inconnue.");
    if (id && !UUID.test(id)) throw new Error("Identifiant invalide.");
    const ctx = await requireWriter();
    const db = ctx.supabase;
    let existing: Record<string, unknown> | null = null;
    if (id) {
      const { data } = await db.from(def.table).select("*").eq("id", id).eq("company_id", ctx.company.id).single();
      if (!data) throw new Error("Élément introuvable.");
      existing = data;
    }
    const isGeneratedEvent = resource === "financial_events" && existing && existing.source_type !== "manuel";
    const values = validateResource(def, input, Boolean(isGeneratedEvent));
    const prepared = await beforeSave(db, def.table, values, { companyId: ctx.company.id, userId: ctx.userId, settings: ctx.settings, isNew: !id, existing });
    let savedId = id;
    if (id) {
      const { error } = await db.from(def.table).update(prepared).eq("id", id).eq("company_id", ctx.company.id);
      if (error) throw new Error(error.message);
    } else {
      const { data, error } = await db.from(def.table).insert({ ...prepared, company_id: ctx.company.id }).select("id").single();
      if (error) throw new Error(error.message);
      savedId = data.id;
    }
    if (def.table === "loans" && savedId) await rebuildLoanSchedule(db, ctx.company.id, savedId);
    await refreshAll();
    return { ok: true, data: { id: savedId! }, message: `${def.singular.charAt(0).toUpperCase() + def.singular.slice(1)} enregistré${def.feminine ? "e" : ""}.` };
  } catch (e) {
    return fail(e);
  }
}

export async function deleteRecord(resource: string, id: string): Promise<ActionResult> {
  try {
    const def = RESOURCES[resource] ?? (resource === "supplier_invoice_payments" ? { table: "supplier_invoice_payments" } : null);
    if (!def || !UUID.test(id)) throw new Error("Suppression invalide.");
    const ctx = await requireWriter();
    const db = ctx.supabase;
    if (def.table === "financial_events") {
      const { data } = await db.from("financial_events").select("source_type").eq("id", id).eq("company_id", ctx.company.id).single();
      if (data && data.source_type !== "manuel") {
        // Un mouvement généré n'est pas supprimé mais annulé (et verrouillé), pour rester traçable.
        const { error } = await db.from("financial_events").update({ status: "annule", is_locked: true }).eq("id", id).eq("company_id", ctx.company.id);
        if (error) throw new Error(error.message);
        await refreshAll();
        return { ok: true, message: "Mouvement annulé." };
      }
    }
    const { error } = await db.from(def.table).delete().eq("id", id).eq("company_id", ctx.company.id);
    if (error) throw new Error(error.message);
    await refreshAll();
    return { ok: true, message: "Supprimé." };
  } catch (e) {
    return fail(e);
  }
}

export async function setEventStatus(id: string, status: string, actualDate?: string | null, actualAmount?: number | null): Promise<ActionResult> {
  try {
    if (!UUID.test(id)) throw new Error("Identifiant invalide.");
    if (!["previsionnel", "confirme", "en_attente", "paye", "encaisse", "annule", "en_retard"].includes(status)) throw new Error("Statut invalide.");
    const ctx = await requireWriter();
    const { data: ev } = await ctx.supabase.from("financial_events").select("*").eq("id", id).eq("company_id", ctx.company.id).single();
    if (!ev) throw new Error("Mouvement introuvable.");
    if (ev.source_type === "facture" && (status === "paye")) {
      throw new Error("Pour une facture, enregistrez le paiement depuis la facture ou rapprochez-la d'une opération bancaire.");
    }
    const patch: Record<string, unknown> = { status, is_locked: ev.source_type !== "manuel" ? true : ev.is_locked };
    if (status === "paye" || status === "encaisse") {
      patch.actual_date = actualDate && isValidISODate(actualDate) ? actualDate : todayParis();
      patch.actual_amount = actualAmount ?? ev.planned_amount;
    }
    const { error } = await ctx.supabase.from("financial_events").update(patch).eq("id", id);
    if (error) throw new Error(error.message);
    if (ev.source_type === "emprunt" && ev.source_id && (status === "paye" || status === "annule")) {
      await ctx.supabase.from("loan_installments").update({ status, paid_date: status === "paye" ? patch.actual_date : null }).eq("id", ev.source_id);
    }
    await refreshAll();
    return { ok: true, message: "Statut mis à jour." };
  } catch (e) {
    return fail(e);
  }
}

/** Paiement d'une facture confirmé par l'utilisateur (jamais automatique). */
export async function recordInvoicePayment(invoiceId: string, input: { payment_date: string; amount: number; method?: string | null; bank_transaction_id?: string | null; notes?: string | null }): Promise<ActionResult> {
  try {
    if (!UUID.test(invoiceId)) throw new Error("Facture invalide.");
    if (!isValidISODate(input.payment_date)) throw new Error("Date de paiement invalide.");
    const amount = toEuros(toCents(input.amount));
    if (!(amount > 0)) throw new Error("Montant invalide.");
    const ctx = await requireWriter();
    const { error } = await ctx.supabase.from("supplier_invoice_payments").insert({
      company_id: ctx.company.id,
      invoice_id: invoiceId,
      payment_date: input.payment_date,
      amount,
      method: input.method || null,
      bank_transaction_id: input.bank_transaction_id || null,
      notes: input.notes || null,
      confirmed_by: ctx.userId,
    });
    if (error) throw new Error(error.message);
    await refreshAll();
    return { ok: true, message: "Paiement enregistré." };
  } catch (e) {
    return fail(e);
  }
}

/** Rapprochement confirmé : opération bancaire ↔ mouvement prévu (et facture le cas échéant). */
export async function reconcile(eventId: string, transactionId: string): Promise<ActionResult> {
  try {
    if (!UUID.test(eventId) || !UUID.test(transactionId)) throw new Error("Rapprochement invalide.");
    const ctx = await requireWriter();
    const db = ctx.supabase;
    const [{ data: ev }, { data: tx }] = await Promise.all([
      db.from("financial_events").select("*").eq("id", eventId).eq("company_id", ctx.company.id).single(),
      db.from("bank_transactions").select("*").eq("id", transactionId).eq("company_id", ctx.company.id).single(),
    ]);
    if (!ev || !tx) throw new Error("Élément introuvable.");
    if ((ev.direction === "in") !== Number(tx.amount) > 0) throw new Error("Sens incompatible (encaissement / décaissement).");
    const { count } = await db.from("financial_events").select("id", { count: "exact", head: true }).eq("bank_transaction_id", transactionId);
    if (count) throw new Error("Cette opération bancaire est déjà rapprochée.");
    const amount = Math.abs(Number(tx.amount));
    const { error } = await db.from("financial_events").update({
      bank_transaction_id: transactionId,
      status: ev.direction === "in" ? "encaisse" : "paye",
      actual_date: tx.operation_date,
      actual_amount: amount,
      is_locked: ev.source_type !== "manuel",
    }).eq("id", eventId);
    if (error) throw new Error(error.message);
    if (ev.source_type === "facture" && ev.source_id && ev.direction === "out") {
      const { data: inv } = await db.from("supplier_invoices").select("amount_ttc, paid_amount").eq("id", ev.source_id).single();
      const remaining = inv ? toEuros(toCents(inv.amount_ttc) - toCents(inv.paid_amount)) : amount;
      const pay = Math.min(amount, remaining);
      if (pay > 0) {
        const { error: pErr } = await db.from("supplier_invoice_payments").insert({ company_id: ctx.company.id, invoice_id: ev.source_id, payment_date: tx.operation_date, amount: pay, bank_transaction_id: transactionId, confirmed_by: ctx.userId, notes: "Rapprochement bancaire" });
        if (pErr) throw new Error(pErr.message);
      }
    }
    if (ev.source_type === "emprunt" && ev.source_id) {
      await db.from("loan_installments").update({ status: "paye", paid_date: tx.operation_date }).eq("id", ev.source_id);
    }
    if (!tx.category_id && ev.category_id) await db.from("bank_transactions").update({ category_id: ev.category_id, supplier_id: tx.supplier_id ?? ev.supplier_id }).eq("id", transactionId);
    await refreshAll();
    return { ok: true, message: "Rapprochement confirmé." };
  } catch (e) {
    return fail(e);
  }
}

export async function unreconcile(eventId: string): Promise<ActionResult> {
  try {
    const ctx = await requireWriter();
    const db = ctx.supabase;
    const { data: ev } = await db.from("financial_events").select("*").eq("id", eventId).eq("company_id", ctx.company.id).single();
    if (!ev?.bank_transaction_id) throw new Error("Ce mouvement n'est pas rapproché.");
    if (ev.source_type === "facture" && ev.source_id) {
      await db.from("supplier_invoice_payments").delete().eq("invoice_id", ev.source_id).eq("bank_transaction_id", ev.bank_transaction_id);
    }
    const { error } = await db.from("financial_events").update({ bank_transaction_id: null, status: "confirme", actual_date: null, actual_amount: null, is_locked: false }).eq("id", eventId);
    if (error) throw new Error(error.message);
    if (ev.source_type === "emprunt" && ev.source_id) await db.from("loan_installments").update({ status: "previsionnel", paid_date: null }).eq("id", ev.source_id);
    await refreshAll();
    return { ok: true, message: "Rapprochement annulé." };
  } catch (e) {
    return fail(e);
  }
}

/** Saisie rapide (< 20 s) : dépense, encaissement ou échéance. */
export async function quickEntry(input: { kind: "depense" | "encaissement" | "echeance"; label: string; amount: number; date: string; category_id?: string | null; supplier_id?: string | null; already_settled?: boolean; reliability?: "confirme" | "estime" }): Promise<ActionResult> {
  try {
    const ctx = await requireWriter();
    const amount = toEuros(toCents(input.amount));
    if (!(amount > 0)) throw new Error("Saisissez un montant positif.");
    if (!isValidISODate(input.date)) throw new Error("Date invalide.");
    const label = (input.label || "").trim().slice(0, 300);
    if (!label) throw new Error("Libellé obligatoire.");
    const direction = input.kind === "encaissement" ? "in" : "out";
    const settled = Boolean(input.already_settled);
    const { error } = await ctx.supabase.from("financial_events").insert({
      company_id: ctx.company.id,
      label,
      direction,
      planned_date: input.date,
      planned_amount: amount,
      category_id: input.category_id && UUID.test(input.category_id) ? input.category_id : null,
      supplier_id: input.supplier_id && UUID.test(input.supplier_id) ? input.supplier_id : null,
      status: settled ? (direction === "in" ? "encaisse" : "paye") : input.reliability === "estime" ? "previsionnel" : "confirme",
      reliability: input.reliability ?? "confirme",
      actual_date: settled ? input.date : null,
      actual_amount: settled ? amount : null,
      source_type: "manuel",
      created_by: ctx.userId,
    });
    if (error) throw new Error(error.message);
    await refreshAll();
    return { ok: true, message: settled ? "Opération enregistrée dans l'historique." : "Mouvement ajouté aux prévisions." };
  } catch (e) {
    return fail(e);
  }
}

export async function setActiveCompany(companyId: string): Promise<ActionResult> {
  const ctx = await getContext();
  if (!ctx.companies.some((c) => c.id === companyId)) return { ok: false, error: "Établissement inaccessible." };
  (await cookies()).set(COMPANY_COOKIE, companyId, { httpOnly: true, sameSite: "lax", secure: true, path: "/", maxAge: 60 * 60 * 24 * 365 });
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function updateSettings(patch: Record<string, unknown>): Promise<ActionResult> {
  try {
    const ctx = await requireAdmin();
    const merged = companySettingsSchema.parse({ ...ctx.settings, ...patch });
    const { error } = await ctx.supabase.from("companies").update({ settings: merged }).eq("id", ctx.company.id);
    if (error) throw new Error(error.message);
    await regenerateEvents(ctx.supabase, ctx.company.id, merged);
    after(() => refreshAlerts(ctx.supabase, ctx.company.id).catch(console.error));
    revalidatePath("/", "layout");
    return { ok: true, message: "Paramètres enregistrés." };
  } catch (e) {
    if (e && typeof e === "object" && "issues" in e) return { ok: false, error: "Paramètres invalides : vérifiez les valeurs saisies." };
    return fail(e);
  }
}

export async function updateCompany(input: { name: string; city?: string | null; siren?: string | null; fiscal_year_start_month?: number }): Promise<ActionResult> {
  try {
    const ctx = await requireAdmin();
    const name = (input.name ?? "").trim();
    if (!name) throw new Error("Nom obligatoire.");
    const siren = input.siren?.replace(/\s/g, "") || null;
    if (siren && !/^\d{9}$/.test(siren)) throw new Error("Le SIREN doit comporter 9 chiffres.");
    const fy = Number(input.fiscal_year_start_month ?? 1);
    if (!(fy >= 1 && fy <= 12)) throw new Error("Mois de début d'exercice invalide.");
    const { error } = await ctx.supabase.from("companies").update({ name, city: input.city || null, siren, fiscal_year_start_month: fy }).eq("id", ctx.company.id);
    if (error) throw new Error(error.message);
    revalidatePath("/", "layout");
    return { ok: true, message: "Établissement mis à jour." };
  } catch (e) {
    return fail(e);
  }
}

export async function updateAlertRule(id: string, patch: { threshold?: number | null; days_ahead?: number; priority?: string; is_enabled?: boolean; email_enabled?: boolean }): Promise<ActionResult> {
  try {
    const ctx = await requireWriter();
    const clean: Record<string, unknown> = {};
    if (patch.threshold !== undefined) clean.threshold = patch.threshold === null ? null : Number(patch.threshold);
    if (patch.days_ahead !== undefined) clean.days_ahead = Math.max(0, Math.min(365, Math.round(Number(patch.days_ahead))));
    if (patch.priority !== undefined) {
      if (!["critique", "haute", "moyenne", "basse"].includes(patch.priority)) throw new Error("Priorité invalide.");
      clean.priority = patch.priority;
    }
    if (patch.is_enabled !== undefined) clean.is_enabled = Boolean(patch.is_enabled);
    if (patch.email_enabled !== undefined) clean.email_enabled = Boolean(patch.email_enabled);
    const { error } = await ctx.supabase.from("alert_rules").update(clean).eq("id", id).eq("company_id", ctx.company.id);
    if (error) throw new Error(error.message);
    await refreshAlerts(ctx.supabase, ctx.company.id);
    revalidatePath("/", "layout");
    return { ok: true, message: "Règle mise à jour." };
  } catch (e) {
    return fail(e);
  }
}

export async function setAlertStatus(id: string, status: "lue" | "resolue" | "ignoree" | "active"): Promise<ActionResult> {
  try {
    const ctx = await requireWriter();
    if (!["lue", "resolue", "ignoree", "active"].includes(status)) throw new Error("Statut invalide.");
    const { error } = await ctx.supabase.from("alerts").update({ status, resolved_at: status === "resolue" ? new Date().toISOString() : null }).eq("id", id).eq("company_id", ctx.company.id);
    if (error) throw new Error(error.message);
    revalidatePath("/", "layout");
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

export async function recomputeNow(): Promise<ActionResult> {
  try {
    const ctx = await requireWriter();
    const r = await regenerateEvents(ctx.supabase, ctx.company.id, ctx.settings);
    await refreshAlerts(ctx.supabase, ctx.company.id);
    revalidatePath("/", "layout");
    return { ok: true, message: `Prévisions recalculées (${r.generated} mouvements).` };
  } catch (e) {
    return fail(e);
  }
}

export async function saveForecastSnapshot(scenarioId: string | null): Promise<ActionResult> {
  try {
    const ctx = await requireWriter();
    const { archiveForecast } = await import("@/lib/services/snapshot");
    await archiveForecast(ctx.supabase, ctx.company.id, scenarioId, ctx.userId);
    revalidatePath("/previsions");
    return { ok: true, message: "Prévision archivée : vous pourrez la comparer au réalisé." };
  } catch (e) {
    return fail(e);
  }
}
