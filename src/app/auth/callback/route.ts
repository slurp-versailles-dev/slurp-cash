import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";

/** Retour des liens email Supabase (connexion par lien, invitation, réinitialisation). */
export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const tokenHash = url.searchParams.get("token_hash");
  const type = url.searchParams.get("type") as "magiclink" | "invite" | "recovery" | "email" | "signup" | null;
  const suite = url.searchParams.get("suite") ?? "/";
  const next = suite.startsWith("/") && !suite.startsWith("//") ? suite : "/";
  const supabase = await createClient();
  let ok = false;
  if (code) ok = !(await supabase.auth.exchangeCodeForSession(code)).error;
  else if (tokenHash && type) ok = !(await supabase.auth.verifyOtp({ token_hash: tokenHash, type })).error;
  const dest = ok ? (type === "invite" || type === "recovery" ? "/parametres?onglet=compte" : next) : "/connexion?erreur=lien";
  return NextResponse.redirect(new URL(dest, url.origin));
}
