"use client";

import { useEffect } from "react";
import { localDayKey } from "@/lib/streak";

const CONFETTI_COLORS = ["#c4a882", "#e9b8a6", "#b9a5d6", "#a3c9b0", "#ecc987", "#a5c4da"];

// Fixed rather than random, so a re-render never reshuffles pieces mid-fall.
const CONFETTI = Array.from({ length: 44 }, (_, i) => ({
  left: (i * 37 + 5) % 100,
  delay: ((i * 53) % 90) / 100,
  duration: 2.4 + ((i * 29) % 16) / 10,
  drift: ((i * 47) % 120) - 60,
  size: 6 + ((i * 13) % 6),
  color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
  round: i % 3 === 0,
}));

function message(streak: number) {
  if (streak === 1) return "Every streak starts with a single day.";
  if (streak % 365 === 0) return streak === 365 ? "A whole year of gratitude." : `${streak / 365} whole years of gratitude.`;
  if (streak % 100 === 0) return `${streak} days. That's remarkable.`;
  if (streak === 30) return "A whole month of gratitude.";
  if (streak === 7) return "A whole week of gratitude.";
  if (streak < 7) return "You're building something good.";
  return "You showed up again today.";
}

export default function StreakCelebration({
  streak,
  days,
  onClose,
}: {
  streak: number;
  // Local day keys that have an entry, for the week strip.
  days: Set<string>;
  onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const today = new Date();
  const week = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 6 + i);
    const key = localDayKey(d);
    return { key, letter: d.toLocaleDateString("en-US", { weekday: "narrow" }), done: days.has(key) };
  });

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-6 bg-black/30 streak-fade"
      role="dialog"
      aria-modal="true"
      aria-labelledby="streak-title"
      onClick={onClose}
    >
      <div className="absolute inset-0 overflow-hidden pointer-events-none" aria-hidden="true">
        {CONFETTI.map((c, i) => (
          <span
            key={i}
            className="streak-confetti"
            style={{
              left: `${c.left}%`,
              width: c.size,
              height: c.round ? c.size : c.size * 1.6,
              borderRadius: c.round ? "9999px" : "2px",
              backgroundColor: c.color,
              animationDelay: `${c.delay}s`,
              animationDuration: `${c.duration}s`,
              ["--drift" as string]: `${c.drift}px`,
            }}
          />
        ))}
      </div>

      <div
        className="relative w-full max-w-xs bg-[var(--surface)] rounded-3xl border border-[var(--border)] shadow-xl px-6 py-8 text-center streak-pop"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="streak-title">
          <span className="mx-auto w-28 h-28 rounded-full bg-[var(--pastel-rose)] flex items-center justify-center text-5xl font-light text-[var(--text)] streak-number">
            {streak}
          </span>
          <span className="block mt-4 text-lg font-light text-[var(--text)]"> day streak</span>
        </h2>
        <p className="mt-1 text-sm text-[var(--text-muted)]">{message(streak)}</p>

        <div className="mt-6 flex justify-between" aria-hidden="true">
          {week.map((d) => (
            <div key={d.key} className="flex flex-col items-center gap-1.5">
              <span className="text-[10px] text-[var(--text-muted)]">{d.letter}</span>
              <span
                className={`w-6 h-6 rounded-full flex items-center justify-center ${
                  d.done ? "bg-[var(--accent)] text-white" : "border border-[var(--border)]"
                }`}
              >
                {d.done && (
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M5 12.5l4.5 4.5L19 7.5" />
                  </svg>
                )}
              </span>
            </div>
          ))}
        </div>

        <button
          autoFocus
          onClick={onClose}
          className="tap-scale mt-7 w-full py-3 rounded-full bg-[var(--accent)] text-white text-sm font-medium tracking-wide hover:bg-[var(--accent-hover)] transition-colors"
        >
          Continue
        </button>
      </div>
    </div>
  );
}
