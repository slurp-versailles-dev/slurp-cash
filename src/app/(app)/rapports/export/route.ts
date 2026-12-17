import { NextResponse, type NextRequest } from "next/server";
import ExcelJS from "exceljs";
import { jsPDF } from "jspdf";
import { autoTable } from "jspdf-autotable";
import { getContext } from "@/lib/context";
import { buildDataset, REPORTS, type Dataset, type ReportKey } from "@/lib/reports/datasets";
import { todayParis } from "@/lib/dates";

const eur = (n: number) => n.toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).replace(/\u202f|\u00a0/g, " ") + " €";

function toCsv(d: Dataset) {
  const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const lines = [d.columns.map((c) => esc(c.label)).join(";"), ...d.rows.map((r) => r.map((v, i) => (d.columns[i]?.money && typeof v === "number" ? esc(v.toFixed(2).replace(".", ",")) : esc(v))).join(";"))];
  return "\ufeff" + lines.join("\r\n");
}

async function toXlsx(d: Dataset, company: string) {
  const wb = new ExcelJS.Workbook();
  wb.creator = "SLURP CASH";
  const ws = wb.addWorksheet(d.title.slice(0, 31).replace(/[\\/*?:[\]]/g, " "));
  ws.addRow([`${company} : ${d.title}`]).font = { bold: true, size: 13 };
  ws.addRow([d.subtitle]).font = { italic: true, color: { argb: "FF6B6A55" } };
  ws.addRow([]);
  const head = ws.addRow(d.columns.map((c) => c.label));
  head.font = { bold: true, color: { argb: "FFFFFFFF" } };
  head.eachCell((c) => (c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF45432D" } }));
  for (const r of d.rows) ws.addRow(r);
  d.columns.forEach((c, i) => {
    const col = ws.getColumn(i + 1);
    col.width = c.money ? 16 : Math.min(45, Math.max(12, c.label.length + 4));
    if (c.money) col.numFmt = '#,##0.00 "€";[Red]-#,##0.00 "€"';
  });
  ws.views = [{ state: "frozen", ySplit: 4 }];
  return Buffer.from(await wb.xlsx.writeBuffer());
}

function toPdf(d: Dataset, company: string) {
  const doc = new jsPDF({ orientation: d.columns.length > 6 ? "landscape" : "portrait", unit: "mm", format: "a4" });
  doc.setFontSize(14);
  doc.setTextColor(69, 67, 45);
  doc.text(`${company} : ${d.title}`, 14, 16);
  doc.setFontSize(9);
  doc.setTextColor(110, 110, 100);
  doc.text(`${d.subtitle} Édité le ${todayParis()}.`, 14, 22, { maxWidth: 260 });
  autoTable(doc, {
    startY: 28,
    head: [d.columns.map((c) => c.label)],
    body: d.rows.map((r) => r.map((v, i) => (d.columns[i]?.money && typeof v === "number" ? eur(v) : String(v ?? "")))),
    styles: { fontSize: 8, cellPadding: 1.5 },
    headStyles: { fillColor: [69, 67, 45], textColor: 255 },
    alternateRowStyles: { fillColor: [247, 243, 236] },
    columnStyles: Object.fromEntries(d.columns.map((c, i) => [i, c.money ? { halign: "right" as const } : {}])),
  });
  return Buffer.from(doc.output("arraybuffer"));
}

export async function GET(req: NextRequest) {
  const ctx = await getContext();
  const key = req.nextUrl.searchParams.get("rapport") as ReportKey;
  const format = req.nextUrl.searchParams.get("format") ?? "csv";
  if (!(key in REPORTS) || !["csv", "xlsx", "pdf"].includes(format)) return NextResponse.json({ error: "Rapport inconnu" }, { status: 400 });
  const d = await buildDataset(ctx.supabase, ctx.company.id, key, { month: req.nextUrl.searchParams.get("mois") ?? undefined });
  const name = `slurp-cash-${key}-${todayParis()}.${format}`;
  const headers = { "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "no-store" };
  if (format === "csv") return new NextResponse(toCsv(d), { headers: { ...headers, "Content-Type": "text/csv; charset=utf-8" } });
  if (format === "xlsx") return new NextResponse(new Uint8Array(await toXlsx(d, ctx.company.name)), { headers: { ...headers, "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" } });
  return new NextResponse(new Uint8Array(toPdf(d, ctx.company.name)), { headers: { ...headers, "Content-Type": "application/pdf" } });
}
