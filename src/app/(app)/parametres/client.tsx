"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Database, Link2, PlugZap, RefreshCw, Trash2, UserPlus } from "lucide-react";
import { updateCompany, updateSettings } from "../actions";
import { inviteMember, loadDemoData, pennylaneConfigure, pennylaneSyncNow, pennylaneTest, purgeDemoData, removeMember, updateMemberRole } from "./settings-actions";
import { useApp, useToast } from "@/components/providers";
import { Badge, buttonClass, Card, DataNotice } from "@/components/ui";
import { ConfirmDialog } from "@/components/modal";
import type { CompanySettings } from "@/lib/settings";
import { formatDate } from "@/lib/dates";
import { parseAmount } from "@/lib/money";

function useRun() {
  const toast = useToast();
  const router = useRouter();
  const [pending, start] = useTransition();
  const run = (fn: () => Promise<{ ok: boolean; message?: string; error?: string }>, after?: () => void) =>
    start(async () => {
      const r = await fn();
      if (r.ok) { toast(r.message ?? "Enregistré."); after?.(); router.refresh(); } else toast(r.error ?? "Erreur.", "error");
    });
  return { pending, run };
}

const MONTHS = ["Janvier", "Février", "Mars", "Avril", "Mai", "Juin", "Juillet", "Août", "Septembre", "Octobre", "Novembre", "Décembre"];
const DAYS = ["Lun", "Mar", "Mer", "Jeu", "Ven", "Sam", "Dim"];

export function CompanyForm({ company, canEdit }: { company: { name: string; city: string | null; siren: string | null; fiscal_year_start_month: number }; canEdit: boolean }) {
  const [v, setV] = useState({ name: company.name, city: company.city ?? "", siren: company.siren ?? "", fy: company.fiscal_year_start_month });
  const { pending, run } = useRun();
  return (
    <Card title="Établissement">
      <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); run(() => updateCompany({ name: v.name, city: v.city, siren: v.siren, fiscal_year_start_month: v.fy })); }}>
        <label><span className="label">Nom</span><input className="input" value={v.name} disabled={!canEdit} onChange={(e) => setV({ ...v, name: e.target.value })} required /></label>
        <label><span className="label">Ville</span><input className="input" value={v.city} disabled={!canEdit} onChange={(e) => setV({ ...v, city: e.target.value })} /></label>
        <label><span className="label">SIREN</span><input className="input" inputMode="numeric" value={v.siren} disabled={!canEdit} onChange={(e) => setV({ ...v, siren: e.target.value })} /></label>
        <label><span className="label">Début de l&apos;exercice</span><select className="input" value={v.fy} disabled={!canEdit} onChange={(e) => setV({ ...v, fy: Number(e.target.value) })}>{MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</select></label>
        <p className="text-xs text-muted sm:col-span-2">Devise : euro (EUR) · fuseau horaire : Europe/Paris. D&apos;autres établissements peuvent être ajoutés depuis la page de bienvenue.</p>
        {canEdit && <div className="sm:col-span-2"><button className={buttonClass("primary")} disabled={pending}>Enregistrer</button></div>}
      </form>
    </Card>
  );
}

const num = (s: string) => parseAmount(s);

export function ForecastSettingsForm({ settings, canEdit }: { settings: CompanySettings; canEdit: boolean }) {
  const s = settings;
  const [v, setV] = useState({
    min: String(s.min_balance_threshold), vig: String(s.vigilance_threshold), regime: s.vat_regime, vatDay: String(s.vat_payment_day), vatRate: String(s.average_sales_vat_rate).replace(".", ","),
    urssaf: String(s.urssaf_day), monthly: String(s.default_monthly_revenue_ttc), cbDelay: String(s.cb_delay_business_days), cbFee: String(s.cb_commission_pct).replace(".", ","),
    mvDelay: String(s.meal_voucher_delay_days), mvFee: String(s.meal_voucher_commission_pct).replace(".", ","), deposit: String(s.cash_deposit_weekday),
    mix: { cb: String(Math.round(s.payment_mix.cb * 100)), cash: String(Math.round(s.payment_mix.cash * 100)), meal_voucher: String(Math.round(s.payment_mix.meal_voucher * 100)), other: String(Math.round(s.payment_mix.other * 100)) },
    weekdays: s.weekday_weights.map((x) => String(x).replace(".", ",")), seasons: s.seasonality.map((x) => String(x).replace(".", ",")),
  });
  const { pending, run } = useRun();
  const toast = useToast();
  const mixTotal = Object.values(v.mix).reduce((a, x) => a + (Number(x) || 0), 0);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (mixTotal !== 100) return toast("La répartition des encaissements doit totaliser 100 %.", "error");
    const patch = {
      min_balance_threshold: num(v.min), vigilance_threshold: num(v.vig), vat_regime: v.regime, vat_payment_day: Number(v.vatDay), average_sales_vat_rate: num(v.vatRate),
      urssaf_day: Number(v.urssaf), default_monthly_revenue_ttc: num(v.monthly), cb_delay_business_days: Number(v.cbDelay), cb_commission_pct: num(v.cbFee),
      meal_voucher_delay_days: Number(v.mvDelay), meal_voucher_commission_pct: num(v.mvFee), cash_deposit_weekday: Number(v.deposit),
      payment_mix: { cb: Number(v.mix.cb) / 100, cash: Number(v.mix.cash) / 100, meal_voucher: Number(v.mix.meal_voucher) / 100, other: Number(v.mix.other) / 100 },
      weekday_weights: v.weekdays.map(num), seasonality: v.seasons.map(num),
    };
    run(() => updateSettings(patch));
  };
  const field = (label: string, key: keyof typeof v, suffix?: string) => (
    <label><span className="label">{label}</span><span className="flex items-center gap-1"><input className="input" inputMode="decimal" value={v[key] as string} disabled={!canEdit} onChange={(e) => setV({ ...v, [key]: e.target.value })} />{suffix && <span className="text-sm text-muted">{suffix}</span>}</span></label>
  );
  return (
    <form onSubmit={submit} className="space-y-4">
      <Card title="Seuils de trésorerie">
        <div className="grid gap-3 sm:grid-cols-2">{field("Seuil minimum (alerte critique)", "min", "€")}{field("Seuil de vigilance", "vig", "€")}</div>
      </Card>
      <Card title="TVA et charges sociales">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label><span className="label">Régime de TVA</span><select className="input" value={v.regime} disabled={!canEdit} onChange={(e) => setV({ ...v, regime: e.target.value as typeof v.regime })}><option value="reel_normal_mensuel">Réel normal mensuel</option><option value="reel_normal_trimestriel">Réel normal trimestriel</option><option value="reel_simplifie">Réel simplifié</option></select></label>
          {field("Jour de paiement de la TVA", "vatDay")}{field("Taux moyen de TVA sur ventes", "vatRate", "%")}{field("Jour de prélèvement URSSAF", "urssaf")}
        </div>
      </Card>
      <Card title="Chiffre d'affaires et encaissements" subtitle="Utilisés quand aucun objectif mensuel n'est saisi, et pour répartir le CA en encaissements">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {field("CA mensuel TTC par défaut", "monthly", "€")}{field("Délai de versement CB", "cbDelay", "j ouvrés")}{field("Commission CB", "cbFee", "%")}
          <label><span className="label">Dépôt des espèces</span><select className="input" value={v.deposit} disabled={!canEdit} onChange={(e) => setV({ ...v, deposit: e.target.value })}>{DAYS.map((d, i) => <option key={d} value={i + 1}>{d}</option>)}</select></label>
          {field("Délai titres-restaurant", "mvDelay", "jours")}{field("Commission titres-restaurant", "mvFee", "%")}
        </div>
        <p className="label mt-4">Répartition des encaissements (total {mixTotal} %)</p>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {([["cb", "Carte bancaire"], ["cash", "Espèces"], ["meal_voucher", "Titres-restaurant"], ["other", "Autres"]] as const).map(([k, l]) => (
            <label key={k}><span className="text-xs text-muted">{l}</span><span className="flex items-center gap-1"><input className="input" inputMode="numeric" value={v.mix[k]} disabled={!canEdit} onChange={(e) => setV({ ...v, mix: { ...v.mix, [k]: e.target.value } })} />%</span></label>
          ))}
        </div>
      </Card>
      <Card title="Saisonnalité" subtitle="1 = mois moyen. Ex. 0,75 en août si l'activité baisse de 25 %.">
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-6 lg:grid-cols-12">
          {MONTHS.map((m, i) => <label key={m}><span className="text-xs text-muted">{m.slice(0, 4)}.</span><input className="input px-2" inputMode="decimal" value={v.seasons[i]} disabled={!canEdit} onChange={(e) => setV({ ...v, seasons: v.seasons.map((x, j) => (j === i ? e.target.value : x)) })} /></label>)}
        </div>
        <p className="label mt-4">Poids des jours de la semaine (1 = jour moyen)</p>
        <div className="grid grid-cols-4 gap-2 sm:grid-cols-7">
          {DAYS.map((d, i) => <label key={d}><span className="text-xs text-muted">{d}</span><input className="input px-2" inputMode="decimal" value={v.weekdays[i]} disabled={!canEdit} onChange={(e) => setV({ ...v, weekdays: v.weekdays.map((x, j) => (j === i ? e.target.value : x)) })} /></label>)}
        </div>
      </Card>
      {canEdit && <button className={buttonClass("primary")} disabled={pending}>{pending ? "Recalcul des prévisions…" : "Enregistrer et recalculer"}</button>}
    </form>
  );
}

type Conn = { status: string; auto_sync: boolean; last_sync_at: string | null; last_success_at: string | null; last_error: string | null; settings: { linked?: boolean; sync_from?: string; account_map?: Record<string, string>; accounts?: { id: number; name: string; balance: string | null }[] } };

export function PennylanePanel({ configured, canEdit, connection, localAccounts }: { configured: boolean; canEdit: boolean; connection: Conn | null; localAccounts: { id: string; name: string }[] }) {
  const { today } = useApp();
  const s = connection?.settings ?? {};
  const [accounts, setAccounts] = useState(s.accounts ?? []);
  const [map, setMap] = useState<Record<string, string>>(s.account_map ?? {});
  const [linked, setLinked] = useState(Boolean(s.linked));
  const [auto, setAuto] = useState(connection?.auto_sync ?? true);
  const [from, setFrom] = useState(s.sync_from ?? today);
  const { pending, run } = useRun();
  const toast = useToast();
  const [testing, startTest] = useTransition();
  const test = () => startTest(async () => {
    const r = await pennylaneTest();
    if (r.ok) { toast(r.message ?? "Connexion réussie."); setAccounts((r.data as typeof accounts) ?? []); } else toast(r.error, "error");
  });
  const badge = !configured ? <Badge>Jeton non configuré</Badge> : connection?.status === "erreur" ? <Badge tone="negative">Erreur</Badge> : linked ? <Badge tone="positive">Active</Badge> : <Badge tone="warning">Désactivée</Badge>;
  return (
    <Card title={<span className="flex items-center gap-2"><PlugZap className="size-4" />Pennylane {badge}</span>} subtitle="Lecture seule : comptes bancaires, opérations, fournisseurs et factures fournisseurs">
      {!configured ? (
        <div className="space-y-2 text-sm">
          <p>Pour activer la connexion :</p>
          <ol className="list-decimal space-y-1 pl-5">
            <li>Dans Pennylane : Paramètres › Connectivité › Développeurs › « Générer un jeton API », en lecture seule, avec les accès comptes bancaires, opérations, fournisseurs et factures fournisseurs.</li>
            <li>Dans Vercel : Projet › Settings › Environment Variables, ajoutez <code className="rounded bg-sand-100 px-1">PENNYLANE_API_TOKEN</code> (type « Sensitive »), puis redéployez.</li>
            <li>Revenez ici pour tester la connexion et associer vos comptes.</li>
          </ol>
          <p className="text-xs text-muted">Le jeton reste côté serveur : il n&apos;est jamais affiché, stocké en base ni envoyé au navigateur.</p>
        </div>
      ) : (
        <div className="space-y-4 text-sm">
          <div className="flex flex-wrap gap-x-6 gap-y-1 text-muted">
            <span>Dernière synchronisation : {connection?.last_sync_at ? new Date(connection.last_sync_at).toLocaleString("fr-FR", { timeZone: "Europe/Paris" }) : "jamais"}</span>
            <span>Dernier succès : {connection?.last_success_at ? new Date(connection.last_success_at).toLocaleString("fr-FR", { timeZone: "Europe/Paris" }) : "—"}</span>
          </div>
          {connection?.last_error && <DataNotice tone="warning">{connection.last_error}</DataNotice>}
          {canEdit && (
            <>
              <div className="flex flex-wrap gap-2">
                <button type="button" className={buttonClass("secondary", "sm")} disabled={testing} onClick={test}><Link2 className="size-4" />{testing ? "Test…" : "Tester et lister les comptes"}</button>
                <button type="button" className={buttonClass("primary", "sm")} disabled={pending || !linked} onClick={() => run(() => pennylaneSyncNow())}><RefreshCw className="size-4" />{pending ? "Synchronisation…" : "Synchroniser maintenant"}</button>
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-forest-700" checked={linked} onChange={(e) => setLinked(e.target.checked)} />Activer pour cet établissement</label>
                <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-forest-700" checked={auto} onChange={(e) => setAuto(e.target.checked)} />Synchronisation automatique chaque matin</label>
                <label><span className="label">Importer les opérations depuis le</span><input type="date" className="input" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
              </div>
              {accounts.length > 0 && (
                <div>
                  <p className="label">Association des comptes</p>
                  <ul className="divide-y divide-forest-100">
                    {accounts.map((a) => (
                      <li key={a.id} className="flex flex-col gap-2 py-2 sm:flex-row sm:items-center sm:justify-between">
                        <span>{a.name} {a.balance !== null && <span className="text-muted">· solde Pennylane {Number(a.balance).toLocaleString("fr-FR", { style: "currency", currency: "EUR" })}</span>}</span>
                        <select className="input sm:w-72" value={map[String(a.id)] ?? ""} onChange={(e) => setMap({ ...map, [String(a.id)]: e.target.value })}>
                          <option value="">À choisir…</option>
                          <option value="ignore">Ne pas importer</option>
                          {localAccounts.map((l) => <option key={l.id} value={l.id}>Vers « {l.name} »</option>)}
                        </select>
                      </li>
                    ))}
                  </ul>
                  {localAccounts.length === 0 && <p className="text-xs text-negative">Créez d&apos;abord un compte bancaire dans l&apos;onglet « Comptes bancaires ».</p>}
                  <p className="mt-1 text-xs text-muted">Les opérations déjà importées par fichier sont reconnues (même date, montant et libellé) et ne sont pas dupliquées.</p>
                </div>
              )}
              <button type="button" className={buttonClass("primary", "sm")} disabled={pending} onClick={() => run(() => pennylaneConfigure({ linked, auto_sync: auto, sync_from: from, account_map: map, accounts }))}>Enregistrer la configuration</button>
            </>
          )}
        </div>
      )}
    </Card>
  );
}

type Member = { user_id: string; role: "admin" | "dirigeant" | "consultation"; email: string; name: string | null; since: string };

export function MembersPanel({ members, canEdit, me, roleLabels }: { members: Member[]; canEdit: boolean; me: string; roleLabels: Record<string, string> }) {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Member["role"]>("consultation");
  const [removing, setRemoving] = useState<Member | null>(null);
  const { pending, run } = useRun();
  return (
    <div className="space-y-4">
      <Card title="Utilisateurs et rôles" subtitle="Administrateur : tout, y compris paramètres et accès. Dirigeant : saisie et validation. Consultation : lecture seule.">
        <ul className="divide-y divide-forest-100 text-sm">
          {members.map((m) => (
            <li key={m.user_id} className="flex flex-col gap-2 py-2 sm:flex-row sm:items-center sm:justify-between">
              <span>{m.name ?? m.email}{m.name && <span className="text-muted"> · {m.email}</span>}{m.user_id === me && <Badge tone="info" className="ml-2">vous</Badge>}<span className="ml-2 text-xs text-muted">depuis le {formatDate(m.since.slice(0, 10))}</span></span>
              <span className="flex items-center gap-2">
                <select className="input w-auto" value={m.role} disabled={!canEdit || pending} onChange={(e) => run(() => updateMemberRole(m.user_id, e.target.value as Member["role"]))} aria-label="Rôle">
                  {Object.entries(roleLabels).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </select>
                {canEdit && m.user_id !== me && <button className={buttonClass("ghost", "sm")} onClick={() => setRemoving(m)} aria-label="Retirer l'accès"><Trash2 className="size-4 text-negative" /></button>}
              </span>
            </li>
          ))}
        </ul>
      </Card>
      {canEdit && (
        <Card title="Inviter un utilisateur">
          <form className="flex flex-col gap-2 sm:flex-row" onSubmit={(e) => { e.preventDefault(); run(() => inviteMember(email, role), () => setEmail("")); }}>
            <input className="input" type="email" placeholder="adresse@exemple.fr" value={email} onChange={(e) => setEmail(e.target.value)} required />
            <select className="input sm:w-48" value={role} onChange={(e) => setRole(e.target.value as Member["role"])}>{Object.entries(roleLabels).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
            <button className={buttonClass("primary")} disabled={pending}><UserPlus className="size-4" />Inviter</button>
          </form>
        </Card>
      )}
      <ConfirmDialog open={Boolean(removing)} busy={pending} onCancel={() => setRemoving(null)} onConfirm={() => run(() => removeMember(removing!.user_id), () => setRemoving(null))} title="Retirer l'accès" confirmLabel="Retirer l'accès"
        text={<>Retirer l&apos;accès de {removing?.email} à cet établissement ? Ses saisies passées sont conservées.</>} />
    </div>
  );
}

export function DemoPanel({ loaded, canEdit }: { loaded: boolean; canEdit: boolean }) {
  const [confirm, setConfirm] = useState(false);
  const { pending, run } = useRun();
  return (
    <Card title={<span className="flex items-center gap-2"><Database className="size-4" />Données de démonstration</span>}>
      <div className="space-y-3 text-sm">
        <p>Un jeu d&apos;exemple (compte, fournisseurs, factures, charges, salariés, emprunt, ventes) pour découvrir l&apos;application. Chaque élément est marqué <strong>[DÉMO]</strong> et se supprime en un clic, sans toucher à vos vraies données.</p>
        {loaded ? <DataNotice tone="warning">Des données de démonstration sont présentes : elles faussent les soldes et prévisions réels. Supprimez-les avant d&apos;utiliser l&apos;application au quotidien.</DataNotice> : null}
        {canEdit && (loaded
          ? <button className={buttonClass("danger")} disabled={pending} onClick={() => setConfirm(true)}><Trash2 className="size-4" />Supprimer les données de démonstration</button>
          : <button className={buttonClass("secondary")} disabled={pending} onClick={() => run(() => loadDemoData())}>{pending ? "Chargement…" : "Charger les données de démonstration"}</button>)}
      </div>
      <ConfirmDialog open={confirm} busy={pending} onCancel={() => setConfirm(false)} onConfirm={() => run(() => purgeDemoData(), () => setConfirm(false))} title="Supprimer la démonstration" confirmLabel="Supprimer"
        text="Toutes les données marquées [DÉMO] seront supprimées définitivement. Vos données réelles ne sont pas touchées." />
    </Card>
  );
}
