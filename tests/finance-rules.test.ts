import { describe, expect, it } from "vitest";
import { computeDueDate, computeExpectedPaymentDate } from "@/lib/finance/payment-terms";
import { splitTTC, fromHT, computeVatBalance, isConsistent } from "@/lib/finance/vat";
import { annuityPayment, buildAmortizationSchedule, scheduleSummary } from "@/lib/finance/loans";

describe("délais de paiement fournisseurs", () => {
  it("calcule les échéances standard", () => {
    expect(computeDueDate("2026-12-10", "comptant")).toBe("2026-12-10");
    expect(computeDueDate("2026-12-10", "j7")).toBe("2026-12-17");
    expect(computeDueDate("2026-12-10", "j30")).toBe("2027-01-09");
    expect(computeDueDate("2026-12-10", "j30_fdm")).toBe("2027-01-31");
    expect(computeDueDate("2026-12-10", "j45_fdm")).toBe("2027-01-31");
    expect(computeDueDate("2026-12-20", "j45_fdm")).toBe("2027-02-28");
    expect(computeDueDate("2026-12-10", "personnalise", 20)).toBe("2026-12-30");
  });
  it("priorise l'échéance de la facture puis le jour de prélèvement, au prochain jour ouvré", () => {
    expect(computeExpectedPaymentDate({ invoiceDate: "2026-12-01", dueDate: "2026-12-19", term: "j30" })).toBe("2026-12-21");
    expect(computeExpectedPaymentDate({ invoiceDate: "2026-12-01", term: "j15", debitDay: 10 })).toBe("2027-01-11");
  });
});

describe("TVA", () => {
  it("décompose un TTC sans perte de centime", () => {
    const r = splitTTC(1100, 10);
    expect(r).toEqual({ ht: 1000, vat: 100, ttc: 1100 });
    const odd = splitTTC(999, 5.5);
    expect(odd.ht + odd.vat).toBe(999);
    expect(fromHT(10000, 20)).toEqual({ ht: 10000, vat: 2000, ttc: 12000 });
  });
  it("distingue TVA à payer et crédit de TVA", () => {
    expect(computeVatBalance({ collected: 500000, deductibleGoods: 200000, deductibleAssets: 50000, creditCarriedForward: 0 })).toEqual({ net: 250000, due: 250000, credit: 0 });
    expect(computeVatBalance({ collected: 100000, deductibleGoods: 80000, deductibleAssets: 60000, creditCarriedForward: 0 })).toEqual({ net: -40000, due: 0, credit: 40000 });
  });
  it("vérifie HT + TVA = TTC", () => {
    expect(isConsistent(100, 20, 120)).toBe(true);
    expect(isConsistent(100, 20, 121)).toBe(false);
  });
});

describe("emprunts", () => {
  it("calcule la mensualité d'annuité", () => {
    // 50 000 € à 4 % sur 60 mois ≈ 920,83 €
    expect(annuityPayment(5_000_000, 4, 60)).toBe(92083);
    expect(annuityPayment(1_200_000, 0, 12)).toBe(100000);
  });
  it("produit un tableau qui rembourse exactement le capital", () => {
    const rows = buildAmortizationSchedule({ principal: 50000, annualRate: 4, durationMonths: 60, firstInstallmentDate: "2027-01-05", insuranceMonthly: 15 });
    expect(rows).toHaveLength(60);
    expect(rows[59].remaining).toBe(0);
    const s = scheduleSummary(rows);
    expect(s.totalPrincipal).toBe(50000);
    expect(rows[0].interest).toBe(16667);
    expect(rows[0].principal + rows[0].interest).toBe(92083);
    expect(rows.every((r) => r.total === r.principal + r.interest + r.insurance)).toBe(true);
    expect(rows[1].dueDate).toBe("2027-02-05");
  });
  it("gère le différé partiel (intérêts seuls)", () => {
    const rows = buildAmortizationSchedule({ principal: 12000, annualRate: 3, durationMonths: 24, deferralMonths: 6, firstInstallmentDate: "2027-01-31" });
    expect(rows.slice(0, 6).every((r) => r.principal === 0 && r.interest === 3000)).toBe(true);
    expect(rows[23].remaining).toBe(0);
    expect(rows[1].dueDate).toBe("2027-02-28");
  });
});
