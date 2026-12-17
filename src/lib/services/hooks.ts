import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { computeExpectedPaymentDate, type PaymentTerm } from "../finance/payment-terms";
import { buildAmortizationSchedule } from "../finance/loans";
import { fingerprint } from "../finance/bank-import";
import { toCents, toEuros } from "../money";
import type { CompanySettings } from "../settings";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Db = SupabaseClient<any, any, any>;

/** Règles métier appliquées avant l'écriture d'une ligne (calculs dérivés, cohérence). */
export async function beforeSave(
  db: Db,
  table: string,
  values: Record<string, any>,
  ctx: { companyId: string; userId: string; settings: CompanySettings; isNew: boolean; existing?: Record<string, any> | null },
): Promise<Record<string, any>> {
  const v = { ...values };
  switch (table) {
    case "supplier_invoices": {
      const { data: supplier } = v.supplier_id
        ? await db.from("suppliers").select("payment_term, payment_delay_days, debit_day, payment_method, category_id").eq("id", v.supplier_id).eq("company_id", ctx.companyId).single()
        : { data: null };
      const term = (v.payment_term ?? supplier?.payment_term ?? "j30") as PaymentTerm;
      const custom = v.payment_delay_days ?? supplier?.payment_delay_days ?? null;
      v.expected_payment_date = computeExpectedPaymentDate({
        invoiceDate: v.invoice_date,
        dueDate: v.due_date,
        term,
        customDays: custom,
        debitDay: supplier?.payment_method === "prelevement" ? supplier?.debit_day : null,
      });
      if (!v.category_id && supplier?.category_id) v.category_id = supplier.category_id;
      if (ctx.isNew) {
        v.created_by = ctx.userId;
        v.source = v.source ?? "manuel";
      }
      const current = ctx.existing?.status;
      if (current !== "annulee" && current !== "payee" && current !== "partiellement_payee") {
        v.status = v.verified === false ? "brouillon" : "a_payer";
      }
      break;
    }
    case "revenue_daily": {
      const ttc = toCents(v.cb_amount) + toCents(v.cash_amount) + toCents(v.meal_voucher_amount) + toCents(v.other_amount);
      if (ttc <= 0) throw new Error("Saisissez au moins un montant encaissé (CB, espèces, titres-restaurant ou autre).");
      const vat = v.vat_amount !== null && v.vat_amount !== undefined ? toCents(v.vat_amount) : ttc - Math.round((ttc * 100) / (100 + ctx.settings.average_sales_vat_rate));
      v.amount_ttc = toEuros(ttc);
      v.vat_amount = toEuros(vat);
      v.amount_ht = toEuros(ttc - vat);
      break;
    }
    case "revenue_targets": {
      const ttc = toCents(v.target_ttc);
      v.target_ht = toEuros(Math.round((ttc * 100) / (100 + ctx.settings.average_sales_vat_rate)));
      break;
    }
    case "categories": {
      if (v.parent_id) {
        const { data: parent } = await db.from("categories").select("family, direction").eq("id", v.parent_id).eq("company_id", ctx.companyId).single();
        if (parent) {
          v.family = parent.family;
          v.direction = parent.direction;
        }
      }
      break;
    }
    case "bank_transactions": {
      if (ctx.isNew) {
        v.source = "manuel";
        v.dedup_hash = fingerprint(`${v.bank_account_id}|manuel|${v.operation_date}|${v.amount}|${v.label}|${Date.now()}|${Math.random()}`);
      }
      if (v.amount === 0) throw new Error("Le montant ne peut pas être nul.");
      break;
    }
    case "financial_events": {
      if (ctx.isNew) {
        v.source_type = "manuel";
        v.created_by = ctx.userId;
        v.metadata = {};
      } else if (ctx.existing && ctx.existing.source_type !== "manuel") {
        // Modification d'un mouvement généré : on verrouille pour que la régénération ne l'écrase pas.
        v.is_locked = true;
        delete v.label;
        delete v.direction;
      }
      if ((v.status === "paye" || v.status === "encaisse") && !v.actual_date) v.actual_date = v.planned_date ?? ctx.existing?.planned_date;
      if ((v.status === "paye" || v.status === "encaisse") && (v.actual_amount === null || v.actual_amount === undefined)) v.actual_amount = v.planned_amount ?? ctx.existing?.planned_amount;
      break;
    }
    case "budgets": {
      if (v.month === "" || v.month === undefined) v.month = null;
      break;
    }
    case "vat_periods": {
      if (v.period_end < v.period_start) throw new Error("La fin de période doit être postérieure au début.");
      break;
    }
  }
  return v;
}

/** Recalcule le tableau d'amortissement d'un prêt en conservant les échéances déjà payées. */
export async function rebuildLoanSchedule(db: Db, companyId: string, loanId: string) {
  const { data: loan, error } = await db.from("loans").select("*").eq("id", loanId).eq("company_id", companyId).single();
  if (error || !loan) throw new Error("Emprunt introuvable.");
  if (loan.schedule_source === "importe") return;
  const rows = buildAmortizationSchedule({
    principal: Number(loan.principal),
    annualRate: Number(loan.annual_rate),
    durationMonths: loan.duration_months,
    deferralMonths: loan.deferral_months,
    firstInstallmentDate: loan.first_installment_date,
    debitDay: loan.debit_day,
    insuranceMonthly: Number(loan.insurance_monthly),
    monthlyPaymentOverride: loan.monthly_payment ? Number(loan.monthly_payment) : null,
  });
  const { data: existing } = await db.from("loan_installments").select("installment_number, status").eq("loan_id", loanId);
  const settled = new Set((existing ?? []).filter((r: any) => ["paye", "annule"].includes(r.status)).map((r: any) => r.installment_number));
  await db.from("loan_installments").delete().eq("loan_id", loanId).not("status", "in", "(paye,annule)");
  const inserts = rows
    .filter((r) => !settled.has(r.number))
    .map((r) => ({
      company_id: companyId,
      loan_id: loanId,
      installment_number: r.number,
      due_date: r.dueDate,
      principal_amount: toEuros(r.principal),
      interest_amount: toEuros(r.interest),
      insurance_amount: toEuros(r.insurance),
      total_amount: toEuros(r.total),
      remaining_principal: toEuros(r.remaining),
      is_demo: loan.is_demo,
    }));
  if (inserts.length) {
    const { error: insErr } = await db.from("loan_installments").insert(inserts);
    if (insErr) throw new Error(`Tableau d'amortissement : ${insErr.message}`);
  }
}
