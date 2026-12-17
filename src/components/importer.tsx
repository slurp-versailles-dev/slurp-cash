"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { FileUp, CheckCircle2, AlertTriangle } from "lucide-react";
import { IMPORT_KINDS, guessColumns, type ImportKind } from "@/lib/import-kinds";
import { importData, parseSpreadsheet, type ImportReport } from "@/app/(app)/import-actions";
import { useApp, useToast } from "./providers";
import { buttonClass } from "./ui";
import { parseAmount } from "@/lib/money";

export function Importer({ kind, defaultLoanId }: { kind: ImportKind; defaultLoanId?: string }) {
  const def = IMPORT_KINDS[kind];
  const { refs, canWrite } = useApp();
  const toast = useToast();
  const router = useRouter();
  const [file, setFile] = useState<{ name: string; headers: string[]; records: Record<string, unknown>[] } | null>(null);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [account, setAccount] = useState(refs.bank_accounts[0]?.id ?? "");
  const [loan, setLoan] = useState(defaultLoanId ?? refs.loans[0]?.id ?? "");
  const [closing, setClosing] = useState("");
  const [report, setReport] = useState<ImportReport | null>(null);
  const [pending, start] = useTransition();

  const onFile = (f: File | undefined) => {
    if (!f) return;
    setReport(null);
    const fd = new FormData();
    fd.append("file", f);
    start(async () => {
      const r = await parseSpreadsheet(fd);
      if (!r.ok) return toast(r.error, "error");
      setFile({ name: r.fileName, headers: r.headers, records: r.records });
      setMapping(guessColumns(kind, r.headers));
    });
  };

  const submit = () => {
    if (!file) return;
    start(async () => {
      const r = await importData(kind, mapping, file.records, { bankAccountId: account, loanId: loan, closingBalance: closing ? parseAmount(closing) : null, fileName: file.name });
      setReport(r);
      if (r.ok) { toast(`${r.imported} ligne(s) importée(s), ${r.duplicates} doublon(s) ignoré(s).`); router.refresh(); }
      else toast(r.error ?? "Import impossible.", "error");
    });
  };

  if (!canWrite) return <p className="text-sm text-muted">Votre rôle ne permet pas d&apos;importer des données.</p>;

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">{def.description}</p>
      {kind === "bank" && (
        refs.bank_accounts.length === 0 ? <p className="rounded-xl bg-[#fbf3e1] px-3 py-2 text-sm text-[#7a5410]">Créez d&apos;abord un compte bancaire dans Paramètres &gt; Comptes bancaires.</p> : (
          <div className="grid gap-3 sm:grid-cols-2">
            <div><label className="label">Compte bancaire</label><select className="input" value={account} onChange={(e) => setAccount(e.target.value)}>{refs.bank_accounts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}</select></div>
            <div><label className="label">Solde de fin de relevé (facultatif)</label><input className="input num" inputMode="decimal" placeholder="ex. 18 452,30" value={closing} onChange={(e) => setClosing(e.target.value)} /><p className="mt-1 text-xs text-muted">Mis à jour comme « dernier solde communiqué » du compte.</p></div>
          </div>
        )
      )}
      {kind === "loan_schedule" && (
        <div><label className="label">Emprunt</label><select className="input" value={loan} onChange={(e) => setLoan(e.target.value)}>{refs.loans.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}</select></div>
      )}
      <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-forest-200 bg-forest-50/50 px-6 py-8 text-center hover:border-forest-400">
        <FileUp className="size-8 text-sage-500" />
        <span className="text-sm font-semibold text-forest-700">{file ? file.name : "Choisir un fichier CSV ou Excel (.xlsx)"}</span>
        <span className="text-xs text-muted">{file ? `${file.records.length} lignes détectées` : "4 Mo maximum"}</span>
        <input type="file" className="sr-only" accept=".csv,.txt,.xlsx,.xlsm" onChange={(e) => onFile(e.target.files?.[0])} />
      </label>
      {file && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {def.fields.map((f) => (
              <div key={f.key}>
                <label className="label">{f.label}{f.required && " *"}</label>
                <select className="input" value={mapping[f.key] ?? ""} onChange={(e) => setMapping((m) => ({ ...m, [f.key]: e.target.value }))}>
                  <option value="">— Ignorer —</option>
                  {file.headers.map((h) => <option key={h} value={h}>{h}</option>)}
                </select>
              </div>
            ))}
          </div>
          <div className="overflow-x-auto rounded-xl border border-forest-100">
            <table className="w-full text-xs">
              <thead className="bg-forest-50"><tr>{file.headers.map((h) => <th key={h} className="table-head">{h}</th>)}</tr></thead>
              <tbody>{file.records.slice(0, 6).map((r, i) => <tr key={i} className="border-t border-forest-100">{file.headers.map((h) => <td key={h} className="px-3 py-1.5">{r[h] instanceof Date ? (r[h] as Date).toLocaleDateString("fr-FR") : String(r[h] ?? "")}</td>)}</tr>)}</tbody>
            </table>
          </div>
          <button className={buttonClass("primary")} disabled={pending} onClick={submit}><FileUp className="size-4" />{pending ? "Import en cours…" : `Importer ${file.records.length} lignes`}</button>
        </>
      )}
      {report && (
        <div className={`rounded-2xl px-4 py-3 text-sm ${report.ok ? "bg-[#eef4ea] text-positive" : "bg-[#f8eceb] text-negative"}`}>
          <p className="flex items-center gap-2 font-semibold">{report.ok ? <CheckCircle2 className="size-4" /> : <AlertTriangle className="size-4" />}{report.ok ? "Import terminé" : report.error}</p>
          <p className="mt-1 text-forest-700">{report.imported} importée(s) · {report.duplicates} doublon(s) ignoré(s) · {report.errors.length} erreur(s)</p>
          {report.errors.length > 0 && <ul className="mt-2 max-h-40 overflow-auto text-xs text-negative">{report.errors.slice(0, 50).map((e, i) => <li key={i}>Ligne {e.line} : {e.message}</li>)}</ul>}
        </div>
      )}
      {pending && !file && <p className="text-sm text-muted">Lecture du fichier…</p>}
    </div>
  );
}
