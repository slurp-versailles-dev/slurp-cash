"use client";

import { useRef, useState, useTransition } from "react";
import { Camera, FileUp, Sparkles } from "lucide-react";
import { buttonClass } from "@/components/ui";
import { useApp, useToast } from "@/components/providers";
import { ResourceFormModal } from "@/components/resource-form";
import { createClient } from "@/lib/supabase/client";
import { analyzeInvoiceFile, attachInvoiceFile, type UploadResult } from "./invoice-actions";

/** Dépôt d'un PDF ou d'une photo → pré-saisie à vérifier → enregistrement. */
export function InvoiceUpload({ extractionEnabled }: { extractionEnabled: boolean }) {
  const { canWrite, companyId } = useApp();
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const [pending, start] = useTransition();
  const [result, setResult] = useState<UploadResult | null>(null);
  if (!canWrite) return null;
  const onFile = (file: File | undefined) => {
    if (!file) return;
    const types: Record<string, string> = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/heic": "heic" };
    const ext = types[file.type];
    if (!ext) return toast("Format accepté : PDF, JPG, PNG, WEBP ou HEIC.", "error");
    if (file.size > 10 * 1024 * 1024) return toast("Fichier trop volumineux (10 Mo maximum).", "error");
    start(async () => {
      // Dépôt direct dans le stockage privé (dossier de l'établissement, protégé par les règles d'accès).
      const path = `${companyId}/${new Date().toISOString().slice(0, 7)}/${crypto.randomUUID()}.${ext}`;
      const { error } = await createClient().storage.from("cash-invoices").upload(path, file, { contentType: file.type, upsert: false });
      if (error) return toast(`Dépôt impossible : ${error.message}`, "error");
      const res = await analyzeInvoiceFile(path);
      if (!res.ok) return toast(res.error ?? "Analyse impossible.", "error");
      if (res.extractionNote) toast(res.extractionNote);
      setResult({ ...res, path });
    });
  };
  return (
    <div className="card p-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="font-semibold text-forest-800">Déposer une facture (PDF ou photo)</p>
          <p className="text-sm text-muted">
            {extractionEnabled ? <><Sparkles className="mr-1 inline size-4 text-terra-500" />Les informations sont lues automatiquement puis présentées pour vérification.</> : "La pièce est conservée ; vous saisissez les montants dans le formulaire (lecture automatique non configurée)."}
          </p>
        </div>
        <div className="flex gap-2">
          <button className={buttonClass("primary", "sm")} disabled={pending} onClick={() => input.current?.click()}><FileUp className="size-4" />{pending ? "Lecture en cours…" : "Choisir un fichier"}</button>
          <button className={buttonClass("secondary", "sm")} disabled={pending} onClick={() => camera.current?.click()}><Camera className="size-4" />Photo</button>
        </div>
        <input ref={input} type="file" className="hidden" accept="application/pdf,image/jpeg,image/png,image/webp,image/heic" onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = ""; }} />
        <input ref={camera} type="file" className="hidden" accept="image/*" capture="environment" onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = ""; }} />
      </div>
      {result?.ok && (
        <ResourceFormModal key={result.path} resource="supplier_invoices" open record={null} title="Vérifier la facture" overrides={result.draft}
          onClose={() => setResult(null)}
          onSaved={async (id) => {
            const res = await attachInvoiceFile(id, result.path!, result.extracted ?? null);
            if (!res.ok) toast(`Facture enregistrée, mais pièce non rattachée : ${res.error}`, "error");
          }} />
      )}
      {result?.extracted?.warnings?.length ? (
        <ul className="mt-3 list-disc pl-5 text-xs text-warning">{result.extracted.warnings.map((w) => <li key={w}>{w}</li>)}</ul>
      ) : null}
    </div>
  );
}
