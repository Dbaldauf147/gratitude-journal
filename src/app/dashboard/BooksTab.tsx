"use client";

import { Fragment, useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { createClient } from "@/lib/supabase";
import { localDayKey } from "@/lib/streak";

// The reading list: what's being read, what's next, and everything read before,
// as one sortable table.

const STATUSES = ["To buy", "Bought", "Reading", "Finished", "Partially Finished", "Abandoned"] as const;
type Status = (typeof STATUSES)[number];
const RATINGS = ["10", "Great", "OK", "Bad"] as const;
type Rating = (typeof RATINGS)[number];

interface Book {
  id: string;
  title: string;
  category: string | null;
  status: Status;
  rating: Rating | null;
  date_finished: string | null; // YYYY-MM-DD
  date_added: string | null;
  portion_read: number | null;
  notes: string | null;
  created_at: string;
}

type BookFields = Omit<Book, "id" | "created_at">;

const SHELVES: { key: string; label: string; statuses: readonly Status[] }[] = [
  { key: "all", label: "All", statuses: STATUSES },
  { key: "reading", label: "Reading", statuses: ["Reading"] },
  { key: "next", label: "Up next", statuses: ["To buy", "Bought"] },
  { key: "finished", label: "Finished", statuses: ["Finished"] },
  { key: "unfinished", label: "Didn't finish", statuses: ["Partially Finished", "Abandoned"] },
];

const isUnread = (s: Status) => s === "To buy" || s === "Bought";
const isUnfinished = (s: Status) => s === "Partially Finished" || s === "Abandoned";
/** Finished or put down: the statuses that have an end date and a rating. */
const isOver = (s: Status) => s === "Finished" || isUnfinished(s);

const RATING_STYLE: Record<Rating, string> = {
  "10": "bg-[var(--pastel-sage)]",
  Great: "bg-[var(--pastel-sage)]",
  OK: "bg-[var(--pastel-amber)]",
  Bad: "bg-[var(--pastel-rose)]",
};
const ratingLabel = (r: Rating) => (r === "10" ? "10/10" : r);

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** Read off the string: new Date("2025-09-21") is UTC and shows the day before in the US. */
function formatDay(day: string) {
  const [y, m, d] = day.split("-").map(Number);
  return `${MONTHS[m - 1]} ${d}, ${y}`;
}

const problem = (what: string, error: { code?: string; message?: string }) =>
  error.code === "PGRST205" || error.code === "42P01"
    ? "The books table isn't in Supabase yet. Run scripts/create-books.sql in the SQL Editor, then reload."
    : `Couldn't ${what}: ${error.message || "check your connection and try again."}`;

type SortKey = "title" | "category" | "status" | "rating" | "date_finished" | "date_added" | "notes";
type Sort = { key: SortKey; desc: boolean };

const COLUMNS: { key: SortKey; label: string; width: string }[] = [
  { key: "title", label: "Book", width: "w-56" },
  { key: "category", label: "Category", width: "w-36" },
  { key: "status", label: "Status", width: "w-32" },
  { key: "rating", label: "Rating", width: "w-20" },
  { key: "date_finished", label: "Finished", width: "w-28" },
  { key: "date_added", label: "Added", width: "w-28" },
  { key: "notes", label: "Notes", width: "w-40" },
];

/** Dates and ratings are most useful from the top down; text reads A to Z. */
const startsDesc = (key: SortKey) => key === "date_finished" || key === "date_added" || key === "rating";

/** What a column sorts on. Ratings and statuses go by meaning, not spelling. */
function sortValue(b: Book, key: SortKey): string {
  if (key === "rating") return b.rating ? String(RATINGS.length - RATINGS.indexOf(b.rating)) : "";
  if (key === "status") return String(STATUSES.indexOf(b.status));
  return b[key] || "";
}

const compare = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "base", numeric: true });

/** Before a column is chosen: reading now, then what's next, then the most recently finished. */
const DEFAULT_RANK: Record<Status, number> = {
  Reading: 0,
  Bought: 1,
  "To buy": 2,
  Finished: 3,
  "Partially Finished": 3,
  Abandoned: 3,
};

function sortBooks(books: Book[], sort: Sort | null): Book[] {
  return [...books].sort((a, b) => {
    if (sort) {
      const x = sortValue(a, sort.key);
      const y = sortValue(b, sort.key);
      // Blanks stay at the bottom whichever way the column is sorted.
      if (!x !== !y) return x ? -1 : 1;
      const order = compare(x, y);
      if (order) return sort.desc ? -order : order;
    }
    return (
      DEFAULT_RANK[a.status] - DEFAULT_RANK[b.status] ||
      (b.date_finished || "").localeCompare(a.date_finished || "") ||
      (b.date_added || "").localeCompare(a.date_added || "") ||
      a.created_at.localeCompare(b.created_at)
    );
  });
}

/** Notes as typed, with any web address tappable. */
function Notes({ text }: { text: string }) {
  return (
    <p className="whitespace-pre-wrap break-words">
      {text.split(/(https?:\/\/\S+)/).map((part, i) =>
        /^https?:\/\//.test(part) ? (
          <a
            key={i}
            href={part}
            target="_blank"
            rel="noopener noreferrer"
            className="underline hover:text-[var(--text)]"
          >
            {part.split("/")[2].replace(/^www\./, "")}
          </a>
        ) : (
          part
        )
      )}
    </p>
  );
}

const FIELD =
  "w-full rounded-xl bg-[var(--bg)] border border-[var(--border)] px-4 py-2.5 md:text-sm text-[var(--text)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)]";
/** The title stays put while the other columns scroll sideways on a phone. */
const STICKY = "sticky left-0 z-10 bg-[var(--surface)] max-md:w-40";
const LABEL = "block text-[11px] text-[var(--text-muted)] mb-1";

function BookForm({
  book,
  categories,
  submitLabel,
  onSave,
  onCancel,
}: {
  book?: Book;
  categories: string[];
  submitLabel: string;
  /** Resolves true once saved. */
  onSave: (fields: BookFields) => Promise<boolean>;
  onCancel?: () => void;
}) {
  const [title, setTitle] = useState(book?.title || "");
  const [category, setCategory] = useState(book?.category || "");
  const [status, setStatus] = useState<Status>(book?.status || "To buy");
  const [rating, setRating] = useState<Rating | "">(book?.rating || "");
  const [finished, setFinished] = useState(book?.date_finished || "");
  const [portion, setPortion] = useState(book?.portion_read ? String(Math.round(book.portion_read * 100)) : "");
  const [notes, setNotes] = useState(book?.notes || "");
  const [saving, setSaving] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!title.trim() || saving) return;
    setSaving(true);
    const ok = await onSave({
      title: title.trim(),
      category: category.trim() || null,
      status,
      rating: isOver(status) ? rating || null : null,
      date_finished: isOver(status) ? finished || null : null,
      date_added: book ? book.date_added : localDayKey(new Date()),
      portion_read: isUnfinished(status) ? (portion ? Number(portion) / 100 : null) : status === "Finished" ? 1 : null,
      notes: notes.trim() || null,
    });
    setSaving(false);
    if (ok && !book) {
      setTitle("");
      setCategory("");
      setStatus("To buy");
      setRating("");
      setFinished("");
      setPortion("");
      setNotes("");
    }
  }

  return (
    <form onSubmit={submit} className="space-y-3">
      <label className="block">
        <span className={LABEL}>Title</span>
        <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={300} className={FIELD} />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className="block">
          <span className={LABEL}>Category</span>
          <input
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            list="book-categories"
            maxLength={100}
            className={FIELD}
          />
        </label>
        <label className="block">
          <span className={LABEL}>Status</span>
          <select value={status} onChange={(e) => setStatus(e.target.value as Status)} className={FIELD}>
            {STATUSES.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
        {isOver(status) && (
          <>
            <label className="block min-w-0">
              <span className={LABEL}>{status === "Finished" ? "Date finished" : "Date stopped"}</span>
              <input type="date" value={finished} onChange={(e) => setFinished(e.target.value)} className={FIELD} />
            </label>
            <label className="block">
              <span className={LABEL}>Rating</span>
              <select value={rating} onChange={(e) => setRating(e.target.value as Rating | "")} className={FIELD}>
                <option value="">No rating</option>
                {RATINGS.map((r) => (
                  <option key={r} value={r}>
                    {ratingLabel(r)}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
        {isUnfinished(status) && (
          <label className="block">
            <span className={LABEL}>How much you read (%)</span>
            <input
              type="number"
              inputMode="numeric"
              min={1}
              max={100}
              step={1}
              value={portion}
              onChange={(e) => setPortion(e.target.value)}
              className={FIELD}
            />
          </label>
        )}
      </div>
      <label className="block">
        <span className={LABEL}>Notes</span>
        <textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Who recommended it, a link, what stuck"
          rows={2}
          className={`${FIELD} resize-y`}
        />
      </label>
      <datalist id="book-categories">
        {categories.map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>
      <div className="flex justify-end gap-2">
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="px-5 py-2.5 rounded-full text-sm text-[var(--text-muted)] hover:text-[var(--text)] transition-colors"
          >
            Cancel
          </button>
        )}
        <button
          type="submit"
          disabled={!title.trim() || saving}
          className="px-6 py-2.5 rounded-full bg-[var(--accent)] text-white text-sm font-medium transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50 disabled:hover:bg-[var(--accent)]"
        >
          {saving ? "Saving…" : submitLabel}
        </button>
      </div>
    </form>
  );
}

export default function BooksTab({ userId }: { userId: string }) {
  const supabase = useMemo(() => createClient(), []);

  const [books, setBooks] = useState<Book[]>([]);
  const [loading, setLoading] = useState(true);
  const [note, setNote] = useState("");
  const [shelf, setShelf] = useState("all");
  const [category, setCategory] = useState("");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<Sort | null>(null);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data, error } = await supabase.from("books").select("*");
    if (error) setNote(problem("load your books", error));
    else setBooks((data as Book[]) || []);
    setLoading(false);
  }, [supabase]);

  useEffect(() => {
    load();
  }, [load]);

  const categories = useMemo(
    () => Array.from(new Set(books.map((b) => b.category).filter((c): c is string => !!c))).sort(),
    [books]
  );

  const inShelf = (key: string) => {
    const { statuses } = SHELVES.find((s) => s.key === key)!;
    return books.filter((b) => statuses.includes(b.status));
  };

  const q = search.trim().toLowerCase();
  const visible = inShelf(shelf).filter(
    (b) =>
      // A category can vanish when its last book is edited; ignore it then.
      (!category || !categories.includes(category) || b.category === category) &&
      (!q || `${b.title} ${b.category || ""} ${b.notes || ""}`.toLowerCase().includes(q))
  );
  const rows = sortBooks(visible, sort);

  const sortBy = (key: SortKey) =>
    setSort((cur) => (cur?.key === key ? { key, desc: !cur.desc } : { key, desc: startsDesc(key) }));

  const thisYear = String(new Date().getFullYear());
  const finished = books.filter((b) => b.status === "Finished");
  const finishedThisYear = finished.filter((b) => b.date_finished?.startsWith(thisYear)).length;

  async function add(fields: BookFields) {
    setNote("");
    const { data, error } = await supabase.from("books").insert({ ...fields, user_id: userId }).select().single();
    if (error) {
      setNote(problem("add that book", error));
      return false;
    }
    setBooks((prev) => [...prev, data as Book]);
    setNote(`Added ${fields.title}.`);
    setAdding(false);
    return true;
  }

  async function update(id: string, fields: Partial<BookFields>) {
    setNote("");
    const { data, error } = await supabase.from("books").update(fields).eq("id", id).select().single();
    if (error) {
      setNote(problem("save that change", error));
      return false;
    }
    setBooks((prev) => prev.map((b) => (b.id === id ? (data as Book) : b)));
    setEditing(null);
    return true;
  }

  async function remove(book: Book) {
    if (!window.confirm(`Delete ${book.title} from your books?`)) return;
    setNote("");
    const { error } = await supabase.from("books").delete().eq("id", book.id);
    if (error) setNote(problem("delete that book", error));
    else setBooks((prev) => prev.filter((b) => b.id !== book.id));
  }

  const small = "text-[11px] text-[var(--text-muted)] hover:text-[var(--text)] transition-colors py-0.5 whitespace-nowrap";

  return (
    <div className="space-y-8">
      <section className="bg-[var(--surface)] rounded-2xl p-6 border border-[var(--border)]">
        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="text-[10px] text-[var(--text-muted)] tracking-widest uppercase mb-1">My Books</p>
            <p className="text-sm text-[var(--text)]">
              {loading ? "Loading…" : `${finished.length} finished · ${finishedThisYear} in ${thisYear}`}
            </p>
          </div>
          {!adding && (
            <button
              onClick={() => setAdding(true)}
              className="shrink-0 px-5 py-2.5 rounded-full bg-[var(--accent)] text-white text-sm font-medium hover:bg-[var(--accent-hover)] transition-colors"
            >
              Add book
            </button>
          )}
        </div>
        {adding && (
          <div className="mt-5">
            <BookForm categories={categories} submitLabel="Add book" onSave={add} onCancel={() => setAdding(false)} />
          </div>
        )}
        {note && (
          <p role="status" className="mt-4 text-[13px] text-[var(--text)]">
            {note}
          </p>
        )}
      </section>

      {books.length > 0 && (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-1">
            {SHELVES.map((s) => (
              <button
                key={s.key}
                onClick={() => setShelf(s.key)}
                aria-pressed={shelf === s.key}
                className={`px-3.5 py-1.5 rounded-full text-xs transition-colors ${
                  shelf === s.key
                    ? "bg-[var(--accent)] text-white"
                    : "text-[var(--text-muted)] hover:text-[var(--text)]"
                }`}
              >
                {s.label} {inShelf(s.key).length}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search"
              aria-label="Search books"
              className={FIELD.replace("--bg", "--surface")}
            />
            <select
              value={categories.includes(category) ? category : ""}
              onChange={(e) => setCategory(e.target.value)}
              aria-label="Category"
              className={FIELD.replace("--bg", "--surface")}
            >
              <option value="">All categories</option>
              {categories.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </div>
        </div>
      )}

      {!loading && rows.length === 0 && !note && (
        <p className="text-sm text-[var(--text-muted)]">
          {books.length ? "No books match." : "No books yet. Add one you're reading, or one you want to."}
        </p>
      )}

      {rows.length > 0 && (
        <div className="bg-[var(--surface)] rounded-2xl border border-[var(--border)] relative overflow-x-auto scroll-touch">
          <table className="w-full min-w-[1060px] table-fixed text-left text-[13px] text-[var(--text)]">
            <thead>
              <tr className="border-b border-[var(--border)]">
                {COLUMNS.map((c, i) => {
                  const active = sort?.key === c.key;
                  return (
                    <th
                      key={c.key}
                      scope="col"
                      aria-sort={active ? (sort.desc ? "descending" : "ascending") : undefined}
                      className={`${c.width} p-0 font-normal ${i === 0 ? STICKY : ""}`}
                    >
                      <button
                        onClick={() => sortBy(c.key)}
                        className={`w-full px-3 py-3 text-left text-xs whitespace-nowrap transition-colors hover:text-[var(--text)] ${
                          active ? "text-[var(--text)]" : "text-[var(--text-muted)]"
                        }`}
                      >
                        {c.label}
                        <span aria-hidden="true">{active ? (sort.desc ? " ↓" : " ↑") : ""}</span>
                      </button>
                    </th>
                  );
                })}
                <th scope="col" className="w-28">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {rows.map((b) => (
                <Fragment key={b.id}>
                  <tr className="align-top">
                    <th scope="row" className={`px-3 py-2.5 font-normal break-words ${STICKY}`}>
                      {b.title}
                    </th>
                    <td className="px-3 py-2.5 break-words">{b.category}</td>
                    <td className="px-3 py-2.5">
                      {b.status.replace("Finished", (w) => (b.status === "Finished" ? w : "finished"))}
                      {isUnfinished(b.status) && b.portion_read ? ` (${Math.round(b.portion_read * 100)}%)` : ""}
                    </td>
                    <td className="px-3 py-2.5">
                      {b.rating && (
                        <span className={`px-2 py-0.5 rounded-full text-[11px] ${RATING_STYLE[b.rating]}`}>
                          {ratingLabel(b.rating)}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">{b.date_finished && formatDay(b.date_finished)}</td>
                    <td className="px-3 py-2.5 whitespace-nowrap">{b.date_added && formatDay(b.date_added)}</td>
                    <td className="px-3 py-2.5">{b.notes && <Notes text={b.notes} />}</td>
                    <td className="px-3 py-2">
                      <div className="flex flex-wrap gap-x-3">
                        <button
                          onClick={() => setEditing(editing === b.id ? null : b.id)}
                          aria-label={`Edit ${b.title}`}
                          aria-expanded={editing === b.id}
                          className={small}
                        >
                          Edit
                        </button>
                        <button onClick={() => remove(b)} aria-label={`Delete ${b.title}`} className={small}>
                          Delete
                        </button>
                        {isUnread(b.status) && (
                          <button onClick={() => update(b.id, { status: "Reading" })} className={small}>
                            Start reading
                          </button>
                        )}
                        {b.status === "Reading" && (
                          <button
                            onClick={() =>
                              update(b.id, {
                                status: "Finished",
                                date_finished: localDayKey(new Date()),
                                portion_read: 1,
                              })
                            }
                            className={small}
                          >
                            Finished today
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                  {editing === b.id && (
                    <tr>
                      <td colSpan={COLUMNS.length + 1} className="p-0">
                        {/* Pinned to the visible part of the table, so a phone
                            doesn't have to scroll sideways through the form. */}
                        <div className="sticky left-0 w-[min(40rem,calc(100vw-3.25rem))] p-4">
                          <BookForm
                            book={b}
                            categories={categories}
                            submitLabel="Save"
                            onSave={(fields) => update(b.id, fields)}
                            onCancel={() => setEditing(null)}
                          />
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
