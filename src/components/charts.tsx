"use client";

import { useState } from "react";
import {
  Area, AreaChart, Bar, BarChart, CartesianGrid, ComposedChart, Legend, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import { formatEUR } from "@/lib/money";
import { formatDate, formatMonthShort } from "@/lib/dates";
import { Table2, LineChart as LineIcon } from "lucide-react";

/**
 * Palette validée (scripts dataviz) : prudent #BA6F46, réaliste #45432D, optimiste #5B8A72.
 * Séparation daltonisme et vision normale OK ; l'identité est aussi portée par le tracé (pointillés) et la légende.
 */
export const SERIES = { prudent: "#BA6F46", realiste: "#45432D", optimiste: "#5B8A72", in: "#5B8A72", out: "#BA6F46" };
const GRID = "#E7E6DA";
const AXIS = "#6F6C5A";

const euroTick = (v: number) => {
  const a = Math.abs(v);
  if (a >= 1000) return `${(v / 1000).toLocaleString("fr-FR", { maximumFractionDigits: 0 })} k€`;
  return `${v.toLocaleString("fr-FR")} €`;
};

function ChartFrame({ title, children, table, height = 300, actions }: { title?: string; children: React.ReactNode; table: React.ReactNode; height?: number; actions?: React.ReactNode }) {
  const [showTable, setShowTable] = useState(false);
  return (
    <div>
      <div className="mb-2 flex items-center justify-between gap-2">
        {title ? <p className="text-xs font-semibold uppercase tracking-wide text-forest-500">{title}</p> : <span />}
        <div className="flex items-center gap-2">
          {actions}
          <button onClick={() => setShowTable((s) => !s)} className="no-print inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-forest-500 hover:bg-forest-100" aria-pressed={showTable}>
            {showTable ? <LineIcon className="size-3.5" /> : <Table2 className="size-3.5" />}{showTable ? "Graphique" : "Tableau"}
          </button>
        </div>
      </div>
      {showTable ? <div className="max-h-[320px] overflow-auto rounded-xl border border-forest-100">{table}</div> : <div style={{ height }}>{children}</div>}
    </div>
  );
}

function TooltipBox({ title, rows }: { title: string; rows: { label: string; value: number; color?: string; dashed?: boolean }[] }) {
  return (
    <div className="rounded-xl border border-forest-100 bg-paper px-3 py-2 text-xs shadow-xl">
      <p className="mb-1 font-semibold text-forest-800">{title}</p>
      {rows.map((r) => (
        <p key={r.label} className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-1.5 text-muted">{r.color && <span className="inline-block h-0.5 w-3" style={{ background: r.color, borderTop: r.dashed ? `2px dashed ${r.color}` : undefined }} />}{r.label}</span>
          <span className={`num font-semibold ${r.value < 0 ? "text-negative" : "text-forest-800"}`}>{formatEUR(r.value)}</span>
        </p>
      ))}
    </div>
  );
}

export interface ForecastPoint { date: string; realiste: number; prudent?: number; optimiste?: number; certain?: number }

export function ForecastChart({ data, threshold, height = 320, showScenarios = true }: { data: ForecastPoint[]; threshold?: number; height?: number; showScenarios?: boolean }) {
  const table = (
    <table className="w-full text-xs">
      <thead className="sticky top-0 bg-forest-50"><tr><th className="table-head">Date</th>{showScenarios && <th className="table-head text-right">Prudent</th>}<th className="table-head text-right">Réaliste</th>{showScenarios && <th className="table-head text-right">Optimiste</th>}</tr></thead>
      <tbody>{data.map((d) => <tr key={d.date} className="border-t border-forest-100"><td className="table-cell">{formatDate(d.date)}</td>{showScenarios && <td className="table-cell num text-right">{formatEUR(d.prudent)}</td>}<td className="table-cell num text-right">{formatEUR(d.realiste)}</td>{showScenarios && <td className="table-cell num text-right">{formatEUR(d.optimiste)}</td>}</tr>)}</tbody>
    </table>
  );
  return (
    <ChartFrame table={table} height={height}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <defs>
            <linearGradient id="realisteFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={SERIES.realiste} stopOpacity={0.18} />
              <stop offset="100%" stopColor={SERIES.realiste} stopOpacity={0.01} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis dataKey="date" tickFormatter={(d) => formatDate(d).slice(0, 5)} tick={{ fill: AXIS, fontSize: 11 }} tickLine={false} axisLine={{ stroke: GRID }} minTickGap={28} />
          <YAxis tickFormatter={euroTick} tick={{ fill: AXIS, fontSize: 11 }} tickLine={false} axisLine={false} width={64} />
          <Tooltip cursor={{ stroke: AXIS, strokeDasharray: "3 3" }} content={({ active, payload, label }) => active && payload?.length ? (
            <TooltipBox title={formatDate(String(label))} rows={[
              ...(showScenarios && payload.find((p) => p.dataKey === "optimiste") ? [{ label: "Optimiste", value: Number(payload.find((p) => p.dataKey === "optimiste")!.value), color: SERIES.optimiste, dashed: true }] : []),
              { label: "Réaliste", value: Number(payload.find((p) => p.dataKey === "realiste")?.value ?? 0), color: SERIES.realiste },
              ...(showScenarios && payload.find((p) => p.dataKey === "prudent") ? [{ label: "Prudent", value: Number(payload.find((p) => p.dataKey === "prudent")!.value), color: SERIES.prudent, dashed: true }] : []),
            ]} />
          ) : null} />
          {showScenarios && <Legend verticalAlign="top" align="right" iconType="plainline" wrapperStyle={{ fontSize: 12, paddingBottom: 8 }} />}
          <ReferenceLine y={0} stroke="#B0413E" strokeWidth={1} />
          {threshold !== undefined && threshold > 0 && <ReferenceLine y={threshold} stroke={AXIS} strokeDasharray="4 4" label={{ value: `Seuil ${euroTick(threshold)}`, position: "insideTopLeft", fill: AXIS, fontSize: 11 }} />}
          <Area type="monotone" dataKey="realiste" name="Réaliste" stroke={SERIES.realiste} strokeWidth={2.5} fill="url(#realisteFill)" dot={false} activeDot={{ r: 5, stroke: "#FFFDF9", strokeWidth: 2 }} />
          {showScenarios && <Line type="monotone" dataKey="prudent" name="Prudent" stroke={SERIES.prudent} strokeWidth={2} strokeDasharray="6 4" dot={false} activeDot={{ r: 4, stroke: "#FFFDF9", strokeWidth: 2 }} />}
          {showScenarios && <Line type="monotone" dataKey="optimiste" name="Optimiste" stroke={SERIES.optimiste} strokeWidth={2} strokeDasharray="2 3" dot={false} activeDot={{ r: 4, stroke: "#FFFDF9", strokeWidth: 2 }} />}
        </ComposedChart>
      </ResponsiveContainer>
    </ChartFrame>
  );
}

export function FlowsChart({ data, height = 260, labelFormat = "month" }: { data: { key: string; label?: string; inflows: number; outflows: number }[]; height?: number; labelFormat?: "month" | "raw" }) {
  const fmt = (k: string) => (labelFormat === "month" ? formatMonthShort(`${k}-01`) : k);
  const table = (
    <table className="w-full text-xs">
      <thead className="sticky top-0 bg-forest-50"><tr><th className="table-head">Période</th><th className="table-head text-right">Encaissements</th><th className="table-head text-right">Décaissements</th><th className="table-head text-right">Solde</th></tr></thead>
      <tbody>{data.map((d) => <tr key={d.key} className="border-t border-forest-100"><td className="table-cell">{d.label ?? fmt(d.key)}</td><td className="table-cell num text-right">{formatEUR(d.inflows)}</td><td className="table-cell num text-right">{formatEUR(d.outflows)}</td><td className="table-cell num text-right">{formatEUR(d.inflows - d.outflows)}</td></tr>)}</tbody>
    </table>
  );
  return (
    <ChartFrame table={table} height={height}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barGap={2}>
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis dataKey="key" tickFormatter={(k) => data.find((d) => d.key === k)?.label ?? fmt(k)} tick={{ fill: AXIS, fontSize: 11 }} tickLine={false} axisLine={{ stroke: GRID }} />
          <YAxis tickFormatter={euroTick} tick={{ fill: AXIS, fontSize: 11 }} tickLine={false} axisLine={false} width={64} />
          <Tooltip cursor={{ fill: "#F4F4EF" }} content={({ active, payload, label }) => active && payload?.length ? (
            <TooltipBox title={data.find((d) => d.key === label)?.label ?? fmt(String(label))} rows={[
              { label: "Encaissements", value: Number(payload[0]?.value ?? 0), color: SERIES.in },
              { label: "Décaissements", value: Number(payload[1]?.value ?? 0), color: SERIES.out },
            ]} />
          ) : null} />
          <Legend verticalAlign="top" align="right" iconType="circle" wrapperStyle={{ fontSize: 12, paddingBottom: 8 }} />
          <Bar dataKey="inflows" name="Encaissements" fill={SERIES.in} radius={[4, 4, 0, 0]} maxBarSize={28} />
          <Bar dataKey="outflows" name="Décaissements" fill={SERIES.out} radius={[4, 4, 0, 0]} maxBarSize={28} />
        </BarChart>
      </ResponsiveContainer>
    </ChartFrame>
  );
}

export function TrendChart({ data, height = 220, series }: { data: Record<string, number | string>[]; height?: number; series: { key: string; label: string; color: string; dashed?: boolean }[] }) {
  const table = (
    <table className="w-full text-xs">
      <thead className="sticky top-0 bg-forest-50"><tr><th className="table-head">Mois</th>{series.map((s) => <th key={s.key} className="table-head text-right">{s.label}</th>)}</tr></thead>
      <tbody>{data.map((d) => <tr key={String(d.key)} className="border-t border-forest-100"><td className="table-cell">{formatMonthShort(`${d.key}-01`)} {String(d.key).slice(0, 4)}</td>{series.map((s) => <td key={s.key} className="table-cell num text-right">{formatEUR(Number(d[s.key] ?? 0))}</td>)}</tr>)}</tbody>
    </table>
  );
  return (
    <ChartFrame table={table} height={height}>
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis dataKey="key" tickFormatter={(k) => formatMonthShort(`${k}-01`)} tick={{ fill: AXIS, fontSize: 11 }} tickLine={false} axisLine={{ stroke: GRID }} />
          <YAxis tickFormatter={euroTick} tick={{ fill: AXIS, fontSize: 11 }} tickLine={false} axisLine={false} width={64} />
          <Tooltip content={({ active, payload, label }) => active && payload?.length ? (
            <TooltipBox title={`${formatMonthShort(`${label}-01`)} ${String(label).slice(0, 4)}`} rows={series.map((s) => ({ label: s.label, value: Number(payload.find((p) => p.dataKey === s.key)?.value ?? 0), color: s.color, dashed: s.dashed }))} />
          ) : null} />
          {series.length > 1 && <Legend verticalAlign="top" align="right" iconType="plainline" wrapperStyle={{ fontSize: 12, paddingBottom: 8 }} />}
          {series.map((s) => (
            <Area key={s.key} type="monotone" dataKey={s.key} name={s.label} stroke={s.color} strokeWidth={2} strokeDasharray={s.dashed ? "6 4" : undefined} fill={s.color} fillOpacity={s.dashed ? 0 : 0.08} dot={false} activeDot={{ r: 4, stroke: "#FFFDF9", strokeWidth: 2 }} />
          ))}
        </AreaChart>
      </ResponsiveContainer>
    </ChartFrame>
  );
}
