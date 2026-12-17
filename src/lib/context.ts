import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { createClient } from "./supabase/server";
import { readSettings, type CompanySettings } from "./settings";

export type Role = "admin" | "dirigeant" | "consultation";
export const ROLE_LABELS: Record<Role, string> = { admin: "Administrateur", dirigeant: "Dirigeant", consultation: "Consultation" };
export const COMPANY_COOKIE = "slurp_cash_company";

export interface AppContext {
  supabase: Awaited<ReturnType<typeof createClient>>;
  userId: string;
  email: string | null;
  company: { id: string; name: string; city: string | null; siren: string | null; fiscal_year_start_month: number };
  companies: { id: string; name: string; role: Role }[];
  role: Role;
  canWrite: boolean;
  isAdmin: boolean;
  settings: CompanySettings;
}

/** Contexte de la requête : utilisateur, établissement actif, rôle. Mis en cache le temps d'un rendu. */
export const getContext = cache(async (): Promise<AppContext> => {
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  if (!userId) redirect("/connexion");

  const { data: memberships, error } = await supabase
    .from("company_members")
    .select("role, company:companies(id, name, city, siren, fiscal_year_start_month, settings)")
    .eq("user_id", userId);
  if (error) throw new Error(`Lecture des établissements impossible : ${error.message}`);
  const rows = (memberships ?? []).filter((m) => m.company) as unknown as {
    role: Role;
    company: { id: string; name: string; city: string | null; siren: string | null; fiscal_year_start_month: number; settings: unknown };
  }[];
  if (rows.length === 0) redirect("/bienvenue");

  const wanted = (await cookies()).get(COMPANY_COOKIE)?.value;
  const active = rows.find((r) => r.company.id === wanted) ?? rows[0];
  return {
    supabase,
    userId,
    email: (claims?.claims?.email as string | undefined) ?? null,
    company: {
      id: active.company.id,
      name: active.company.name,
      city: active.company.city,
      siren: active.company.siren,
      fiscal_year_start_month: active.company.fiscal_year_start_month,
    },
    companies: rows.map((r) => ({ id: r.company.id, name: r.company.name, role: r.role })),
    role: active.role,
    canWrite: active.role === "admin" || active.role === "dirigeant",
    isAdmin: active.role === "admin",
    settings: readSettings(active.company.settings),
  };
});

export async function requireWriter(): Promise<AppContext> {
  const ctx = await getContext();
  if (!ctx.canWrite) throw new Error("Votre rôle « Consultation » ne permet pas de modifier les données.");
  return ctx;
}

export async function requireAdmin(): Promise<AppContext> {
  const ctx = await getContext();
  if (!ctx.isAdmin) throw new Error("Action réservée aux administrateurs.");
  return ctx;
}
