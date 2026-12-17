import type { Metadata } from "next";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Connexion" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ suite?: string; erreur?: string }> }) {
  const sp = await searchParams;
  return (
    <div className="grid min-h-dvh lg:grid-cols-2">
      <div className="relative hidden overflow-hidden bg-forest-700 p-12 lg:flex lg:flex-col lg:justify-between">
        <div className="absolute -right-24 -top-24 size-96 rounded-full bg-terra-500/20 blur-3xl" />
        <div className="absolute -bottom-32 -left-16 size-96 rounded-full bg-sage-500/20 blur-3xl" />
        <div className="relative">
          <p className="font-display text-3xl font-semibold text-cream">SLURP CASH</p>
          <p className="mt-1 text-sm uppercase tracking-[0.25em] text-sage-400">Versailles</p>
        </div>
        <div className="relative max-w-md">
          <p className="font-display text-4xl leading-tight text-cream">Ne jamais subir une tension de trésorerie sans l&apos;avoir anticipée.</p>
          <p className="mt-4 text-sand-200">Soldes réels, prévisions à 365 jours, factures, TVA, salaires et emprunts : votre cockpit financier quotidien.</p>
        </div>
        <p className="relative text-xs text-sage-400">Coffee shop · Brunch · Vins naturels</p>
      </div>
      <div className="flex items-center justify-center p-6">
        <LoginForm next={sp.suite} error={sp.erreur} />
      </div>
    </div>
  );
}
