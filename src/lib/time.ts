export function fmtDate(d: Date | string | null, tz: string): string {
  if (!d) return "";
  return new Intl.DateTimeFormat("en-GB", { timeZone: tz, weekday: "short", day: "numeric", month: "short", year: "numeric" }).format(new Date(d));
}

export function fmtDateTime(d: Date | string | null, tz: string): string {
  if (!d) return "";
  const s = new Intl.DateTimeFormat("en-GB", {
    timeZone: tz, day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: true,
  }).format(new Date(d));
  // "12:00 am" is easily misread; say "midnight" (start of that day).
  return s.replace(/,?\s*12:00\s*am$/i, ", midnight");
}

export function tzLabel(tz: string): string {
  return tz === "Africa/Lagos" ? "West Africa Time (WAT, UTC+1)" : tz;
}

export type PhaseStatus = "upcoming" | "open" | "closed" | "tbc";

export function phaseStatus(starts: Date | null, ends: Date | null, now = new Date()): PhaseStatus {
  if (!starts || !ends) return "tbc";
  if (now < starts) return "upcoming";
  if (now > ends) return "closed";
  return "open";
}

/** "30 Nov – 14 Dec 2026", "11 – 13 Mar 2027", or a single date. */
export function fmtRange(start: Date | string | null, end: Date | string | null, tz: string): string {
  if (!start && !end) return "";
  const parts = (d: Date | string) => {
    const f = new Intl.DateTimeFormat("en-GB", { timeZone: tz, day: "numeric", month: "short", year: "numeric" }).formatToParts(new Date(d));
    const get = (t: string) => f.find((p) => p.type === t)?.value ?? "";
    return { d: get("day"), m: get("month"), y: get("year") };
  };
  if (!start || !end) { const p = parts((start ?? end)!); return `${p.d} ${p.m} ${p.y}`; }
  const a = parts(start), b = parts(end);
  if (a.d === b.d && a.m === b.m && a.y === b.y) return `${a.d} ${a.m} ${a.y}`;
  if (a.y !== b.y) return `${a.d} ${a.m} ${a.y} – ${b.d} ${b.m} ${b.y}`;
  if (a.m !== b.m) return `${a.d} ${a.m} – ${b.d} ${b.m} ${b.y}`;
  return `${a.d} – ${b.d} ${b.m} ${b.y}`;
}

function offsetMinutes(at: Date, tz: string): number {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
    .formatToParts(at).filter((x) => x.type !== "literal").map((x) => [x.type, Number(x.value)]));
  return (Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - at.getTime()) / 60000;
}

/** A "YYYY-MM-DDTHH:mm" value from a datetime-local input, read as wall-clock time in the organisation's time zone. */
export function wallClock(local: string, tz: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local)) return new Date(NaN);
  const guess = new Date(`${local}:00Z`);
  const first = new Date(guess.getTime() - offsetMinutes(guess, tz) * 60000);
  return new Date(guess.getTime() - offsetMinutes(first, tz) * 60000);
}

/** The value for a datetime-local input showing `d` in the organisation's time zone. */
export function toLocalInput(d: Date, tz: string): string {
  return new Date(d.getTime() + offsetMinutes(d, tz) * 60000).toISOString().slice(0, 16);
}
