import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { Onboarding } from "./onboarding";

export const dynamic = "force-dynamic";

export default async function WelcomePage() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims) redirect("/connexion");
  const { count } = await supabase.from("company_members").select("company_id", { count: "exact", head: true }).eq("user_id", data.claims.sub);
  if (count) redirect("/");
  return (
    <div className="flex min-h-dvh items-center justify-center p-6">
      <Onboarding email={(data.claims.email as string) ?? ""} />
    </div>
  );
}
