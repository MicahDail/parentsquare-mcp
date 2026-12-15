/**
 * Minimal iCalendar (RFC 5545) parser for ParentSquare calendar feeds.
 * Handles line unfolding, escaped text, all-day DATE values, UTC and TZID date-times.
 */

export interface IcsEvent {
  uid: string | null;
  summary: string | null;
  /** ISO date (all-day) or ISO date-time in UTC / with offset */
  start: string | null;
  /** End; for all-day events this is the raw DTEND (exclusive per RFC 5545) or null when absent */
  end: string | null;
  /** Last day of an all-day event (inclusive), null for timed events */
  endDateInclusive: string | null;
  allDay: boolean;
  timeZone: string | null;
  location: string | null;
  description: string | null;
  url: string | null;
  categories: string[];
  recurrence: string | null;
  feedId: number | null;
}

interface Prop {
  name: string;
  params: Record<string, string>;
  value: string;
}

function unfold(text: string): string[] {
  const raw = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
  const out: string[] = [];
  for (const line of raw) {
    if ((line.startsWith(" ") || line.startsWith("\t")) && out.length) out[out.length - 1] += line.slice(1);
    else out.push(line);
  }
  return out;
}

function parseLine(line: string): Prop | null {
  // find ':' outside quoted param values
  let inQ = false;
  let idx = -1;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') inQ = !inQ;
    else if (ch === ":" && !inQ) {
      idx = i;
      break;
    }
  }
  if (idx < 0) return null;
  const left = line.slice(0, idx);
  const value = line.slice(idx + 1);
  const parts = left.split(";");
  const params: Record<string, string> = {};
  for (const p of parts.slice(1)) {
    const eq = p.indexOf("=");
    if (eq > 0) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1).replace(/^"|"$/g, "");
  }
  return { name: parts[0].toUpperCase(), params, value };
}

export function unescapeText(v: string): string {
  return v.replace(/\\([nN,;\\])/g, (_, c) => (c === "n" || c === "N" ? "\n" : c));
}

const pad = (n: number) => String(n).padStart(2, "0");

function fmtDate(s: string): string {
  return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
}

/** Offset (minutes east of UTC) of a time zone at a given UTC instant. */
function tzOffsetMinutes(utcMs: number, tz: string): number {
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const p: Record<string, string> = {};
  for (const x of dtf.formatToParts(new Date(utcMs))) p[x.type] = x.value;
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return Math.round((asUtc - utcMs) / 60000);
}

function parseDateValue(p: Prop, defaultTz: string | null): { iso: string; allDay: boolean; tz: string | null; date?: string } {
  const v = p.value.trim();
  if (p.params.VALUE === "DATE" || /^\d{8}$/.test(v)) {
    return { iso: fmtDate(v), allDay: true, tz: null, date: fmtDate(v) };
  }
  const m = v.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z)?$/);
  if (!m) return { iso: v, allDay: false, tz: null };
  const [, Y, Mo, D, h, mi, s, z] = m;
  const local = `${Y}-${Mo}-${D}T${h}:${mi}:${s || "00"}`;
  if (z) return { iso: `${local}Z`, allDay: false, tz: "UTC" };
  const tz = p.params.TZID || defaultTz;
  if (!tz) return { iso: local, allDay: false, tz: null }; // floating time
  try {
    const guess = Date.UTC(+Y, +Mo - 1, +D, +h, +mi, +(s || 0));
    let off = tzOffsetMinutes(guess, tz);
    off = tzOffsetMinutes(guess - off * 60000, tz);
    const sign = off >= 0 ? "+" : "-";
    const a = Math.abs(off);
    return { iso: `${local}${sign}${pad(Math.floor(a / 60))}:${pad(a % 60)}`, allDay: false, tz };
  } catch {
    return { iso: local, allDay: false, tz };
  }
}

function addDays(date: string, n: number): string {
  const d = new Date(date + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function parseIcs(text: string): { events: IcsEvent[]; calendarName: string | null; prodId: string | null; timeZone: string | null } {
  const lines = unfold(text);
  const events: IcsEvent[] = [];
  let cur: Prop[] | null = null;
  let depthOther = 0; // inside VALARM etc.
  let calendarName: string | null = null;
  let prodId: string | null = null;
  let calTz: string | null = null;
  let inTz = false;
  for (const line of lines) {
    if (!line.trim()) continue;
    const p = parseLine(line);
    if (!p) continue;
    if (p.name === "BEGIN") {
      if (p.value === "VEVENT") cur = [];
      else if (p.value === "VTIMEZONE") inTz = true;
      else if (cur) depthOther++;
      continue;
    }
    if (p.name === "END") {
      if (p.value === "VEVENT" && cur) {
        events.push(buildEvent(cur, calTz));
        cur = null;
        depthOther = 0;
      } else if (p.value === "VTIMEZONE") inTz = false;
      else if (cur && depthOther) depthOther--;
      continue;
    }
    if (cur) {
      if (!depthOther) cur.push(p);
      continue;
    }
    if (inTz) continue;
    if (p.name === "X-WR-CALNAME") calendarName = unescapeText(p.value);
    if (p.name === "PRODID") prodId = p.value;
    if (p.name === "X-WR-TIMEZONE") calTz = p.value;
  }
  if (!calTz) {
    const m = text.match(/BEGIN:VTIMEZONE[\s\S]*?TZID:([^\r\n]+)/);
    if (m) calTz = m[1].trim();
  }
  return { events, calendarName, prodId, timeZone: calTz };
}

function buildEvent(props: Prop[], calTz: string | null): IcsEvent {
  const get = (n: string) => props.find((p) => p.name === n);
  const ds = get("DTSTART");
  const de = get("DTEND");
  const s = ds ? parseDateValue(ds, calTz) : null;
  const e = de ? parseDateValue(de, calTz) : null;
  const allDay = s?.allDay ?? false;
  let endDateInclusive: string | null = null;
  if (allDay && s?.date) {
    if (e?.date) {
      const inc = addDays(e.date, -1);
      endDateInclusive = inc < s.date ? s.date : inc; // ParentSquare sometimes emits DTEND == DTSTART
    } else endDateInclusive = s.date;
  }
  const uid = get("UID")?.value.trim() || null;
  const desc = get("DESCRIPTION") ? unescapeText(get("DESCRIPTION")!.value).trim() : "";
  const cats = props
    .filter((p) => p.name === "CATEGORIES")
    .flatMap((p) => unescapeText(p.value).split(",").map((c) => c.trim()))
    .filter(Boolean);
  const fid = uid?.match(/^(\d+)@parentsquare\.com$/);
  return {
    uid,
    summary: get("SUMMARY") ? unescapeText(get("SUMMARY")!.value).trim() : null,
    start: s?.iso ?? null,
    end: e?.iso ?? null,
    endDateInclusive,
    allDay,
    timeZone: s?.tz ?? null,
    location: get("LOCATION") ? unescapeText(get("LOCATION")!.value).trim() || null : null,
    description: desc ? (desc.length > 500 ? desc.slice(0, 500) + "…" : desc) : null,
    url: get("URL")?.value.trim() || null,
    categories: cats,
    recurrence: get("RRULE")?.value.trim() || null,
    feedId: fid ? Number(fid[1]) : null,
  };
}

/** Keep events overlapping [start, end] (inclusive ISO dates). */
export function filterEvents(events: IcsEvent[], start?: string, end?: string): IcsEvent[] {
  return events.filter((ev) => {
    if (!ev.start) return true;
    const s = ev.start.slice(0, 10);
    const e = ev.allDay ? ev.endDateInclusive || s : (ev.end || ev.start).slice(0, 10);
    if (start && e < start) return false;
    if (end && s > end) return false;
    return true;
  });
}
