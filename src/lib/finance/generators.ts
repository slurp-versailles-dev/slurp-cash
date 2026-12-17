import { addDays, addMonths, monthKey, nextBusinessDay, previousBusinessDay, startOfMonth, endOfMonth, type ISODate, parseISO, toISO } from "../dates";
import { toCents, toEuros, type Cents } from "../money";
import type { CompanySettings } from "../settings";
import type { GeneratedEvent, EventStatus } from "./types";
import { actualByChannel, CHANNEL_LABELS, dailyTargetTTC, settleSale, splitByMix, type Channel, type RevenueDay, type RevenueTarget } from "./revenue";
import { computeVatBalance } from "./vat";

/**
 * Générateurs de mouvements prévisionnels.
 * Chaque source (facture, abonnement, salaire, prêt…) produit des mouvements identifiés par une
 * clé stable (source_key) : la régénération est idempotente et ne crée jamais de doublon.
 *
 * Règles anti double comptage :
 * - une facture payée (paiement confirmé ou rapprochement) ne génère plus rien ; une facture partiellement
 *   payée ne génère que le restant dû ;
 * - une échéance d'abonnement ou de charge fixe est supprimée si une facture rattachée à cet abonnement
 *   existe pour le même mois ;
 * - une cotisation saisie explicitement remplace l'estimation URSSAF du même mois ;
 * - une période de TVA saisie (réelle) remplace l'estimation de TVA de la même période ;
 * - le CA réel saisi remplace le CA prévisionnel du même jour ;
 * - les occurrences récurrentes passées ne sont pas générées : elles sont réputées passées en banque.
 */

type Freq = "hebdomadaire" | "mensuelle" | "bimestrielle" | "trimestrielle" | "semestrielle" | "annuelle";
const FREQ_MONTHS: Record<Exclude<Freq, "hebdomadaire">, number> = { mensuelle: 1, bimestrielle: 2, trimestrielle: 3, semestrielle: 6, annuelle: 12 };

export interface InvoiceSrc {
  id: string; supplier_id: string | null; category_id: string | null; invoice_number: string | null;
  invoice_date: ISODate; expected_payment_date: ISODate; amount_ttc: number; vat_amount: number; paid_amount: number;
  status: "brouillon" | "a_payer" | "partiellement_payee" | "payee" | "annulee"; is_credit_note: boolean; verified: boolean;
  subscription_id: string | null; recurring_expense_id: string | null; supplier_name?: string | null;
}
export interface SubscriptionSrc {
  id: string; name: string; category_id: string | null; supplier_id: string | null; amount_ttc: number; vat_amount: number;
  frequency: Freq; next_debit_date: ISODate; status: "actif" | "suspendu" | "resilie"; commitment_end_date?: ISODate | null;
}
export interface RecurringSrc {
  id: string; name: string; category_id: string | null; supplier_id: string | null; amount_ttc: number; vat_amount: number;
  frequency: Freq; day_of_month: number; start_date: ISODate; end_date: ISODate | null; is_fixed: boolean; is_active: boolean;
}
export interface EmployeeSrc {
  id: string; first_name: string; last_name: string; is_executive: boolean; net_monthly: number; gross_monthly: number;
  employer_charges_monthly: number; employee_contributions_monthly: number; other_monthly_costs: number; pay_day: number;
  is_active: boolean; hire_date: ISODate | null; end_date: ISODate | null;
}
export interface PayrollSrc {
  id: string; employee_id: string; period_month: ISODate; net: number; employer_charges: number; employee_contributions: number;
  bonus: number; overtime: number; expense_reimbursement: number; payment_date: ISODate | null; status: EventStatus;
}
export interface SocialSrc { id: string; organism: string; period_month: ISODate; due_date: ISODate; amount: number; status: EventStatus; is_estimate: boolean }
export interface InstallmentSrc {
  id: string; loan_id: string; installment_number: number; due_date: ISODate; principal_amount: number; interest_amount: number;
  insurance_amount: number; total_amount: number; status: EventStatus; loan_label?: string; category_id?: string | null;
}
export interface VatPeriodSrc {
  id: string; period_start: ISODate; period_end: ISODate; vat_collected: number; vat_deductible_goods: number; vat_deductible_assets: number;
  credit_carried_forward: number; due_date: ISODate; status: "estimee" | "a_declarer" | "declaree" | "payee"; data_source: string;
}
export interface TaxSrc { id: string; tax_type: string; label: string; due_date: ISODate; amount: number; status: EventStatus; is_estimate: boolean }
export interface InvestmentSrc {
  id: string; label: string; category_id: string | null; supplier_id: string | null; amount_ttc: number; vat_amount: number;
  planned_date: ISODate; status: EventStatus;
}

export interface GeneratorInput {
  today: ISODate;
  horizonEnd: ISODate;
  settings: CompanySettings;
  categoryIds: Partial<Record<string, string>>; // nom de catégorie système → id
  invoices: InvoiceSrc[];
  subscriptions: SubscriptionSrc[];
  recurring: RecurringSrc[];
  employees: EmployeeSrc[];
  payroll: PayrollSrc[];
  social: SocialSrc[];
  installments: InstallmentSrc[];
  vatPeriods: VatPeriodSrc[];
  taxes: TaxSrc[];
  investments: InvestmentSrc[];
  revenueTargets: RevenueTarget[];
  revenueDays: RevenueDay[];
}

const OPEN: EventStatus[] = ["previsionnel", "confirme", "en_attente", "en_retard"];
const cat = (input: GeneratorInput, name: string) => input.categoryIds[name] ?? null;

function* occurrences(start: ISODate, freq: Freq, from: ISODate, to: ISODate, day?: number): Generator<ISODate> {
  let d = start;
  let i = 0;
  const step = (k: number) => (freq === "hebdomadaire" ? addDays(start, 7 * k) : addMonths(start, FREQ_MONTHS[freq] * k, day));
  while (d <= to && i < 2000) {
    if (d >= from) yield d;
    i++;
    d = step(i);
  }
}

export function generateInvoiceEvents(input: GeneratorInput): GeneratedEvent[] {
  const out: GeneratedEvent[] = [];
  for (const inv of input.invoices) {
    if (inv.status === "payee" || inv.status === "annulee") continue;
    const remaining = toCents(inv.amount_ttc) - toCents(inv.paid_amount);
    if (remaining <= 0) continue;
    const who = inv.supplier_name ?? "Fournisseur";
    const num = inv.invoice_number ? ` n° ${inv.invoice_number}` : "";
    out.push({
      source_key: `facture:${inv.id}`,
      source_type: "facture",
      source_id: inv.id,
      label: inv.is_credit_note ? `Avoir ${who}${num}` : `Facture ${who}${num}`,
      direction: inv.is_credit_note ? "in" : "out",
      category_id: inv.category_id,
      supplier_id: inv.supplier_id,
      planned_date: inv.expected_payment_date,
      planned_amount: toEuros(remaining),
      vat_amount: inv.vat_amount,
      reliability: inv.status === "brouillon" || !inv.verified ? "estime" : "confirme",
      status: inv.status === "brouillon" || !inv.verified ? "en_attente" : "confirme",
      metadata: { auto: false, invoice_date: inv.invoice_date, partially_paid: toCents(inv.paid_amount) > 0 },
    });
  }
  return out;
}

function invoicedMonths(input: GeneratorInput, key: "subscription_id" | "recurring_expense_id"): Set<string> {
  const s = new Set<string>();
  for (const inv of input.invoices) {
    const id = inv[key];
    if (id && inv.status !== "annulee") s.add(`${id}:${monthKey(inv.invoice_date)}`);
  }
  return s;
}

export function generateSubscriptionEvents(input: GeneratorInput): GeneratedEvent[] {
  const out: GeneratedEvent[] = [];
  const invoiced = invoicedMonths(input, "subscription_id");
  for (const sub of input.subscriptions) {
    if (sub.status !== "actif") continue;
    for (const d of occurrences(sub.next_debit_date, sub.frequency, input.today, input.horizonEnd, Number(sub.next_debit_date.slice(8, 10)))) {
      if (invoiced.has(`${sub.id}:${monthKey(d)}`)) continue;
      const date = nextBusinessDay(d);
      out.push({
        source_key: `abonnement:${sub.id}:${d}`,
        source_type: "abonnement",
        source_id: sub.id,
        label: `Abonnement ${sub.name}`,
        direction: "out",
        category_id: sub.category_id,
        supplier_id: sub.supplier_id,
        planned_date: date,
        planned_amount: sub.amount_ttc,
        vat_amount: sub.vat_amount,
        reliability: "confirme",
        status: "confirme",
        metadata: { auto: true },
      });
    }
  }
  return out;
}

export function generateRecurringEvents(input: GeneratorInput): GeneratedEvent[] {
  const out: GeneratedEvent[] = [];
  const invoiced = invoicedMonths(input, "recurring_expense_id");
  for (const r of input.recurring) {
    if (!r.is_active) continue;
    const first = addMonths(startOfMonth(r.start_date), 0, r.day_of_month);
    const start = first < r.start_date ? addMonths(first, 1, r.day_of_month) : first;
    const to = r.end_date && r.end_date < input.horizonEnd ? r.end_date : input.horizonEnd;
    for (const d of occurrences(start, r.frequency, input.today, to, r.day_of_month)) {
      if (invoiced.has(`${r.id}:${monthKey(d)}`)) continue;
      out.push({
        source_key: `charge:${r.id}:${d}`,
        source_type: "charge_fixe",
        source_id: r.id,
        label: r.name,
        direction: "out",
        category_id: r.category_id,
        supplier_id: r.supplier_id,
        planned_date: nextBusinessDay(d),
        planned_amount: r.amount_ttc,
        vat_amount: r.vat_amount,
        reliability: r.is_fixed ? "confirme" : "estime",
        status: r.is_fixed ? "confirme" : "previsionnel",
        metadata: { auto: true, fixed: r.is_fixed },
      });
    }
  }
  return out;
}

/** Salaires nets au jour de paie et estimation URSSAF (charges patronales + cotisations salariales) le mois suivant. */
export function generatePayrollEvents(input: GeneratorInput): GeneratedEvent[] {
  const out: GeneratedEvent[] = [];
  const overrides = new Map(input.payroll.map((p) => [`${p.employee_id}:${monthKey(p.period_month)}`, p]));
  const explicitSocial = new Set(input.social.map((s) => `${s.organism}:${monthKey(s.period_month)}`));
  const urssafByMonth = new Map<string, Cents>();
  const firstMonth = addMonths(startOfMonth(input.today), -1);

  for (let month = firstMonth; month <= input.horizonEnd; month = addMonths(month, 1)) {
    const mk = monthKey(month);
    for (const e of input.employees) {
      if (!e.is_active) continue;
      if (e.hire_date && e.hire_date > endOfMonth(month)) continue;
      if (e.end_date && e.end_date < month) continue;
      const o = overrides.get(`${e.id}:${mk}`);
      if (o && (o.status === "annule")) continue;
      const net = o ? toCents(o.net) + toCents(o.bonus) + toCents(o.overtime) + toCents(o.expense_reimbursement) : toCents(e.net_monthly);
      const charges = o ? toCents(o.employer_charges) + toCents(o.employee_contributions) : toCents(e.employer_charges_monthly) + toCents(e.employee_contributions_monthly);
      urssafByMonth.set(mk, (urssafByMonth.get(mk) ?? 0) + charges);
      const payDate = o?.payment_date ?? addMonths(month, 0, e.pay_day);
      if (payDate < input.today || net <= 0) continue;
      if (o && (o.status === "paye")) continue;
      out.push({
        source_key: `salaire:${e.id}:${mk}`,
        source_type: "salaire",
        source_id: e.id,
        label: `${e.is_executive ? "Rémunération" : "Salaire net"} ${e.first_name} ${e.last_name}`,
        direction: "out",
        category_id: cat(input, e.is_executive ? "Rémunération dirigeants" : "Salaires nets"),
        supplier_id: null,
        planned_date: previousBusinessDay(payDate),
        planned_amount: toEuros(net),
        vat_amount: null,
        reliability: "confirme",
        status: "confirme",
        metadata: { auto: true, period: mk, employee_id: e.id },
      });
      const other = toCents(e.other_monthly_costs);
      if (!o && other > 0) {
        // Autres coûts mensuels (tickets-restaurant employeur, transport…) au jour de paie.
        out.push({
          source_key: `salaire_autres:${e.id}:${mk}`,
          source_type: "salaire",
          source_id: e.id,
          label: `Autres frais de personnel ${e.first_name} ${e.last_name}`,
          direction: "out",
          category_id: cat(input, "Salaires bruts"),
          supplier_id: null,
          planned_date: previousBusinessDay(payDate),
          planned_amount: toEuros(other),
          vat_amount: null,
          reliability: "estime",
          status: "previsionnel",
          metadata: { auto: true, period: mk },
        });
      }
    }
  }

  for (const [mk, amount] of urssafByMonth) {
    if (amount <= 0 || explicitSocial.has(`URSSAF:${mk}`)) continue;
    const due = addMonths(`${mk}-01`, 1, input.settings.urssaf_day);
    if (due < input.today || due > input.horizonEnd) continue;
    out.push({
      source_key: `urssaf_estimee:${mk}`,
      source_type: "cotisation",
      source_id: null,
      label: `URSSAF (estimation) — période ${mk}`,
      direction: "out",
      category_id: cat(input, "URSSAF"),
      supplier_id: null,
      planned_date: nextBusinessDay(due),
      planned_amount: toEuros(amount),
      vat_amount: null,
      reliability: "estime",
      status: "previsionnel",
      metadata: { auto: true, period: mk },
    });
  }

  for (const s of input.social) {
    if (!OPEN.includes(s.status)) continue;
    out.push({
      source_key: `cotisation:${s.id}`,
      source_type: "cotisation",
      source_id: s.id,
      label: `${s.organism} — période ${monthKey(s.period_month)}`,
      direction: "out",
      category_id: cat(input, s.organism === "URSSAF" ? "URSSAF" : s.organism === "Retraite complémentaire" ? "Retraite complémentaire" : s.organism === "Mutuelle" ? "Mutuelle" : s.organism === "Prévoyance" ? "Prévoyance" : s.organism === "Médecine du travail" ? "Médecine du travail" : "URSSAF"),
      supplier_id: null,
      planned_date: s.due_date,
      planned_amount: s.amount,
      vat_amount: null,
      reliability: s.is_estimate ? "estime" : "confirme",
      status: s.is_estimate ? "previsionnel" : "confirme",
      metadata: { auto: false, period: monthKey(s.period_month) },
    });
  }
  return out;
}

export function generateLoanEvents(input: GeneratorInput): GeneratedEvent[] {
  return input.installments
    .filter((i) => OPEN.includes(i.status) && i.due_date <= input.horizonEnd)
    .map((i) => ({
      source_key: `emprunt:${i.id}`,
      source_type: "emprunt" as const,
      source_id: i.id,
      label: `Échéance ${i.installment_number} — ${i.loan_label ?? "emprunt"}`,
      direction: "out" as const,
      category_id: i.category_id ?? cat(input, "Prêts bancaires"),
      supplier_id: null,
      planned_date: i.due_date,
      planned_amount: i.total_amount,
      vat_amount: null,
      reliability: "confirme" as const,
      status: "confirme" as const,
      metadata: { auto: true, loan_id: i.loan_id, principal: i.principal_amount, interest: i.interest_amount, insurance: i.insurance_amount },
    }));
}

export function generateTaxEvents(input: GeneratorInput): GeneratedEvent[] {
  const out: GeneratedEvent[] = [];
  for (const t of input.taxes) {
    if (!OPEN.includes(t.status) || t.amount <= 0) continue;
    out.push({
      source_key: `impot:${t.id}`,
      source_type: "impot",
      source_id: t.id,
      label: t.label,
      direction: "out",
      category_id: cat(input, t.tax_type === "CFE" ? "CFE" : t.tax_type.startsWith("IS") ? "Impôt sur les sociétés" : "Taxes diverses"),
      supplier_id: null,
      planned_date: t.due_date,
      planned_amount: t.amount,
      vat_amount: null,
      reliability: t.is_estimate ? "estime" : "confirme",
      status: t.is_estimate ? "previsionnel" : "confirme",
      metadata: { auto: false, tax_type: t.tax_type },
    });
  }
  for (const i of input.investments) {
    if (!OPEN.includes(i.status)) continue;
    out.push({
      source_key: `investissement:${i.id}`,
      source_type: "investissement",
      source_id: i.id,
      label: `Investissement : ${i.label}`,
      direction: "out",
      category_id: i.category_id,
      supplier_id: i.supplier_id,
      planned_date: i.planned_date,
      planned_amount: i.amount_ttc,
      vat_amount: i.vat_amount,
      reliability: i.status === "confirme" ? "confirme" : "estime",
      status: i.status,
      metadata: { auto: false },
    });
  }
  return out;
}

/** Encaissements attendus : CA réel déjà réalisé mais pas encore reversé + CA prévisionnel des jours à venir. */
export function generateRevenueEvents(input: GeneratorInput): GeneratedEvent[] {
  const s = input.settings;
  const targets = new Map(input.revenueTargets.map((t) => [monthKey(t.month), t]));
  const actual = new Map(input.revenueDays.map((r) => [r.date, r]));
  const buckets = new Map<string, { kind: "ca_reel" | "ca_previsionnel"; channel: Channel; date: ISODate; gross: Cents; commission: Cents; net: Cents; days: number }>();
  const add = (kind: "ca_reel" | "ca_previsionnel", line: ReturnType<typeof settleSale>[number]) => {
    if (line.settlementDate < input.today || line.settlementDate > input.horizonEnd) return;
    const key = `${kind}:${line.channel}:${line.settlementDate}`;
    const b = buckets.get(key) ?? { kind, channel: line.channel, date: line.settlementDate, gross: 0, commission: 0, net: 0, days: 0 };
    b.gross += line.grossCents;
    b.commission += line.commissionCents;
    b.net += line.netCents;
    b.days += 1;
    buckets.set(key, b);
  };
  // CA réel des 45 derniers jours dont le reversement est encore à venir (ex. titres-restaurant).
  for (const r of input.revenueDays) {
    if (r.date < addDays(input.today, -45)) continue;
    for (const line of settleSale(r.date, actualByChannel(r), s)) add("ca_reel", line);
  }
  // CA prévisionnel à partir d'aujourd'hui (sauf jours déjà saisis en réel).
  for (let d = input.today; d <= input.horizonEnd; d = addDays(d, 1)) {
    if (actual.has(d)) continue;
    const ttc = dailyTargetTTC(d, targets, s);
    if (ttc <= 0) continue;
    for (const line of settleSale(d, splitByMix(ttc, s), s)) add("ca_previsionnel", line);
  }
  const catByChannel: Record<Channel, string> = { cb: "Paiements CB", cash: "Espèces", meal_voucher: "Titres-restaurant", other: "Autres produits" };
  return [...buckets.entries()].map(([key, b]) => ({
    source_key: key,
    source_type: b.kind,
    source_id: null,
    label: `${CHANNEL_LABELS[b.channel]}${b.kind === "ca_previsionnel" ? " (CA prévisionnel)" : " (CA réalisé)"}`,
    direction: "in" as const,
    category_id: cat(input, catByChannel[b.channel]),
    supplier_id: null,
    planned_date: b.date,
    planned_amount: toEuros(b.net),
    vat_amount: null,
    reliability: b.kind === "ca_reel" ? ("confirme" as const) : ("estime" as const),
    status: b.kind === "ca_reel" ? ("confirme" as const) : ("previsionnel" as const),
    metadata: { auto: true, channel: b.channel, gross: toEuros(b.gross), commission: toEuros(b.commission), sales_days: b.days },
  }));
}

/**
 * TVA : les périodes saisies (comptabilité / Pennylane / déclaration) font foi.
 * Pour les périodes sans données réelles, une estimation est produite et clairement marquée « estimation » :
 * TVA collectée = CA réel saisi (TVA réelle) + CA prévisionnel HT × taux moyen ; TVA déductible = TVA des factures,
 * abonnements, charges et investissements de la période. Elle n'est jamais enregistrée comme TVA définitive.
 */
export function generateVatEvents(input: GeneratorInput, otherEvents: GeneratedEvent[]): GeneratedEvent[] {
  const out: GeneratedEvent[] = [];
  const s = input.settings;
  for (const p of input.vatPeriods) {
    if (p.status === "payee") continue;
    const bal = computeVatBalance({
      collected: toCents(p.vat_collected),
      deductibleGoods: toCents(p.vat_deductible_goods),
      deductibleAssets: toCents(p.vat_deductible_assets),
      creditCarriedForward: toCents(p.credit_carried_forward),
    });
    if (bal.due <= 0) continue;
    const real = p.data_source !== "estimation" && p.status !== "estimee";
    out.push({
      source_key: `tva:${p.id}`,
      source_type: "tva",
      source_id: p.id,
      label: `TVA ${real ? "à payer" : "estimée"} — ${p.period_start.slice(0, 7)}${p.period_end.slice(0, 7) !== p.period_start.slice(0, 7) ? ` à ${p.period_end.slice(0, 7)}` : ""}`,
      direction: "out",
      category_id: cat(input, "TVA à payer"),
      supplier_id: null,
      planned_date: p.due_date,
      planned_amount: toEuros(bal.due),
      vat_amount: null,
      reliability: real ? "confirme" : "estime",
      status: real ? "confirme" : "previsionnel",
      metadata: { auto: false, net: toEuros(bal.net) },
    });
  }

  if (s.vat_regime === "reel_simplifie") return out; // acomptes semestriels : saisis comme périodes manuelles
  const monthsPerPeriod = s.vat_regime === "reel_normal_trimestriel" ? 3 : 1;
  const covered = (start: ISODate, end: ISODate) => input.vatPeriods.some((p) => p.period_start <= end && p.period_end >= start);
  const targets = new Map(input.revenueTargets.map((t) => [monthKey(t.month), t]));
  const actual = new Map(input.revenueDays.map((r) => [r.date, r]));

  const deductibleOf = (start: ISODate, end: ISODate): Cents => {
    let v = 0;
    for (const inv of input.invoices) {
      if (inv.status === "annulee" || inv.invoice_date < start || inv.invoice_date > end) continue;
      v += (inv.is_credit_note ? -1 : 1) * toCents(inv.vat_amount);
    }
    for (const e of otherEvents) {
      if ((e.source_type === "abonnement" || e.source_type === "charge_fixe" || e.source_type === "investissement") && e.planned_date >= start && e.planned_date <= end) {
        v += toCents(e.vat_amount ?? 0);
      }
    }
    return v;
  };

  const firstPeriodStart = (() => {
    const m = addMonths(startOfMonth(input.today), -1);
    if (monthsPerPeriod === 1) return m;
    const month = Number(m.slice(5, 7));
    const qStart = month - ((month - 1) % 3);
    return `${m.slice(0, 4)}-${String(qStart).padStart(2, "0")}-01`;
  })();

  for (let start = firstPeriodStart; start <= input.horizonEnd; start = addMonths(start, monthsPerPeriod)) {
    const end = endOfMonth(addMonths(start, monthsPerPeriod - 1));
    const due = nextBusinessDay(addMonths(addMonths(start, monthsPerPeriod), 0, s.vat_payment_day));
    if (due < input.today || due > input.horizonEnd || covered(start, end)) continue;
    let collected = 0;
    for (let d = start; d <= end; d = addDays(d, 1)) {
      const r = actual.get(d);
      if (r) collected += toCents(r.amount_ttc) - toCents(r.amount_ht);
      else if (d >= input.today) {
        const ttc = dailyTargetTTC(d, targets, s);
        collected += ttc - Math.round((ttc * 100) / (100 + s.average_sales_vat_rate));
      }
    }
    const net = collected - deductibleOf(start, end);
    if (net <= 0) continue;
    out.push({
      source_key: `tva_estimee:${start.slice(0, 7)}`,
      source_type: "tva_estimee",
      source_id: null,
      label: `TVA estimée — ${monthsPerPeriod === 1 ? start.slice(0, 7) : `T${Math.floor((Number(start.slice(5, 7)) - 1) / 3) + 1} ${start.slice(0, 4)}`} (provision, non définitive)`,
      direction: "out",
      category_id: cat(input, "TVA à payer"),
      supplier_id: null,
      planned_date: due,
      planned_amount: toEuros(net),
      vat_amount: null,
      reliability: "estime",
      status: "previsionnel",
      metadata: { auto: true, collected: toEuros(collected), deductible: toEuros(collected - net), period_start: start, period_end: end },
    });
  }
  return out;
}

export function generateAllEvents(input: GeneratorInput): GeneratedEvent[] {
  const base = [
    ...generateInvoiceEvents(input),
    ...generateSubscriptionEvents(input),
    ...generateRecurringEvents(input),
    ...generatePayrollEvents(input),
    ...generateLoanEvents(input),
    ...generateTaxEvents(input),
    ...generateRevenueEvents(input),
  ];
  const all = [...base, ...generateVatEvents(input, base)];
  // Sécurité : clés uniques (la dernière occurrence l'emporte).
  const map = new Map<string, GeneratedEvent>();
  for (const e of all) map.set(e.source_key, e);
  return [...map.values()];
}

export { parseISO, toISO };
