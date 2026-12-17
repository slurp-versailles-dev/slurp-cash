import type { Metadata } from "next";
import { FileText } from "lucide-react";
import { getContext } from "@/lib/context";
import { startOfMonth, todayParis, addDays } from "@/lib/dates";
import { toCents, toEuros } from "@/lib/money";
import { Card, DataNotice, Kpi, PageHeader } from "@/components/ui";
import { InvoicesTable } from "@/components/invoices-table";
import { Importer } from "@/components/importer";
import { extractionAvailable } from "@/lib/integrations/invoice-extraction";
import { InvoiceUpload } from "./upload";

export const metadata: Metadata = { title: "Factures" };

export default async function InvoicesPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  await searchParams;
  const ctx = await getContext();
  const today = todayParis();
  const { data } = await ctx.supabase.from("supplier_invoices").select("*, supplier:suppliers(name), category:categories(name)").eq("company_id", ctx.company.id).order("invoice_date", { ascending: false }).limit(2000);
  const rows = data ?? [];
  const open = rows.filter((r) => !r.is_credit_note && ["a_payer", "partiellement_payee", "brouillon"].includes(r.status));
  const rem = (r: (typeof rows)[number]) => toCents(Number(r.amount_ttc)) - toCents(Number(r.paid_amount));
  const sum = (list: typeof rows) => toEuros(list.reduce((a, r) => a + rem(r), 0));
  const late = open.filter((r) => r.expected_payment_date < today);
  const next7 = open.filter((r) => r.expected_payment_date >= today && r.expected_payment_date <= addDays(today, 7));
  const drafts = rows.filter((r) => r.status === "brouillon");
  const monthTotal = toEuros(rows.filter((r) => r.status !== "annulee" && r.invoice_date >= startOfMonth(today)).reduce((a, r) => a + (r.is_credit_note ? -1 : 1) * toCents(Number(r.amount_ttc)), 0));
  return (
    <div className="space-y-4">
      <PageHeader icon={FileText} title="Factures fournisseurs" subtitle="Montants TTC. Une facture n'est jamais considérée payée sans votre confirmation ou un rapprochement bancaire." />
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-5">
        <Kpi label="Reste à payer" value={sum(open)} hint={`${open.length} facture(s)`} />
        <Kpi label="En retard" value={sum(late)} tone={late.length ? "negative" : "neutral"} hint={`${late.length} facture(s)`} />
        <Kpi label="À payer sous 7 jours" value={sum(next7)} tone="warning" />
        <Kpi label="À vérifier" value={sum(drafts)} hint={`${drafts.length} brouillon(s)`} />
        <Kpi label="Facturé ce mois" value={monthTotal} />
      </div>
      {drafts.length > 0 && <DataNotice tone="warning">{drafts.length} facture(s) importée(s) restent « à vérifier ». Elles figurent dans les prévisions avec une fiabilité « estimée » tant que vous ne les validez pas.</DataNotice>}
      <InvoiceUpload extractionEnabled={extractionAvailable()} />
      <InvoicesTable rows={rows as never} />
      <Card title="Importer des factures (CSV ou Excel)" subtitle="Colonnes attendues : fournisseur, numéro, date, échéance, HT, TVA, TTC. Les fournisseurs inconnus sont créés. Les factures importées sont à payer, jamais payées.">
        <Importer kind="invoices" />
      </Card>
    </div>
  );
}
