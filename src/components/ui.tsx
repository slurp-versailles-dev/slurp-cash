import clsx from "clsx";
import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import { formatEUR } from "@/lib/money";

export function PageHeader({ title, subtitle, actions, icon: Icon }: { title: string; subtitle?: React.ReactNode; actions?: React.ReactNode; icon?: LucideIcon }) {
  return (
    <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="flex items-start gap-3">
        {Icon && (
          <span className="mt-1 hidden rounded-2xl bg-forest-700 p-2.5 text-sand-300 sm:inline-flex">
            <Icon className="size-5" />
          </span>
        )}
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-forest-800 sm:text-3xl">{title}</h1>
          {subtitle && <p className="mt-1 text-sm text-muted">{subtitle}</p>}
        </div>
      </div>
      {actions && <div className="no-print flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Card({ title, subtitle, actions, children, className, bodyClassName }: { title?: React.ReactNode; subtitle?: React.ReactNode; actions?: React.ReactNode; children: React.ReactNode; className?: string; bodyClassName?: string }) {
  return (
    <section className={clsx("card", className)}>
      {(title || actions) && (
        <div className="flex items-start justify-between gap-3 border-b border-forest-100 px-5 py-4">
          <div>
            {title && <h2 className="text-sm font-bold uppercase tracking-wide text-forest-700">{title}</h2>}
            {subtitle && <p className="mt-0.5 text-xs text-muted">{subtitle}</p>}
          </div>
          {actions && <div className="no-print flex shrink-0 items-center gap-2">{actions}</div>}
        </div>
      )}
      <div className={clsx("p-5", bodyClassName)}>{children}</div>
    </section>
  );
}

type Tone = "neutral" | "positive" | "negative" | "warning" | "info" | "terra" | "sage";
const toneClass: Record<Tone, string> = {
  neutral: "bg-forest-50 text-forest-700 ring-forest-200",
  positive: "bg-[#eef4ea] text-positive ring-[#cfe0c5]",
  negative: "bg-[#f8eceb] text-negative ring-[#ecc9c7]",
  warning: "bg-[#fbf3e1] text-[#8a6212] ring-[#efdcab]",
  info: "bg-sand-100 text-forest-700 ring-sand-300",
  terra: "bg-terra-50 text-terra-700 ring-terra-100",
  sage: "bg-sage-100 text-sage-600 ring-sage-200",
};

export function Badge({ children, tone = "neutral", className }: { children: React.ReactNode; tone?: Tone; className?: string }) {
  return <span className={clsx("inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset", toneClass[tone], className)}>{children}</span>;
}

export function Money({ value, className, round, sign, colored }: { value: number | null | undefined; className?: string; round?: boolean; sign?: boolean; colored?: boolean }) {
  return (
    <span className={clsx("num whitespace-nowrap", colored && value !== null && value !== undefined && (value < 0 ? "text-negative" : value > 0 ? "text-positive" : ""), className)}>
      {formatEUR(value, { round, sign })}
    </span>
  );
}

export function Kpi({ label, value, hint, tone = "neutral", icon: Icon, href, round = true, children, text }: { label: string; value: number | null; text?: string; hint?: React.ReactNode; tone?: "neutral" | "positive" | "negative" | "warning" | "dark"; icon?: LucideIcon; href?: string; round?: boolean; children?: React.ReactNode }) {
  const body = (
    <div className={clsx("card h-full p-4 transition", href && "hover:-translate-y-0.5 hover:shadow-lg", tone === "dark" && "!border-forest-700 !bg-forest-700 text-cream")}>
      <div className="flex items-center justify-between">
        <p className={clsx("text-[11px] font-semibold uppercase tracking-wider", tone === "dark" ? "text-sand-300" : "text-forest-500")}>{label}</p>
        {Icon && <Icon className={clsx("size-4", tone === "dark" ? "text-sand-300" : "text-sage-500")} />}
      </div>
      <p className={clsx("num mt-2 font-display text-2xl font-semibold tracking-tight",
        tone === "negative" && "text-negative", tone === "positive" && "text-positive", tone === "warning" && "text-[#8a6212]", tone === "neutral" && "text-forest-800")}>
        {text ?? formatEUR(value, { round })}
      </p>
      {hint && <p className={clsx("mt-1 text-xs", tone === "dark" ? "text-sand-200" : "text-muted")}>{hint}</p>}
      {children}
    </div>
  );
  return href ? <Link href={href}>{body}</Link> : body;
}

export function EmptyState({ icon: Icon, title, text, action }: { icon?: LucideIcon; title: string; text?: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-forest-200 bg-forest-50/40 px-6 py-10 text-center">
      {Icon && <Icon className="mb-3 size-8 text-sage-500" />}
      <p className="font-semibold text-forest-700">{title}</p>
      {text && <p className="mt-1 max-w-md text-sm text-muted">{text}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function LinkButton({ href, children, variant = "secondary", className }: { href: string; children: React.ReactNode; variant?: "primary" | "secondary" | "ghost"; className?: string }) {
  return <Link href={href} className={clsx(buttonClass(variant), className)}>{children}</Link>;
}

export function buttonClass(variant: "primary" | "secondary" | "ghost" | "danger" | "terra" = "secondary", size: "sm" | "md" = "md") {
  return clsx(
    "inline-flex items-center justify-center gap-1.5 rounded-xl font-semibold transition disabled:cursor-not-allowed disabled:opacity-50",
    size === "sm" ? "px-2.5 py-1.5 text-xs" : "px-3.5 py-2 text-sm",
    variant === "primary" && "bg-forest-700 text-cream shadow-sm hover:bg-forest-800",
    variant === "terra" && "bg-terra-500 text-white shadow-sm hover:bg-terra-600",
    variant === "secondary" && "border border-forest-200 bg-white text-forest-700 hover:border-forest-300 hover:bg-forest-50",
    variant === "ghost" && "text-forest-700 hover:bg-forest-100",
    variant === "danger" && "bg-negative text-white hover:opacity-90",
  );
}

export function Tabs({ items, current }: { items: { href: string; label: string; key: string }[]; current: string }) {
  return (
    <nav className="no-print mb-5 flex gap-1 overflow-x-auto rounded-2xl bg-forest-100/60 p-1">
      {items.map((t) => (
        <Link key={t.key} href={t.href} className={clsx("whitespace-nowrap rounded-xl px-3.5 py-1.5 text-sm font-semibold transition", t.key === current ? "bg-paper text-forest-800 shadow-sm" : "text-forest-500 hover:text-forest-800")}>
          {t.label}
        </Link>
      ))}
    </nav>
  );
}

export function DataNotice({ children, tone = "info" }: { children: React.ReactNode; tone?: "info" | "warning" }) {
  return <div className={clsx("mb-4 rounded-2xl px-4 py-3 text-sm", tone === "info" ? "bg-sand-100 text-forest-700" : "bg-[#fbf3e1] text-[#7a5410]")}>{children}</div>;
}
