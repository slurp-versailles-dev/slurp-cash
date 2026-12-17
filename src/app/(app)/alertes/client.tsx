"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import clsx from "clsx";
import { Check, EyeOff, RotateCcw, Save } from "lucide-react";
import { setAlertStatus, updateAlertRule } from "../actions";
import { useApp, useToast } from "@/components/providers";
import { Badge, buttonClass, EmptyState, Money } from "@/components/ui";
import { formatDate } from "@/lib/dates";
import { parseAmount } from "@/lib/money";

type Alert = { id: string; priority: "critique" | "haute" | "moyenne" | "basse"; title: string; message: string; due_date: string | null; amount: number | null; status: string; created_at: string; resolved_at: string | null };
type Rule = { id: string; rule_type: string; label: string; threshold: number | null; days_ahead: number; priority: string; is_enabled: boolean; email_enabled: boolean };

const TONE = { critique: "negative", haute: "terra", moyenne: "warning", basse: "neutral" } as const;
const LABEL = { critique: "Critique", haute: "Haute", moyenne: "Moyenne", basse: "Basse" };
const WITH_THRESHOLD = new Set(["seuil_minimum", "seuil_bas", "prelevement_important", "hausse_fournisseur", "baisse_anormale"]);
const THRESHOLD_UNIT: Record<string, string> = { hausse_fournisseur: "%", baisse_anormale: "%" };

export function AlertsBoard({ alerts, history }: { alerts: Alert[]; history: boolean }) {
  const { canWrite } = useApp();
  const toast = useToast();
  const router = useRouter();
  const [pending, start] = useTransition();
  const act = (id: string, status: "lue" | "resolue" | "ignoree" | "active") =>
    start(async () => {
      const res = await setAlertStatus(id, status);
      if (res.ok) router.refresh();
      else toast(res.error, "error");
    });
  if (alerts.length === 0) return <EmptyState title={history ? "Aucune alerte archivée" : "Aucune alerte à traiter"} text={history ? "Les alertes résolues ou ignorées apparaîtront ici." : "La trésorerie ne présente aucun point de vigilance selon vos règles."} />;
  return (
    <ul className="space-y-2">
      {alerts.map((a) => (
        <li key={a.id} className={clsx("card flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between", a.status === "lue" && "opacity-75")}>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={TONE[a.priority]}>{LABEL[a.priority]}</Badge>
              <p className="font-semibold text-forest-800">{a.title}</p>
              {a.status === "lue" && <span className="text-xs text-muted">vue</span>}
            </div>
            <p className="mt-1 text-sm text-muted">{a.message}</p>
            <p className="mt-1 text-xs text-muted">{a.due_date && <>Échéance {formatDate(a.due_date)} · </>}{a.amount !== null && <Money value={Number(a.amount)} className="font-semibold text-ink" />}{history && a.resolved_at && <> · clôturée le {formatDate(a.resolved_at.slice(0, 10))}</>}</p>
          </div>
          {canWrite && (
            <div className="flex shrink-0 gap-1">
              {history ? (
                <button className={buttonClass("secondary", "sm")} disabled={pending} onClick={() => act(a.id, "active")}><RotateCcw className="size-4" />Réactiver</button>
              ) : (
                <>
                  {a.status === "active" && <button className={buttonClass("ghost", "sm")} disabled={pending} onClick={() => act(a.id, "lue")}>Marquer comme vue</button>}
                  <button className={buttonClass("secondary", "sm")} disabled={pending} onClick={() => act(a.id, "resolue")}><Check className="size-4" />Traitée</button>
                  <button className={buttonClass("ghost", "sm")} disabled={pending} onClick={() => act(a.id, "ignoree")} title="Ignorer cette alerte"><EyeOff className="size-4" /></button>
                </>
              )}
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

export function RulesEditor({ rules, canEdit }: { rules: Rule[]; canEdit: boolean }) {
  if (rules.length === 0) return <EmptyState title="Aucune règle" text="Les règles par défaut sont créées avec l'établissement." />;
  return (
    <div className="card overflow-x-auto">
      <table className="w-full min-w-[760px] text-sm">
        <thead className="bg-forest-50/70"><tr><th className="table-head">Règle</th><th className="table-head">Seuil</th><th className="table-head">Anticipation</th><th className="table-head">Priorité</th><th className="table-head">Active</th><th className="table-head">E-mail</th><th className="table-head" /></tr></thead>
        <tbody className="divide-y divide-forest-100">{rules.map((r) => <RuleRow key={r.id} rule={r} canEdit={canEdit} />)}</tbody>
      </table>
      <p className="border-t border-forest-100 p-3 text-xs text-muted">L&apos;envoi d&apos;e-mails nécessite un service d&apos;envoi configuré côté serveur ; en attendant, la préférence est enregistrée et les alertes restent visibles dans l&apos;application.</p>
    </div>
  );
}

function RuleRow({ rule, canEdit }: { rule: Rule; canEdit: boolean }) {
  const toast = useToast();
  const router = useRouter();
  const [v, setV] = useState({ threshold: rule.threshold === null ? "" : String(rule.threshold).replace(".", ","), days: String(rule.days_ahead), priority: rule.priority, enabled: rule.is_enabled, email: rule.email_enabled });
  const [pending, start] = useTransition();
  const dirty = v.threshold !== (rule.threshold === null ? "" : String(rule.threshold).replace(".", ",")) || v.days !== String(rule.days_ahead) || v.priority !== rule.priority || v.enabled !== rule.is_enabled || v.email !== rule.email_enabled;
  const save = () =>
    start(async () => {
      const days = Number(v.days);
      if (!Number.isInteger(days) || days < 0 || days > 365) return toast("Anticipation : entre 0 et 365 jours.", "error");
      const res = await updateAlertRule(rule.id, { threshold: v.threshold === "" ? null : parseAmount(v.threshold), days_ahead: days, priority: v.priority, is_enabled: v.enabled, email_enabled: v.email });
      if (res.ok) { toast("Règle enregistrée."); router.refresh(); } else toast(res.error, "error");
    });
  return (
    <tr>
      <td className="table-cell font-medium">{rule.label}</td>
      <td className="table-cell">{WITH_THRESHOLD.has(rule.rule_type) ? <span className="flex items-center gap-1"><input className="input w-28" inputMode="decimal" value={v.threshold} disabled={!canEdit} onChange={(e) => setV({ ...v, threshold: e.target.value })} aria-label="Seuil" />{THRESHOLD_UNIT[rule.rule_type] ?? "€"}</span> : <span className="text-muted">—</span>}</td>
      <td className="table-cell"><span className="flex items-center gap-1"><input className="input w-20" inputMode="numeric" value={v.days} disabled={!canEdit} onChange={(e) => setV({ ...v, days: e.target.value })} aria-label="Jours d'anticipation" />j</span></td>
      <td className="table-cell"><select className="input w-auto" value={v.priority} disabled={!canEdit} onChange={(e) => setV({ ...v, priority: e.target.value })} aria-label="Priorité">{Object.entries(LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></td>
      <td className="table-cell"><input type="checkbox" className="size-4 accent-forest-700" checked={v.enabled} disabled={!canEdit} onChange={(e) => setV({ ...v, enabled: e.target.checked })} aria-label="Active" /></td>
      <td className="table-cell"><input type="checkbox" className="size-4 accent-forest-700" checked={v.email} disabled={!canEdit} onChange={(e) => setV({ ...v, email: e.target.checked })} aria-label="E-mail" /></td>
      <td className="table-cell text-right">{canEdit && <button className={buttonClass(dirty ? "primary" : "ghost", "sm")} disabled={!dirty || pending} onClick={save}><Save className="size-4" />Enregistrer</button>}</td>
    </tr>
  );
}
