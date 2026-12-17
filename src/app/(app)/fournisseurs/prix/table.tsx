"use client";
import { DataTable } from "@/components/data-table";

type Row = Record<string, unknown> & { id: string };

export function PricesTable({ rows, createOverrides }: { rows: Row[]; createOverrides?: Record<string, unknown> }) {
  return (
    <DataTable resource="supplier_product_prices" rows={rows} title="Prix produits" createLabel="Nouveau prix" exportName="prix-produits" createOverrides={createOverrides}
      columns={[
        { key: "product_name", label: "Produit" },
        { key: "supplier.name", label: "Fournisseur" },
        { key: "unit", label: "Unité" },
        { key: "unit_price_ht", label: "Prix HT", format: "money", align: "right" },
        { key: "price_date", label: "Date", format: "date" },
      ]}
      searchKeys={["product_name", "supplier.name", "notes"]}
      emptyText="Notez les prix d'achat de vos produits clés pour comparer vos fournisseurs et suivre les hausses." />
  );
}
