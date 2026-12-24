// A year of the journal in numbers, for Prep Day's Year in Review page. Counts,
// plus the single words that came up most — never an entry itself.
//
// Pure, so it can be checked on its own; api/year-review does the reading.

export type EntryRow = { grateful_1: string | null; grateful_2: string | null; grateful_3: string | null; created_at: string };
export type MeditationRow = { length_minutes: number | null; completed_at: string };

const ET = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" });
/** The Eastern calendar day of a moment, as the dashboard counts days. */
export const etDay = (d: Date) => ET.format(d);

const nextDay = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);

// Words that say nothing about what the day held.
const STOP = new Set(
  ("a about after again all also always am an and any are as at back be because been before being but by can could day days did do does doing down each even every feel feeling few for from " +
    "get getting go going good got grateful gratitude great had happy has have having he her here him his how i if in into is it its just last like little lot lots made make making me more most much my " +
    "myself new nice no not now of off on one only or other our out over really she so some something still such take than thank thankful that the their them then there these they thing things this " +
    "those though through time to today together tomorrow tonight too two up us very was way we well went were what when where which while who will with working would yesterday you your able").split(" "),
);

/** The words most days had in common: how many DAYS each came up, so one long
 *  entry about a dog doesn't outvote a month of short ones. */
export function topWords(byDay: Map<string, string>, limit = 12, minDays = 3) {
  const days = new Map<string, number>();
  byDay.forEach((text) => {
    const words = text.toLowerCase().replace(/[’']s\b/g, "").match(/[a-zà-ɏ]{3,}|[가-힣]{2,}/g) || [];
    Array.from(new Set(words)).forEach((w) => {
      if (!STOP.has(w)) days.set(w, (days.get(w) || 0) + 1);
    });
  });
  return Array.from(days, ([word, count]) => ({ word, days: count }))
    .filter((w) => w.days >= minDays)
    .sort((a, b) => b.days - a.days || a.word.localeCompare(b.word))
    .slice(0, limit);
}

export function longestRun(days: Set<string>) {
  let best = { days: 0, start: "", end: "" };
  let start = "";
  let prev = "";
  let run = 0;
  Array.from(days).sort().forEach((d) => {
    if (prev && nextDay(prev) === d) run += 1;
    else { run = 1; start = d; }
    prev = d;
    if (run > best.days) best = { days: run, start, end: d };
  });
  return best.days ? best : null;
}

export function gratitudeYear(opts: { entries: EntryRow[]; meditations: MeditationRow[] | null; mediaDays: string[] | null; year: number }) {
  const { entries, meditations, mediaDays, year } = opts;
  const inYear = (day: string) => day.startsWith(`${year}-`);
  const months: number[] = Array(12).fill(0);
  const byDay = new Map<string, string>();
  let lines = 0;
  for (const e of entries) {
    const day = etDay(new Date(e.created_at));
    if (!inYear(day)) continue;
    const written = [e.grateful_1, e.grateful_2, e.grateful_3].map((s) => (s || "").trim()).filter(Boolean);
    if (!written.length) continue;
    lines += written.length;
    if (!byDay.has(day)) months[Number(day.slice(5, 7)) - 1] += 1;
    byDay.set(day, `${byDay.get(day) || ""} ${written.join(" ")}`);
  }
  const days = new Set(Array.from(byDay.keys()));
  const sat = meditations && meditations.filter((m) => inYear(etDay(new Date(m.completed_at))));
  return {
    days: days.size,
    lines,
    months,
    firstDay: Array.from(days).sort()[0] || null,
    longestStreak: longestRun(days),
    topWords: topWords(byDay),
    // null, not 0, when they couldn't be read.
    meditations: sat ? sat.length : null,
    meditationMinutes: sat ? sat.reduce((s, m) => s + (Number(m.length_minutes) || 0), 0) : null,
    photoDays: mediaDays ? new Set(mediaDays.filter(inYear)).size : null,
  };
}
