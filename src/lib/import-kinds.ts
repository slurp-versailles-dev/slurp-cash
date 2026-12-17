/** Formats d'import tabulaire (CSV / Excel) : champs cibles et indices de reconnaissance des en-têtes. */
export type ImportKind = "bank" | "invoices" | "revenue" | "loan_schedule";

export interface TargetField { key: string; label: string; required?: boolean; hint: RegExp }

export const IMPORT_KINDS: Record<ImportKind, { title: string; description: string; fields: TargetField[] }> = {
  bank: {
    title: "Relevé bancaire",
    description: "Export CSV ou Excel de votre banque (Société Générale : Comptes > Télécharger > CSV) ou de Pennylane. Les doublons sont ignorés automatiquement.",
    fields: [
      { key: "date", label: "Date d'opération", required: true, hint: /^(date( d'?op[ée]ration| comptable)?|date op\.?|op[ée]ration)$/i },
      { key: "valueDate", label: "Date de valeur", hint: /valeur/i },
      { key: "label", label: "Libellé", required: true, hint: /(libell[ée]|description|d[ée]tail|intitul[ée]|nature)/i },
      { key: "amount", label: "Montant signé (un seul champ)", hint: /^(montant|amount|montant \(eur\)|montant eur)$/i },
      { key: "debit", label: "Débit", hint: /d[ée]bit/i },
      { key: "credit", label: "Crédit", hint: /cr[ée]dit/i },
      { key: "reference", label: "Référence unique", hint: /(r[ée]f[ée]rence|^id$|identifiant)/i },
      { key: "balance", label: "Solde après opération", hint: /solde/i },
    ],
  },
  invoices: {
    title: "Factures fournisseurs",
    description: "Liste de factures (export comptable, tableau Excel). Chaque facture importée reste « à payer » : elle n'est jamais considérée comme payée sans confirmation.",
    fields: [
      { key: "supplier", label: "Fournisseur", required: true, hint: /(fournisseur|supplier|tiers|raison sociale)/i },
      { key: "invoice_number", label: "N° de facture", hint: /(n°|num[ée]ro|number|r[ée]f)/i },
      { key: "invoice_date", label: "Date de facture", required: true, hint: /^date( de)?( facture)?$/i },
      { key: "due_date", label: "Date d'échéance", hint: /([ée]ch[ée]ance|due|deadline)/i },
      { key: "amount_ht", label: "Montant HT", hint: /\bht\b|hors taxe/i },
      { key: "vat_amount", label: "TVA", hint: /^(tva|vat|taxe)$/i },
      { key: "amount_ttc", label: "Montant TTC", required: true, hint: /(ttc|total|montant)/i },
      { key: "category", label: "Catégorie", hint: /cat[ée]gorie/i },
    ],
  },
  revenue: {
    title: "Chiffre d'affaires quotidien",
    description: "Export de caisse (Popina : rapports > ventes par jour) ou tableau : un jour par ligne, montants TTC par moyen de paiement.",
    fields: [
      { key: "date", label: "Date", required: true, hint: /^(date|jour)$/i },
      { key: "cb", label: "CB TTC", hint: /(cb|carte)/i },
      { key: "cash", label: "Espèces TTC", hint: /(esp[èe]ces|cash)/i },
      { key: "meal_voucher", label: "Titres-restaurant TTC", hint: /(titre|ticket|tr\b|swile|edenred)/i },
      { key: "other", label: "Autres TTC", hint: /autre/i },
      { key: "total_ttc", label: "Total TTC (si pas de détail)", hint: /(total|ttc|ca)/i },
      { key: "vat", label: "TVA collectée", hint: /tva/i },
      { key: "covers", label: "Couverts", hint: /couvert/i },
    ],
  },
  loan_schedule: {
    title: "Échéancier bancaire d'un prêt",
    description: "Tableau d'amortissement fourni par la banque. Il remplace l'échéancier calculé (les échéances déjà payées sont conservées).",
    fields: [
      { key: "number", label: "N° d'échéance", hint: /(n°|num|rang|[ée]ch[ée]ance n)/i },
      { key: "due_date", label: "Date d'échéance", required: true, hint: /date/i },
      { key: "principal", label: "Capital amorti", required: true, hint: /(capital|amortissement)/i },
      { key: "interest", label: "Intérêts", required: true, hint: /int[ée]r[êe]t/i },
      { key: "insurance", label: "Assurance", hint: /assurance/i },
      { key: "remaining", label: "Capital restant dû", hint: /(restant|crd)/i },
    ],
  },
};

export function guessColumns(kind: ImportKind, headers: string[]): Record<string, string> {
  const used = new Set<string>();
  const out: Record<string, string> = {};
  for (const f of IMPORT_KINDS[kind].fields) {
    const h = headers.find((x) => !used.has(x) && f.hint.test(x.trim()));
    if (h) {
      out[f.key] = h;
      used.add(h);
    }
  }
  if (kind === "bank" && out.amount && (out.debit || out.credit)) delete out.amount;
  return out;
}
