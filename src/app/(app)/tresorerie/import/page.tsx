import type { Metadata } from "next";
import { Wallet } from "lucide-react";
import { getContext } from "@/lib/context";
import { Card, PageHeader } from "@/components/ui";
import { DataTable } from "@/components/data-table";
import { Importer } from "@/components/importer";
import { TreasuryTabs } from "../tabs";

export const metadata: Metadata = { title: "Import de relevés" };

export default async function ImportPage() {
  const ctx = await getContext();
  const { data } = await ctx.supabase.from("imports").select("*").eq("company_id", ctx.company.id).order("created_at", { ascending: false }).limit(100);
  return (
    <div>
      <PageHeader icon={Wallet} title="Import de relevés bancaires" subtitle="Solution de secours toujours disponible, même sans connexion bancaire." />
      <TreasuryTabs current="import" />
      <div className="grid gap-4 xl:grid-cols-2">
        <Card title="Relevé bancaire (CSV / Excel)"><Importer kind="bank" /></Card>
        <Card title="Chiffre d'affaires quotidien (caisse)"><Importer kind="revenue" /></Card>
      </div>
      <div className="mt-4">
        <DataTable title="Historique des imports" rows={(data ?? []) as never} allowCreate={false} allowEdit={false} allowDelete={false} exportName="historique-imports"
          columns={[
            { key: "created_at", label: "Date", format: "date" }, { key: "import_type", label: "Type" }, { key: "file_name", label: "Fichier" },
            { key: "rows_total", label: "Lignes", format: "number", align: "right" }, { key: "rows_imported", label: "Importées", format: "number", align: "right" },
            { key: "rows_duplicates", label: "Doublons", format: "number", align: "right" }, { key: "rows_errors", label: "Erreurs", format: "number", align: "right" },
            { key: "status", label: "Statut", format: "badge", badges: { termine: { label: "Terminé", tone: "positive" }, erreur: { label: "Erreur", tone: "negative" }, en_cours: { label: "En cours", tone: "warning" }, annule: { label: "Annulé" } } },
          ]} />
      </div>
    </div>
  );
}
