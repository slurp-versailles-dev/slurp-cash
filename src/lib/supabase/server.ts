import "server-only";
import { createServerClient } from "@supabase/ssr";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { DB_SCHEMA, publicEnv, assertPublicEnv } from "../env";

/** Client Supabase lié à la session de l'utilisateur : toutes les requêtes passent par la RLS. */
export async function createClient() {
  assertPublicEnv();
  const cookieStore = await cookies();
  return createServerClient(publicEnv.supabaseUrl, publicEnv.supabaseKey, {
    db: { schema: DB_SCHEMA },
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) => cookieStore.set(name, value, options));
        } catch {
          // Appel depuis un Server Component : le rafraîchissement de session est géré par proxy.ts.
        }
      },
    },
  });
}

/**
 * Client « service » (contourne la RLS) — uniquement côté serveur, pour les tâches planifiées
 * et les invitations. La clé n'est jamais exposée au navigateur.
 */
export function createServiceClient() {
  assertPublicEnv();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_SECRET_KEY;
  if (!key) throw new Error("SUPABASE_SERVICE_ROLE_KEY (ou SUPABASE_SECRET_KEY) non configurée côté serveur.");
  return createSupabaseClient(publicEnv.supabaseUrl, key, {
    db: { schema: DB_SCHEMA },
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export type DB = Awaited<ReturnType<typeof createClient>>;
