"use client";
import { Printer } from "lucide-react";
import { buttonClass } from "./ui";

/** Impression / export PDF de la page via la boîte de dialogue du navigateur. */
export function PrintButton({ label = "Imprimer / PDF" }: { label?: string }) {
  return <button className={buttonClass("secondary")} onClick={() => window.print()}><Printer className="size-4" />{label}</button>;
}
