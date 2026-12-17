import type { Metadata } from "next";
import { Wallet } from "lucide-react";
import { getContext } from "@/lib/context";
import { addDays, todayParis } from "@/lib/dates";
import { suggestMatches } from "@/lib/finance/reconcile";
import type { FinancialEventRow } from "@/lib/finance/types";
import { PageHeader, DataNotice } from "@/components/ui";
import { TreasuryTabs } from "../tabs";
import { ReconcileBoard } from "./board";

export const metadata: Metadata = { title: "Rapprochement bancaire" };

export default async function ReconcilePage() {
  const ctx = await getContext();
  const db = ctx.supabase;
  const today = todayParis();
  const since = addDays(today, -75);
  const [txRes, evRes, linkedRes, payRes, supRes] = await Promise.all([
    db.from("bank_transactions").select("id, operation_date, label, amount, supplier_id").eq("company_id", ctx.company.id).gte("operation_date", since).order("operation_date", { ascending: false }).limit(3000),
    db.from("financial_events").select("*").eq("company_id", ctx.company.id).in("status", ["previsionnel", "confirme", "en_attente", "en_retard"]).is("bank_transaction_id", null).gte("planned_date", addDays(today, -90)).lte("planned_date", addDays(today, 30)).limit(3000),
    db.from("financial_events").select("bank_transaction_id").eq("company_id", ctx.company.id).not("bank_transaction_id", "is", null).limit(10000),
    db.from("supplier_invoice_payments").select("bank_transaction_id").eq("company_id", ctx.company.id).not("bank_transaction_id", "is", null).limit(10000),
    db.from("suppliers").select("id, name").eq("company_id", ctx.company.id),
  ]);
  const linked = new Set([...(linkedRes.data ?? []), ...(payRes.data ?? [])].map((r) => r.bank_transaction_id));
  const txs = (txRes.data ?? []).filter((t) => !linked.has(t.id));
  const events = (evRes.data ?? []) as FinancialEventRow[];
  const suggestions = suggestMatches(txs, events, new Map((supRes.data ?? []).map((s) => [s.id, s.name])));
  return (
    <div>
      <PageHeader icon={Wallet} title="Rapprochement bancaire" subtitle="Associez chaque opération bancaire au mouvement prévu correspondant : c'est ce qui évite tout double comptage." />
      <TreasuryTabs current="rapprochement" />
      <DataNotice>Rien n&apos;est rapproché automatiquement : chaque proposition doit être confirmée. Une facture n&apos;est marquée payée qu&apos;après confirmation d&apos;un paiement ou d&apos;un rapprochement.</DataNotice>
      <ReconcileBoard txs={txs} events={events.map((e) => ({ id: e.id, label: e.label, date: e.planned_date, amount: Number(e.planned_amount), direction: e.direction, source: e.source_type }))} suggestions={suggestions} />
    </div>
  );
}
