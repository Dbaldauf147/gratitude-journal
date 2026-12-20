// GET /api/quote/calendar — every quote in the quote calendar, keyed by the
// day of the year it lands on, for the Quotes tab.
//
// /api/quote/today matches the feed on month and day only, ignoring the year,
// so that is how this route reports them too: "MM-DD", not a full date. A quote
// filed on 2025-03-04 shows on every March 4th.
//
// Unlike /api/quote/today this hands back the whole collection at once, so it
// wants a session.
import { NextResponse } from "next/server";
import { parseICS } from "@/lib/ics";
import { createServerSupabase } from "@/lib/supabase-server";

export const dynamic = "force-dynamic";

export interface CalendarQuote {
  /** MM-DD — the day of the year the quote is served on. */
  day: string;
  quote: string;
  author: string;
}

export async function GET() {
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const url = process.env.QUOTES_ICAL_URL;
  if (!url) {
    return NextResponse.json({ error: "QUOTES_ICAL_URL not set" }, { status: 500 });
  }

  const res = await fetch(url, { next: { revalidate: 3600 } });
  if (!res.ok) {
    return NextResponse.json({ error: "Failed to fetch calendar" }, { status: 502 });
  }

  // Kept in feed order: when two quotes share a day, /api/quote/today serves
  // the first one, and the tab needs to know which that is.
  const quotes: CalendarQuote[] = [];
  for (const e of parseICS(await res.text())) {
    if (!e.dtstart || e.dtstart.length < 8 || !e.summary) continue;
    const mm = e.dtstart.slice(4, 6);
    const dd = e.dtstart.slice(6, 8);
    if (!/^\d{2}$/.test(mm) || !/^\d{2}$/.test(dd)) continue;
    quotes.push({ day: `${mm}-${dd}`, quote: e.summary, author: e.description || "" });
  }

  return NextResponse.json({ quotes });
}
