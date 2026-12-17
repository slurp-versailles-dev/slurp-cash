"use client";
import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { RefreshCw } from "lucide-react";
import { recomputeNow } from "@/app/(app)/actions";
import { useApp, useToast } from "./providers";
import { buttonClass } from "./ui";

export function RecomputeButton() {
  const { canWrite } = useApp();
  const toast = useToast();
  const router = useRouter();
  const [pending, start] = useTransition();
  if (!canWrite) return null;
  return (
    <button className={buttonClass("secondary")} disabled={pending} onClick={() => start(async () => { const r = await recomputeNow(); if (r.ok) { toast(r.message ?? "Recalculé."); router.refresh(); } else toast(r.error, "error"); })}>
      <RefreshCw className={`size-4 ${pending ? "animate-spin" : ""}`} />Recalculer
    </button>
  );
}
