"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { quickEntry } from "@/app/(app)/actions";
import { useApp, useToast } from "./providers";
import { Modal } from "./modal";
import { RefSelect } from "./resource-form";
import { buttonClass } from "./ui";
import { parseAmount } from "@/lib/money";

const TITLES = { depense: "Nouvelle dépense", encaissement: "Nouvel encaissement", echeance: "Nouvelle échéance" } as const;

/** Saisie express : montant, date, catégorie, libellé — pensée pour moins de 20 secondes. */
export function QuickEntryModal({ kind, onClose }: { kind: "depense" | "encaissement" | "echeance"; onClose: () => void }) {
  const { refs, today } = useApp();
  const toast = useToast();
  const router = useRouter();
  const [amount, setAmount] = useState("");
  const [label, setLabel] = useState("");
  const [date, setDate] = useState(today);
  const [category, setCategory] = useState("");
  const [supplier, setSupplier] = useState("");
  const [settled, setSettled] = useState(kind === "depense");
  const [estimate, setEstimate] = useState(false);
  const [pending, start] = useTransition();
  const direction = kind === "encaissement" ? "in" : "out";

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const n = parseAmount(amount);
    if (!n || n <= 0) return toast("Saisissez un montant positif.", "error");
    start(async () => {
      const res = await quickEntry({ kind, label: label || (refs.categories.find((c) => c.id === category)?.label ?? TITLES[kind]), amount: n, date, category_id: category || null, supplier_id: supplier || null, already_settled: kind !== "echeance" && settled, reliability: estimate ? "estime" : "confirme" });
      if (res.ok) { toast(res.message ?? "Enregistré."); onClose(); router.refresh(); } else toast(res.error, "error");
    });
  };

  return (
    <Modal open onClose={onClose} title={TITLES[kind]} size="sm" footer={
      <>
        <button className={buttonClass("secondary")} onClick={onClose}>Annuler</button>
        <button form="quick-entry" type="submit" className={buttonClass(direction === "in" ? "primary" : "terra")} disabled={pending}>{pending ? "…" : "Enregistrer"}</button>
      </>
    }>
      <form id="quick-entry" onSubmit={submit} className="space-y-3">
        <div>
          <label className="label">Montant TTC *</label>
          <input autoFocus className="input num text-2xl font-semibold" inputMode="decimal" placeholder="0,00 €" value={amount} onChange={(e) => setAmount(e.target.value)} required />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div><label className="label">Date</label><input type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} required /></div>
          <div><label className="label">Catégorie</label><RefSelect field={{ name: "category_id", label: "Catégorie", type: "ref", refDirection: direction }} value={category} onChange={setCategory} options={refs.categories} /></div>
        </div>
        <div><label className="label">Libellé</label><input className="input" placeholder={kind === "depense" ? "ex. Marché de Versailles" : kind === "encaissement" ? "ex. Privatisation samedi" : "ex. Réparation machine à café"} value={label} onChange={(e) => setLabel(e.target.value)} /></div>
        {direction === "out" && <div><label className="label">Fournisseur</label><RefSelect field={{ name: "supplier_id", label: "Fournisseur", type: "ref" }} value={supplier} onChange={setSupplier} options={refs.suppliers} /></div>}
        {kind !== "echeance" ? (
          <div className="grid grid-cols-2 gap-2 text-sm">
            <button type="button" onClick={() => setSettled(true)} className={`rounded-xl border px-3 py-2 font-semibold ${settled ? "border-forest-700 bg-forest-700 text-cream" : "border-forest-200 bg-white"}`}>{direction === "in" ? "Déjà encaissé" : "Déjà payée"}</button>
            <button type="button" onClick={() => setSettled(false)} className={`rounded-xl border px-3 py-2 font-semibold ${!settled ? "border-forest-700 bg-forest-700 text-cream" : "border-forest-200 bg-white"}`}>{direction === "in" ? "À encaisser" : "À payer"}</button>
          </div>
        ) : (
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-forest-700" checked={estimate} onChange={(e) => setEstimate(e.target.checked)} />Montant estimé (non confirmé)</label>
        )}
        <p className="text-xs text-muted">
          {settled && kind !== "echeance"
            ? "Enregistré dans l'historique. Le solde bancaire reste celui de la banque : rien n'est compté deux fois."
            : "Ajouté aux prévisions de trésorerie à la date indiquée."}
        </p>
      </form>
    </Modal>
  );
}
