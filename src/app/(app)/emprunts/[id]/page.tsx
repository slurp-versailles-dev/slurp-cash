import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { HandCoins } from "lucide-react";
import { getContext } from "@/lib/context";
import { todayParis } from "@/lib/dates";
import { toCents, toEuros } from "@/lib/money";
import { Card, DataNotice, Kpi, LinkButton, PageHeader } from "@/components/ui";
import { DataTable } from "@/components/data-table";
import { Importer } from "@/components/importer";
import { PrintButton } from "@/components/print-button";

export const metadata: Metadata = { title: "Détail de l'emprunt" };

export default async function LoanPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const ctx = await getContext();
  const today = todayParis();
  const [{ data: loan }, { data: inst }] = await Promise.all([
    ctx.supabase.from("loans").select("*").eq("id", id).eq("company_id", ctx.company.id).single(),
    ctx.supabase.from("loan_installments").select("*").eq("loan_id", id).eq("company_id", ctx.company.id).order("installment_number"),
  ]);
  if (!loan) notFound();
  const rows = (inst ?? []).map((i) => ({ ...i, past: i.due_date < today ? "passee" : "a_venir" }));
  const sum = (k: "principal_amount" | "interest_amount" | "insurance_amount" | "total_amount", f: (i: (typeof rows)[number]) => boolean = () => true) => toEuros(rows.filter(f).reduce((a, i) => a + toCents(Number(i[k])), 0));
  const open = (i: (typeof rows)[number]) => !["paye", "annule"].includes(i.status);
  const paidPrincipal = sum("principal_amount", (i) => i.status === "paye");
  return (
    <div className="space-y-4">
      <PageHeader icon={HandCoins} title={loan.label} subtitle={`${loan.lender ?? "Banque non renseignée"} · ${Number(loan.annual_rate).toString().replace(".", ",")} % · ${loan.duration_months} mois · échéancier ${loan.schedule_source === "importe" ? "importé de la banque" : "calculé"}`}
        actions={<><PrintButton /><LinkButton href="/emprunts">Tous les emprunts</LinkButton></>} />
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-5">
        <Kpi label="Montant emprunté" value={Number(loan.principal)} />
        <Kpi label="Capital restant dû" value={sum("principal_amount", open)} />
        <Kpi label="Capital remboursé" value={paidPrincipal} />
        <Kpi label="Coût total des intérêts" value={sum("interest_amount")} />
        <Kpi label="Assurance totale" value={sum("insurance_amount")} />
      </div>
      {rows.length === 0 && <DataNotice tone="warning">Aucune échéance : vérifiez le montant, le taux, la durée et la date de première échéance de l&apos;emprunt.</DataNotice>}
      <DataTable rows={rows} title="Tableau d'amortissement" exportName={`amortissement-${loan.label}`} pageSize={60} allowCreate={false} allowEdit={false} allowDelete={false}
        columns={[
          { key: "installment_number", label: "N°", format: "number" },
          { key: "due_date", label: "Échéance", format: "date" },
          { key: "principal_amount", label: "Capital", format: "money", align: "right" },
          { key: "interest_amount", label: "Intérêts", format: "money", align: "right" },
          { key: "insurance_amount", label: "Assurance", format: "money", align: "right", hideOnMobile: true },
          { key: "total_amount", label: "Total", format: "money", align: "right" },
          { key: "remaining_principal", label: "Capital restant", format: "money", align: "right" },
          { key: "status", label: "Statut", format: "status" },
        ]}
        filters={[{ key: "past", label: "Période", options: [{ value: "a_venir", label: "À venir" }, { value: "passee", label: "Passées" }] }]}
        searchKeys={["due_date"]} />
      <Card title="Importer l'échéancier de la banque" subtitle="CSV ou Excel avec date, capital, intérêts, assurance, total et capital restant. Remplace les échéances non payées du calcul automatique.">
        <Importer kind="loan_schedule" defaultLoanId={id} />
      </Card>
    </div>
  );
}
