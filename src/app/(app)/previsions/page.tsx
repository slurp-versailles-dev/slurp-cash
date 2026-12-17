import type { Metadata } from "next";
import { TrendingUp } from "lucide-react";
import { getContext } from "@/lib/context";
import { addDays, todayParis } from "@/lib/dates";
import { loadBalances, loadOpenEvents, loadScenarios } from "@/lib/services/forecast";
import { PageHeader } from "@/components/ui";
import { ForecastTabs } from "./tabs";
import { Simulator } from "./simulator";

export const metadata: Metadata = { title: "Prévisions" };

export default async function ForecastPage() {
  const ctx = await getContext();
  const today = todayParis();
  const [balances, events, scenarios, snaps] = await Promise.all([
    loadBalances(ctx.supabase, ctx.company.id),
    loadOpenEvents(ctx.supabase, ctx.company.id, addDays(today, -60), addDays(today, 366)),
    loadScenarios(ctx.supabase, ctx.company.id),
    ctx.supabase.from("cash_forecasts").select("id, scenario_kind, reference_date, reference_balance, horizons, series, created_at").eq("company_id", ctx.company.id).order("created_at", { ascending: false }).limit(24),
  ]);
  // Solde réel historique pour comparer prévisions archivées et réalisé.
  const oldest = snaps.data?.length ? snaps.data[snaps.data.length - 1].reference_date : today;
  const { data: txs } = await ctx.supabase.from("bank_transactions").select("operation_date, amount").eq("company_id", ctx.company.id).gt("operation_date", oldest).limit(20000);
  return (
    <div>
      <PageHeader icon={TrendingUp} title="Prévisions de trésorerie" subtitle="Solde prévisionnel = solde bancaire réel + encaissements futurs − décaissements futurs. Modifiez les hypothèses : l'impact est immédiat." />
      <ForecastTabs current="simulateur" />
      <Simulator today={today} referenceBalance={balances.total} accounts={balances.accounts.length} events={events} scenarios={scenarios} threshold={ctx.settings.min_balance_threshold} snapshots={(snaps.data ?? []) as never} transactions={(txs ?? []) as never} />
    </div>
  );
}
