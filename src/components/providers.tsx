"use client";

import { createContext, useCallback, useContext, useMemo, useState } from "react";
import clsx from "clsx";
import { CheckCircle2, AlertTriangle, X } from "lucide-react";

export interface RefOption { id: string; label: string; group?: string; direction?: string; family?: string; meta?: Record<string, unknown> }
export interface Refs {
  categories: RefOption[];
  suppliers: RefOption[];
  loans: RefOption[];
  employees: RefOption[];
  bank_accounts: RefOption[];
  subscriptions: RefOption[];
  recurring_expenses: RefOption[];
}

interface AppState { refs: Refs; canWrite: boolean; isAdmin: boolean; companyId: string; today: string }
const AppCtx = createContext<AppState | null>(null);

type Toast = { id: number; text: string; tone: "ok" | "error" };
const ToastCtx = createContext<(text: string, tone?: "ok" | "error") => void>(() => {});

export function AppProviders({ value, children }: { value: AppState; children: React.ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((text: string, tone: "ok" | "error" = "ok") => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, text, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), tone === "error" ? 7000 : 3500);
  }, []);
  const v = useMemo(() => value, [value]);
  return (
    <AppCtx.Provider value={v}>
      <ToastCtx.Provider value={push}>
        {children}
        <div className="pointer-events-none fixed inset-x-0 bottom-4 z-[60] flex flex-col items-center gap-2 px-4" aria-live="polite">
          {toasts.map((t) => (
            <div key={t.id} className={clsx("pointer-events-auto flex max-w-md items-start gap-2 rounded-2xl px-4 py-3 text-sm font-medium shadow-xl", t.tone === "ok" ? "bg-forest-700 text-cream" : "bg-negative text-white")}>
              {t.tone === "ok" ? <CheckCircle2 className="mt-0.5 size-4 shrink-0" /> : <AlertTriangle className="mt-0.5 size-4 shrink-0" />}
              <span>{t.text}</span>
              <button onClick={() => setToasts((x) => x.filter((y) => y.id !== t.id))} aria-label="Fermer" className="ml-2 opacity-70 hover:opacity-100"><X className="size-4" /></button>
            </div>
          ))}
        </div>
      </ToastCtx.Provider>
    </AppCtx.Provider>
  );
}

export function useApp() {
  const v = useContext(AppCtx);
  if (!v) throw new Error("AppProviders manquant");
  return v;
}
export const useToast = () => useContext(ToastCtx);
