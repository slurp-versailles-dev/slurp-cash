import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { toEuros } from "../money";
import { buildForecast, loadScenarios, toScenarioParams } from "./forecast";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Db = SupabaseClient<any, any, any>;

/** Archive la prévision du jour (un scénario) pour la comparer plus tard au réalisé. */
export async function archiveForecast(db: Db, companyId: string, scenarioId: string | null, userId: string | null) {
  const scenarios = await loadScenarios(db, companyId);
  const s = scenarios.find((x) => x.id === scenarioId) ?? scenarios.find((x) => x.is_default);
  const { forecast } = await buildForecast(db, companyId, { scenario: toScenarioParams(s) });
  const { error } = await db.from("cash_forecasts").insert({
    company_id: companyId,
    scenario_id: s?.id ?? null,
    scenario_kind: s?.kind ?? "realiste",
    reference_date: forecast.referenceDate,
    reference_balance: toEuros(forecast.referenceBalance),
    horizons: Object.fromEntries(Object.entries(forecast.horizons).map(([k, v]) => [k, toEuros(v)])),
    series: forecast.days.filter((_, i) => i % 7 === 0 || i < 31).map((d) => ({ d: d.date, c: toEuros(d.closing) })),
    created_by: userId,
  });
  if (error) throw new Error(error.message);
}
