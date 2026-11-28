"use client";

import { useEffect, useRef, useState } from "react";
import { flushMeditationCompletions, recordMeditationCompletion } from "@/lib/meditationCompletions";

interface Meditation {
  id: string;
  title: string;
  type: string;
  description: string;
  accent: string;
  /** Set when a session is only recorded at 5 minutes (no 10-minute audio). */
  fiveOnly?: boolean;
}

const MEDITATIONS: Meditation[] = [
  {
    id: "mindfulness",
    title: "Mindfulness Meditation",
    type: "Awareness",
    description:
      "Focus on being intensely aware of the present moment, observing thoughts as they come and go.",
    accent: "var(--pastel-rose)",
  },
  {
    id: "focused",
    title: "Focused Meditation",
    type: "Concentration",
    description:
      "Use the senses to concentrate, anchoring the mind on the breath.",
    accent: "var(--pastel-lavender)",
  },
  {
    id: "loving-kindness",
    title: "Loving-Kindness (Metta)",
    type: "Compassion",
    description:
      "Cultivate feelings of compassion, love, and kindness toward yourself and others.",
    accent: "var(--pastel-sage)",
  },
  {
    id: "mantra",
    title: "Mantra Meditation",
    type: "Repetition",
    description:
      "Repeat a calming word to quiet distracting thoughts and settle the mind.",
    accent: "var(--pastel-rose)",
  },
  {
    id: "transcendental",
    title: "Transcendental-Style",
    type: "Mantra",
    description:
      "A gentle, effortless mantra-based technique designed to settle the mind into deep calm.",
    accent: "var(--pastel-lavender)",
  },
  {
    id: "body-scan",
    title: "Body Scan",
    type: "Relaxation",
    description:
      "Move attention through the body, systematically relaxing muscles from head to toe.",
    accent: "var(--pastel-sage)",
  },
  {
    id: "movement",
    title: "Movement Meditation",
    type: "Active",
    description:
      "An active practice using gentle, mindful walking to connect with the body.",
    accent: "var(--pastel-rose)",
  },
  {
    id: "guided",
    title: "Guided Visualization",
    type: "Imagery",
    description:
      "A peaceful, image-led journey to a quiet inner clearing — ideal for beginners.",
    accent: "var(--pastel-lavender)",
  },
  {
    id: "vipassana",
    title: "Vipassana (Insight)",
    type: "Insight",
    description:
      "A traditional practice of self-observation, seeing experience clearly as it arises and passes.",
    accent: "var(--pastel-sage)",
  },
  {
    id: "chakra",
    title: "Chakra Meditation",
    type: "Energy",
    description:
      "Balance and align the body's seven energy centers, from root to crown.",
    accent: "var(--pastel-rose)",
  },
  {
    id: "gratitude",
    title: "Gratitude Meditation",
    type: "Gratitude",
    description:
      "Bring to mind the people, small moments, and strengths you are thankful for.",
    accent: "var(--pastel-lavender)",
    fiveOnly: true,
  },
  {
    id: "box-breathing",
    title: "Box Breathing",
    type: "Breathwork",
    description:
      "A steady four-count breath — in, hold, out, hold — to calm the nervous system.",
    accent: "var(--pastel-sage)",
    fiveOnly: true,
  },
  {
    id: "grounding",
    title: "Five Senses Grounding",
    type: "Grounding",
    description:
      "An eyes-open practice that uses sight, touch, sound, smell, and taste to bring you back to now.",
    accent: "var(--pastel-rose)",
    fiveOnly: true,
  },
  {
    id: "morning",
    title: "Morning Intention",
    type: "Morning",
    description:
      "Wake up the body and choose one word to carry through the day ahead.",
    accent: "var(--pastel-lavender)",
    fiveOnly: true,
  },
  {
    id: "evening",
    title: "Evening Wind-Down",
    type: "Sleep",
    description:
      "Set the day down, let the body grow heavy, and ease toward rest.",
    accent: "var(--pastel-sage)",
    fiveOnly: true,
  },
  {
    id: "stress-release",
    title: "Stress Release",
    type: "Release",
    description:
      "Tense and release the hands, shoulders, and face, then breathe the pressure out.",
    accent: "var(--pastel-rose)",
    fiveOnly: true,
  },
];

// The service worker caches meditation audio by URL and never refetches it
// (see public/sw.js), so a re-recorded file must get a new URL or devices that
// already played the old take keep hearing it. Bump the number here whenever
// `<id>-<length>` is regenerated with different words.
const AUDIO_REV: Record<string, number> = {
  "mindfulness-5": 2,
  "transcendental-10": 2,
};

function audioSrc(id: string, accent: string, voice: string, length: number) {
  const rev = AUDIO_REV[`${id}-${length}`];
  return `/meditations/${id}-${accent}-${voice}-${length}.mp3${rev ? `?v=${rev}` : ""}`;
}

const HIDDEN_KEY = "hiddenMeditations";
const VOICE_KEY = "meditationVoice";
const ACCENT_KEY = "meditationAccent";
const LENGTH_KEY = "meditationLength";

type Voice = "female" | "male";
type Accent = "us" | "gb" | "ie" | "au";
type Length = 5 | 10;

const ACCENTS: { id: Accent; label: string }[] = [
  { id: "us", label: "American" },
  { id: "gb", label: "British" },
  { id: "ie", label: "Irish" },
  { id: "au", label: "Australian" },
];

export default function MeditationsTab() {
  const [playing, setPlaying] = useState<string | null>(null);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [showHidden, setShowHidden] = useState(false);
  const [voice, setVoice] = useState<Voice>("female");
  const [accent, setAccent] = useState<Accent>("us");
  const [length, setLength] = useState<Length>(5);
  const audioRefs = useRef<Record<string, HTMLAudioElement | null>>({});

  useEffect(() => {
    try {
      const raw = localStorage.getItem(HIDDEN_KEY);
      if (raw) setHidden(new Set(JSON.parse(raw)));
      const v = localStorage.getItem(VOICE_KEY);
      if (v === "male" || v === "female") setVoice(v);
      const a = localStorage.getItem(ACCENT_KEY);
      if (a === "us" || a === "gb" || a === "ie" || a === "au") setAccent(a);
      const l = localStorage.getItem(LENGTH_KEY);
      if (l === "5" || l === "10") setLength(Number(l) as Length);
    } catch {}
    // Retry any completion that finished offline last time.
    void flushMeditationCompletions();
  }, []);

  function stopAll() {
    Object.values(audioRefs.current).forEach((a) => a?.pause());
    setPlaying(null);
  }

  function chooseVoice(v: Voice) {
    setVoice(v);
    try {
      localStorage.setItem(VOICE_KEY, v);
    } catch {}
    stopAll();
  }

  function chooseAccent(a: Accent) {
    setAccent(a);
    try {
      localStorage.setItem(ACCENT_KEY, a);
    } catch {}
    stopAll();
  }

  function chooseLength(l: Length) {
    setLength(l);
    try {
      localStorage.setItem(LENGTH_KEY, String(l));
    } catch {}
    stopAll();
  }

  function persist(next: Set<string>) {
    setHidden(next);
    try {
      localStorage.setItem(HIDDEN_KEY, JSON.stringify(Array.from(next)));
    } catch {}
  }

  function hide(id: string) {
    const next = new Set(hidden);
    next.add(id);
    persist(next);
  }

  function unhide(id: string) {
    const next = new Set(hidden);
    next.delete(id);
    persist(next);
  }

  useEffect(() => {
    Object.entries(audioRefs.current).forEach(([id, audio]) => {
      if (!audio) return;
      if (id !== playing) audio.pause();
    });
  }, [playing]);

  // Sessions without a recording at the chosen length are left out of the list.
  const available = MEDITATIONS.filter((m) => length === 5 || !m.fiveOnly);
  const fiveOnlyCount = MEDITATIONS.length - available.length;
  const visible = available.filter((m) => !hidden.has(m.id));
  const hiddenList = MEDITATIONS.filter((m) => hidden.has(m.id));

  return (
    <div className="space-y-6">
      <div className="text-center">
        <h2 className="text-lg font-light text-[var(--text)] mb-1">
          Meditation Library
        </h2>
        <p className="text-xs text-[var(--text-muted)]">
          {available.length} guided sessions, around{" "}
          {length === 5 ? "five" : "ten"} minutes each.
        </p>
      </div>

      {/* Accent + voice + length pickers */}
      <div className="flex justify-center gap-3 flex-wrap">
        <div className="inline-flex gap-1 p-1 bg-[var(--surface)] rounded-full border border-[var(--border)]">
          {ACCENTS.map((a) => (
            <button
              key={a.id}
              onClick={() => chooseAccent(a.id)}
              className={`px-4 py-1.5 rounded-full text-xs transition-colors ${
                accent === a.id
                  ? "bg-[var(--accent)] text-white"
                  : "text-[var(--text-muted)] hover:text-[var(--text)]"
              }`}
            >
              {a.label}
            </button>
          ))}
        </div>
        <div className="inline-flex gap-1 p-1 bg-[var(--surface)] rounded-full border border-[var(--border)]">
          {(["female", "male"] as const).map((v) => (
            <button
              key={v}
              onClick={() => chooseVoice(v)}
              className={`px-4 py-1.5 rounded-full text-xs capitalize transition-colors ${
                voice === v
                  ? "bg-[var(--accent)] text-white"
                  : "text-[var(--text-muted)] hover:text-[var(--text)]"
              }`}
            >
              {v} voice
            </button>
          ))}
        </div>
        <div className="inline-flex gap-1 p-1 bg-[var(--surface)] rounded-full border border-[var(--border)]">
          {([5, 10] as const).map((l) => (
            <button
              key={l}
              onClick={() => chooseLength(l)}
              className={`px-4 py-1.5 rounded-full text-xs transition-colors ${
                length === l
                  ? "bg-[var(--accent)] text-white"
                  : "text-[var(--text-muted)] hover:text-[var(--text)]"
              }`}
            >
              {l} min
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-4">
        {visible.map((m) => (
          <article
            key={m.id}
            className="bg-[var(--surface)] rounded-2xl p-6 shadow-sm border border-[var(--border)] group"
          >
            <div className="flex items-start gap-3 mb-3">
              <div
                className="w-2 h-2 rounded-full mt-2 shrink-0"
                style={{ backgroundColor: m.accent }}
              />
              <div className="flex-1 min-w-0">
                <div className="flex items-baseline justify-between gap-3 flex-wrap">
                  <h3 className="text-base font-medium text-[var(--text)]">
                    {m.title}
                  </h3>
                  <div className="flex items-center gap-3">
                    <span className="text-[10px] tracking-widest uppercase text-[var(--text-muted)]">
                      {m.type}
                    </span>
                    <button
                      onClick={() => hide(m.id)}
                      className="text-xs text-[var(--text-muted)] opacity-0 group-hover:opacity-100 hover:text-red-400 transition-all"
                      title="Hide this meditation"
                    >
                      hide
                    </button>
                  </div>
                </div>
                <p className="text-sm text-[var(--text-muted)] leading-relaxed mt-1.5">
                  {m.description}
                </p>
              </div>
            </div>

            <audio
              key={`${accent}-${voice}-${length}`}
              ref={(el) => {
                audioRefs.current[m.id] = el;
              }}
              src={audioSrc(m.id, accent, voice, length)}
              controls
              preload="none"
              onPlay={() => setPlaying(m.id)}
              onPause={() => {
                if (playing === m.id) setPlaying(null);
              }}
              onEnded={() => {
                if (playing === m.id) setPlaying(null);
                // Played to the end — counts as a completed meditation (Prep
                // Day's Meditation habit reads this).
                recordMeditationCompletion(m.id, length);
              }}
              className="w-full mt-2"
            />
          </article>
        ))}
      </div>

      {fiveOnlyCount > 0 && (
        <p className="text-center text-xs text-[var(--text-muted)]">
          {fiveOnlyCount} more sessions are available at{" "}
          <button
            onClick={() => chooseLength(5)}
            className="text-[var(--accent)] hover:underline"
          >
            5 min
          </button>
          .
        </p>
      )}

      {visible.length === 0 && (
        <p className="text-center text-sm text-[var(--text-muted)] py-8">
          All meditations are hidden. Use the panel below to bring some back.
        </p>
      )}

      {hiddenList.length > 0 && (
        <div className="pt-4">
          <button
            onClick={() => setShowHidden((s) => !s)}
            className="text-xs text-[var(--accent)] hover:underline block mx-auto"
          >
            {showHidden ? "Hide" : "Show"} hidden ({hiddenList.length})
          </button>
          {showHidden && (
            <div className="mt-4 bg-[var(--surface)] rounded-2xl p-6 shadow-sm border border-[var(--border)] space-y-3">
              {hiddenList.map((m) => (
                <div key={m.id} className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: m.accent }}
                    />
                    <p className="text-sm text-[var(--text)] truncate">
                      {m.title}
                    </p>
                  </div>
                  <button
                    onClick={() => unhide(m.id)}
                    className="text-xs text-[var(--accent)] hover:underline shrink-0"
                  >
                    unhide
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
