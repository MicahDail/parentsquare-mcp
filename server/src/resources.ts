/**
 * Links, Documents (secure documents) and Attendance Plus: parsers and shaping.
 * Selectors / fields come from live pages and the front-end bundles (Dec 2026). Unofficial; may break.
 */
import * as cheerio from "cheerio";
import { BASE_URL } from "./http.js";

const clean = (s?: string | null) => (s || "").replace(/\s+/g, " ").trim();
const absUrl = (href?: string | null) => {
  if (!href) return null;
  try {
    return new URL(href, BASE_URL).toString();
  } catch {
    return href;
  }
};

export interface LinkItem {
  id: number | null;
  title: string;
  url: string | null;
  /** Owner label shown on the right of the row (school, class or group name) */
  owner: string | null;
  /** school | class | group | unknown, from the row's icon class (event-school / event-class / event-group) */
  level: string;
}

export interface LinkScope {
  type: "school" | "section" | "group";
  id: number;
  name: string | null;
}

/** Links page (/schools/:id/links, /sections/:id/links, /groups/:id/links): table rows tr[id=link_{id}]. */
export function parseLinks(html: string): { links: LinkItem[]; scopes: LinkScope[]; empty: string | null } {
  const $ = cheerio.load(html);
  const links: LinkItem[] = [];
  $("tr[id^='link_']").each((_, tr) => {
    const $tr = $(tr);
    const a = $tr.find("td a[href]").first();
    const m = ($tr.attr("id") || "").match(/^link_(\d+)$/);
    const icon = a.find("i").attr("class") || "";
    const level = /event-class/.test(icon) ? "class" : /event-group/.test(icon) ? "group" : /event-school|event-district/.test(icon) ? "school" : "unknown";
    const title = clean(a.text());
    if (!title && !a.attr("href")) return;
    links.push({
      id: m ? Number(m[1]) : null,
      title,
      url: a.attr("href") ? absUrl(a.attr("href")) : null,
      owner: clean($tr.find("span.ps-remark").first().text()) || null,
      level,
    });
  });
  // Class / group links pages reachable from the "school toggle" dropdown on the Links page.
  const scopes: LinkScope[] = [];
  $("a[href]").each((_, el) => {
    const href = $(el).attr("href") || "";
    const m = href.match(/^\/(sections|groups)\/(\d+)\/links$/);
    if (!m) return;
    const type = m[1] === "sections" ? "section" : "group";
    const id = Number(m[2]);
    if (!scopes.some((s) => s.type === type && s.id === id)) scopes.push({ type, id, name: clean($(el).text()) || null });
  });
  const box = $("#links").length ? $("#links") : $("#feeds-list");
  const txt = clean(box.text());
  const empty = links.length === 0 ? (/no links/i.test(txt) ? "No links" : txt.slice(0, 200) || null) : null;
  return { links, scopes, empty };
}

const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const str = (v: unknown) => (v === null || v === undefined ? null : String(v));

export interface SecureDocument {
  id: number | string | null;
  mainDocumentId: number | string | null;
  title: string | null;
  sentAt: string | null;
  signatureRequired: boolean | null;
  deadline: string | null;
  showDueDate: boolean | null;
  signed: boolean | null;
  signedAt: string | null;
  signerName: string | null;
  completedOffline: boolean | null;
  signatureExpired: boolean | null;
  institute: { id: number | null; type: string | null; name: string | null };
  studentId: number | null;
  studentName: string | null;
  viewUrl: string | null;
  reviewAndSignUrl: string | null;
  body?: string | null;
}

export function shapeSecureDocument(d: any, includeBody: boolean): SecureDocument {
  const out: SecureDocument = {
    id: d.id ?? null,
    mainDocumentId: d.mainSecureDocumentId ?? null,
    title: str(d.documentTitle),
    sentAt: str(d.sentAt),
    signatureRequired: d.signatureRequired ?? null,
    deadline: str(d.deadline),
    showDueDate: d.showDueDate ?? null,
    signed: d.signed ?? null,
    signedAt: str(d.signedAt),
    signerName: str(d.signerFullName),
    completedOffline: d.completedOffline ?? null,
    signatureExpired: d.signatureExpired ?? null,
    institute: { id: num(d.instituteId), type: str(d.instituteType), name: str(d.instituteName) },
    studentId: num(d.studentId),
    studentName: str(d.studentName),
    viewUrl: absUrl(d.viewDocumentPath),
    reviewAndSignUrl: absUrl(d.reviewAndSignPath),
  };
  if (includeBody) out.body = d.body ? clean(String(d.body).replace(/<[^>]+>/g, " ")) : null;
  return out;
}

/** Group day-level and period-level absence rows into one entry per date. */
export function groupAbsenceRows(history: any[], dayRows: any[]) {
  const byDate = new Map<string, any>();
  const get = (date: string) => {
    if (!byDate.has(date)) byDate.set(date, { date, type: null, reason: null, duration: null, periods: [] as any[] });
    return byDate.get(date);
  };
  for (const r of dayRows || []) {
    if (!r?.attendanceDate) continue;
    const e = get(r.attendanceDate);
    e.type = r.normalizedAbsenceType ?? e.type;
    e.reason = r.sisTitle ?? e.reason;
    e.sisCode = r.sisAbsenceCode ?? null;
    e.description = r.sisDescription ?? null;
    e.duration = r.meridiem && r.meridiem !== "none" ? r.meridiem : (r.value !== null && r.value !== undefined && Number(r.value) < 1 ? "partial" : "full_day");
    if (r.excludeFromDaysAbsent) e.excludedFromDaysAbsent = true;
    if (r.isSuspension) e.suspension = true;
  }
  for (const r of history || []) {
    if (!r?.attendanceDate) continue;
    const e = get(r.attendanceDate);
    if (r.duration === "period" || r.period) {
      e.periods.push({ period: str(r.period), section: str(r.sectionName), type: str(r.normalizedAbsenceType), reason: str(r.reason) });
    } else {
      e.type = e.type ?? r.normalizedAbsenceType ?? null;
      e.reason = e.reason ?? r.reason ?? null;
      e.duration = e.duration ?? r.duration ?? null;
    }
  }
  return [...byDate.values()].sort((a, b) => String(b.date).localeCompare(String(a.date)));
}
