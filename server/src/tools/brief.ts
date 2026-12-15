/** Compact "brief" views: one short line per item for the big list tools. */
type Any = Record<string, any>;

const kids = (x: Any) => (Array.isArray(x.students) ? x.students.map((s: Any) => String(s.name || "").split(/\s+/)[0]).join("+") : "");
const day = (s: unknown) => (s ? String(s).slice(0, 10) : "");

export function briefPosts(d: Any) {
  return {
    page: d.page,
    nextPage: d.nextPage,
    lastPage: d.lastPage,
    count: d.count,
    posts: (d.posts || []).map((p: Any) =>
      [p.id, day(p.publishedAt), p.title, p.author ? "by " + p.author : "", kids(p) ? "for " + kids(p) : p.scope || ""].filter(Boolean).join(" | "),
    ),
  };
}

export function briefEvents(d: Any) {
  return {
    start: d.start ?? d.filter?.start,
    end: d.end ?? d.filter?.end,
    count: d.count,
    events: (d.events || []).map((e: Any) =>
      [e.id ?? e.uid, day(e.start), e.title, e.scope || "", kids(e) ? "for " + kids(e) : ""].filter(Boolean).join(" | "),
    ),
  };
}

export function briefThreads(d: Any) {
  return {
    currentPage: d.currentPage,
    hasNextPage: d.hasNextPage,
    count: d.count,
    threads: (d.threads || []).map((t: Any) =>
      [t.chatThreadId, day(t.lastMessageAt), t.title, t.isRead === false ? "unread" : "", String(t.lastMessagePreview || "").replace(/\s+/g, " ").slice(0, 80)]
        .filter(Boolean)
        .join(" | "),
    ),
  };
}
