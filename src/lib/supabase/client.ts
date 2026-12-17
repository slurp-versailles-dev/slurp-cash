"use client";
import { createBrowserClient } from "@supabase/ssr";
import { DB_SCHEMA, publicEnv } from "../env";

export function createClient() {
  return createBrowserClient(publicEnv.supabaseUrl, publicEnv.supabaseKey, { db: { schema: DB_SCHEMA } });
}
