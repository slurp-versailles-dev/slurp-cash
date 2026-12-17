import { NextResponse, type NextRequest } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { createServiceClient } from "@/lib/supabase/server";
import { readSettings } from "@/lib/settings";
import { regenerateEvents } from "@/lib/services/events";
import { refreshAlerts } from "@/lib/services/alerts";
import { archiveForecast } from "@/lib/services/snapshot";
import { pennylaneConfigured, syncPennylane } from "@/lib/integrations/pennylane";
import { isoWeekday, todayParis } from "@/lib/dates";

export const maxDuration = 300;

function authorized(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const header = req.headers.get("authorization") ?? "";
  if (!secret || secret.length < 16) return false;
  const a = Buffer.from(header), b = Buffer.from(`Bearer ${secret}`);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Tâche quotidienne (Vercel Cron) : synchronisation Pennylane, recalcul des prévisions et alertes, archive hebdomadaire. */
export async function GET(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ error: "Non autorisé" }, { status: 401 });
  const db = createServiceClient();
  const { data: companies, error } = await db.from("companies").select("id, name, settings");
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const report: Record<string, string[]> = {};
  const monday = isoWeekday(todayParis()) === 1;
  for (const c of companies ?? []) {
    const log: string[] = [];
    try {
      const { data: conn } = await db.from("integration_connections").select("auto_sync, settings").eq("company_id", c.id).eq("provider", "pennylane").maybeSingle();
      if (pennylaneConfigured() && conn?.auto_sync && (conn.settings as { linked?: boolean })?.linked) {
        const r = await syncPennylane(db, c.id, { trigger: "planifie" });
        log.push(r.errors.length ? `pennylane partiel` : "pennylane ok");
      }
      await regenerateEvents(db, c.id, readSettings(c.settings));
      await refreshAlerts(db, c.id);
      log.push("prévisions et alertes ok");
      if (monday) {
        await archiveForecast(db, c.id, null, null);
        log.push("archive hebdomadaire ok");
      }
    } catch (e) {
      log.push(`erreur : ${e instanceof Error ? e.message : String(e)}`);
    }
    report[c.id] = log;
  }
  return NextResponse.json({ ok: true, date: todayParis(), report });
}
