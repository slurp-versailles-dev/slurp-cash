import { addMonths, type ISODate } from "../dates";
import { toCents, toEuros, type Cents } from "../money";

export interface LoanParams {
  principal: number; // euros
  annualRate: number; // en %, ex. 3.2
  durationMonths: number; // durée totale y compris différé
  deferralMonths?: number; // différé partiel : intérêts seuls
  firstInstallmentDate: ISODate;
  debitDay?: number | null;
  insuranceMonthly?: number;
  monthlyPaymentOverride?: number | null; // mensualité hors assurance imposée par la banque
}

export interface Installment {
  number: number;
  dueDate: ISODate;
  principal: Cents;
  interest: Cents;
  insurance: Cents;
  total: Cents;
  remaining: Cents;
}

/** Mensualité constante hors assurance (formule des annuités). */
export function annuityPayment(principalCents: Cents, annualRate: number, months: number): Cents {
  if (months <= 0) return 0;
  const r = annualRate / 100 / 12;
  if (r === 0) return Math.round(principalCents / months);
  return Math.round((principalCents * r) / (1 - Math.pow(1 + r, -months)));
}

/**
 * Tableau d'amortissement à échéances constantes, avec différé partiel optionnel.
 * La dernière échéance solde exactement le capital restant (pas d'écart d'arrondi).
 */
export function buildAmortizationSchedule(p: LoanParams): Installment[] {
  const principal = toCents(p.principal);
  const deferral = Math.max(0, Math.min(p.deferralMonths ?? 0, p.durationMonths - 1));
  const amortMonths = p.durationMonths - deferral;
  const r = p.annualRate / 100 / 12;
  const insurance = toCents(p.insuranceMonthly ?? 0);
  const payment = p.monthlyPaymentOverride ? toCents(p.monthlyPaymentOverride) : annuityPayment(principal, p.annualRate, amortMonths);
  const out: Installment[] = [];
  let remaining = principal;
  for (let i = 0; i < p.durationMonths; i++) {
    const dueDate = addMonths(p.firstInstallmentDate, i, p.debitDay ?? undefined);
    const interest = Math.round(remaining * r);
    let principalPart: Cents;
    if (i < deferral) principalPart = 0;
    else if (i === p.durationMonths - 1) principalPart = remaining;
    else principalPart = Math.min(remaining, Math.max(0, payment - interest));
    remaining -= principalPart;
    out.push({
      number: i + 1,
      dueDate,
      principal: principalPart,
      interest,
      insurance,
      total: principalPart + interest + insurance,
      remaining,
    });
  }
  return out;
}

export function scheduleSummary(rows: Installment[]) {
  return {
    totalPrincipal: toEuros(rows.reduce((a, r) => a + r.principal, 0)),
    totalInterest: toEuros(rows.reduce((a, r) => a + r.interest, 0)),
    totalInsurance: toEuros(rows.reduce((a, r) => a + r.insurance, 0)),
    totalPaid: toEuros(rows.reduce((a, r) => a + r.total, 0)),
  };
}
