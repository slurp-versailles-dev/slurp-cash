"use client";
import { DataTable } from "@/components/data-table";
import { PAYMENT_TERMS, PAYMENT_METHODS } from "@/lib/resources";

const terms = Object.fromEntries(PAYMENT_TERMS.map((t) => [t.value, { label: t.label }]));
const methods = Object.fromEntries(PAYMENT_METHODS.map((t) => [t.value, { label: t.label }]));

export function SuppliersTable({ rows }: { rows: (Record<string, unknown> & { id: string })[] }) {
  return (
    <DataTable resource="suppliers" rows={rows} createLabel="Nouveau fournisseur" exportName="fournisseurs-depenses"
      columns={[
        { key: "name", label: "Fournisseur", href: "/fournisseurs/{id}" },
        { key: "category.name", label: "Catégorie", hideOnMobile: true },
        { key: "payment_term", label: "Conditions", format: "badge", badges: terms, hideOnMobile: true },
        { key: "payment_method", label: "Paiement", format: "badge", badges: methods, hideOnMobile: true },
        { key: "month", label: "Mois", format: "money", align: "right" },
        { key: "year", label: "Année", format: "money", align: "right" },
        { key: "toPay", label: "À payer", format: "money", align: "right" },
        { key: "late", label: "En retard", format: "money", align: "right" },
      ]}
      filters={[{ key: "payment_term", label: "Conditions", options: Object.entries(terms).map(([value, v]) => ({ value, label: v.label })) }]}
      searchKeys={["name", "contact_name", "email", "category.name"]}
      emptyText="Ajoutez vos fournisseurs (primeurs, crèmerie, café, cavistes…) avec leurs conditions de paiement." />
  );
}
