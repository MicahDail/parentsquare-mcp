/**
 * Roster cache: which classes and groups belong to which child.
 *
 * Stored at ~/.cache/parentsquare-mcp/roster.json (mode 600), keyed by "<account user id>:<school id>".
 * The server joins items to children itself, so callers never have to remember the class/group -> child mapping.
 */
import fs from "node:fs";
import path from "node:path";
import { cachePath } from "./http.js";
import { norm, type StudentProfile } from "./students.js";

export interface RosterEntry {
  userId: number | null;
  schoolId: number;
  schoolName: string | null;
  fetchedAt: string;
  classesFetchedAt: string;
  groupsFetchedAt: string;
  students: StudentProfile[];
  /** account-wide groups from the unfiltered GetGroups (id -> name), recorded by list_groups */
  accountGroups?: { id: number; name: string }[];
  /** unknown audience keys ("class:<name>" / "group:<name>" / "group#<id>") -> ISO time last checked */
  unknownChecked: Record<string, string>;
}

interface RosterFile {
  version: 1;
  entries: Record<string, RosterEntry>;
}

export function rosterPath(): string {
  if (process.env.PARENTSQUARE_ROSTER_FILE) return process.env.PARENTSQUARE_ROSTER_FILE;
  return path.join(path.dirname(cachePath()), "roster.json");
}

const envMs = (name: string, dflt: number) => {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v > 0 ? v : dflt;
};
export const rosterMaxAgeMs = () => envMs("PARENTSQUARE_ROSTER_MAX_AGE_DAYS", 7) * 86400000;
export const rosterCooldownMs = () => envMs("PARENTSQUARE_ROSTER_UNKNOWN_COOLDOWN_MIN", 10) * 60000;

export function readRosterFile(): RosterFile {
  try {
    const j = JSON.parse(fs.readFileSync(rosterPath(), "utf8"));
    if (j && j.entries) return j;
  } catch {}
  return { version: 1, entries: {} };
}

export function writeRosterFile(f: RosterFile) {
  const p = rosterPath();
  fs.mkdirSync(path.dirname(p), { recursive: true, mode: 0o700 });
  const tmp = `${p}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(f, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, p);
  try {
    fs.chmodSync(p, 0o600);
  } catch {}
}

export const rosterKey = (userId: number | null, schoolId: number) => `${userId ?? "unknown"}:${schoolId}`;

export function loadRoster(userId: number | null, schoolId: number): RosterEntry | null {
  const f = readRosterFile();
  if (f.entries[rosterKey(userId, schoolId)]) return f.entries[rosterKey(userId, schoolId)];
  // user id unknown on this page: fall back to any entry for the school
  if (userId == null) {
    const k = Object.keys(f.entries).find((x) => x.endsWith(`:${schoolId}`));
    if (k) return f.entries[k];
  }
  return null;
}

/** School id of the only cached roster entry, if the cache holds exactly one school (lets list_students skip the nav lookup). */
export function onlyCachedSchoolId(): number | null {
  const ids = [...new Set(Object.values(readRosterFile().entries).map((e) => e.schoolId))];
  return ids.length === 1 ? ids[0] : null;
}

export function saveRoster(entry: RosterEntry) {
  const f = readRosterFile();
  f.entries[rosterKey(entry.userId, entry.schoolId)] = entry;
  writeRosterFile(f);
}

export const isStale = (entry: RosterEntry, now = Date.now()) => now - Date.parse(entry.fetchedAt) > rosterMaxAgeMs();

export interface StudentRef {
  id: number;
  name: string;
}

const ref = (s: StudentProfile): StudentRef => ({ id: s.id, name: s.name });

/**
 * Join scope labels to children.
 * school/district -> all children; class/group -> children whose roster lists that class/group (by name).
 * `unmatched` lists class/group labels that belong to no child in the roster (candidates for a refresh).
 */
export function joinStudents(scopes: string[], entry: RosterEntry): { students: StudentRef[]; unmatched: string[] } {
  if (scopes.some((s) => s === "school" || s === "district")) return { students: entry.students.map(ref), unmatched: [] };
  const out: StudentRef[] = [];
  const unmatched: string[] = [];
  for (const sc of scopes) {
    const i = sc.indexOf(":");
    if (i < 0) continue;
    const kind = sc.slice(0, i);
    const name = norm(sc.slice(i + 1));
    let hit = false;
    for (const st of entry.students) {
      const list = kind === "group" ? st.groups : kind === "class" ? st.classes : [];
      if (list.some((x) => norm(x.name) === name)) {
        hit = true;
        if (!out.some((o) => o.id === st.id)) out.push(ref(st));
      }
    }
    if (!hit) unmatched.push(sc);
  }
  return { students: out, unmatched };
}

/** Join a group id to children (used by list_groups). */
export function studentsForGroupId(groupId: number, entry: RosterEntry): StudentRef[] {
  return entry.students.filter((st) => st.groups.some((g) => g.id === groupId)).map(ref);
}

export function knownGroupIds(entry: RosterEntry): Set<number> {
  return new Set(entry.students.flatMap((s) => s.groups.map((g) => g.id)));
}
