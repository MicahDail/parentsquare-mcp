# ParentSquare private API map (unofficial)

Mapped 2026-12-13 (CT) from `capture/session1.har` (signed-in, read-only browse of the household account at EXAMPLE ELEMENTARY, school id 10001) plus two anonymous GETs of `/signin`.

> Unofficial. ParentSquare publishes no public API for parents; everything here is the web app's own private interface and can change without notice. Use only with your own account.

## Capture caveats (important)

* The HAR was exported **without cookies and without `Set-Cookie` headers** (Chrome "sanitized" export), so the session cookie **names** used after login are unknown and no session cookie is available from the capture.
* Response bodies are missing for the first requests: `/schools/10001/feeds` (entries 0, 3 = page 2), `/feeds/70000004` (post detail), `/schools/10001/users/30000001/chats` (entry 6), `/schools/10001/notices?html=true` (entry 8), and the first `/pusher/auth` calls. A later `/schools/10001/feeds` (entry 62) has content and was used for feed-list selectors. Post detail selectors come from the detail pages of an event, a sign-up and a photo post (`/feeds/70000001`, `/feeds/70000002`, `/feeds/70000003`), which use the same `FeedsShow` template.
* Contrary to the brief, `/schools/10001/secure_documents` **was** requested (entry 52): it is a React shell (`#react-app-root`, `data-app-context` ns=`secure_documents`) whose data API was not captured (lazy chunk not in HAR).
* `capture/session1.app.json` = 66 entries (www.parentsquare.com incl. websockets). `capture/pages/` = extracted response bodies. `capture/assets/` = front-end JS bundles (used to find GraphQL documents and selectors). `capture/graphql-ops/` = GraphQL operations verbatim.

## Base URLs

| Host | Use |
|---|---|
| `https://www.parentsquare.com` | App: HTML pages, JSON endpoints, `/graphql`, `/api/v2` |
| `https://assets.parentsquare.com` | Static JS/CSS |
| `https://media.parentsquare.com` | Signed (CloudFront) media URLs for attachments/avatars; URLs expire (`Expires=` query) |
| `https://posts.parentsquare.com` | Inline images inside post bodies |
| `rails-parentsquare-prod.s3.amazonaws.com` | Signed S3 download URLs (e.g. absence-report attachments, expire in ~900 s) |
| `wss://ws-mt1.pusher.com` | Realtime (Pusher); not used by the MCP server |

## Auth / session model

* **Cookie session** (Rails). Anonymous `GET /signin` sets cookie **`ps_s`** (`secure; HttpOnly; SameSite=Lax`, expires +1 year). Cookie names after login (verified live): `ps_s`, `ps_r`, `ps_d`, `ps_a`, `ps_k` (plus a transient `request_method` cookie). The HAR itself had cookies stripped.
* **CSRF**: every HTML page has `<meta name="csrf-param" content="authenticity_token">` and `<meta name="csrf-token" content="…">`. XHR/GraphQL send it as header **`X-CSRF-Token`** (seen on `POST /graphql`, `POST /pusher/auth`, `GET /api/v2/.../directory`). The front-end reads it from the meta tag (`get-csrf-token` bundle: `document.querySelector('meta[name="csrf-token"]').getAttribute('content')`).
* Signed-out detection: unauthenticated requests to app pages redirect (302) to `/signin`; the server returns 403 to requests lacking browser-like `Accept: text/html` headers (plain curl without `Accept` got 403 on `/signin`).
* Bot/UA note: send a normal browser `User-Agent` and `Accept` header.

### Login flow

| Step | Detail | Status |
|---|---|---|
| 1 | `GET https://www.parentsquare.com/signin` → 200 HTML, `Set-Cookie: ps_s=…`, `<meta name="csrf-token">` | **Verified** (anonymous GET) |
| 2 | Form: `<form action="/sessions" method="post">` with hidden `utf8` (`✓`), hidden `authenticity_token`, text `session[email]` (label "Email or Phone Number"), password `session[password]`, submit `commit=Sign In` | **Verified** (form markup) |
| 3 | `POST /sessions`, `application/x-www-form-urlencoded`: `utf8=✓&authenticity_token=…&session[email]=…&session[password]=…&commit=Sign+In`, with the `ps_s` cookie → expect 302 to the feed and session cookies set | **VERIFIED live** 2026-12-13: 302 → `https://www.parentsquare.com/users/30000001/contacts` → 302 `/users/30000001/recommended_merges` → 302 `/` → 302 `/schools/10001` → 302 `/schools/10001/feeds` (200, signed in). Sets `ps_r`, `ps_d`, `ps_a`, `ps_s` (+ `request_method`); `ps_k` is set on the next request. No MFA step appeared. A POST with a blank email returns 200 (form re-rendered), not a redirect. |
| 4 | Possible MFA: page contains a `#code-verification` modal; JS calls `POST /mfa/send_code` and `POST /mfa/submit`, and `?mfa_required=true` appears in redirects. Not observed for this account. | Observed in markup/JS only |
| SSO | `GET /auth/google_oauth2?origin=%2F`, `GET /auth/microsoft_graph?origin=%2F` (OmniAuth) | Verified links exist; not used |
| Logout | `GET /signout` | link observed |

## Endpoint inventory

Request headers common to XHR: `Accept: */*` (or `application/json`), `X-CSRF-Token` where noted, `X-Requested-With` was **not** sent by the browser in the capture (harmless to add). Cookies by name: not observable (stripped).

### Posts / announcements — server-rendered HTML

| Method & path | Query | Response | Notes |
|---|---|---|---|
| `GET /schools/{schoolId}/feeds` | `page` (1-based, 10 posts/page) | `text/html` | Feed list. Pagination links `.pagination a[href*=page=]`, "Next". Captured page shows 31 pages. |
| `GET /sections/{sectionId}/feeds`, `GET /groups/{groupId}/feeds` | `page` | HTML | Class / group feeds (links in sidebar; same template assumed). |
| `GET /feeds/{feedId}` | | HTML (`FeedsShow`) | Post detail; also used for events, sign-ups and photo posts. |
| `GET /feeds/{feedId}/add_cal.ics?school_id={schoolId}` | | text/calendar | "Add to calendar" link on event posts (not fetched). |
| `GET /feeds/{feedId}/attachment/{attachmentId}` | | redirect to media | Download link for an attachment (needs session). |
| `GET /schools/{schoolId}/feeds/search` | | HTML | Search (not explored). |

Selectors (feed list, `li.feeds-list-item`):
* post root `div[id="feed_{id}"]` with `data-feed-levels='["..."]'` (audience JSON) and `data-current-feed-level`.
* title `a[data-slot=post-header-title-link]` (`href=/feeds/{id}`); author `a[data-slot=post-header-author]` (absent for district posts; school posts show the school name as author).
* timestamp `span.time-ago[data-timestamp="2026-12-13 20:23:34+00:00"]` (UTC) and a human label in `[data-slot=post-header-meta-text]`.
* body `.expanded-text.description-text .description` (full) / `.description.truncated-text`; inline images in body.
* attachments `ul.attachments > li(.image)`: download `a[href^="/feeds/{id}/attachment/{attId}"]`, thumbnail `img.feed-image-thumbnail[src]` (signed), full image `img[fallback]`.
* event posts: `[data-slot=post-card-details]` with `[data-slot=event-date-button]` (date label, weekday, time) and a Google Calendar template link `dates=YYYYMMDD/YYYYMMDD`; repeating events have `[data-feed-repeat]`.
* activity badge `[data-slot=post-header-activity-text]` (e.g. "1 file", "53/53 Items").

Selectors (detail page `/feeds/{id}`): container `div#feed_{id}`; title `.feed-title .subject`; author `.feed-metadata-from a.user-name`; time `li.feed-metadata-time .time-ago[data-timestamp]`, audience `.feed-metadata-time .text-dark`; body `.description.ps-author-html`; event `.feed-cal` (`.cal-month`, `.cal-date`, `.cal-right`); attachments `ul.attachments`; comments `.comments-box .comments` (children) and `.comment-count` ("N comments"); sign-up lists `.volunteer-list`. No captured post had comments, so comment-item markup is unverified.

Identity / navigation (any signed-in page): `.current-user-name-display`, `.current-user-role-display`, `a[href="/schools/{sid}/users/{uid}/chats"]`, `script` `dataLayer = [{"userId":…,"schoolId":…,"districtId":…}]`, student links `a[href="/students/{studentId}/dashboard"]` (name + grade text), class/group links `a[href="/sections/{id}/feeds"]`, `a[href="/groups/{id}/feeds"]`.

### Direct messages — GraphQL

`POST /graphql`, `Content-Type: application/json`, headers `X-CSRF-Token`, cookie session. Body `{operationName, query, variables}`; response `{data: …}` or `{errors:[…]}`.

| operationName | Variables (captured) | Returns |
|---|---|---|
| `DirectMessageUnreadCount` | `{institute:{id:10001,type:"school"}}` | `{count}` |
| `DirectMessageThreadList` | `{institute, page:1, pageSize:15, studentId?, viewedUserId?}` | `threads[] {id, chatThreadId, title, name, isGroupChat, isPrivate, isRead, lastMessagePreview, lastMessageAt (ISO Z), lastMessageAuthorId, messagesCount, participantsCount}`, `hasNextPage`, `currentPage` |
| `DirectMessageThreadDetails` | `{institute, chatThreadId}` | title, participants `{userId, fullName, roleLabel, children[]}`, `canReply`, `messagesCount`, `threadCreatedAt` |
| `DirectMessageThreadMessages` | `{institute, chatThreadId, messagesPerPage:25, messagesBeforeCursor?, messagesAfterCursor?, anchorMessageId?}` | `messages[] {id, authorId, authorName, isCurrentUser, body, attachments[], reactions[], sentAt}` (newest first), `hasOlderMessages`, `oldestMessageCursor`, `hasNewerMessages`, `newestMessageCursor` |
| `DirectMessageSearchMessages` | `{institute, query, page, pageSize}` | hits (from bundle, not seen in traffic) |

Thread ids: `chatThreadId` is the id used by the detail/messages queries; `id` is the user's thread record.

### Alerts & notices — HTML

`GET /schools/{schoolId}/notices?html=true` (sidebar also links `/schools/{schoolId}/notices`). Verified live: content is in `div#notices`; the empty state is `<div class="ps-box"><p>You have no new notices.</p><span class="ps-remark">Alerts and Notices are displayed for the past 3 weeks.</span></div>`. The account had no notices, so the markup of actual notice items is still unknown (JS references `#notices-v1-1-list` / `.notice-type-*`; the parser looks for those too).

### Attendance — GraphQL

Page `/schools/{schoolId}/parent_absence_reporting` (absence reporting). Operations (all POST `/graphql`):

| operationName | Variables | Returns |
|---|---|---|
| `parentAbsenceReportingReportableStudentList` | `{institute}` | `students[] {studentId, fullName, schoolName, availability, availabilityReason}` |
| `parentAbsenceReportingAbsenceReasonOptions` | `{institute}` | `[{value, label, messageRequired}]` (health_appointment, illness, religious_holiday, bereavement, vacation, court_appointment, other) |
| `parentAbsenceReportingAbsenceReportListView` | `{institute, limit:50, studentId?, cursor?}` | `reports[] {uuid, student{studentId, fullName}, reason, message, createdByFullName, absenceStartDate, absenceEndDate, attachments[], spans[{date, allDay, startTime, endTime}]}`, `hasNextPage`, `nextCursor` |

Recorded school attendance (Attendance Plus) is a separate React page linked from the student dashboard: `/schools/{schoolId}/attendance_plus/students/{uuid}` (uuid `00000000-…` for StudentB). Mapped in 0.6.0, see "Attendance Plus" below.

Student dashboard `GET /students/{studentId}/dashboard`: HTML with "Student ID" (external id), contacts, classes, and the attendance link.

### Calendar / events — JSON

| Method & path | Query | Response |
|---|---|---|
| `GET /schools/{schoolId}/district-events` | `start`, `end` (ISO with offset, e.g. `2026-11-29T00:00:00-06:00`), `timeZone` (`America/Chicago`) | JSON array: `{type:"event-district", title, summary, description, starts_at, ends_at, start, end, all_day, allDay, recurring, url (Google Calendar link), uid, origin:"google", location}` |
| `GET /schools/{schoolId}/school-events` | same | `[{id, title, summary, description, start, end, allDay, recurring, url:"/feeds/{id}", origin:"parentsquare"}]` |
| `GET /schools/{schoolId}/class-events` | same | same shape as school-events |
| `GET /schools/{schoolId}/group-events` | same | `null` in capture (no group events) |

No CSRF header was sent on these GETs. FullCalendar semantics: all-day `end` is exclusive. Calendar page: `/schools/{schoolId}/calendars`. Event detail = `/feeds/{id}`.

### Sign-ups & volunteer slots — HTML

* `GET /schools/{schoolId}/sign_ups` (also `/sections/{id}/sign_ups`, `/groups/{id}/sign_ups`): list of `li.feeds-list-item`, each embedding the full wish list.
* Detail `GET /feeds/{feedId}`.
* Markup: `.volunteer-list` > heading `h3.wish-list-head` ("Wish List"), date `.wish-list-date h4` ("Friday, Dec 18"); rows `.wish-list-item-row[id=wish_list_item_{id}]`; item name `.wish-list-item-name p`; `.count-open` ("0 open"), `.count-filled`; mobile text `.wish-list-item-quantity` ("4 of 4 filled"); entries `li.col-sign-ups-entry[id=sign_up_{id}]` with `a[href=/schools/{sid}/users/{uid}]` name, `.sign-up-note` quantity "(4)", optional `p` note; action `[data-sign-up-button]` (`closed` in capture). Header summary "53/53 Items". Volunteer time-slot sign-ups (conference-style) were not present in the capture; their markup is unknown.

### Photos / files — HTML

* `GET /schools/{schoolId}/feeds/photos?page=N` (9 pages), `/feeds/files?page=N` (10 pages), `/feeds/videos`; also per section/group: `/sections/{id}/feeds/photos`, `/groups/{id}/feeds/photos`.
* Each post is `.ps-accordion-group[id=feed{feedId}]`; title `.subject`; metadata `ul.note-at-top li` (author link, "Updated …", date label); description `.description.ps-author-html`; attachments `ul.attachments > li` as above (photos: `li.image` with thumbnail + `img[fallback]` full-size signed URL).

### Directory — JSON:API

`GET /api/v2/schools/{schoolId}/directory`, `Accept: application/vnd.api+json`, `X-CSRF-Token` sent. Response `{data:{id:"SchoolDirectory-10001", type:"school_directory", attributes:{hidden, staff_count}, relationships:{institute, departments, staff}}, included:[institute, department[], staff[] {id, first_name, last_name, role, user_title}]}`.

### Other pages seen

* `/schools/{id}/links` — HTML table of links (`#link_{id}`). See "Links" below.
* `/schools/{id}/groups` — React shell (GetGroups, mapped). `/schools/{id}/secure_documents` — React shell; data API mapped below (Documents).
* `POST /pusher/auth` (realtime channel auth), `POST /csp_report` — not needed.

### Calendar iCalendar feed — verified live 2026-12-13 CT

| Method & path | Auth | Response |
|---|---|---|
| `GET /schools/{schoolId}/calendars.ics` | Session cookie required. Anonymous request gets 302 to `/signin`. | `200 text/calendar; charset=UTF-8`, no redirect when signed in |
| `GET /schools/{schoolId}/users/{subscribeToken}/calendar.ics` | None. The per-user token in the path is the credential. | `200 text/calendar`, same events |

* The calendar page `/schools/{schoolId}/calendars` links "Download" to `/schools/{schoolId}/calendars.ics` and "Subscribe" to a per-user tokenized `webcal://www.parentsquare.com/schools/{schoolId}/users/<token>/calendar.ics`. The token is in the path, not a query parameter, and the page warns not to put that link on a public calendar. The MCP server does not use or store the token; it fetches the session-authenticated `.ics`.
* Sample (school 10001): 14,739 bytes, 73 VEVENTs, `PRODID` icalendar-ruby, `VTIMEZONE` America/Chicago, LF line endings, no folded lines. Every event was all-day (`DTSTART;VALUE=DATE`); 51 had `DTEND` (exclusive; sometimes equal to DTSTART), 22 had none. UIDs are `<feedId>`parentsquare.com` for ParentSquare events (59) or Google-style for imported district events (14). No LOCATION, CATEGORIES, URL or RRULE.
* Coverage: first event 2026-12-18, last start 2027-05-28 (last end 2027-05-29). No past events were included; the feed runs from roughly the current date to the end of the school year. For past events use `list_events` with a date range.
* MCP tool: `get_calendar_ics` (`schoolId`, `start`, `end`, `format` = `events` | `raw`). The parser in `src/ics.ts` handles folded lines, escaping, `VALUE=DATE`, UTC `Z`, `TZID` and floating times.
* Not checked: whether `/sections/{id}/calendars.ics` or `/groups/{id}/calendars.ics` exist.

### Students, classes and groups — verified live 2026-12-13 CT

| Source | What it gives |
|---|---|
| Navigation on any page | Students (`a[href="/students/{id}/dashboard"]`, name + grade), "My Classes" (`/sections/{id}/feeds`, section id + name), "My Groups" (`/groups/{id}/feeds`) |
| `GET /students/{studentId}/dashboard` | `ul.sections-list > li.sections-list-item`: class name in `.sections-list-info .bold`, teachers in `a[href^="/schools/{sid}/users/"]`. **No section ids**, so the class name is matched to the navigation's "My Classes" to get the section id. No groups are listed here. |
| `POST /graphql` `GetGroups($institute, $studentId = null)` | Used by the React Groups page (`/schools/{id}/groups`, bundle `GroupsIndex-*.js`). `groupsIndex.list.categorizedGroups[].groups[] {id, name, category}`. With `studentId`, returns only that student's groups. Live: no filter -> [Example Group A]; StudentA -> none; StudentB -> [5th Grade Show Choir]. |

Live mapping: StudentA (40000001, Kindergarten) -> class `KINDERGARTEN-01-TEACHER-A` (section 50000001), no groups. StudentB (40000002, 5th Grade) -> class `Teacher E's Homeroom` (section 50000002), group `Example Group A` (6000001).

### Audience / scope labels — verified live 2026-12-13 CT

* Feed and sign-up cards carry `data-feed-levels` (JSON array of audience names). Photo/file posts show the audience in the last `li` of `ul.note-at-top`. Calendar class events carry the class name in `summary`; group events the group name.
* Scope labels: `school` (audience = this school), `district` (several school names, e.g. `["EXAMPLE ELEMENTARY", "EXAMPLE HIGH SCHOOL", "EXAMPLE JUNIOR HIGH"]`), `class:<name>[, <name>...]`, `group:<name>`. `scopes` lists each audience separately.
* Class vs group names come from the "My Classes" / "My Groups" links in the navigation of the **same** page: `/sections/{id}/feeds`, `/sections/{id}/feeds/photos|files`, `/sections/{id}/sign_ups` (and the `/groups/...` equivalents). No extra requests.
* 0.3.0 removed the per-child `student` filter added in 0.2.0, and the `studentId` filter on `get_attendance`. Every tool returns all children's data.
* **Not child-scoped:** the school feed, sign-ups, photos and class-events returned identical content after visiting StudentA's dashboard and after visiting StudentB's dashboard (only per-request CSRF/authenticity tokens differed). Defaults therefore already cover all children.
* Section feeds `/sections/{id}/feeds` (and `/feeds/photos`, `/feeds/files`) return that class's posts **without** school-wide posts; group feeds likewise.
* Section calendar JSON: `/sections/50000001/class-events` returned the same 51 kindergarten events as `/schools/10001/class-events`; `/sections/50000002/class-events` and `/groups/6000001/group-events` returned `null` (no events). StudentB's class currently has no class calendar events.
* The ICS feed has no audience field, so `get_calendar_ics` returns no scope labels (0.2.0 attributed them by fetching the JSON calendars; that was removed to keep it at one request).

### Roster cache and `students` tags — 0.4.0, verified live 2026-12-13 CT

* The MCP server keeps a roster cache (`~/.cache/parentsquare-mcp/roster.json`, mode 600): per account user + school, the students and each student's classes (dashboard `ul.sections-list` matched to nav section ids) and groups (per-student `GetGroups`).
* Items are joined server-side: `school`/`district` -> all students; `class:<name>`/`group:<name>` -> students listing that class/group by name; `list_groups` joins by group id.
* Unknown class/group on an item that matched no student -> one refresh of that part (dashboards or per-student `GetGroups`), max one refresh per tool call, 10-minute cooldown per unknown key, 7-day max age.
* Detail pages (`/feeds/{id}`) have no class/group nav links; classification there uses the roster's class and group names.
* `GetGroups` without `studentId` returns all account groups in one call (live: [Example Group A]) but does not say which child; the roster supplies that. Exposed as MCP tool `list_groups`.
* `DirectMessageThreadList` still accepts `studentId` on the backend, but the MCP tool no longer exposes it (messages are parent-level).
* The ICS feed has no audience, calendar name or CATEGORIES, so `get_calendar_ics` events are not tagged with `students`.

### Sign-up badge — verified live

`[data-slot=post-header-activity-text]` shows `53/53 Items` for 70000002 (14 items, 53 filled units of 53 requested) and `74/11 Items` for 70000005 (11 items, 74 filled units of 11 requested; three items pledged 22 each). The badge is ParentSquare's own text, not a parse error; `counts` is computed from the item rows instead.

### Links — verified live 2026-12-13 CT

| Method & path | Response |
|---|---|
| `GET /schools/{schoolId}/links` | HTML table of links (`#feeds-list[aria-label=Links]` > `#links[data-institute-id][data-institute-type]` > `table[aria-label=Links]`) |
| `GET /sections/{sectionId}/links`, `GET /groups/{groupId}/links` | Same template for one class / group. Linked from the school-toggle dropdown on the Links page (`a[href="/sections/{id}/links"]`, `a[href="/groups/{id}/links"]`). |

* Row: `tr[id="link_{linkId}"]`; link `td a[href]` (external URL, `target=_blank`) with the title as its text; an icon `i.fa-circle.event-school|event-class|event-group` shows the level; owner label in `td span.ps-remark` (e.g. the school name). Empty page: text "No links". No pagination.
* Live: the school page lists 4 school-level links; both class pages and the group page show "No links".
* MCP tool `parentsquare_list_links` (`schoolId`, `sectionId`, `groupId`, `includeClassesAndGroups`). Default: one request (school page) plus `classAndGroupLinkPages` read from that page's dropdown. `includeClassesAndGroups` adds one request per class/group page. Tags: school page -> all students (a row whose icon marks it class/group is joined by its owner name); class/group page -> students with that section/group id in the roster.

### Documents (secure documents) — verified live 2026-12-13 CT

* `/schools/{schoolId}/secure_documents` is a React shell (`#react-app-root`, `data-app-context` ns=`secure_documents`); route lazy-loads `ParentSecureDocumentsPage-*.js`. Districts have `/districts/{districtId}/secure_documents`.
* Data: `POST /graphql` `ParentSecureDocumentsView($input: ParentSecureDocumentsViewInput!)`, variables `{input: {language: "en"}}`. `language` is required and non-null (omitting it or passing null returns a GraphQL validation error).
* Response `parentSecureDocumentsView`: `documents[] {id, mainSecureDocumentId, documentTitle, body, sentAt, signatureRequired, deadline, signed, signedAt, signerFullName, signerUserId, completedOffline, signatureExpired, instituteId, instituteType, instituteName, studentId, studentName, studentKey, showDueDate, reviewAndSignPath, viewDocumentPath, studentProfilePath, signerProfilePath}`, `instituteFilterOptions[] {instituteId, instituteType, instituteName}`, `studentFilterOptions[] {studentKey, studentName}`. Filtering and paging happen in the browser (the page slices the full list).
* `reviewAndSignPath` points at `/student_secure_documents/{id}/secure_document_signature/new` (signing flow, a write; not used). `viewDocumentPath` opens the document. `/main_secure_documents/{mainSecureDocumentId}` is a related route.
* Live: `documents: []` (the page shows "No documents found."), so field shapes are from the bundle and fixtures, not from live documents.
* MCP tool `parentsquare_list_documents` (`schoolId`, `status` all|pending|signed, `includeBody`, `language`, `limit`, `offset` -> `nextOffset`). Metadata and URLs only; no file contents are downloaded. `students` comes from the document's own `studentId` (matched to the roster), else all students.

### Student dashboards — verified live 2026-12-13 CT

* `GET /students/{studentId}/dashboard`: student name + grade, "Student ID" (external id), Contacts (the parent), Classes (class name + teacher links), and buttons "View Attendance" (Attendance Plus page for that student, `/schools/{schoolId}/attendance_plus/students/{uuid}`) and "View Communication" (disabled: "Your student has not activated their account"; it would open `/students/{studentId}/communications_dashboard`).
* Everything else on the dashboard is already returned by `parentsquare_list_students` (name, grade, external id, classes, teachers). No dashboard tool was added.

### Attendance Plus (school-recorded attendance) — verified live 2026-12-13 CT

Exists for this school (`periodAttendanceEnabled: true`, `currentUserIsParent: true` in the page's app context). It is **not** the same as `parentsquare_get_attendance`, which lists absences the parent reported through ParentSquare. Attendance Plus shows attendance recorded by the school in its student information system.

Page: `/schools/{schoolId}/attendance_plus/students/{permanentStudentUuid}` (React, bundle `StudentProfile-*.js`). All data is `POST /graphql`; the student can be addressed by `studentId` (Int) instead of the uuid, so the dashboard is not needed.

| operationName | Variables | Returns (parent view) |
|---|---|---|
| `attendancePlusSchoolYearList` | `{institute, studentId}` or `{institute, permanentStudentUuid}` | `[{id, name, active, startDate, endDate, isDefaultData}]` |
| `AttendancePlusStudentProfile` | `{institute, studentId, schoolYearId}` | `{studentId, permanentStudentUuid, studentName, externalId, grade, schoolId, schoolName, daysEnrolled, daysAbsent, excusedAbsences, unexcusedAbsences, totalDaysTardy, totalPeriodsTardy, attendanceRate, longestStreak, mostMissedDaysOfWeek[], enrollmentStart, enrollmentEnd}`. Staff-only fields (tier, parents, sections, actionHistory, assignments) are skipped in parent view (`@skip(if: $isParentView)`); if `$isParentView` is declared it must be used, otherwise omit it. |
| `attendancePlusStudentAttendanceCalendar` | `{institute, studentId, schoolYearId}` | `attendancePlusCalendar {startDate, endDate, weekdays[], holidays[] {date, reason}}` (school calendar; weekends are `non_enrollment`) and `attendanceIngestionStudentAbsenceHistory[] {attendanceDate, normalizedAbsenceType, sisAbsenceCode, sisTitle, sisDescription, excludeFromDaysAbsent, isSuspension, value, meridiem}` (day-level records) |
| `attendancePlusStudentAbsenceHistory` | same | `[{attendanceDate, duration (full_day / period), period, sectionName, normalizedAbsenceType, reason}]` (day rows plus one row per missed period) |
| `attendanceIngestionStudentPeriodAbsenceHistory` | same | `periodAttendance[] {date, totalPeriodsAbsent, ..., records[] {period, sectionName, sisAbsenceCode, sisTitle, sisDescription}}`, `summary` |
| others (not used) | | `attendanceIngestionStudentSchedule`, `AttendancePlusStudentAttendanceMetrics` (by weekday/month/period/class), `AttendancePlusStudentNotes`, `attendancePlusActionHistory` (staff) |

* Live: StudentA had 1 school year, 76 days enrolled, 4 days absent (all excused), 95% rate, 4 absence days; StudentB had 2 school years (current + previous), 3 days absent, 96% rate.
* MCP tool `parentsquare_get_attendance_plus` (`schoolId`, `schoolYearId`, `includeHistory`). Every student on the account; per student 2 requests (years + profile) or 4 with history (adds day history and day/period history). History is grouped by date with `periods[]`.

### Calendar ICS vs list_events — compared live 2026-12-13 CT

Same account, `get_calendar_ics` (whole feed) vs `list_events` (district + school + class + group JSON). Events matched by key: ICS UID `<feedId>@parentsquare.com` = `list_events` `id` for ParentSquare events; Google-style UID = `list_events` `uid` for imported district events.

| Range | ICS | list_events | Matched | Only ICS | Only list_events |
|---|---|---|---|---|---|
| ICS coverage 2026-12-18 .. 2027-05-28 | 73 | 73 | 73 | 0 | 0 |
| School year 2026-08-01 .. 2027-07-31 | 73 | 159 | 73 | 0 | 86 (all before 2026-12-18: Aug 18, Sep 22, Oct 31, Nov 12, Dec 3) |

Field comparison of the 73 matched events:

* Same: title/summary, start, all-day flag, description (all empty), location (all empty).
* `end` differs for 33 events, all ParentSquare-origin, single-day, all-day: the ICS writes `DTEND` equal to `DTSTART` (inclusive), while `list_events` returns the next day (exclusive). District (Google) events and multi-day events use the exclusive end in both. Normalizing (`endDateInclusive` in the ICS tool, or `end` - 1 day for all-day `list_events` ends) makes them equal. 22 class events have no `end` in either.
* `url` differs for the 14 district events: `list_events` gives the Google Calendar event link, the ICS has no URL.
* Only `list_events`: `source`, `calendar`, `scope`/`scopes`, `students`, `origin`, `recurring`. The ICS has no audience or calendar field.
* Only ICS: `endDateInclusive`, `feedId`.
* Both contain the same duplicate-looking entries (e.g. "Early Release" from the district calendar and from the school/class calendar on the same day).

Which to use: `list_events` for anything in the past, for per-child / per-calendar scope, and for date ranges; `get_calendar_ics` for a single request that returns the upcoming feed (today to the end of the school year), e.g. to hand an .ics file to a calendar app.

## Pagination summary

| Area | Mechanism |
|---|---|
| Posts, photos, files | `?page=N`, HTML pagination links |
| Message threads | `page`, `pageSize`, `hasNextPage` |
| Thread messages | cursor `messagesBeforeCursor` / `oldestMessageCursor` |
| Absence reports | cursor `cursor` / `nextCursor`, `limit` |
| Calendar | date range `start`/`end` |
| Links | none (single page) |
| Documents | client-side; MCP tool uses `limit`/`offset` -> `nextOffset` |
| Attendance Plus | per student and school year |

## Verified vs inferred (updated after live test, 2026-12-13 CT)

* **Verified live with password login (read-only):** login flow and redirect chain, session cookie names, all 16 MCP tools (`npm run test:live`: 16/16 pass); in 0.1.1, `get_calendar_ics` and the session-authenticated `/schools/{id}/calendars.ics` feed (17 tools, 19/19 calls pass), post detail `/feeds/70000004`, notices empty state, section feed `/sections/{id}/feeds`, message pagination to older messages, session cache reuse and re-login after an invalid session.
* **Verified from capture**: endpoint paths, GraphQL operations and response shapes, calendar JSON, directory JSON:API, HTML selectors for feeds, details, sign-ups, photos/files, CSRF meta tag.
* **Still inferred / unknown**: MFA flow, markup of non-empty notices, comment-item markup (all sampled posts had 0 comments), volunteer time-slot sign-up markup, exact session lifetime (cookies carry expiries from +6 months to +20 years, but server-side expiry is unknown).
* Live samples (sanitized: CSRF tokens, signed-URL signatures and the account email redacted) are in `capture/live/` (not in this repo); scrubbed copies are in `server/fixtures/` and are used by `npm run test:fixtures`.

## 0.5.0 MCP server changes

* Tool names carry a `parentsquare_` prefix. Added `parentsquare_healthcheck` and `parentsquare_submit_login_code`.
* Login: timeouts, shared lazy login, persisted failed-login backoff, session cache bound to a salted credential digest, block-page detection, MFA detection (`/mfa/submit`), 429 + Retry-After.
* `/mfa/send_code` and `/mfa/submit` are known from the web bundle only; the submit payload (`data_value`, `email`/`phone`, `code`, plus hidden form fields) is inferred, not observed.
