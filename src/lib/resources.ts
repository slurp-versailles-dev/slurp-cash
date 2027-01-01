import { PAYMENT_TERM_LABELS } from "./finance/payment-terms";
import { STATUS_LABELS } from "./finance/types";

/**
 * Définition déclarative des entités éditables : sert à la fois aux formulaires (client),
 * aux tableaux et à la validation serveur (voir lib/validation.ts). Une seule source de vérité.
 */

export type FieldType =
  | "text" | "textarea" | "email" | "tel" | "integer" | "number" | "money" | "percent" | "date" | "month"
  | "select" | "boolean" | "ref" | "amounts";

export type RefTable = "categories" | "suppliers" | "loans" | "employees" | "bank_accounts" | "subscriptions" | "recurring_expenses";

export interface Option { value: string; label: string }

export interface FieldDef {
  name: string;
  label: string;
  type: FieldType;
  required?: boolean;
  options?: Option[];
  ref?: RefTable;
  refDirection?: "in" | "out";
  refFamilies?: string[];
  min?: number;
  max?: number;
  help?: string;
  placeholder?: string;
  default?: string | number | boolean | null;
  wide?: boolean;
  /** Pour le groupe « amounts » : noms des colonnes HT / TVA / TTC. */
  amounts?: { ht: string; vat: string; ttc: string };
  hidden?: boolean;
}

export interface ResourceDef {
  table: string;
  singular: string;
  plural: string;
  feminine?: boolean;
  fields: FieldDef[];
  orderBy: { column: string; ascending: boolean };
}

const opts = (rec: Record<string, string>): Option[] => Object.entries(rec).map(([value, label]) => ({ value, label }));

export const PAYMENT_METHODS = opts({ prelevement: "Prélèvement", virement: "Virement", cb: "Carte bancaire", cheque: "Chèque", especes: "Espèces", lcr: "LCR", autre: "Autre" });
export const FREQUENCIES = opts({ hebdomadaire: "Hebdomadaire", mensuelle: "Mensuelle", bimestrielle: "Bimestrielle", trimestrielle: "Trimestrielle", semestrielle: "Semestrielle", annuelle: "Annuelle" });
export const PAYMENT_TERMS = opts(PAYMENT_TERM_LABELS);
export const EVENT_STATUSES = opts(STATUS_LABELS);
export const WEEKDAYS = opts({ "1": "Lundi", "2": "Mardi", "3": "Mercredi", "4": "Jeudi", "5": "Vendredi", "6": "Samedi", "7": "Dimanche" });
export const FAMILIES = opts({
  encaissements: "Encaissements d'exploitation", achats: "Fournisseurs et achats", charges_fixes: "Charges fixes", personnel: "Personnel",
  fiscalite: "Fiscalité", financements: "Financements", investissements: "Investissements",
});
export const FAMILY_LABELS = Object.fromEntries(FAMILIES.map((o) => [o.value, o.label])) as Record<string, string>;

export const RESOURCES: Record<string, ResourceDef> = {
  suppliers: {
    table: "suppliers", singular: "fournisseur", plural: "Fournisseurs", orderBy: { column: "name", ascending: true },
    fields: [
      { name: "name", label: "Nom", type: "text", required: true },
      { name: "category_id", label: "Catégorie principale", type: "ref", ref: "categories", refDirection: "out" },
      { name: "contact_name", label: "Contact", type: "text" },
      { name: "email", label: "Email", type: "email" },
      { name: "phone", label: "Téléphone", type: "tel" },
      { name: "payment_term", label: "Conditions de paiement", type: "select", options: PAYMENT_TERMS, required: true, default: "comptant" },
      { name: "payment_delay_days", label: "Délai personnalisé (jours)", type: "integer", min: 0, max: 365, help: "Utilisé si « Délai personnalisé »" },
      { name: "payment_method", label: "Moyen de paiement", type: "select", options: PAYMENT_METHODS, required: true, default: "virement" },
      { name: "debit_day", label: "Jour habituel de prélèvement", type: "integer", min: 1, max: 31 },
      { name: "order_frequency", label: "Fréquence de commande", type: "text", placeholder: "ex. 2 fois par semaine" },
      { name: "delivery_weekday", label: "Jour habituel de livraison", type: "select", options: WEEKDAYS },
      { name: "avg_order_amount", label: "Montant moyen des commandes (TTC)", type: "money", min: 0 },
      { name: "iban_last4", label: "IBAN (4 derniers caractères)", type: "text", help: "Seuls les 4 derniers caractères sont conservés, par sécurité.", placeholder: "ex. 4821" },
      { name: "is_active", label: "Actif", type: "boolean", default: true },
      { name: "notes", label: "Notes", type: "textarea", wide: true },
    ],
  },
  supplier_invoices: {
    table: "supplier_invoices", singular: "facture", plural: "Factures fournisseurs", feminine: true, orderBy: { column: "invoice_date", ascending: false },
    fields: [
      { name: "supplier_id", label: "Fournisseur", type: "ref", ref: "suppliers", required: true },
      { name: "category_id", label: "Catégorie", type: "ref", ref: "categories", refDirection: "out" },
      { name: "invoice_number", label: "N° de facture", type: "text" },
      { name: "invoice_date", label: "Date de facture", type: "date", required: true },
      { name: "due_date", label: "Date d'échéance (si indiquée)", type: "date", help: "Sinon calculée selon les conditions du fournisseur" },
      { name: "payment_term", label: "Conditions (si différentes du fournisseur)", type: "select", options: PAYMENT_TERMS },
      { name: "payment_delay_days", label: "Délai personnalisé (jours)", type: "integer", min: 0, max: 365 },
      { name: "amounts", label: "Montants", type: "amounts", amounts: { ht: "amount_ht", vat: "vat_amount", ttc: "amount_ttc" }, required: true, wide: true },
      { name: "is_credit_note", label: "Avoir", type: "boolean", default: false },
      { name: "verified", label: "Informations vérifiées", type: "boolean", default: true, help: "Une facture non vérifiée reste « en attente » dans les prévisions" },
      { name: "subscription_id", label: "Rattacher à un abonnement", type: "ref", ref: "subscriptions", help: "Évite le double comptage avec l'abonnement du même mois" },
      { name: "recurring_expense_id", label: "Rattacher à une charge fixe", type: "ref", ref: "recurring_expenses" },
      { name: "notes", label: "Notes", type: "textarea", wide: true },
    ],
  },
  subscriptions: {
    table: "subscriptions", singular: "abonnement", plural: "Abonnements", orderBy: { column: "next_debit_date", ascending: true },
    fields: [
      { name: "name", label: "Nom", type: "text", required: true },
      { name: "category_id", label: "Catégorie", type: "ref", ref: "categories", refDirection: "out" },
      { name: "supplier_id", label: "Fournisseur", type: "ref", ref: "suppliers" },
      { name: "amounts", label: "Montants", type: "amounts", amounts: { ht: "amount_ht", vat: "vat_amount", ttc: "amount_ttc" }, required: true, wide: true },
      { name: "frequency", label: "Fréquence", type: "select", options: FREQUENCIES.filter((f) => ["mensuelle", "trimestrielle", "semestrielle", "annuelle"].includes(f.value)), required: true, default: "mensuelle" },
      { name: "next_debit_date", label: "Prochain prélèvement", type: "date", required: true },
      { name: "payment_method", label: "Mode de paiement", type: "select", options: PAYMENT_METHODS, required: true, default: "prelevement" },
      { name: "renewal_date", label: "Date de renouvellement", type: "date" },
      { name: "commitment_end_date", label: "Fin d'engagement", type: "date" },
      { name: "notice_days", label: "Préavis de résiliation (jours)", type: "integer", min: 0, max: 365 },
      { name: "cancellable", label: "Résiliable", type: "boolean", default: true },
      { name: "is_important", label: "Important (alerte de renouvellement)", type: "boolean", default: false },
      { name: "status", label: "Statut", type: "select", options: opts({ actif: "Actif", suspendu: "Suspendu", resilie: "Résilié" }), required: true, default: "actif" },
      { name: "notes", label: "Notes", type: "textarea", wide: true },
    ],
  },
  recurring_expenses: {
    table: "recurring_expenses", singular: "charge récurrente", plural: "Charges fixes", feminine: true, orderBy: { column: "name", ascending: true },
    fields: [
      { name: "name", label: "Libellé", type: "text", required: true },
      { name: "category_id", label: "Catégorie", type: "ref", ref: "categories", refDirection: "out" },
      { name: "supplier_id", label: "Fournisseur", type: "ref", ref: "suppliers" },
      { name: "amounts", label: "Montants", type: "amounts", amounts: { ht: "amount_ht", vat: "vat_amount", ttc: "amount_ttc" }, required: true, wide: true },
      { name: "frequency", label: "Fréquence", type: "select", options: FREQUENCIES, required: true, default: "mensuelle" },
      { name: "day_of_month", label: "Jour du mois", type: "integer", min: 1, max: 31, required: true, default: 5 },
      { name: "start_date", label: "Début", type: "date", required: true },
      { name: "end_date", label: "Fin (facultatif)", type: "date" },
      { name: "payment_method", label: "Mode de paiement", type: "select", options: PAYMENT_METHODS, required: true, default: "prelevement" },
      { name: "is_fixed", label: "Montant fixe", type: "boolean", default: true, help: "Décochez pour une charge variable (montant estimé)" },
      { name: "is_active", label: "Active", type: "boolean", default: true },
      { name: "notes", label: "Notes", type: "textarea", wide: true },
    ],
  },
  employees: {
    table: "employees", singular: "salarié", plural: "Personnel", orderBy: { column: "last_name", ascending: true },
    fields: [
      { name: "first_name", label: "Prénom", type: "text", required: true },
      { name: "last_name", label: "Nom", type: "text", required: true },
      { name: "job_title", label: "Poste", type: "text" },
      { name: "contract_type", label: "Contrat", type: "select", options: opts({ CDI: "CDI", CDD: "CDD", Apprentissage: "Apprentissage", Extra: "Extra", Stage: "Stage", Mandat: "Mandat social" }), default: "CDI" },
      { name: "is_executive", label: "Dirigeant", type: "boolean", default: false },
      { name: "hire_date", label: "Date d'entrée", type: "date" },
      { name: "end_date", label: "Date de sortie", type: "date" },
      { name: "gross_monthly", label: "Salaire brut mensuel", type: "money", min: 0, required: true },
      { name: "net_monthly", label: "Salaire net versé", type: "money", min: 0, required: true },
      { name: "employer_charges_monthly", label: "Charges patronales mensuelles", type: "money", min: 0, required: true, help: "URSSAF, retraite, mutuelle, prévoyance (part employeur)" },
      { name: "employee_contributions_monthly", label: "Cotisations salariales mensuelles", type: "money", min: 0, required: true },
      { name: "other_monthly_costs", label: "Autres coûts mensuels", type: "money", min: 0, help: "Titres-restaurant, transport…" },
      { name: "pay_day", label: "Jour de paie", type: "integer", min: 1, max: 31, required: true, default: 28 },
      { name: "is_active", label: "Actif", type: "boolean", default: true },
      { name: "notes", label: "Notes", type: "textarea", wide: true },
    ],
  },
  payroll_forecasts: {
    table: "payroll_forecasts", singular: "ajustement de paie", plural: "Ajustements de paie", orderBy: { column: "period_month", ascending: false },
    fields: [
      { name: "employee_id", label: "Salarié", type: "ref", ref: "employees", required: true },
      { name: "period_month", label: "Mois", type: "month", required: true },
      { name: "gross", label: "Brut", type: "money", min: 0, required: true },
      { name: "net", label: "Net à payer", type: "money", min: 0, required: true },
      { name: "employer_charges", label: "Charges patronales", type: "money", min: 0, required: true },
      { name: "employee_contributions", label: "Cotisations salariales", type: "money", min: 0, required: true },
      { name: "bonus", label: "Primes (net)", type: "money", min: 0 },
      { name: "overtime", label: "Heures supplémentaires (net)", type: "money", min: 0 },
      { name: "paid_leave", label: "Congés payés", type: "money", min: 0 },
      { name: "expense_reimbursement", label: "Remboursements de frais", type: "money", min: 0 },
      { name: "payment_date", label: "Date de paiement", type: "date" },
      { name: "status", label: "Statut", type: "select", options: EVENT_STATUSES, default: "previsionnel" },
      { name: "notes", label: "Notes", type: "textarea", wide: true },
    ],
  },
  social_contributions: {
    table: "social_contributions", singular: "échéance sociale", plural: "Échéances sociales", feminine: true, orderBy: { column: "due_date", ascending: true },
    fields: [
      { name: "organism", label: "Organisme", type: "select", required: true, options: opts({ URSSAF: "URSSAF", "Retraite complémentaire": "Retraite complémentaire", Mutuelle: "Mutuelle", Prévoyance: "Prévoyance", "Médecine du travail": "Médecine du travail", "France Travail": "France Travail", Autre: "Autre" }) },
      { name: "period_month", label: "Période (mois)", type: "month", required: true },
      { name: "due_date", label: "Date d'échéance", type: "date", required: true },
      { name: "amount", label: "Montant", type: "money", min: 0, required: true },
      { name: "is_estimate", label: "Montant estimé", type: "boolean", default: false },
      { name: "status", label: "Statut", type: "select", options: EVENT_STATUSES, default: "confirme" },
      { name: "paid_date", label: "Date de paiement", type: "date" },
      { name: "notes", label: "Notes", type: "textarea", wide: true },
    ],
  },
  loans: {
    table: "loans", singular: "emprunt", plural: "Emprunts", orderBy: { column: "first_installment_date", ascending: true },
    fields: [
      { name: "label", label: "Libellé", type: "text", required: true },
      { name: "lender", label: "Banque ou organisme", type: "text", required: true },
      { name: "loan_type", label: "Type", type: "select", required: true, default: "bancaire", options: opts({ bancaire: "Prêt bancaire", bpi: "Prêt BPI", honneur: "Prêt d'honneur", relais_tva: "Prêt relais TVA", compte_courant: "Compte courant d'associé", credit_bail: "Crédit-bail", autre: "Autre" }) },
      { name: "principal", label: "Capital initial", type: "money", min: 0.01, required: true },
      { name: "annual_rate", label: "Taux annuel (%)", type: "percent", min: 0, max: 99, required: true, default: 0 },
      { name: "duration_months", label: "Durée (mois)", type: "integer", min: 1, max: 480, required: true },
      { name: "deferral_months", label: "Différé (mois, intérêts seuls)", type: "integer", min: 0, max: 60, default: 0 },
      { name: "disbursement_date", label: "Date de déblocage", type: "date" },
      { name: "first_installment_date", label: "Première échéance", type: "date", required: true },
      { name: "debit_day", label: "Jour de prélèvement", type: "integer", min: 1, max: 31 },
      { name: "monthly_payment", label: "Mensualité hors assurance (si imposée)", type: "money", min: 0, help: "Laisser vide pour la calculer" },
      { name: "insurance_monthly", label: "Assurance mensuelle", type: "money", min: 0, default: 0 },
      { name: "fees", label: "Frais de dossier", type: "money", min: 0, default: 0 },
      { name: "category_id", label: "Catégorie", type: "ref", ref: "categories", refFamilies: ["financements"] },
      { name: "is_active", label: "Actif", type: "boolean", default: true },
      { name: "notes", label: "Notes", type: "textarea", wide: true },
    ],
  },
  vat_periods: {
    table: "vat_periods", singular: "période de TVA", plural: "Déclarations de TVA", feminine: true, orderBy: { column: "period_start", ascending: false },
    fields: [
      { name: "period_start", label: "Début de période", type: "date", required: true },
      { name: "period_end", label: "Fin de période", type: "date", required: true },
      { name: "regime", label: "Régime", type: "select", default: "reel_normal_mensuel", options: opts({ reel_normal_mensuel: "Réel normal mensuel (CA3)", reel_normal_trimestriel: "Réel normal trimestriel", reel_simplifie: "Réel simplifié (CA12)" }) },
      { name: "vat_collected", label: "TVA collectée", type: "money", min: 0, required: true },
      { name: "vat_deductible_goods", label: "TVA déductible (biens et services)", type: "money", min: 0, required: true },
      { name: "vat_deductible_assets", label: "TVA déductible sur immobilisations", type: "money", min: 0, default: 0 },
      { name: "credit_carried_forward", label: "Crédit de TVA reporté", type: "money", min: 0, default: 0 },
      { name: "declaration_date", label: "Date de déclaration", type: "date" },
      { name: "due_date", label: "Date limite de paiement", type: "date", required: true },
      { name: "payment_date", label: "Date de paiement", type: "date" },
      { name: "amount_paid", label: "Montant payé", type: "money", min: 0 },
      { name: "status", label: "Statut", type: "select", required: true, default: "a_declarer", options: opts({ estimee: "Estimée", a_declarer: "À déclarer", declaree: "Déclarée", payee: "Payée" }) },
      { name: "data_source", label: "Origine des chiffres", type: "select", required: true, default: "comptabilite", options: opts({ comptabilite: "Comptabilité (réel)", pennylane: "Pennylane (réel)", manuel: "Saisie manuelle", estimation: "Estimation" }) },
      { name: "notes", label: "Notes", type: "textarea", wide: true },
    ],
  },
  tax_deadlines: {
    table: "tax_deadlines", singular: "échéance fiscale", plural: "Échéancier fiscal", feminine: true, orderBy: { column: "due_date", ascending: true },
    fields: [
      { name: "tax_type", label: "Impôt", type: "select", required: true, options: opts({ CFE: "CFE", IS_acompte: "Acompte d'IS", IS_solde: "Solde d'IS", CVAE: "CVAE", TVS: "Taxe sur les véhicules", taxe_apprentissage: "Taxe d'apprentissage", formation_continue: "Formation continue", autre: "Autre" }) },
      { name: "label", label: "Libellé", type: "text", required: true },
      { name: "due_date", label: "Échéance", type: "date", required: true },
      { name: "amount", label: "Montant", type: "money", min: 0, required: true },
      { name: "is_estimate", label: "Montant estimé", type: "boolean", default: true },
      { name: "status", label: "Statut", type: "select", options: EVENT_STATUSES, default: "previsionnel" },
      { name: "paid_date", label: "Date de paiement", type: "date" },
      { name: "notes", label: "Notes", type: "textarea", wide: true },
    ],
  },
  investments: {
    table: "investments", singular: "investissement", plural: "Investissements", orderBy: { column: "planned_date", ascending: true },
    fields: [
      { name: "label", label: "Libellé", type: "text", required: true },
      { name: "category_id", label: "Catégorie", type: "ref", ref: "categories", refFamilies: ["investissements"] },
      { name: "supplier_id", label: "Fournisseur", type: "ref", ref: "suppliers" },
      { name: "amounts", label: "Montants", type: "amounts", amounts: { ht: "amount_ht", vat: "vat_amount", ttc: "amount_ttc" }, required: true, wide: true },
      { name: "planned_date", label: "Date prévue de décaissement", type: "date", required: true },
      { name: "status", label: "Statut", type: "select", options: EVENT_STATUSES, default: "previsionnel" },
      { name: "paid_date", label: "Date de paiement", type: "date" },
      { name: "financing", label: "Financement", type: "select", default: "fonds_propres", options: opts({ fonds_propres: "Fonds propres", emprunt: "Emprunt", credit_bail: "Crédit-bail", subvention: "Subvention" }) },
      { name: "loan_id", label: "Emprunt associé", type: "ref", ref: "loans" },
      { name: "is_exceptional", label: "Dépense exceptionnelle", type: "boolean", default: false },
      { name: "notes", label: "Notes", type: "textarea", wide: true },
    ],
  },
  budgets: {
    table: "budgets", singular: "budget", plural: "Budgets", orderBy: { column: "year", ascending: false },
    fields: [
      { name: "category_id", label: "Catégorie", type: "ref", ref: "categories", required: true },
      { name: "year", label: "Année", type: "integer", min: 2000, max: 2100, required: true },
      { name: "month", label: "Mois (vide = budget annuel)", type: "select", options: opts({ "1": "Janvier", "2": "Février", "3": "Mars", "4": "Avril", "5": "Mai", "6": "Juin", "7": "Juillet", "8": "Août", "9": "Septembre", "10": "Octobre", "11": "Novembre", "12": "Décembre" }) },
      { name: "amount", label: "Montant TTC", type: "money", min: 0, required: true },
      { name: "notes", label: "Notes", type: "textarea", wide: true },
    ],
  },
  categories: {
    table: "categories", singular: "catégorie", plural: "Catégories", feminine: true, orderBy: { column: "sort_order", ascending: true },
    fields: [
      { name: "name", label: "Nom", type: "text", required: true },
      { name: "family", label: "Famille", type: "select", options: FAMILIES, required: true },
      { name: "direction", label: "Type", type: "select", required: true, options: opts({ in: "Encaissement", out: "Décaissement" }) },
      { name: "parent_id", label: "Catégorie parente (pour une sous-catégorie)", type: "ref", ref: "categories" },
      { name: "is_recurring", label: "Récurrente", type: "boolean", default: false },
      { name: "is_fixed", label: "Charge fixe", type: "boolean", default: false },
      { name: "vat_rate", label: "Taux de TVA par défaut (%)", type: "select", options: opts({ "0": "0 %", "2.1": "2,1 %", "5.5": "5,5 %", "10": "10 %", "20": "20 %" }) },
      { name: "accounting_account", label: "Compte comptable", type: "text" },
      { name: "monthly_budget", label: "Budget mensuel", type: "money", min: 0 },
      { name: "annual_budget", label: "Budget annuel", type: "money", min: 0 },
      { name: "is_active", label: "Active", type: "boolean", default: true },
    ],
  },
  bank_accounts: {
    table: "bank_accounts", singular: "compte bancaire", plural: "Comptes bancaires", orderBy: { column: "name", ascending: true },
    fields: [
      { name: "name", label: "Nom du compte", type: "text", required: true, placeholder: "ex. SG Compte courant pro" },
      { name: "bank_name", label: "Banque", type: "text", default: "Société Générale" },
      { name: "iban_last4", label: "IBAN (4 derniers caractères)", type: "text" },
      { name: "balance_mode", label: "Calcul du solde", type: "select", required: true, default: "calcule", options: opts({ calcule: "Solde initial + opérations importées", releve: "Dernier solde communiqué (relevé / Pennylane)" }) },
      { name: "initial_balance", label: "Solde initial", type: "money", required: true, default: 0 },
      { name: "initial_balance_date", label: "Date du solde initial", type: "date", required: true, help: "Solde en fin de journée à cette date ; les opérations postérieures s'y ajoutent" },
      { name: "reported_balance", label: "Dernier solde communiqué", type: "money" },
      { name: "is_active", label: "Actif", type: "boolean", default: true },
    ],
  },
  bank_transactions: {
    table: "bank_transactions", singular: "opération bancaire", plural: "Opérations bancaires", feminine: true, orderBy: { column: "operation_date", ascending: false },
    fields: [
      { name: "bank_account_id", label: "Compte", type: "ref", ref: "bank_accounts", required: true },
      { name: "operation_date", label: "Date d'opération", type: "date", required: true },
      { name: "value_date", label: "Date de valeur", type: "date" },
      { name: "label", label: "Libellé", type: "text", required: true },
      { name: "amount", label: "Montant (+ crédit / − débit)", type: "money", required: true },
      { name: "category_id", label: "Catégorie", type: "ref", ref: "categories" },
      { name: "supplier_id", label: "Fournisseur", type: "ref", ref: "suppliers" },
      { name: "notes", label: "Notes", type: "textarea", wide: true },
    ],
  },
  financial_events: {
    table: "financial_events", singular: "mouvement prévu", plural: "Mouvements prévus", orderBy: { column: "planned_date", ascending: true },
    fields: [
      { name: "label", label: "Libellé", type: "text", required: true },
      { name: "direction", label: "Sens", type: "select", required: true, options: opts({ out: "Décaissement", in: "Encaissement" }) },
      { name: "planned_amount", label: "Montant prévu (TTC)", type: "money", min: 0, required: true },
      { name: "planned_date", label: "Date prévue", type: "date", required: true },
      { name: "category_id", label: "Catégorie", type: "ref", ref: "categories" },
      { name: "supplier_id", label: "Fournisseur", type: "ref", ref: "suppliers" },
      { name: "reliability", label: "Fiabilité", type: "select", required: true, default: "confirme", options: opts({ confirme: "Confirmé", estime: "Estimation" }) },
      { name: "status", label: "Statut", type: "select", options: EVENT_STATUSES, default: "confirme" },
      { name: "actual_date", label: "Date réelle", type: "date" },
      { name: "actual_amount", label: "Montant réel", type: "money", min: 0 },
      { name: "notes", label: "Notes", type: "textarea", wide: true },
    ],
  },
  revenue_daily: {
    table: "revenue_daily", singular: "chiffre d'affaires du jour", plural: "CA quotidien", orderBy: { column: "date", ascending: false },
    fields: [
      { name: "date", label: "Date", type: "date", required: true },
      { name: "cb_amount", label: "Carte bancaire (TTC)", type: "money", min: 0, default: 0 },
      { name: "cash_amount", label: "Espèces (TTC)", type: "money", min: 0, default: 0 },
      { name: "meal_voucher_amount", label: "Titres-restaurant (TTC)", type: "money", min: 0, default: 0 },
      { name: "other_amount", label: "Autres (TTC)", type: "money", min: 0, default: 0 },
      { name: "vat_amount", label: "TVA collectée (ticket Z)", type: "money", min: 0, help: "Laisser vide pour l'estimer au taux moyen" },
      { name: "covers", label: "Couverts", type: "integer", min: 0 },
      { name: "notes", label: "Notes", type: "textarea", wide: true },
    ],
  },
  revenue_targets: {
    table: "revenue_targets", singular: "objectif mensuel", plural: "Objectifs de CA", orderBy: { column: "month", ascending: true },
    fields: [
      { name: "month", label: "Mois", type: "month", required: true },
      { name: "target_ttc", label: "Objectif CA TTC", type: "money", min: 0, required: true },
      { name: "notes", label: "Notes", type: "textarea", wide: true },
    ],
  },
  supplier_product_prices: {
    table: "supplier_product_prices", singular: "prix produit", plural: "Prix produits", orderBy: { column: "price_date", ascending: false },
    fields: [
      { name: "product_name", label: "Produit", type: "text", required: true, placeholder: "ex. Lait entier bio" },
      { name: "supplier_id", label: "Fournisseur", type: "ref", ref: "suppliers", required: true },
      { name: "unit", label: "Unité", type: "select", default: "kg", options: opts({ kg: "kg", L: "litre", piece: "pièce", bouteille: "bouteille", carton: "carton", lot: "lot" }) },
      { name: "unit_price_ht", label: "Prix unitaire HT", type: "money", min: 0, required: true },
      { name: "price_date", label: "Date du prix", type: "date", required: true },
      { name: "notes", label: "Notes", type: "textarea", wide: true },
    ],
  },
  forecast_scenarios: {
    table: "forecast_scenarios", singular: "scénario", plural: "Scénarios", orderBy: { column: "name", ascending: true },
    fields: [
      { name: "name", label: "Nom", type: "text", required: true },
      { name: "kind", label: "Type", type: "select", required: true, default: "personnalise", options: opts({ prudent: "Prudent", realiste: "Réaliste", optimiste: "Optimiste", personnalise: "Personnalisé" }) },
      { name: "revenue_factor", label: "Coefficient de CA (1 = objectif)", type: "number", min: 0, max: 3, required: true, default: 1 },
      { name: "extra_expense_pct", label: "Majoration des dépenses estimées (%)", type: "number", min: -50, max: 200, default: 0 },
      { name: "extra_expense_monthly", label: "Dépense supplémentaire par mois", type: "money", default: 0 },
      { name: "supplier_delay_days", label: "Report des paiements fournisseurs (jours)", type: "integer", min: -60, max: 120, default: 0 },
      { name: "customer_delay_days", label: "Retard des encaissements (jours)", type: "integer", min: 0, max: 120, default: 0 },
      { name: "is_default", label: "Scénario par défaut", type: "boolean", default: false },
    ],
  },
};

export type ResourceName = keyof typeof RESOURCES;
