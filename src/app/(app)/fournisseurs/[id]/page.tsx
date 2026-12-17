import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Truck, Mail, Phone } from "lucide-react";
import { getContext } from "@/lib/context";
import { addMonths, endOfMonth, startOfMonth, todayParis } from "@/lib/dates";
import { PAYMENT_TERM_LABELS } from "@/lib/finance/payment-terms";
import { Card, Kpi, LinkButton, PageHeader } from "@/components/ui";
import { FlowsChart } from "@/components/charts";
import { InvoicesTable } from "@/components/invoices-table";
import { PricesTable } from "../prix/table";

export const metadata: Metadata = { title: "Fiche fournisseur" };

export default async function SupplierPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const ctx = await getContext();
  const today = todayParis();
  const [{ data: s }, { data: invoices }, { data: prices }] = await Promise.all([
    ctx.supabase.from("suppliers").select("*, category:categories(name)").eq("id", id).eq("company_id", ctx.company.id).single(),
    ctx.supabase.from("supplier_invoices").select("*, supplier:suppliers(name), category:categories(name)").eq("supplier_id", id).eq("company_id", ctx.company.id).order("invoice_date", { ascending: false }),
    ctx.supabase.from("supplier_product_prices").select("*, supplier:suppliers(name)").eq("supplier_id", id).eq("company_id", ctx.company.id).order("price_date", { ascending: false }),
  ]);
  if (!s) notFound();
  const inv = invoices ?? [];
  const sum = (f: (i: (typeof inv)[number]) => boolean) => inv.filter((i) => i.status !== "annulee" && f(i)).reduce((a, i) => a + (i.is_credit_note ? -1 : 1) * Number(i.amount_ttc), 0);
  const open = inv.filter((i) => ["a_payer", "partiellement_payee", "brouillon"].includes(i.status) && !i.is_credit_note);
  const months = Array.from({ length: 12 }, (_, k) => startOfMonth(addMonths(today, k - 11))).map((m) => ({ key: m.slice(0, 7), inflows: 0, outflows: sum((i) => i.invoice_date >= m && i.invoice_date <= endOfMonth(m)) }));
  return (
    <div className="space-y-4">
      <PageHeader icon={Truck} title={s.name} subtitle={<>{s.category?.name ?? "Sans catégorie"} · {PAYMENT_TERM_LABELS[s.payment_term as keyof typeof PAYMENT_TERM_LABELS]}{s.payment_term === "personnalise" && s.payment_delay_days ? ` (${s.payment_delay_days} j)` : ""}{s.debit_day ? ` · prélèvement le ${s.debit_day}` : ""}</>} actions={<LinkButton href="/fournisseurs">Tous les fournisseurs</LinkButton>} />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Kpi label="Dépenses du mois" value={sum((i) => i.invoice_date >= startOfMonth(today))} />
        <Kpi label="Dépenses de l'année" value={sum((i) => i.invoice_date >= `${today.slice(0, 4)}-01-01`)} />
        <Kpi label="Factures à payer" value={open.reduce((a, i) => a + Number(i.amount_ttc) - Number(i.paid_amount), 0)} hint={`${open.length} facture(s)`} />
        <Kpi label="En retard" value={open.filter((i) => (i.due_date ?? i.expected_payment_date) < today).reduce((a, i) => a + Number(i.amount_ttc) - Number(i.paid_amount), 0)} tone="negative" />
        <Kpi label="Factures payées" value={sum((i) => i.status === "payee")} hint={`${inv.filter((i) => i.status === "payee").length} facture(s)`} />
        <Kpi label="Commande moyenne" value={s.avg_order_amount ?? (inv.length ? sum(() => true) / inv.length : null)} />
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Contact">
          <dl className="space-y-2 text-sm">
            <div><dt className="label">Contact</dt><dd>{s.contact_name ?? "—"}</dd></div>
            <div className="flex items-center gap-2"><Mail className="size-4 text-sage-500" />{s.email ? <a className="hover:underline" href={`mailto:${s.email}`}>{s.email}</a> : "—"}</div>
            <div className="flex items-center gap-2"><Phone className="size-4 text-sage-500" />{s.phone ? <a className="hover:underline" href={`tel:${s.phone}`}>{s.phone}</a> : "—"}</div>
            <div><dt className="label">Fréquence de commande</dt><dd>{s.order_frequency ?? "—"}</dd></div>
            <div><dt className="label">Livraison</dt><dd>{s.delivery_weekday ? ["", "Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi", "Dimanche"][s.delivery_weekday] : "—"}</dd></div>
            <div><dt className="label">IBAN</dt><dd>{s.iban_last4 ? `•••• ${s.iban_last4}` : "—"}</dd></div>
            {s.notes && <div><dt className="label">Notes</dt><dd className="whitespace-pre-wrap">{s.notes}</dd></div>}
          </dl>
        </Card>
        <Card className="lg:col-span-2" title="Évolution des dépenses (12 mois)"><FlowsChart data={months} height={240} /></Card>
      </div>
      <InvoicesTable rows={inv as never} title="Historique des factures" createOverrides={{ supplier_id: id }} />
      <PricesTable rows={(prices ?? []) as never} createOverrides={{ supplier_id: id }} />
    </div>
  );
}
