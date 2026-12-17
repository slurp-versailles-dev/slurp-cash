import type { Metadata } from "next";
import { Building2 } from "lucide-react";
import { getContext } from "@/lib/context";
import { monthlyEquivalent } from "@/lib/services/dashboard";
import { FREQUENCIES, PAYMENT_METHODS } from "@/lib/resources";
import { Card, Kpi, Money, PageHeader } from "@/components/ui";
import { DataTable } from "@/components/data-table";

export const metadata: Metadata = { title: "Charges fixes" };
const freq = Object.fromEntries(FREQUENCIES.map((f) => [f.value, { label: f.label }]));
const methods = Object.fromEntries(PAYMENT_METHODS.map((f) => [f.value, { label: f.label }]));

export default async function FixedChargesPage() {
  const ctx = await getContext();
  const { data } = await ctx.supabase.from("recurring_expenses").select("*, category:categories(name), supplier:suppliers(name)").eq("company_id", ctx.company.id).order("name");
  const rows = (data ?? []).map((r) => ({ ...r, monthly_ttc: Math.round(monthlyEquivalent(Number(r.amount_ttc), r.frequency) * 100) / 100, kind: r.is_fixed ? "fixe" : "variable", active: r.is_active ? "oui" : "non" }));
  const active = rows.filter((r) => r.is_active);
  const m = (list: typeof rows, key: "amount_ht" | "amount_ttc") => list.reduce((a, r) => a + monthlyEquivalent(Number(r[key]), r.frequency), 0);
  const byCat = new Map<string, number>();
  for (const r of active) byCat.set(r.category?.name ?? "Sans catégorie", (byCat.get(r.category?.name ?? "Sans catégorie") ?? 0) + monthlyEquivalent(Number(r.amount_ttc), r.frequency));
  const cats = [...byCat.entries()].sort((a, b) => b[1] - a[1]);
  const total = m(active, "amount_ttc");
  return (
    <div className="space-y-4">
      <PageHeader icon={Building2} title="Charges fixes" subtitle="Loyer, énergie, assurances, honoraires… Chaque charge active génère automatiquement ses échéances dans les prévisions." />
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <Kpi label="Charges mensuelles TTC" value={total} />
        <Kpi label="Charges mensuelles HT" value={m(active, "amount_ht")} />
        <Kpi label="dont charges fixes (TTC)" value={m(active.filter((r) => r.is_fixed), "amount_ttc")} />
        <Kpi label="Coût annuel TTC" value={total * 12} />
      </div>
      {cats.length > 0 && (
        <Card title="Répartition mensuelle par catégorie (TTC)">
          <ul className="space-y-2 text-sm">
            {cats.map(([name, v]) => (
              <li key={name}>
                <div className="flex justify-between"><span>{name}</span><Money value={v} className="font-semibold" /></div>
                <div className="mt-1 h-1.5 rounded-full bg-forest-50"><div className="h-1.5 rounded-full bg-sage-500" style={{ width: `${total ? (v / total) * 100 : 0}%` }} /></div>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <DataTable resource="recurring_expenses" rows={rows} createLabel="Nouvelle charge" exportName="charges-fixes"
        columns={[
          { key: "name", label: "Charge" },
          { key: "category.name", label: "Catégorie", hideOnMobile: true },
          { key: "supplier.name", label: "Fournisseur", hideOnMobile: true },
          { key: "frequency", label: "Fréquence", format: "badge", badges: freq },
          { key: "day_of_month", label: "Jour", format: "number", hideOnMobile: true },
          { key: "payment_method", label: "Paiement", format: "badge", badges: methods, hideOnMobile: true },
          { key: "amount_ttc", label: "Montant TTC", format: "money", align: "right" },
          { key: "monthly_ttc", label: "Équiv. mensuel", format: "money", align: "right" },
          { key: "kind", label: "Nature", format: "badge", badges: { fixe: { label: "Fixe", tone: "info" }, variable: { label: "Variable", tone: "sage" } } },
          { key: "active", label: "Active", format: "badge", badges: { oui: { label: "Active", tone: "positive" }, non: { label: "Arrêtée" } } },
        ]}
        filters={[{ key: "kind", label: "Nature", options: [{ value: "fixe", label: "Fixe" }, { value: "variable", label: "Variable" }] }, { key: "active", label: "État", options: [{ value: "oui", label: "Actives" }, { value: "non", label: "Arrêtées" }] }]}
        searchKeys={["name", "category.name", "supplier.name", "notes"]}
        emptyText="Ajoutez vos charges récurrentes : loyer, électricité, assurance, expert-comptable, téléphone…" />
    </div>
  );
}
