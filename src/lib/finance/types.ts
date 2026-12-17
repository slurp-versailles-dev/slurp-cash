import type { ISODate } from "../dates";

export type Direction = "in" | "out";
export type EventStatus = "previsionnel" | "confirme" | "en_attente" | "paye" | "encaisse" | "annule" | "en_retard";
export type Reliability = "reel" | "confirme" | "estime";
export type SourceType =
  | "manuel" | "facture" | "abonnement" | "charge_fixe" | "salaire" | "cotisation" | "emprunt"
  | "tva" | "tva_estimee" | "impot" | "investissement" | "ca_previsionnel" | "ca_reel" | "pennylane";

export const OPEN_STATUSES: EventStatus[] = ["previsionnel", "confirme", "en_attente", "en_retard"];
export const SETTLED_STATUSES: EventStatus[] = ["paye", "encaisse"];

export const STATUS_LABELS: Record<EventStatus, string> = {
  previsionnel: "Prévisionnel",
  confirme: "Confirmé",
  en_attente: "En attente",
  paye: "Payé",
  encaisse: "Encaissé",
  annule: "Annulé",
  en_retard: "En retard",
};

export const RELIABILITY_LABELS: Record<Reliability, string> = {
  reel: "Réel (banque)",
  confirme: "Confirmé",
  estime: "Estimation",
};

export const SOURCE_LABELS: Record<SourceType, string> = {
  manuel: "Saisie manuelle",
  facture: "Facture fournisseur",
  abonnement: "Abonnement",
  charge_fixe: "Charge fixe",
  salaire: "Salaire",
  cotisation: "Cotisations sociales",
  emprunt: "Emprunt",
  tva: "TVA déclarée",
  tva_estimee: "TVA estimée",
  impot: "Impôts et taxes",
  investissement: "Investissement",
  ca_previsionnel: "CA prévisionnel",
  ca_reel: "CA réalisé à encaisser",
  pennylane: "Pennylane",
};

/** Mouvement tel que stocké dans cash.financial_events (montants en euros). */
export interface FinancialEventRow {
  id: string;
  label: string;
  direction: Direction;
  category_id: string | null;
  supplier_id: string | null;
  planned_date: ISODate;
  actual_date: ISODate | null;
  planned_amount: number;
  actual_amount: number | null;
  vat_amount: number | null;
  status: EventStatus;
  reliability: Reliability;
  source_type: SourceType;
  source_id: string | null;
  source_key: string | null;
  bank_transaction_id: string | null;
  is_locked: boolean;
  metadata: Record<string, unknown>;
  notes?: string | null;
  is_demo?: boolean;
}

/** Mouvement produit par un générateur (avant écriture en base). */
export interface GeneratedEvent {
  source_key: string;
  source_type: SourceType;
  source_id: string | null;
  label: string;
  direction: Direction;
  category_id: string | null;
  supplier_id: string | null;
  planned_date: ISODate;
  planned_amount: number;
  vat_amount: number | null;
  reliability: Reliability;
  status: EventStatus;
  metadata: Record<string, unknown> & { auto?: boolean };
}
