"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { buttonClass } from "@/components/ui";

export function LoginForm({ next, error }: { next?: string; error?: string }) {
  const [mode, setMode] = useState<"password" | "magic" | "reset">("password");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [msg, setMsg] = useState<{ text: string; tone: "ok" | "error" } | null>(error ? { text: "Le lien de connexion est invalide ou expiré.", tone: "error" } : null);
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  const safeNext = next && next.startsWith("/") && !next.startsWith("//") ? next : "/";

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    const supabase = createClient();
    const redirectTo = `${window.location.origin}/auth/callback?suite=${encodeURIComponent(mode === "reset" ? "/parametres?onglet=compte" : safeNext)}`;
    try {
      if (mode === "password") {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
        router.replace(safeNext);
        router.refresh();
        return;
      }
      if (mode === "magic") {
        const { error } = await supabase.auth.signInWithOtp({ email, options: { emailRedirectTo: redirectTo, shouldCreateUser: false } });
        if (error) throw error;
        setMsg({ text: "Si un compte existe pour cette adresse, un lien de connexion vient d'être envoyé.", tone: "ok" });
      } else {
        const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo });
        if (error) throw error;
        setMsg({ text: "Si un compte existe, un email de réinitialisation a été envoyé.", tone: "ok" });
      }
    } catch (err) {
      const m = err instanceof Error ? err.message : "";
      setMsg({ text: /invalid login/i.test(m) ? "Email ou mot de passe incorrect." : /rate/i.test(m) ? "Trop de tentatives, réessayez dans quelques minutes." : "Connexion impossible. Vérifiez vos informations.", tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="w-full max-w-sm space-y-4">
      <div className="lg:hidden">
        <p className="font-display text-3xl font-semibold text-forest-700">SLURP CASH</p>
      </div>
      <div>
        <h1 className="font-display text-2xl font-semibold text-forest-800">{mode === "reset" ? "Mot de passe oublié" : "Connexion"}</h1>
        <p className="mt-1 text-sm text-muted">Accès réservé aux dirigeants et personnes autorisées de SLURP.</p>
      </div>
      <div>
        <label className="label" htmlFor="email">Email</label>
        <input id="email" type="email" autoComplete="email" className="input" value={email} onChange={(e) => setEmail(e.target.value)} required />
      </div>
      {mode === "password" && (
        <div>
          <label className="label" htmlFor="password">Mot de passe</label>
          <input id="password" type="password" autoComplete="current-password" className="input" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </div>
      )}
      {msg && <p className={`rounded-xl px-3 py-2 text-sm ${msg.tone === "ok" ? "bg-[#eef4ea] text-positive" : "bg-[#f8eceb] text-negative"}`}>{msg.text}</p>}
      <button className={`${buttonClass("primary")} w-full`} disabled={busy}>{busy ? "…" : mode === "password" ? "Se connecter" : mode === "magic" ? "Recevoir un lien de connexion" : "Envoyer le lien de réinitialisation"}</button>
      <div className="flex flex-wrap justify-between gap-2 text-sm">
        {mode !== "password" && <button type="button" className="font-semibold text-forest-600 hover:underline" onClick={() => setMode("password")}>Avec mot de passe</button>}
        {mode !== "magic" && <button type="button" className="font-semibold text-forest-600 hover:underline" onClick={() => setMode("magic")}>Lien par email</button>}
        {mode !== "reset" && <button type="button" className="text-muted hover:underline" onClick={() => setMode("reset")}>Mot de passe oublié ?</button>}
      </div>
    </form>
  );
}
