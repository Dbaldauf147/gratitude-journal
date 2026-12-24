// GET /api/year-review?year=YYYY — a year of the journal in numbers, for Prep
// Day's Year in Review page (see src/lib/yearReview.ts).
//
// Server-to-server like /api/gratitude-today, with the same GRATITUDE_EXPORT_KEY
// — but sent in the x-export-key header, so it stays out of request logs. The
// service-role client bypasses row-level security and more than one person
// journals here, so every read is pinned to the owner's account: if that account
// can't be found the request fails rather than counting everybody.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { MEDIA_BUCKET } from "@/lib/dailyMedia";
import { JOKES_OWNER_EMAIL as OWNER_EMAIL } from "@/lib/roles";
import { gratitudeYear, type EntryRow, type MeditationRow } from "@/lib/yearReview";

export const dynamic = "force-dynamic";

const PAGE = 1000; // Supabase returns at most this many rows per request

function sameKey(got: string | null, expected: string) {
  const a = Buffer.from((got || "").trim());
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function ownerId(admin: SupabaseClient): Promise<string> {
  const pinned = (process.env.GRATITUDE_USER_ID || "").trim();
  if (pinned) return pinned;
  for (let page = 1; page <= 20; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw error;
    const owner = data.users.find((u) => (u.email || "").toLowerCase() === OWNER_EMAIL);
    if (owner) return owner.id;
    if (data.users.length < 200) break;
  }
  throw new Error("The owner's account was not found");
}

async function readAll<T>(admin: SupabaseClient, table: string, columns: string, when: string, userId: string, lo: string, hi: string): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await admin
      .from(table).select(columns).eq("user_id", userId).gte(when, lo).lt(when, hi)
      .order(when).order("id").range(from, from + PAGE - 1);
    if (error) throw error;
    out.push(...((data || []) as T[]));
    if (!data || data.length < PAGE) return out;
  }
}

export async function GET(req: NextRequest) {
  const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

  const expected = (process.env.GRATITUDE_EXPORT_KEY || "").trim();
  if (!expected) return reply({ error: "No GRATITUDE_EXPORT_KEY configured" }, 503);
  if (!sameKey(req.headers.get("x-export-key"), expected)) return reply({ error: "Unauthorized" }, 401);

  const year = Number(req.nextUrl.searchParams.get("year"));
  if (!Number.isInteger(year) || year < 2000 || year > 2100) return reply({ error: "year (YYYY) is required" }, 400);

  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!serviceKey || !url) return reply({ error: "SUPABASE_SERVICE_ROLE_KEY not configured" }, 503);

  try {
    const admin = createClient(url, serviceKey, { auth: { persistSession: false } });
    const id = await ownerId(admin);
    // A day either side: timestamps are UTC, and the year is trimmed by Eastern day.
    const lo = `${year - 1}-12-31T00:00:00Z`;
    const hi = `${year + 1}-01-02T00:00:00Z`;
    const [entries, meditations, folders] = await Promise.all([
      readAll<EntryRow>(admin, "gratitude_entries", "id, grateful_1, grateful_2, grateful_3, created_at", "created_at", id, lo, hi),
      readAll<MeditationRow>(admin, "meditation_completions", "id, length_minutes, completed_at", "completed_at", id, lo, hi).catch(() => null),
      // Each day with photos or videos is a folder named for the day.
      admin.storage.from(MEDIA_BUCKET).list(id, { limit: PAGE, search: `${year}-` }),
    ]);
    return reply({
      year,
      ...gratitudeYear({ entries, meditations, mediaDays: folders.error ? null : (folders.data || []).map((f) => f.name), year }),
    });
  } catch (err) {
    console.error("year-review failed:", err);
    return reply({ error: "Could not read the journal" }, 500);
  }
}
