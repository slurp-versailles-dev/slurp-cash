"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { createCompany } from "./actions";
import { buttonClass } from "@/components/ui";

export function Onboarding({ email }: { email: string }) {
  const [name, setName] = useState("SLURP");
  const [city, setCity] = useState("Versailles");
  const [siren, setSiren] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  return (
    <form className="card w-full max-w-lg space-y-4 p-8" onSubmit={(e) => { e.preventDefault(); start(async () => { const r = await createCompany(name, city, siren); if (r.ok) { router.replace("/parametres?onglet=demarrage"); router.refresh(); } else setErr(r.error); }); }}>
      <p className="font-display text-3xl font-semibold text-forest-700">Bienvenue</p>
      <p className="text-sm text-muted">Connecté en tant que {email}. Créez votre établissement : vous en serez administrateur. Les catégories d&apos;un restaurant, trois scénarios (prudent, réaliste, optimiste) et les règles d&apos;alerte sont créés automatiquement. Aucune donnée fictive n&apos;est ajoutée.</p>
      <div><label className="label">Nom de l&apos;établissement</label><input className="input" value={name} onChange={(e) => setName(e.target.value)} required /></div>
      <div className="grid grid-cols-2 gap-3">
        <div><label className="label">Ville</label><input className="input" value={city} onChange={(e) => setCity(e.target.value)} /></div>
        <div><label className="label">SIREN (facultatif)</label><input className="input" value={siren} onChange={(e) => setSiren(e.target.value)} inputMode="numeric" /></div>
      </div>
      {err && <p className="text-sm text-negative">{err}</p>}
      <button className={`${buttonClass("primary")} w-full`} disabled={pending}>{pending ? "Création…" : "Créer l'établissement"}</button>
    </form>
  );
}
