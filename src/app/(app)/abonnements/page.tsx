import type { Metadata } from "next";
import { Repeat } from "lucide-react";
import { getContext } from "@/lib/context";
import { addDays, formatDate, todayParis } from "@/lib/dates";
import { monthlyEquivalent } from "@/lib/services/dashboard";
import { FREQUENCIES } from "@/lib/resources";
import { Badge, Card, Kpi, Money, PageHeader } from "@/components/ui";
import { DataTable } from "@/components/data-table";

export const metadata: Metadata = { title: "Abonnements" };
const freq = Object.fromEntries(FREQUENCIES.map((f) => [f.value, { label: f.label }]));

export default async function SubscriptionsPage() {
  const ctx = await getContext();
  const today = todayParis();
  const { data } = await ctx.supabase.from("subscriptions").select("*, category:categories(name), supplier:suppliers(name)").eq("company_id", ctx.company.id).order("next_debit_date");
  const rows = (data ?? []).map((r) => ({ ...r, monthly_ttc: Math.round(monthlyEquivalent(Number(r.amount_ttc), r.frequency) * 100) / 100, important: r.is_important ? "oui" : "non" }));
  const active = rows.filter((r) => r.status === "actif");
  const monthly = active.reduce((a, r) => a + monthlyEquivalent(Number(r.amount_ttc), r.frequency), 0);
  const byCat = new Map<string, number>();
  for (const r of active) byCat.set(r.category?.name ?? "Sans catégorie", (byCat.get(r.category?.name ?? "Sans catégorie") ?? 0) + monthlyEquivalent(Number(r.amount_ttc), r.frequency));
  const soon = active
    .flatMap((r) => [
      r.renewal_date ? { name: r.name, date: r.renewal_date as string, what: "Renouvellement" } : null,
      r.commitment_end_date ? { name: r.name, date: addDays(r.commitment_end_date, -(r.notice_days ?? 0)), what: "Dernier jour pour résilier" } : null,
    ])
    .filter((x): x is { name: string; date: string; what: string } => Boolean(x) && x!.date >= today && x!.date <= addDays(today, 90))
    .sort((a, b) => a.date.localeCompare(b.date));
  return (
    <div className="space-y-4">
      <PageHeader icon={Repeat} title="Abonnements" subtitle="Logiciels, caisse, TPE, télécom, musique, assurances… Chaque abonnement actif génère ses prélèvements prévus." />
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <Kpi label="Coût mensuel TTC" value={monthly} hint={`${active.length} abonnement(s) actif(s)`} />
        <Kpi label="Coût annuel TTC" value={monthly * 12} />
        <Kpi label="Non essentiels / mois" value={active.filter((r) => !r.is_important).reduce((a, r) => a + monthlyEquivalent(Number(r.amount_ttc), r.frequency), 0)} hint="Pistes d'économie" />
        <Kpi label="Prochains prélèvements (30 j)" value={active.filter((r) => r.next_debit_date >= today && r.next_debit_date <= addDays(today, 30)).reduce((a, r) => a + Number(r.amount_ttc), 0)} />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Coût mensuel par catégorie (TTC)">
          {byCat.size === 0 ? <p className="text-sm text-muted">Aucun abonnement actif.</p> : (
            <ul className="divide-y divide-forest-100 text-sm">{[...byCat.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => <li key={k} className="flex justify-between py-2"><span>{k}</span><Money value={v} className="font-semibold" /></li>)}</ul>
          )}
        </Card>
        <Card title="Échéances contractuelles (90 jours)">
          {soon.length === 0 ? <p className="text-sm text-muted">Aucun renouvellement ni fin d&apos;engagement dans les 90 prochains jours.</p> : (
            <ul className="divide-y divide-forest-100 text-sm">{soon.map((s) => <li key={s.name + s.what} className="flex items-center justify-between py-2"><span>{s.name}</span><span className="flex items-center gap-2"><Badge tone={s.what.startsWith("Dernier") ? "warning" : "info"}>{s.what}</Badge>{formatDate(s.date)}</span></li>)}</ul>
          )}
        </Card>
      </div>
      <DataTable resource="subscriptions" rows={rows} createLabel="Nouvel abonnement" exportName="abonnements"
        columns={[
          { key: "name", label: "Abonnement" },
          { key: "category.name", label: "Catégorie", hideOnMobile: true },
          { key: "frequency", label: "Fréquence", format: "badge", badges: freq },
          { key: "next_debit_date", label: "Prochain prélèvement", format: "date" },
          { key: "amount_ttc", label: "Montant TTC", format: "money", align: "right" },
          { key: "monthly_ttc", label: "Équiv. mensuel", format: "money", align: "right" },
          { key: "commitment_end_date", label: "Fin d'engagement", format: "date", hideOnMobile: true },
          { key: "important", label: "Essentiel", format: "badge", badges: { oui: { label: "Essentiel", tone: "info" }, non: { label: "Optionnel", tone: "sage" } }, hideOnMobile: true },
          { key: "status", label: "Statut", format: "status" },
        ]}
        filters={[{ key: "status", label: "Statut", options: [{ value: "actif", label: "Actif" }, { value: "suspendu", label: "Suspendu" }, { value: "resilie", label: "Résilié" }] }, { key: "important", label: "Essentiel", options: [{ value: "oui", label: "Essentiels" }, { value: "non", label: "Optionnels" }] }]}
        searchKeys={["name", "category.name", "supplier.name", "notes"]}
        emptyText="Ajoutez vos abonnements : logiciel de caisse, Pennylane, TPE, téléphone, musique d'ambiance…" />
    </div>
  );
}
