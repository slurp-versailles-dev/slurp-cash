import type { Metadata } from "next";
import { Hammer } from "lucide-react";
import { getContext } from "@/lib/context";
import { addMonths, todayParis } from "@/lib/dates";
import { Kpi, PageHeader } from "@/components/ui";
import { DataTable } from "@/components/data-table";

export const metadata: Metadata = { title: "Investissements" };
const FIN = { fonds_propres: { label: "Fonds propres" }, emprunt: { label: "Emprunt", tone: "info" as const }, credit_bail: { label: "Crédit-bail", tone: "info" as const }, subvention: { label: "Subvention", tone: "positive" as const } };

export default async function InvestmentsPage() {
  const ctx = await getContext();
  const today = todayParis();
  const { data } = await ctx.supabase.from("investments").select("*, category:categories(name), supplier:suppliers(name), loan:loans(label)").eq("company_id", ctx.company.id).order("planned_date");
  const rows = (data ?? []).map((r) => ({ ...r, exceptional: r.is_exceptional ? "oui" : "non" }));
  const planned = rows.filter((r) => !["paye", "annule"].includes(r.status));
  const self = planned.filter((r) => r.financing === "fonds_propres");
  return (
    <div className="space-y-4">
      <PageHeader icon={Hammer} title="Investissements" subtitle="Travaux, matériel, mobilier. Un investissement financé par emprunt n'est sorti de la trésorerie que pour l'apport ; l'emprunt porte les mensualités." />
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <Kpi label="Investissements prévus (TTC)" value={planned.reduce((a, r) => a + Number(r.amount_ttc), 0)} hint={`${planned.length} projet(s)`} />
        <Kpi label="Sur fonds propres" value={self.reduce((a, r) => a + Number(r.amount_ttc), 0)} />
        <Kpi label="Dans les 6 prochains mois" value={planned.filter((r) => r.planned_date <= addMonths(today, 6)).reduce((a, r) => a + Number(r.amount_ttc), 0)} tone="warning" />
        <Kpi label="TVA récupérable" value={planned.reduce((a, r) => a + Number(r.vat_amount), 0)} hint="Déductible sur immobilisations" />
      </div>
      <DataTable resource="investments" rows={rows} createLabel="Nouvel investissement" exportName="investissements"
        columns={[
          { key: "label", label: "Investissement" },
          { key: "category.name", label: "Catégorie", hideOnMobile: true },
          { key: "supplier.name", label: "Fournisseur", hideOnMobile: true },
          { key: "planned_date", label: "Date prévue", format: "date" },
          { key: "amount_ht", label: "HT", format: "money", align: "right", hideOnMobile: true },
          { key: "amount_ttc", label: "TTC", format: "money", align: "right" },
          { key: "financing", label: "Financement", format: "badge", badges: FIN },
          { key: "loan.label", label: "Emprunt lié", hideOnMobile: true },
          { key: "status", label: "Statut", format: "status" },
        ]}
        filters={[{ key: "financing", label: "Financement", options: Object.entries(FIN).map(([value, v]) => ({ value, label: v.label })) }, { key: "exceptional", label: "Nature", options: [{ value: "oui", label: "Exceptionnel" }, { value: "non", label: "Courant" }] }]}
        searchKeys={["label", "category.name", "supplier.name", "notes"]}
        emptyText="Planifiez vos achats importants (machine à café, rénovation, terrasse…) pour mesurer leur impact sur la trésorerie." />
    </div>
  );
}
