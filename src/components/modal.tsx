"use client";

import { useEffect } from "react";
import { X } from "lucide-react";
import clsx from "clsx";

export function Modal({ open, onClose, title, children, size = "md", footer }: { open: boolean; onClose: () => void; title: string; children: React.ReactNode; size?: "sm" | "md" | "lg" | "xl"; footer?: React.ReactNode }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-forest-900/40 backdrop-blur-[2px] sm:items-center sm:p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()} role="dialog" aria-modal="true" aria-label={title}>
      <div className={clsx("flex max-h-[92dvh] w-full flex-col rounded-t-3xl bg-paper shadow-2xl sm:rounded-3xl", size === "sm" && "sm:max-w-md", size === "md" && "sm:max-w-2xl", size === "lg" && "sm:max-w-4xl", size === "xl" && "sm:max-w-6xl")}>
        <div className="flex items-center justify-between border-b border-forest-100 px-5 py-4">
          <h2 className="font-display text-lg font-semibold text-forest-800">{title}</h2>
          <button onClick={onClose} className="rounded-full p-1.5 text-forest-500 hover:bg-forest-100" aria-label="Fermer"><X className="size-5" /></button>
        </div>
        <div className="overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-forest-100 px-5 py-3">{footer}</div>}
      </div>
    </div>
  );
}

export function ConfirmDialog({ open, onCancel, onConfirm, title, text, confirmLabel = "Confirmer", danger = true, busy }: { open: boolean; onCancel: () => void; onConfirm: () => void; title: string; text: React.ReactNode; confirmLabel?: string; danger?: boolean; busy?: boolean }) {
  return (
    <Modal open={open} onClose={onCancel} title={title} size="sm" footer={
      <>
        <button className="inline-flex items-center rounded-xl border border-forest-200 bg-white px-3.5 py-2 text-sm font-semibold text-forest-700" onClick={onCancel}>Annuler</button>
        <button disabled={busy} className={clsx("inline-flex items-center rounded-xl px-3.5 py-2 text-sm font-semibold text-white disabled:opacity-50", danger ? "bg-negative" : "bg-forest-700")} onClick={onConfirm}>{busy ? "…" : confirmLabel}</button>
      </>
    }>
      <div className="text-sm text-forest-700">{text}</div>
    </Modal>
  );
}
