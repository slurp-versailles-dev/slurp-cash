import Link from "next/link";
import type { Metadata } from "next";
import { AlertTriangle, ArrowDownCircle, ArrowUpCircle, CalendarDays, CalendarRange, Clock, Landmark, Receipt, Scale, ShieldAlert, Users, Wallet, CalendarClock, Gauge, Building2, Truck, TrendingUp, BellRing } from "lucide-react";
import { getContext } from "@/lib/context";
import { loadDashboard } from "@/lib/services/dashboard";
import { Badge, Card, EmptyState, Kpi, LinkButton, Money, PageHeader } from "@/components/ui";
import { ForecastChart, FlowsChart, TrendChart, SERIES } from "@/components/charts";
import { formatDate, formatDateLong, formatDateTime } from "@/lib/dates";
import { formatPct } from "@/lib/money";
import { PRIORITY_LABELS, type Priority } from "@/lib/finance/alerts";
import { QuickAddButtons } from "@/components/shell";

export const metadata: Metadata = { title: "Dashboard" };

const PRIORITY_TONE: Record<Priority, "negative" | "terra" | "warning" | "neutral"> = { critique: "negative", haute: "terra", moyenne: "warning", basse: "neutral" };

export default async function DashboardPage() {
  const ctx = await getContext();
  const d = await loadDashboard(ctx.supabase, ctx.company.id);
  const threshold = ctx.settings.min_balance_threshold;

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Bonjour, voici ${ctx.company.name}`}
        subtitle={<>Situation au {formatDateLong(d.today)}{d.lastSync ? <> · dernière synchronisation {formatDateTime(d.lastSync.finished_at)}</> : null}</>}
        actions={
          <div className="flex flex-wrap gap-2">
            <LinkButton href="/tresorerie?vue=jour"><Clock className="size-4" />Jour</LinkButton>
            <LinkButton href="/tresorerie?vue=semaine"><CalendarDays className="size-4" />Semaine</LinkButton>
            <LinkButton href="/tresorerie?vue=mois"><CalendarRange className="size-4" />Mois</LinkButton>
            <LinkButton href="/tresorerie?vue=annee"><CalendarClock className="size-4" />Année</LinkButton>
          </div>
        }
      />

      {!d.hasData && (
        <EmptyState icon={Wallet} title="Commencez par vos comptes bancaires"
          text="Ajoutez votre compte Société Générale (solde initial), importez un relevé CSV ou connectez Pennylane. Ensuite, saisissez fournisseurs, charges fixes, salaires et emprunts : les prévisions se construisent automatiquement."
          action={<div className="flex flex-wrap justify-center gap-2"><LinkButton href="/parametres?onglet=comptes" variant="primary">Ajouter un compte</LinkButton><LinkButton href="/tresorerie/import">Importer un relevé</LinkButton><LinkButton href="/parametres?onglet=connexions">Connecter Pennylane</LinkButton></div>} />
      )}

      {(d.firstNegative || d.current.overdue > 0) && (
        <div className="flex flex-col gap-2 rounded-2xl border border-[#ecc9c7] bg-[#f8eceb] px-4 py-3 text-sm text-negative sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-2">
            <ShieldAlert className="mt-0.5 size-5 shrink-0" />
            <p>
              {d.firstNegative ? <><strong>Trésorerie négative prévue le {formatDate(d.firstNegative)}</strong> (scénario réaliste). </> : null}
              {d.current.overdue > 0 ? <>{d.lateCount} engagement(s) échu(s) non réglé(s) pour <Money value={d.current.overdue} className="font-semibold" />.</> : null}
            </p>
          </div>
          <LinkButton href="/previsions" variant="secondary">Voir les prévisions</LinkButton>
        </div>
      )}

      {/* A. SITUATION ACTUELLE */}
      <section>
        <h2 className="mb-3 text-xs font-bold uppercase tracking-[0.18em] text-forest-500">Situation actuelle · données bancaires réelles</h2>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
          <div className="col-span-2 md:col-span-1">
            <Kpi label="Solde bancaire réel" value={d.current.balance} tone="dark" icon={Landmark} href="/tresorerie/operations" round={false}
              hint={d.balances.accounts.length ? `${d.balances.accounts.length} compte(s) actif(s)` : "Aucun compte"} />
          </div>
          <Kpi label="Trésorerie disponible" value={d.current.available} icon={Wallet} tone={d.current.available < 0 ? "negative" : "neutral"} hint="Solde réel − engagements échus" />
          <Kpi label="Encaissements du jour" value={d.current.inToday} icon={ArrowDownCircle} tone="positive" hint={<>Prévus : <Money value={d.current.plannedInToday} round /></>} />
          <Kpi label="Décaissements du jour" value={d.current.outToday} icon={ArrowUpCircle} hint={<>Prévus : <Money value={d.current.plannedOutToday} round /></>} />
          <Kpi label="Solde net du jour" value={d.current.netToday} icon={Scale} tone={d.current.netToday < 0 ? "negative" : "positive"} />
          <Kpi label="Factures fournisseurs à payer" value={d.current.invoicesToPay} icon={Receipt} href="/factures?statut=a_payer" />
          <Kpi label="Échéances à 30 jours" value={d.current.upcoming30} icon={CalendarClock} hint="Décaissements confirmés" href="/previsions/mouvements" />
          <Kpi label="TVA à provisionner" value={d.current.vatProvision} icon={Landmark} hint="Échéances des 2 prochains mois" href="/tva" />
          <Kpi label="Charges sociales à provisionner" value={d.current.socialProvision} icon={Users} hint="URSSAF et caisses, 45 jours" href="/personnel" />
          <div className="card flex flex-col justify-between p-4">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-forest-500">Soldes par compte</p>
            <ul className="mt-2 space-y-1 text-sm">
              {d.balances.accounts.length === 0 && <li className="text-muted">—</li>}
              {d.balances.accounts.map((a) => (
                <li key={a.id} className="flex justify-between gap-2"><span className="truncate text-forest-700">{a.name}</span><Money value={a.balance} round className="font-semibold" /></li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      {/* B. PRÉVISIONS */}
      <section className="grid gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2" title="Solde de trésorerie prévisionnel" subtitle="Solde réel + encaissements − décaissements à venir. Zone pleine : scénario réaliste."
          actions={<LinkButton href="/previsions" variant="ghost">Simuler</LinkButton>}>
          <ForecastChart data={d.series} threshold={threshold} />
          <p className="mt-2 text-xs text-muted">
            Point bas : <Money value={d.minBalance.amount} className="font-semibold" /> le {formatDate(d.minBalance.date)}
            {d.prudentFirstNegative && <> · scénario prudent négatif dès le {formatDate(d.prudentFirstNegative)}</>}
          </p>
        </Card>
        <Card title="Horizons" subtitle="Réaliste (prudent / optimiste)" bodyClassName="p-0">
          <ul className="divide-y divide-forest-100">
            {d.horizons.map((h) => (
              <li key={h.days} className="flex items-center justify-between px-5 py-2.5">
                <div>
                  <p className="text-sm font-semibold text-forest-800">J+{h.days}</p>
                  <p className="text-[11px] text-muted">{formatDate(h.date)}</p>
                </div>
                <div className="text-right">
                  <Money value={h.real} round className={`font-display text-lg font-semibold ${h.real < 0 ? "text-negative" : h.real < threshold ? "text-[#8a6212]" : "text-forest-800"}`} />
                  <p className="num text-[11px] text-muted">
                    <span style={{ color: SERIES.prudent }}>{Math.round(h.prudent).toLocaleString("fr-FR")}</span> / <span style={{ color: SERIES.optimiste }}>{Math.round(h.optimistic).toLocaleString("fr-FR")}</span> €
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      </section>

      {/* C. ALERTES */}
      <section className="grid gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-1" title="Alertes" subtitle="Classées par priorité" actions={<LinkButton href="/alertes" variant="ghost">Tout voir</LinkButton>} bodyClassName="p-0">
          {d.alerts.length === 0 ? (
            <p className="px-5 py-8 text-center text-sm text-muted">Aucune alerte active.</p>
          ) : (
            <ul className="divide-y divide-forest-100">
              {d.alerts.slice(0, 7).map((a) => (
                <li key={a.id} className="flex items-start gap-3 px-5 py-3">
                  {a.priority === "critique" ? <AlertTriangle className="mt-0.5 size-4 shrink-0 text-negative" /> : <BellRing className="mt-0.5 size-4 shrink-0 text-terra-500" />}
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2"><p className="text-sm font-semibold text-forest-800">{a.title}</p><Badge tone={PRIORITY_TONE[a.priority as Priority]}>{PRIORITY_LABELS[a.priority as Priority]}</Badge></div>
                    <p className="mt-0.5 text-xs text-muted">{a.message}</p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        {/* D. INDICATEURS */}
        <Card className="xl:col-span-2" title="Indicateurs complémentaires" subtitle="Moyennes mensuelles">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
            <Indicator icon={Building2} label="Charges fixes mensuelles" value={d.indicators.fixedMonthly} hint="Charges fixes + abonnements (TTC)" />
            <Indicator icon={Truck} label="Charges variables (30 j)" value={d.indicators.variableMonthly} hint="Achats décaissés en banque" />
            <Indicator icon={Users} label="Coût mensuel du personnel" value={d.indicators.staffMonthly} hint="Brut + charges patronales" />
            <Indicator icon={Receipt} label="Fournisseurs (30 j)" value={d.indicators.suppliersMonthly} hint="Factures reçues TTC" />
            <div className="rounded-2xl bg-forest-50/70 p-3">
              <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-forest-500"><Gauge className="size-3.5" />Charges fixes / CA</p>
              <p className="num mt-1 font-display text-xl font-semibold text-forest-800">{formatPct(d.indicators.fixedRatio)}</p>
              <p className="text-[11px] text-muted">Fixes + personnel (HT) / CA HT 30 j</p>
            </div>
            <div className="rounded-2xl bg-forest-50/70 p-3">
              <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-forest-500"><TrendingUp className="size-3.5" />Autonomie financière</p>
              <p className="num mt-1 font-display text-xl font-semibold text-forest-800">{d.indicators.runway === null ? "—" : `${d.indicators.runway} jours`}</p>
              <p className="text-[11px] text-muted">Solde / décaissements moyens par jour</p>
            </div>
          </div>
          <div className="mt-5 grid gap-4 lg:grid-cols-2">
            <TrendChart data={d.months} height={200} series={[{ key: "tresorerie", label: "Trésorerie fin de mois", color: SERIES.realiste }, { key: "ca", label: "CA réalisé TTC", color: SERIES.prudent, dashed: true }]} />
            <FlowsChart data={d.months.map((m) => ({ key: m.key, inflows: m.inflows, outflows: m.outflows }))} height={200} />
          </div>
        </Card>
      </section>

      <section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-forest-700 px-5 py-4 text-cream">
        <div>
          <p className="font-semibold">Saisie rapide</p>
          <p className="text-sm text-sand-200">Une dépense, un encaissement, une facture : moins de 20 secondes.{d.toReconcile > 0 && <> · <Link className="underline" href="/tresorerie/rapprochement">{d.toReconcile} prélèvement(s) à rapprocher</Link></>}</p>
        </div>
        <QuickAddButtons compact />
      </section>
    </div>
  );
}

function Indicator({ icon: Icon, label, value, hint }: { icon: React.ComponentType<{ className?: string }>; label: string; value: number; hint: string }) {
  return (
    <div className="rounded-2xl bg-forest-50/70 p-3">
      <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-forest-500"><Icon className="size-3.5" />{label}</p>
      <Money value={value} round className="mt-1 block font-display text-xl font-semibold text-forest-800" />
      <p className="text-[11px] text-muted">{hint}</p>
    </div>
  );
}
