import type { Metadata } from "next";
import { FileBarChart, FileSpreadsheet, FileText, FileDown } from "lucide-react";
import { getContext } from "@/lib/context";
import { REPORTS } from "@/lib/reports/datasets";
import { buildDataset } from "@/lib/reports/datasets";
import { Card, PageHeader, buttonClass } from "@/components/ui";
import { formatEUR } from "@/lib/money";

export const metadata: Metadata = { title: "Rapports" };

export default async function ReportsPage({ searchParams }: { searchParams: Promise<{ apercu?: string }> }) {
  const sp = await searchParams;
  const ctx = await getContext();
  const preview = sp.apercu && sp.apercu in REPORTS ? await buildDataset(ctx.supabase, ctx.company.id, sp.apercu as keyof typeof REPORTS) : null;
  return (
    <div className="space-y-4">
      <PageHeader icon={FileBarChart} title="Rapports et exports" subtitle="À transmettre à votre expert-comptable ou à votre banque. Formats CSV (séparateur « ; »), Excel et PDF." />
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {Object.entries(REPORTS).map(([key, title]) => (
          <Card key={key} title={title}>
            <div className="flex flex-wrap gap-2">
              <a className={buttonClass("secondary", "sm")} href={`/rapports/export?rapport=${key}&format=xlsx`}><FileSpreadsheet className="size-4" />Excel</a>
              <a className={buttonClass("secondary", "sm")} href={`/rapports/export?rapport=${key}&format=pdf`}><FileText className="size-4" />PDF</a>
              <a className={buttonClass("ghost", "sm")} href={`/rapports/export?rapport=${key}&format=csv`}><FileDown className="size-4" />CSV</a>
              <a className={buttonClass("ghost", "sm")} href={`/rapports?apercu=${key}`}>Aperçu</a>
            </div>
          </Card>
        ))}
      </div>
      {preview && (
        <Card title={preview.title} subtitle={`${preview.subtitle} ${preview.rows.length} ligne(s), 50 premières affichées.`} bodyClassName="p-0">
          {preview.rows.length === 0 ? <p className="p-5 text-sm text-muted">Aucune donnée pour ce rapport.</p> : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-sm">
                <thead className="bg-forest-50/70"><tr>{preview.columns.map((c) => <th key={c.label} className={`table-head ${c.money ? "text-right" : ""}`}>{c.label}</th>)}</tr></thead>
                <tbody className="divide-y divide-forest-100">
                  {preview.rows.slice(0, 50).map((r, i) => <tr key={i}>{r.map((v, j) => <td key={j} className={`table-cell ${preview.columns[j]?.money ? "num text-right" : ""}`}>{preview.columns[j]?.money && typeof v === "number" ? formatEUR(v) : String(v ?? "")}</td>)}</tr>)}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
