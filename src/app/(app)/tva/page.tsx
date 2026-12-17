import type { Metadata } from "next";
import { Landmark } from "lucide-react";
import { getContext } from "@/lib/context";
import { addDays, addMonths, endOfMonth, formatDate, startOfMonth, todayParis } from "@/lib/dates";
import { formatEUR, toCents, toEuros } from "@/lib/money";
import { computeVatBalance } from "@/lib/finance/vat";
import { Card, DataNotice, Kpi, Money, PageHeader } from "@/components/ui";
import { DataTable } from "@/components/data-table";

export const metadata: Metadata = { title: "TVA et fiscalité" };

const REGIMES: Record<string, string> = { reel_normal_mensuel: "Réel normal, déclaration mensuelle", reel_normal_trimestriel: "Réel normal, déclaration trimestrielle", reel_simplifie: "Réel simplifié (acomptes semestriels)" };
const TAX_TYPES = { CFE: { label: "CFE" }, IS_acompte: { label: "Acompte d'IS" }, IS_solde: { label: "Solde d'IS" }, CVAE: { label: "CVAE" }, TVS: { label: "Taxe véhicules" }, taxe_apprentissage: { label: "Taxe d'apprentissage" }, formation_continue: { label: "Formation continue" }, autre: { label: "Autre" } };

export default async function VatPage() {
  const ctx = await getContext();
  const today = todayParis();
  const monthStart = startOfMonth(today);
  const prevStart = startOfMonth(addMonths(today, -1));
  const [periods, taxes, provisions, rev, inv] = await Promise.all([
    ctx.supabase.from("vat_periods").select("*").eq("company_id", ctx.company.id).order("period_start", { ascending: false }),
    ctx.supabase.from("tax_deadlines").select("*").eq("company_id", ctx.company.id).order("due_date"),
    ctx.supabase.from("financial_events").select("id, label, planned_date, planned_amount, status, source_type").eq("company_id", ctx.company.id).in("source_type", ["tva", "tva_estimee"]).in("status", ["previsionnel", "confirme", "en_attente", "en_retard"]).gte("planned_date", today).order("planned_date").limit(12),
    ctx.supabase.from("revenue_daily").select("date, vat_amount").eq("company_id", ctx.company.id).gte("date", prevStart),
    ctx.supabase.from("supplier_invoices").select("invoice_date, vat_amount, is_credit_note, status").eq("company_id", ctx.company.id).neq("status", "annulee").gte("invoice_date", prevStart),
  ]);
  // Estimation indicative par mois : TVA collectée (ventes saisies) − TVA déductible (factures d'achat).
  const est = (from: string, to: string) => {
    const collected = (rev.data ?? []).filter((r) => r.date >= from && r.date <= to).reduce((a, r) => a + toCents(Number(r.vat_amount)), 0);
    const deductible = (inv.data ?? []).filter((r) => r.invoice_date >= from && r.invoice_date <= to).reduce((a, r) => a + (r.is_credit_note ? -1 : 1) * toCents(Number(r.vat_amount)), 0);
    const b = computeVatBalance({ collected, deductibleGoods: deductible, deductibleAssets: 0, creditCarriedForward: 0 });
    return { collected: toEuros(collected), deductible: toEuros(deductible), net: toEuros(b.net) };
  };
  const cur = est(monthStart, endOfMonth(today));
  const prev = est(prevStart, endOfMonth(prevStart));
  const openTaxes = (taxes.data ?? []).filter((t) => !["payee", "paye"].includes(t.status));
  const yearTaxes = openTaxes.filter((t) => t.due_date >= today && t.due_date <= addDays(today, 365));
  return (
    <div className="space-y-4">
      <PageHeader icon={Landmark} title="TVA et fiscalité" subtitle={`Régime : ${REGIMES[ctx.settings.vat_regime] ?? ctx.settings.vat_regime} · paiement le ${ctx.settings.vat_payment_day} du mois`} />
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <Kpi label="TVA estimée du mois en cours" value={cur.net} hint={`Collectée ${formatEUR(cur.collected)} − déductible ${formatEUR(cur.deductible)}`} />
        <Kpi label="TVA estimée du mois dernier" value={prev.net} />
        <Kpi label="Prochaine TVA prévue" value={provisions.data?.[0] ? Number(provisions.data[0].planned_amount) : null} hint={provisions.data?.[0] ? `le ${formatDate(provisions.data[0].planned_date)}` : "Aucune"} />
        <Kpi label="Impôts à venir (12 mois)" value={yearTaxes.reduce((a, t) => a + Number(t.amount ?? 0), 0)} hint={`${yearTaxes.length} échéance(s)`} />
      </div>
      <DataNotice tone="warning">Les montants « estimés » sont des provisions calculées à partir du chiffre d&apos;affaires et des factures saisis. Ils ne remplacent pas la déclaration établie avec votre expert-comptable. Saisissez la TVA réellement déclarée dans le tableau ci-dessous : elle remplace alors l&apos;estimation dans les prévisions.</DataNotice>
      <Card title="Prochains paiements de TVA dans les prévisions">
        {(provisions.data ?? []).length === 0 ? <p className="text-sm text-muted">Aucune échéance de TVA prévue. Renseignez le chiffre d&apos;affaires prévisionnel ou une période de TVA.</p> : (
          <ul className="divide-y divide-forest-100 text-sm">
            {provisions.data!.map((p) => (
              <li key={p.id} className="flex items-center justify-between py-2">
                <span>{p.label}<span className="ml-2 text-xs text-muted">{p.source_type === "tva_estimee" ? "estimation" : "déclarée"}</span></span>
                <span className="flex items-center gap-3"><span className="text-muted">{formatDate(p.planned_date)}</span><Money value={Number(p.planned_amount)} className="font-semibold" /></span>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <DataTable resource="vat_periods" rows={(periods.data ?? []) as never} title="Périodes de TVA" createLabel="Nouvelle période" exportName="tva"
        columns={[
          { key: "period_start", label: "Début", format: "date" },
          { key: "period_end", label: "Fin", format: "date" },
          { key: "vat_collected", label: "Collectée", format: "money", align: "right" },
          { key: "vat_deductible_goods", label: "Déductible (B&S)", format: "money", align: "right", hideOnMobile: true },
          { key: "vat_deductible_assets", label: "Déductible (immo.)", format: "money", align: "right", hideOnMobile: true },
          { key: "credit_carried_forward", label: "Crédit reporté", format: "money", align: "right", hideOnMobile: true },
          { key: "due_date", label: "Échéance", format: "date" },
          { key: "amount_paid", label: "Payé", format: "money", align: "right" },
          { key: "data_source", label: "Source", hideOnMobile: true },
          { key: "status", label: "Statut", format: "status" },
        ]}
        searchKeys={["notes", "status"]}
        emptyText="Ajoutez vos périodes de TVA déclarées (montants transmis par votre expert-comptable ou Pennylane)." />
      <DataTable resource="tax_deadlines" rows={(taxes.data ?? []) as never} title="Échéancier fiscal (CFE, IS, taxes)" createLabel="Nouvelle échéance" exportName="echeancier-fiscal"
        columns={[
          { key: "tax_type", label: "Impôt", format: "badge", badges: TAX_TYPES },
          { key: "label", label: "Libellé" },
          { key: "due_date", label: "Échéance", format: "date" },
          { key: "amount", label: "Montant", format: "money", align: "right" },
          { key: "is_estimate", label: "Estimation", format: "bool" },
          { key: "status", label: "Statut", format: "status" },
        ]}
        searchKeys={["label", "notes", "tax_type"]}
        emptyText="Ajoutez la CFE (15 décembre), les acomptes d'IS (15 mars, juin, septembre, décembre) et le solde d'IS." />
      <Card title="Connexion Pennylane">
        <p className="text-sm text-muted">L&apos;API Pennylane ne fournit pas de déclaration de TVA prête à l&apos;emploi. La synchronisation récupère les factures fournisseurs (avec leur TVA) et les opérations bancaires ; la TVA déclarée reste à saisir ici ou à importer depuis vos documents comptables.</p>
      </Card>
    </div>
  );
}
