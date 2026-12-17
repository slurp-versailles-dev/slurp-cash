import type { Metadata } from "next";
import { Wallet } from "lucide-react";
import { getContext } from "@/lib/context";
import { addDays, todayParis } from "@/lib/dates";
import { PageHeader, LinkButton } from "@/components/ui";
import { TreasuryTabs } from "../tabs";
import { OperationsTable } from "./table";

export const metadata: Metadata = { title: "Opérations bancaires" };

export default async function OperationsPage({ searchParams }: { searchParams: Promise<{ q?: string; sans_categorie?: string; depuis?: string }> }) {
  const sp = await searchParams;
  const ctx = await getContext();
  const since = sp.depuis && /^\d{4}-\d{2}-\d{2}$/.test(sp.depuis) ? sp.depuis : addDays(todayParis(), -365);
  let q = ctx.supabase.from("bank_transactions").select("*, account:bank_accounts(name), category:categories(name), supplier:suppliers(name)").eq("company_id", ctx.company.id).gte("operation_date", since).order("operation_date", { ascending: false }).limit(5000);
  if (sp.sans_categorie) q = q.is("category_id", null);
  const { data } = await q;
  return (
    <div>
      <PageHeader icon={Wallet} title="Opérations bancaires" subtitle="Données bancaires réelles : imports de relevés, synchronisation Pennylane et saisies manuelles." actions={<LinkButton href="/tresorerie/import" variant="primary">Importer un relevé</LinkButton>} />
      <TreasuryTabs current="operations" />
      <OperationsTable rows={(data ?? []) as never} initialQuery={sp.q} since={since} />
    </div>
  );
}
