import type { Metadata } from "next";
import { TrendingUp } from "lucide-react";
import { getContext } from "@/lib/context";
import { addDays, todayParis } from "@/lib/dates";
import { PageHeader, DataNotice } from "@/components/ui";
import { ForecastTabs } from "../tabs";
import { EventsTable } from "@/components/events-table";
import { RecomputeButton } from "@/components/recompute-button";

export const metadata: Metadata = { title: "Mouvements prévus" };

export default async function EventsPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const sp = await searchParams;
  const ctx = await getContext();
  const today = todayParis();
  const { data } = await ctx.supabase.from("financial_events").select("*, category:categories(name), supplier:suppliers(name)").eq("company_id", ctx.company.id).gte("planned_date", addDays(today, -120)).lte("planned_date", addDays(today, 400)).order("planned_date").limit(5000);
  return (
    <div>
      <PageHeader icon={TrendingUp} title="Mouvements prévus" subtitle="Chaque mouvement a une date prévue et réelle, un montant prévu et réel, une catégorie, un statut, une source et un niveau de fiabilité." actions={<RecomputeButton />} />
      <ForecastTabs current="mouvements" />
      <DataNotice>Les mouvements issus des factures, abonnements, salaires, emprunts, TVA et CA sont recalculés automatiquement. Si vous en modifiez un, il est verrouillé et conservé tel quel. Toute modification est historisée.</DataNotice>
      <EventsTable rows={(data ?? []).map((e) => ({ ...e, signed_amount: (e.direction === "in" ? 1 : -1) * Number(e.actual_amount ?? e.planned_amount) }))} initialQuery={sp.q} />
    </div>
  );
}
