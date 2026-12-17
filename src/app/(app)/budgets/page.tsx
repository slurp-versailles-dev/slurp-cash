import type { Metadata } from "next";
import Link from "next/link";
import clsx from "clsx";
import { PiggyBank, ChevronLeft, ChevronRight } from "lucide-react";
import { getContext } from "@/lib/context";
import { addMonths, formatMonth, startOfMonth, todayParis } from "@/lib/dates";
import { loadMonthView } from "@/lib/services/treasury";
import { Card, Kpi, Money, PageHeader, buttonClass } from "@/components/ui";
import { DataTable } from "@/components/data-table";

export const metadata: Metadata = { title: "Budgets" };
const MONTHS = ["Annuel", "Janvier", "Février", "Mars", "Avril", "Mai", "Juin", "Juillet", "Août", "Septembre", "Octobre", "Novembre", "Décembre"];

export default async function BudgetsPage({ searchParams }: { searchParams: Promise<{ mois?: string }> }) {
  const sp = await searchParams;
  const ctx = await getContext();
  const today = todayParis();
  const month = sp.mois && /^\d{4}-\d{2}$/.test(sp.mois) ? `${sp.mois}-01` : startOfMonth(today);
  const [view, budgets] = await Promise.all([
    loadMonthView(ctx.supabase, ctx.company.id, month),
    ctx.supabase.from("budgets").select("*, category:categories(name)").eq("company_id", ctx.company.id).order("year", { ascending: false }),
  ]);
  const outRows = view.rows.filter((r) => r.direction === "out" && r.budget);
  const totalBudget = outRows.reduce((a, r) => a + r.budget, 0);
  const totalSpent = outRows.reduce((a, r) => a + r.real + r.remaining, 0);
  const over = outRows.filter((r) => r.real + r.remaining > r.budget * 1.0001);
  const rows = (budgets.data ?? []).map((b) => ({ ...b, period: MONTHS[b.month ?? 0] }));
  const prev = addMonths(month, -1).slice(0, 7), next = addMonths(month, 1).slice(0, 7);
  return (
    <div className="space-y-4">
      <PageHeader icon={PiggyBank} title="Budgets" subtitle="Budget par catégorie comparé au réalisé (banque) et au reste prévu du mois."
        actions={<div className="flex items-center gap-1"><Link className={buttonClass("ghost", "sm")} href={`/budgets?mois=${prev}`} aria-label="Mois précédent"><ChevronLeft className="size-4" /></Link><span className="min-w-32 text-center font-semibold capitalize">{formatMonth(month)}</span><Link className={buttonClass("ghost", "sm")} href={`/budgets?mois=${next}`} aria-label="Mois suivant"><ChevronRight className="size-4" /></Link></div>} />
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <Kpi label="Budget de dépenses du mois" value={totalBudget} />
        <Kpi label="Réalisé + reste prévu" value={totalSpent} />
        <Kpi label="Écart" value={totalBudget - totalSpent} tone={totalBudget - totalSpent < 0 ? "negative" : "positive"} />
        <Kpi label="Catégories en dépassement" value={null} text={String(over.length)} tone={over.length ? "negative" : "neutral"} hint={over.slice(0, 3).map((r) => r.name).join(", ") || "Aucune"} />
      </div>
      <Card title="Suivi par catégorie" bodyClassName="p-0">
        {view.rows.length === 0 ? <p className="p-5 text-sm text-muted">Aucun budget ni mouvement ce mois-ci. Définissez des budgets ci-dessous ou dans la fiche de chaque catégorie.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="bg-forest-50/70"><tr><th className="table-head">Catégorie</th><th className="table-head text-right">Budget</th><th className="table-head text-right">Réalisé</th><th className="table-head text-right">Reste prévu</th><th className="table-head text-right">Écart</th><th className="table-head">Consommation</th></tr></thead>
              <tbody className="divide-y divide-forest-100">
                {view.rows.map((r) => {
                  const used = r.budget ? (r.real + r.remaining) / r.budget : null;
                  const bad = r.gap !== null && r.gap < 0;
                  return (
                    <tr key={r.id}>
                      <td className="table-cell">{r.name}<span className="ml-1 text-xs text-muted">{r.direction === "in" ? "(recette)" : ""}</span></td>
                      <td className="table-cell text-right"><Money value={r.budget || null} /></td>
                      <td className="table-cell text-right"><Money value={r.real} /></td>
                      <td className="table-cell text-right"><Money value={r.remaining} /></td>
                      <td className={clsx("table-cell text-right font-semibold", bad ? "text-negative" : "text-positive")}>{r.gap === null ? "—" : <Money value={r.gap} sign />}</td>
                      <td className="table-cell w-40">{used !== null && <div className="h-2 rounded-full bg-forest-50"><div className={clsx("h-2 rounded-full", used > 1 ? (r.direction === "out" ? "bg-terra-500" : "bg-positive") : "bg-sage-500")} style={{ width: `${Math.min(100, used * 100)}%` }} /></div>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <DataTable resource="budgets" rows={rows} title="Budgets définis" createLabel="Nouveau budget" exportName="budgets"
        columns={[
          { key: "category.name", label: "Catégorie" },
          { key: "year", label: "Année", format: "number" },
          { key: "period", label: "Période" },
          { key: "amount", label: "Montant", format: "money", align: "right" },
        ]}
        searchKeys={["category.name", "period", "notes"]}
        emptyText="Un budget mensuel remplace, pour ce mois, le budget annuel divisé par 12." />
    </div>
  );
}
