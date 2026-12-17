"use client";

import { useRef, useState, useTransition } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import clsx from "clsx";
import { Menu, X, Search, Plus, LogOut, ChevronDown, Receipt, ArrowDownCircle, ArrowUpCircle, Truck, CalendarClock, HandCoins, Loader2 } from "lucide-react";
import { NAV } from "./nav";
import { useApp, useToast } from "./providers";
import { ResourceFormModal } from "./resource-form";
import { QuickEntryModal } from "./quick-entry";
import { globalSearch, signOut } from "@/app/(app)/shell-actions";
import { setActiveCompany } from "@/app/(app)/actions";
import { buttonClass } from "./ui";

function Brand() {
  return (
    <Link href="/" className="flex items-center gap-2.5 px-2">
      <span className="grid size-9 place-items-center rounded-xl bg-sand-300 font-display text-lg font-semibold text-forest-800">S</span>
      <span className="leading-tight">
        <span className="block font-display text-lg font-semibold tracking-wide text-cream">SLURP CASH</span>
        <span className="block text-[10px] uppercase tracking-[0.2em] text-sage-400">Trésorerie</span>
      </span>
    </Link>
  );
}

export function Sidebar({ alertCount }: { alertCount: number }) {
  const pathname = usePathname();
  // Le menu mobile se referme de lui-même au changement de page.
  const [openFor, setOpenFor] = useState<string | null>(null);
  const open = openFor === pathname;
  const setOpen = (v: boolean) => setOpenFor(v ? pathname : null);
  const nav = (
    <nav className="mt-6 flex flex-col gap-0.5">
      {NAV.map(({ href, label, icon: Icon }) => {
        const active = href === "/" ? pathname === "/" : pathname.startsWith(href);
        return (
          <Link key={href} href={href} className={clsx("group flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium transition", active ? "bg-forest-800 text-cream shadow-inner" : "text-sage-200 hover:bg-forest-800/60 hover:text-cream")}>
            <Icon className={clsx("size-[18px]", active ? "text-sand-300" : "text-sage-400 group-hover:text-sand-300")} />
            <span className="flex-1">{label}</span>
            {href === "/alertes" && alertCount > 0 && <span className="rounded-full bg-terra-500 px-1.5 text-[11px] font-bold text-white">{alertCount}</span>}
          </Link>
        );
      })}
    </nav>
  );
  return (
    <>
      <button className="fixed left-3 top-3 z-40 rounded-xl bg-forest-700 p-2 text-cream shadow-lg lg:hidden" onClick={() => setOpen(true)} aria-label="Ouvrir le menu"><Menu className="size-5" /></button>
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 overflow-y-auto bg-forest-700 px-3 py-5 lg:block">
        <Brand />
        {nav}
      </aside>
      {open && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 bg-forest-900/50" onClick={() => setOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-72 overflow-y-auto bg-forest-700 px-3 py-5 shadow-2xl">
            <div className="flex items-center justify-between"><Brand /><button onClick={() => setOpen(false)} className="text-cream" aria-label="Fermer"><X className="size-5" /></button></div>
            {nav}
          </aside>
        </div>
      )}
    </>
  );
}

type SearchHit = { type: string; label: string; detail: string; href: string };

function GlobalSearch() {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const router = useRouter();
  const onChange = (v: string) => {
    setQ(v);
    if (timer.current) clearTimeout(timer.current);
    if (v.trim().length < 2) { setHits([]); return; }
    timer.current = setTimeout(() => start(async () => { setHits(await globalSearch(v)); setOpen(true); }), 250);
  };
  return (
    <div className="relative w-full max-w-md">
      <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-forest-300" />
      <input className="input pl-9 pr-8" placeholder="Rechercher fournisseur, facture, opération…" value={q} onChange={(e) => onChange(e.target.value)} onFocus={() => hits.length && setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)} aria-label="Recherche globale" />
      {pending && <Loader2 className="absolute right-3 top-1/2 size-4 -translate-y-1/2 animate-spin text-forest-300" />}
      {open && q.length >= 2 && (
        <div className="absolute left-0 right-0 top-full z-40 mt-2 max-h-96 overflow-y-auto rounded-2xl border border-forest-100 bg-paper p-1 shadow-2xl">
          {hits.length === 0 ? <p className="p-3 text-sm text-muted">Aucun résultat.</p> : hits.map((h, i) => (
            <button key={i} onMouseDown={() => { router.push(h.href); setOpen(false); }} className="flex w-full items-start gap-3 rounded-xl px-3 py-2 text-left hover:bg-forest-50">
              <span className="mt-0.5 rounded-md bg-sand-100 px-1.5 py-0.5 text-[10px] font-bold uppercase text-forest-500">{h.type}</span>
              <span className="min-w-0"><span className="block truncate text-sm font-semibold text-forest-800">{h.label}</span><span className="block truncate text-xs text-muted">{h.detail}</span></span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const QUICK = [
  { key: "depense", label: "Nouvelle dépense", icon: ArrowUpCircle },
  { key: "encaissement", label: "Nouvel encaissement", icon: ArrowDownCircle },
  { key: "facture", label: "Nouvelle facture", icon: Receipt },
  { key: "fournisseur", label: "Nouveau fournisseur", icon: Truck },
  { key: "echeance", label: "Nouvelle échéance", icon: CalendarClock },
  { key: "emprunt", label: "Nouvel emprunt", icon: HandCoins },
] as const;

export function QuickAddButtons({ compact }: { compact?: boolean }) {
  const { canWrite } = useApp();
  const [menu, setMenu] = useState(false);
  const [modal, setModal] = useState<(typeof QUICK)[number]["key"] | null>(null);
  if (!canWrite) return null;
  return (
    <div className="relative">
      <div className={clsx("hidden gap-1.5 2xl:flex", compact && "!hidden")}>
        {QUICK.map((q) => (
          <button key={q.key} className={buttonClass(q.key === "depense" ? "terra" : "secondary", "sm")} onClick={() => setModal(q.key)}><Plus className="size-3.5" />{q.label.replace(/^Nouve(au|l|lle) /, "")}</button>
        ))}
      </div>
      <button className={clsx(buttonClass("terra"), !compact && "2xl:hidden")} onClick={() => setMenu((m) => !m)} aria-expanded={menu}><Plus className="size-4" />Saisir<ChevronDown className="size-4" /></button>
      {menu && (
        <div className="absolute right-0 top-full z-40 mt-2 w-60 rounded-2xl border border-forest-100 bg-paper p-1 shadow-2xl" onMouseLeave={() => setMenu(false)}>
          {QUICK.map((q) => (
            <button key={q.key} onClick={() => { setModal(q.key); setMenu(false); }} className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm font-medium text-forest-800 hover:bg-forest-50">
              <q.icon className="size-4 text-terra-500" />+ {q.label}
            </button>
          ))}
        </div>
      )}
      {(modal === "depense" || modal === "encaissement" || modal === "echeance") && <QuickEntryModal kind={modal} onClose={() => setModal(null)} />}
      {modal === "facture" && <ResourceFormModal resource="supplier_invoices" open onClose={() => setModal(null)} />}
      {modal === "fournisseur" && <ResourceFormModal resource="suppliers" open onClose={() => setModal(null)} />}
      {modal === "emprunt" && <ResourceFormModal resource="loans" open onClose={() => setModal(null)} />}
    </div>
  );
}

export function Topbar({ companyName, companies, email, roleLabel, companyId }: { companyName: string; companies: { id: string; name: string }[]; email: string | null; roleLabel: string; companyId: string }) {
  const [userMenu, setUserMenu] = useState(false);
  const toast = useToast();
  const router = useRouter();
  return (
    <header className="sticky top-0 z-20 border-b border-forest-100 bg-cream/90 backdrop-blur">
      <div className="flex items-center gap-3 px-4 py-3 pl-16 lg:px-8">
        <GlobalSearch />
        <div className="ml-auto flex items-center gap-2">
          <QuickAddButtons />
          <div className="relative">
            <button className="flex items-center gap-2 rounded-xl border border-forest-200 bg-white px-2.5 py-1.5 text-left" onClick={() => setUserMenu((m) => !m)}>
              <span className="grid size-7 place-items-center rounded-lg bg-forest-700 text-xs font-bold text-sand-300">{(email ?? "?").slice(0, 1).toUpperCase()}</span>
              <span className="hidden text-xs leading-tight md:block"><span className="block font-semibold text-forest-800">{companyName}</span><span className="text-muted">{roleLabel}</span></span>
              <ChevronDown className="size-4 text-forest-400" />
            </button>
            {userMenu && (
              <div className="absolute right-0 top-full z-40 mt-2 w-64 rounded-2xl border border-forest-100 bg-paper p-2 shadow-2xl" onMouseLeave={() => setUserMenu(false)}>
                <p className="px-2 pb-2 text-xs text-muted">{email}</p>
                {companies.length > 1 && (
                  <div className="border-t border-forest-100 py-1">
                    <p className="px-2 py-1 text-[10px] font-bold uppercase text-forest-400">Établissement</p>
                    {companies.map((c) => (
                      <button key={c.id} className={clsx("w-full rounded-lg px-2 py-1.5 text-left text-sm", c.id === companyId ? "bg-forest-50 font-semibold" : "hover:bg-forest-50")}
                        onClick={async () => { const r = await setActiveCompany(c.id); if (!r.ok) toast(r.error, "error"); else router.refresh(); }}>
                        {c.name}
                      </button>
                    ))}
                  </div>
                )}
                <Link href="/parametres" className="block rounded-lg px-2 py-1.5 text-sm hover:bg-forest-50">Paramètres</Link>
                <form action={signOut}><button className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm text-negative hover:bg-forest-50"><LogOut className="size-4" />Se déconnecter</button></form>
              </div>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}
