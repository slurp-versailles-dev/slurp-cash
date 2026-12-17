import { getContext, ROLE_LABELS } from "@/lib/context";
import { todayParis } from "@/lib/dates";
import { FAMILY_LABELS } from "@/lib/resources";
import { AppProviders, type Refs } from "@/components/providers";
import { Sidebar, Topbar } from "@/components/shell";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const ctx = await getContext();
  const db = ctx.supabase;
  const cid = ctx.company.id;
  const [cats, sups, loans, emps, accounts, subs, recs, alerts] = await Promise.all([
    db.from("categories").select("id, name, family, direction, parent_id, is_active").eq("company_id", cid).order("sort_order").order("name"),
    db.from("suppliers").select("id, name, is_active").eq("company_id", cid).order("name"),
    db.from("loans").select("id, label, lender").eq("company_id", cid).order("label"),
    db.from("employees").select("id, first_name, last_name, is_active").eq("company_id", cid).order("last_name"),
    db.from("bank_accounts").select("id, name, is_active").eq("company_id", cid).order("name"),
    db.from("subscriptions").select("id, name").eq("company_id", cid).order("name"),
    db.from("recurring_expenses").select("id, name").eq("company_id", cid).order("name"),
    db.from("alerts").select("id", { count: "exact", head: true }).eq("company_id", cid).eq("status", "active").in("priority", ["critique", "haute"]),
  ]);
  const catRows = cats.data ?? [];
  const catName = new Map(catRows.map((c) => [c.id, c.name]));
  const refs: Refs = {
    categories: catRows.filter((c) => c.is_active).map((c) => ({ id: c.id, label: c.parent_id ? `${catName.get(c.parent_id)} › ${c.name}` : c.name, group: FAMILY_LABELS[c.family], direction: c.direction, family: c.family })),
    suppliers: (sups.data ?? []).filter((s) => s.is_active).map((s) => ({ id: s.id, label: s.name })),
    loans: (loans.data ?? []).map((l) => ({ id: l.id, label: `${l.label} (${l.lender})` })),
    employees: (emps.data ?? []).filter((e) => e.is_active).map((e) => ({ id: e.id, label: `${e.first_name} ${e.last_name}` })),
    bank_accounts: (accounts.data ?? []).filter((a) => a.is_active).map((a) => ({ id: a.id, label: a.name })),
    subscriptions: (subs.data ?? []).map((s) => ({ id: s.id, label: s.name })),
    recurring_expenses: (recs.data ?? []).map((r) => ({ id: r.id, label: r.name })),
  };
  return (
    <AppProviders value={{ refs, canWrite: ctx.canWrite, isAdmin: ctx.isAdmin, companyId: cid, today: todayParis() }}>
      <Sidebar alertCount={alerts.count ?? 0} />
      <div className="lg:pl-64">
        <Topbar companyName={ctx.company.name} companies={ctx.companies} email={ctx.email} roleLabel={ROLE_LABELS[ctx.role]} companyId={cid} />
        <main className="mx-auto max-w-[1500px] px-4 py-6 lg:px-8">{children}</main>
      </div>
    </AppProviders>
  );
}
