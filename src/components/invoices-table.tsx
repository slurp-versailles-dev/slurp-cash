"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CreditCard, Paperclip } from "lucide-react";
import { DataTable, type Column } from "./data-table";
import { Modal } from "./modal";
import { buttonClass, Money } from "./ui";
import { useApp, useToast } from "./providers";
import { recordInvoicePayment } from "@/app/(app)/actions";
import { getInvoiceFileUrl } from "@/app/(app)/factures/invoice-actions";
import { PAYMENT_METHODS } from "@/lib/resources";
import { parseAmount, toCents, toEuros } from "@/lib/money";

type Row = Record<string, unknown> & { id: string };

const STATUS_OPTIONS = [
  { value: "brouillon", label: "À vérifier" },
  { value: "a_payer", label: "À payer" },
  { value: "partiellement_payee", label: "Partiellement payée" },
  { value: "payee", label: "Payée" },
  { value: "annulee", label: "Annulée" },
];

export function InvoicesTable({ rows, title, createOverrides, showSupplier = true }: { rows: Row[]; title?: string; createOverrides?: Record<string, unknown>; showSupplier?: boolean }) {
  const { canWrite, today } = useApp();
  const toast = useToast();
  const [paying, setPaying] = useState<Row | null>(null);
  const [, start] = useTransition();
  const enriched = rows.map((r) => {
    const remaining = toEuros(toCents(Number(r.amount_ttc)) - toCents(Number(r.paid_amount ?? 0)));
    const open = ["a_payer", "partiellement_payee", "brouillon"].includes(String(r.status));
    return { ...r, remaining: r.is_credit_note ? 0 : remaining, kind: r.is_credit_note ? "avoir" : "facture", late: open && !r.is_credit_note && String(r.expected_payment_date) < today ? "oui" : "non" };
  });
  const columns: Column[] = [
    ...(showSupplier ? [{ key: "supplier.name", label: "Fournisseur" } as Column] : []),
    { key: "invoice_number", label: "N°", hideOnMobile: true },
    { key: "invoice_date", label: "Date", format: "date" },
    { key: "expected_payment_date", label: "Paiement prévu", format: "date" },
    { key: "amount_ht", label: "HT", format: "money", align: "right", hideOnMobile: true },
    { key: "amount_ttc", label: "TTC", format: "money", align: "right" },
    { key: "remaining", label: "Reste à payer", format: "money", align: "right" },
    { key: "kind", label: "Type", format: "badge", badges: { facture: { label: "Facture" }, avoir: { label: "Avoir", tone: "info" } }, hideOnMobile: true },
    { key: "status", label: "Statut", format: "status" },
  ];
  const openFile = (id: string) =>
    start(async () => {
      const res = await getInvoiceFileUrl(id);
      if (res.ok && res.url) window.open(res.url, "_blank", "noopener");
      else toast(res.error ?? "Pièce indisponible.", "error");
    });
  return (
    <>
      <DataTable resource="supplier_invoices" rows={enriched} title={title} columns={columns} createLabel="Nouvelle facture" exportName="factures-fournisseurs"
        createOverrides={createOverrides}
        filters={[
          { key: "status", label: "Statut", options: STATUS_OPTIONS },
          { key: "late", label: "En retard", options: [{ value: "oui", label: "En retard" }, { value: "non", label: "À l'heure" }] },
          { key: "kind", label: "Type", options: [{ value: "facture", label: "Factures" }, { value: "avoir", label: "Avoirs" }] },
        ]}
        searchKeys={["supplier.name", "invoice_number", "notes", "category.name"]}
        emptyText="Aucune facture. Ajoutez-en une, importez un fichier CSV/Excel ou déposez un PDF ou une photo."
        extraActions={(row) => (
          <>
            {Boolean(row.file_path) && <button className={buttonClass("ghost", "sm")} onClick={() => openFile(row.id)} aria-label="Voir la pièce" title="Voir la pièce"><Paperclip className="size-4" /></button>}
            {canWrite && !row.is_credit_note && ["a_payer", "partiellement_payee"].includes(String(row.status)) && (
              <button className={buttonClass("ghost", "sm")} onClick={() => setPaying(row)} title="Enregistrer un paiement"><CreditCard className="size-4" />Payer</button>
            )}
          </>
        )} />
      {paying && <PaymentModal key={paying.id} invoice={paying} onClose={() => setPaying(null)} />}
    </>
  );
}

function PaymentModal({ invoice, onClose }: { invoice: Row; onClose: () => void }) {
  const { today } = useApp();
  const toast = useToast();
  const router = useRouter();
  const remaining = toEuros(toCents(Number(invoice.amount_ttc)) - toCents(Number(invoice.paid_amount ?? 0)));
  const [date, setDate] = useState(today);
  const [amount, setAmount] = useState(String(remaining).replace(".", ","));
  const [method, setMethod] = useState("virement");
  const [notes, setNotes] = useState("");
  const [pending, start] = useTransition();
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const value = parseAmount(amount);
    if (value === null || value <= 0) return toast("Montant invalide.", "error");
    if (toCents(value) > toCents(remaining)) return toast("Le paiement dépasse le reste à payer.", "error");
    start(async () => {
      const res = await recordInvoicePayment(invoice.id, { payment_date: date, amount: value, method, notes });
      if (res.ok) {
        toast(res.message ?? "Paiement enregistré.");
        onClose();
        router.refresh();
      } else toast(res.error, "error");
    });
  };
  return (
    <Modal open onClose={onClose} title="Enregistrer un paiement" size="sm"
      footer={<><button className={buttonClass("secondary")} onClick={onClose}>Annuler</button><button type="submit" form="pay-form" className={buttonClass("primary")} disabled={pending}>{pending ? "Enregistrement…" : "Confirmer le paiement"}</button></>}>
      <form id="pay-form" onSubmit={submit} className="space-y-3">
        <p className="text-sm text-muted">Reste à payer : <Money value={remaining} className="font-semibold text-ink" /></p>
        <label className="block"><span className="label">Date du paiement</span><input type="date" className="input" value={date} max={today} onChange={(e) => setDate(e.target.value)} required /></label>
        <label className="block"><span className="label">Montant TTC payé</span><input className="input" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} required /></label>
        <label className="block"><span className="label">Mode de paiement</span>
          <select className="input" value={method} onChange={(e) => setMethod(e.target.value)}>{PAYMENT_METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}</select>
        </label>
        <label className="block"><span className="label">Note</span><input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
        <p className="text-xs text-muted">L&apos;application n&apos;effectue aucun paiement : vous confirmez ici un règlement déjà fait. Pour le relier au relevé bancaire, utilisez le rapprochement.</p>
      </form>
    </Modal>
  );
}
