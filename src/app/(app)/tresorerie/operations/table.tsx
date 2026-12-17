"use client";

import { DataTable } from "@/components/data-table";
import { useApp } from "@/components/providers";

export function OperationsTable({ rows, initialQuery, since }: { rows: (Record<string, unknown> & { id: string })[]; initialQuery?: string; since: string }) {
  const { refs } = useApp();
  return (
    <DataTable
      resource="bank_transactions"
      rows={rows}
      initialQuery={initialQuery}
      createLabel="Opération manuelle"
      exportName={`operations-bancaires-depuis-${since}`}
      columns={[
        { key: "operation_date", label: "Date", format: "date" },
        { key: "label", label: "Libellé" },
        { key: "account.name", label: "Compte", hideOnMobile: true },
        { key: "category.name", label: "Catégorie" },
        { key: "supplier.name", label: "Fournisseur", hideOnMobile: true },
        { key: "source", label: "Source", format: "badge", hideOnMobile: true, badges: { manuel: { label: "Manuel" }, csv: { label: "CSV", tone: "info" }, excel: { label: "Excel", tone: "info" }, pennylane: { label: "Pennylane", tone: "sage" } } },
        { key: "amount", label: "Montant", format: "moneySigned", align: "right" },
      ]}
      filters={[
        { key: "bank_account_id", label: "Compte", options: refs.bank_accounts.map((a) => ({ value: a.id, label: a.label })) },
        { key: "category_id", label: "Catégorie", options: refs.categories.map((c) => ({ value: c.id, label: c.label })) },
        { key: "source", label: "Source", options: [{ value: "manuel", label: "Manuel" }, { value: "csv", label: "CSV" }, { value: "excel", label: "Excel" }, { value: "pennylane", label: "Pennylane" }] },
      ]}
      searchKeys={["label", "category.name", "supplier.name", "notes"]}
      emptyText="Aucune opération. Importez un relevé CSV/Excel ou connectez Pennylane."
    />
  );
}
