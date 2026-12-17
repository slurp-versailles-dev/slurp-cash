import { describe, expect, it } from "vitest";
import { computeForecast, DEFAULT_SCENARIO } from "@/lib/finance/engine";
import type { FinancialEventRow } from "@/lib/finance/types";
import { generateAllEvents, type GeneratorInput } from "@/lib/finance/generators";
import { readSettings } from "@/lib/settings";
import { withDedupHashes, parseBankRows, guessMapping } from "@/lib/finance/bank-import";
import { suggestMatches } from "@/lib/finance/reconcile";
import { computeAlerts, type AlertRule } from "@/lib/finance/alerts";

const TODAY = "2026-12-17";
let n = 0;
function ev(p: Partial<FinancialEventRow>): FinancialEventRow {
  n++;
  return {
    id: `e${n}`, label: "x", direction: "out", category_id: null, supplier_id: null, planned_date: TODAY, actual_date: null,
    planned_amount: 100, actual_amount: null, vat_amount: null, status: "confirme", reliability: "confirme", source_type: "manuel",
    source_id: null, source_key: null, bank_transaction_id: null, is_locked: false, metadata: {}, ...p,
  };
}

describe("moteur de prévision", () => {
  it("solde = référence + encaissements − décaissements, par jour et aux horizons", () => {
    const f = computeForecast({
      referenceBalance: 1_000_000, today: TODAY, horizonDays: 60,
      events: [
        ev({ direction: "in", planned_amount: 500, planned_date: "2026-12-20" }),
        ev({ direction: "out", planned_amount: 2000, planned_date: "2026-12-22" }),
        ev({ direction: "out", planned_amount: 300, planned_date: "2027-01-10", reliability: "estime", status: "previsionnel" }),
      ],
    });
    expect(f.days[0].closing).toBe(1_000_000);
    expect(f.horizons[7]).toBe(1_000_000 + 50_000 - 200_000);
    expect(f.horizons[30]).toBe(1_000_000 + 50_000 - 200_000 - 30_000);
    expect(f.minBalance.amount).toBe(820_000);
  });

  it("n'ajoute jamais un mouvement payé, encaissé, annulé ou rapproché (anti double comptage)", () => {
    const f = computeForecast({
      referenceBalance: 0, today: TODAY, horizonDays: 30,
      events: [
        ev({ status: "paye", planned_amount: 999 }),
        ev({ status: "encaisse", direction: "in", planned_amount: 999 }),
        ev({ status: "annule", planned_amount: 999 }),
        ev({ status: "confirme", planned_amount: 999, bank_transaction_id: "tx1" }),
      ],
    });
    expect(f.movements).toHaveLength(0);
    expect(f.horizons[30]).toBe(0);
  });

  it("reporte les factures échues à aujourd'hui (en retard) mais sort les prélèvements automatiques passés", () => {
    const f = computeForecast({
      referenceBalance: 100_000, today: TODAY, horizonDays: 30,
      events: [
        ev({ source_type: "facture", planned_date: "2026-12-01", planned_amount: 200 }),
        ev({ source_type: "abonnement", planned_date: "2026-12-05", planned_amount: 50, metadata: { auto: true } }),
      ],
    });
    expect(f.movements).toHaveLength(1);
    expect(f.movements[0].late).toBe(true);
    expect(f.movements[0].date).toBe(TODAY);
    expect(f.toReconcile).toHaveLength(1);
    expect(f.days[0].closing).toBe(80_000);
  });

  it("distingue le certain de l'estimé : une recette estimée n'entre pas dans le solde « confirmé »", () => {
    const f = computeForecast({
      referenceBalance: 0, today: TODAY, horizonDays: 10,
      events: [ev({ direction: "in", source_type: "ca_previsionnel", reliability: "estime", status: "previsionnel", planned_amount: 1000, planned_date: "2026-12-18" })],
    });
    expect(f.days[1].closing).toBe(100_000);
    expect(f.days[1].closingConfirmedOnly).toBe(0);
  });

  it("applique le scénario prudent : baisse de CA, dépenses majorées, dépense mensuelle, retard d'encaissement", () => {
    const events = [
      ev({ direction: "in", source_type: "ca_previsionnel", reliability: "estime", status: "previsionnel", planned_amount: 1000, planned_date: "2026-12-20" }),
      ev({ direction: "out", reliability: "estime", status: "previsionnel", planned_amount: 100, planned_date: "2026-12-20" }),
      ev({ direction: "out", reliability: "confirme", planned_amount: 100, planned_date: "2026-12-20" }),
    ];
    const f = computeForecast({
      referenceBalance: 0, today: TODAY, horizonDays: 30, events,
      scenario: { kind: "prudent", revenueFactor: 0.85, extraExpensePct: 10, extraExpenseMonthly: 500, supplierDelayDays: 0, customerDelayDays: 2 },
    });
    const rev = f.movements.find((m) => m.amount > 0)!;
    expect(rev.amount).toBe(85_000);
    expect(rev.date).toBe("2026-12-22");
    expect(f.movements.find((m) => m.amount === -11_000)).toBeTruthy(); // estimé majoré de 10 %
    expect(f.movements.find((m) => m.amount === -10_000)).toBeTruthy(); // confirmé inchangé
    expect(f.movements.find((m) => m.id.startsWith("scenario-extra-2027-01"))?.amount).toBe(-50_000);
    const real = computeForecast({ referenceBalance: 0, today: TODAY, horizonDays: 30, events, scenario: DEFAULT_SCENARIO });
    expect(real.horizons[30]).toBe(100_000 - 20_000);
  });

  it("détecte la première date de solde négatif", () => {
    const f = computeForecast({ referenceBalance: 10_000, today: TODAY, horizonDays: 30, events: [ev({ planned_amount: 200, planned_date: "2026-12-24" })] });
    expect(f.firstNegativeDate).toBe("2026-12-24");
    expect(f.firstBelow(5_000)).toBe("2026-12-24");
  });
});

function baseInput(): GeneratorInput {
  return {
    today: TODAY, horizonEnd: "2027-03-31", settings: readSettings({ default_monthly_revenue_ttc: 0 }), categoryIds: {},
    invoices: [], subscriptions: [], recurring: [], employees: [], payroll: [], social: [], installments: [], vatPeriods: [],
    taxes: [], investments: [], revenueTargets: [], revenueDays: [],
  };
}

describe("générateurs", () => {
  it("facture : seul le restant dû est prévu ; payée → rien ; brouillon → en attente estimée", () => {
    const input = baseInput();
    input.invoices = [
      { id: "i1", supplier_id: "s1", category_id: null, invoice_number: "A1", invoice_date: "2026-12-01", expected_payment_date: "2026-12-31", amount_ttc: 1200, vat_amount: 200, paid_amount: 400, status: "partiellement_payee", is_credit_note: false, verified: true, subscription_id: null, recurring_expense_id: null },
      { id: "i2", supplier_id: "s1", category_id: null, invoice_number: "A2", invoice_date: "2026-12-01", expected_payment_date: "2026-12-31", amount_ttc: 500, vat_amount: 0, paid_amount: 500, status: "payee", is_credit_note: false, verified: true, subscription_id: null, recurring_expense_id: null },
      { id: "i3", supplier_id: "s1", category_id: null, invoice_number: "A3", invoice_date: "2026-12-10", expected_payment_date: "2027-01-10", amount_ttc: 300, vat_amount: 50, paid_amount: 0, status: "brouillon", is_credit_note: false, verified: false, subscription_id: null, recurring_expense_id: null },
    ];
    const ev = generateAllEvents(input).filter((e) => e.source_type === "facture");
    expect(ev).toHaveLength(2);
    expect(ev.find((e) => e.source_id === "i1")!.planned_amount).toBe(800);
    expect(ev.find((e) => e.source_id === "i3")!.status).toBe("en_attente");
  });

  it("abonnement : occurrences futures uniquement, et pas de doublon si une facture du mois est rattachée", () => {
    const input = baseInput();
    input.subscriptions = [{ id: "sub", name: "Popina", category_id: null, supplier_id: null, amount_ttc: 120, vat_amount: 20, frequency: "mensuelle", next_debit_date: "2026-11-05", status: "actif" }];
    input.invoices = [{ id: "inv", supplier_id: null, category_id: null, invoice_number: null, invoice_date: "2027-01-03", expected_payment_date: "2027-01-05", amount_ttc: 120, vat_amount: 20, paid_amount: 0, status: "a_payer", is_credit_note: false, verified: true, subscription_id: "sub", recurring_expense_id: null }];
    const subs = generateAllEvents(input).filter((e) => e.source_type === "abonnement").map((e) => e.planned_date);
    expect(subs).toEqual(["2027-02-05", "2027-03-05"]);
  });

  it("salaires et URSSAF estimée ; une cotisation saisie remplace l'estimation", () => {
    const input = baseInput();
    input.employees = [{ id: "emp", first_name: "Léa", last_name: "M", is_executive: false, net_monthly: 1800, gross_monthly: 2300, employer_charges_monthly: 700, employee_contributions_monthly: 500, other_monthly_costs: 0, pay_day: 28, is_active: true, hire_date: null, end_date: null }];
    input.social = [{ id: "soc", organism: "URSSAF", period_month: "2026-12-01", due_date: "2027-01-15", amount: 1150, status: "confirme", is_estimate: false }];
    const evs = generateAllEvents(input);
    const salaries = evs.filter((e) => e.source_type === "salaire");
    expect(salaries.map((e) => e.planned_date)).toEqual(["2026-12-28", "2027-01-28", "2027-02-26", "2027-03-26"]);
    const urssaf = evs.filter((e) => e.source_type === "cotisation");
    expect(urssaf.find((e) => e.source_key === "urssaf_estimee:2026-12")).toBeUndefined();
    expect(urssaf.find((e) => e.source_key === "cotisation:soc")!.planned_amount).toBe(1150);
    expect(urssaf.find((e) => e.source_key === "urssaf_estimee:2027-01")!.planned_amount).toBe(1200);
  });

  it("CA : reversement CB à J+1 ouvré net de commission ; CA réel remplace le prévisionnel", () => {
    const input = baseInput();
    input.settings = readSettings({ default_monthly_revenue_ttc: 31000, seasonality: Array(12).fill(1), weekday_weights: Array(7).fill(1), payment_mix: { cb: 1, cash: 0, meal_voucher: 0, other: 0 }, cb_commission_pct: 1 });
    input.horizonEnd = "2026-12-20";
    input.revenueDays = [{ date: "2026-12-17", amount_ttc: 2000, amount_ht: 1818.18, cb_amount: 2000, cash_amount: 0, meal_voucher_amount: 0, other_amount: 0 }];
    const evs = generateAllEvents(input).filter((e) => e.source_type.startsWith("ca_"));
    const real = evs.find((e) => e.source_type === "ca_reel")!;
    expect(real.planned_date).toBe("2026-12-18");
    expect(real.planned_amount).toBe(1980);
    // 18/12 (ven) prévu → crédité le lundi 21/12 (hors horizon) ; 19 et 20 → aussi lundi 21 ; donc seul le réel du 17 tombe dans l'horizon
    expect(evs.filter((e) => e.source_type === "ca_previsionnel")).toHaveLength(0);
  });

  it("prêt : échéances ouvertes uniquement, avec ventilation capital / intérêts", () => {
    const input = baseInput();
    input.installments = [
      { id: "l1", loan_id: "L", installment_number: 1, due_date: "2026-12-05", principal_amount: 800, interest_amount: 100, insurance_amount: 10, total_amount: 910, status: "paye" },
      { id: "l2", loan_id: "L", installment_number: 2, due_date: "2027-01-05", principal_amount: 803, interest_amount: 97, insurance_amount: 10, total_amount: 910, status: "previsionnel" },
    ];
    const evs = generateAllEvents(input).filter((e) => e.source_type === "emprunt");
    expect(evs).toHaveLength(1);
    expect(evs[0].metadata).toMatchObject({ principal: 803, interest: 97, insurance: 10 });
  });

  it("TVA : une période réelle fait foi, sinon estimation marquée comme provision", () => {
    const input = baseInput();
    input.settings = readSettings({ default_monthly_revenue_ttc: 33000, seasonality: Array(12).fill(1), average_sales_vat_rate: 10 });
    input.vatPeriods = [{ id: "v", period_start: "2026-11-01", period_end: "2026-11-30", vat_collected: 3000, vat_deductible_goods: 800, vat_deductible_assets: 200, credit_carried_forward: 0, due_date: "2026-12-21", status: "declaree", data_source: "comptabilite" }];
    const evs = generateAllEvents(input);
    const real = evs.find((e) => e.source_key === "tva:v")!;
    expect(real.planned_amount).toBe(2000);
    expect(real.reliability).toBe("confirme");
    const est = evs.filter((e) => e.source_type === "tva_estimee");
    expect(est.length).toBeGreaterThan(0);
    expect(est.every((e) => e.reliability === "estime" && e.label.includes("non définitive"))).toBe(true);
    expect(evs.find((e) => e.source_key === "tva_estimee:2026-11")).toBeUndefined();
  });
});

describe("import bancaire et doublons", () => {
  const records = [
    { "Date de l'opération": "15/12/2026", "Libellé": "PRLV SEPA EDF", "Débit": "120,50", "Crédit": "" },
    { "Date de l'opération": "15/12/2026", "Libellé": "CB METRO", "Débit": "12,50", "Crédit": "" },
    { "Date de l'opération": "15/12/2026", "Libellé": "CB METRO", "Débit": "12,50", "Crédit": "" },
    { "Date de l'opération": "16/12/2026", "Libellé": "REMISE CB", "Débit": "", "Crédit": "1 980,00" },
    { "Date de l'opération": "xx", "Libellé": "?", "Débit": "1", "Crédit": "" },
  ];
  it("devine les colonnes et lit débit / crédit", () => {
    const mapping = guessMapping(Object.keys(records[0]));
    expect(mapping.debit).toBe("Débit");
    const r = parseBankRows(records, mapping as never);
    expect(r.rows).toHaveLength(4);
    expect(r.errors).toHaveLength(1);
    expect(r.rows[0].amount).toBe(-120.5);
    expect(r.rows[3].amount).toBe(1980);
  });
  it("garde deux opérations identiques d'un même fichier mais ne réimporte pas le même relevé", () => {
    const mapping = guessMapping(Object.keys(records[0]));
    const rows = parseBankRows(records, mapping as never).rows;
    const first = withDedupHashes("acc", rows).map((r) => r.dedupHash);
    expect(new Set(first).size).toBe(4);
    const second = withDedupHashes("acc", rows).map((r) => r.dedupHash);
    expect(second).toEqual(first);
    const other = withDedupHashes("acc2", rows).map((r) => r.dedupHash);
    expect(other[0]).not.toBe(first[0]);
  });
});

describe("rapprochement", () => {
  it("propose le bon mouvement et n'en propose qu'un par mouvement", () => {
    const events = [ev({ id: "edf", planned_amount: 120.5, planned_date: "2026-12-14", supplier_id: "s-edf" }), ev({ id: "other", planned_amount: 99, planned_date: "2026-12-14" })];
    const s = suggestMatches(
      [{ id: "t1", operation_date: "2026-12-15", label: "PRLV SEPA EDF", amount: -120.5, supplier_id: null }, { id: "t2", operation_date: "2026-12-15", label: "PRLV EDF", amount: -120.5, supplier_id: null }],
      events, new Map([["s-edf", "EDF"]]),
    );
    expect(s).toHaveLength(1);
    expect(s[0].eventId).toBe("edf");
  });
});

describe("alertes", () => {
  it("classe les alertes par priorité et déduplique par clé stable", () => {
    const forecast = computeForecast({ referenceBalance: 300_000, today: TODAY, horizonDays: 60, events: [ev({ planned_amount: 4000, planned_date: "2026-12-28" })] });
    const rules: AlertRule[] = [
      { rule_type: "solde_negatif", label: "", threshold: 0, days_ahead: 30, priority: "critique", is_enabled: true },
      { rule_type: "seuil_minimum", label: "", threshold: 5000, days_ahead: 30, priority: "haute", is_enabled: true },
      { rule_type: "facture_en_retard", label: "", threshold: null, days_ahead: 0, priority: "haute", is_enabled: true },
    ];
    const alerts = computeAlerts(rules, {
      today: TODAY, forecast, events: [], subscriptions: [], budgetsOverrun: [], supplierTrends: [], balance7DaysAgo: null, currentBalance: 300_000,
      invoices: [{ id: "f", supplier_name: "Metro", invoice_number: "9", expected_payment_date: "2026-12-10", due_date: "2026-12-10", amount_ttc: 50, paid_amount: 0, status: "a_payer", is_credit_note: false }],
    });
    expect(alerts.map((a) => a.rule_type)).toEqual(["solde_negatif", "facture_en_retard", "seuil_minimum"]);
    expect(alerts[0].dedup_key).toBe("solde_negatif:2026-12");
  });
});
