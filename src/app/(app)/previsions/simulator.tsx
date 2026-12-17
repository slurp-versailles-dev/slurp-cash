"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import clsx from "clsx";
import { Save, Archive, RotateCcw } from "lucide-react";
import { computeForecast, aggregateSeries, HORIZONS, type ScenarioParams } from "@/lib/finance/engine";
import type { FinancialEventRow } from "@/lib/finance/types";
import { SOURCE_LABELS } from "@/lib/finance/types";
import { addDays, formatDate, formatMonth } from "@/lib/dates";
import { formatEUR, toEuros, toCents } from "@/lib/money";
import { ForecastChart } from "@/components/charts";
import { Badge, Card, Money, buttonClass } from "@/components/ui";
import { useApp, useToast } from "@/components/providers";
import { saveRecord, saveForecastSnapshot } from "../actions";

type Scenario = { id: string; name: string; kind: ScenarioParams["kind"]; revenue_factor: number; extra_expense_pct: number; extra_expense_monthly: number; supplier_delay_days: number; customer_delay_days: number; is_default: boolean };
const toParams = (s: Scenario): ScenarioParams => ({ kind: s.kind, revenueFactor: Number(s.revenue_factor), extraExpensePct: Number(s.extra_expense_pct), extraExpenseMonthly: Number(s.extra_expense_monthly), supplierDelayDays: s.supplier_delay_days, customerDelayDays: s.customer_delay_days });

export function Simulator({ today, referenceBalance, accounts, events, scenarios, threshold, snapshots, transactions }: {
  today: string; referenceBalance: number; accounts: number; events: FinancialEventRow[]; scenarios: Scenario[]; threshold: number;
  snapshots: { id: string; scenario_kind: string; reference_date: string; reference_balance: number; horizons: Record<string, number>; created_at: string }[];
  transactions: { operation_date: string; amount: number }[];
}) {
  const { canWrite } = useApp();
  const toast = useToast();
  const router = useRouter();
  const [pending, start] = useTransition();
  const initial = scenarios.find((s) => s.is_default) ?? scenarios[0];
  const [selected, setSelected] = useState(initial?.id ?? "");
  const [p, setP] = useState<ScenarioParams>(initial ? toParams(initial) : { kind: "realiste", revenueFactor: 1, extraExpensePct: 0, extraExpenseMonthly: 0, supplierDelayDays: 0, customerDelayDays: 0 });
  const [horizon, setHorizon] = useState(365);
  const [onlyCertain, setOnlyCertain] = useState(false);

  const byKind = (k: string) => scenarios.find((s) => s.kind === k);
  const f = useMemo(() => computeForecast({ referenceBalance, today, events, horizonDays: 365, scenario: p }), [referenceBalance, today, events, p]);
  const fPru = useMemo(() => computeForecast({ referenceBalance, today, events, horizonDays: 365, scenario: byKind("prudent") ? toParams(byKind("prudent")!) : p }), [referenceBalance, today, events, scenarios]); // eslint-disable-line react-hooks/exhaustive-deps
  const fOpt = useMemo(() => computeForecast({ referenceBalance, today, events, horizonDays: 365, scenario: byKind("optimiste") ? toParams(byKind("optimiste")!) : p }), [referenceBalance, today, events, scenarios]); // eslint-disable-line react-hooks/exhaustive-deps

  const data = f.days.slice(0, horizon + 1).map((d, i) => ({ date: d.date, realiste: toEuros(onlyCertain ? d.closingConfirmedOnly : d.closing), prudent: toEuros(fPru.days[i].closing), optimiste: toEuros(fOpt.days[i].closing) })).filter((_, i) => horizon <= 60 || i % 2 === 0 || i <= 31);
  const months = aggregateSeries(f.days, "month");
  const pick = (id: string) => { const s = scenarios.find((x) => x.id === id); if (s) { setSelected(id); setP(toParams(s)); } };
  const current = scenarios.find((s) => s.id === selected);
  const dirty = current ? JSON.stringify(toParams(current)) !== JSON.stringify(p) : true;

  const saveScenario = () => current && start(async () => {
    const r = await saveRecord("forecast_scenarios", current.id, { name: current.name, kind: current.kind, revenue_factor: p.revenueFactor, extra_expense_pct: p.extraExpensePct, extra_expense_monthly: p.extraExpenseMonthly, supplier_delay_days: p.supplierDelayDays, customer_delay_days: p.customerDelayDays, is_default: current.is_default });
    if (r.ok) { toast("Hypothèses du scénario enregistrées."); router.refresh(); } else toast(r.error, "error");
  });
  const archive = () => start(async () => { const r = await saveForecastSnapshot(selected || null); if (r.ok) { toast(r.message ?? "Archivé."); router.refresh(); } else toast(r.error, "error"); });

  const realBalanceAt = (d: string) => referenceBalance - transactions.filter((t) => t.operation_date > d).reduce((a, t) => a + toCents(t.amount), 0);

  return (
    <div className="space-y-4">
      {accounts === 0 && <p className="rounded-2xl bg-[#fbf3e1] px-4 py-3 text-sm text-[#7a5410]">Aucun compte bancaire : le solde de référence est 0 €. Ajoutez vos comptes dans Paramètres pour une prévision juste.</p>}
      <div className="grid gap-4 xl:grid-cols-[340px_1fr]">
        <Card title="Hypothèses" subtitle="Les estimations sont ajustées ; le confirmé ne change pas.">
          <div className="mb-4 grid grid-cols-3 gap-1 rounded-xl bg-forest-100/60 p-1">
            {scenarios.map((s) => <button key={s.id} onClick={() => pick(s.id)} className={clsx("rounded-lg px-2 py-1.5 text-xs font-semibold", s.id === selected ? "bg-paper shadow-sm" : "text-forest-500")}>{s.name}</button>)}
          </div>
          <Slider label="Chiffre d'affaires prévu" value={p.revenueFactor} min={0.5} max={1.5} step={0.01} display={`${Math.round(p.revenueFactor * 100)} %`} onChange={(v) => setP({ ...p, revenueFactor: v })} />
          <Slider label="Majoration des dépenses estimées" value={p.extraExpensePct} min={-20} max={50} step={1} display={`${p.extraExpensePct > 0 ? "+" : ""}${p.extraExpensePct} %`} onChange={(v) => setP({ ...p, extraExpensePct: v })} />
          <Slider label="Dépense supplémentaire / mois" value={p.extraExpenseMonthly} min={0} max={10000} step={100} display={formatEUR(p.extraExpenseMonthly, { round: true })} onChange={(v) => setP({ ...p, extraExpenseMonthly: v })} />
          <Slider label="Report des paiements fournisseurs" value={p.supplierDelayDays} min={-15} max={45} step={1} display={`${p.supplierDelayDays > 0 ? "+" : ""}${p.supplierDelayDays} j`} onChange={(v) => setP({ ...p, supplierDelayDays: v })} />
          <Slider label="Retard des encaissements de CA" value={p.customerDelayDays} min={0} max={30} step={1} display={`+${p.customerDelayDays} j`} onChange={(v) => setP({ ...p, customerDelayDays: v })} />
          <label className="mt-3 flex items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-forest-700" checked={onlyCertain} onChange={(e) => setOnlyCertain(e.target.checked)} />Ne compter que les encaissements confirmés</label>
          <div className="mt-4 flex flex-wrap gap-2">
            {current && <button className={buttonClass("ghost", "sm")} onClick={() => setP(toParams(current))} disabled={!dirty}><RotateCcw className="size-4" />Réinitialiser</button>}
            {canWrite && current && <button className={buttonClass("primary", "sm")} onClick={saveScenario} disabled={!dirty || pending}><Save className="size-4" />Enregistrer « {current.name} »</button>}
            {canWrite && <button className={buttonClass("secondary", "sm")} onClick={archive} disabled={pending}><Archive className="size-4" />Archiver cette prévision</button>}
          </div>
        </Card>
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-8">
            <div className="card p-3"><p className="text-[10px] font-semibold uppercase tracking-wider text-forest-500">Aujourd&apos;hui (réel)</p><Money value={toEuros(referenceBalance)} round className="font-display text-lg font-semibold" /></div>
            {HORIZONS.map((h) => {
              const v = toEuros(onlyCertain ? f.days[h].closingConfirmedOnly : f.horizons[h]);
              return <div key={h} className="card p-3"><p className="text-[10px] font-semibold uppercase tracking-wider text-forest-500">J+{h}</p><Money value={v} round className={clsx("font-display text-lg font-semibold", v < 0 ? "text-negative" : v < threshold ? "text-[#8a6212]" : "text-forest-800")} /></div>;
            })}
          </div>
          <Card title="Évolution de la trésorerie" actions={<div className="flex gap-1">{[30, 90, 180, 365].map((h) => <button key={h} className={buttonClass(h === horizon ? "primary" : "ghost", "sm")} onClick={() => setHorizon(h)}>{h} j</button>)}</div>}>
            <ForecastChart data={data} threshold={threshold} height={340} />
            <p className="mt-2 text-xs text-muted">
              Point bas {formatEUR(toEuros(f.minBalance.amount))} le {formatDate(f.minBalance.date)}
              {f.firstNegativeDate ? <> · <span className="font-semibold text-negative">solde négatif dès le {formatDate(f.firstNegativeDate)}</span></> : " · pas de solde négatif sur 12 mois"}
              {f.lateCount > 0 && <> · {f.lateCount} engagement(s) en retard reporté(s) à aujourd&apos;hui</>}
              {f.toReconcile.length > 0 && <> · {f.toReconcile.length} prélèvement(s) passé(s) réputé(s) réalisé(s), à rapprocher</>}
            </p>
          </Card>
        </div>
      </div>

      <Card title="Prévision mensuelle" bodyClassName="p-0">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="bg-forest-50/70"><tr><th className="table-head">Mois</th><th className="table-head text-right">Début</th><th className="table-head text-right">Encaissements</th><th className="table-head text-right">Décaissements</th><th className="table-head text-right">Fin</th><th className="table-head text-right">Point bas</th></tr></thead>
            <tbody className="divide-y divide-forest-100">{months.slice(0, 13).map((m) => (
              <tr key={m.key}><td className="table-cell capitalize">{formatMonth(`${m.key}-01`)}</td><td className="table-cell text-right"><Money value={toEuros(m.opening)} round /></td><td className="table-cell text-right text-positive"><Money value={toEuros(m.inflows)} round /></td><td className="table-cell text-right text-terra-600"><Money value={toEuros(m.outflows)} round /></td><td className="table-cell text-right font-semibold"><Money value={toEuros(m.closing)} round /></td><td className={clsx("table-cell text-right", m.min < 0 && "text-negative font-semibold")}><Money value={toEuros(m.min)} round /></td></tr>
            ))}</tbody>
          </table>
        </div>
      </Card>

      <Card title="Prochains mouvements (30 jours)" subtitle="Avec le niveau de fiabilité de chaque montant" bodyClassName="p-0">
        <ul className="divide-y divide-forest-100">
          {f.movements.filter((m) => m.date <= addDays(today, 30)).slice(0, 80).map((m) => (
            <li key={m.id} className="flex items-center justify-between gap-3 px-5 py-2 text-sm">
              <div className="flex min-w-0 items-center gap-3"><span className="w-20 shrink-0 text-xs text-muted">{formatDate(m.date)}</span><span className="truncate">{m.label}</span>
                <Badge tone={m.reliability === "estime" ? "sage" : "info"}>{m.reliability === "estime" ? "Estimation" : "Confirmé"}</Badge>
                <span className="hidden text-xs text-muted md:inline">{SOURCE_LABELS[m.sourceType]}</span>
                {m.late && <Badge tone="negative">En retard</Badge>}{m.adjusted && <Badge tone="terra">Ajusté</Badge>}</div>
              <Money value={toEuros(m.amount)} colored sign className="font-semibold" />
            </li>
          ))}
        </ul>
      </Card>

      <Card title="Historique des prévisions archivées" subtitle="Comparez ce qui était prévu à ce qui s'est réalisé" bodyClassName="p-0">
        {snapshots.length === 0 ? <p className="px-5 py-6 text-center text-sm text-muted">Aucune prévision archivée. Le cron quotidien en archive une chaque lundi ; vous pouvez aussi archiver manuellement.</p> : (
          <div className="overflow-x-auto"><table className="w-full min-w-[720px] text-sm">
            <thead className="bg-forest-50/70"><tr><th className="table-head">Archivée le</th><th className="table-head">Scénario</th><th className="table-head text-right">Solde de départ</th><th className="table-head text-right">Prévu J+30</th><th className="table-head text-right">Réel J+30</th><th className="table-head text-right">Écart</th></tr></thead>
            <tbody className="divide-y divide-forest-100">{snapshots.map((s) => {
              const target = addDays(s.reference_date, 30);
              const real = target <= today ? toEuros(realBalanceAt(target)) : null;
              const planned = Number(s.horizons?.["30"] ?? 0);
              return <tr key={s.id}><td className="table-cell">{formatDate(s.reference_date)}</td><td className="table-cell capitalize">{s.scenario_kind}</td><td className="table-cell text-right"><Money value={Number(s.reference_balance)} round /></td><td className="table-cell text-right"><Money value={planned} round /></td><td className="table-cell text-right">{real === null ? <span className="text-muted">à venir</span> : <Money value={real} round />}</td><td className="table-cell text-right">{real === null ? "—" : <Money value={real - planned} round sign colored />}</td></tr>;
            })}</tbody>
          </table></div>
        )}
      </Card>
    </div>
  );
}

function Slider({ label, value, min, max, step, display, onChange }: { label: string; value: number; min: number; max: number; step: number; display: string; onChange: (v: number) => void }) {
  return (
    <div className="mb-3">
      <div className="flex items-center justify-between text-sm"><span className="font-medium text-forest-700">{label}</span><span className="num font-semibold text-forest-800">{display}</span></div>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="mt-1 w-full accent-terra-500" aria-label={label} />
    </div>
  );
}
