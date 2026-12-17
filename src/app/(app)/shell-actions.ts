"use server";
/* eslint-disable @typescript-eslint/no-explicit-any */

import { redirect } from "next/navigation";
import { getContext } from "@/lib/context";
import { createClient } from "@/lib/supabase/server";
import { formatEUR } from "@/lib/money";
import { formatDate } from "@/lib/dates";

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/connexion");
}

/** Recherche globale (fournisseurs, factures, opérations, mouvements, salariés, emprunts, abonnements). */
export async function globalSearch(query: string): Promise<{ type: string; label: string; detail: string; href: string }[]> {
  const q = query.trim().replace(/[%_,()]/g, " ").slice(0, 60);
  if (q.length < 2) return [];
  const ctx = await getContext();
  const db = ctx.supabase;
  const cid = ctx.company.id;
  const like = `%${q}%`;
  const [sup, inv, tx, ev, emp, loans, subs] = await Promise.all([
    db.from("suppliers").select("id, name, email").eq("company_id", cid).ilike("name", like).limit(5),
    db.from("supplier_invoices").select("id, invoice_number, invoice_date, amount_ttc, supplier:suppliers(name)").eq("company_id", cid).ilike("invoice_number", like).limit(5),
    db.from("bank_transactions").select("id, label, operation_date, amount").eq("company_id", cid).ilike("label", like).order("operation_date", { ascending: false }).limit(6),
    db.from("financial_events").select("id, label, planned_date, planned_amount").eq("company_id", cid).ilike("label", like).in("status", ["previsionnel", "confirme", "en_attente", "en_retard"]).order("planned_date").limit(5),
    db.from("employees").select("id, first_name, last_name, job_title").eq("company_id", cid).or(`first_name.ilike.${like},last_name.ilike.${like}`).limit(4),
    db.from("loans").select("id, label, lender").eq("company_id", cid).or(`label.ilike.${like},lender.ilike.${like}`).limit(3),
    db.from("subscriptions").select("id, name, amount_ttc").eq("company_id", cid).ilike("name", like).limit(4),
  ]);
  type R = { type: string; label: string; detail: string; href: string };
  const out: R[] = [];
  (sup.data ?? []).forEach((s) => out.push({ type: "Fournisseur", label: s.name, detail: s.email ?? "", href: `/fournisseurs/${s.id}` }));
  (inv.data ?? []).forEach((i: any) => out.push({ type: "Facture", label: `${i.supplier?.name ?? ""} n° ${i.invoice_number}`, detail: `${formatDate(i.invoice_date)} · ${formatEUR(i.amount_ttc)}`, href: `/factures?facture=${i.id}` }));
  (tx.data ?? []).forEach((t) => out.push({ type: "Banque", label: t.label, detail: `${formatDate(t.operation_date)} · ${formatEUR(t.amount)}`, href: `/tresorerie/operations?q=${encodeURIComponent(t.label)}` }));
  (ev.data ?? []).forEach((e) => out.push({ type: "Prévu", label: e.label, detail: `${formatDate(e.planned_date)} · ${formatEUR(e.planned_amount)}`, href: `/previsions/mouvements?q=${encodeURIComponent(e.label)}` }));
  (emp.data ?? []).forEach((e) => out.push({ type: "Salarié", label: `${e.first_name} ${e.last_name}`, detail: e.job_title ?? "", href: `/personnel` }));
  (loans.data ?? []).forEach((l) => out.push({ type: "Emprunt", label: l.label, detail: l.lender, href: `/emprunts/${l.id}` }));
  (subs.data ?? []).forEach((s) => out.push({ type: "Abonnement", label: s.name, detail: formatEUR(s.amount_ttc), href: `/abonnements` }));
  return out;
}
