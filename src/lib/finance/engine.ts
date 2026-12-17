import { addDays, addMonths, startOfMonth, type ISODate } from "../dates";
import { toCents, type Cents } from "../money";
import type { FinancialEventRow, Reliability, SourceType } from "./types";
import { OPEN_STATUSES } from "./types";

/**
 * MOTEUR DE PRÉVISION DE TRÉSORERIE
 *
 * Solde prévisionnel(J) = solde bancaire réel de référence
 *                       + encaissements futurs (confirmés et estimés) jusqu'à J
 *                       − décaissements futurs (confirmés et estimés) jusqu'à J
 *
 * Garde-fous contre le double comptage :
 * 1. Seuls les mouvements « ouverts » (prévisionnel, confirmé, en attente, en retard) sont projetés.
 *    Un mouvement payé / encaissé est déjà dans le solde bancaire ; un mouvement annulé est ignoré.
 * 2. Un mouvement rapproché d'une opération bancaire (bank_transaction_id) est réputé réalisé.
 * 3. Les mouvements automatiques (prélèvements, salaires, reversements CB…) dont la date est passée
 *    sont réputés passés en banque : ils sortent de la prévision et apparaissent « à rapprocher ».
 * 4. Les engagements non automatiques échus (factures, TVA, impôts, saisies manuelles) restent dus :
 *    ils sont reportés à aujourd'hui et signalés « en retard ».
 * 5. Une recette prévisionnelle n'est jamais comptée dans la trésorerie disponible du jour.
 */

export interface ScenarioParams {
  kind: "prudent" | "realiste" | "optimiste" | "personnalise";
  revenueFactor: number; // multiplicateur des encaissements estimés de CA
  extraExpensePct: number; // majoration (%) des décaissements estimés
  extraExpenseMonthly: number; // dépense supplémentaire forfaitaire par mois (euros)
  supplierDelayDays: number; // report (+) ou avance (−) des paiements fournisseurs
  customerDelayDays: number; // retard des encaissements de CA
}

export const DEFAULT_SCENARIO: ScenarioParams = {
  kind: "realiste", revenueFactor: 1, extraExpensePct: 0, extraExpenseMonthly: 0, supplierDelayDays: 0, customerDelayDays: 0,
};

export interface ProjectedMovement {
  id: string;
  label: string;
  date: ISODate; // date retenue pour la prévision
  originalDate: ISODate;
  amount: Cents; // signé : + encaissement, − décaissement
  reliability: Reliability;
  sourceType: SourceType;
  categoryId: string | null;
  supplierId: string | null;
  late: boolean;
  adjusted: boolean;
}

export interface DayPoint {
  date: ISODate;
  opening: Cents;
  inConfirmed: Cents;
  inEstimated: Cents;
  outConfirmed: Cents;
  outEstimated: Cents;
  closing: Cents;
  /** Solde fin de journée en ne retenant que le certain (réel + confirmé). */
  closingConfirmedOnly: Cents;
}

export interface ForecastResult {
  referenceDate: ISODate;
  referenceBalance: Cents;
  days: DayPoint[];
  horizons: Record<number, Cents>;
  minBalance: { date: ISODate; amount: Cents };
  firstNegativeDate: ISODate | null;
  firstBelow: (threshold: Cents) => ISODate | null;
  movements: ProjectedMovement[];
  toReconcile: FinancialEventRow[]; // mouvements automatiques passés, non rapprochés
  lateCount: number;
}

export const HORIZONS = [7, 15, 30, 60, 90, 180, 365] as const;

const AUTO_SOURCES: SourceType[] = ["abonnement", "charge_fixe", "salaire", "emprunt", "ca_previsionnel", "ca_reel", "tva_estimee"];

function isAuto(e: FinancialEventRow): boolean {
  if (typeof e.metadata?.auto === "boolean") return e.metadata.auto as boolean;
  return AUTO_SOURCES.includes(e.source_type);
}

export function projectMovements(
  events: FinancialEventRow[],
  today: ISODate,
  horizonEnd: ISODate,
  scenario: ScenarioParams = DEFAULT_SCENARIO,
): { movements: ProjectedMovement[]; toReconcile: FinancialEventRow[] } {
  const movements: ProjectedMovement[] = [];
  const toReconcile: FinancialEventRow[] = [];
  for (const e of events) {
    if (!OPEN_STATUSES.includes(e.status)) continue;
    if (e.bank_transaction_id) continue;
    const baseDate = e.actual_date ?? e.planned_date;
    let date = baseDate;
    let late = false;
    if (baseDate < today) {
      if (isAuto(e)) {
        toReconcile.push(e);
        continue;
      }
      date = today;
      late = true;
    }
    let amount = toCents(e.actual_amount ?? e.planned_amount);
    if (amount === 0) continue;
    let adjusted = false;
    const isRevenueEstimate = e.direction === "in" && e.source_type === "ca_previsionnel";
    if (isRevenueEstimate && scenario.revenueFactor !== 1) {
      amount = Math.round(amount * scenario.revenueFactor);
      adjusted = true;
    }
    if (e.direction === "out" && e.reliability === "estime" && scenario.extraExpensePct !== 0) {
      amount = Math.round(amount * (1 + scenario.extraExpensePct / 100));
      adjusted = true;
    }
    if (!late && isRevenueEstimate && scenario.customerDelayDays > 0) {
      date = addDays(date, scenario.customerDelayDays);
      adjusted = true;
    }
    if (!late && e.direction === "out" && e.source_type === "facture" && scenario.supplierDelayDays !== 0) {
      const shifted = addDays(date, scenario.supplierDelayDays);
      date = shifted < today ? today : shifted;
      adjusted = true;
    }
    if (date > horizonEnd) continue;
    movements.push({
      id: e.id,
      label: e.label,
      date,
      originalDate: baseDate,
      amount: e.direction === "in" ? amount : -amount,
      reliability: e.reliability,
      sourceType: e.source_type,
      categoryId: e.category_id,
      supplierId: e.supplier_id,
      late,
      adjusted,
    });
  }
  if (scenario.extraExpenseMonthly > 0) {
    const extra = toCents(scenario.extraExpenseMonthly);
    for (let m = addMonths(startOfMonth(today), 1); m <= horizonEnd; m = addMonths(m, 1)) {
      movements.push({
        id: `scenario-extra-${m}`, label: "Dépenses supplémentaires (hypothèse du scénario)", date: m, originalDate: m,
        amount: -extra, reliability: "estime", sourceType: "manuel", categoryId: null, supplierId: null, late: false, adjusted: true,
      });
    }
  }
  movements.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.amount - b.amount));
  return { movements, toReconcile };
}

export function computeForecast(params: {
  referenceBalance: Cents;
  today: ISODate;
  events: FinancialEventRow[];
  horizonDays?: number;
  scenario?: ScenarioParams;
}): ForecastResult {
  const horizonDays = params.horizonDays ?? 365;
  const today = params.today;
  const horizonEnd = addDays(today, horizonDays);
  const { movements, toReconcile } = projectMovements(params.events, today, horizonEnd, params.scenario ?? DEFAULT_SCENARIO);

  const byDay = new Map<ISODate, ProjectedMovement[]>();
  for (const m of movements) {
    const list = byDay.get(m.date) ?? [];
    list.push(m);
    byDay.set(m.date, list);
  }

  const days: DayPoint[] = [];
  let balance = params.referenceBalance;
  let balanceConfirmed = params.referenceBalance;
  let min = { date: today, amount: balance };
  let firstNegativeDate: ISODate | null = null;
  for (let i = 0; i <= horizonDays; i++) {
    const date = addDays(today, i);
    const list = byDay.get(date) ?? [];
    const p: DayPoint = { date, opening: balance, inConfirmed: 0, inEstimated: 0, outConfirmed: 0, outEstimated: 0, closing: 0, closingConfirmedOnly: 0 };
    for (const m of list) {
      const est = m.reliability === "estime";
      if (m.amount > 0) {
        if (est) p.inEstimated += m.amount;
        else p.inConfirmed += m.amount;
      } else {
        if (est) p.outEstimated += -m.amount;
        else p.outConfirmed += -m.amount;
      }
    }
    balance = balance + p.inConfirmed + p.inEstimated - p.outConfirmed - p.outEstimated;
    // Vue « certaine » : encaissements confirmés uniquement, mais tous les décaissements (prudence).
    balanceConfirmed = balanceConfirmed + p.inConfirmed - p.outConfirmed - p.outEstimated;
    p.closing = balance;
    p.closingConfirmedOnly = balanceConfirmed;
    if (balance < min.amount) min = { date, amount: balance };
    if (firstNegativeDate === null && balance < 0) firstNegativeDate = date;
    days.push(p);
  }

  const horizons: Record<number, Cents> = {};
  for (const h of HORIZONS) {
    if (h <= horizonDays) horizons[h] = days[h].closing;
  }

  return {
    referenceDate: today,
    referenceBalance: params.referenceBalance,
    days,
    horizons,
    minBalance: min,
    firstNegativeDate,
    firstBelow: (threshold: Cents) => days.find((d) => d.closing < threshold)?.date ?? null,
    movements,
    toReconcile,
    lateCount: movements.filter((m) => m.late).length,
  };
}

/** Agrège une série journalière par semaine ou par mois pour les graphiques. */
export function aggregateSeries(days: DayPoint[], by: "week" | "month") {
  const out: { key: string; start: ISODate; opening: Cents; inflows: Cents; outflows: Cents; closing: Cents; min: Cents }[] = [];
  for (const d of days) {
    const key = by === "month" ? d.date.slice(0, 7) : weekKey(d.date);
    let last = out[out.length - 1];
    if (!last || last.key !== key) {
      last = { key, start: d.date, opening: d.opening, inflows: 0, outflows: 0, closing: d.closing, min: d.closing };
      out.push(last);
    }
    last.inflows += d.inConfirmed + d.inEstimated;
    last.outflows += d.outConfirmed + d.outEstimated;
    last.closing = d.closing;
    last.min = Math.min(last.min, d.closing);
  }
  return out;
}

function weekKey(d: ISODate): string {
  const x = new Date(d + "T00:00:00Z");
  const day = x.getUTCDay() || 7;
  x.setUTCDate(x.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(x.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((x.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${x.getUTCFullYear()}-S${String(week).padStart(2, "0")}`;
}

/** Autonomie financière : nombre de jours couverts par la trésorerie disponible au rythme moyen de décaissement. */
export function cashRunwayDays(availableCash: Cents, averageDailyOutflow: Cents): number | null {
  if (averageDailyOutflow <= 0) return null;
  return Math.max(0, Math.floor(availableCash / averageDailyOutflow));
}
