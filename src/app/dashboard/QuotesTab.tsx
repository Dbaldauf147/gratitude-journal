"use client";

import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { createClient } from "@/lib/supabase";

// The quote calendar, laid out: which quote lands on which day of the year,
// and which days have none.
//
// The feed is keyed on month and day only (see /api/quote/today), so a quote
// repeats every year on the same date. A day with no quote isn't blank on the
// journal — it falls back to the built-in pool (popularQuotes.ts) — but it is a
// gap in the calendar, which is what this tab exists to show.

interface CalendarQuote {
  day: string; // MM-DD
  quote: string;
  author: string;
}

interface QuoteRow {
  text: string;
  approved: boolean;
  dismissed: boolean;
}

type Verdict = "kept" | "removed" | null;
type View = "calendar" | "list";

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
const pad = (n: number) => String(n).padStart(2, "0");
const mmdd = (month: number, day: number) => `${pad(month + 1)}-${pad(day)}`;
const daysIn = (year: number, month: number) => new Date(year, month + 1, 0).getDate();

function todayParts() {
  const d = new Date();
  return { year: d.getFullYear(), month: d.getMonth(), day: d.getDate() };
}

export default function QuotesTab() {
  const supabase = useMemo(() => createClient(), []);
  const today = useMemo(todayParts, []);
  const todayKey = mmdd(today.month, today.day);

  const [quotes, setQuotes] = useState<CalendarQuote[] | null>(null);
  const [error, setError] = useState("");
  const [verdicts, setVerdicts] = useState<Map<string, Verdict>>(new Map());
  const [view, setView] = useState<View>("calendar");
  const [shown, setShown] = useState({ year: today.year, month: today.month });
  const [selected, setSelected] = useState<string>(todayKey);
  const [search, setSearch] = useState("");

  useEffect(() => {
    let live = true;
    fetch("/api/quote/calendar")
      .then(async (r) => {
        const d = await r.json().catch(() => null);
        if (!live) return;
        if (!r.ok) setError(d?.error ? `Couldn't load the quote calendar: ${d.error}` : "Couldn't load the quote calendar.");
        else setQuotes(d?.quotes || []);
      })
      .catch(() => live && setError("Couldn't load the quote calendar. Check your connection and try again."));
    return () => { live = false; };
  }, []);

  // What the user has done with each quote on the journal: kept or removed.
  // A removed calendar quote means that day now draws from the pool instead.
  useEffect(() => {
    let live = true;
    supabase
      .from("quotes")
      .select("text, approved, dismissed")
      .then(({ data }) => {
        if (!live || !data) return;
        const m = new Map<string, Verdict>();
        for (const q of data as QuoteRow[]) {
          // Removal wins: a quote removed on any showing is out of rotation.
          if (q.dismissed) m.set(q.text, "removed");
          else if (q.approved && m.get(q.text) !== "removed") m.set(q.text, "kept");
        }
        setVerdicts(m);
      });
    return () => { live = false; };
  }, [supabase]);

  const byDay = useMemo(() => {
    const m = new Map<string, CalendarQuote[]>();
    for (const q of quotes || []) {
      const list = m.get(q.day);
      if (list) list.push(q);
      else m.set(q.day, [q]);
    }
    return m;
  }, [quotes]);

  // Every day of the shown year with no quote. Feb 29 only counts in a leap year.
  const emptyByMonth = useMemo(() => {
    const out: number[][] = [];
    for (let month = 0; month < 12; month++) {
      const empty: number[] = [];
      for (let day = 1; day <= daysIn(shown.year, month); day++) {
        if (!byDay.has(mmdd(month, day))) empty.push(day);
      }
      out.push(empty);
    }
    return out;
  }, [byDay, shown.year]);

  const daysInYear = useMemo(
    () => MONTHS.reduce((n, _, m) => n + daysIn(shown.year, m), 0),
    [shown.year]
  );
  const emptyCount = emptyByMonth.reduce((n, e) => n + e.length, 0);
  const doubledDays = useMemo(
    () => Array.from(byDay.entries()).filter(([, l]) => l.length > 1).map(([d]) => d).sort(),
    [byDay]
  );

  function selectDay(key: string) {
    setSelected(key);
    const month = Number(key.slice(0, 2)) - 1;
    if (month !== shown.month) setShown((s) => ({ ...s, month }));
  }

  function stepMonth(delta: number) {
    setShown((s) => {
      const d = new Date(s.year, s.month + delta, 1);
      return { year: d.getFullYear(), month: d.getMonth() };
    });
  }

  const label = (key: string, year = shown.year) =>
    new Date(year, Number(key.slice(0, 2)) - 1, Number(key.slice(3, 5))).toLocaleDateString("en-US", {
      weekday: "long",
      month: "long",
      day: "numeric",
    });

  if (error) {
    return (
      <section className="bg-[var(--surface)] rounded-2xl p-6 border border-[var(--border)] text-sm text-[var(--text-muted)]">
        {error}
      </section>
    );
  }

  if (!quotes) {
    return <p className="text-sm text-[var(--text-muted)] text-center py-12">Loading quotes…</p>;
  }

  const selectedQuotes = byDay.get(selected) || [];

  return (
    <div className="space-y-8">
      {/* Coverage at a glance */}
      <section className="grid grid-cols-3 gap-3">
        <Stat label="Quotes" value={quotes.length} />
        <Stat label="Days covered" value={daysInYear - emptyCount} sub={`of ${daysInYear}`} />
        <Stat label="Empty days" value={emptyCount} tone={emptyCount > 0 ? "rose" : undefined} />
      </section>

      <div className="flex gap-1 p-1 bg-[var(--surface)] rounded-full border border-[var(--border)] w-fit mx-auto">
        {(["calendar", "list"] as View[]).map((v) => (
          <button
            key={v}
            onClick={() => setView(v)}
            className={`px-4 py-1.5 rounded-full text-xs capitalize transition-colors ${
              view === v ? "bg-[var(--accent)] text-white" : "text-[var(--text-muted)] hover:text-[var(--text)]"
            }`}
          >
            {v}
          </button>
        ))}
      </div>

      {view === "calendar" ? (
        <>
          {/* Month view */}
          <section className="bg-[var(--surface)] rounded-2xl p-5 sm:p-6 border border-[var(--border)]">
            <div className="flex items-center justify-between mb-4">
              <button
                onClick={() => stepMonth(-1)}
                aria-label="Previous month"
                className="tap-scale w-9 h-9 rounded-full border border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--text)]"
              >
                ‹
              </button>
              <h2 className="text-lg text-[var(--text)]">
                {MONTHS[shown.month]} {shown.year}
              </h2>
              <button
                onClick={() => stepMonth(1)}
                aria-label="Next month"
                className="tap-scale w-9 h-9 rounded-full border border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--text)]"
              >
                ›
              </button>
            </div>

            <div className="grid grid-cols-7 gap-1.5 text-center">
              {["S", "M", "T", "W", "T", "F", "S"].map((d, i) => (
                <div key={i} className="text-[10px] text-[var(--text-muted)] py-1">{d}</div>
              ))}
              {Array.from({ length: new Date(shown.year, shown.month, 1).getDay() }, (_, i) => (
                <div key={`blank-${i}`} />
              ))}
              {Array.from({ length: daysIn(shown.year, shown.month) }, (_, i) => {
                const day = i + 1;
                const key = mmdd(shown.month, day);
                const list = byDay.get(key);
                const verdict = list ? verdicts.get(list[0].quote) ?? null : null;
                const isToday = key === todayKey && shown.year === today.year;
                const isSelected = key === selected;
                return (
                  <button
                    key={key}
                    onClick={() => selectDay(key)}
                    aria-label={`${label(key)}${list ? "" : ", no quote"}`}
                    aria-pressed={isSelected}
                    className={`relative aspect-square rounded-lg flex items-center justify-center text-sm transition-all ${
                      isSelected ? "ring-2 ring-[var(--accent)] " : ""
                    }${isToday ? "font-bold text-[var(--accent)] " : ""}${
                      list
                        ? "hover:opacity-80 text-[var(--text)]"
                        : "border border-dashed border-[#e0b8ab] text-[#c08a7a] hover:bg-[var(--bg)]"
                    }`}
                    style={
                      list
                        ? { backgroundColor: verdict === "removed" ? "var(--pastel-rose)" : "var(--pastel-amber)" }
                        : undefined
                    }
                  >
                    {day}
                    {list && list.length > 1 && (
                      <span className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-[var(--accent)]" />
                    )}
                    {verdict === "kept" && (
                      <span className="absolute bottom-1 w-1 h-1 rounded-full bg-[#8fb39c]" />
                    )}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 mt-4 pt-3 border-t border-[var(--border)] text-[11px] text-[var(--text-muted)]">
              <Legend swatch={{ backgroundColor: "var(--pastel-amber)" }}>Has a quote</Legend>
              <Legend swatch={{ border: "1px dashed #e0b8ab" }}>Empty</Legend>
              <Legend swatch={{ backgroundColor: "var(--pastel-rose)" }}>Quote removed</Legend>
              <span className="flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-[#8fb39c]" /> Kept
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)]" /> Two or more
              </span>
            </div>

            {/* The selected day */}
            <div className="mt-5 rounded-xl bg-[var(--bg)] p-4">
              <p className="text-[10px] tracking-widest uppercase text-[var(--text-muted)] mb-2">{label(selected)}</p>
              {selectedQuotes.length === 0 ? (
                <p className="text-sm text-[var(--text-muted)]">
                  No quote in the calendar for this day. The journal shows one from the built-in pool instead.
                </p>
              ) : (
                <div className="space-y-3">
                  {selectedQuotes.map((q, i) => (
                    <QuoteLine
                      key={i}
                      q={q}
                      verdict={verdicts.get(q.quote) ?? null}
                      note={i > 0 ? "Not shown — the journal uses the first quote on a day." : undefined}
                    />
                  ))}
                </div>
              )}
            </div>

            {emptyByMonth[shown.month].length > 0 && (
              <div className="mt-4">
                <p className="text-[10px] tracking-widest uppercase text-[var(--text-muted)] mb-2">
                  Empty in {MONTHS[shown.month]} · {emptyByMonth[shown.month].length}
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {emptyByMonth[shown.month].map((day) => (
                    <button
                      key={day}
                      onClick={() => selectDay(mmdd(shown.month, day))}
                      className="px-2.5 py-1 rounded-full text-xs border border-dashed border-[#e0b8ab] text-[#c08a7a] hover:bg-[var(--pastel-rose)]"
                    >
                      {MONTHS[shown.month].slice(0, 3)} {day}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </section>

          {/* The whole year, small: every empty day visible at once. */}
          <section className="bg-[var(--surface)] rounded-2xl p-5 sm:p-6 border border-[var(--border)]">
            <div className="flex items-baseline justify-between mb-4">
              <p className="text-[10px] tracking-widest uppercase text-[var(--text-muted)]">Year at a glance · {shown.year}</p>
              <p className="text-[11px] text-[var(--text-muted)]">Tap a month to open it</p>
            </div>
            <div className="grid grid-cols-3 sm:grid-cols-4 gap-x-4 gap-y-5">
              {MONTHS.map((name, month) => (
                <button
                  key={name}
                  onClick={() => setShown((s) => ({ ...s, month }))}
                  className={`self-start text-left rounded-lg p-1.5 -m-1.5 transition-colors ${
                    month === shown.month ? "bg-[var(--bg)]" : "hover:bg-[var(--bg)]"
                  }`}
                >
                  <div className="flex items-baseline justify-between mb-1.5">
                    <span className="text-xs text-[var(--text)]">{name.slice(0, 3)}</span>
                    {emptyByMonth[month].length > 0 && (
                      <span className="text-[10px] text-[#c08a7a]">{emptyByMonth[month].length} empty</span>
                    )}
                  </div>
                  <div className="grid grid-cols-7 gap-[2px]">
                    {Array.from({ length: new Date(shown.year, month, 1).getDay() }, (_, i) => (
                      <span key={`b${i}`} />
                    ))}
                    {Array.from({ length: daysIn(shown.year, month) }, (_, i) => {
                      const has = byDay.has(mmdd(month, i + 1));
                      return (
                        <span
                          key={i}
                          className="aspect-square rounded-[2px]"
                          style={
                            has
                              ? { backgroundColor: "#e6d3ad" }
                              : { boxShadow: "inset 0 0 0 1px #e0b8ab", backgroundColor: "#fdf6f3" }
                          }
                        />
                      );
                    })}
                  </div>
                </button>
              ))}
            </div>
          </section>

          {doubledDays.length > 0 && (
            <p className="text-xs text-[var(--text-muted)] text-center">
              {doubledDays.length} day{doubledDays.length === 1 ? " has" : "s have"} more than one quote; only the first is shown on the journal.
            </p>
          )}
        </>
      ) : (
        <QuoteList
          byDay={byDay}
          verdicts={verdicts}
          search={search}
          setSearch={setSearch}
          year={shown.year}
          onOpen={(key) => {
            selectDay(key);
            setView("calendar");
            window.scrollTo({ top: 0, behavior: "smooth" });
          }}
        />
      )}
    </div>
  );
}

function QuoteList({
  byDay,
  verdicts,
  search,
  setSearch,
  year,
  onOpen,
}: {
  byDay: Map<string, CalendarQuote[]>;
  verdicts: Map<string, Verdict>;
  search: string;
  setSearch: (s: string) => void;
  year: number;
  onOpen: (key: string) => void;
}) {
  const [showEmpty, setShowEmpty] = useState(false);
  const needle = search.trim().toLowerCase();

  const months = MONTHS.map((name, month) => {
    const rows: { key: string; day: number; quotes: CalendarQuote[] }[] = [];
    for (let day = 1; day <= daysIn(year, month); day++) {
      const key = mmdd(month, day);
      const list = byDay.get(key) || [];
      if (needle) {
        const hits = list.filter(
          (q) => q.quote.toLowerCase().includes(needle) || q.author.toLowerCase().includes(needle)
        );
        if (hits.length) rows.push({ key, day, quotes: hits });
      } else if (list.length || showEmpty) {
        rows.push({ key, day, quotes: list });
      }
    }
    return { name, rows };
  }).filter((m) => m.rows.length > 0);

  return (
    <section className="space-y-6">
      <div className="flex flex-col sm:flex-row gap-3 sm:items-center">
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search quotes or authors"
          className="flex-1 px-4 py-2.5 rounded-xl bg-[var(--surface)] border border-[var(--border)] text-[var(--text)] text-sm outline-none focus:border-[var(--accent)] transition-colors"
        />
        {!needle && (
          <label className="flex items-center gap-2 text-xs text-[var(--text-muted)] select-none">
            <input type="checkbox" checked={showEmpty} onChange={(e) => setShowEmpty(e.target.checked)} className="accent-[var(--accent)]" />
            Show empty days
          </label>
        )}
      </div>

      {months.length === 0 && (
        <p className="text-sm text-[var(--text-muted)] text-center py-8">
          {needle ? "No quotes match." : "The quote calendar is empty."}
        </p>
      )}

      {months.map((m) => (
        <div key={m.name} className="bg-[var(--surface)] rounded-2xl border border-[var(--border)] overflow-hidden">
          <p className="px-5 pt-4 pb-2 text-[10px] tracking-widest uppercase text-[var(--text-muted)]">{m.name}</p>
          <ul>
            {m.rows.map((r) => (
              <li key={r.key} className="border-t border-[var(--border)] first:border-t-0">
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => onOpen(r.key)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onOpen(r.key);
                    }
                  }}
                  className="w-full text-left flex gap-4 px-5 py-3 cursor-pointer hover:bg-[var(--bg)] transition-colors"
                >
                  <span className="w-12 shrink-0 text-xs text-[var(--text-muted)] pt-0.5">
                    {m.name.slice(0, 3)} {r.day}
                  </span>
                  {r.quotes.length === 0 ? (
                    <span className="text-sm text-[#c08a7a] italic">No quote</span>
                  ) : (
                    <div className="flex-1 space-y-2">
                      {r.quotes.map((q, i) => (
                        <QuoteLine key={i} q={q} verdict={verdicts.get(q.quote) ?? null} compact />
                      ))}
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}

function QuoteLine({
  q,
  verdict,
  note,
  compact,
}: {
  q: CalendarQuote;
  verdict: Verdict;
  note?: string;
  compact?: boolean;
}) {
  return (
    <div className={verdict === "removed" ? "opacity-60" : undefined}>
      <p className={`italic text-[var(--text)] ${compact ? "text-sm" : "text-base"} ${verdict === "removed" ? "line-through" : ""}`}>
        &ldquo;{q.quote}&rdquo;
      </p>
      <div className="flex flex-wrap items-center gap-2 mt-1">
        {q.author && <span className="text-xs text-[var(--text-muted)]">— {q.author}</span>}
        {verdict === "kept" && (
          <span className="text-[10px] px-2 py-0.5 rounded-full" style={{ backgroundColor: "var(--pastel-sage)" }}>Kept</span>
        )}
        {verdict === "removed" && (
          <span className="text-[10px] px-2 py-0.5 rounded-full" style={{ backgroundColor: "var(--pastel-rose)" }}>
            Removed · pool quote shows instead
          </span>
        )}
      </div>
      {note && <p className="text-[11px] text-[var(--text-muted)] mt-1">{note}</p>}
    </div>
  );
}

function Stat({ label, value, sub, tone }: { label: string; value: number; sub?: string; tone?: "rose" }) {
  return (
    <div
      className="rounded-2xl p-4 text-center border border-[var(--border)]"
      style={{ backgroundColor: tone === "rose" ? "var(--pastel-rose)" : "var(--surface)" }}
    >
      <p className="text-2xl text-[var(--text)]">
        {value}
        {sub && <span className="text-xs text-[var(--text-muted)] ml-1">{sub}</span>}
      </p>
      <p className="text-[10px] tracking-wider uppercase text-[var(--text-muted)] mt-1">{label}</p>
    </div>
  );
}

function Legend({ swatch, children }: { swatch: CSSProperties; children: ReactNode }) {
  return (
    <span className="flex items-center gap-1.5">
      <span className="w-2.5 h-2.5 rounded-sm" style={swatch} />
      {children}
    </span>
  );
}
