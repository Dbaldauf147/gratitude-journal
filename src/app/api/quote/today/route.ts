import { parseICS } from "@/lib/ics";
import { createServerSupabase } from "@/lib/supabase-server";

// Reads the caller's quote edits, so it can't be cached per route. The feed
// fetch below still is.
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  // `?date=YYYY-MM-DD` looks up another day — the journal's day view uses it
  // to show a past day's quote. Without it, today.
  const date = (new URL(req.url).searchParams.get("date") || "").trim();
  const today = new Date();
  const [mm, dd] = /^\d{4}-\d{2}-\d{2}$/.test(date)
    ? [date.slice(5, 7), date.slice(8, 10)]
    : [String(today.getMonth() + 1).padStart(2, "0"), String(today.getDate()).padStart(2, "0")];

  // The user's own wording for this day, set from the Quotes tab, wins over
  // the feed. Anything going wrong here — signed out, the quote_edits table
  // not created yet — just means no edit.
  try {
    const supabase = await createServerSupabase();
    const { data: { user } } = await supabase.auth.getUser();
    if (user) {
      const { data } = await supabase
        .from("quote_edits")
        .select("quote, author")
        .eq("day", `${mm}-${dd}`)
        .maybeSingle();
      if (data?.quote) return Response.json({ quote: data.quote, author: data.author || "", edited: true });
    }
  } catch {
    /* fall through to the feed */
  }

  const url = process.env.QUOTES_ICAL_URL;
  if (!url) {
    return Response.json({ error: "QUOTES_ICAL_URL not set" }, { status: 500 });
  }

  const res = await fetch(url, { next: { revalidate: 3600 } });
  if (!res.ok) {
    return Response.json({ error: "Failed to fetch calendar" }, { status: 502 });
  }

  const events = parseICS(await res.text());

  const match = events.find((e) => {
    if (!e.dtstart || e.dtstart.length < 8) return false;
    return e.dtstart.slice(4, 6) === mm && e.dtstart.slice(6, 8) === dd;
  });

  if (!match) return Response.json({ quote: null, author: null });

  return Response.json({
    quote: match.summary || "",
    author: match.description || "",
  });
}
