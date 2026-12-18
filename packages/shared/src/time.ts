/** True when `tz` is an IANA timezone this runtime understands. */
export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Offset in milliseconds of `timeZone` from UTC at the given instant. */
function offsetMs(instant: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(instant));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return asUtc - Math.floor(instant / 1000) * 1000;
}

/**
 * Converts a wall-clock date and time in `timeZone` to a UTC Date.
 * Example: zonedWallTimeToUtc("2027-01-14", "23:59", "Europe/London").
 */
export function zonedWallTimeToUtc(date: string, time: string, timeZone: string): Date {
  const [y, m, d] = date.split("-").map(Number);
  const [hh, mm] = time.split(":").map(Number);
  if (!y || !m || !d || hh === undefined || mm === undefined) throw new Error(`Invalid date/time: ${date} ${time}`);
  const wall = Date.UTC(y, m - 1, d, hh, mm);
  // Two passes handle instants near a DST transition.
  let utc = wall - offsetMs(wall, timeZone);
  utc = wall - offsetMs(utc, timeZone);
  return new Date(utc);
}

/** Whole days from `now` until `target`, rounded up; negative when the target has passed. */
export function daysUntil(target: Date, now: Date = new Date()): number {
  return Math.ceil((target.getTime() - now.getTime()) / 86_400_000);
}

/** The calendar date (YYYY-MM-DD) of an instant in `timeZone`. */
export function calendarDate(instant: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(
    instant,
  );
}

/**
 * Calendar days between today and `target`, both in `timeZone`.
 * 0 = due today, 1 = tomorrow, negative = passed. Use this for deadlines shown to learners.
 */
export function calendarDaysUntil(target: Date, timeZone: string, now: Date = new Date()): number {
  const a = Date.parse(`${calendarDate(now, timeZone)}T00:00:00Z`);
  const b = Date.parse(`${calendarDate(target, timeZone)}T00:00:00Z`);
  return Math.round((b - a) / 86_400_000);
}
