import type { Metadata } from "next";
import { Users } from "lucide-react";
import { getContext } from "@/lib/context";
import { addMonths, startOfMonth, todayParis } from "@/lib/dates";
import { DataNotice, Kpi, PageHeader } from "@/components/ui";
import { DataTable } from "@/components/data-table";

export const metadata: Metadata = { title: "Personnel" };

export default async function StaffPage() {
  const ctx = await getContext();
  const today = todayParis();
  const from = startOfMonth(addMonths(today, -6));
  const [emp, pay, soc] = await Promise.all([
    ctx.supabase.from("employees").select("*").eq("company_id", ctx.company.id).order("last_name"),
    ctx.supabase.from("payroll_forecasts").select("*, employee:employees(first_name, last_name)").eq("company_id", ctx.company.id).gte("period_month", from).order("period_month", { ascending: false }),
    ctx.supabase.from("social_contributions").select("*").eq("company_id", ctx.company.id).gte("due_date", from).order("due_date", { ascending: false }),
  ]);
  const employees = (emp.data ?? []).map((e) => ({
    ...e,
    full_name: `${e.first_name} ${e.last_name ?? ""}`.trim(),
    total_cost: Number(e.gross_monthly ?? 0) + Number(e.employer_charges_monthly ?? 0) + Number(e.other_monthly_costs ?? 0),
    active: e.is_active ? "oui" : "non",
  }));
  const active = employees.filter((e) => e.is_active);
  const payroll = (pay.data ?? []).map((p) => ({ ...p, employee_name: p.employee ? `${p.employee.first_name} ${p.employee.last_name ?? ""}`.trim() : "—" }));
  const net = active.reduce((a, e) => a + Number(e.net_monthly ?? 0), 0);
  const employer = active.reduce((a, e) => a + Number(e.employer_charges_monthly ?? 0), 0);
  const total = active.reduce((a, e) => a + e.total_cost, 0);
  return (
    <div className="space-y-4">
      <PageHeader icon={Users} title="Personnel" subtitle="Salaires nets versés en fin de mois, charges sociales à leurs échéances. Les montants mensuels alimentent les prévisions." />
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <Kpi label="Salaires nets / mois" value={net} hint={`${active.length} salarié(s) actif(s)`} />
        <Kpi label="Charges patronales / mois" value={employer} />
        <Kpi label="Coût total employeur / mois" value={total} />
        <Kpi label="Coût annuel estimé" value={total * 12} />
      </div>
      <DataNotice>Les charges sociales sont estimées à partir des fiches salariés tant qu&apos;aucune échéance réelle (URSSAF, retraite…) n&apos;est saisie pour le mois. Dès qu&apos;un montant réel est saisi, il remplace l&apos;estimation.</DataNotice>
      <DataTable resource="employees" rows={employees} title="Salariés" createLabel="Nouveau salarié" exportName="salaries"
        columns={[
          { key: "full_name", label: "Nom" },
          { key: "job_title", label: "Poste", hideOnMobile: true },
          { key: "contract_type", label: "Contrat", hideOnMobile: true },
          { key: "net_monthly", label: "Net", format: "money", align: "right" },
          { key: "gross_monthly", label: "Brut", format: "money", align: "right", hideOnMobile: true },
          { key: "employer_charges_monthly", label: "Charges patronales", format: "money", align: "right", hideOnMobile: true },
          { key: "total_cost", label: "Coût total", format: "money", align: "right" },
          { key: "active", label: "Actif", format: "badge", badges: { oui: { label: "Actif", tone: "positive" }, non: { label: "Sorti" } } },
        ]}
        filters={[{ key: "active", label: "État", options: [{ value: "oui", label: "Actifs" }, { value: "non", label: "Sortis" }] }]}
        searchKeys={["full_name", "job_title", "contract_type"]}
        emptyText="Ajoutez vos salariés (et la rémunération du dirigeant si elle est versée) pour prévoir salaires et charges." />
      <DataTable resource="payroll_forecasts" rows={payroll} title="Ajustements de paie (primes, heures sup., congés)" createLabel="Nouvel ajustement" exportName="paie"
        columns={[
          { key: "employee_name", label: "Salarié" },
          { key: "period_month", label: "Mois", format: "date" },
          { key: "net", label: "Net", format: "money", align: "right" },
          { key: "bonus", label: "Primes", format: "money", align: "right", hideOnMobile: true },
          { key: "overtime", label: "Heures sup.", format: "money", align: "right", hideOnMobile: true },
          { key: "employer_charges", label: "Charges patronales", format: "money", align: "right", hideOnMobile: true },
          { key: "payment_date", label: "Versement", format: "date" },
          { key: "status", label: "Statut", format: "status" },
        ]}
        searchKeys={["employee_name", "notes"]}
        emptyText="Sans ajustement, la paie prévue reprend le salaire habituel de chaque fiche salarié." />
      <DataTable resource="social_contributions" rows={(soc.data ?? []) as never} title="Charges sociales (URSSAF, retraite, mutuelle…)" createLabel="Nouvelle échéance" exportName="charges-sociales"
        columns={[
          { key: "organism", label: "Organisme" },
          { key: "period_month", label: "Période", format: "date" },
          { key: "due_date", label: "Échéance", format: "date" },
          { key: "amount", label: "Montant", format: "money", align: "right" },
          { key: "is_estimate", label: "Estimation", format: "bool", hideOnMobile: true },
          { key: "status", label: "Statut", format: "status" },
        ]}
        searchKeys={["organism", "notes"]}
        emptyText="Saisissez les montants réels de vos déclarations sociales pour remplacer les estimations." />
    </div>
  );
}
