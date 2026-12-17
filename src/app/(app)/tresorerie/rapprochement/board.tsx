"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Link2, Check } from "lucide-react";
import { reconcile } from "../../actions";
import { useApp, useToast } from "@/components/providers";
import { Badge, Card, Money, buttonClass } from "@/components/ui";
import { formatDate, diffDays } from "@/lib/dates";
import type { MatchSuggestion } from "@/lib/finance/reconcile";
import { SOURCE_LABELS, type SourceType } from "@/lib/finance/types";

type Tx = { id: string; operation_date: string; label: string; amount: number };
type Ev = { id: string; label: string; date: string; amount: number; direction: "in" | "out"; source: string };

export function ReconcileBoard({ txs, events, suggestions }: { txs: Tx[]; events: Ev[]; suggestions: MatchSuggestion[] }) {
  const { canWrite } = useApp();
  const toast = useToast();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [manual, setManual] = useState<Record<string, string>>({});
  const evById = useMemo(() => new Map(events.map((e) => [e.id, e])), [events]);
  const txById = useMemo(() => new Map(txs.map((t) => [t.id, t])), [txs]);
  const suggested = new Set(suggestions.map((s) => s.transactionId));

  const confirm = (eventId: string, txId: string) => start(async () => {
    const r = await reconcile(eventId, txId);
    if (r.ok) { toast(r.message ?? "Rapproché."); router.refresh(); } else toast(r.error, "error");
  });

  return (
    <div className="space-y-4">
      <Card title={`Propositions (${suggestions.length})`} subtitle="Montant identique ou proche, date à ± 10 jours, fournisseur reconnu" bodyClassName="p-0">
        {suggestions.length === 0 ? <p className="px-5 py-8 text-center text-sm text-muted">Aucune proposition pour le moment.</p> : (
          <ul className="divide-y divide-forest-100">
            {suggestions.map((s) => {
              const t = txById.get(s.transactionId)!;
              const e = evById.get(s.eventId)!;
              return (
                <li key={s.transactionId} className="grid gap-3 px-5 py-3 md:grid-cols-[1fr_auto_1fr_auto] md:items-center">
                  <div><p className="text-xs text-muted">Banque · {formatDate(t.operation_date)}</p><p className="font-medium">{t.label}</p><Money value={t.amount} colored sign className="font-semibold" /></div>
                  <Link2 className="hidden size-5 text-sage-500 md:block" />
                  <div><p className="text-xs text-muted">Prévu · {formatDate(e.date)} · {SOURCE_LABELS[e.source as SourceType]}</p><p className="font-medium">{e.label}</p><Money value={e.direction === "in" ? e.amount : -e.amount} sign /></div>
                  <div className="flex items-center gap-2"><Badge tone={s.score >= 80 ? "positive" : "warning"}>{s.score} %</Badge>{canWrite && <button className={buttonClass("primary", "sm")} disabled={pending} onClick={() => confirm(e.id, t.id)}><Check className="size-4" />Confirmer</button>}</div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
      <Card title="Opérations non rapprochées" subtitle="75 derniers jours" bodyClassName="p-0">
        {txs.length === 0 ? <p className="px-5 py-8 text-center text-sm text-muted">Toutes les opérations sont rapprochées.</p> : (
          <ul className="divide-y divide-forest-100">
            {txs.filter((t) => !suggested.has(t.id)).slice(0, 200).map((t) => {
              const dir = t.amount > 0 ? "in" : "out";
              const candidates = events.filter((e) => e.direction === dir && Math.abs(diffDays(e.date, t.operation_date)) <= 45).sort((a, b) => Math.abs(a.amount - Math.abs(t.amount)) - Math.abs(b.amount - Math.abs(t.amount))).slice(0, 30);
              return (
                <li key={t.id} className="grid gap-2 px-5 py-3 md:grid-cols-[1fr_minmax(0,1.2fr)_auto] md:items-center">
                  <div><p className="text-xs text-muted">{formatDate(t.operation_date)}</p><p className="font-medium">{t.label}</p><Money value={t.amount} colored sign className="font-semibold" /></div>
                  <select className="input" value={manual[t.id] ?? ""} onChange={(e) => setManual((m) => ({ ...m, [t.id]: e.target.value }))} disabled={!canWrite}>
                    <option value="">— Choisir le mouvement prévu correspondant —</option>
                    {candidates.map((e) => <option key={e.id} value={e.id}>{formatDate(e.date)} · {e.label} · {e.amount.toLocaleString("fr-FR", { style: "currency", currency: "EUR" })}</option>)}
                  </select>
                  {canWrite && <button className={buttonClass("secondary", "sm")} disabled={!manual[t.id] || pending} onClick={() => confirm(manual[t.id], t.id)}>Rapprocher</button>}
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}
