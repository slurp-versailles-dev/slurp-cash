"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { DataTable } from "@/components/data-table";
import { useApp, useToast } from "@/components/providers";
import { buttonClass } from "@/components/ui";
import { updateSettings } from "../../actions";
import type { CompanySettings } from "@/lib/settings";

type Row = Record<string, unknown> & { id: string };
const MONTHS = ["Janv.", "Févr.", "Mars", "Avr.", "Mai", "Juin", "Juil.", "Août", "Sept.", "Oct.", "Nov.", "Déc."];
const DAYS = ["Lun.", "Mar.", "Mer.", "Jeu.", "Ven.", "Sam.", "Dim."];

export function RevenueTables({ daily, targets }: { daily: Row[]; targets: Row[] }) {
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <DataTable title="CA quotidien réel" resource="revenue_daily" rows={daily} createLabel="Saisir le CA du jour" exportName="ca-quotidien"
        columns={[{ key: "date", label: "Date", format: "date" }, { key: "amount_ttc", label: "TTC", format: "money", align: "right" }, { key: "amount_ht", label: "HT", format: "money", align: "right", hideOnMobile: true }, { key: "cb_amount", label: "CB", format: "money", align: "right", hideOnMobile: true }, { key: "cash_amount", label: "Espèces", format: "money", align: "right", hideOnMobile: true }, { key: "meal_voucher_amount", label: "Titres-resto", format: "money", align: "right", hideOnMobile: true }, { key: "covers", label: "Couverts", format: "number", align: "right", hideOnMobile: true }]}
        emptyText="Saisissez le CA de chaque jour (ticket Z) ou importez l'export de caisse." />
      <DataTable title="Objectifs mensuels" resource="revenue_targets" rows={targets} createLabel="Objectif" exportName="objectifs-ca"
        columns={[{ key: "month", label: "Mois", format: "date" }, { key: "target_ttc", label: "Objectif TTC", format: "money", align: "right" }, { key: "target_ht", label: "HT", format: "money", align: "right" }, { key: "notes", label: "Notes", hideOnMobile: true }]}
        emptyText="Sans objectif, la prévision utilise le CA mensuel de référence × saisonnalité." />
    </div>
  );
}

export function RevenueSettingsForm({ settings }: { settings: CompanySettings }) {
  const { isAdmin } = useApp();
  const toast = useToast();
  const router = useRouter();
  const [s, setS] = useState(settings);
  const [pending, start] = useTransition();
  const num = (v: string) => Number(v.replace(",", "."));
  const save = () => start(async () => {
    const r = await updateSettings({
      default_monthly_revenue_ttc: s.default_monthly_revenue_ttc, average_sales_vat_rate: s.average_sales_vat_rate, seasonality: s.seasonality, weekday_weights: s.weekday_weights,
      payment_mix: s.payment_mix, cb_delay_business_days: s.cb_delay_business_days, cb_commission_pct: s.cb_commission_pct, meal_voucher_delay_days: s.meal_voucher_delay_days,
      meal_voucher_commission_pct: s.meal_voucher_commission_pct, cash_deposit_weekday: s.cash_deposit_weekday,
    });
    if (r.ok) { toast(r.message ?? "Enregistré."); router.refresh(); } else toast(r.error, "error");
  });
  const mixTotal = s.payment_mix.cb + s.payment_mix.cash + s.payment_mix.meal_voucher + s.payment_mix.other;
  return (
    <div className="space-y-3 text-sm">
      <div className="grid grid-cols-2 gap-2">
        <div><label className="label">CA mensuel de référence TTC</label><input className="input num" value={s.default_monthly_revenue_ttc} onChange={(e) => setS({ ...s, default_monthly_revenue_ttc: num(e.target.value) || 0 })} /></div>
        <div><label className="label">Taux moyen de TVA sur ventes</label><input className="input num" value={s.average_sales_vat_rate} onChange={(e) => setS({ ...s, average_sales_vat_rate: num(e.target.value) || 0 })} /></div>
      </div>
      <div>
        <p className="label">Saisonnalité (coefficient par mois)</p>
        <div className="grid grid-cols-6 gap-1">{MONTHS.map((m, i) => <label key={m} className="text-center text-[10px] text-muted">{m}<input className="input num px-1 text-center" value={s.seasonality[i]} onChange={(e) => { const a = [...s.seasonality]; a[i] = num(e.target.value) || 0; setS({ ...s, seasonality: a }); }} /></label>)}</div>
      </div>
      <div>
        <p className="label">Poids des jours (0 = fermé)</p>
        <div className="grid grid-cols-7 gap-1">{DAYS.map((d, i) => <label key={d} className="text-center text-[10px] text-muted">{d}<input className="input num px-1 text-center" value={s.weekday_weights[i]} onChange={(e) => { const a = [...s.weekday_weights]; a[i] = num(e.target.value) || 0; setS({ ...s, weekday_weights: a }); }} /></label>)}</div>
      </div>
      <div>
        <p className="label">Répartition des encaissements (%)</p>
        <div className="grid grid-cols-4 gap-1">{(["cb", "cash", "meal_voucher", "other"] as const).map((k) => <label key={k} className="text-center text-[10px] text-muted">{{ cb: "CB", cash: "Espèces", meal_voucher: "Titres", other: "Autres" }[k]}<input className="input num px-1 text-center" value={Math.round(s.payment_mix[k] * 100)} onChange={(e) => setS({ ...s, payment_mix: { ...s.payment_mix, [k]: (num(e.target.value) || 0) / 100 } })} /></label>)}</div>
        {Math.abs(mixTotal - 1) > 0.01 && <p className="mt-1 text-xs text-[#8a6212]">Total {Math.round(mixTotal * 100)} % : il sera ramené à 100 %.</p>}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div><label className="label">Reversement CB (jours ouvrés)</label><input className="input num" value={s.cb_delay_business_days} onChange={(e) => setS({ ...s, cb_delay_business_days: Math.round(num(e.target.value) || 0) })} /></div>
        <div><label className="label">Commission CB (%)</label><input className="input num" value={s.cb_commission_pct} onChange={(e) => setS({ ...s, cb_commission_pct: num(e.target.value) || 0 })} /></div>
        <div><label className="label">Délai titres-restaurant (jours)</label><input className="input num" value={s.meal_voucher_delay_days} onChange={(e) => setS({ ...s, meal_voucher_delay_days: Math.round(num(e.target.value) || 0) })} /></div>
        <div><label className="label">Commission titres (%)</label><input className="input num" value={s.meal_voucher_commission_pct} onChange={(e) => setS({ ...s, meal_voucher_commission_pct: num(e.target.value) || 0 })} /></div>
        <div className="col-span-2"><label className="label">Jour de dépôt des espèces</label><select className="input" value={s.cash_deposit_weekday} onChange={(e) => setS({ ...s, cash_deposit_weekday: Number(e.target.value) })}>{["Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi", "Dimanche"].map((d, i) => <option key={d} value={i + 1}>{d}</option>)}</select></div>
      </div>
      {isAdmin ? <button className={buttonClass("primary")} disabled={pending} onClick={save}>{pending ? "…" : "Enregistrer et recalculer"}</button> : <p className="text-xs text-muted">Modifiable par un administrateur.</p>}
    </div>
  );
}
