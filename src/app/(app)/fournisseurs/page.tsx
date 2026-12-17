import type { Metadata } from "next";
import { Truck } from "lucide-react";
import { getContext } from "@/lib/context";
import { addDays, startOfMonth, todayParis } from "@/lib/dates";
import { Card, LinkButton, Money, PageHeader, Tabs } from "@/components/ui";
import { SuppliersTable } from "./table";

export const metadata: Metadata = { title: "Fournisseurs" };

export default async function SuppliersPage() {
  const ctx = await getContext();
  const today = todayParis();
  const yearStart = `${today.slice(0, 4)}-01-01`;
  const [sup, inv] = await Promise.all([
    ctx.supabase.from("suppliers").select("*, category:categories(name)").eq("company_id", ctx.company.id).order("name"),
    ctx.supabase.from("supplier_invoices").select("supplier_id, invoice_date, amount_ttc, paid_amount, status, is_credit_note, expected_payment_date, due_date").eq("company_id", ctx.company.id).neq("status", "annulee").gte("invoice_date", addDays(today, -730)),
  ]);
  const monthStart = startOfMonth(today);
  const stats = new Map<string, { month: number; year: number; prevYear: number; last90: number; prev90: number; toPay: number; late: number; count: number }>();
  for (const i of inv.data ?? []) {
    if (!i.supplier_id) continue;
    const s = stats.get(i.supplier_id) ?? { month: 0, year: 0, prevYear: 0, last90: 0, prev90: 0, toPay: 0, late: 0, count: 0 };
    const amt = (i.is_credit_note ? -1 : 1) * Number(i.amount_ttc);
    if (i.invoice_date >= monthStart) s.month += amt;
    if (i.invoice_date >= yearStart) s.year += amt;
    if (i.invoice_date >= addDays(yearStart, -365) && i.invoice_date < yearStart && i.invoice_date <= addDays(today, -365)) s.prevYear += amt;
    if (i.invoice_date > addDays(today, -90)) s.last90 += amt;
    else if (i.invoice_date > addDays(today, -180)) s.prev90 += amt;
    if (!i.is_credit_note && ["a_payer", "partiellement_payee", "brouillon"].includes(i.status)) {
      const rem = Number(i.amount_ttc) - Number(i.paid_amount);
      s.toPay += rem;
      if ((i.due_date ?? i.expected_payment_date) < today) s.late += rem;
    }
    s.count++;
    stats.set(i.supplier_id, s);
  }
  const rows = (sup.data ?? []).map((s) => {
    const st = stats.get(s.id) ?? { month: 0, year: 0, prevYear: 0, last90: 0, prev90: 0, toPay: 0, late: 0, count: 0 };
    return { ...s, ...st, trend: st.prev90 > 0 ? Math.round(((st.last90 - st.prev90) / st.prev90) * 100) : null };
  });
  const top = [...rows].sort((a, b) => b.year - a.year).slice(0, 5);
  const rising = rows.filter((r) => r.trend !== null && r.trend > 15 && r.last90 > 300).sort((a, b) => (b.trend ?? 0) - (a.trend ?? 0)).slice(0, 5);
  return (
    <div>
      <PageHeader icon={Truck} title="Fournisseurs" subtitle="Conditions de paiement, dépenses, factures à payer et évolution des prix." actions={<LinkButton href="/fournisseurs/prix">Comparer les prix</LinkButton>} />
      <Tabs current="liste" items={[{ key: "liste", label: "Fournisseurs", href: "/fournisseurs" }, { key: "prix", label: "Comparaison des prix", href: "/fournisseurs/prix" }]} />
      <div className="mb-4 grid gap-4 lg:grid-cols-2">
        <Card title="Fournisseurs les plus importants" subtitle={`Dépenses ${today.slice(0, 4)} (factures TTC)`} bodyClassName="p-0">
          {top.filter((t) => t.year > 0).length === 0 ? <p className="px-5 py-6 text-sm text-muted">Pas encore de factures.</p> : <ul className="divide-y divide-forest-100">{top.filter((t) => t.year > 0).map((t, i) => <li key={t.id} className="flex items-center justify-between px-5 py-2 text-sm"><span><span className="mr-2 text-muted">{i + 1}.</span><a className="font-semibold hover:underline" href={`/fournisseurs/${t.id}`}>{t.name}</a></span><Money value={t.year} round className="font-semibold" /></li>)}</ul>}
        </Card>
        <Card title="Fournisseurs dont les dépenses augmentent" subtitle="90 derniers jours vs 90 jours précédents" bodyClassName="p-0">
          {rising.length === 0 ? <p className="px-5 py-6 text-sm text-muted">Aucune hausse significative détectée.</p> : <ul className="divide-y divide-forest-100">{rising.map((t) => <li key={t.id} className="flex items-center justify-between px-5 py-2 text-sm"><a className="font-semibold hover:underline" href={`/fournisseurs/${t.id}`}>{t.name}</a><span className="font-semibold text-negative">+{t.trend} %</span></li>)}</ul>}
        </Card>
      </div>
      <SuppliersTable rows={rows as never} />
    </div>
  );
}
