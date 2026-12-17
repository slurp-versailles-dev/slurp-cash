"use client";

import { useState, useTransition } from "react";
import { KeyRound } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { useToast } from "@/components/providers";
import { buttonClass, Card } from "@/components/ui";

export function AccountSecurity({ email, role }: { email: string | null; role: string }) {
  const toast = useToast();
  const [pwd, setPwd] = useState("");
  const [pwd2, setPwd2] = useState("");
  const [pending, start] = useTransition();
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (pwd.length < 10) return toast("Le mot de passe doit contenir au moins 10 caractères.", "error");
    if (pwd !== pwd2) return toast("Les deux mots de passe ne correspondent pas.", "error");
    start(async () => {
      const { error } = await createClient().auth.updateUser({ password: pwd });
      if (error) toast(`Modification impossible : ${error.message}`, "error");
      else { toast("Mot de passe mis à jour."); setPwd(""); setPwd2(""); }
    });
  };
  return (
    <Card title={<span className="flex items-center gap-2"><KeyRound className="size-4" />Mon compte</span>} subtitle={`${email ?? ""} · ${role}`}>
      <form onSubmit={submit} className="grid max-w-xl gap-3 sm:grid-cols-2">
        <label><span className="label">Nouveau mot de passe</span><input type="password" className="input" autoComplete="new-password" value={pwd} onChange={(e) => setPwd(e.target.value)} required /></label>
        <label><span className="label">Confirmation</span><input type="password" className="input" autoComplete="new-password" value={pwd2} onChange={(e) => setPwd2(e.target.value)} required /></label>
        <div className="sm:col-span-2"><button className={buttonClass("primary")} disabled={pending}>Changer le mot de passe</button></div>
      </form>
    </Card>
  );
}
