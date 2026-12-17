import { isValidISODate } from "./dates";
import { toCents, toEuros, parseAmount } from "./money";
import type { FieldDef, ResourceDef } from "./resources";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export class ValidationError extends Error {
  constructor(public fieldErrors: Record<string, string>) {
    super(Object.values(fieldErrors)[0] ?? "Données invalides");
  }
}

function num(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  return parseAmount(String(v));
}

/**
 * Valide et normalise les valeurs d'un formulaire selon la définition de la ressource.
 * Ne retourne que les colonnes connues (aucune colonne arbitraire ne peut être écrite).
 */
export function validateResource(def: ResourceDef, input: Record<string, unknown>, partial = false): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const errors: Record<string, string> = {};
  const check = (f: FieldDef, present: boolean, value: unknown) => {
    if (!present && partial) return;
    const empty = value === null || value === undefined || value === "";
    if (empty) {
      if (f.required && f.type !== "boolean") errors[f.name] = `${f.label} est obligatoire.`;
      else out[f.name] = f.type === "boolean" ? Boolean(f.default ?? false) : null;
      return;
    }
    switch (f.type) {
      case "text": case "textarea": case "tel": {
        const s = String(value).trim().slice(0, f.type === "textarea" ? 5000 : 300);
        if (!s && f.required) errors[f.name] = `${f.label} est obligatoire.`;
        out[f.name] = s || null;
        if (f.name === "iban_last4" && s) {
          const last4 = s.replace(/\s/g, "").toUpperCase().slice(-4);
          if (!/^[0-9A-Z]{4}$/.test(last4)) errors[f.name] = "4 derniers caractères de l'IBAN attendus.";
          out[f.name] = last4;
        }
        break;
      }
      case "email": {
        const s = String(value).trim().toLowerCase();
        if (!EMAIL.test(s)) errors[f.name] = "Adresse email invalide.";
        out[f.name] = s;
        break;
      }
      case "integer": case "number": case "percent": case "money": {
        let n = num(value);
        if (n === null) { errors[f.name] = `${f.label} : nombre invalide.`; break; }
        if (f.type === "integer") n = Math.round(n);
        if (f.type === "money") n = toEuros(toCents(n));
        if (f.min !== undefined && n < f.min) errors[f.name] = `${f.label} doit être ≥ ${f.min}.`;
        if (f.max !== undefined && n > f.max) errors[f.name] = `${f.label} doit être ≤ ${f.max}.`;
        out[f.name] = n;
        break;
      }
      case "date": {
        const s = String(value).slice(0, 10);
        if (!isValidISODate(s)) errors[f.name] = `${f.label} : date invalide.`;
        out[f.name] = s;
        break;
      }
      case "month": {
        const s = String(value).slice(0, 7) + "-01";
        if (!isValidISODate(s)) errors[f.name] = `${f.label} : mois invalide.`;
        out[f.name] = s;
        break;
      }
      case "select": {
        const s = String(value);
        if (f.options && !f.options.some((o) => o.value === s)) errors[f.name] = `${f.label} : valeur non autorisée.`;
        out[f.name] = f.name === "month" || f.name === "delivery_weekday" ? Number(s) : f.name === "vat_rate" ? Number(s) : s;
        break;
      }
      case "boolean":
        out[f.name] = value === true || value === "true" || value === "on" || value === 1;
        break;
      case "ref": {
        const s = String(value);
        if (!UUID.test(s)) errors[f.name] = `${f.label} : sélection invalide.`;
        out[f.name] = s;
        break;
      }
    }
  };

  for (const f of def.fields) {
    if (f.type === "amounts" && f.amounts) {
      const { ht, vat, ttc } = f.amounts;
      const present = ht in input || ttc in input;
      if (!present && partial) continue;
      const h = num(input[ht]);
      const v = num(input[vat]) ?? 0;
      const t = num(input[ttc]);
      if (h === null && t === null) { errors[ttc] = "Montant obligatoire."; continue; }
      const htC = h !== null ? toCents(h) : toCents(t!) - toCents(v);
      const vatC = toCents(v);
      const ttcC = t !== null ? toCents(t) : htC + vatC;
      if (htC < 0 || vatC < 0 || ttcC < 0) errors[ttc] = "Les montants doivent être positifs (utilisez « Avoir » pour un avoir).";
      if (Math.abs(htC + vatC - ttcC) > 1) errors[ttc] = "Incohérence : HT + TVA doit être égal au TTC.";
      out[ht] = toEuros(htC);
      out[vat] = toEuros(vatC);
      out[ttc] = toEuros(htC + vatC);
      continue;
    }
    check(f, f.name in input, input[f.name]);
  }
  if (Object.keys(errors).length) throw new ValidationError(errors);
  return out;
}
