"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import clsx from "clsx";
import { ArrowDownUp, Pencil, Plus, Search, Trash2, Download } from "lucide-react";
import { formatEUR } from "@/lib/money";
import { formatDate } from "@/lib/dates";
import { deleteRecord } from "@/app/(app)/actions";
import { useApp, useToast } from "./providers";
import { ConfirmDialog } from "./modal";
import { ResourceFormModal } from "./resource-form";
import { Badge, buttonClass } from "./ui";
import { STATUS_LABELS, RELIABILITY_LABELS, SOURCE_LABELS } from "@/lib/finance/types";

export type ColFormat = "text" | "money" | "moneySigned" | "date" | "bool" | "status" | "reliability" | "source" | "badge" | "percent" | "number";
export interface Column {
  key: string;
  label: string;
  format?: ColFormat;
  align?: "left" | "right";
  /** Valeurs → libellé et ton pour le format badge. */
  badges?: Record<string, { label: string; tone?: "neutral" | "positive" | "negative" | "warning" | "info" | "terra" | "sage" }>;
  hideOnMobile?: boolean;
  href?: string; // modèle : "/fournisseurs/{id}"
}
export interface Filter { key: string; label: string; options: { value: string; label: string }[] }

type Row = Record<string, unknown> & { id: string };

const STATUS_TONES: Record<string, "neutral" | "positive" | "negative" | "warning" | "info" | "terra" | "sage"> = {
  previsionnel: "sage", confirme: "info", en_attente: "warning", paye: "positive", encaisse: "positive", annule: "neutral", en_retard: "negative",
  a_payer: "info", partiellement_payee: "warning", payee: "positive", annulee: "neutral", brouillon: "warning",
  actif: "positive", suspendu: "warning", resilie: "neutral", active: "negative", lue: "info", resolue: "positive", ignoree: "neutral",
  estimee: "sage", a_declarer: "warning", declaree: "info",
};
const EXTRA_STATUS: Record<string, string> = {
  a_payer: "À payer", partiellement_payee: "Partiellement payée", payee: "Payée", annulee: "Annulée", brouillon: "À vérifier",
  actif: "Actif", suspendu: "Suspendu", resilie: "Résilié", estimee: "Estimée", a_declarer: "À déclarer", declaree: "Déclarée",
};

function get(row: Row, key: string): unknown {
  return key.split(".").reduce<unknown>((o, k) => (o && typeof o === "object" ? (o as Record<string, unknown>)[k] : undefined), row);
}

export function renderCell(row: Row, c: Column): React.ReactNode {
  const v = get(row, c.key);
  switch (c.format) {
    case "money":
      return <span className="num">{formatEUR(v as number)}</span>;
    case "moneySigned": {
      const n = Number(v);
      return <span className={clsx("num font-semibold", n < 0 ? "text-negative" : "text-positive")}>{formatEUR(n, { sign: true })}</span>;
    }
    case "date":
      return formatDate(v as string);
    case "bool":
      return v ? "Oui" : "Non";
    case "percent":
      return v === null || v === undefined ? "—" : `${String(v).replace(".", ",")} %`;
    case "number":
      return v === null || v === undefined ? "—" : String(v);
    case "status":
      return v ? <Badge tone={STATUS_TONES[String(v)] ?? "neutral"}>{(STATUS_LABELS as Record<string, string>)[String(v)] ?? EXTRA_STATUS[String(v)] ?? String(v)}</Badge> : "—";
    case "reliability":
      return v ? <Badge tone={v === "estime" ? "sage" : v === "reel" ? "positive" : "info"}>{RELIABILITY_LABELS[v as keyof typeof RELIABILITY_LABELS]}</Badge> : "—";
    case "source":
      return (SOURCE_LABELS as Record<string, string>)[String(v)] ?? String(v ?? "—");
    case "badge": {
      const b = c.badges?.[String(v)];
      return b ? <Badge tone={b.tone}>{b.label}</Badge> : String(v ?? "—");
    }
    default:
      return v === null || v === undefined || v === "" ? "—" : String(v);
  }
}

export function DataTable({ rows, columns, resource, filters, title, emptyText, createLabel, allowCreate = true, allowEdit = true, allowDelete = true, searchKeys, pageSize = 25, exportName, createOverrides, hiddenFields, extraActions, initialQuery }: {
  rows: Row[]; columns: Column[]; resource?: string; filters?: Filter[]; title?: string; emptyText?: string; createLabel?: string;
  allowCreate?: boolean; allowEdit?: boolean; allowDelete?: boolean; searchKeys?: string[]; pageSize?: number; exportName?: string;
  createOverrides?: Record<string, unknown>; hiddenFields?: string[]; extraActions?: (row: Row) => React.ReactNode; initialQuery?: string;
}) {
  const { canWrite } = useApp();
  const toast = useToast();
  const router = useRouter();
  const [q, setQ] = useState(initialQuery ?? "");
  const [f, setF] = useState<Record<string, string>>({});
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 } | null>(null);
  const [page, setPage] = useState(0);
  const [editing, setEditing] = useState<Row | null | "new">(null);
  const [deleting, setDeleting] = useState<Row | null>(null);
  const [pending, start] = useTransition();
  const [minAmount, setMinAmount] = useState("");

  const moneyKey = columns.find((c) => c.format === "money" || c.format === "moneySigned")?.key;
  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const keys = searchKeys ?? columns.map((c) => c.key);
    let r = rows.filter((row) => {
      if (needle && !keys.some((k) => String(get(row, k) ?? "").toLowerCase().includes(needle))) return false;
      for (const [k, v] of Object.entries(f)) if (v && String(get(row, k) ?? "") !== v) return false;
      if (minAmount && moneyKey && Math.abs(Number(get(row, moneyKey) ?? 0)) < Number(minAmount.replace(",", "."))) return false;
      return true;
    });
    if (sort) {
      r = [...r].sort((a, b) => {
        const x = get(a, sort.key), y = get(b, sort.key);
        if (typeof x === "number" && typeof y === "number") return (x - y) * sort.dir;
        return String(x ?? "").localeCompare(String(y ?? ""), "fr") * sort.dir;
      });
    }
    return r;
  }, [rows, q, f, sort, searchKeys, columns, minAmount, moneyKey]);

  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const visible = filtered.slice(page * pageSize, page * pageSize + pageSize);

  const exportCsv = () => {
    const head = columns.map((c) => c.label);
    const lines = filtered.map((r) => columns.map((c) => {
      const v = get(r, c.key);
      if (c.format === "money" || c.format === "moneySigned") return v === null || v === undefined ? "" : String(v).replace(".", ",");
      return String(v ?? "").replace(/"/g, '""');
    }));
    const csv = [head, ...lines].map((l) => l.map((x) => `"${x}"`).join(";")).join("\r\n");
    const blob = new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${exportName ?? resource ?? "export"}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const doDelete = () => {
    if (!deleting || !resource) return;
    start(async () => {
      const res = await deleteRecord(resource, deleting.id);
      if (res.ok) {
        toast(res.message ?? "Supprimé.");
        setDeleting(null);
        router.refresh();
      } else toast(res.error, "error");
    });
  };

  return (
    <div className="card overflow-hidden">
      <div className="flex flex-col gap-3 border-b border-forest-100 p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-1 flex-wrap items-center gap-2">
          {title && <h2 className="mr-2 text-sm font-bold uppercase tracking-wide text-forest-700">{title}</h2>}
          <div className="relative min-w-48 flex-1 sm:max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-forest-300" />
            <input className="input pl-9" placeholder="Rechercher…" value={q} onChange={(e) => { setQ(e.target.value); setPage(0); }} aria-label="Rechercher" />
          </div>
          {filters?.map((fl) => (
            <select key={fl.key} className="input w-auto" value={f[fl.key] ?? ""} onChange={(e) => { setF((s) => ({ ...s, [fl.key]: e.target.value })); setPage(0); }} aria-label={fl.label}>
              <option value="">{fl.label} : tous</option>
              {fl.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          ))}
          {moneyKey && <input className="input w-32" inputMode="decimal" placeholder="Montant min." value={minAmount} onChange={(e) => setMinAmount(e.target.value)} aria-label="Montant minimum" />}
        </div>
        <div className="flex items-center gap-2">
          <button className={buttonClass("ghost", "sm")} onClick={exportCsv} title="Exporter en CSV"><Download className="size-4" />CSV</button>
          {resource && allowCreate && canWrite && (
            <button className={buttonClass("primary", "sm")} onClick={() => setEditing("new")}><Plus className="size-4" />{createLabel ?? "Ajouter"}</button>
          )}
        </div>
      </div>
      {filtered.length === 0 ? (
        <p className="px-5 py-10 text-center text-sm text-muted">{rows.length === 0 ? emptyText ?? "Aucune donnée pour le moment." : "Aucun résultat pour ces filtres."}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px]">
            <thead className="bg-forest-50/70">
              <tr>
                {columns.map((c) => (
                  <th key={c.key} className={clsx("table-head", c.align === "right" && "text-right", c.hideOnMobile && "hidden md:table-cell")}>
                    <button className="inline-flex items-center gap-1 uppercase" onClick={() => setSort((s) => ({ key: c.key, dir: s?.key === c.key ? (s.dir === 1 ? -1 : 1) : 1 }))}>
                      {c.label}<ArrowDownUp className="size-3 opacity-40" />
                    </button>
                  </th>
                ))}
                {(allowEdit || allowDelete || extraActions) && <th className="table-head text-right">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-forest-100">
              {visible.map((row) => (
                <tr key={row.id} className="hover:bg-sand-100/40">
                  {columns.map((c) => (
                    <td key={c.key} className={clsx("table-cell", c.align === "right" && "text-right", c.hideOnMobile && "hidden md:table-cell")}>
                      {c.href ? <Link className="font-semibold text-forest-700 underline-offset-2 hover:underline" href={c.href.replace("{id}", row.id)}>{renderCell(row, c)}</Link> : renderCell(row, c)}
                    </td>
                  ))}
                  {(allowEdit || allowDelete || extraActions) && (
                    <td className="table-cell whitespace-nowrap text-right">
                      <div className="inline-flex items-center gap-1">
                        {extraActions?.(row)}
                        {resource && allowEdit && canWrite && <button className={buttonClass("ghost", "sm")} onClick={() => setEditing(row)} aria-label="Modifier"><Pencil className="size-4" /></button>}
                        {resource && allowDelete && canWrite && <button className={clsx(buttonClass("ghost", "sm"), "text-negative")} onClick={() => setDeleting(row)} aria-label="Supprimer"><Trash2 className="size-4" /></button>}
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {pages > 1 && (
        <div className="flex items-center justify-between border-t border-forest-100 px-4 py-2 text-sm text-muted">
          <span>{filtered.length} lignes</span>
          <div className="flex items-center gap-2">
            <button className={buttonClass("secondary", "sm")} disabled={page === 0} onClick={() => setPage((p) => p - 1)}>Précédent</button>
            <span>{page + 1} / {pages}</span>
            <button className={buttonClass("secondary", "sm")} disabled={page >= pages - 1} onClick={() => setPage((p) => p + 1)}>Suivant</button>
          </div>
        </div>
      )}
      {resource && editing && (
        <ResourceFormModal key={editing === "new" ? "new" : editing.id} resource={resource} record={editing === "new" ? null : editing} open onClose={() => setEditing(null)} overrides={editing === "new" ? createOverrides : undefined} hiddenFields={hiddenFields} />
      )}
      <ConfirmDialog open={Boolean(deleting)} busy={pending} onCancel={() => setDeleting(null)} onConfirm={doDelete} title="Confirmer la suppression" confirmLabel="Supprimer définitivement"
        text={<>Supprimer cet élément ? Cette action est historisée dans le journal d&apos;audit mais ne peut pas être annulée depuis l&apos;application.</>} />
    </div>
  );
}
