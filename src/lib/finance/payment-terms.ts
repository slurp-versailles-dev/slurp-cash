import { addDays, endOfMonth, nextBusinessDay, parseISO, toISO, daysInMonth, type ISODate } from "../dates";

export type PaymentTerm = "comptant" | "j7" | "j15" | "j30" | "j30_fdm" | "j45" | "j45_fdm" | "j60" | "personnalise";

export const PAYMENT_TERM_LABELS: Record<PaymentTerm, string> = {
  comptant: "Comptant",
  j7: "7 jours",
  j15: "15 jours",
  j30: "30 jours",
  j30_fdm: "30 jours fin de mois",
  j45: "45 jours",
  j45_fdm: "45 jours fin de mois",
  j60: "60 jours",
  personnalise: "Délai personnalisé",
};

const TERM_DAYS: Record<Exclude<PaymentTerm, "personnalise">, { days: number; endOfMonth: boolean }> = {
  comptant: { days: 0, endOfMonth: false },
  j7: { days: 7, endOfMonth: false },
  j15: { days: 15, endOfMonth: false },
  j30: { days: 30, endOfMonth: false },
  j30_fdm: { days: 30, endOfMonth: true },
  j45: { days: 45, endOfMonth: false },
  j45_fdm: { days: 45, endOfMonth: true },
  j60: { days: 60, endOfMonth: false },
};

/**
 * Date d'échéance contractuelle à partir de la date de facture.
 * « 30 jours fin de mois » : date de facture + 30 jours, puis fin du mois atteint
 * (méthode la plus courante, admise par la DGCCRF).
 */
export function computeDueDate(invoiceDate: ISODate, term: PaymentTerm, customDays?: number | null): ISODate {
  if (term === "personnalise") return addDays(invoiceDate, Math.max(0, customDays ?? 0));
  const t = TERM_DAYS[term];
  const d = addDays(invoiceDate, t.days);
  return t.endOfMonth ? endOfMonth(d) : d;
}

/**
 * Date prévisionnelle de décaissement :
 * 1. l'échéance indiquée sur la facture si elle existe, sinon l'échéance calculée selon les conditions ;
 * 2. si le fournisseur prélève à jour fixe, prochain jour de prélèvement à partir de l'échéance ;
 * 3. décalée au prochain jour ouvré bancaire.
 */
export function computeExpectedPaymentDate(params: {
  invoiceDate: ISODate;
  dueDate?: ISODate | null;
  term?: PaymentTerm | null;
  customDays?: number | null;
  debitDay?: number | null;
}): ISODate {
  const due = params.dueDate ?? computeDueDate(params.invoiceDate, params.term ?? "j30", params.customDays);
  let d = due;
  if (params.debitDay && params.debitDay >= 1 && params.debitDay <= 31) {
    const x = parseISO(due);
    const y = x.getUTCFullYear();
    const m = x.getUTCMonth();
    const dayThisMonth = Math.min(params.debitDay, daysInMonth(y, m + 1));
    if (x.getUTCDate() <= dayThisMonth) {
      d = toISO(new Date(Date.UTC(y, m, dayThisMonth)));
    } else {
      const ny = m === 11 ? y + 1 : y;
      const nm = (m + 1) % 12;
      d = toISO(new Date(Date.UTC(ny, nm, Math.min(params.debitDay, daysInMonth(ny, nm + 1)))));
    }
  }
  return nextBusinessDay(d);
}
