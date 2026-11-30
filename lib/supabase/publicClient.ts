import "server-only";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./types";

/**
 * Anon-key client for PUBLIC pages only — no cookies, no session. Public
 * pages never need a visitor's auth session (RLS for public reads runs as
 * the anon role), and `cookies()` usage (as in server.ts) would force every
 * page that calls it to render dynamically, which also breaks static export.
 * Admin code must keep using lib/supabase/server.ts, not this file.
 */
export function createPublicClient() {
  return createSupabaseClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
  );
}
