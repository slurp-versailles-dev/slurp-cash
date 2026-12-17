import type { Metadata } from "next";
import Link from "next/link";
import { Settings, CheckCircle2, Circle } from "lucide-react";
import { getContext, ROLE_LABELS, type Role } from "@/lib/context";
import { pennylaneConfigured } from "@/lib/integrations/pennylane";
import { extractionAvailable } from "@/lib/integrations/invoice-extraction";
import { Card, DataNotice, PageHeader, Tabs } from "@/components/ui";
import { DataTable } from "@/components/data-table";
import { FAMILY_LABELS } from "@/lib/resources";
import { AccountSecurity } from "./account";
import { CompanyForm, DemoPanel, ForecastSettingsForm, MembersPanel, PennylanePanel } from "./client";

export const metadata: Metadata = { title: "Paramètres" };

const TABS = [
  ["demarrage", "Démarrage"], ["etablissement", "Établissement"], ["prevision", "Hypothèses et seuils"], ["comptes", "Comptes bancaires"],
  ["categories", "Catégories"], ["connexions", "Connexions"], ["utilisateurs", "Utilisateurs"], ["journal", "Journal"], ["demo", "Démonstration"], ["compte", "Mon compte"],
] as const;
type Tab = (typeof TABS)[number][0];

const TABLE_LABELS: Record<string, string> = {
  supplier_invoices: "Facture", suppliers: "Fournisseur", financial_events: "Mouvement", bank_transactions: "Opération bancaire", loans: "Emprunt", employees: "Salarié",
  subscriptions: "Abonnement", recurring_expenses: "Charge fixe", categories: "Catégorie", bank_accounts: "Compte bancaire", companies: "Établissement", company_members: "Accès utilisateur",
  vat_periods: "Période de TVA", tax_deadlines: "Échéance fiscale", investments: "Investissement", budgets: "Budget", revenue_daily: "Chiffre d'affaires", revenue_targets: "Objectif de CA",
  supplier_invoice_payments: "Paiement de facture", alert_rules: "Règle d'alerte", integration_connections: "Connexion",
};
const ACTION_LABELS: Record<string, string> = { INSERT: "Création", UPDATE: "Modification", DELETE: "Suppression" };

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ onglet?: string }> }) {
  const sp = await searchParams;
  const tab: Tab = (TABS.find(([k]) => k === sp.onglet)?.[0] ?? "demarrage") as Tab;
  const ctx = await getContext();
  const db = ctx.supabase;
  const cid = ctx.company.id;

  let body: React.ReactNode = null;
  if (tab === "demarrage") {
    const counts = await Promise.all(
      ["bank_accounts", "suppliers", "recurring_expenses", "subscriptions", "employees", "loans", "revenue_targets", "bank_transactions"].map(async (t) => (await db.from(t).select("id", { count: "exact", head: true }).eq("company_id", cid)).count ?? 0),
    );
    const steps: [boolean, string, string, string][] = [
      [counts[0] > 0, "Créer votre compte bancaire et son solde de départ", "/parametres?onglet=comptes", "Indispensable : toutes les prévisions partent de ce solde."],
      [counts[7] > 0, "Importer vos opérations bancaires (CSV/Excel) ou connecter Pennylane", "/tresorerie/import", "Pour le réalisé et le rapprochement."],
      [counts[6] > 0 || ctx.settings.default_monthly_revenue_ttc > 0, "Renseigner votre chiffre d'affaires prévisionnel", "/previsions/chiffre-affaires", "Objectifs mensuels, saisonnalité, répartition CB/espèces."],
      [counts[2] > 0, "Saisir vos charges fixes (loyer, énergie, assurances…)", "/charges-fixes", ""],
      [counts[3] > 0, "Saisir vos abonnements", "/abonnements", ""],
      [counts[4] > 0, "Saisir vos salariés", "/personnel", "Salaires nets et charges sociales estimées."],
      [counts[1] > 0, "Ajouter vos fournisseurs et leurs conditions de paiement", "/fournisseurs", "Puis vos factures à payer."],
      [counts[5] > 0, "Ajouter vos emprunts", "/emprunts", ""],
    ];
    body = (
      <Card title="Mise en route" subtitle={`${steps.filter((s) => s[0]).length} / ${steps.length} étapes réalisées`}>
        <ol className="space-y-3">
          {steps.map(([done, label, href, hint]) => (
            <li key={label} className="flex items-start gap-3">
              {done ? <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-positive" /> : <Circle className="mt-0.5 size-5 shrink-0 text-forest-300" />}
              <div><Link href={href} className="font-semibold text-forest-800 hover:underline">{label}</Link>{hint && <p className="text-sm text-muted">{hint}</p>}</div>
            </li>
          ))}
        </ol>
      </Card>
    );
  } else if (tab === "etablissement") {
    body = <CompanyForm company={ctx.company} canEdit={ctx.isAdmin} />;
  } else if (tab === "prevision") {
    body = <ForecastSettingsForm settings={ctx.settings} canEdit={ctx.isAdmin} />;
  } else if (tab === "comptes") {
    const { data } = await db.from("bank_account_balances").select("*").eq("company_id", cid);
    const { data: accounts } = await db.from("bank_accounts").select("*").eq("company_id", cid).order("name");
    const rows = (accounts ?? []).map((a) => ({ ...a, balance: data?.find((b) => b.id === a.id)?.balance ?? null, mode: a.balance_mode }));
    body = (
      <div className="space-y-4">
        <DataNotice>Mode « calculé » : solde de départ + opérations importées. Mode « relevé » : dernier solde communiqué par la banque ou Pennylane. Aucun identifiant bancaire n&apos;est demandé ni stocké : seuls les 4 derniers caractères de l&apos;IBAN servent à reconnaître le compte.</DataNotice>
        <DataTable resource="bank_accounts" rows={rows} createLabel="Nouveau compte" exportName="comptes"
          columns={[
            { key: "name", label: "Compte" }, { key: "bank_name", label: "Banque" }, { key: "iban_last4", label: "IBAN (fin)" },
            { key: "mode", label: "Mode", format: "badge", badges: { calcule: { label: "Calculé" }, releve: { label: "Relevé", tone: "info" } } },
            { key: "initial_balance", label: "Solde de départ", format: "money", align: "right" }, { key: "initial_balance_date", label: "au", format: "date" },
            { key: "balance", label: "Solde actuel", format: "money", align: "right" },
          ]}
          emptyText="Créez votre compte courant (ex. Société Générale) avec son solde à une date donnée." />
      </div>
    );
  } else if (tab === "categories") {
    const { data } = await db.from("categories").select("*, parent:categories!parent_id(name)").eq("company_id", cid).order("sort_order");
    const FAM: Record<string, { label: string }> = Object.fromEntries(Object.entries(FAMILY_LABELS).map(([k, label]) => [k, { label }]));
    const rows = (data ?? []).map((c) => ({ ...c, kind: c.direction === "in" ? "in" : "out", active: c.is_active ? "oui" : "non" }));
    body = (
      <DataTable resource="categories" rows={rows} createLabel="Nouvelle catégorie" exportName="categories" pageSize={50}
        columns={[
          { key: "name", label: "Catégorie" }, { key: "parent.name", label: "Catégorie parente" }, { key: "family", label: "Famille", format: "badge", badges: FAM },
          { key: "kind", label: "Sens", format: "badge", badges: { in: { label: "Encaissement", tone: "positive" }, out: { label: "Décaissement", tone: "terra" } } },
          { key: "vat_rate", label: "TVA", format: "percent" }, { key: "accounting_account", label: "Compte", hideOnMobile: true },
          { key: "monthly_budget", label: "Budget mensuel", format: "money", align: "right", hideOnMobile: true },
          { key: "active", label: "Active", format: "badge", badges: { oui: { label: "Active", tone: "positive" }, non: { label: "Masquée" } } },
        ]}
        filters={[{ key: "family", label: "Famille", options: Object.entries(FAM).map(([value, v]) => ({ value, label: v.label })) }, { key: "kind", label: "Sens", options: [{ value: "in", label: "Encaissements" }, { value: "out", label: "Décaissements" }] }]}
        searchKeys={["name", "parent.name", "accounting_account"]} />
    );
  } else if (tab === "connexions") {
    const [{ data: conns }, { data: logs }, { data: accounts }] = await Promise.all([
      db.from("integration_connections").select("*").eq("company_id", cid),
      db.from("sync_logs").select("*").eq("company_id", cid).order("started_at", { ascending: false }).limit(30),
      db.from("bank_accounts").select("id, name").eq("company_id", cid).order("name"),
    ]);
    const pl = conns?.find((c) => c.provider === "pennylane");
    body = (
      <div className="space-y-4">
        <PennylanePanel configured={pennylaneConfigured()} canEdit={ctx.isAdmin} connection={pl ? { status: pl.status, auto_sync: pl.auto_sync, last_sync_at: pl.last_sync_at, last_success_at: pl.last_success_at, last_error: pl.last_error, settings: pl.settings } : null} localAccounts={accounts ?? []} />
        <DataTable rows={(logs ?? []).map((l) => ({ ...l, id: String(l.id) }))} title="Historique des synchronisations" allowCreate={false} allowEdit={false} allowDelete={false} exportName="synchronisations"
          columns={[
            { key: "started_at", label: "Date", format: "date" }, { key: "resource", label: "Données" },
            { key: "trigger", label: "Déclenchement", format: "badge", badges: { manuel: { label: "Manuel" }, planifie: { label: "Planifié", tone: "info" } } },
            { key: "status", label: "Résultat", format: "badge", badges: { succes: { label: "Succès", tone: "positive" }, partiel: { label: "Partiel", tone: "warning" }, erreur: { label: "Erreur", tone: "negative" }, en_cours: { label: "En cours" } } },
            { key: "items_created", label: "Créés", format: "number" }, { key: "items_updated", label: "Mis à jour", format: "number" }, { key: "items_skipped", label: "Ignorés", format: "number" },
            { key: "error_message", label: "Erreur" },
          ]}
          emptyText="Aucune synchronisation pour le moment." />
        <Card title="Société Générale : connexion bancaire directe">
          <div className="space-y-2 text-sm text-ink">
            <p><strong>Accès direct à l&apos;API SG :</strong> impossible pour une application interne. Les API DSP2 de la Société Générale sont réservées aux prestataires agréés par l&apos;ACPR (agrément d&apos;information sur les comptes) et dotés de certificats eIDAS.</p>
            <p><strong>Via un agrégateur agréé (Powens, Bridge) :</strong> possible, mais nécessite un contrat commercial payant avec l&apos;agrégateur et une validation de l&apos;application. À envisager si vous quittez Pennylane.</p>
            <p><strong>Solution retenue :</strong> Pennylane est déjà connecté à votre compte SG ; SLURP CASH récupère soldes et opérations via Pennylane. En secours, importez le relevé CSV ou Excel exporté de l&apos;espace SG (menu Trésorerie › Importer). Vos identifiants bancaires ne sont jamais demandés.</p>
          </div>
        </Card>
        <Card title="Lecture automatique des factures">
          <p className="text-sm">{extractionAvailable() ? "Active : les PDF et photos déposés sont lus automatiquement, puis présentés pour vérification." : "Inactive : ajoutez ANTHROPIC_API_KEY dans les variables d'environnement serveur pour l'activer. Sans elle, la pièce est conservée et les montants sont saisis à la main."}</p>
        </Card>
      </div>
    );
  } else if (tab === "utilisateurs") {
    const { data: members } = await db.from("company_members").select("user_id, role, created_at").eq("company_id", cid);
    const ids = (members ?? []).map((m) => m.user_id);
    const { data: profiles } = ids.length ? await db.from("profiles").select("id, email, full_name").in("id", ids) : { data: [] };
    body = <MembersPanel canEdit={ctx.isAdmin} me={ctx.userId} members={(members ?? []).map((m) => ({ user_id: m.user_id, role: m.role as Role, email: profiles?.find((p) => p.id === m.user_id)?.email ?? "—", name: profiles?.find((p) => p.id === m.user_id)?.full_name ?? null, since: m.created_at }))} roleLabels={ROLE_LABELS} />;
  } else if (tab === "journal") {
    if (!ctx.canWrite) body = <DataNotice>Le journal d&apos;audit est réservé aux administrateurs et dirigeants.</DataNotice>;
    else {
      const { data } = await db.from("audit_logs").select("id, table_name, action, changed_at, changed_by, new_data, old_data").eq("company_id", cid).order("changed_at", { ascending: false }).limit(500);
      const users = [...new Set((data ?? []).map((l) => l.changed_by).filter(Boolean))] as string[];
      const { data: profiles } = users.length ? await db.from("profiles").select("id, email").in("id", users) : { data: [] };
      const rows = (data ?? []).map((l) => {
        const d = (l.new_data ?? l.old_data ?? {}) as Record<string, unknown>;
        const label = (d.label ?? d.name ?? d.invoice_number ?? d.title ?? "") as string;
        const amount = d.amount_ttc ?? d.planned_amount ?? d.amount ?? null;
        return { id: String(l.id), when: new Date(l.changed_at).toLocaleString("fr-FR", { timeZone: "Europe/Paris" }), what: TABLE_LABELS[l.table_name] ?? l.table_name, action: l.action, label: label || "—", amount: amount === null ? null : Number(amount), who: profiles?.find((p) => p.id === l.changed_by)?.email ?? (l.changed_by ? "Utilisateur" : "Système") };
      });
      body = (
        <DataTable rows={rows} title="Journal des modifications (500 dernières)" allowCreate={false} allowEdit={false} allowDelete={false} exportName="journal-audit" pageSize={50}
          columns={[
            { key: "when", label: "Date" }, { key: "who", label: "Utilisateur" }, { key: "action", label: "Action", format: "badge", badges: { INSERT: { label: ACTION_LABELS.INSERT, tone: "positive" }, UPDATE: { label: ACTION_LABELS.UPDATE, tone: "info" }, DELETE: { label: ACTION_LABELS.DELETE, tone: "negative" } } },
            { key: "what", label: "Élément" }, { key: "label", label: "Libellé" }, { key: "amount", label: "Montant", format: "money", align: "right" },
          ]}
          filters={[{ key: "action", label: "Action", options: Object.entries(ACTION_LABELS).map(([value, label]) => ({ value, label })) }]} />
      );
    }
  } else if (tab === "demo") {
    const { count } = await db.from("suppliers").select("id", { count: "exact", head: true }).eq("company_id", cid).eq("is_demo", true);
    body = <DemoPanel loaded={(count ?? 0) > 0} canEdit={ctx.isAdmin} />;
  } else if (tab === "compte") {
    body = <AccountSecurity email={ctx.email} role={ROLE_LABELS[ctx.role]} />;
  }

  return (
    <div className="space-y-4">
      <PageHeader icon={Settings} title="Paramètres" subtitle={`${ctx.company.name} · votre rôle : ${ROLE_LABELS[ctx.role]}${ctx.company.siren ? ` · SIREN ${ctx.company.siren}` : ""}`} />
      <Tabs current={tab} items={TABS.map(([key, label]) => ({ key, label, href: `/parametres?onglet=${key}` }))} />
      {!ctx.isAdmin && ["etablissement", "prevision", "connexions", "utilisateurs", "demo"].includes(tab) && <DataNotice>Consultation seule : ces réglages sont modifiables par un administrateur.</DataNotice>}
      {body}
    </div>
  );
}
