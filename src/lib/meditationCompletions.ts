// Records a meditation that played through to the end, so Prep Day can mark its
// Meditation habit done (see /api/gratitude-today → meditationsCompleted).
//
// The audio is cached by the service worker and plays offline, so a session can
// finish with no connection. Each completion is therefore written to a small
// localStorage queue first and removed only once Supabase has it; whatever is
// left is retried the next time the Meditations tab opens. The row id is
// generated here, so a retry of a write that did land is ignored, not doubled.
import { createClient } from "@/lib/supabase";

const QUEUE_KEY = "pendingMeditationCompletions";
// A completion that still hasn't synced after this long is dropped: Prep Day
// only looks back one day, so it could no longer mark anything.
const MAX_AGE_MS = 14 * 86400000;

interface Pending {
  id: string;
  meditation_id: string;
  length_minutes: number;
  completed_at: string;
}

function readQueue(): Pending[] {
  try {
    const raw = JSON.parse(localStorage.getItem(QUEUE_KEY) || "[]");
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

function writeQueue(q: Pending[]) {
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(q));
  } catch {}
}

let flushing: Promise<void> | null = null;

/** Send everything queued. Safe to call any time; quiet on failure. */
export function flushMeditationCompletions(): Promise<void> {
  if (flushing) return flushing;
  flushing = (async () => {
    const cutoff = Date.now() - MAX_AGE_MS;
    const queue = readQueue().filter((p) => new Date(p.completed_at).getTime() > cutoff);
    if (!queue.length) {
      writeQueue([]);
      return;
    }
    const supabase = createClient();
    const { data: { session } } = await supabase.auth.getSession();
    const userId = session?.user?.id;
    if (!userId) return; // signed out — keep the queue for next time
    const { error } = await supabase
      .from("meditation_completions")
      .upsert(queue.map((p) => ({ ...p, user_id: userId })), { onConflict: "id", ignoreDuplicates: true });
    if (error) return; // offline / table missing — keep the queue
    // Drop only what was sent; one may have been queued while this was in flight.
    const sent = new Set(queue.map((p) => p.id));
    writeQueue(readQueue().filter((p) => !sent.has(p.id)));
  })()
    .catch(() => {})
    .finally(() => {
      flushing = null;
    });
  return flushing;
}

export function recordMeditationCompletion(meditationId: string, lengthMinutes: number) {
  const q = readQueue();
  q.push({
    id: crypto.randomUUID(),
    meditation_id: meditationId,
    length_minutes: lengthMinutes,
    completed_at: new Date().toISOString(),
  });
  writeQueue(q);
  // If a flush is mid-flight it won't include this one — go again after it.
  void (flushing || Promise.resolve()).then(() => flushMeditationCompletions());
}
