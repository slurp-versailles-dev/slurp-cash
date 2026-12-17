"use server";

import { createClient } from "@/lib/supabase/server";

export async function createCompany(name: string, city: string, siren: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const s = siren.replace(/\s/g, "");
  if (s && !/^\d{9}$/.test(s)) return { ok: false, error: "Le SIREN doit comporter 9 chiffres." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("create_company", { p_name: name, p_city: city || null, p_siren: s || null });
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}
