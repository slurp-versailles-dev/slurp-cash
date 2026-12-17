"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Ban } from "lucide-react";
import { DataTable } from "./data-table";
import { useApp, useToast } from "./providers";
import { buttonClass } from "./ui";
import { setEventStatus } from "@/app/(app)/actions";
import { SOURCE_LABELS, STATUS_LABELS } from "@/lib/finance/types";
import { ConfirmDialog } from "./modal";

type Row = Record<string, unknown> & { id: string };

export function EventsTable({ rows, initialQuery, title }: { rows: Row[]; initialQuery?: string; title?: string }) {
  const { canWrite, refs } = useApp();
  const toast = useToast();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [cancelRow, setCancelRow] = useState<Row | null>(null);
  const act = (id: string, status: string) => start(async () => {
    const r = await setEventStatus(id, status);
    if (r.ok) { toast(r.message ?? "OK"); setCancelRow(null); router.refresh(); } else toast(r.error, "error");
  });
  const open = (s: unknown) => ["previsionnel", "confirme", "en_attente", "en_retard"].includes(String(s));
  return (
    <>
      <DataTable
        title={title}
        resource="financial_events"
        rows={rows}
        initialQuery={initialQuery}
        createLabel="Mouvement manuel"
        exportName="mouvements-previsionnels"
        allowDelete={false}
        columns={[
          { key: "planned_date", label: "Date prévue", format: "date" },
          { key: "label", label: "Libellé" },
          { key: "category.name", label: "Catégorie", hideOnMobile: true },
          { key: "source_type", label: "Source", format: "source", hideOnMobile: true },
          { key: "reliability", label: "Fiabilité", format: "reliability" },
          { key: "status", label: "Statut", format: "status" },
          { key: "actual_date", label: "Date réelle", format: "date", hideOnMobile: true },
          { key: "signed_amount", label: "Montant", format: "moneySigned", align: "right" },
        ]}
        filters={[
          { key: "status", label: "Statut", options: Object.entries(STATUS_LABELS).map(([value, label]) => ({ value, label })) },
          { key: "source_type", label: "Source", options: Object.entries(SOURCE_LABELS).map(([value, label]) => ({ value, label })) },
          { key: "reliability", label: "Fiabilité", options: [{ value: "confirme", label: "Confirmé" }, { value: "estime", label: "Estimation" }, { value: "reel", label: "Réel" }] },
          { key: "category_id", label: "Catégorie", options: refs.categories.map((c) => ({ value: c.id, label: c.label })) },
          { key: "supplier_id", label: "Fournisseur", options: refs.suppliers.map((c) => ({ value: c.id, label: c.label })) },
        ]}
        searchKeys={["label", "category.name", "supplier.name", "notes"]}
        extraActions={(row) => canWrite && open(row.status) ? (
          <>
            {row.source_type !== "facture" && <button className={buttonClass("ghost", "sm")} disabled={pending} title={row.direction === "in" ? "Marquer encaissé" : "Marquer payé"} onClick={() => act(row.id, row.direction === "in" ? "encaisse" : "paye")}><Check className="size-4 text-positive" /></button>}
            <button className={buttonClass("ghost", "sm")} disabled={pending} title="Annuler" onClick={() => setCancelRow(row)}><Ban className="size-4 text-muted" /></button>
          </>
        ) : null}
      />
      <ConfirmDialog open={Boolean(cancelRow)} busy={pending} onCancel={() => setCancelRow(null)} onConfirm={() => cancelRow && act(cancelRow.id, "annule")} title="Annuler ce mouvement ?" confirmLabel="Annuler le mouvement"
        text={<>« {String(cancelRow?.label ?? "")} » sera retiré des prévisions (statut « Annulé »). Il reste visible et peut être rétabli.</>} />
    </>
  );
}
