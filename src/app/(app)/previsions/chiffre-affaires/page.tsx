import type { Metadata } from "next";
import { TrendingUp } from "lucide-react";
import { getContext } from "@/lib/context";
import { addDays, addMonths, endOfMonth, startOfMonth, todayParis } from "@/lib/dates";
import { monthlyTargetTTC } from "@/lib/finance/revenue";
import { toEuros } from "@/lib/money";
import { Card, PageHeader, DataNotice } from "@/components/ui";
import { TrendChart, SERIES } from "@/components/charts";
import { ForecastTabs } from "../tabs";
import { RevenueTables, RevenueSettingsForm } from "./client";

export const metadata: Metadata = { title: "Chiffre d'affaires" };

export default async function RevenuePage() {
  const ctx = await getContext();
  const today = todayParis();
  const [daily, targets] = await Promise.all([
    ctx.supabase.from("revenue_daily").select("*").eq("company_id", ctx.company.id).gte("date", addDays(today, -400)).order("date", { ascending: false }),
    ctx.supabase.from("revenue_targets").select("*").eq("company_id", ctx.company.id).order("month"),
  ]);
  const targetMap = new Map((targets.data ?? []).map((t) => [t.month.slice(0, 7), t]));
  const months = Array.from({ length: 15 }, (_, i) => startOfMonth(addMonths(today, i - 11))).map((m) => {
    const end = endOfMonth(m);
    return {
      key: m.slice(0, 7),
      reel: (daily.data ?? []).filter((r) => r.date >= m && r.date <= end).reduce((a, r) => a + Number(r.amount_ttc), 0),
      objectif: toEuros(monthlyTargetTTC(m.slice(0, 7), targetMap as never, ctx.settings)),
    };
  });
  return (
    <div>
      <PageHeader icon={TrendingUp} title="Chiffre d'affaires et saisonnalité" subtitle="Le CA prévu alimente les encaissements futurs, nets de commissions et aux dates réelles de reversement." />
      <ForecastTabs current="ca" />
      <DataNotice>Trois notions distinctes : le <strong>CA comptabilisé</strong> (ventes du jour), le <strong>CA encaissé</strong> (net de commissions CB et titres-restaurant) et les <strong>versements bancaires</strong> (visibles sur le relevé, à date de reversement).</DataNotice>
      <div className="grid gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2" title="CA réalisé et objectif (TTC)">
          <TrendChart data={months} height={260} series={[{ key: "reel", label: "CA réalisé", color: SERIES.realiste }, { key: "objectif", label: "Objectif / prévision", color: SERIES.prudent, dashed: true }]} />
        </Card>
        <Card title="Hypothèses de CA et d'encaissement"><RevenueSettingsForm settings={ctx.settings} /></Card>
      </div>
      <div className="mt-4"><RevenueTables daily={(daily.data ?? []) as never} targets={(targets.data ?? []) as never} /></div>
    </div>
  );
}
