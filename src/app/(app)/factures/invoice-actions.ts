"use server";

import { revalidatePath } from "next/cache";
import { getContext, requireWriter } from "@/lib/context";
import { extractInvoice, extractionAvailable, type InvoiceExtraction } from "@/lib/integrations/invoice-extraction";
import { isValidISODate } from "@/lib/dates";
import { toCents, toEuros } from "@/lib/money";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ALLOWED = ["application/pdf", "image/jpeg", "image/png", "image/webp", "image/heic"];
const BUCKET = "cash-invoices";

export interface UploadResult {
  ok: boolean;
  error?: string;
  path?: string;
  extracted?: InvoiceExtraction | null;
  extractionNote?: string;
  draft?: Record<string, unknown>;
}

/**
 * Analyse une pièce déjà déposée par le navigateur dans le stockage privé (dossier de l'établissement).
 * Le dépôt direct évite la limite de taille des requêtes serveur. Retourne une pré-saisie, jamais enregistrée sans validation.
 */
export async function analyzeInvoiceFile(path: string): Promise<UploadResult> {
  try {
    const ctx = await requireWriter();
    if (!path.startsWith(`${ctx.company.id}/`) || path.includes("..")) return { ok: false, error: "Pièce invalide." };
    const { data: blob, error } = await ctx.supabase.storage.from(BUCKET).download(path);
    if (error || !blob) return { ok: false, error: "Pièce introuvable dans le stockage." };
    if (blob.size > 10 * 1024 * 1024) return { ok: false, error: "Fichier trop volumineux (10 Mo maximum)." };
    const ext = path.split(".").pop()?.toLowerCase() ?? "";
    const byExt: Record<string, string> = { pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", heic: "image/heic" };
    const type = byExt[ext] ?? blob.type;
    if (!ALLOWED.includes(type)) return { ok: false, error: "Format accepté : PDF, JPG, PNG, WEBP ou HEIC." };
    const bytes = Buffer.from(await blob.arrayBuffer());

    const result = await extractInvoice(bytes, type);
    const draft: Record<string, unknown> = { verified: false };
    let extracted: InvoiceExtraction | null = null;
    if (result.ok) {
      extracted = result.data;
      const x = result.data;
      if (x.invoice_number) draft.invoice_number = x.invoice_number;
      if (x.invoice_date && isValidISODate(x.invoice_date)) draft.invoice_date = x.invoice_date;
      if (x.due_date && isValidISODate(x.due_date)) draft.due_date = x.due_date;
      const ht = x.amount_ht !== null ? toCents(x.amount_ht) : null;
      const vat = x.vat_amount !== null ? toCents(x.vat_amount) : null;
      const ttc = x.amount_ttc !== null ? toCents(x.amount_ttc) : null;
      // On ne complète que ce qui est cohérent ; jamais de TVA ajoutée à un TTC.
      if (ttc !== null) draft.amount_ttc = toEuros(ttc);
      if (ht !== null) draft.amount_ht = toEuros(ht);
      if (vat !== null) draft.vat_amount = toEuros(vat);
      else if (ht !== null && ttc !== null) draft.vat_amount = toEuros(ttc - ht);
      if (ht === null && ttc !== null && vat !== null) draft.amount_ht = toEuros(ttc - vat);
      draft.is_credit_note = x.is_credit_note;
      if (x.supplier_name) {
        const { data: suppliers } = await ctx.supabase.from("suppliers").select("id, name").eq("company_id", ctx.company.id);
        const needle = x.supplier_name.toLowerCase().replace(/[^a-z0-9]/g, "");
        const match = (suppliers ?? []).find((s) => {
          const n = s.name.toLowerCase().replace(/[^a-z0-9]/g, "");
          return n && needle && (n.includes(needle) || needle.includes(n));
        });
        if (match) draft.supplier_id = match.id;
      }
      const notes: string[] = [];
      if (x.already_paid_mention) notes.push("La facture porte une mention « payée/acquittée » : à confirmer par un paiement ou un rapprochement bancaire.");
      if (x.payment_terms_text) notes.push(`Conditions lues : ${x.payment_terms_text}`);
      if (notes.length) draft.notes = notes.join("\n");
    }
    return { ok: true, path, extracted, extractionNote: result.ok ? undefined : result.reason, draft };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur inattendue." };
  }
}

/** Rattache la pièce (et la lecture brute) à la facture une fois validée par l'utilisateur. */
export async function attachInvoiceFile(invoiceId: string, path: string, extracted: InvoiceExtraction | null): Promise<{ ok: boolean; error?: string }> {
  const ctx = await requireWriter();
  if (!UUID.test(invoiceId) || !path.startsWith(`${ctx.company.id}/`)) return { ok: false, error: "Pièce invalide." };
  const { error } = await ctx.supabase
    .from("supplier_invoices")
    .update({ file_path: path, ocr_data: extracted, source: extracted ? "ocr" : "manuel" })
    .eq("id", invoiceId)
    .eq("company_id", ctx.company.id);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/factures");
  return { ok: true };
}

/** Lien temporaire (5 min) vers la pièce, après contrôle d'accès. */
export async function getInvoiceFileUrl(invoiceId: string): Promise<{ ok: boolean; url?: string; error?: string }> {
  if (!UUID.test(invoiceId)) return { ok: false, error: "Facture invalide." };
  const ctx = await getContext();
  const { data } = await ctx.supabase.from("supplier_invoices").select("file_path").eq("id", invoiceId).eq("company_id", ctx.company.id).single();
  if (!data?.file_path) return { ok: false, error: "Aucune pièce jointe." };
  const { data: signed, error } = await ctx.supabase.storage.from(BUCKET).createSignedUrl(data.file_path, 300);
  if (error || !signed) return { ok: false, error: "Lien indisponible." };
  return { ok: true, url: signed.signedUrl };
}

export async function invoiceExtractionEnabled() {
  return extractionAvailable();
}
