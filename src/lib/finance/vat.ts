import { toCents, type Cents } from "../money";

/** Taux de TVA applicables à la restauration (CGI art. 278 et suivants). Paramétrables par catégorie. */
export const VAT_RATES = [
  { rate: 10, label: "10 % — restauration sur place et à emporter (consommation immédiate), boissons sans alcool servies" },
  { rate: 5.5, label: "5,5 % — produits alimentaires à emporter destinés à une consommation différée, achats alimentaires" },
  { rate: 20, label: "20 % — boissons alcoolisées, vente de vins, prestations et autres activités" },
  { rate: 2.1, label: "2,1 % — cas particuliers" },
  { rate: 0, label: "0 % — non soumis (assurances, frais bancaires…)" },
] as const;

export function vatFromHT(htCents: Cents, rate: number): Cents {
  return Math.round((htCents * rate) / 100);
}

/** Décompose un TTC en HT + TVA (la TVA est la différence pour garantir HT + TVA = TTC au centime). */
export function splitTTC(ttcCents: Cents, rate: number): { ht: Cents; vat: Cents; ttc: Cents } {
  const ht = Math.round((ttcCents * 100) / (100 + rate));
  return { ht, vat: ttcCents - ht, ttc: ttcCents };
}

export function fromHT(htCents: Cents, rate: number): { ht: Cents; vat: Cents; ttc: Cents } {
  const vat = vatFromHT(htCents, rate);
  return { ht: htCents, vat, ttc: htCents + vat };
}

/** Vérifie la cohérence HT + TVA = TTC (tolérance 1 centime). */
export function isConsistent(ht: number, vat: number, ttc: number): boolean {
  return Math.abs(toCents(ht) + toCents(vat) - toCents(ttc)) <= 1;
}

export interface VatPeriodAmounts {
  collected: Cents;
  deductibleGoods: Cents;
  deductibleAssets: Cents;
  creditCarriedForward: Cents;
}

/** TVA nette d'une période : positive = TVA à décaisser, négative = crédit de TVA. */
export function computeVatBalance(p: VatPeriodAmounts): { net: Cents; due: Cents; credit: Cents } {
  const net = p.collected - p.deductibleGoods - p.deductibleAssets - p.creditCarriedForward;
  return { net, due: Math.max(0, net), credit: Math.max(0, -net) };
}
