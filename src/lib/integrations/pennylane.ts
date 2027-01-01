import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays, todayParis } from "../dates";
import { toCents, toEuros } from "../money";
import { fingerprint, normalizeLabel } from "../finance/bank-import";
import type { PaymentTerm } from "../finance/payment-terms";
import { computeExpectedPaymentDate } from "../finance/payment-terms";

/*
 * Intégration Pennylane — API externe v2 (documentation vérifiée : pennylane.readme.io).
 * Base : https://app.pennylane.com/api/external/v2 ; authentification « Authorization: Bearer <jeton> ».
 * Pagination par curseur (cursor, limit ≤ 100 ; réponse { items, has_more, next_cursor }).
 * Limite : 25 requêtes / 5 s par jeton ; en cas de 429 on attend « retry-after ».
 * Endpoints utilisés (lecture seule) : /me, /bank_accounts, /transactions, /suppliers, /supplier_invoices.
 * Le jeton n'est lu que côté serveur (PENNYLANE_API_TOKEN) ; il n'est jamais stocké en base ni envoyé au navigateur.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
type Db = SupabaseClient<any, any, any>;

const BASE = "https://app.pennylane.com/api/external/v2";

export function pennylaneConfigured() {
  return Boolean(process.env.PENNYLANE_API_TOKEN);
}

export class PennylaneError extends Error {
  constructor(message: string, public status?: number) {
    super(message);
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let lastCalls: number[] = [];

async function call<T>(path: string, params: Record<string, string | number | undefined> = {}, attempt = 0): Promise<T> {
  const token = process.env.PENNYLANE_API_TOKEN;
  if (!token) throw new PennylaneError("Jeton Pennylane non configuré (PENNYLANE_API_TOKEN).");
  // Limitation côté client : 25 appels / 5 secondes (marge : 20).
  const now = Date.now();
  lastCalls = lastCalls.filter((t) => now - t < 5000);
  if (lastCalls.length >= 20) await sleep(5000 - (now - lastCalls[0]) + 50);
  lastCalls.push(Date.now());

  const url = new URL(BASE + path);
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") url.searchParams.set(k, String(v));
  const headers: Record<string, string> = { Authorization: `Bearer ${token}`, Accept: "application/json" };
  if (process.env.PENNYLANE_COMPANY_ID) headers["X-Company-Id"] = process.env.PENNYLANE_COMPANY_ID;
  const res = await fetch(url, { headers, cache: "no-store", signal: AbortSignal.timeout(30_000) });
  if (res.status === 429 && attempt < 4) {
    const wait = Number(res.headers.get("retry-after") ?? "5");
    await sleep((Number.isFinite(wait) ? wait : 5) * 1000 + 200);
    return call<T>(path, params, attempt + 1);
  }
  if (res.status >= 500 && attempt < 2) {
    await sleep(1500 * (attempt + 1));
    return call<T>(path, params, attempt + 1);
  }
  if (!res.ok) {
    const msg =
      res.status === 401 ? "Jeton Pennylane refusé (401) : vérifiez ou régénérez le jeton." :
      res.status === 403 ? "Accès refusé (403) : le jeton n'a pas les droits (scopes) nécessaires." :
      `Erreur Pennylane ${res.status}`;
    throw new PennylaneError(msg, res.status);
  }
  return (await res.json()) as T;
}

async function listAll<T>(path: string, params: Record<string, string | undefined> = {}, max = 5000): Promise<T[]> {
  const out: T[] = [];
  let cursor: string | undefined;
  do {
    const page = await call<{ items: T[]; has_more: boolean; next_cursor: string | null }>(path, { ...params, limit: 100, cursor });
    out.push(...(page.items ?? []));
    cursor = page.has_more && page.next_cursor ? page.next_cursor : undefined;
  } while (cursor && out.length < max);
  return out;
}

const filter = (rules: { field: string; operator: string; value: string }[]) => JSON.stringify(rules);

export interface PennylaneBankAccount { id: number; name: string; currency: string; balance: string | null; updated_at?: string }
interface PlTransaction { id: number; label: string; date: string; amount: string; currency: string; bank_account?: { id: number } | null; archived_at?: string | null }
interface PlSupplier { id: number; name: string; supplier_due_date_delay?: number | null; supplier_due_date_rule?: "days" | "days_or_end_of_month" | null; emails?: string[]; supplier_payment_method?: string | null }
interface PlSupplierInvoice {
  id: number; invoice_number: string | null; label?: string | null; date: string; deadline: string | null; currency: string;
  amount: string; tax: string; currency_amount?: string; remaining_amount_with_tax: string | null; paid: boolean; payment_status?: string;
  supplier: { id: number } | null; archived_at?: string | null; updated_at?: string;
}

export async function testConnection(): Promise<{ ok: true; company?: string } | { ok: false; error: string }> {
  try {
    const me = await call<{ company?: { name?: string }; user?: { email?: string } }>("/me");
    return { ok: true, company: me.company?.name };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function fetchBankAccounts() {
  return listAll<PennylaneBankAccount>("/bank_accounts");
}

interface ConnSettings { linked?: boolean; account_map?: Record<string, string>; accounts?: { id: number; name: string; balance: string | null }[]; sync_from?: string }

type Counter = { created: number; updated: number; skipped: number };
const counter = (): Counter => ({ created: 0, updated: 0, skipped: 0 });

async function logStart(db: Db, companyId: string, resource: string, trigger: "manuel" | "planifie", userId?: string | null) {
  const { data } = await db.from("sync_logs").insert({ company_id: companyId, provider: "pennylane", trigger, resource, created_by: userId ?? null }).select("id").single();
  return data?.id as string | undefined;
}
async function logEnd(db: Db, id: string | undefined, c: Counter, error?: string, details: Record<string, unknown> = {}) {
  if (!id) return;
  await db.from("sync_logs").update({
    status: error ? (c.created + c.updated > 0 ? "partiel" : "erreur") : "succes",
    items_created: c.created, items_updated: c.updated, items_skipped: c.skipped, error_message: error ?? null, details, finished_at: new Date().toISOString(),
  }).eq("id", id);
}

function termFromPennylane(s: PlSupplier): { term: PaymentTerm; days: number | null } {
  const d = s.supplier_due_date_delay ?? null;
  const fdm = s.supplier_due_date_rule === "days_or_end_of_month";
  if (d === null) return { term: "comptant", days: null }; // délai non renseigné : défaut de l'application
  if (d === 0) return { term: "comptant", days: null };
  const known: Record<string, PaymentTerm> = { "7": "j7", "15": "j15", "30": fdm ? "j30_fdm" : "j30", "45": fdm ? "j45_fdm" : "j45", "60": "j60" };
  return known[String(d)] && !(fdm && ![30, 45].includes(d)) ? { term: known[String(d)], days: null } : { term: "personnalise", days: d };
}

/** Synchronisation complète d'un établissement. Idempotente : relancer ne crée pas de doublons. */
export async function syncPennylane(db: Db, companyId: string, opts: { trigger: "manuel" | "planifie"; userId?: string | null }) {
  const { data: conn } = await db.from("integration_connections").select("*").eq("company_id", companyId).eq("provider", "pennylane").single();
  const settings: ConnSettings = (conn?.settings as ConnSettings) ?? {};
  if (!settings.linked) throw new PennylaneError("Pennylane n'est pas activé pour cet établissement.");
  const since = conn?.last_success_at ? addDays(conn.last_success_at.slice(0, 10), -15) : settings.sync_from ?? addDays(todayParis(), -90);
  const summary: Record<string, Counter> = {};
  const errors: string[] = [];
  await db.from("integration_connections").update({ last_sync_at: new Date().toISOString() }).eq("company_id", companyId).eq("provider", "pennylane");

  // 1. Comptes bancaires : liste + soldes, et mise à jour du solde relevé des comptes associés.
  {
    const c = counter();
    const logId = await logStart(db, companyId, "bank_accounts", opts.trigger, opts.userId);
    try {
      const accounts = await fetchBankAccounts();
      settings.accounts = accounts.map((a) => ({ id: a.id, name: a.name, balance: a.balance }));
      for (const a of accounts) {
        const localId = settings.account_map?.[String(a.id)];
        if (!localId || localId === "ignore") { c.skipped++; continue; }
        if (a.balance !== null && a.balance !== undefined) {
          await db.from("bank_accounts").update({ reported_balance: toEuros(toCents(Number(a.balance))), reported_balance_at: new Date().toISOString(), external_source: "pennylane", external_id: String(a.id) }).eq("id", localId).eq("company_id", companyId);
          c.updated++;
        }
      }
      await logEnd(db, logId, c);
    } catch (e) {
      errors.push(`Comptes : ${(e as Error).message}`);
      await logEnd(db, logId, c, (e as Error).message);
    }
    summary.bank_accounts = c;
  }

  // 2. Opérations bancaires des comptes associés.
  {
    const c = counter();
    const logId = await logStart(db, companyId, "transactions", opts.trigger, opts.userId);
    try {
      for (const [plId, localId] of Object.entries(settings.account_map ?? {})) {
        if (!localId || localId === "ignore") continue;
        const txs = await listAll<PlTransaction>("/transactions", { filter: filter([{ field: "bank_account_id", operator: "eq", value: plId }, { field: "date", operator: "gteq", value: since }]) });
        for (const t of txs) {
          const amount = toEuros(toCents(Number(t.amount)));
          if (!amount || t.archived_at) { c.skipped++; continue; }
          const ext = String(t.id);
          const { data: existing } = await db.from("bank_transactions").select("id").eq("company_id", companyId).eq("external_id", ext).maybeSingle();
          if (existing) { c.skipped++; continue; }
          // Même opération déjà importée par CSV/Excel (même compte, date, montant, libellé proche) → on la relie au lieu de la dupliquer.
          const { data: twins } = await db.from("bank_transactions").select("id, label").eq("bank_account_id", localId).eq("operation_date", t.date).eq("amount", amount).is("external_id", null);
          const twin = (twins ?? []).find((x) => normalizeLabel(x.label).slice(0, 12) === normalizeLabel(t.label).slice(0, 12)) ?? ((twins ?? []).length === 1 ? twins![0] : null);
          if (twin) {
            await db.from("bank_transactions").update({ external_id: ext }).eq("id", twin.id);
            c.updated++;
            continue;
          }
          const { error } = await db.from("bank_transactions").insert({
            company_id: companyId, bank_account_id: localId, operation_date: t.date, label: t.label || "Opération Pennylane", amount,
            source: "pennylane", external_id: ext, dedup_hash: fingerprint(`${localId}|ext|pennylane|${ext}`),
          });
          if (error) { if (/duplicate|unique/i.test(error.message)) c.skipped++; else throw new Error(error.message); } else c.created++;
        }
      }
      await logEnd(db, logId, c, undefined, { since });
    } catch (e) {
      errors.push(`Opérations : ${(e as Error).message}`);
      await logEnd(db, logId, c, (e as Error).message);
    }
    summary.transactions = c;
  }

  // 3. Fournisseurs.
  const supplierMap = new Map<number, { id: string; term: PaymentTerm; days: number | null }>();
  {
    const c = counter();
    const logId = await logStart(db, companyId, "suppliers", opts.trigger, opts.userId);
    try {
      const list = await listAll<PlSupplier>("/suppliers");
      const { data: locals } = await db.from("suppliers").select("id, name, external_id, external_source").eq("company_id", companyId);
      for (const s of list) {
        const t = termFromPennylane(s);
        const byExt = (locals ?? []).find((l) => l.external_source === "pennylane" && l.external_id === String(s.id));
        const byName = byExt ?? (locals ?? []).find((l) => !l.external_id && l.name.trim().toLowerCase() === s.name.trim().toLowerCase());
        if (byName) {
          if (!byExt) { await db.from("suppliers").update({ external_source: "pennylane", external_id: String(s.id) }).eq("id", byName.id); c.updated++; } else c.skipped++;
          supplierMap.set(s.id, { id: byName.id, ...t });
        } else {
          const { data, error } = await db.from("suppliers").insert({ company_id: companyId, name: s.name.slice(0, 200), payment_term: t.term, payment_delay_days: t.days, email: s.emails?.[0] ?? null, external_source: "pennylane", external_id: String(s.id) }).select("id").single();
          if (error) throw new Error(error.message);
          supplierMap.set(s.id, { id: data.id, ...t });
          c.created++;
        }
      }
      await logEnd(db, logId, c);
    } catch (e) {
      errors.push(`Fournisseurs : ${(e as Error).message}`);
      await logEnd(db, logId, c, (e as Error).message);
    }
    summary.suppliers = c;
  }

  // 4. Factures fournisseurs. Le statut « payé » de Pennylane provient de son rapprochement bancaire :
  //    il est repris sous forme de paiement explicitement libellé, jamais déduit d'un simple import.
  {
    const c = counter();
    const logId = await logStart(db, companyId, "supplier_invoices", opts.trigger, opts.userId);
    try {
      const invSince = addDays(since, -120);
      const list = await listAll<PlSupplierInvoice>("/supplier_invoices", { filter: filter([{ field: "date", operator: "gteq", value: invSince }]) });
      for (const inv of list) {
        if (inv.currency && inv.currency !== "EUR") { c.skipped++; continue; }
        const ttcC = toCents(Number(inv.amount));
        const vatC = toCents(Number(inv.tax ?? 0));
        const isCredit = ttcC < 0;
        const ttc = toEuros(Math.abs(ttcC)), vat = toEuros(Math.abs(vatC)), ht = toEuros(Math.abs(ttcC) - Math.abs(vatC));
        if (ht < 0) { c.skipped++; continue; }
        const sup = inv.supplier ? supplierMap.get(inv.supplier.id) : undefined;
        const { data: existing } = await db.from("supplier_invoices").select("id, paid_amount, status").eq("company_id", companyId).eq("source", "pennylane").eq("external_id", String(inv.id)).maybeSingle();
        if (inv.archived_at) {
          if (existing && existing.status !== "annulee") { await db.from("supplier_invoices").update({ status: "annulee" }).eq("id", existing.id); c.updated++; } else c.skipped++;
          continue;
        }
        const due = inv.deadline && inv.deadline >= inv.date ? inv.deadline : null;
        const row = {
          supplier_id: sup?.id ?? null, invoice_number: inv.invoice_number || null, invoice_date: inv.date, due_date: due,
          amount_ht: ht, vat_amount: vat, amount_ttc: ttc, is_credit_note: isCredit, verified: true,
          expected_payment_date: computeExpectedPaymentDate({ invoiceDate: inv.date, dueDate: due, term: sup?.term ?? "j30", customDays: sup?.days ?? null, debitDay: null }),
        };
        let id = existing?.id as string | undefined;
        if (existing) {
          await db.from("supplier_invoices").update(row).eq("id", existing.id);
          c.updated++;
        } else {
          const { data, error } = await db.from("supplier_invoices").insert({ ...row, company_id: companyId, source: "pennylane", external_id: String(inv.id), status: "a_payer" }).select("id").single();
          if (error) {
            if (/duplicate|unique/i.test(error.message)) { c.skipped++; continue; }
            throw new Error(error.message);
          }
          id = data.id;
          c.created++;
        }
        if (!isCredit && id && inv.remaining_amount_with_tax !== null) {
          const paidC = Math.abs(ttcC) - Math.abs(toCents(Number(inv.remaining_amount_with_tax)));
          const localPaidC = toCents(Number(existing?.paid_amount ?? 0));
          if (paidC > localPaidC) {
            await db.from("supplier_invoice_payments").insert({
              company_id: companyId, invoice_id: id, payment_date: (inv.updated_at ?? new Date().toISOString()).slice(0, 10) < inv.date ? inv.date : (inv.updated_at ?? new Date().toISOString()).slice(0, 10),
              amount: toEuros(paidC - localPaidC), notes: "Paiement constaté par rapprochement bancaire dans Pennylane",
            });
          }
        }
      }
      await logEnd(db, logId, c, undefined, { since: invSince });
    } catch (e) {
      errors.push(`Factures : ${(e as Error).message}`);
      await logEnd(db, logId, c, (e as Error).message);
    }
    summary.supplier_invoices = c;
  }

  await db.from("integration_connections").update({
    settings, status: errors.length ? "erreur" : "actif", last_error: errors.length ? errors.join(" · ").slice(0, 1000) : null,
    ...(errors.length ? {} : { last_success_at: new Date().toISOString() }),
  }).eq("company_id", companyId).eq("provider", "pennylane");
  return { summary, errors };
}
