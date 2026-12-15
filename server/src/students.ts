/**
 * Student (child) resolution and audience -> scope classification.
 *
 * ParentSquare tags every post / sign-up / media post with an audience list (`data-feed-levels` on feeds,
 * the trailing text of `ul.note-at-top` on photo/file pages): school names ("EXAMPLE ELEMENTARY"), class
 * section names ("KINDERGARTEN-01-TEACHER-A", "Teacher E's Homeroom"), or group names ("Example Group A").
 * Calendar class events carry the section name in `summary`; group events the group name.
 */

export interface StudentClass {
  id: number | null;
  name: string;
  teachers: string[];
}
export interface StudentGroup {
  id: number;
  name: string;
  category: string | null;
}
export interface StudentProfile {
  id: number;
  name: string;
  firstName: string;
  grade: string | null;
  school: { id: number | null; name: string | null };
  dashboardUrl: string;
  studentExternalId: string | null;
  classes: StudentClass[];
  groups: StudentGroup[];
  notes?: string[];
}

export const norm = (s: string | null | undefined) =>
  (s || "")
    .replace(/[\u2018\u2019\u02bc]/g, "'")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

export interface ScopeContext {
  schoolNames: string[];
  classes: { id: number | null; name: string }[];
  groups: { id: number; name: string }[];
}

export interface ScopeInfo {
  scope: string;
  scopes: string[];
}

/**
 * The context (school, class and group names) is parsed from the navigation menu of the same HTML page
 * that contains the items, so labelling adds no HTTP requests.
 *
 * Classify an audience list into scope labels: "school", "district", "class:<name>", "group:<name>".
 * `scope` is the most specific label (group > class > district > school); `scopes` lists all.
 */
export function classifyAudience(audience: string[], ctx: ScopeContext): ScopeInfo {
  const schools = new Set(ctx.schoolNames.map(norm).filter(Boolean));
  const classes = new Map(ctx.classes.map((c) => [norm(c.name), c.name]));
  const groups = new Map(ctx.groups.map((g) => [norm(g.name), g.name]));
  const scopes: string[] = [];
  const add = (s: string) => {
    if (!scopes.includes(s)) scopes.push(s);
  };
  const aud = audience.map((a) => a.trim()).filter(Boolean);
  // Several school names and nothing class/group specific -> district-wide post.
  const isKnown = (a: string) => classes.has(norm(a)) || groups.has(norm(a));
  const schoolLike = aud.filter((a) => /school|high|elementary|junior|academy|middle/i.test(a) && !isKnown(a));
  if (schoolLike.length > 1 && aud.every((a) => !isKnown(a))) {
    return { scope: "district", scopes: ["district"] };
  }
  for (const a of aud) {
    const n = norm(a);
    if (groups.has(n)) add(`group:${groups.get(n)}`);
    else if (classes.has(n)) add(`class:${classes.get(n)}`);
    else if (schools.has(n)) add("school");
    else if (/district|isd\b/i.test(a)) add("district");
    else add(`class:${a}`); // unknown non-school audience: another class/section name (e.g. sibling homerooms of a grade-wide post)
  }
  if (!scopes.length) add("school");
  const rank = (s: string) => (s.startsWith("group:") ? 0 : s.startsWith("class:") ? 1 : s === "district" ? 2 : 3);
  const sorted = [...scopes].sort((a, b) => rank(a) - rank(b));
  const top = sorted[0];
  const prefix = top.startsWith("group:") ? "group:" : top.startsWith("class:") ? "class:" : null;
  if (prefix) {
    const names = sorted.filter((x) => x.startsWith(prefix)).map((x) => x.slice(prefix.length));
    return { scope: prefix + names.join(", "), scopes: sorted };
  }
  return { scope: top, scopes: sorted };
}

/**
 * Calendar events: the endpoint the event came from (`source`) plus its calendar name (`summary`) -> scope.
 * Uses only the event JSON itself, no extra requests.
 */
export function classifyEvent(source: string, calendar: string | null): ScopeInfo {
  if (source === "district") return { scope: "district", scopes: ["district"] };
  if (source === "school") return { scope: "school", scopes: ["school"] };
  if (source === "class") {
    const s = `class:${calendar ?? "unknown"}`;
    return { scope: s, scopes: [s] };
  }
  if (source === "group") {
    const s = `group:${calendar ?? "unknown"}`;
    return { scope: s, scopes: [s] };
  }
  return { scope: "school", scopes: ["school"] };
}

