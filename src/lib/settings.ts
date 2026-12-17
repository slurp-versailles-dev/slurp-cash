import { z } from "zod";

/** Paramètres de l'établissement (colonne companies.settings). Toutes les valeurs ont un défaut raisonnable. */
export const companySettingsSchema = z.object({
  min_balance_threshold: z.number().min(0).default(5000),
  vigilance_threshold: z.number().min(0).default(10000),
  vat_regime: z.enum(["reel_normal_mensuel", "reel_normal_trimestriel", "reel_simplifie"]).default("reel_normal_mensuel"),
  vat_payment_day: z.number().int().min(1).max(31).default(20),
  average_sales_vat_rate: z.number().min(0).max(20).default(10.5),
  urssaf_day: z.number().int().min(1).max(31).default(15),
  default_monthly_revenue_ttc: z.number().min(0).default(0),
  weekday_weights: z.array(z.number().min(0)).length(7).default([0.8, 0.9, 1, 1, 1.3, 1.6, 1.4]),
  seasonality: z.array(z.number().min(0)).length(12).default([0.85, 0.85, 0.95, 1, 1.05, 1.1, 1.05, 0.75, 1.05, 1.05, 1.05, 1.25]),
  payment_mix: z
    .object({ cb: z.number().min(0).max(1), cash: z.number().min(0).max(1), meal_voucher: z.number().min(0).max(1), other: z.number().min(0).max(1) })
    .default({ cb: 0.82, cash: 0.06, meal_voucher: 0.08, other: 0.04 }),
  cb_delay_business_days: z.number().int().min(0).max(10).default(1),
  cb_commission_pct: z.number().min(0).max(10).default(1.2),
  meal_voucher_delay_days: z.number().int().min(0).max(90).default(21),
  meal_voucher_commission_pct: z.number().min(0).max(15).default(4),
  cash_deposit_weekday: z.number().int().min(1).max(7).default(1),
  forecast_horizon_days: z.number().int().min(30).max(730).default(400),
});

export type CompanySettings = z.infer<typeof companySettingsSchema>;

export function readSettings(raw: unknown): CompanySettings {
  const parsed = companySettingsSchema.safeParse(raw ?? {});
  if (parsed.success) return parsed.data;
  // Valeurs invalides : on ignore uniquement les clés fautives.
  const base = companySettingsSchema.parse({});
  const obj = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  for (const key of Object.keys(base) as (keyof CompanySettings)[]) {
    const single = companySettingsSchema.shape[key].safeParse(obj[key]);
    if (single.success) (base as Record<string, unknown>)[key] = single.data;
  }
  return base;
}
