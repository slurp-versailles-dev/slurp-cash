"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import clsx from "clsx";
import { RESOURCES, type FieldDef } from "@/lib/resources";
import { saveRecord } from "@/app/(app)/actions";
import { useApp, useToast, type RefOption } from "./providers";
import { Modal } from "./modal";
import { buttonClass } from "./ui";
import { VAT_RATES } from "@/lib/finance/vat";
import { toCents, parseAmount } from "@/lib/money";

type Values = Record<string, unknown>;

function initialValues(fields: FieldDef[], record: Values | null | undefined, today: string, overrides?: Values): Values {
  const v: Values = {};
  for (const f of fields) {
    if (f.type === "amounts" && f.amounts) {
      for (const k of [f.amounts.ht, f.amounts.vat, f.amounts.ttc]) v[k] = record?.[k] ?? "";
      v.__vat_rate = record ? "" : "20";
      continue;
    }
    let val = record?.[f.name];
    if (val === undefined || val === null) val = f.default ?? (f.type === "boolean" ? false : "");
    if (!record && f.type === "date" && f.required) val = today;
    if (f.type === "month" && typeof val === "string" && val) val = val.slice(0, 7);
    if (!record && f.type === "month" && f.required && !val) val = today.slice(0, 7);
    if (!record && f.name === "year") val = Number(today.slice(0, 4));
    v[f.name] = val === null ? "" : val;
  }
  return { ...v, ...(overrides ?? {}) };
}

export function RefSelect({ field, value, onChange, options, disabled }: { field: FieldDef; value: string; onChange: (v: string) => void; options: RefOption[]; disabled?: boolean }) {
  const filtered = options.filter((o) => (!field.refDirection || !o.direction || o.direction === field.refDirection) && (!field.refFamilies || !o.family || field.refFamilies.includes(o.family)));
  const groups = new Map<string, RefOption[]>();
  for (const o of filtered) {
    const g = o.group ?? "";
    groups.set(g, [...(groups.get(g) ?? []), o]);
  }
  return (
    <select className="input" value={value ?? ""} onChange={(e) => onChange(e.target.value)} disabled={disabled} required={field.required}>
      <option value="">{field.required ? "— Choisir —" : "— Aucun —"}</option>
      {[...groups.entries()].map(([g, list]) =>
        g ? (
          <optgroup key={g} label={g}>
            {list.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </optgroup>
        ) : (
          list.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)
        ),
      )}
    </select>
  );
}

function AmountsField({ field, values, set, error }: { field: FieldDef; values: Values; set: (k: string, v: unknown) => void; error?: string }) {
  const { ht, vat, ttc } = field.amounts!;
  const rate = String(values.__vat_rate ?? "");
  const recompute = (from: "ht" | "ttc" | "rate", raw: string, r = rate) => {
    const n = parseAmount(raw);
    const rr = Number(r);
    if (from === "ht") set(ht, raw);
    if (from === "ttc") set(ttc, raw);
    if (r === "" || Number.isNaN(rr)) return;
    if (from === "ht" || (from === "rate" && values[ht] !== "")) {
      const base = from === "rate" ? parseAmount(String(values[ht])) : n;
      if (base === null) return;
      const vc = Math.round((toCents(base) * rr) / 100);
      set(vat, (vc / 100).toFixed(2));
      set(ttc, ((toCents(base) + vc) / 100).toFixed(2));
    } else if (from === "ttc" || from === "rate") {
      const base = from === "rate" ? parseAmount(String(values[ttc])) : n;
      if (base === null) return;
      const hc = Math.round((toCents(base) * 100) / (100 + rr));
      set(ht, (hc / 100).toFixed(2));
      set(vat, ((toCents(base) - hc) / 100).toFixed(2));
    }
  };
  return (
    <div className="sm:col-span-2">
      <div className="grid grid-cols-2 gap-3 rounded-2xl bg-forest-50/70 p-3 sm:grid-cols-4">
        <div>
          <label className="label">Taux de TVA</label>
          <select className="input" value={rate} onChange={(e) => { set("__vat_rate", e.target.value); recompute("rate", "", e.target.value); }}>
            <option value="">Saisie libre</option>
            {VAT_RATES.map((r) => <option key={r.rate} value={String(r.rate)}>{String(r.rate).replace(".", ",")} %</option>)}
          </select>
        </div>
        <div>
          <label className="label">Montant HT</label>
          <input className="input num" inputMode="decimal" value={String(values[ht] ?? "")} onChange={(e) => recompute("ht", e.target.value)} placeholder="0,00" />
        </div>
        <div>
          <label className="label">TVA</label>
          <input className="input num" inputMode="decimal" value={String(values[vat] ?? "")} onChange={(e) => { set(vat, e.target.value); set("__vat_rate", ""); }} placeholder="0,00" />
        </div>
        <div>
          <label className="label">Montant TTC{field.required && " *"}</label>
          <input className="input num font-semibold" inputMode="decimal" value={String(values[ttc] ?? "")} onChange={(e) => recompute("ttc", e.target.value)} placeholder="0,00" />
        </div>
      </div>
      <p className="mt-1 text-xs text-muted">Saisissez le HT ou le TTC avec un taux : le reste est calculé. HT + TVA doit toujours être égal au TTC.</p>
      {error && <p className="mt-1 text-xs font-semibold text-negative">{error}</p>}
    </div>
  );
}

export function FieldInput({ field, value, onChange, options, error }: { field: FieldDef; value: unknown; onChange: (v: unknown) => void; options?: RefOption[]; error?: string }) {
  const common = { id: `f-${field.name}`, name: field.name, required: field.required && field.type !== "boolean" };
  let input: React.ReactNode;
  switch (field.type) {
    case "textarea":
      input = <textarea {...common} className="input min-h-20" value={String(value ?? "")} onChange={(e) => onChange(e.target.value)} placeholder={field.placeholder} />;
      break;
    case "select":
      input = (
        <select {...common} className="input" value={String(value ?? "")} onChange={(e) => onChange(e.target.value)}>
          <option value="">{field.required ? "— Choisir —" : "—"}</option>
          {field.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      );
      break;
    case "boolean":
      input = (
        <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-forest-200 bg-white px-3 py-2 text-sm">
          <input type="checkbox" className="size-4 accent-forest-700" checked={Boolean(value)} onChange={(e) => onChange(e.target.checked)} />
          <span>{field.label}</span>
        </label>
      );
      break;
    case "ref":
      input = <RefSelect field={field} value={String(value ?? "")} onChange={onChange} options={options ?? []} />;
      break;
    case "date":
      input = <input {...common} type="date" className="input" value={String(value ?? "")} onChange={(e) => onChange(e.target.value)} />;
      break;
    case "month":
      input = <input {...common} type="month" className="input" value={String(value ?? "")} onChange={(e) => onChange(e.target.value)} />;
      break;
    case "money": case "number": case "percent": case "integer":
      input = <input {...common} className="input num" inputMode={field.type === "integer" ? "numeric" : "decimal"} value={String(value ?? "")} onChange={(e) => onChange(e.target.value)} placeholder={field.placeholder ?? (field.type === "money" ? "0,00 €" : "")} />;
      break;
    default:
      input = <input {...common} type={field.type === "email" ? "email" : field.type === "tel" ? "tel" : "text"} className="input" value={String(value ?? "")} onChange={(e) => onChange(e.target.value)} placeholder={field.placeholder} />;
  }
  return (
    <div className={clsx(field.wide && "sm:col-span-2")}>
      {field.type !== "boolean" && <label htmlFor={common.id} className="label">{field.label}{field.required && " *"}</label>}
      {input}
      {field.help && <p className="mt-1 text-xs text-muted">{field.help}</p>}
      {error && <p className="mt-1 text-xs font-semibold text-negative">{error}</p>}
    </div>
  );
}

export function ResourceFormModal({ resource, record, open, onClose, title, overrides, onSaved, hiddenFields }: {
  resource: string; record?: Values | null; open: boolean; onClose: () => void; title?: string; overrides?: Values; onSaved?: (id: string) => void; hiddenFields?: string[];
}) {
  const def = RESOURCES[resource];
  const { refs, today, canWrite } = useApp();
  const toast = useToast();
  const router = useRouter();
  const [values, setValues] = useState<Values>(() => initialValues(def.fields, record, today, overrides));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, start] = useTransition();
  const isGeneratedEvent = Boolean(resource === "financial_events" && record?.source_type && record.source_type !== "manuel");
  const fields = useMemo(() => def.fields.filter((f) => !hiddenFields?.includes(f.name) && !(isGeneratedEvent && ["label", "direction"].includes(f.name))), [def, hiddenFields, isGeneratedEvent]);

  const set = (k: string, v: unknown) => setValues((s) => ({ ...s, [k]: v }));
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const payload: Values = {};
    for (const [k, v] of Object.entries(values)) if (!k.startsWith("__")) payload[k] = v;
    start(async () => {
      const res = await saveRecord(resource, (record?.id as string) ?? null, payload);
      if (res.ok) {
        toast(res.message ?? "Enregistré.");
        setErrors({});
        onSaved?.(res.data!.id);
        onClose();
        router.refresh();
      } else {
        setErrors(res.fieldErrors ?? {});
        toast(res.error, "error");
      }
    });
  };
  const noun = `${def.feminine ? "une" : "un"} ${def.singular}`;
  return (
    <Modal open={open} onClose={onClose} title={title ?? (record?.id ? `Modifier ${def.singular === "facture" ? "la facture" : noun}` : `Nouveau${def.feminine ? "lle" : ""} ${def.singular}`)} size="md"
      footer={
        <>
          <button type="button" className={buttonClass("secondary")} onClick={onClose}>Annuler</button>
          <button type="submit" form={`form-${resource}`} className={buttonClass("primary")} disabled={pending || !canWrite}>{pending ? "Enregistrement…" : "Enregistrer"}</button>
        </>
      }>
      {isGeneratedEvent && (
        <p className="mb-3 rounded-xl bg-sand-100 px-3 py-2 text-xs text-forest-700">Ce mouvement est calculé automatiquement. En le modifiant, il sera verrouillé : les recalculs ne l&apos;écraseront plus.</p>
      )}
      <form id={`form-${resource}`} onSubmit={submit} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {fields.map((f) =>
          f.type === "amounts" ? (
            <AmountsField key={f.name} field={f} values={values} set={set} error={errors[f.amounts!.ttc]} />
          ) : (
            <FieldInput key={f.name} field={f} value={values[f.name]} onChange={(v) => set(f.name, v)} options={f.ref ? refs[f.ref] : undefined} error={errors[f.name]} />
          ),
        )}
      </form>
      {!canWrite && <p className="mt-3 text-xs text-negative">Votre rôle « Consultation » ne permet pas d&apos;enregistrer.</p>}
    </Modal>
  );
}
