"use client";

import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { createClient } from "@/lib/supabase";
import { useRouter } from "next/navigation";
import InstallHint from "../InstallHint";
import MeditationsTab from "./MeditationsTab";
import JokesTab from "./JokesTab";
import QuotesTab from "./QuotesTab";
import BooksTab from "./BooksTab";
import SettingsSheet from "./SettingsSheet";
import TodayMediaCard from "./TodayMediaCard";
import DadJokeCard from "./DadJokeCard";
import StreakCelebration from "./StreakCelebration";
import { countStreak, localDayKey } from "@/lib/streak";
import MediaGrid from "./MediaGrid";
import EntryMedia from "./EntryMedia";
import { listDayMedia, moveDayMedia, dayAgo, type DayMedia } from "@/lib/dailyMedia";
import { getWordOfTheDay, type KoreanWord } from "@/lib/koreanWords";
import { ownsJokes, seesDailyJoke, skipsQuoteCalendar } from "@/lib/roles";
import { pickPopularQuote } from "@/lib/popularQuotes";
import { pickAffirmation } from "@/lib/affirmations";

type Tab = "journal" | "korean" | "meditations" | "books" | "quotes" | "jokes";

// Journal history kept on the device so an installed app opens with content on
// the very first frame instead of an empty shell. Keyed per user — this is a
// shared-device app and one account must never flash another's entries.
const entriesCacheKey = (userId: string) => `gratitude:entries:v1:${userId}`;

// Tab bar glyphs. Inline rather than an icon package: a handful of icons doesn't earn a
// dependency, and these need to match the hairline weight of the rest of the UI.
function TabIcon({ tab, active }: { tab: Tab; active: boolean }) {
  const common = {
    width: 22,
    height: 22,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: active ? 2 : 1.6,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
  };
  switch (tab) {
    case "journal":
      return (
        <svg {...common} aria-hidden="true">
          <rect x="5" y="3" width="14" height="18" rx="2" />
          <path d="M9 3v18M12 8.5h4M12 12.5h4" />
        </svg>
      );
    case "korean":
      return (
        <svg {...common} aria-hidden="true">
          <path d="M20 15a2 2 0 0 1-2 2H8l-4 3V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2z" />
        </svg>
      );
    case "meditations":
      return (
        <svg {...common} aria-hidden="true">
          <circle cx="12" cy="12" r="2.5" />
          <path d="M7.8 7.8a6 6 0 0 0 0 8.4M16.2 7.8a6 6 0 0 1 0 8.4" />
          <path d="M4.9 4.9a10 10 0 0 0 0 14.2M19.1 4.9a10 10 0 0 1 0 14.2" />
        </svg>
      );
    case "books":
      return (
        <svg {...common} aria-hidden="true">
          <path d="M12 6.5C10 5 7 4.5 3 5v13.5c4-.5 7 0 9 1.5 2-1.5 5-2 9-1.5V5c-4-.5-7 0-9 1.5z" />
          <path d="M12 6.5V20" />
        </svg>
      );
    case "quotes":
      return (
        <svg {...common} aria-hidden="true">
          <path d="M10 7H6a1 1 0 0 0-1 1v4a1 1 0 0 0 1 1h3v1a3 3 0 0 1-3 3" />
          <path d="M19 7h-4a1 1 0 0 0-1 1v4a1 1 0 0 0 1 1h3v1a3 3 0 0 1-3 3" />
        </svg>
      );
    case "jokes":
      return (
        <svg {...common} aria-hidden="true">
          <circle cx="12" cy="12" r="9" />
          <path d="M8.5 14.5a4.5 4.5 0 0 0 7 0" />
          <path d="M9 9.5h.01M15 9.5h.01" />
        </svg>
      );
  }
}

interface GratitudeEntry {
  id: string;
  grateful_1: string;
  grateful_2: string;
  grateful_3: string;
  created_at: string;
}

interface Affirmation {
  id: string;
  text: string;
  approved: boolean;
  dismissed: boolean;
  shown_at: string;
}

interface SavedQuote {
  id: string;
  text: string;
  author: string | null;
  approved: boolean;
  dismissed: boolean;
  shown_at: string;
}

interface PhraseWord {
  hangul: string;
  romanization: string;
  meaning: string;
  sound: string;
}

interface PhraseRegister {
  hangul: string;
  romanization: string;
  note: string;
}

interface PhraseResult {
  hangul: string;
  romanization: string;
  formal?: PhraseRegister;
  informal?: PhraseRegister;
  slang?: PhraseRegister;
  words: PhraseWord[];
  wholeTip: string;
  example: { korean: string; english: string };
}

interface SavedPhrase {
  id: string;
  korean: string;
  translation: string;
  added: number;
}

const PASTEL_COLORS = [
  "var(--pastel-rose)",
  "var(--pastel-lavender)",
  "var(--pastel-sage)",
];

const PLACEHOLDERS = [
  "Something that made you smile today...",
  "A person you appreciate...",
  "A simple pleasure you enjoyed...",
];

// Day keys are local YYYY-MM-DD strings. Parsed by parts, because
// new Date("YYYY-MM-DD") reads as UTC midnight — the previous day for anyone
// west of Greenwich.
function parseDayKey(key: string) {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d);
}

function shiftDayKey(key: string, days: number) {
  const d = parseDayKey(key);
  d.setDate(d.getDate() + days);
  return localDayKey(d);
}

function formatDayKey(key: string) {
  return parseDayKey(key).toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

// "Yesterday", "3 days ago", "2 weeks ago" — the line above the day's date.
function relativeDayLabel(key: string, todayKey: string) {
  const days = Math.round((parseDayKey(todayKey).getTime() - parseDayKey(key).getTime()) / 86400000);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 14) return `${days} days ago`;
  if (days < 60) return `${Math.floor(days / 7)} weeks ago`;
  if (days < 730) return `${Math.floor(days / 30)} months ago`;
  return `${Math.floor(days / 365)} years ago`;
}

function formatDate(dateStr: string) {
  const d = new Date(dateStr);
  return d.toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
  });
}

function isToday(dateStr: string) {
  const d = new Date(dateStr);
  const today = new Date();
  return (
    d.getFullYear() === today.getFullYear() &&
    d.getMonth() === today.getMonth() &&
    d.getDate() === today.getDate()
  );
}

export default function DashboardPage() {
  const supabase = createClient();
  const router = useRouter();

  const [user, setUser] = useState<{ id: string; email?: string; user_metadata?: { full_name?: string } } | null>(null);
  const [entries, setEntries] = useState<GratitudeEntry[]>([]);
  const [grateful1, setGrateful1] = useState("");
  const [grateful2, setGrateful2] = useState("");
  const [grateful3, setGrateful3] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  // Days with an entry, older than the loaded entries. Only filled when a streak
  // runs past them.
  const [olderDays, setOlderDays] = useState<string[]>([]);
  const [celebrating, setCelebrating] = useState(false);
  const closeCelebration = useCallback(() => setCelebrating(false), []);
  const [todayEntry, setTodayEntry] = useState<GratitudeEntry | null>(null);
  const [throwbacks, setThrowbacks] = useState<{ monthAgo: GratitudeEntry | null; yearAgo: GratitudeEntry | null }>({ monthAgo: null, yearAgo: null });
  const [meaningRevealed, setMeaningRevealed] = useState(false);
  const [learnedWords, setLearnedWords] = useState<KoreanWord[]>([]);

  // Manually saved Korean phrases (Korean tab). Translation is hidden until held.
  const [savedPhrases, setSavedPhrases] = useState<SavedPhrase[]>([]);
  const [phraseKorean, setPhraseKorean] = useState("");
  const [phraseTranslation, setPhraseTranslation] = useState("");
  const [revealedPhraseId, setRevealedPhraseId] = useState<string | null>(null);

  // Type-a-phrase tool (Claude-powered translation + per-word pronunciation).
  const [phraseInput, setPhraseInput] = useState("");
  const [phraseResult, setPhraseResult] = useState<PhraseResult | null>(null);
  const [phraseLoading, setPhraseLoading] = useState(false);
  const [phraseError, setPhraseError] = useState("");

  // The local day, kept live. This used to be computed once per render, which
  // in practice meant once when the dashboard mounted — and an installed PWA or
  // a phone tab is never remounted. The daily cards then sat on whatever was
  // picked the evening the app was first opened, for as long as the app stayed
  // resident: the same affirmation, quote, joke and Korean word every day.
  const [todayKey, setTodayKey] = useState(() => localDayKey(new Date()));

  useEffect(() => {
    const check = () =>
      setTodayKey((prev) => {
        const now = localDayKey(new Date());
        return now === prev ? prev : now;
      });
    // Both halves matter: the timer catches midnight while the app is open, and
    // the events catch a phone that was asleep across it.
    const timer = setInterval(check, 60_000);
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("focus", check);
    };
  }, []);

  // The day the journal is showing. Starts on today and follows it across
  // midnight, unless the reader has stepped back to another day.
  const [viewDay, setViewDay] = useState(todayKey);
  const viewingToday = viewDay === todayKey;
  const prevTodayKey = useRef(todayKey);
  useEffect(() => {
    setViewDay((v) => (v === prevTodayKey.current ? todayKey : v));
    prevTodayKey.current = todayKey;
  }, [todayKey]);

  const koreanWord = useMemo(() => getWordOfTheDay(parseDayKey(viewDay)), [viewDay]);

  async function submitPhrase(e: React.FormEvent) {
    e.preventDefault();
    const phrase = phraseInput.trim();
    if (!phrase || phraseLoading) return;
    setPhraseLoading(true);
    setPhraseError("");
    setPhraseResult(null);
    try {
      const res = await fetch("/api/korean-phrase", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phrase }),
      });
      const data = await res.json();
      if (!res.ok) {
        setPhraseError(data?.error || "Something went wrong. Try again.");
      } else {
        setPhraseResult(data as PhraseResult);
        // Persist so the translation survives a page refresh.
        try {
          localStorage.setItem(
            "koreanPhraseTool",
            JSON.stringify({ input: phrase, result: data })
          );
        } catch {
          /* ignore */
        }
      }
    } catch {
      setPhraseError("Couldn't reach the translator. Check your connection and try again.");
    }
    setPhraseLoading(false);
  }

  // Load learned words + restore today's reveal state from localStorage.
  useEffect(() => {
    try {
      const saved = localStorage.getItem("learnedKoreanWords");
      if (saved) setLearnedWords(JSON.parse(saved));
      const savedP = localStorage.getItem("savedKoreanPhrases");
      if (savedP) setSavedPhrases(JSON.parse(savedP));
      // Meaning stays revealed for the rest of the day, then auto-hides for the next word.
      if (localStorage.getItem("koreanRevealDate") === todayKey) setMeaningRevealed(true);
      // Restore the last translated phrase so it survives a refresh.
      const savedPhrase = localStorage.getItem("koreanPhraseTool");
      if (savedPhrase) {
        const { input, result } = JSON.parse(savedPhrase);
        if (typeof input === "string") setPhraseInput(input);
        if (result) setPhraseResult(result as PhraseResult);
      }
    } catch {
      /* ignore corrupt/unavailable storage */
    }
  }, [todayKey]);

  function revealMeaning() {
    setMeaningRevealed(true);
    try {
      localStorage.setItem("koreanRevealDate", todayKey);
    } catch {
      /* ignore */
    }
  }

  const isLearned = learnedWords.some((w) => w.hangul === koreanWord.hangul);

  function toggleLearned() {
    setLearnedWords((prev) => {
      const next = prev.some((w) => w.hangul === koreanWord.hangul)
        ? prev.filter((w) => w.hangul !== koreanWord.hangul)
        : [...prev, koreanWord];
      try {
        localStorage.setItem("learnedKoreanWords", JSON.stringify(next));
      } catch {
        /* ignore */
      }
      return next;
    });
  }

  function removeLearned(hangul: string) {
    setLearnedWords((prev) => {
      const next = prev.filter((w) => w.hangul !== hangul);
      try {
        localStorage.setItem("learnedKoreanWords", JSON.stringify(next));
      } catch {
        /* ignore */
      }
      return next;
    });
  }

  function persistPhrases(next: SavedPhrase[]) {
    setSavedPhrases(next);
    try {
      localStorage.setItem("savedKoreanPhrases", JSON.stringify(next));
    } catch {
      /* ignore */
    }
  }

  function addPhrase(e: React.FormEvent) {
    e.preventDefault();
    const korean = phraseKorean.trim();
    if (!korean) return;
    const entry: SavedPhrase = {
      id:
        typeof crypto !== "undefined" && crypto.randomUUID
          ? crypto.randomUUID()
          : `${Date.now()}-${savedPhrases.length}`,
      korean,
      translation: phraseTranslation.trim(),
      added: Date.now(),
    };
    persistPhrases([entry, ...savedPhrases]);
    setPhraseKorean("");
    setPhraseTranslation("");
  }

  function removePhrase(id: string) {
    persistPhrases(savedPhrases.filter((p) => p.id !== id));
  }

  function speakKorean(text: string) {
    if (typeof window === "undefined" || !window.speechSynthesis) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = "ko-KR";
    utterance.rate = 0.85;
    const koVoice = window.speechSynthesis
      .getVoices()
      .find((v) => v.lang === "ko-KR" || v.lang.startsWith("ko"));
    if (koVoice) utterance.voice = koVoice;
    window.speechSynthesis.speak(utterance);
  }
  const [quote, setQuote] = useState<{ quote: string; author: string } | null>(null);
  const [quoteStatus, setQuoteStatus] = useState<"pending" | "approved" | "dismissed">("pending");
  const [approvedQuotes, setApprovedQuotes] = useState<SavedQuote[]>([]);
  // Every quote row, newest first — what a past day's view looks back through.
  const [quoteLog, setQuoteLog] = useState<SavedQuote[]>([]);
  // Every quote text this user has already ruled on, kept or removed. Drives
  // the popular-quote fallback so it never re-offers one they've seen.
  const [seenQuotes, setSeenQuotes] = useState<Set<string>>(new Set());
  // Set while a Keep/Remove is saving. Each press used to await two round
  // trips before the card changed, so a slow connection invited repeat taps —
  // one account logged the same removal five times in a row.
  // The ref is the real guard — state only lands on the next render, which is
  // too late for taps in quick succession. The state drives `disabled`.
  const [quoteBusy, setQuoteBusy] = useState(false);
  const quoteBusyRef = useRef(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [edit1, setEdit1] = useState("");
  const [edit2, setEdit2] = useState("");
  const [edit3, setEdit3] = useState("");
  const [editDate, setEditDate] = useState("");
  const [editSaving, setEditSaving] = useState(false);
  const [past1, setPast1] = useState("");
  const [past2, setPast2] = useState("");
  const [past3, setPast3] = useState("");
  const [pastSaving, setPastSaving] = useState(false);
  const [calendarMonth, setCalendarMonth] = useState(() => {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() };
  });

  const [tab, setTab] = useState<Tab>("journal");
  const [showSettings, setShowSettings] = useState(false);

  // One SFW joke a day, for the accounts that get one. Fetched from the server
  // because the jokes belong to another account and RLS won't hand them over.
  const [dailyJoke, setDailyJoke] = useState<{ text: string; punchline: string | null } | null>(null);
  // Whether the curated joke has been looked up for today. The dad-joke card
  // waits on it, so an account that does get a joke never sees one flash first.
  const [jokeCheckedFor, setJokeCheckedFor] = useState("");

  // Photos and videos saved a month and a year ago, for "On This Day".
  const [throwbackMedia, setThrowbackMedia] = useState<{ monthAgo: DayMedia[]; yearAgo: DayMedia[] }>({ monthAgo: [], yearAgo: [] });

  // Affirmation state
  const [todayAffirmation, setTodayAffirmation] = useState<string>("");
  const [affirmationStatus, setAffirmationStatus] = useState<"pending" | "approved" | "dismissed">("pending");
  const [approvedAffirmations, setApprovedAffirmations] = useState<Affirmation[]>([]);
  const [affirmationLog, setAffirmationLog] = useState<Affirmation[]>([]);

  const loadEntries = useCallback(async () => {
    const { data } = await supabase
      .from("gratitude_entries")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(100);

    if (data) {
      setEntries(data);
      const todayE = data.find((e) => isToday(e.created_at));
      setTodayEntry(todayE || null);

      // A streak that uses up every loaded entry may carry on behind them, so
      // keep reading dates until it breaks — otherwise it would stick at 100.
      const days = new Set(data.map((e) => localDayKey(new Date(e.created_at))));
      const older: string[] = [];
      let oldest = data.length === 100 ? data[data.length - 1].created_at : null;
      while (oldest && countStreak(days) >= days.size - 1) {
        const { data: page } = await supabase
          .from("gratitude_entries")
          .select("created_at")
          .lt("created_at", oldest)
          .order("created_at", { ascending: false })
          .limit(500);
        if (!page?.length) break;
        for (const e of page) {
          const key = localDayKey(new Date(e.created_at));
          days.add(key);
          older.push(key);
        }
        oldest = page[page.length - 1].created_at;
      }
      setOlderDays(older);
    }
    // todayKey isn't read here, but isToday() resolves against the local day,
    // so this has to re-run when it rolls over.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supabase, todayKey]);

  // One local day's entry, straight from the database — for days older than
  // the 100 entries loaded above.
  const fetchEntryForDay = useCallback(async (day: string): Promise<GratitudeEntry | null> => {
    const dayStart = parseDayKey(day);
    const dayEnd = parseDayKey(shiftDayKey(day, 1));
    const { data } = await supabase
      .from("gratitude_entries")
      .select("*")
      .gte("created_at", dayStart.toISOString())
      .lt("created_at", dayEnd.toISOString())
      .limit(1);
    return data?.[0] || null;
  }, [supabase]);

  const loadAffirmations = useCallback(async () => {
    // Load all user's affirmations
    const { data } = await supabase
      .from("affirmations")
      .select("*")
      .order("shown_at", { ascending: false });

    const all: Affirmation[] = data || [];
    setAffirmationLog(all);

    // Rows are one-per-day, so the same text piles up with conflicting
    // verdicts. Only the newest row for a text counts — otherwise a months-old
    // approval outvotes today's dismissal and the line can never be retired.
    // `all` is already newest-first, so the first row for a text wins.
    const latestByText = new Map<string, Affirmation>();
    for (const a of all) {
      if (!latestByText.has(a.text)) latestByText.set(a.text, a);
    }
    const standing = Array.from(latestByText.values());
    const approved = standing.filter((a) => a.approved && !a.dismissed);
    const dismissed = new Set(standing.filter((a) => a.dismissed).map((a) => a.text));

    setApprovedAffirmations(approved);

    if (todayKey === "2026-05-24") {
      setTodayAffirmation("Joanne is very very very cool. Like super cool.");
      setAffirmationStatus("pending");
      return;
    }

    // Check if there's already one for today
    const todayAff = all.find((a) => isToday(a.shown_at));

    if (todayAff) {
      setTodayAffirmation(todayAff.text);
      setAffirmationStatus(todayAff.approved ? "approved" : todayAff.dismissed ? "dismissed" : "pending");
      return;
    }

    const pick = pickAffirmation(todayKey, user?.id || "", {
      seen: new Set(all.map((a) => a.text)),
      approved: approved.map((a) => a.text),
      dismissed,
      lastShown: all[0]?.text,
    });
    if (pick) {
      setTodayAffirmation(pick);
      setAffirmationStatus("pending");
    }
  }, [supabase, todayKey, user]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      // getSession() reads the token straight out of local storage, so the app
      // paints at once and still opens with no signal. getUser() is a network
      // round trip on every launch — a blank first frame when it's slow, and an
      // instant bounce to /login when there's no connection at all.
      const { data: { session } } = await supabase.auth.getSession();
      if (cancelled) return;
      if (session?.user) {
        setUser(session.user);
        return;
      }
      // No stored session. That usually means signed out, but only act on it if
      // we can actually reach the network to confirm.
      const { data: { user: fetched } } = await supabase.auth.getUser();
      if (cancelled) return;
      if (fetched) setUser(fetched);
      else if (navigator.onLine) router.push("/login");
    })();
    return () => { cancelled = true; };
  }, [supabase, router]);

  useEffect(() => {
    if (!user) return;
    // Show the cached journal first, then let the network replace it.
    try {
      const raw = localStorage.getItem(entriesCacheKey(user.id));
      if (raw) {
        const cached: GratitudeEntry[] = JSON.parse(raw);
        if (Array.isArray(cached) && cached.length > 0) {
          setEntries(cached);
          setTodayEntry(cached.find((e) => isToday(e.created_at)) || null);
        }
      }
    } catch {
      /* corrupt or unavailable storage — skip the fast path, load normally */
    }
    loadEntries();
    loadAffirmations();
  }, [user, loadEntries, loadAffirmations]);

  // Keep the offline copy in step with what's on screen. Capped, because the
  // journal grows without limit and localStorage does not.
  useEffect(() => {
    if (!user || entries.length === 0) return;
    try {
      localStorage.setItem(entriesCacheKey(user.id), JSON.stringify(entries.slice(0, 60)));
    } catch {
      /* quota or private browsing — the cache is an optimisation, not a store */
    }
  }, [user, entries]);

  // Serve the next quote from the standing popular-quote pool. Used whenever
  // the calendar has nothing to offer for today — either it carries no quote
  // for this date, or the user removed the one it does carry.
  const showPopularQuote = useCallback((seen: Set<string>, kept: Set<string>) => {
    const pick = pickPopularQuote(todayKey, seen, kept);
    if (!pick) {
      setQuote(null);
      return;
    }
    setQuote({ quote: pick.text, author: pick.author });
    setQuoteStatus("pending");
  }, [todayKey]);

  const loadQuotes = useCallback(async () => {
    if (!user) return;
    const { data } = await supabase
      .from("quotes")
      .select("*")
      .order("shown_at", { ascending: false });
    const all: SavedQuote[] = data || [];
    setQuoteLog(all);
    const approved = all.filter((q) => q.approved && !q.dismissed);
    setApprovedQuotes(approved);
    const kept = new Set(approved.map((q) => q.text));
    const seen = new Set(all.map((q) => q.text));
    setSeenQuotes(seen);

    let calendar: { quote: string; author: string } | null = null;
    // Some accounts don't get the calendar at all — their quotes come from the
    // pool every day. See skipsQuoteCalendar in roles.ts.
    if (!skipsQuoteCalendar(user.email)) try {
      const res = await fetch("/api/quote/today");
      if (res.ok) {
        const d = await res.json();
        if (d?.quote) calendar = { quote: d.quote, author: d.author || "" };
      }
    } catch {
      /* a dead feed is just another empty day — the pool below covers it */
    }

    // The calendar feed is one quote per calendar day, so every quote the user
    // removes would otherwise leave that day permanently blank.
    const existing = calendar ? all.find((q) => q.text === calendar!.quote) : null;
    if (calendar && !existing?.dismissed) {
      setQuote(calendar);
      setQuoteStatus(existing?.approved ? "approved" : "pending");
      return;
    }

    // A pool quote kept today stays today's quote. Without this a reload moved
    // straight past it, because keeping it is what marks it as seen.
    const keptToday = all.find(
      (q) => q.approved && !q.dismissed && isToday(q.shown_at) && q.text !== calendar?.quote
    );
    if (keptToday) {
      setQuote({ quote: keptToday.text, author: keptToday.author || "" });
      setQuoteStatus("approved");
      return;
    }

    showPopularQuote(seen, kept);
  }, [supabase, user, showPopularQuote]);

  useEffect(() => {
    if (user) loadQuotes();
  }, [user, loadQuotes]);

  useEffect(() => {
    if (!user) return;
    setDailyJoke(null);
    if (!seesDailyJoke(user.email)) {
      setJokeCheckedFor(viewDay);
      return;
    }
    let live = true;
    // Pass the local day being viewed: the joke turns over at the reader's
    // midnight, and a past day shows the joke it had.
    fetch(`/api/joke/today?date=${viewDay}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (live && d?.joke) setDailyJoke(d.joke); })
      .catch(() => { /* a missing joke is not worth an error in the daily view */ })
      .finally(() => { if (live) setJokeCheckedFor(viewDay); });
    return () => { live = false; };
  }, [user, viewDay]);

  // "On this day" — a month and a year before the day being viewed. The
  // loaded entries may not reach back far enough, so a miss falls back to a
  // query.
  useEffect(() => {
    if (!user) return;
    let live = true;
    const find = (day: string) => {
      const hit = entries.find((e) => localDayKey(new Date(e.created_at)) === day);
      return hit ? Promise.resolve(hit) : fetchEntryForDay(day).catch(() => null);
    };
    Promise.all([find(dayAgo(viewDay, { months: 1 })), find(dayAgo(viewDay, { years: 1 }))]).then(
      ([monthAgo, yearAgo]) => { if (live) setThrowbacks({ monthAgo, yearAgo }); }
    );
    return () => { live = false; };
  }, [user, entries, viewDay, fetchEntryForDay]);

  useEffect(() => {
    if (!user) return;
    let live = true;
    setThrowbackMedia({ monthAgo: [], yearAgo: [] });
    const safe = (day: string) => listDayMedia(supabase, user.id, day).catch(() => [] as DayMedia[]);
    Promise.all([safe(dayAgo(viewDay, { months: 1 })), safe(dayAgo(viewDay, { years: 1 }))]).then(
      ([monthAgo, yearAgo]) => { if (live) setThrowbackMedia({ monthAgo, yearAgo }); }
    );
    return () => { live = false; };
  }, [supabase, user, viewDay]);

  // The viewed day's entry. Usually already loaded; older days are fetched.
  // `undefined` means still looking, `null` means there isn't one.
  const loadedDayEntry = entries.find((e) => localDayKey(new Date(e.created_at)) === viewDay);
  const [fetchedDay, setFetchedDay] = useState<{ day: string; entry: GratitudeEntry | null } | null>(null);
  useEffect(() => {
    if (!user || entries.some((e) => localDayKey(new Date(e.created_at)) === viewDay)) return;
    let live = true;
    fetchEntryForDay(viewDay)
      .catch(() => null)
      .then((entry) => { if (live) setFetchedDay({ day: viewDay, entry }); });
    return () => { live = false; };
  }, [user, entries, viewDay, fetchEntryForDay]);
  const dayEntry: GratitudeEntry | null | undefined =
    loadedDayEntry ?? (fetchedDay?.day === viewDay ? fetchedDay.entry : undefined);

  // Moving to another day drops any half-finished edit or past-entry draft,
  // and brings the calendar round to that day's month.
  useEffect(() => {
    setEditingId(null);
    setEditDate("");
    setPast1("");
    setPast2("");
    setPast3("");
    const d = parseDayKey(viewDay);
    setCalendarMonth({ year: d.getFullYear(), month: d.getMonth() });
  }, [viewDay]);

  // A past day's quote: the one ruled on that day if there was one, otherwise
  // what the quote calendar carried for that date.
  const [calendarQuoteFor, setCalendarQuoteFor] = useState<{ day: string; quote: string; author: string } | null>(null);
  useEffect(() => {
    if (!user || viewingToday || skipsQuoteCalendar(user.email)) return;
    let live = true;
    fetch(`/api/quote/today?date=${viewDay}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (live && d?.quote) setCalendarQuoteFor({ day: viewDay, quote: d.quote, author: d.author || "" }); })
      .catch(() => { /* no quote is just a quieter day */ });
    return () => { live = false; };
  }, [user, viewDay, viewingToday]);

  const dayQuote = useMemo(() => {
    if (viewingToday) return null;
    const ruled = quoteLog.find((q) => localDayKey(new Date(q.shown_at)) === viewDay);
    if (ruled && !ruled.dismissed) {
      return { text: ruled.text, author: ruled.author || "", status: ruled.approved ? "approved" : "pending" };
    }
    if (calendarQuoteFor?.day === viewDay) {
      const row = quoteLog.find((q) => q.text === calendarQuoteFor.quote);
      if (row?.dismissed) return null;
      return { text: calendarQuoteFor.quote, author: calendarQuoteFor.author, status: row?.approved ? "approved" : "pending" };
    }
    return null;
  }, [viewingToday, viewDay, quoteLog, calendarQuoteFor]);

  const dayAffirmation = viewingToday
    ? null
    : affirmationLog.find((a) => localDayKey(new Date(a.shown_at)) === viewDay) || null;

  const goToDay = useCallback((day: string) => {
    if (day > todayKey) return;
    setViewDay(day);
  }, [todayKey]);

  // Left/right arrow keys step through days, unless someone is typing.
  useEffect(() => {
    if (tab !== "journal") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      if (e.key === "ArrowLeft") goToDay(shiftDayKey(viewDay, -1));
      else if (e.key === "ArrowRight") goToDay(shiftDayKey(viewDay, 1));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [tab, viewDay, goToDay]);

  // Swipe left/right on a phone to change day. Only a clearly sideways swipe
  // counts, so scrolling the page never flips the day by accident.
  const swipeStart = useRef<{ x: number; y: number } | null>(null);
  function onDayTouchStart(e: React.TouchEvent) {
    const t = e.target as HTMLElement;
    if (t.closest("input, textarea, video, [data-no-swipe]")) {
      swipeStart.current = null;
      return;
    }
    swipeStart.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
  }
  function onDayTouchEnd(e: React.TouchEvent) {
    const start = swipeStart.current;
    swipeStart.current = null;
    if (!start) return;
    const dx = e.changedTouches[0].clientX - start.x;
    const dy = e.changedTouches[0].clientY - start.y;
    if (Math.abs(dx) < 70 || Math.abs(dx) < Math.abs(dy) * 2) return;
    goToDay(shiftDayKey(viewDay, dx < 0 ? 1 : -1));
  }

  async function handleQuote(approve: boolean) {
    if (!user || !quote || quoteBusyRef.current) return;
    quoteBusyRef.current = true;
    setQuoteBusy(true);
    try {
      await saveQuoteVerdict(approve);
    } finally {
      quoteBusyRef.current = false;
      setQuoteBusy(false);
    }
  }

  async function saveQuoteVerdict(approve: boolean) {
    if (!user || !quote) return;
    const { data: existing } = await supabase
      .from("quotes")
      .select("id")
      .eq("text", quote.quote)
      .limit(1);

    if (existing && existing.length > 0) {
      await supabase
        .from("quotes")
        .update({ approved: approve, dismissed: !approve })
        .eq("id", existing[0].id);
    } else {
      await supabase.from("quotes").insert({
        user_id: user.id,
        text: quote.quote,
        author: quote.author || null,
        approved: approve,
        dismissed: !approve,
      });
    }

    const seen = new Set(seenQuotes).add(quote.quote);
    setSeenQuotes(seen);

    if (approve) {
      setQuoteStatus("approved");
      setApprovedQuotes((prev) => {
        if (prev.some((q) => q.text === quote.quote)) return prev;
        return [
          ...prev,
          { id: "temp", text: quote.quote, author: quote.author || null, approved: true, dismissed: false, shown_at: new Date().toISOString() },
        ];
      });
    } else {
      setApprovedQuotes((prev) => prev.filter((q) => q.text !== quote.quote));
      // Removing one shouldn't cost them the day's quote — hand over the next.
      const kept = new Set(approvedQuotes.map((q) => q.text));
      kept.delete(quote.quote);
      showPopularQuote(seen, kept);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!grateful1.trim() || !grateful2.trim() || !grateful3.trim()) return;

    setSaving(true);
    const { error } = await supabase.from("gratitude_entries").insert({
      user_id: user?.id,
      grateful_1: grateful1.trim(),
      grateful_2: grateful2.trim(),
      grateful_3: grateful3.trim(),
    }).select();

    if (!error) {
      setGrateful1("");
      setGrateful2("");
      setGrateful3("");
      await loadEntries();
      setCelebrating(true);
    } else {
      alert("Error saving: " + error.message);
    }
    setSaving(false);
  }

  async function handlePastSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!past1.trim() || !past2.trim() || !past3.trim() || viewingToday) return;

    // One entry per day.
    if (dayEntry) {
      alert("An entry already exists for this date. Edit it instead.");
      return;
    }

    const day = viewDay;
    setPastSaving(true);
    const { data, error } = await supabase.from("gratitude_entries").insert({
      user_id: user?.id,
      grateful_1: past1.trim(),
      grateful_2: past2.trim(),
      grateful_3: past3.trim(),
      // Local noon, so the entry lands on this day in the reader's own zone.
      created_at: new Date(parseDayKey(day).setHours(12)).toISOString(),
    }).select();

    if (!error) {
      setPast1("");
      setPast2("");
      setPast3("");
      // Older than the loaded window, the reload below won't carry it.
      if (data?.[0]) setFetchedDay({ day, entry: data[0] });
      setSaved(true);
      setTimeout(() => setSaved(false), 3000);
      await loadEntries();
    } else {
      alert("Error saving: " + error.message);
    }
    setPastSaving(false);
  }

  // Dates that already have entries
  const entryDates = new Set(entries.map((e) => {
    const d = new Date(e.created_at);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }));

  function startEditing(entry: GratitudeEntry) {
    setEditingId(entry.id);
    setEdit1(entry.grateful_1);
    setEdit2(entry.grateful_2);
    setEdit3(entry.grateful_3);
    setEditDate(localDayKey(new Date(entry.created_at)));
  }

  function cancelEditing() {
    setEditingId(null);
    setEditDate("");
  }

  // Move an entry to another day but keep its original time of day, so a date
  // change can't shunt the entry across a timezone boundary into the wrong day.
  function withLocalDate(originalIso: string, localDate: string) {
    const [y, m, d] = localDate.split("-").map(Number);
    const next = new Date(originalIso);
    next.setFullYear(y, m - 1, d);
    return next.toISOString();
  }

  async function saveEdit(entryId: string) {
    if (!edit1.trim() || !edit2.trim() || !edit3.trim()) return;

    const entry = entries.find((en) => en.id === entryId) ?? (dayEntry?.id === entryId ? dayEntry : undefined);
    const originalDate = entry ? localDayKey(new Date(entry.created_at)) : "";
    const dateChanged = Boolean(entry && editDate && editDate !== originalDate);

    // One entry per day — the same rule the past-entry form enforces.
    if (
      dateChanged &&
      entries.some((en) => en.id !== entryId && localDayKey(new Date(en.created_at)) === editDate)
    ) {
      alert("An entry already exists for that date.");
      return;
    }

    setEditSaving(true);
    const { error } = await supabase
      .from("gratitude_entries")
      .update({
        grateful_1: edit1.trim(),
        grateful_2: edit2.trim(),
        grateful_3: edit3.trim(),
        ...(dateChanged && entry ? { created_at: withLocalDate(entry.created_at, editDate) } : {}),
      })
      .eq("id", entryId);

    if (!error && dateChanged && user) {
      // The day's photos are filed by date, so they follow the entry.
      try {
        await moveDayMedia(supabase, user.id, originalDate, editDate);
      } catch (e) {
        alert("Entry saved, but its photos couldn't be moved: " + ((e as { message?: string })?.message || e));
      }
    }

    if (!error) {
      setEditingId(null);
      setEditDate("");
      setFetchedDay(null);
      setSaved(true);
      setTimeout(() => setSaved(false), 3000);
      await loadEntries();
      // The day view follows an entry that was moved to another date.
      if (dateChanged) setViewDay(editDate);
    } else {
      alert("Error saving: " + error.message);
    }
    setEditSaving(false);
  }

  async function handleAffirmation(approve: boolean) {
    if (!user || !todayAffirmation) return;

    // Check if this affirmation already exists for today.
    //
    // The bounds have to be instants, not bare "YYYY-MM-DD" strings: shown_at
    // is timestamptz, so Postgres reads a bare date as UTC midnight. For anyone
    // logging in the evening west of UTC that window sits a day off and never
    // matched, so every press inserted another row instead of updating today's.
    const now = new Date();
    const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const dayEnd = new Date(dayStart);
    dayEnd.setDate(dayEnd.getDate() + 1);
    const { data: existing } = await supabase
      .from("affirmations")
      .select("id")
      .eq("text", todayAffirmation)
      .gte("shown_at", dayStart.toISOString())
      .lt("shown_at", dayEnd.toISOString());

    if (existing && existing.length > 0) {
      await supabase
        .from("affirmations")
        .update({ approved: approve, dismissed: !approve })
        .eq("id", existing[0].id);
    } else {
      await supabase.from("affirmations").insert({
        user_id: user.id,
        text: todayAffirmation,
        approved: approve,
        dismissed: !approve,
      });
    }

    setAffirmationStatus(approve ? "approved" : "dismissed");
    // Update approved list locally without reloading (avoids timezone-based reset)
    if (approve) {
      setApprovedAffirmations(prev => {
        if (prev.some(a => a.text === todayAffirmation)) return prev;
        return [...prev, { id: 'temp', text: todayAffirmation, approved: true, dismissed: false, shown_at: new Date().toISOString() }];
      });
    } else {
      setApprovedAffirmations(prev => prev.filter(a => a.text !== todayAffirmation));
    }
  }

  async function handleSignOut() {
    await supabase.auth.signOut();
    router.push("/");
  }

  const greeting = (() => {
    const hour = new Date().getHours();
    if (hour < 12) return "Good morning";
    if (hour < 17) return "Good afternoon";
    return "Good evening";
  })();

  const name = user?.user_metadata?.full_name?.split(" ")[0] || "";

  // How many of today's three gratitude lines are logged (0/3 → 3/3).
  // Once today's entry is saved it's complete; otherwise count filled fields live.
  const todayCount = todayEntry
    ? 3
    : [grateful1, grateful2, grateful3].filter((s) => s.trim()).length;
  const entryDays = new Set([...entries.map((e) => localDayKey(new Date(e.created_at))), ...olderDays]);
  // Just saved, so today counts even if the reload after the save didn't land.
  if (celebrating) entryDays.add(todayKey);
  const streak = countStreak(entryDays);

  // Jokes are one account's, by request — the tab isn't there for anyone else,
  // and row-level security keeps the rows out of reach even if it were.
  const jokesOwner = ownsJokes(user?.email);
  const tabs: { key: Tab; label: string }[] = [
    { key: "journal", label: "Journal" },
    { key: "korean", label: "Korean" },
    { key: "meditations", label: "Meditations" },
    { key: "books", label: "Books" },
    // The quote calendar's layout — pointless to an account that never gets
    // the calendar (see skipsQuoteCalendar).
    ...(user && !skipsQuoteCalendar(user.email) ? [{ key: "quotes" as Tab, label: "Quotes" }] : []),
    ...(jokesOwner ? [{ key: "jokes" as Tab, label: "Jokes" }] : []),
  ];

  // One calendar, rendered in two places: a fixed sidebar on wide screens and
  // inline in the journal on phones, where there is no room for a sidebar. It's
  // sized for a phone first and squeezed back down at lg, where the same card
  // has to fit a 208px column.
  const calendarCard = (
      <div className="bg-[var(--surface)] rounded-2xl lg:rounded-xl p-4 lg:p-3 shadow-sm border border-[var(--border)]">
        <div className="flex items-center justify-between mb-2">
          <button
            onClick={() => setCalendarMonth(prev => {
              const d = new Date(prev.year, prev.month - 1, 1);
              return { year: d.getFullYear(), month: d.getMonth() };
            })}
            className="w-8 h-8 lg:w-6 lg:h-6 rounded-full flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--bg)] transition-colors text-base lg:text-xs"
          >
            ‹
          </button>
          <h3 className="text-sm lg:text-[11px] font-medium text-[var(--text)]">
            {new Date(calendarMonth.year, calendarMonth.month).toLocaleDateString('en-US', { month: 'short', year: 'numeric' })}
          </h3>
          <button
            onClick={() => {
              const now = new Date();
              if (calendarMonth.year < now.getFullYear() || (calendarMonth.year === now.getFullYear() && calendarMonth.month < now.getMonth())) {
                setCalendarMonth(prev => {
                  const d = new Date(prev.year, prev.month + 1, 1);
                  return { year: d.getFullYear(), month: d.getMonth() };
                });
              }
            }}
            className="w-8 h-8 lg:w-6 lg:h-6 rounded-full flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--bg)] transition-colors text-base lg:text-xs"
          >
            ›
          </button>
        </div>
        <div className="grid grid-cols-7 gap-1 lg:gap-px text-center">
          {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => (
            <div key={i} className="text-[10px] lg:text-[8px] text-[var(--text-muted)] font-medium py-0.5">{d}</div>
          ))}
          {(() => {
            const firstDay = new Date(calendarMonth.year, calendarMonth.month, 1).getDay();
            const daysInMonth = new Date(calendarMonth.year, calendarMonth.month + 1, 0).getDate();
            const todayStr2 = todayKey;
            const entryDateSet = new Set(entries.map(e => localDayKey(new Date(e.created_at))));
            const cells = [];
            for (let i = 0; i < firstDay; i++) cells.push(<div key={`blank-${i}`} />);
            for (let day = 1; day <= daysInMonth; day++) {
              const dateStr = `${calendarMonth.year}-${String(calendarMonth.month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
              const hasEntry = entryDateSet.has(dateStr);
              const isDayToday = dateStr === todayStr2;
              const isFuture = dateStr > todayStr2;
              const isSelected = dateStr === viewDay;
              cells.push(
                <button
                  key={day}
                  disabled={isFuture}
                  aria-label={formatDayKey(dateStr)}
                  aria-current={isSelected ? "date" : undefined}
                  onClick={() => {
                    goToDay(dateStr);
                    // On a phone the calendar sits below the day, so bring the
                    // day back into view.
                    if (window.matchMedia("(max-width: 1023px)").matches) {
                      window.scrollTo({ top: 0, behavior: "smooth" });
                    }
                  }}
                  className={`relative w-full aspect-square rounded-lg lg:rounded flex items-center justify-center transition-all ${
                    isSelected ? 'ring-2 ring-[var(--accent)] ' : ''
                  }${
                    isFuture ? 'text-[var(--text-muted)] opacity-25 cursor-default text-[13px] lg:text-[9px]' :
                    isDayToday ? 'font-bold text-[var(--accent)] text-[14px] lg:text-[10px]' :
                    hasEntry ? 'cursor-pointer hover:opacity-80 text-[14px] lg:text-[10px]' :
                    'cursor-pointer hover:bg-[var(--bg)] text-[var(--text-muted)] text-[13px] lg:text-[9px]'
                  }`}
                  style={hasEntry ? { backgroundColor: 'var(--pastel-sage)' } : undefined}
                >
                  {day}
                </button>
              );
            }
            return cells;
          })()}
        </div>
        <div className="flex items-center gap-3 lg:gap-2 mt-3 lg:mt-2 pt-2 border-t border-[var(--border)]">
          <span className="flex items-center gap-1 text-[10px] lg:text-[8px] text-[var(--text-muted)]">
            <span className="w-2 h-2 rounded-sm" style={{ backgroundColor: 'var(--pastel-sage)' }} /> Logged
          </span>
          <span className="flex items-center gap-1 text-[10px] lg:text-[8px] text-[var(--text-muted)]">
            <span className="font-bold text-[var(--accent)]">Today</span>
          </span>
          <span className="flex items-center gap-1 text-[10px] lg:text-[8px] text-[var(--text-muted)]">
            <span className="w-2 h-2 rounded-sm ring-1 ring-[var(--accent)]" /> Showing
          </span>
        </div>
      </div>
  );

  // Kept quotes, one per text. The table holds a row per showing, so the same
  // quote can be kept more than once — the count should be quotes, not rows.
  const savedQuotes = approvedQuotes.filter(
    (q, i) => approvedQuotes.findIndex((x) => x.text === q.text) === i
  );

  // Saved affirmations and quotes, shown in the gear (Settings) sheet. Built
  // here because the state and the remove handlers live on this page.
  const savedCollections = (
    <>
      {/* Approved Affirmations — always rendered, even when empty, so "none
          saved" can't be mistaken for "feature missing". */}
      <section className="space-y-3">
        <h3 className="text-xs text-[var(--text-muted)] tracking-widest uppercase">
          Your Affirmations ({approvedAffirmations.length})
        </h3>
        <div className="bg-[var(--surface)] rounded-2xl p-6 shadow-sm border border-[var(--border)]">
          {approvedAffirmations.length === 0 ? (
            <p className="text-sm text-[var(--text-muted)] leading-relaxed">
              Nothing kept yet. Press <span className="text-[var(--text)]">Keep in Rotation</span> on
              today&apos;s affirmation and it&apos;ll be here.
            </p>
          ) : (
            <div className="space-y-3">
              {approvedAffirmations.map((a) => (
                <div key={a.id} className="flex items-start gap-3 group">
                  <div className="w-2 h-2 rounded-full mt-1.5 shrink-0 bg-[var(--pastel-lavender)]" />
                  <p className="flex-1 text-sm text-[var(--text)] leading-relaxed italic">
                    {a.text}
                  </p>
                  <button
                    onClick={async () => {
                      await supabase
                        .from("affirmations")
                        .update({ dismissed: true, approved: false })
                        .eq("id", a.id);
                      await loadAffirmations();
                    }}
                    className="text-xs text-[var(--text-muted)] [@media(hover:hover)]:opacity-0 group-hover:opacity-100 hover:text-red-400 transition-all shrink-0"
                    title="Remove from rotation"
                  >
                    remove
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Approved Quotes — always rendered, same reasoning as above. */}
      <section className="space-y-3">
        <h3 className="text-xs text-[var(--text-muted)] tracking-widest uppercase">
          Your Quotes ({savedQuotes.length})
        </h3>
        <div className="bg-[var(--surface)] rounded-2xl p-6 shadow-sm border border-[var(--border)]">
          {savedQuotes.length === 0 ? (
            <p className="text-sm text-[var(--text-muted)] leading-relaxed">
              Nothing kept yet. Press <span className="text-[var(--text)]">Keep in Rotation</span> on
              today&apos;s quote and it&apos;ll be here.
            </p>
          ) : (
            <div className="space-y-4">
              {savedQuotes.map((q) => (
                <div key={q.id} className="flex items-start gap-3 group">
                  <div className="w-2 h-2 rounded-full mt-1.5 shrink-0 bg-[var(--pastel-rose)]" />
                  <div className="flex-1">
                    <p className="text-sm text-[var(--text)] leading-relaxed italic">
                      {q.text}
                    </p>
                    {q.author && (
                      <p className="text-xs text-[var(--text-muted)] mt-1">— {q.author}</p>
                    )}
                  </div>
                  <button
                    onClick={async () => {
                      await supabase
                        .from("quotes")
                        .update({ dismissed: true, approved: false })
                        .eq("text", q.text);
                      setApprovedQuotes((prev) => prev.filter((x) => x.text !== q.text));
                      const seen = new Set(seenQuotes).add(q.text);
                      setSeenQuotes(seen);
                      if (quote && quote.quote === q.text) {
                        showPopularQuote(seen, new Set(approvedQuotes.filter((x) => x.text !== q.text).map((x) => x.text)));
                      }
                    }}
                    className="text-xs text-[var(--text-muted)] [@media(hover:hover)]:opacity-0 group-hover:opacity-100 hover:text-red-400 transition-all shrink-0"
                    title="Remove from rotation"
                  >
                    remove
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
    </>
  );

  return (
    <main className="min-h-screen pb-tabbar md:pb-20">
      {/* Header — sticky, so the streak and sign-out stay reachable without
          scrolling back up, and inset past the notch in standalone mode. */}
      <header className="sticky top-0 z-30 bg-[var(--bg-frosted)] backdrop-blur-md pt-safe">
        <div className="flex items-center justify-between px-6 py-4 max-w-2xl mx-auto">
        <div>
          <p className="text-sm text-[var(--text-muted)]">
            {greeting}{name ? `, ${name}` : ""}
          </p>
          <h1 className="text-xl font-light text-[var(--text)]">
            Your Journal
          </h1>
        </div>
        <div className="flex items-center gap-4">
          {streak > 0 && (
            <span className="text-xs text-[var(--accent)] bg-[var(--pastel-rose)] px-3 py-1 rounded-full">
              {streak} day streak
            </span>
          )}
          <button
            onClick={handleSignOut}
            className="text-xs text-[var(--text-muted)] hover:text-[var(--text)] transition-colors"
          >
            Sign out
          </button>
          {/* Settings. What lives here is occasional housekeeping — bringing in a
              journal kept somewhere else — so it sits behind a gear rather than
              taking a tab of its own. */}
          <button
            onClick={() => setShowSettings(true)}
            aria-label="Settings"
            className="tap-scale text-[var(--text-muted)] hover:text-[var(--text)] transition-colors"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.6 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.6a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
            </svg>
          </button>
        </div>
        </div>
      </header>

      {/* Tab navigation. Two presentations of the same state: a pill row on
          desktop, and on phones a bottom bar, because the top of a tall screen
          is the one place a thumb can't comfortably reach. */}
      <nav className="hidden md:block max-w-2xl mx-auto px-6 mb-8">
        <div className="flex gap-1 p-1 bg-[var(--surface)] rounded-full border border-[var(--border)] w-fit mx-auto">
          {tabs.map((t) => (
            <button
              key={t.key}
              onClick={() => setTab(t.key)}
              className={`px-5 py-2 rounded-full text-sm transition-colors ${
                tab === t.key
                  ? "bg-[var(--accent)] text-white"
                  : "text-[var(--text-muted)] hover:text-[var(--text)]"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </nav>

      <InstallHint />

      <nav
        aria-label="Sections"
        className="md:hidden fixed bottom-0 inset-x-0 z-40 border-t border-[var(--border)] bg-[var(--surface-frosted)] backdrop-blur-md pb-safe"
      >
        <div
          className="flex items-stretch justify-around px-1 pt-1.5"
          style={{ minHeight: "var(--tabbar-height)" }}
        >
          {tabs.map((t) => {
            const active = tab === t.key;
            return (
              <button
                key={t.key}
                onClick={() => {
                  setTab(t.key);
                  // Switching tabs should land at the top of the new one, the
                  // way a native tab bar behaves.
                  window.scrollTo({ top: 0 });
                }}
                aria-current={active ? "page" : undefined}
                className={`tap-scale flex-1 flex flex-col items-center gap-1 pt-1 pb-1 rounded-xl ${
                  active ? "text-[var(--accent)]" : "text-[var(--text-muted)]"
                }`}
              >
                <TabIcon tab={t.key} active={active} />
                <span className="text-[10px] leading-none">{t.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* The books table needs the room; everything else reads better narrow. */}
      <div className={`${tab === "books" ? "max-w-6xl" : "max-w-2xl"} mx-auto px-6 space-y-10`}>

        {tab === "meditations" && <MeditationsTab />}

        {tab === "books" && user && <BooksTab userId={user.id} />}

        {tab === "quotes" && user && !skipsQuoteCalendar(user.email) && (
          <QuotesTab userId={user.id} onChange={loadQuotes} />
        )}

        {tab === "jokes" && jokesOwner && user && <JokesTab userId={user.id} />}

        {tab === "korean" && (
          <div className="space-y-8">
            {/* Add a phrase */}
            <section className="bg-[var(--surface)] rounded-2xl p-6 border border-[var(--border)]">
              <p className="text-[10px] text-[var(--text-muted)] tracking-widest uppercase mb-3">
                Add a Phrase
              </p>
              <form onSubmit={addPhrase} className="space-y-3">
                <input
                  type="text"
                  value={phraseKorean}
                  onChange={(e) => setPhraseKorean(e.target.value)}
                  placeholder="Korean phrase, e.g. 안녕하세요"
                  maxLength={200}
                  className="w-full px-4 py-2.5 rounded-xl bg-[var(--bg)] border border-[var(--border)] text-[var(--text)] text-sm outline-none focus:border-[var(--accent)] transition-colors"
                />
                <input
                  type="text"
                  value={phraseTranslation}
                  onChange={(e) => setPhraseTranslation(e.target.value)}
                  placeholder="Translation (stays hidden until you hold the phrase)"
                  maxLength={200}
                  className="w-full px-4 py-2.5 rounded-xl bg-[var(--bg)] border border-[var(--border)] text-[var(--text)] text-sm outline-none focus:border-[var(--accent)] transition-colors"
                />
                <button
                  type="submit"
                  disabled={!phraseKorean.trim()}
                  className="w-full py-2.5 rounded-full bg-[var(--accent)] text-white text-sm font-medium hover:bg-[var(--accent-hover)] transition-colors disabled:opacity-50"
                >
                  Save Phrase
                </button>
              </form>
            </section>

            {/* My phrases — hold to reveal the translation */}
            {savedPhrases.length > 0 && (
              <section className="bg-[var(--surface)] rounded-2xl p-6 border border-[var(--border)]">
                <div className="flex items-baseline justify-between mb-1">
                  <p className="text-[10px] text-[var(--text-muted)] tracking-widest uppercase">
                    My Phrases
                  </p>
                  <span className="text-xs text-[var(--text-muted)]">
                    {savedPhrases.length} {savedPhrases.length === 1 ? "phrase" : "phrases"}
                  </span>
                </div>
                <p className="text-[11px] text-[var(--text-muted)] mb-4">
                  Press and hold a phrase to reveal its translation.
                </p>
                <div className="space-y-2">
                  {savedPhrases.map((p) => {
                    const revealed = revealedPhraseId === p.id;
                    return (
                      <div
                        key={p.id}
                        className="flex items-center gap-3 py-2 border-b border-[var(--border)] last:border-0"
                      >
                        <button
                          onClick={() => speakKorean(p.korean)}
                          aria-label={`Play pronunciation of ${p.korean}`}
                          title="Play pronunciation"
                          className="w-7 h-7 shrink-0 rounded-full bg-[var(--bg)] hover:bg-[var(--pastel-sky)] flex items-center justify-center text-sm transition-colors"
                        >
                          🔊
                        </button>
                        <div
                          role="button"
                          tabIndex={0}
                          title="Hold to reveal translation"
                          className="flex-1 min-w-0 cursor-pointer select-none"
                          onPointerDown={() => setRevealedPhraseId(p.id)}
                          onPointerUp={() => setRevealedPhraseId(null)}
                          onPointerLeave={() =>
                            setRevealedPhraseId((cur) => (cur === p.id ? null : cur))
                          }
                          onPointerCancel={() => setRevealedPhraseId(null)}
                          onContextMenu={(e) => e.preventDefault()}
                        >
                          <p className="text-base text-[var(--text)]">{p.korean}</p>
                          <p className="text-sm mt-0.5 min-h-[1.25rem]">
                            {revealed ? (
                              <span className="text-[var(--text-muted)]">
                                {p.translation || "No translation saved"}
                              </span>
                            ) : (
                              <span className="text-[var(--text-muted)] opacity-40 italic">
                                Hold to reveal
                              </span>
                            )}
                          </p>
                        </div>
                        <button
                          onClick={() => removePhrase(p.id)}
                          aria-label={`Remove ${p.korean}`}
                          title="Remove"
                          className="text-[var(--text-muted)] hover:text-[var(--text)] text-lg leading-none transition-colors shrink-0"
                        >
                          ×
                        </button>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Words You've Learned — from the Word of the Day */}
            {learnedWords.length > 0 && (
              <section className="bg-[var(--surface)] rounded-2xl p-6 border border-[var(--border)]">
                <div className="flex items-baseline justify-between mb-4">
                  <p className="text-[10px] text-[var(--text-muted)] tracking-widest uppercase">
                    Words You&apos;ve Learned
                  </p>
                  <span className="text-xs text-[var(--text-muted)]">
                    {learnedWords.length} {learnedWords.length === 1 ? "word" : "words"}
                  </span>
                </div>
                <div className="space-y-2">
                  {learnedWords.map((w) => (
                    <div
                      key={w.hangul}
                      className="flex items-center gap-3 py-1.5 border-b border-[var(--border)] last:border-0"
                    >
                      <button
                        onClick={() => speakKorean(w.hangul)}
                        aria-label={`Play pronunciation of ${w.hangul}`}
                        title="Play pronunciation"
                        className="w-7 h-7 shrink-0 rounded-full bg-[var(--bg)] hover:bg-[var(--pastel-sky)] flex items-center justify-center text-sm transition-colors"
                      >
                        🔊
                      </button>
                      <span className="text-base text-[var(--text)] w-20 shrink-0">{w.hangul}</span>
                      <span className="text-xs text-[var(--text-muted)] italic w-24 shrink-0">{w.romanization}</span>
                      <span className="text-sm text-[var(--text)] flex-1">{w.meaning}</span>
                      <button
                        onClick={() => removeLearned(w.hangul)}
                        aria-label={`Remove ${w.hangul}`}
                        title="Remove"
                        className="text-[var(--text-muted)] hover:text-[var(--text)] text-lg leading-none transition-colors"
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}

        {tab === "journal" && <>

        {/* The day being shown. Everything down to the calendar belongs to
            it: arrows, a sideways swipe or the arrow keys step a day at a
            time, and the calendar below jumps anywhere. */}
        <div
          className="space-y-10"
          onTouchStart={onDayTouchStart}
          onTouchEnd={onDayTouchEnd}
        >

        <section className="flex items-center justify-between gap-3" aria-label="Day">
          <button
            onClick={() => goToDay(shiftDayKey(viewDay, -1))}
            aria-label="Previous day"
            className="tap-scale w-11 h-11 shrink-0 rounded-full bg-[var(--surface)] border border-[var(--border)] shadow-sm flex items-center justify-center text-xl text-[var(--text-muted)] hover:text-[var(--text)] transition-colors"
          >
            ‹
          </button>
          <div className="text-center min-w-0">
            <p className="text-[10px] text-[var(--text-muted)] tracking-widest uppercase">
              {relativeDayLabel(viewDay, todayKey)}
            </p>
            <h2 className="text-lg font-light text-[var(--text)] leading-snug" aria-live="polite">
              {formatDayKey(viewDay)}
            </h2>
            {!viewingToday && (
              <button
                onClick={() => goToDay(todayKey)}
                className="text-xs text-[var(--accent)] hover:underline mt-0.5"
              >
                Back to today
              </button>
            )}
          </div>
          <button
            onClick={() => goToDay(shiftDayKey(viewDay, 1))}
            disabled={viewingToday}
            aria-label="Next day"
            className="tap-scale w-11 h-11 shrink-0 rounded-full bg-[var(--surface)] border border-[var(--border)] shadow-sm flex items-center justify-center text-xl text-[var(--text-muted)] hover:text-[var(--text)] transition-colors disabled:opacity-30 disabled:cursor-default"
          >
            ›
          </button>
        </section>

        {viewingToday ? <>
        {/* Today's Quote + Affirmation, side by side */}
        <div className="grid sm:grid-cols-2 gap-4">

        {/* Today's Quote */}
        {quote && quoteStatus !== "dismissed" && (
          <section className="bg-[var(--pastel-rose)] rounded-2xl p-4 text-center">
            <p className="text-[10px] text-[var(--text-muted)] tracking-widest uppercase mb-2">
              Today&apos;s Quote
            </p>
            <p className="text-sm font-light text-[var(--text)] leading-relaxed italic">
              &ldquo;{quote.quote}&rdquo;
            </p>
            {quote.author && (
              <p className="text-[10px] text-[var(--text-muted)] mt-2 mb-3">
                — {quote.author}
              </p>
            )}
            {quoteStatus === "pending" ? (
              <div className="flex gap-2 justify-center mt-3">
                <button
                  onClick={() => handleQuote(true)}
                  disabled={quoteBusy}
                  className="disabled:opacity-60 px-4 py-1.5 rounded-full bg-[var(--accent)] text-white text-xs font-medium hover:bg-[var(--accent-hover)] transition-colors"
                >
                  Keep in Rotation
                </button>
                <button
                  onClick={() => handleQuote(false)}
                  disabled={quoteBusy}
                  className="disabled:opacity-60 px-4 py-1.5 rounded-full border border-[var(--border)] bg-white text-xs text-[var(--text-muted)] hover:text-[var(--text)] transition-colors"
                >
                  Remove
                </button>
              </div>
            ) : (
              <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium bg-[var(--pastel-sage)] text-[var(--text)] mt-2">
                ✓ Saved to your rotation
              </div>
            )}
          </section>
        )}

        {/* Daily Affirmation */}
        {todayAffirmation && (
          <section className="bg-[var(--pastel-lavender)] rounded-2xl p-4 text-center">
            <p className="text-[10px] text-[var(--text-muted)] tracking-widest uppercase mb-2">
              Today&apos;s Affirmation
            </p>
            <p className="text-sm font-light text-[var(--text)] leading-relaxed italic mb-3">
              &ldquo;{todayAffirmation}&rdquo;
            </p>
            {affirmationStatus === "pending" ? (
              <div className="flex gap-2 justify-center">
                <button
                  onClick={() => handleAffirmation(true)}
                  className="px-4 py-1.5 rounded-full bg-[var(--accent)] text-white text-xs font-medium hover:bg-[var(--accent-hover)] transition-colors"
                >
                  Keep in Rotation
                </button>
                <button
                  onClick={() => handleAffirmation(false)}
                  className="px-4 py-1.5 rounded-full border border-[var(--border)] bg-white text-xs text-[var(--text-muted)] hover:text-[var(--text)] transition-colors"
                >
                  Remove
                </button>
              </div>
            ) : (
              <div className="flex flex-col items-center gap-1.5">
                <div className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium ${
                  affirmationStatus === "approved"
                    ? "bg-[var(--pastel-sage)] text-[var(--text)]"
                    : "bg-[var(--bg)] text-[var(--text-muted)]"
                }`}>
                  {affirmationStatus === "approved" ? "✓ Saved to your rotation" : "✗ Removed from circulation"}
                </div>
                <p className="text-[10px] text-[var(--text-muted)]">A new affirmation will appear tomorrow</p>
              </div>
            )}
          </section>
        )}

        </div>
        </> : (dayQuote || dayAffirmation) && (
          // A past day shows what it was shown, read-only — the verdicts were
          // made on the day and live in Settings now.
          <div className="grid sm:grid-cols-2 gap-4">
            {dayQuote && (
              <section className="bg-[var(--pastel-rose)] rounded-2xl p-4 text-center">
                <p className="text-[10px] text-[var(--text-muted)] tracking-widest uppercase mb-2">
                  Quote of the Day
                </p>
                <p className="text-sm font-light text-[var(--text)] leading-relaxed italic">
                  &ldquo;{dayQuote.text}&rdquo;
                </p>
                {dayQuote.author && (
                  <p className="text-[10px] text-[var(--text-muted)] mt-2">— {dayQuote.author}</p>
                )}
                {dayQuote.status === "approved" && (
                  <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[10px] font-medium bg-[var(--pastel-sage)] text-[var(--text)] mt-3">
                    ✓ In your rotation
                  </div>
                )}
              </section>
            )}
            {dayAffirmation && (
              <section className="bg-[var(--pastel-lavender)] rounded-2xl p-4 text-center">
                <p className="text-[10px] text-[var(--text-muted)] tracking-widest uppercase mb-2">
                  Affirmation of the Day
                </p>
                <p className="text-sm font-light text-[var(--text)] leading-relaxed italic">
                  &ldquo;{dayAffirmation.text}&rdquo;
                </p>
                {dayAffirmation.approved && !dayAffirmation.dismissed && (
                  <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[10px] font-medium bg-[var(--pastel-sage)] text-[var(--text)] mt-3">
                    ✓ In your rotation
                  </div>
                )}
              </section>
            )}
          </div>
        )}

        {/* Today's Joke — only ever one that's been rated SFW, and only for the
            accounts set up to receive one. */}
        {dailyJoke && (
          <section className="bg-[var(--pastel-sky)] rounded-2xl p-5 text-center">
            <p className="text-[10px] text-[var(--text-muted)] tracking-widest uppercase mb-2">
              {viewingToday ? "Today's Joke" : "Joke of the Day"}
            </p>
            <p className="text-sm font-light text-[var(--text)] leading-relaxed whitespace-pre-wrap">
              {dailyJoke.text}
            </p>
            {dailyJoke.punchline && (
              <p className="text-sm font-light text-[var(--text)] leading-relaxed whitespace-pre-wrap mt-2">
                {dailyJoke.punchline}
              </p>
            )}
          </section>
        )}

        {/* No joke today — offer a dad joke to save or throw away instead. */}
        {user && viewingToday && !dailyJoke && jokeCheckedFor === todayKey && (
          <DadJokeCard userId={user.id} todayKey={todayKey} />
        )}

        {/* On this day — a month ago and a year ago, side by side */}
        {(throwbacks.monthAgo || throwbacks.yearAgo ||
          throwbackMedia.monthAgo.length > 0 || throwbackMedia.yearAgo.length > 0) && (
          <section className="bg-[var(--pastel-amber)] rounded-2xl p-6">
            <p className="text-xs text-[var(--text-muted)] tracking-widest uppercase mb-4">
              On This Day
            </p>
            <div className="grid sm:grid-cols-2 gap-6 sm:divide-x divide-[var(--border)]">
              {[
                { label: viewingToday ? "A Month Ago Today" : "A Month Before", entry: throwbacks.monthAgo, media: throwbackMedia.monthAgo },
                { label: viewingToday ? "A Year Ago Today" : "A Year Before", entry: throwbacks.yearAgo, media: throwbackMedia.yearAgo },
              ].map(({ label, entry, media }, col) => (
                <div key={label} className={col === 1 ? "sm:pl-6" : ""}>
                  <p className="text-[10px] text-[var(--text-muted)] tracking-widest uppercase mb-1">
                    {label}
                  </p>
                  {entry ? (
                    <>
                      <p className="text-xs text-[var(--text-muted)] mb-3">
                        {formatDate(entry.created_at)}
                      </p>
                      <div className="space-y-3">
                        {[entry.grateful_1, entry.grateful_2, entry.grateful_3].map(
                          (text, i) => (
                            <div key={i} className="flex items-start gap-3">
                              <div
                                className="w-2 h-2 rounded-full mt-1.5 shrink-0"
                                style={{ backgroundColor: PASTEL_COLORS[i] }}
                              />
                              <p className="text-sm text-[var(--text)] leading-relaxed italic">
                                {text}
                              </p>
                            </div>
                          )
                        )}
                      </div>
                    </>
                  ) : !media.length ? (
                    <p className="text-sm text-[var(--text-muted)] italic mt-2">
                      No entry from this day.
                    </p>
                  ) : null}
                  {media.length > 0 && (
                    <div className="mt-3">
                      <MediaGrid media={media} />
                    </div>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}

        {user && viewingToday && <TodayMediaCard userId={user.id} todayKey={todayKey} />}

        {/* The day's entry: read it or edit it if there is one; otherwise the
            form — tonight's for today, a catch-up one for a past day. */}
        {dayEntry ? (
          <section
            id={`entry-${dayEntry.id}`}
            className="bg-[var(--surface)] rounded-2xl p-6 sm:p-8 shadow-sm border border-[var(--border)]"
          >
            <div className="flex items-center justify-between gap-4 mb-5">
              <h2 className="text-lg font-light text-[var(--text)]">
                {viewingToday ? "Today's Reflection" : "Reflection"}
              </h2>
              <div className="flex items-center gap-3 shrink-0">
                <span className="inline-flex items-center gap-1 text-xs font-medium text-[var(--accent)] bg-[var(--pastel-rose)] px-3 py-1 rounded-full">
                  3/3 logged
                </span>
                {editingId !== dayEntry.id && (
                  <button
                    onClick={() => startEditing(dayEntry)}
                    className="text-xs text-[var(--accent)] hover:underline"
                  >
                    Edit
                  </button>
                )}
              </div>
            </div>

                {editingId === dayEntry.id ? (
                  <div className="space-y-3">
                    <div>
                      <span className="text-xs text-[var(--text-muted)] block mb-1">Date</span>
                      <input
                        type="date"
                        value={editDate}
                        onChange={(e) => setEditDate(e.target.value)}
                        max={localDayKey(new Date())}
                        className="px-4 py-2.5 rounded-xl bg-[var(--bg)] border border-[var(--border)] text-[var(--text)] text-sm outline-none focus:border-[var(--accent)] transition-colors w-full"
                      />
                      {editDate &&
                        editDate !== localDayKey(new Date(dayEntry.created_at)) &&
                        entryDates.has(editDate) && (
                          <p className="text-xs text-red-400 mt-1">An entry already exists for this date.</p>
                        )}
                    </div>
                    {[
                      { value: edit1, setter: setEdit1, idx: 0 },
                      { value: edit2, setter: setEdit2, idx: 1 },
                      { value: edit3, setter: setEdit3, idx: 2 },
                    ].map(({ value, setter, idx }) => (
                      <div key={idx} className="flex items-start gap-3">
                        <div
                          className="w-2 h-2 rounded-full mt-3.5 shrink-0"
                          style={{ backgroundColor: PASTEL_COLORS[idx] }}
                        />
                        <textarea
                          value={value}
                          onChange={(e) => setter(e.target.value)}
                          rows={2}
                          className="flex-1 px-4 py-3 rounded-xl bg-[var(--bg)] border border-[var(--border)] text-[var(--text)] text-sm outline-none focus:border-[var(--accent)] transition-colors resize-none leading-relaxed"
                        />
                      </div>
                    ))}
                    <div className="flex gap-3 pt-2">
                      <button
                        onClick={() => saveEdit(dayEntry.id)}
                        disabled={
                          editSaving ||
                          !editDate ||
                          (editDate !== localDayKey(new Date(dayEntry.created_at)) &&
                            entryDates.has(editDate))
                        }
                        className="flex-1 py-2.5 rounded-full bg-[var(--accent)] text-white text-sm font-medium hover:bg-[var(--accent-hover)] transition-colors disabled:opacity-50"
                      >
                        {editSaving ? "Saving..." : "Save Changes"}
                      </button>
                      <button
                        onClick={cancelEditing}
                        className="px-6 py-2.5 rounded-full border border-[var(--border)] text-sm text-[var(--text-muted)] hover:text-[var(--text)] transition-colors"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {[dayEntry.grateful_1, dayEntry.grateful_2, dayEntry.grateful_3].map(
                      (text, i) => (
                        <div key={i} className="flex items-start gap-3">
                          <div
                            className="w-2 h-2 rounded-full mt-1.5 shrink-0"
                            style={{ backgroundColor: PASTEL_COLORS[i] }}
                          />
                          <p className="text-sm text-[var(--text)] leading-relaxed">
                            {text}
                          </p>
                        </div>
                      )
                    )}
                  </div>
                )}
            {/* Photos upload as soon as they're picked — they're files, not
                part of the text Save/Cancel governs. Today's have their own
                card above. */}
            {user && !viewingToday && (
              <EntryMedia
                key={viewDay}
                userId={user.id}
                day={viewDay}
                editing={editingId === dayEntry.id}
              />
            )}
          </section>
        ) : viewingToday ? (
          <section className="bg-[var(--surface)] rounded-2xl p-8 shadow-sm border border-[var(--border)]">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-lg font-light text-[var(--text)] mb-1">
                  Tonight&apos;s Reflection
                </h2>
                <p className="text-xs text-[var(--text-muted)] mb-6">
                  What are three things you&apos;re grateful for today?
                </p>
              </div>
              <span
                className="shrink-0 flex items-center gap-1 text-xs font-medium text-[var(--accent)] bg-[var(--pastel-rose)] px-3 py-1 rounded-full"
                title="Gratitude logged today"
              >
                {todayCount}/3 logged
              </span>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              {[
                { value: grateful1, setter: setGrateful1, idx: 0 },
                { value: grateful2, setter: setGrateful2, idx: 1 },
                { value: grateful3, setter: setGrateful3, idx: 2 },
              ].map(({ value, setter, idx }) => (
                <div key={idx} className="flex items-start gap-3">
                  <div
                    className="w-2 h-2 rounded-full mt-3.5 shrink-0"
                    style={{ backgroundColor: PASTEL_COLORS[idx] }}
                  />
                  <textarea
                    value={value}
                    onChange={(e) => setter(e.target.value)}
                    placeholder={PLACEHOLDERS[idx]}
                    required
                    rows={2}
                    className="flex-1 px-4 py-3 rounded-xl bg-[var(--bg)] border border-[var(--border)] text-[var(--text)] text-sm outline-none focus:border-[var(--accent)] transition-colors resize-none leading-relaxed"
                  />
                </div>
              ))}

              <div className="pt-2">
                <button
                  type="submit"
                  disabled={saving}
                  className="w-full py-3 rounded-full bg-[var(--accent)] text-white text-sm font-medium tracking-wide hover:bg-[var(--accent-hover)] transition-colors disabled:opacity-50"
                >
                  {saving ? "Saving..." : "Save Today's Gratitude"}
                </button>
              </div>
            </form>
          </section>
        ) : dayEntry === undefined ? (
          <section className="bg-[var(--surface)] rounded-2xl p-8 shadow-sm border border-[var(--border)] text-center">
            <p className="text-xs text-[var(--text-muted)]">Loading this day…</p>
          </section>
        ) : (
          <section className="bg-[var(--surface)] rounded-2xl p-8 shadow-sm border border-[var(--border)]">
            <h2 className="text-lg font-light text-[var(--text)] mb-1">
              Nothing logged this day
            </h2>
            <p className="text-xs text-[var(--text-muted)] mb-6">
              Fill it in — what were three things you were grateful for?
            </p>
            <form onSubmit={handlePastSubmit} className="space-y-4">
              {[
                { value: past1, setter: setPast1, idx: 0 },
                { value: past2, setter: setPast2, idx: 1 },
                { value: past3, setter: setPast3, idx: 2 },
              ].map(({ value, setter, idx }) => (
                <div key={idx} className="flex items-start gap-3">
                  <div
                    className="w-2 h-2 rounded-full mt-3.5 shrink-0"
                    style={{ backgroundColor: PASTEL_COLORS[idx] }}
                  />
                  <textarea
                    value={value}
                    onChange={(e) => setter(e.target.value)}
                    placeholder={PLACEHOLDERS[idx]}
                    required
                    rows={2}
                    className="flex-1 px-4 py-3 rounded-xl bg-[var(--bg)] border border-[var(--border)] text-[var(--text)] text-sm outline-none focus:border-[var(--accent)] transition-colors resize-none leading-relaxed"
                  />
                </div>
              ))}

              <button
                type="submit"
                disabled={pastSaving}
                className="w-full py-3 rounded-full bg-[var(--accent)] text-white text-sm font-medium tracking-wide hover:bg-[var(--accent-hover)] transition-colors disabled:opacity-50"
              >
                {pastSaving ? "Saving..." : "Save This Day's Gratitude"}
              </button>
            </form>
            {user && <EntryMedia key={viewDay} userId={user.id} day={viewDay} editing />}
          </section>
        )}

        {/* Korean word of the day */}
        <section className="bg-[var(--pastel-sky)] rounded-2xl p-5">
          <p className="text-[10px] text-[var(--text-muted)] tracking-widest uppercase mb-3">
            Korean Word of the Day
          </p>
          <div className="flex items-center gap-4">
            {/* Left: word + audio */}
            <div className="flex items-center gap-2 shrink-0">
              <p className="text-3xl font-light text-[var(--text)] leading-tight">
                {koreanWord.hangul}
              </p>
              <button
                onClick={() => speakKorean(koreanWord.hangul)}
                aria-label="Play pronunciation"
                title="Play pronunciation"
                className="w-8 h-8 rounded-full bg-white/70 hover:bg-white flex items-center justify-center text-base transition-colors"
              >
                🔊
              </button>
            </div>
            {/* Right: details */}
            <div className="flex-1 min-w-0">
              <p className="text-xs text-[var(--text-muted)] italic">
                {koreanWord.romanization}
              </p>
              <p className="text-xs text-[var(--text)] mt-0.5">
                <span className="text-[var(--text-muted)]">Say it: </span>{koreanWord.sound}
              </p>
              <div className="flex items-center gap-3 mt-2">
                {meaningRevealed || !viewingToday ? (
                  <>
                    <p className="text-sm text-[var(--text)]">{koreanWord.meaning}</p>
                    <button
                      onClick={toggleLearned}
                      className={`px-4 py-1.5 rounded-full text-xs font-medium shrink-0 transition-colors ${
                        isLearned
                          ? "bg-[var(--pastel-sage)] text-[var(--text)]"
                          : "bg-[var(--accent)] text-white hover:bg-[var(--accent-hover)]"
                      }`}
                    >
                      {isLearned ? "✓ Learned" : "Mark as learned"}
                    </button>
                  </>
                ) : (
                  <button
                    onClick={revealMeaning}
                    className="px-4 py-1.5 rounded-full border border-[var(--border)] bg-white text-xs text-[var(--text-muted)] hover:text-[var(--text)] transition-colors"
                  >
                    Tap to reveal meaning
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Type a phrase → Claude translates + breaks it down. A tool, not
              part of the day's record, so it lives on today only. */}
          {viewingToday && (
          <div className="mt-5 pt-5 border-t border-white/40">
            <p className="text-[10px] text-[var(--text-muted)] tracking-widest uppercase mb-3">
              Translate a Phrase
            </p>
            <form onSubmit={submitPhrase} className="flex gap-2">
              <input
                type="text"
                value={phraseInput}
                onChange={(e) => setPhraseInput(e.target.value)}
                placeholder="Type an English phrase, e.g. “Where is the bathroom?”"
                maxLength={200}
                className="flex-1 px-4 py-2.5 rounded-xl bg-white/70 border border-white text-[var(--text)] text-sm outline-none focus:border-[var(--accent)] transition-colors"
              />
              <button
                type="submit"
                disabled={phraseLoading || !phraseInput.trim()}
                className="px-4 py-2.5 rounded-xl bg-[var(--accent)] text-white text-sm font-medium hover:bg-[var(--accent-hover)] transition-colors disabled:opacity-50 shrink-0"
              >
                {phraseLoading ? "…" : "Translate"}
              </button>
            </form>

            {phraseError && (
              <p className="text-xs text-red-400 mt-3">{phraseError}</p>
            )}

            {phraseResult && (
              <div className="mt-4 space-y-4">
                {/* Whole phrase — formal & informal registers */}
                {phraseResult.formal && phraseResult.informal ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {[
                      { label: "Formal", reg: phraseResult.formal },
                      { label: "Informal", reg: phraseResult.informal },
                      ...(phraseResult.slang
                        ? [{ label: "Slang", reg: phraseResult.slang }]
                        : []),
                    ].map(({ label, reg }) => (
                      <div key={label} className="bg-white/50 rounded-xl p-3">
                        <p className="text-[10px] text-[var(--text-muted)] tracking-widest uppercase mb-1.5">
                          {label}
                        </p>
                        <div className="flex items-center gap-2">
                          <p className="text-xl font-light text-[var(--text)] leading-tight">
                            {reg.hangul}
                          </p>
                          <button
                            onClick={() => speakKorean(reg.hangul)}
                            aria-label={`Play ${label.toLowerCase()} pronunciation`}
                            title="Play pronunciation"
                            className="w-7 h-7 rounded-full bg-white/70 hover:bg-white flex items-center justify-center text-sm transition-colors shrink-0"
                          >
                            🔊
                          </button>
                        </div>
                        <p className="text-xs text-[var(--text-muted)] italic mt-0.5">
                          {reg.romanization}
                        </p>
                        <p className="text-[11px] text-[var(--text-muted)] mt-1.5">
                          {reg.note}
                        </p>
                      </div>
                    ))}
                  </div>
                ) : (
                  <>
                    <div className="flex items-center gap-2">
                      <p className="text-2xl font-light text-[var(--text)] leading-tight">
                        {phraseResult.hangul}
                      </p>
                      <button
                        onClick={() => speakKorean(phraseResult.hangul)}
                        aria-label="Play pronunciation"
                        title="Play pronunciation"
                        className="w-8 h-8 rounded-full bg-white/70 hover:bg-white flex items-center justify-center text-base transition-colors shrink-0"
                      >
                        🔊
                      </button>
                    </div>
                    <p className="text-xs text-[var(--text-muted)] italic -mt-2">
                      {phraseResult.romanization}
                    </p>
                  </>
                )}

                {/* Word-by-word */}
                <div className="space-y-2">
                  {phraseResult.words.map((w, i) => (
                    <div
                      key={i}
                      className="flex items-start gap-3 py-1.5 border-b border-white/40 last:border-0"
                    >
                      <button
                        onClick={() => speakKorean(w.hangul)}
                        aria-label={`Play pronunciation of ${w.hangul}`}
                        title="Play pronunciation"
                        className="w-7 h-7 shrink-0 rounded-full bg-white/60 hover:bg-white flex items-center justify-center text-sm transition-colors"
                      >
                        🔊
                      </button>
                      <div className="min-w-0">
                        <p className="text-base text-[var(--text)]">
                          {w.hangul}{" "}
                          <span className="text-xs text-[var(--text-muted)] italic">
                            {w.romanization}
                          </span>{" "}
                          <span className="text-sm text-[var(--text)]">— {w.meaning}</span>
                        </p>
                        <p className="text-xs text-[var(--text)]">
                          <span className="text-[var(--text-muted)]">Say it: </span>
                          {w.sound}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Whole-phrase tip */}
                <p className="text-xs text-[var(--text)]">
                  <span className="text-[var(--text-muted)]">Whole phrase: </span>
                  {phraseResult.wholeTip}
                </p>

                {/* Example */}
                <div className="bg-white/50 rounded-xl p-3">
                  <p className="text-sm text-[var(--text)]">{phraseResult.example.korean}</p>
                  <p className="text-xs text-[var(--text-muted)] italic mt-0.5">
                    {phraseResult.example.english}
                  </p>
                </div>
              </div>
            )}
          </div>
          )}
        </section>

        </div>

        {saved && (
          <div className="fixed right-6 bottom-[calc(var(--tabbar-height)+var(--safe-bottom)+1rem)] md:bottom-6 bg-[var(--pastel-sage)] text-[var(--text)] text-sm px-5 py-2.5 rounded-full shadow-md">
            Saved
          </div>
        )}

        {/* Month at a glance, below the day on every day. The desktop build
            parks it in a fixed sidebar, which is hidden below lg — so on a
            phone the same card goes inline here. */}
        <div className="lg:hidden">{calendarCard}</div>

        </>}
      </div>

      {/* Calendar — fixed right sidebar on desktop; the phone build renders
          the same card inline inside the journal tab. */}
      {tab === "journal" && (
        <div className="fixed top-24 right-6 w-52 hidden lg:block">{calendarCard}</div>
      )}

      {celebrating && (
        <StreakCelebration streak={streak} days={entryDays} onClose={closeCelebration} />
      )}

      {showSettings && user && (
        <SettingsSheet
          userId={user.id}
          onClose={() => setShowSettings(false)}
          onImported={loadEntries}
          saved={savedCollections}
        />
      )}
    </main>
  );
}
