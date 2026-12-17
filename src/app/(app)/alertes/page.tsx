import type { Metadata } from "next";
import { BellRing } from "lucide-react";
import { getContext } from "@/lib/context";
import { PageHeader, Tabs } from "@/components/ui";
import { RecomputeButton } from "@/components/recompute-button";
import { AlertsBoard, RulesEditor } from "./client";

export const metadata: Metadata = { title: "Alertes" };

export default async function AlertsPage({ searchParams }: { searchParams: Promise<{ onglet?: string }> }) {
  const sp = await searchParams;
  const tab = sp.onglet === "regles" ? "regles" : sp.onglet === "historique" ? "historique" : "actives";
  const ctx = await getContext();
  const [alerts, rules] = await Promise.all([
    tab === "regles"
      ? Promise.resolve({ data: [] })
      : ctx.supabase.from("alerts").select("*").eq("company_id", ctx.company.id).in("status", tab === "actives" ? ["active", "lue"] : ["resolue", "ignoree"]).order("created_at", { ascending: false }).limit(300),
    ctx.supabase.from("alert_rules").select("*").eq("company_id", ctx.company.id).order("label"),
  ]);
  return (
    <div className="space-y-4">
      <PageHeader icon={BellRing} title="Alertes" subtitle="Recalculées à chaque modification et chaque matin. Les notifications par e-mail seront activables par règle." actions={<RecomputeButton />} />
      <Tabs current={tab} items={[{ key: "actives", label: "À traiter", href: "/alertes" }, { key: "historique", label: "Historique", href: "/alertes?onglet=historique" }, { key: "regles", label: "Règles et seuils", href: "/alertes?onglet=regles" }]} />
      {tab === "regles" ? <RulesEditor rules={(rules.data ?? []) as never} canEdit={ctx.isAdmin || ctx.role === "dirigeant"} /> : <AlertsBoard alerts={(alerts.data ?? []) as never} history={tab === "historique"} />}
    </div>
  );
}
