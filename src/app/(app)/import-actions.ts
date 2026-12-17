"use server";

import Papa from "papaparse";
import { revalidatePath } from "next/cache";
import { requireWriter } from "@/lib/context";
import { IMPORT_KINDS, type ImportKind } from "@/lib/import-kinds";
import { parseBankRows, withDedupHashes } from "@/lib/finance/bank-import";
import { parseAmount, toCents, toEuros } from "@/lib/money";
import { parseFrenchDate } from "@/lib/dates";
import { computeExpectedPaymentDate } from "@/lib/finance/payment-terms";
import { regenerateEvents } from "@/lib/services/events";
import { refreshAlerts } from "@/lib/services/alerts";

const MAX_ROWS = 10000;
const MAX_BYTES = 4 * 1024 * 1024; // limite des requêtes serveur sur Vercel (4,5 Mo)

type Records = Record<string, unknown>[];

function decode(buf: ArrayBuffer): string {
  const utf8 = new TextDecoder("utf-8").decode(buf);
  return utf8.includes("\ufffd") ? new TextDecoder("windows-1252").decode(buf) : utf8.replace(/^\ufeff/, "");
}

/** Lit un CSV (y compris les exports bancaires avec lignes d'en-tête avant le tableau) ou un fichier Excel. */
export async function parseSpreadsheet(form: FormData): Promise<{ ok: true; headers: string[]; records: Records; fileName: string } | { ok: false; error: string }> {
  try {
    await requireWriter();
    const file = form.get("file");
    if (!(file instanceof File)) throw new Error("Aucun fichier reçu.");
    if (file.size > MAX_BYTES) throw new Error("Fichier trop volumineux (4 Mo maximum ; découpez le fichier par période).");
    const name = file.name.toLowerCase();
    const buf = await file.arrayBuffer();
    if (name.endsWith(".xlsx") || name.endsWith(".xlsm")) {
      const ExcelJS = (await import("exceljs")).default;
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(buf);
      const ws = wb.worksheets[0];
      if (!ws) throw new Error("Classeur vide.");
      const rows: unknown[][] = [];
      ws.eachRow({ includeEmpty: false }, (row) => {
        const vals = (row.values as unknown[]).slice(1).map((v) => {
          if (v && typeof v === "object" && "result" in (v as object)) return (v as { result: unknown }).result;
          if (v && typeof v === "object" && "text" in (v as object)) return (v as { text: unknown }).text;
          if (v && typeof v === "object" && "richText" in (v as object)) return ((v as { richText: { text: string }[] }).richText).map((r) => r.text).join("");
          return v;
        });
        rows.push(vals);
      });
      return { ok: true, fileName: file.name, ...toRecords(rows) };
    }
    if (name.endsWith(".xls")) throw new Error("Ancien format Excel (.xls) : enregistrez le fichier en .xlsx ou .csv.");
    const text = decode(buf);
    const parsed = Papa.parse<string[]>(text.trim(), { skipEmptyLines: true, delimiter: "" });
    return { ok: true, fileName: file.name, ...toRecords(parsed.data) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

function toRecords(rows: unknown[][]): { headers: string[]; records: Records } {
  // L'en-tête est la première ligne « large » contenant du texte (ignore les lignes d'introduction des relevés).
  const width = Math.max(...rows.slice(0, 50).map((r) => r.filter((c) => c !== null && c !== undefined && String(c).trim() !== "").length));
  const headerIdx = rows.findIndex((r) => r.filter((c) => c !== null && c !== undefined && String(c).trim() !== "").length >= Math.min(width, 3) && r.some((c) => typeof c === "string" && /[a-zA-Zé]/.test(c)));
  if (headerIdx < 0) throw new Error("Impossible de trouver la ligne d'en-tête du tableau.");
  const headers = rows[headerIdx].map((h, i) => (h === null || h === undefined || String(h).trim() === "" ? `Colonne ${i + 1}` : String(h).trim()));
  const records = rows.slice(headerIdx + 1, headerIdx + 1 + MAX_ROWS).map((r) => Object.fromEntries(headers.map((h, i) => [h, r[i] instanceof Date ? r[i] : r[i] ?? ""])));
  return { headers, records };
}

export interface ImportOptions { bankAccountId?: string; loanId?: string; closingBalance?: number | null; fileName?: string }
export interface ImportReport { ok: boolean; error?: string; total: number; imported: number; duplicates: number; errors: { line: number; message: string }[] }

export async function importData(kind: ImportKind, mapping: Record<string, string>, records: Records, opts: ImportOptions): Promise<ImportReport> {
  const report: ImportReport = { ok: false, total: records.length, imported: 0, duplicates: 0, errors: [] };
  try {
    if (!IMPORT_KINDS[kind]) throw new Error("Type d'import inconnu.");
    if (records.length > MAX_ROWS) throw new Error(`Maximum ${MAX_ROWS} lignes par import.`);
    for (const f of IMPORT_KINDS[kind].fields) if (f.required && !mapping[f.key]) throw new Error(`Associez la colonne « ${f.label} ».`);
    const ctx = await requireWriter();
    const db = ctx.supabase;
    const cid = ctx.company.id;
    const typeMap = { bank: "bancaire_csv", invoices: "factures_csv", revenue: "chiffre_affaires", loan_schedule: "echeancier_pret" } as const;
    const { data: imp, error: impErr } = await db.from("imports").insert({ company_id: cid, import_type: (opts.fileName ?? "").toLowerCase().endsWith(".xlsx") && kind !== "revenue" && kind !== "loan_schedule" ? (kind === "bank" ? "bancaire_excel" : "factures_excel") : typeMap[kind], file_name: opts.fileName ?? null, rows_total: records.length, created_by: ctx.userId }).select("id").single();
    if (impErr) throw new Error(impErr.message);

    if (kind === "bank") {
      if (!opts.bankAccountId) throw new Error("Choisissez le compte bancaire.");
      const { data: acc } = await db.from("bank_accounts").select("id").eq("id", opts.bankAccountId).eq("company_id", cid).single();
      if (!acc) throw new Error("Compte bancaire introuvable.");
      const parsed = parseBankRows(records, { date: mapping.date, valueDate: mapping.valueDate, label: mapping.label, amount: mapping.amount, debit: mapping.debit, credit: mapping.credit, reference: mapping.reference, balance: mapping.balance });
      report.errors.push(...parsed.errors);
      const rows = withDedupHashes(acc.id, parsed.rows);
      const { data: existing } = await db.from("bank_transactions").select("dedup_hash").eq("bank_account_id", acc.id).in("dedup_hash", rows.map((r) => r.dedupHash).slice(0, 5000));
      const known = new Set((existing ?? []).map((e) => e.dedup_hash));
      const fresh = rows.filter((r) => !known.has(r.dedupHash));
      report.duplicates = rows.length - fresh.length;
      for (let i = 0; i < fresh.length; i += 500) {
        const { error, count } = await db.from("bank_transactions").upsert(fresh.slice(i, i + 500).map((r) => ({
          company_id: cid, bank_account_id: acc.id, operation_date: r.operationDate, value_date: r.valueDate, label: r.label.slice(0, 300), amount: r.amount,
          source: (opts.fileName ?? "").toLowerCase().endsWith(".xlsx") ? "excel" : "csv", dedup_hash: r.dedupHash, import_id: imp.id,
        })), { onConflict: "bank_account_id,dedup_hash", ignoreDuplicates: true, count: "exact" });
        if (error) throw new Error(error.message);
        report.imported += count ?? 0;
      }
      if (opts.closingBalance !== null && opts.closingBalance !== undefined && Number.isFinite(opts.closingBalance)) {
        await db.from("bank_accounts").update({ reported_balance: opts.closingBalance, reported_balance_at: new Date().toISOString() }).eq("id", acc.id);
      }
    }

    if (kind === "invoices") {
      const [{ data: suppliers }, { data: cats }] = await Promise.all([
        db.from("suppliers").select("id, name, payment_term, payment_delay_days, debit_day, payment_method, category_id").eq("company_id", cid),
        db.from("categories").select("id, name").eq("company_id", cid),
      ]);
      const supByName = new Map((suppliers ?? []).map((s) => [s.name.toLowerCase().trim(), s]));
      const catByName = new Map((cats ?? []).map((c) => [c.name.toLowerCase().trim(), c.id]));
      for (let i = 0; i < records.length; i++) {
        const r = records[i];
        const line = i + 2;
        const supName = String(r[mapping.supplier] ?? "").trim();
        const date = parseFrenchDate(r[mapping.invoice_date] as string);
        const ttc = parseAmount(r[mapping.amount_ttc] as string);
        if (!supName || !date || ttc === null) { if (supName || date || ttc !== null) report.errors.push({ line, message: "Fournisseur, date ou montant TTC manquant" }); continue; }
        let sup = supByName.get(supName.toLowerCase());
        if (!sup) {
          const { data: created, error } = await db.from("suppliers").insert({ company_id: cid, name: supName }).select("id, name, payment_term, payment_delay_days, debit_day, payment_method, category_id").single();
          if (error) { report.errors.push({ line, message: `Fournisseur : ${error.message}` }); continue; }
          sup = created;
          supByName.set(supName.toLowerCase(), created);
        }
        const isCredit = ttc < 0;
        const ttcC = Math.abs(toCents(ttc));
        const vatRaw = mapping.vat_amount ? parseAmount(r[mapping.vat_amount] as string) : null;
        const htRaw = mapping.amount_ht ? parseAmount(r[mapping.amount_ht] as string) : null;
        const vatC = vatRaw !== null ? Math.abs(toCents(vatRaw)) : htRaw !== null ? ttcC - Math.abs(toCents(htRaw)) : 0;
        const due = mapping.due_date ? parseFrenchDate(r[mapping.due_date] as string) : null;
        const num = mapping.invoice_number ? String(r[mapping.invoice_number] ?? "").trim() || null : null;
        const { error } = await db.from("supplier_invoices").insert({
          company_id: cid, supplier_id: sup!.id, category_id: mapping.category ? catByName.get(String(r[mapping.category] ?? "").toLowerCase().trim()) ?? sup!.category_id : sup!.category_id,
          invoice_number: num, invoice_date: date, due_date: due && due >= date ? due : null,
          expected_payment_date: computeExpectedPaymentDate({ invoiceDate: date, dueDate: due && due >= date ? due : null, term: sup!.payment_term, customDays: sup!.payment_delay_days, debitDay: sup!.payment_method === "prelevement" ? sup!.debit_day : null }),
          amount_ht: toEuros(ttcC - vatC), vat_amount: toEuros(vatC), amount_ttc: toEuros(ttcC), is_credit_note: isCredit,
          status: "a_payer", verified: true, source: (opts.fileName ?? "").toLowerCase().endsWith(".xlsx") ? "excel" : "csv", import_id: imp.id, created_by: ctx.userId,
        });
        if (error) {
          if (/duplicate|unique/i.test(error.message)) report.duplicates++;
          else report.errors.push({ line, message: error.message });
        } else report.imported++;
      }
    }

    if (kind === "revenue") {
      const rows: Record<string, unknown>[] = [];
      records.forEach((r, i) => {
        const date = parseFrenchDate(r[mapping.date] as string);
        if (!date) { if (Object.values(r).some((v) => String(v ?? "").trim())) report.errors.push({ line: i + 2, message: "Date invalide" }); return; }
        const n = (k: string) => (mapping[k] ? Math.max(0, toCents(parseAmount(r[mapping[k]] as string) ?? 0)) : 0);
        let cb = n("cb"), cash = n("cash"), mv = n("meal_voucher"), other = n("other");
        const total = n("total_ttc");
        if (cb + cash + mv + other === 0 && total > 0) other = total;
        const ttc = cb + cash + mv + other;
        if (ttc === 0) return;
        const vat = mapping.vat ? n("vat") : ttc - Math.round((ttc * 100) / (100 + ctx.settings.average_sales_vat_rate));
        rows.push({ company_id: cid, date, cb_amount: toEuros(cb), cash_amount: toEuros(cash), meal_voucher_amount: toEuros(mv), other_amount: toEuros(other), amount_ttc: toEuros(ttc), vat_amount: toEuros(vat), amount_ht: toEuros(ttc - vat), covers: mapping.covers ? Number(r[mapping.covers]) || null : null, source: (opts.fileName ?? "").toLowerCase().endsWith(".xlsx") ? "excel" : "csv" });
        cb = cash = mv = other = 0;
      });
      for (let i = 0; i < rows.length; i += 500) {
        const { error } = await db.from("revenue_daily").upsert(rows.slice(i, i + 500), { onConflict: "company_id,date" });
        if (error) throw new Error(error.message);
      }
      report.imported = rows.length;
    }

    if (kind === "loan_schedule") {
      if (!opts.loanId) throw new Error("Choisissez l'emprunt.");
      const { data: loan } = await db.from("loans").select("id, is_demo").eq("id", opts.loanId).eq("company_id", cid).single();
      if (!loan) throw new Error("Emprunt introuvable.");
      const { data: paid } = await db.from("loan_installments").select("installment_number").eq("loan_id", loan.id).in("status", ["paye", "annule"]);
      const paidNums = new Set((paid ?? []).map((p) => p.installment_number));
      const rows: Record<string, unknown>[] = [];
      records.forEach((r, i) => {
        const due = parseFrenchDate(r[mapping.due_date] as string);
        const p = parseAmount(r[mapping.principal] as string);
        const it = parseAmount(r[mapping.interest] as string);
        if (!due || p === null || it === null) { if (Object.values(r).some((v) => String(v ?? "").trim())) report.errors.push({ line: i + 2, message: "Date, capital ou intérêts manquants" }); return; }
        const ins = mapping.insurance ? parseAmount(r[mapping.insurance] as string) ?? 0 : 0;
        const num = mapping.number ? Number(String(r[mapping.number]).replace(/\D/g, "")) || rows.length + 1 : rows.length + 1;
        if (paidNums.has(num)) return;
        rows.push({ company_id: cid, loan_id: loan.id, installment_number: num, due_date: due, principal_amount: Math.abs(p), interest_amount: Math.abs(it), insurance_amount: Math.abs(ins), total_amount: toEuros(Math.abs(toCents(p)) + Math.abs(toCents(it)) + Math.abs(toCents(ins))), remaining_principal: mapping.remaining ? Math.abs(parseAmount(r[mapping.remaining] as string) ?? 0) : 0, is_demo: loan.is_demo });
      });
      if (!mapping.remaining) {
        // Capital restant dû recalculé à partir du total amorti.
        const { data: l } = await db.from("loans").select("principal").eq("id", loan.id).single();
        let remaining = toCents(Number(l?.principal ?? 0));
        for (const r of rows.sort((a, b) => Number(a.installment_number) - Number(b.installment_number))) {
          remaining -= toCents(Number(r.principal_amount));
          r.remaining_principal = toEuros(Math.max(0, remaining));
        }
      }
      await db.from("loan_installments").delete().eq("loan_id", loan.id).not("status", "in", "(paye,annule)");
      const { error } = await db.from("loan_installments").insert(rows);
      if (error) throw new Error(error.message);
      await db.from("loans").update({ schedule_source: "importe" }).eq("id", loan.id);
      report.imported = rows.length;
    }

    await db.from("imports").update({ status: "termine", rows_imported: report.imported, rows_duplicates: report.duplicates, rows_errors: report.errors.length, errors: report.errors.slice(0, 200) }).eq("id", imp.id);
    await regenerateEvents(db, cid, ctx.settings);
    await refreshAlerts(db, cid).catch(() => undefined);
    revalidatePath("/", "layout");
    report.ok = true;
    return report;
  } catch (e) {
    return { ...report, ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
