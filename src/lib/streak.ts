// Streaks are counted in local days ("YYYY-MM-DD"), the same keys the calendar
// uses. Counting UTC days would file an evening entry in the Americas under
// tomorrow, which is exactly when most entries here get written.

export function localDayKey(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// Consecutive days with an entry, ending today. A today with nothing written
// yet doesn't break the run — it just isn't counted.
export function countStreak(days: Set<string>, today: Date = new Date()) {
  // Noon, so stepping back a day can't trip over a daylight-saving change.
  const day = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 12);
  let count = 0;
  if (days.has(localDayKey(day))) count++;
  day.setDate(day.getDate() - 1);
  while (days.has(localDayKey(day))) {
    count++;
    day.setDate(day.getDate() - 1);
  }
  return count;
}
