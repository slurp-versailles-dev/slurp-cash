import type { Metadata } from "next";
import Link from "next/link";
import clsx from "clsx";
import { ChevronLeft, ChevronRight, Wallet } from "lucide-react";
import { getContext } from "@/lib/context";
import { addDays, addMonths, formatDate, formatDayLabel, formatMonth, formatMonthShort, isValidISODate, startOfMonth, todayParis } from "@/lib/dates";
import { buildDays, loadMonthView, loadTreasuryBase, loadYearView, weekStart } from "@/lib/services/treasury";
import { Badge, Card, Money, PageHeader, buttonClass } from "@/components/ui";
import { FlowsChart } from "@/components/charts";
import { FAMILY_LABELS } from "@/lib/resources";
import { formatPct } from "@/lib/money";
import { TreasuryTabs } from "./tabs";
import { PrintButton } from "@/components/print-button";

export const metadata: Metadata = { title: "Trésorerie quotidienne" };

type SP = Promise<{ vue?: string; date?: string; mois?: string; annee?: string; comparer?: string }>;

export default async function TreasuryPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const vue = ["jour", "semaine", "mois", "annee"].includes(sp.vue ?? "") ? sp.vue! : "jour";
  const ctx = await getContext();
  const today = todayParis();
  return (
    <div>
      <PageHeader icon={Wallet} title="Trésorerie" subtitle="Réel (banque) et prévisionnel, au jour, à la semaine, au mois et à l'année." actions={<PrintButton />} />
      <TreasuryTabs current={vue} />
      {vue === "jour" && <DayView date={isValidISODate(sp.date) ? sp.date : today} />}
      {vue === "semaine" && <WeekView date={isValidISODate(sp.date) ? sp.date : today} />}
      {vue === "mois" && <MonthView month={sp.mois && /^\d{4}-\d{2}$/.test(sp.mois) ? `${sp.mois}-01` : startOfMonth(today)} />}
      {vue === "annee" && <YearView year={Number(sp.annee) || Number(today.slice(0, 4))} compare={Number(sp.comparer) || null} settings={ctx.settings} />}
    </div>
  );
}

function Nav({ prev, next, label, todayHref }: { prev: string; next: string; label: string; todayHref: string }) {
  return (
    <div className="mb-4 flex flex-wrap items-center gap-2">
      <Link className={buttonClass("secondary", "sm")} href={prev} aria-label="Précédent"><ChevronLeft className="size-4" /></Link>
      <p className="min-w-48 text-center font-display text-lg font-semibold capitalize text-forest-800">{label}</p>
      <Link className={buttonClass("secondary", "sm")} href={next} aria-label="Suivant"><ChevronRight className="size-4" /></Link>
      <Link className={buttonClass("ghost", "sm")} href={todayHref}>Aujourd&apos;hui</Link>
    </div>
  );
}

async function DayView({ date }: { date: string }) {
  const ctx = await getContext();
  const base = await loadTreasuryBase(ctx.supabase, ctx.company.id, date);
  const [day] = buildDays(base, date, 1);
  const ops = base.txs.filter((t) => t.operation_date === date);
  const upcoming = base.forecast.movements.filter((m) => m.date > date && m.date <= addDays(date, 10));
  const nameOf = new Map((await ctx.supabase.from("bank_accounts").select("id, name").eq("company_id", ctx.company.id)).data?.map((a) => [a.id, a.name]) ?? []);
  return (
    <>
      <Nav prev={`/tresorerie?vue=jour&date=${addDays(date, -1)}`} next={`/tresorerie?vue=jour&date=${addDays(date, 1)}`} label={formatDayLabel(date)} todayHref="/tresorerie?vue=jour" />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Stat label="Solde d'ouverture" value={day.opening} />
        <Stat label="Encaissements prévus" value={day.plannedIn} tone="estimate" />
        <Stat label="Encaissements réels" value={day.realIn} tone="positive" />
        <Stat label="Décaissements prévus" value={day.plannedOut} tone="estimate" />
        <Stat label="Décaissements réels" value={day.realOut} tone="negative" />
        <Stat label={day.isPast ? "Solde de clôture (réel)" : "Solde de clôture (prévu)"} value={day.closing} strong />
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card title="Opérations bancaires du jour" subtitle="Données réelles" bodyClassName="p-0">
          {ops.length === 0 ? <p className="px-5 py-8 text-center text-sm text-muted">Aucune opération bancaire enregistrée ce jour.</p> : (
            <ul className="divide-y divide-forest-100">{ops.map((t) => (
              <li key={t.id} className="flex items-center justify-between gap-3 px-5 py-2.5 text-sm"><div className="min-w-0"><p className="truncate font-medium">{t.label}</p><p className="text-xs text-muted">{nameOf.get(t.bank_account_id)} · {t.source}</p></div><Money value={t.amount} colored sign className="font-semibold" /></li>
            ))}</ul>
          )}
        </Card>
        <Card title="Mouvements prévus ce jour" subtitle="Prévisionnel non encore constaté en banque" bodyClassName="p-0">
          {day.events.length === 0 ? <p className="px-5 py-8 text-center text-sm text-muted">Aucun mouvement prévu.</p> : (
            <ul className="divide-y divide-forest-100">{day.events.map((e, i) => (
              <li key={i} className="flex items-center justify-between gap-3 px-5 py-2.5 text-sm"><div className="flex min-w-0 items-center gap-2"><span className="truncate">{e.label}</span>{e.late && <Badge tone="negative">En retard</Badge>}{e.reliability === "estime" && <Badge tone="sage">Estimation</Badge>}</div><Money value={e.amount} colored sign /></li>
            ))}</ul>
          )}
        </Card>
      </div>
      <Card className="mt-4" title="Échéances à venir (10 jours)" bodyClassName="p-0">
        {upcoming.length === 0 ? <p className="px-5 py-8 text-center text-sm text-muted">Rien de prévu.</p> : (
          <ul className="divide-y divide-forest-100">{upcoming.map((m) => (
            <li key={m.id} className="flex items-center justify-between gap-3 px-5 py-2.5 text-sm"><div className="flex min-w-0 items-center gap-3"><span className="w-20 shrink-0 text-xs text-muted">{formatDate(m.date)}</span><span className="truncate">{m.label}</span>{m.reliability === "estime" && <Badge tone="sage">Estimation</Badge>}</div><Money value={m.amount / 100} colored sign /></li>
          ))}</ul>
        )}
      </Card>
    </>
  );
}

async function WeekView({ date }: { date: string }) {
  const ctx = await getContext();
  const start = weekStart(date);
  const base = await loadTreasuryBase(ctx.supabase, ctx.company.id, start);
  const days = buildDays(base, start, 7);
  const { data: alerts } = await ctx.supabase.from("alerts").select("title, due_date, priority").eq("company_id", ctx.company.id).eq("status", "active").gte("due_date", start).lte("due_date", addDays(start, 6));
  return (
    <>
      <Nav prev={`/tresorerie?vue=semaine&date=${addDays(start, -7)}`} next={`/tresorerie?vue=semaine&date=${addDays(start, 7)}`} label={`Semaine du ${formatDate(start)} au ${formatDate(addDays(start, 6))}`} todayHref="/tresorerie?vue=semaine" />
      <div className="card overflow-x-auto">
        <table className="w-full min-w-[900px]">
          <thead className="bg-forest-50/70"><tr>
            <th className="table-head">Jour</th><th className="table-head text-right">Solde début</th><th className="table-head text-right">Encaissements</th><th className="table-head text-right">Décaissements</th><th className="table-head text-right">Solde fin</th><th className="table-head">Événements financiers</th><th className="table-head">Alertes</th>
          </tr></thead>
          <tbody className="divide-y divide-forest-100">
            {days.map((d) => {
              const inflow = d.isPast ? d.realIn : d.isToday ? d.realIn + d.plannedIn : d.plannedIn;
              const outflow = d.isPast ? d.realOut : d.isToday ? d.realOut + d.plannedOut : d.plannedOut;
              const dayAlerts = (alerts ?? []).filter((a) => a.due_date === d.date);
              return (
                <tr key={d.date} className={clsx(d.isToday && "bg-sand-100/60")}>
                  <td className="table-cell"><Link href={`/tresorerie?vue=jour&date=${d.date}`} className="font-semibold capitalize text-forest-800 hover:underline">{formatDayLabel(d.date)}</Link><p className="text-[11px] text-muted">{d.isPast ? "Réel" : d.isToday ? "Réel + prévu" : "Prévisionnel"}</p></td>
                  <td className="table-cell text-right"><Money value={d.opening} round /></td>
                  <td className="table-cell text-right text-positive"><Money value={inflow} round /></td>
                  <td className="table-cell text-right text-terra-600"><Money value={outflow} round /></td>
                  <td className="table-cell text-right font-semibold"><Money value={d.closing} round className={d.closing < 0 ? "text-negative" : ""} /></td>
                  <td className="table-cell max-w-72 text-xs">{d.events.slice(0, 4).map((e, i) => <p key={i} className="truncate">{e.label} · <Money value={e.amount} /></p>)}{d.events.length > 4 && <p className="text-muted">+{d.events.length - 4} autre(s)</p>}</td>
                  <td className="table-cell text-xs">{dayAlerts.map((a, i) => <Badge key={i} tone={a.priority === "critique" ? "negative" : "warning"} className="mb-1">{a.title}</Badge>)}{d.closing < 0 && <Badge tone="negative">Solde négatif</Badge>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

async function MonthView({ month }: { month: string }) {
  const ctx = await getContext();
  const v = await loadMonthView(ctx.supabase, ctx.company.id, month);
  const totals = v.rows.reduce((a, r) => ({ budget: a.budget + (r.direction === "out" ? r.budget : 0), real: a.real + (r.direction === "out" ? r.real : 0) }), { budget: 0, real: 0 });
  const families = [...new Set(v.rows.map((r) => r.family))];
  return (
    <>
      <Nav prev={`/tresorerie?vue=mois&mois=${addMonths(v.start, -1).slice(0, 7)}`} next={`/tresorerie?vue=mois&mois=${addMonths(v.start, 1).slice(0, 7)}`} label={formatMonth(v.start)} todayHref="/tresorerie?vue=mois" />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Stat label="Trésorerie début de mois" value={v.opening} />
        <Stat label="Encaissements réels" value={v.realIn} tone="positive" />
        <Stat label="Décaissements réels" value={v.realOut} tone="negative" />
        <Stat label="Encaissements à venir" value={v.planIn} tone="estimate" />
        <Stat label="Décaissements à venir" value={v.planOut} tone="estimate" />
        <Stat label={v.isFuture || v.isCurrent ? "Trésorerie fin de mois (prévue)" : "Trésorerie fin de mois"} value={v.closing} strong />
      </div>
      {v.uncategorized > 0 && <p className="mt-3 rounded-xl bg-[#fbf3e1] px-4 py-2 text-sm text-[#7a5410]">{v.uncategorized} opération(s) bancaire(s) sans catégorie ce mois-ci : <Link className="font-semibold underline" href="/tresorerie/operations?sans_categorie=1">les catégoriser</Link> pour un suivi budgétaire juste.</p>}
      <Card className="mt-4" title="Budget prévisionnel / réalisé" subtitle={`Dépenses : ${totals.real.toLocaleString("fr-FR", { style: "currency", currency: "EUR" })} réalisées pour un budget de ${totals.budget.toLocaleString("fr-FR", { style: "currency", currency: "EUR" })}`} bodyClassName="p-0">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px]">
            <thead className="bg-forest-50/70"><tr><th className="table-head">Catégorie</th><th className="table-head text-right">Budget</th><th className="table-head text-right">Réalisé</th><th className="table-head text-right">Reste prévu</th><th className="table-head text-right">Écart €</th><th className="table-head text-right">Écart %</th></tr></thead>
            <tbody>
              {families.map((f) => (
                <FamilyRows key={f} label={FAMILY_LABELS[f]} rows={v.rows.filter((r) => r.family === f)} />
              ))}
              {v.rows.length === 0 && <tr><td colSpan={6} className="px-5 py-8 text-center text-sm text-muted">Aucun budget ni mouvement catégorisé sur ce mois. Définissez vos budgets dans « Budgets ».</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}

function FamilyRows({ label, rows }: { label: string; rows: Awaited<ReturnType<typeof loadMonthView>>["rows"] }) {
  return (
    <>
      <tr className="bg-sand-100/50"><td colSpan={6} className="px-3 py-1.5 text-xs font-bold uppercase tracking-wide text-forest-600">{label}</td></tr>
      {rows.map((r) => (
        <tr key={r.id} className="border-t border-forest-100">
          <td className="table-cell">{r.name}</td>
          <td className="table-cell text-right"><Money value={r.budget || null} round /></td>
          <td className="table-cell text-right"><Money value={r.real} round /></td>
          <td className="table-cell text-right text-muted"><Money value={r.remaining} round /></td>
          <td className={clsx("table-cell text-right font-semibold", r.gap !== null && r.gap < 0 ? "text-negative" : "text-positive")}>{r.gap === null ? "—" : <Money value={r.gap} round sign />}</td>
          <td className={clsx("table-cell text-right", r.gapPct !== null && r.direction === "out" && r.gapPct > 0 ? "text-negative" : "")}>{r.gapPct === null ? "—" : formatPct(r.gapPct)}</td>
        </tr>
      ))}
    </>
  );
}

async function YearView({ year, compare, settings }: { year: number; compare: number | null; settings: Awaited<ReturnType<typeof getContext>>["settings"] }) {
  const ctx = await getContext();
  const [v, c] = await Promise.all([
    loadYearView(ctx.supabase, ctx.company.id, year, settings),
    compare ? loadYearView(ctx.supabase, ctx.company.id, compare, settings) : Promise.resolve(null),
  ]);
  const cols: { key: keyof (typeof v.months)[number]; label: string }[] = [
    { key: "caForecast", label: "CA prévisionnel" }, { key: "caReal", label: "CA réalisé" }, { key: "outflows", label: "Dépenses" }, { key: "fixed", label: "Charges fixes" },
    { key: "variable", label: "Charges variables" }, { key: "salaries", label: "Salaires" }, { key: "social", label: "Cotisations sociales" }, { key: "vat", label: "TVA" },
    { key: "loans", label: "Emprunts" }, { key: "investments", label: "Investissements" }, { key: "net", label: "Solde mensuel" }, { key: "cumulative", label: "Solde cumulé" },
  ];
  const total = (k: (typeof cols)[number]["key"]) => k === "cumulative" ? v.months[11].cumulative : v.months.reduce((a, m) => a + Number(m[k] ?? 0), 0);
  const years = Array.from({ length: 6 }, (_, i) => Number(todayParis().slice(0, 4)) - 4 + i);
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Link className={buttonClass("secondary", "sm")} href={`/tresorerie?vue=annee&annee=${year - 1}${compare ? `&comparer=${compare}` : ""}`}><ChevronLeft className="size-4" /></Link>
        <p className="font-display text-lg font-semibold text-forest-800">Exercice {year}</p>
        <Link className={buttonClass("secondary", "sm")} href={`/tresorerie?vue=annee&annee=${year + 1}${compare ? `&comparer=${compare}` : ""}`}><ChevronRight className="size-4" /></Link>
        <span className="ml-4 text-sm text-muted">Comparer avec :</span>
        {years.filter((y) => y !== year).map((y) => <Link key={y} className={buttonClass(compare === y ? "primary" : "ghost", "sm")} href={`/tresorerie?vue=annee&annee=${year}&comparer=${y}`}>{y}</Link>)}
        {compare && <Link className={buttonClass("ghost", "sm")} href={`/tresorerie?vue=annee&annee=${year}`}>Sans comparaison</Link>}
      </div>
      <div className="card overflow-x-auto">
        <table className="w-full min-w-[1200px] text-sm">
          <thead className="bg-forest-50/70"><tr><th className="table-head">Mois</th>{cols.map((c2) => <th key={c2.key} className="table-head text-right">{c2.label}</th>)}</tr></thead>
          <tbody className="divide-y divide-forest-100">
            {v.months.map((m, i) => (
              <tr key={m.key} className={clsx(m.isCurrent && "bg-sand-100/60")}>
                <td className="table-cell"><Link className="font-semibold capitalize hover:underline" href={`/tresorerie?vue=mois&mois=${m.key}`}>{formatMonthShort(`${m.key}-01`)}</Link> <span className="text-[10px] text-muted">{m.past ? "réel" : m.isCurrent ? "réel + prévu" : "prévu"}</span>
                  {c && <p className="text-[10px] text-muted">{compare}</p>}</td>
                {cols.map((col) => (
                  <td key={col.key} className={clsx("table-cell text-right num", (col.key === "net" || col.key === "cumulative") && Number(m[col.key]) < 0 && "text-negative")}>
                    <Money value={Number(m[col.key])} round />
                    {c && <p className="text-[10px] text-muted"><Money value={Number(c.months[i][col.key])} round /></p>}
                  </td>
                ))}
              </tr>
            ))}
            <tr className="bg-forest-50 font-semibold"><td className="table-cell">Total</td>{cols.map((col) => <td key={col.key} className="table-cell text-right"><Money value={total(col.key)} round /></td>)}</tr>
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-muted">Emprunts : remboursement de capital {v.months.reduce((a, m) => a + m.loanPrincipal, 0).toLocaleString("fr-FR", { style: "currency", currency: "EUR" })} et intérêts + assurance {v.months.reduce((a, m) => a + m.loanInterest, 0).toLocaleString("fr-FR", { style: "currency", currency: "EUR" })} sur l&apos;année (séparés dans le tableau d&apos;amortissement). Les mois passés reposent sur les opérations bancaires catégorisées ; les mois futurs sur les prévisions.</p>
      <Card className="mt-4" title="Encaissements et décaissements mensuels">
        <FlowsChart data={v.months.map((m) => ({ key: m.key, inflows: m.inflows, outflows: m.outflows }))} />
      </Card>
    </>
  );
}

function Stat({ label, value, tone, strong }: { label: string; value: number; tone?: "positive" | "negative" | "estimate"; strong?: boolean }) {
  return (
    <div className={clsx("card p-4", strong && "!border-forest-700 !bg-forest-700 text-cream")}>
      <p className={clsx("text-[11px] font-semibold uppercase tracking-wider", strong ? "text-sand-300" : "text-forest-500")}>{label}</p>
      <Money value={value} className={clsx("mt-1 block font-display text-xl font-semibold", tone === "positive" && "text-positive", tone === "negative" && "text-terra-600", tone === "estimate" && "text-sage-600", value < 0 && "text-negative")} />
      {tone === "estimate" && <p className="text-[10px] text-muted">prévisionnel</p>}
    </div>
  );
}

