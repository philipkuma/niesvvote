export function fmtDate(d: Date | string | null, tz: string): string {
  if (!d) return "";
  return new Intl.DateTimeFormat("en-GB", { timeZone: tz, weekday: "short", day: "numeric", month: "short", year: "numeric" }).format(new Date(d));
}

export function fmtDateTime(d: Date | string | null, tz: string): string {
  if (!d) return "";
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: tz, day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: true,
  }).format(new Date(d));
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
