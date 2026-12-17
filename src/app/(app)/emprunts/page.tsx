import type { Metadata } from "next";
import { HandCoins } from "lucide-react";
import { getContext } from "@/lib/context";
import { addMonths, todayParis } from "@/lib/dates";
import { formatEUR, toCents, toEuros } from "@/lib/money";
import { Kpi, PageHeader } from "@/components/ui";
import { DataTable } from "@/components/data-table";

export const metadata: Metadata = { title: "Emprunts" };

export default async function LoansPage() {
  const ctx = await getContext();
  const today = todayParis();
  const [loans, inst] = await Promise.all([
    ctx.supabase.from("loans").select("*").eq("company_id", ctx.company.id).order("first_installment_date"),
    ctx.supabase.from("loan_installments").select("loan_id, due_date, principal_amount, interest_amount, insurance_amount, total_amount, remaining_principal, status").eq("company_id", ctx.company.id).order("due_date"),
  ]);
  const all = inst.data ?? [];
  const isOpen = (s: string) => !["paye", "annule"].includes(s);
  const rows = (loans.data ?? []).map((l) => {
    const mine = all.filter((i) => i.loan_id === l.id);
    const open = mine.filter((i) => isOpen(i.status));
    const next = open.find((i) => i.due_date >= today) ?? open[0];
    const remaining = toEuros(open.reduce((a, i) => a + toCents(Number(i.principal_amount)), 0));
    const interestLeft = toEuros(open.reduce((a, i) => a + toCents(Number(i.interest_amount)), 0));
    return { ...l, remaining, interest_left: interestLeft, next_date: next?.due_date ?? null, next_amount: next ? Number(next.total_amount) : null, end_date: mine.at(-1)?.due_date ?? null, left_count: open.length, active: l.is_active ? "oui" : "non" };
  });
  const in12 = addMonths(today, 12);
  const next12 = all.filter((i) => isOpen(i.status) && i.due_date >= today && i.due_date < in12);
  return (
    <div className="space-y-4">
      <PageHeader icon={HandCoins} title="Emprunts" subtitle="Tableau d'amortissement calculé automatiquement, ou importé depuis l'échéancier de la banque. Capital et intérêts sont toujours distingués." />
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <Kpi label="Capital restant dû" value={rows.reduce((a, r) => a + r.remaining, 0)} />
        <Kpi label="Mensualités / mois" value={rows.filter((r) => r.is_active).reduce((a, r) => a + (r.next_amount ?? 0), 0)} />
        <Kpi label="Remboursements 12 mois" value={next12.reduce((a, i) => a + Number(i.total_amount), 0)} hint={`dont intérêts ${formatEUR(next12.reduce((a, i) => a + Number(i.interest_amount), 0))}`} />
        <Kpi label="Intérêts restant à payer" value={rows.reduce((a, r) => a + r.interest_left, 0)} />
      </div>
      <DataTable resource="loans" rows={rows} createLabel="Nouvel emprunt" exportName="emprunts"
        columns={[
          { key: "label", label: "Emprunt", href: "/emprunts/{id}" },
          { key: "lender", label: "Banque", hideOnMobile: true },
          { key: "principal", label: "Montant emprunté", format: "money", align: "right", hideOnMobile: true },
          { key: "annual_rate", label: "Taux", format: "percent", hideOnMobile: true },
          { key: "remaining", label: "Capital restant", format: "money", align: "right" },
          { key: "next_date", label: "Prochaine échéance", format: "date" },
          { key: "next_amount", label: "Mensualité", format: "money", align: "right" },
          { key: "end_date", label: "Fin", format: "date", hideOnMobile: true },
          { key: "active", label: "Actif", format: "badge", badges: { oui: { label: "En cours", tone: "info" }, non: { label: "Clos" } } },
        ]}
        searchKeys={["label", "lender", "notes"]}
        emptyText="Ajoutez vos prêts (travaux, matériel, PGE…). Le tableau d'amortissement est généré automatiquement." />
    </div>
  );
}
