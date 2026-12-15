# parentsquare-mcp

[![license](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![node](https://img.shields.io/badge/node-%3E%3D22-brightgreen.svg)](package.json)

An unofficial [Model Context Protocol](https://modelcontextprotocol.io) server for [ParentSquare](https://www.parentsquare.com), the school parent portal. It gives an AI assistant 24 tools for posts and announcements, direct messages, the calendar, sign-ups and RSVPs, photos and files, links, documents, attendance, the staff directory, and the children, classes and groups on the account. All tools are read-only except `parentsquare_submit_login_code`, which only finishes a login that is waiting for a verification code.

> **Unofficial private API.** ParentSquare has no public API for parents. This server signs in like the website does and reads the same private pages, JSON endpoints and GraphQL queries the web app uses. Most data is parsed from HTML. ParentSquare can change any of this without notice, which can break the server. It is not affiliated with or endorsed by ParentSquare. Use it only with your own account and keep request volume modest.

**Contents:** [Features](#features) · [Quick start](#quick-start) · [Configuration](#configuration) · [Tools](#tools) · [Tool reference](#tool-reference) · [How it works](#how-it-works) · [Data notes and caveats](#data-notes-and-caveats) · [Troubleshooting](#troubleshooting) · [Security and privacy](#security-and-privacy) · [Development](#development) · [Changelog and license](#changelog-and-license)

## Features

Things you can ask an assistant that has this server connected:

- **Posts:** "What did the school post this week?" / "Summarize the latest class posts for each child."
- **Messages:** "Do I have unread messages?" / "Show my conversation with the office." / "Search my messages for picture day."
- **Calendar:** "What events are coming up in the next two weeks?" / "Any early release days this month?"
- **Sign-ups:** "Are there open sign-ups or volunteer slots?" / "What is still needed for the class party?"
- **Photos and files:** "List recent photo posts." / "What files has the school shared?"
- **Attendance:** "How many days has each child missed this year?" / "What absences did I report?"
- **Documents and links:** "Are there documents waiting for my signature?" / "What links has the school posted?"
- **Account:** "Which classes and groups is each child in?" / "Who are the staff at the school?"

Every call returns data for **all** children on the account. There are no child filter parameters; items are tagged with the children they apply to (see [Server-side child tagging](#server-side-child-tagging)).

## Quick start

**Requirements:** Node.js 22 or newer, and a ParentSquare parent account: email (or phone) and password, or a signed-in browser session cookie.

### 1. Run the server with npx

No clone or build step is needed. Once the package is published, `npx` downloads it from npm and runs it (the process waits for an MCP client on stdin; press Ctrl+C to stop):

```bash
PARENTSQUARE_EMAIL=you@example.com PARENTSQUARE_PASSWORD=... npx -y parentsquare-mcp
```

Nothing contacts ParentSquare until the first tool call.

In normal use you do not start it by hand: your MCP client launches it, with the credentials in the client configuration (see below). Credentials can also go in a `.env` file in the working directory (see `.env.example`). The file is read from the working directory unless `PARENTSQUARE_ENV_FILE` is set, and it never overrides variables already in the environment.

To install the `parentsquare-mcp` command globally instead, run `npm install -g parentsquare-mcp`.

**From source:** if you have a copy of the source tree, run `npm ci && npm run build` in `server/` and start the server with `node dist/index.js` (or point the client at `dist/index.js` instead of `npx`).

### 2. Connect a client

The examples below run the server with `npx -y parentsquare-mcp`, so they need no local paths.

#### Claude Desktop: JSON config

Edit `claude_desktop_config.json` (macOS: `~/Library/Application Support/Claude/`; Windows: `%APPDATA%\Claude\`):

```json
{
  "mcpServers": {
    "parentsquare": {
      "command": "npx",
      "args": ["-y", "parentsquare-mcp"],
      "env": {
        "PARENTSQUARE_EMAIL": "you@example.com",
        "PARENTSQUARE_PASSWORD": "your-password"
      }
    }
  }
}
```

On Windows, if Claude Desktop cannot find `npx`, use `"command": "cmd"` and `"args": ["/c", "npx", "-y", "parentsquare-mcp"]`.

#### Claude Code

```bash
claude mcp add parentsquare \
  --env PARENTSQUARE_EMAIL=you@example.com \
  --env PARENTSQUARE_PASSWORD=your-password \
  -- npx -y parentsquare-mcp
```

#### OpenCode

In `opencode.json` (project) or `~/.config/opencode/opencode.json`:

```json
{
  "mcp": {
    "parentsquare": {
      "type": "local",
      "command": ["npx", "-y", "parentsquare-mcp"],
      "environment": {
        "PARENTSQUARE_EMAIL": "you@example.com",
        "PARENTSQUARE_PASSWORD": "your-password"
      },
      "enabled": true
    }
  }
}
```

#### Cursor

In `.cursor/mcp.json` (project) or `~/.cursor/mcp.json`, use the same shape as the Claude Desktop JSON config (`mcpServers`).

#### Generic stdio

Any MCP client that launches a local stdio server can run:

```text
command: npx
args:    ["-y", "parentsquare-mcp"]
env:     PARENTSQUARE_EMAIL, PARENTSQUARE_PASSWORD (or PARENTSQUARE_SESSION_COOKIE)
```

`npx -y parentsquare-mcp --help` prints usage and `--version` prints the version.

#### Streamable HTTP (optional)

```bash
npx -y parentsquare-mcp --http --port 3333
# listening on http://127.0.0.1:3333/mcp
```

Set the credentials as environment variables in the same shell. The HTTP transport is stateless, accepts `POST /mcp` only, and binds to `127.0.0.1` (localhost only). If `--port` is omitted it uses `PORT`, or 3333. It has no authentication of its own, so do not expose it beyond localhost. Because each request gets a new server instance, a login waiting for a verification code cannot be finished over HTTP with `parentsquare_submit_login_code`.

#### Claude Desktop: .mcpb bundle (from source)

A Claude Desktop bundle can be built from the source tree:

```bash
npm run mcpb     # writes mcpb-build/parentsquare-mcp-0.6.1.mcpb
```

Open the `.mcpb` file with Claude Desktop (or drag it into Settings, Extensions). Claude Desktop asks for the email and password (and optionally a session cookie) and stores the password and cookie as sensitive settings.

## Configuration

Credentials come only from environment variables or `.env`. Nothing secret is hardcoded.

| Variable | Default | Description |
| --- | --- | --- |
| `PARENTSQUARE_EMAIL` | none | Login email or phone number. |
| `PARENTSQUARE_PASSWORD` | none | Login password. Sent only when posting the login form. |
| `PARENTSQUARE_SESSION_COOKIE` | unset | Fallback: a raw `Cookie` header copied from a signed-in browser (for example `ps_s=...; ps_r=...`). When set, it is used instead of email and password. |
| `PARENTSQUARE_SCHOOL_ID` | first school on the account | Default school id when a tool call omits `schoolId`. |
| `PARENTSQUARE_TIMEZONE` | `America/Chicago` | Time zone for `parentsquare_list_events` when `timeZone` is omitted. |
| `PARENTSQUARE_CACHE_FILE` | `~/.cache/parentsquare-mcp/session.json` | Session cache path. |
| `PARENTSQUARE_ROSTER_FILE` | `roster.json` next to the session cache | Roster cache path. |
| `PARENTSQUARE_LOGIN_GUARD_FILE` | `login-guard.json` next to the session cache | Failed-login guard path. |
| `PARENTSQUARE_ROSTER_MAX_AGE_DAYS` | `7` | Rebuild the roster after this many days. |
| `PARENTSQUARE_ROSTER_UNKNOWN_COOLDOWN_MIN` | `10` | Minutes before the same unknown class or group can trigger another roster refresh. |
| `PARENTSQUARE_LOGIN_BACKOFF_MIN` | `15` | Pause after rejected credentials, in minutes. Doubles with each consecutive failure, up to 16 times the base. |
| `PARENTSQUARE_TIMEOUT_MS` | `30000` | Per-request timeout in milliseconds. |
| `PARENTSQUARE_MAX_429_RETRIES` | `2` | Retries after HTTP 429. |
| `PARENTSQUARE_MAX_RETRY_AFTER_MS` | `60000` | Longest `Retry-After` the server will wait for after a 429. |
| `PARENTSQUARE_MIN_DELAY_MS` | `350` | Minimum spacing between requests, in milliseconds. Requests are serialized. |
| `PARENTSQUARE_BASE_URL` | `https://www.parentsquare.com` | Override the ParentSquare base URL (used by tests). |
| `PARENTSQUARE_USER_AGENT` | a browser User-Agent | Override the User-Agent header. |
| `PARENTSQUARE_ENV_FILE` | `./.env` in the working directory | Path to the `.env` file to load. |
| `XDG_CACHE_HOME` | `~/.cache` | Base directory for the default cache locations. |
| `PORT` | `3333` | Port for `--http` when `--port` is not given. |

## Tools

All tools are read-only except `parentsquare_submit_login_code`. Results are minified JSON. Since 0.5.0 every tool name starts with `parentsquare_`.

| Tool | Description |
| --- | --- |
| `parentsquare_healthcheck` | Credential sources (set or not set), session status, named status and fix |
| `parentsquare_submit_login_code` | Submit a verification code when a login is waiting for one |
| `parentsquare_list_schools_and_students` | Account overview: user, schools, students, classes and groups |
| `parentsquare_list_students` | One entry per child with grade, school, classes and groups |
| `parentsquare_list_groups` | All groups on the account, each tagged with `students` |
| `parentsquare_list_posts` | School feed posts, or a class or group feed |
| `parentsquare_get_post` | One post: body, author, audience, attachments, comments, sign-up lists |
| `parentsquare_list_notices` | Alerts & Notices page |
| `parentsquare_list_message_threads` | Direct-message threads |
| `parentsquare_get_message_thread` | Participants and messages of one thread |
| `parentsquare_search_messages` | Search direct messages |
| `parentsquare_get_unread_message_count` | Unread direct-message count |
| `parentsquare_get_attendance` | Absences reported by the parent |
| `parentsquare_list_events` | Calendar events in a date range, from district, school, class and group calendars |
| `parentsquare_get_event` | Event detail |
| `parentsquare_get_calendar_ics` | The school's iCalendar feed, parsed or raw |
| `parentsquare_list_signups` | Sign-ups & RSVPs with structured counts |
| `parentsquare_get_signup` | Sign-up items and who signed up |
| `parentsquare_list_photos` | Posts with photos and media URLs |
| `parentsquare_list_files` | Posts with file attachments |
| `parentsquare_get_directory` | School staff directory |
| `parentsquare_list_links` | Links posted by the school, classes or groups |
| `parentsquare_list_documents` | Documents page metadata and signature status |
| `parentsquare_get_attendance_plus` | School-recorded attendance (Attendance Plus) for every child |

## Tool reference

Conventions used below:

- `schoolId` defaults to `PARENTSQUARE_SCHOOL_ID`, or the first school on the account.
- `scope` labels an item's audience: `school`, `district`, `class:<name>` or `group:<name>`. `scopes` lists each audience separately when an item targets several.
- `students` is a list of `{id, name}` for the children the item applies to.
- `view: "brief"` returns one short line per item, with fields separated by ` | `.
- Media URLs on `media.parentsquare.com` are signed and expire.
- Examples are scrubbed: names, ids and URLs are placeholders.

### `parentsquare_healthcheck`

Checks whether the server can reach ParentSquare signed in. Reports which credential sources are set (never their values), the session source, and a named status: `ok`, `credential_missing`, `credential_rejected`, `verification_code_required`, `blocked`, `rate_limited`, `network_error` or `session_expired`, with a fix.

Parameters: none.

Example response:

```json
{"version":"0.6.1","credentialSources":{"PARENTSQUARE_EMAIL":"set","PARENTSQUARE_PASSWORD":"set","PARENTSQUARE_SESSION_COOKIE":"not set"},"sessionCacheFile":"/home/user/.cache/parentsquare-mcp/session.json","sessionCacheExists":true,"status":"ok","sessionSource":"cache","accountBound":true,"httpStatus":302,"requests":1}
```

Notes: with a warm session it makes one request (`GET /`, which redirects to the school feed). It may sign in if there is no session.

### `parentsquare_submit_login_code`

Finishes a login that ParentSquare paused for a verification code (MFA). Only works while a login started by this server process is waiting for a code. It never starts a login or asks ParentSquare to send a code. This is the only tool that sends anything to ParentSquare besides signing in.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `code` | string | yes | The verification code ParentSquare sent |

Example response (shape based on the mocked tests; MFA has not appeared on the live test account):

```json
{"ok":true,"message":"Verification code accepted; the session is saved."}
```

Notes: if no login is waiting, the call fails and explains that. See [Verification codes (MFA)](#verification-codes-mfa).

### `parentsquare_list_schools_and_students`

Account overview: signed-in user, schools, students (ids, grades, dashboard links) with their classes and groups, and the classes and groups the parent belongs to. Start here to discover ids.

Parameters: none.

Example response:

```json
{"user":{"id":12345678,"name":"Parent One","role":"parent"},"schools":[{"id":10001,"name":"Example Elementary"}],"students":[{"id":40000001,"name":"Student A Example","firstName":"Student A","grade":"1st Grade","school":"Example Elementary","dashboardUrl":"https://www.parentsquare.com/students/40000001/dashboard","studentExternalId":"000001","classes":[{"id":50000001,"name":"1st Grade Homeroom","teachers":["Teacher A"]}],"groups":[]}],"classesAndGroups":[{"type":"section","id":50000001,"name":"1st Grade Homeroom","feedsUrl":"https://www.parentsquare.com/sections/50000001/feeds"}]}
```

### `parentsquare_list_students`

One entry per child on the account: student id, name, grade, school (id and name), dashboard URL, classes (id, name, teachers) and groups (id, name). Read from the roster cache.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `refresh` | boolean | no | Force a roster rebuild (default: use the cached roster) |

Example response:

```json
{"count":2,"students":[{"id":40000001,"name":"Student A Example","firstName":"Student A","grade":"1st Grade","school":{"id":10001,"name":"Example Elementary"},"dashboardUrl":"https://www.parentsquare.com/students/40000001/dashboard","studentExternalId":"000001","classes":[{"id":50000001,"name":"1st Grade Homeroom","teachers":["Teacher A"]}],"groups":[]},{"id":40000002,"name":"Student B Example","firstName":"Student B","grade":"4th Grade","school":{"id":10001,"name":"Example Elementary"},"dashboardUrl":"https://www.parentsquare.com/students/40000002/dashboard","studentExternalId":"000002","classes":[{"id":50000002,"name":"4th Grade Homeroom","teachers":["Teacher B"]}],"groups":[]}],"roster":{"source":"cache","fetchedAt":"2026-12-14T04:15:00.000Z","classesFetchedAt":"2026-12-14T04:15:00.000Z","groupsFetchedAt":"2026-12-14T04:15:00.000Z","cacheFile":"/home/user/.cache/parentsquare-mcp/roster.json"}}
```

Notes: `roster.source` is `cache` or `rebuilt`. When the cache is warm this tool makes no requests.

### `parentsquare_list_groups`

All groups on the account (one unfiltered GraphQL `GetGroups` call), each tagged with `students`: the children the group belongs to.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `schoolId` | integer | no | ParentSquare school id (default: first school on the account, or PARENTSQUARE_SCHOOL_ID) |

Example response:

```json
{"schoolId":10001,"count":1,"groups":[{"id":6000001,"name":"Example Choir","category":"Arts","scope":"group:Example Choir","students":[{"id":40000002,"name":"Student B Example"}],"feedsUrl":"https://www.parentsquare.com/groups/6000001/feeds"}]}
```

### `parentsquare_list_posts`

Posts and announcements from the school feed (or a class section or group feed), newest first, 10 per page. The school feed includes every child's class and group posts.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `view` | `full` \| `brief` | no | "full" (default) or "brief": one short line per item |
| `schoolId` | integer | no | ParentSquare school id (default: first school on the account, or PARENTSQUARE_SCHOOL_ID) |
| `sectionId` | integer | no | Class section id to list that class's feed instead |
| `groupId` | integer | no | Group id to list that group's feed instead |
| `page` | integer | no | 1-based page number |
| `includeText` | boolean | no | Include post body text (default true) |

Example response (full, `includeText: false`):

```json
{"path":"/schools/10001/feeds","page":1,"nextPage":2,"lastPage":31,"count":1,"posts":[{"id":70000004,"title":"Sample Post Title","url":"https://www.parentsquare.com/feeds/70000004","author":"Teacher A","authorUrl":"https://www.parentsquare.com/schools/10001/users/20000001","publishedAt":"2026-12-13T20:23:34.000Z","publishedLabel":"Dec 13, 2026","audience":["1st Grade Homeroom"],"level":"Example Elementary","activity":null,"images":["https://media.parentsquare.com/example.jpg"],"attachments":[],"event":null,"signupSummary":null,"kind":"post","scope":"class:1st Grade Homeroom","scopes":["class:1st Grade Homeroom"],"students":[{"id":40000001,"name":"Student A Example"}]}]}
```

Example response (`view: "brief"`):

```json
{"page":1,"nextPage":2,"lastPage":31,"count":2,"posts":["70000004 | 2026-12-13 | Sample Post Title | by Teacher A | for Student A","70000005 | 2026-12-11 | Early release reminder! | for Student A+Student B"]}
```

Notes: use `nextPage` to page forward. Body text can be long; set `includeText: false` or use `view: "brief"` for an overview.

### `parentsquare_get_post`

One post or feed item by id (`/feeds/:id`): full body text, author, date, audience, attachments with download URLs, event date, comments, and sign-up lists if present.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `feedId` | integer | yes | Feed/post id, e.g. 70000004 |

Example response:

```json
{"id":70000004,"title":"Sample Post Title","url":"https://www.parentsquare.com/feeds/70000004","author":"Teacher A","authorUrl":"https://www.parentsquare.com/schools/10001/users/20000001","publishedAt":"2026-12-13T20:23:34.000Z","publishedLabel":"Dec 13, 2026","audience":["1st Grade Homeroom"],"activity":null,"text":"Just a friendly reminder of this week's dress-up days!","images":["https://media.parentsquare.com/example.jpg"],"attachments":[],"event":null,"signupSummary":null,"kind":"post","comments":[],"commentCount":0,"appreciations":"0","signup":null,"scope":"class:1st Grade Homeroom","scopes":["class:1st Grade Homeroom"],"students":[{"id":40000001,"name":"Student A Example"}]}
```

Notes: no captured post had comments, so comment parsing is unverified.

### `parentsquare_list_notices`

The Alerts & Notices page (`/schools/:id/notices?html=true`), parsed from HTML.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `schoolId` | integer | no | ParentSquare school id (default: first school on the account, or PARENTSQUARE_SCHOOL_ID) |

Example response (empty state):

```json
{"schoolId":10001,"url":"https://www.parentsquare.com/schools/10001/notices","count":0,"notices":[],"note":"You have no new notices. Alerts and Notices are displayed for the past 3 weeks."}
```

Notes: only the empty state has been seen live, so parsing of notice items is best-effort. If nothing is parsed, a page text excerpt is returned in `note`.

### `parentsquare_list_message_threads`

Direct-message threads (GraphQL `DirectMessageThreadList`) with last message preview and unread state.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `view` | `full` \| `brief` | no | "full" (default) or "brief": one short line per item |
| `schoolId` | integer | no | ParentSquare school id (default: first school on the account, or PARENTSQUARE_SCHOOL_ID) |
| `page` | integer | no | 1-based page number |
| `pageSize` | integer | no | Threads per page (default 15) |

Example response (full):

```json
{"schoolId":10001,"currentPage":1,"hasNextPage":false,"count":1,"threads":[{"threadId":30000001,"chatThreadId":30000001,"title":"Teacher A","isGroupChat":false,"isPrivate":true,"isRead":true,"lastMessageAt":"2026-12-10T21:05:00.000Z","lastMessagePreview":"Student A will be picked up early today.","lastMessageAuthorId":12345678,"lastMessageHasAttachment":false,"messagesCount":4,"participantsCount":2}]}
```

Example response (`view: "brief"`):

```json
{"currentPage":1,"hasNextPage":false,"count":1,"threads":["30000001 | 2026-12-10 | Teacher A | Student A will be picked up early today."]}
```

Notes: pass `chatThreadId` to `parentsquare_get_message_thread`. In the brief view an unread thread gets an `unread` marker. Message tools are not tagged with children, because messages are between the parent and staff.

### `parentsquare_get_message_thread`

A conversation's participants and messages (GraphQL `DirectMessageThreadDetails` and `DirectMessageThreadMessages`), oldest first, with a cursor for older messages.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `chatThreadId` | integer | yes | chatThreadId from list_message_threads |
| `schoolId` | integer | no | ParentSquare school id (default: first school on the account, or PARENTSQUARE_SCHOOL_ID) |
| `messagesPerPage` | integer | no | Default 25 |
| `beforeCursor` | string | no | olderMessagesCursor from a previous call to page back |

Example response:

```json
{"chatThreadId":30000001,"title":"Teacher A","isGroupChat":false,"createdAt":"2026-09-01T14:00:00.000Z","messagesCount":30,"participants":[{"userId":12345678,"name":"Parent One","role":"Parent","children":[]},{"userId":20000001,"name":"Teacher A","role":"Teacher","children":[]}],"hasOlderMessages":true,"olderMessagesCursor":"EXAMPLE_CURSOR","messages":[{"id":31000001,"authorId":20000001,"author":"Teacher A","isCurrentUser":false,"sentAt":"2026-12-10T20:00:00.000Z","body":"Reminder: library books are due Friday.","isRedacted":false,"attachments":[],"reactions":[]}]}
```

Notes: when `hasOlderMessages` is true, call again with `beforeCursor` set to `olderMessagesCursor`.

### `parentsquare_search_messages`

Full-text search across direct messages (GraphQL `DirectMessageSearchMessages`). The operation was taken from the web app bundle and was not seen in captured traffic.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `query` | string | yes | Search text |
| `schoolId` | integer | no | ParentSquare school id (default: first school on the account, or PARENTSQUARE_SCHOOL_ID) |
| `page` | integer | no | 1-based page number |
| `pageSize` | integer | no | Results per page |

Example response:

```json
{"totalCount":1,"currentPage":1,"hasNextPage":false,"hits":[{"messageId":31000002,"chatThreadId":30000001,"threadTitle":"Teacher A","author":"Teacher A","sentAt":"2026-11-02T15:00:00.000Z","preview":"Picture day is next Tuesday.","attachmentNames":[]}]}
```

### `parentsquare_get_unread_message_count`

Number of unread direct messages (GraphQL `DirectMessageUnreadCount`).

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `schoolId` | integer | no | ParentSquare school id (default: first school on the account, or PARENTSQUARE_SCHOOL_ID) |

Example response:

```json
{"unread":0}
```

### `parentsquare_get_attendance`

Absences reported by the parent (GraphQL `parentAbsenceReporting*`): reportable students, reason options, and absence reports with dates, reason, message and attachments, for all children.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `schoolId` | integer | no | ParentSquare school id (default: first school on the account, or PARENTSQUARE_SCHOOL_ID) |
| `limit` | integer | no | Default 50 |
| `cursor` | string | no | nextCursor from a previous call |

Example response:

```json
{"schoolId":10001,"students":[{"studentId":40000001,"fullName":"Student A Example","schoolName":"Example Elementary","availability":"AVAILABLE","availabilityReason":null}],"reasonOptions":[{"value":"illness","label":"Illness","messageRequired":false}],"hasNextPage":false,"nextCursor":null,"count":1,"absenceReports":[{"uuid":"00000000-0000-4000-8000-000000000001","students":[{"id":40000001,"name":"Student A Example"}],"studentId":40000001,"student":"Student A Example","startDate":"2026-09-02","endDate":"2026-09-02","reason":"illness","reasonLabel":"Illness","message":"","reportedBy":"Parent One","spans":[{"date":"2026-09-02","allDay":true,"startTime":null,"endTime":null}],"attachments":[]}]}
```

Notes: this is what the parent reported, not the school's official record. For school-recorded attendance use `parentsquare_get_attendance_plus`. See [Parent-reported attendance vs Attendance Plus](#parent-reported-attendance-vs-attendance-plus).

### `parentsquare_list_events`

Calendar events in a date range, merged from the district, school, class and group calendars (`/schools/:id/{district,school,class,group}-events`). Default range is today through 30 days ahead. Each event has a `scope` and `students`.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `view` | `full` \| `brief` | no | "full" (default) or "brief": one short line per item |
| `schoolId` | integer | no | ParentSquare school id (default: first school on the account, or PARENTSQUARE_SCHOOL_ID) |
| `start` | string | no | Start date YYYY-MM-DD |
| `end` | string | no | End date YYYY-MM-DD |
| `timeZone` | string | no | IANA time zone, default America/Chicago |

Example response (full):

```json
{"schoolId":10001,"start":"2026-12-18","end":"2027-01-17","timeZone":"America/Chicago","count":2,"events":[{"id":null,"uid":"example-district-uid","source":"district","type":"event-district","title":"Winter Break","calendar":"Example District Calendar","description":null,"start":"2026-12-21","end":"2027-01-02","allDay":true,"recurring":false,"location":null,"url":"https://calendar.google.com/calendar/event?eid=EXAMPLE","origin":"google","scope":"district","scopes":["district"],"students":[{"id":40000001,"name":"Student A Example"},{"id":40000002,"name":"Student B Example"}]},{"id":80000010,"uid":null,"source":"school","type":null,"title":"End of Second Nine Weeks","calendar":"Example Elementary","description":null,"start":"2026-12-18","end":"2026-12-19","allDay":true,"recurring":false,"location":null,"url":"https://www.parentsquare.com/feeds/80000010","origin":"parentsquare","scope":"school","scopes":["school"],"students":[{"id":40000001,"name":"Student A Example"},{"id":40000002,"name":"Student B Example"}]}],"note":"All-day end dates follow FullCalendar semantics (exclusive). District events come from linked calendars (e.g. Google) and use uid instead of id."}
```

Example response (`view: "brief"`):

```json
{"start":"2026-12-18","end":"2027-01-17","count":2,"events":["example-district-uid | 2026-12-21 | Winter Break | district | for Student A+Student B","80000010 | 2026-12-18 | End of Second Nine Weeks | school | for Student A+Student B"]}
```

Notes: all-day `end` dates are exclusive (the day after the last day). If one calendar fails, the others are still returned and the failure is listed in `errors`. See [Calendar: list_events or get_calendar_ics](#calendar-list_events-or-get_calendar_ics).

### `parentsquare_get_event`

An event's detail page. Events are feed posts (`/feeds/:id`), so the result has the same shape as `parentsquare_get_post`, plus event date and time.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `feedId` | integer | yes | Event id from list_events (ParentSquare-origin events) |

Example response:

```json
{"id":80000010,"title":"End of Second Nine Weeks","url":"https://www.parentsquare.com/feeds/80000010","author":"Example Elementary","authorUrl":null,"publishedAt":"2026-08-01T12:00:00.000Z","publishedLabel":"Aug 1, 2026","audience":["Example Elementary"],"activity":null,"text":"End of the second nine weeks.","images":[],"attachments":[],"event":{"dateLabel":"Dec 18, 2026","timeLabel":null,"startDate":"2026-12-18","endDate":"2026-12-18","allDay":true,"repeats":null,"icsUrl":"https://www.parentsquare.com/feeds/80000010.ics"},"signupSummary":null,"kind":"event","comments":[],"commentCount":0,"appreciations":null,"signup":null,"scope":"school","scopes":["school"],"students":[{"id":40000001,"name":"Student A Example"},{"id":40000002,"name":"Student B Example"}]}
```

Notes: district events from linked calendars have no ParentSquare feed id (`id: null`), so they cannot be opened with this tool.

### `parentsquare_get_calendar_ics`

The school's login-only iCalendar feed (`/schools/:id/calendars.ics`). Returns parsed events as JSON by default, or the raw ICS text.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `schoolId` | integer | no | ParentSquare school id (default: first school on the account, or PARENTSQUARE_SCHOOL_ID) |
| `start` | string | no | Only events on/after this date (YYYY-MM-DD) |
| `end` | string | no | Only events on/before this date (YYYY-MM-DD) |
| `format` | `events` \| `raw` | no | "events" (default) parsed JSON, or "raw" ICS text |

Example response (`format: "events"`):

```json
{"schoolId":10001,"url":"https://www.parentsquare.com/schools/10001/calendars.ics","timeZone":"America/Chicago","coverage":{"firstStart":"2026-12-18","lastStart":"2027-05-28","totalEvents":73},"filter":{"start":null,"end":null},"count":1,"note":"All-day events: `end` is the raw DTEND (exclusive per iCalendar; ParentSquare often sets it equal to DTSTART), `endDateInclusive` is the last day. feedId (from UID '<id>@parentsquare.com') can be passed to get_event. The feed has no class/audience field, so events carry no scope label; use list_events for per-calendar scope.","events":[{"uid":"80000010@parentsquare.com","summary":"End of Second Nine Weeks","start":"2026-12-18","end":"2026-12-18","endDateInclusive":"2026-12-18","allDay":true,"timeZone":null,"location":null,"description":null,"url":null,"categories":[],"recurrence":null,"feedId":80000010}]}
```

Example response (`format: "raw"`): the ICS text itself.

```text
BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:80000010@parentsquare.com
DTSTART;VALUE=DATE:20261218
SUMMARY:End of Second Nine Weeks
END:VEVENT
END:VCALENDAR
```

Notes: ICS events have no `scope` or `students` tags. See [Calendar: list_events or get_calendar_ics](#calendar-list_events-or-get_calendar_ics).

### `parentsquare_list_signups`

Open Sign-ups & RSVPs (`/schools/:id/sign_ups`) with audience, scope, dates and structured `counts`, for all children.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `schoolId` | integer | no | ParentSquare school id (default: first school on the account, or PARENTSQUARE_SCHOOL_ID) |

Example response:

```json
{"schoolId":10001,"count":1,"note":"`summary` is ParentSquare's own badge text and is inconsistent: it shows filled units / requested units when they match (e.g. 53/53) but filled units / item count otherwise (e.g. 74/11). Use `counts` (items, itemsFilled, itemsOpen, filledUnits, openUnits, requestedUnits) computed from the item rows.","signups":[{"id":70000002,"title":"Class Party Sign-Up","url":"https://www.parentsquare.com/feeds/70000002","author":"Teacher A","publishedAt":"2026-12-01T15:00:00.000Z","summary":"12/12 Items","audience":["1st Grade Homeroom"],"dates":["Dec 18, 2026"],"itemCount":12,"openCount":0,"counts":{"items":12,"itemsFilled":12,"itemsOpen":0,"filledUnits":12,"openUnits":0,"requestedUnits":12},"scope":"class:1st Grade Homeroom","scopes":["class:1st Grade Homeroom"],"students":[{"id":40000001,"name":"Student A Example"}]}]}
```

Notes: see [Sign-up counts](#sign-up-counts).

### `parentsquare_get_signup`

Sign-up or wish-list detail (`/feeds/:id`): each item with quantity, filled and open counts, status, and who signed up.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `feedId` | integer | yes | Sign-up id from `parentsquare_list_signups` |

Example response:

```json
{"id":70000002,"scope":"class:1st Grade Homeroom","scopes":["class:1st Grade Homeroom"],"students":[{"id":40000001,"name":"Student A Example"}],"title":"Class Party Sign-Up","url":"https://www.parentsquare.com/feeds/70000002","author":"Teacher A","publishedAt":"2026-12-01T15:00:00.000Z","audience":["1st Grade Homeroom"],"summary":"1/1 Items","text":"Please sign up to bring something for the party.","attachments":[],"signup":{"lists":[{"heading":"Items","date":"Dec 18, 2026","items":[{"id":"9000001","name":"Juice boxes","open":0,"filled":2,"quantity":2,"status":"filled","signups":[{"id":"9100001","name":"Parent Two","userUrl":null,"quantityNote":null,"note":null}]}]}],"totalItems":1,"totalOpen":0}}
```

Notes: volunteer time-slot sign-ups (as opposed to wish-list item sign-ups) were not seen during mapping.

### `parentsquare_list_photos`

The Photos page (`/schools/:id/feeds/photos`): posts that have photos, with audience, scope, attachment names, thumbnail and full-size media URLs and download links, for all children.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `schoolId` | integer | no | ParentSquare school id (default: first school on the account, or PARENTSQUARE_SCHOOL_ID) |
| `sectionId` | integer | no | Class section id (that class page instead of the school page) |
| `groupId` | integer | no | Group id (that group page instead of the school page) |
| `page` | integer | no | 1-based page number |

Example response:

```json
{"kind":"photos","page":1,"nextPage":2,"lastPage":5,"count":1,"note":"Media URLs on media.parentsquare.com are signed and expire; downloadUrl goes through ParentSquare and needs the session.","items":[{"feedId":70000003,"title":"Field Day Photos","url":"https://www.parentsquare.com/feeds/70000003","author":"Teacher A","dateLabel":"Oct 10","text":"Thanks to everyone who came!","attachments":[{"id":"a1","name":"field-day.jpg","kind":"image","downloadUrl":"https://www.parentsquare.com/attachments/a1/download","thumbnailUrl":"https://media.parentsquare.com/thumb_example.jpg","fullUrl":"https://media.parentsquare.com/example.jpg"}],"audience":["Example Elementary"],"scope":"school","scopes":["school"],"students":[{"id":40000001,"name":"Student A Example"},{"id":40000002,"name":"Student B Example"}]}]}
```

### `parentsquare_list_files`

The Files page (`/schools/:id/feeds/files`): posts that have file attachments, with audience, scope, file names and download links, for all children.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `schoolId` | integer | no | ParentSquare school id (default: first school on the account, or PARENTSQUARE_SCHOOL_ID) |
| `sectionId` | integer | no | Class section id (that class page instead of the school page) |
| `groupId` | integer | no | Group id (that group page instead of the school page) |
| `page` | integer | no | 1-based page number |

Example response:

```json
{"kind":"files","page":1,"nextPage":null,"lastPage":1,"count":1,"note":"Media URLs on media.parentsquare.com are signed and expire; downloadUrl goes through ParentSquare and needs the session.","items":[{"feedId":70000006,"title":"Lunch Menu","url":"https://www.parentsquare.com/feeds/70000006","author":"Example Elementary","dateLabel":"Dec 1","text":"Attached is the December menu.","attachments":[{"id":"a2","name":"december-menu.pdf","kind":"file","downloadUrl":"https://www.parentsquare.com/attachments/a2/download","thumbnailUrl":null,"fullUrl":null}],"audience":["Example Elementary"],"scope":"school","scopes":["school"],"students":[{"id":40000001,"name":"Student A Example"},{"id":40000002,"name":"Student B Example"}]}]}
```

### `parentsquare_get_directory`

The school staff directory (JSON:API `GET /api/v2/schools/:id/directory`): staff names, roles, titles and departments.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `schoolId` | integer | no | ParentSquare school id (default: first school on the account, or PARENTSQUARE_SCHOOL_ID) |

Example response:

```json
{"schoolId":10001,"school":{"name":"Example Elementary","district":"Example District","timeZone":"America/Chicago","address":"1 Example St"},"hidden":false,"staffCount":2,"departments":[{"id":101,"name":"Front Office"}],"staff":[{"id":20000001,"name":"Teacher A","role":"Teacher","title":null},{"id":20000002,"name":"Staff B","role":"Office","title":"Secretary"}]}
```

### `parentsquare_list_links`

The Links page (`/schools/:id/links`): links the school, classes or groups posted (title, URL, owner, level), each tagged with `scope` and `students`. By default it reads the school Links page and lists the class and group Links pages.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `schoolId` | integer | no | ParentSquare school id (default: first school on the account, or PARENTSQUARE_SCHOOL_ID) |
| `sectionId` | integer | no | Read a class Links page (/sections/:id/links) |
| `groupId` | integer | no | Read a group Links page (/groups/:id/links) |
| `includeClassesAndGroups` | boolean | no | Also read every class and group Links page listed on the school page |

Example response:

```json
{"schoolId":10001,"count":1,"scopes":[{"type":"school","id":10001,"name":null,"count":1}],"classAndGroupLinkPages":[{"type":"section","id":50000001,"name":"1st Grade Homeroom","hint":"pass includeClassesAndGroups=true, or sectionId/groupId"}],"links":[{"id":111,"title":"Lunch Menu","url":"https://example.com/menu","owner":"Example Elementary","level":"school","page":"school","pageId":10001,"scope":"school","students":[{"id":40000001,"name":"Student A Example"},{"id":40000002,"name":"Student B Example"}]}]}
```

Notes: `includeClassesAndGroups: true` adds one request per listed class or group Links page.

### `parentsquare_list_documents`

The Documents page (`/schools/:id/secure_documents`, GraphQL `ParentSecureDocumentsView`): documents sent to the parent, with title, sent date, student, signature requirement, deadline, signed status and view / review-and-sign links. Metadata and URLs only; file contents are not downloaded and nothing is signed.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `schoolId` | integer | no | ParentSquare school id (default: first school on the account, or PARENTSQUARE_SCHOOL_ID) |
| `status` | `all` \| `pending` \| `signed` | no | "pending" = signature required and not signed |
| `includeBody` | boolean | no | Include the document message text (default false) |
| `language` | string | no | Language code for titles/body, default "en" |
| `limit` | integer | no | Default 50 |
| `offset` | integer | no | nextOffset from a previous call |

Example response (scrubbed; the live test account has no documents):

```json
{"schoolId":10001,"count":1,"matched":1,"offset":0,"nextOffset":null,"counts":{"total":1,"pendingSignature":1,"signed":0},"filters":{"institutes":[],"students":[]},"documents":[{"id":90000001,"mainDocumentId":91000001,"title":"Field Trip Permission Form","sentAt":"2026-12-01T15:00:00.000Z","signatureRequired":true,"deadline":"2026-12-10","showDueDate":true,"signed":false,"signedAt":null,"signerName":null,"completedOffline":false,"signatureExpired":false,"institute":{"id":10001,"type":"school","name":"Example Elementary"},"studentId":40000001,"studentName":"Student A Example","viewUrl":"https://www.parentsquare.com/example/view","reviewAndSignUrl":"https://www.parentsquare.com/example/sign","students":[{"id":40000001,"name":"Student A Example"}]}]}
```

Notes: `counts` covers all documents; `matched` is the number left after the `status` filter; `count` is the number on this page. See [Documents fields are inferred](#documents-fields-are-inferred).

### `parentsquare_get_attendance_plus`

Attendance Plus, the school-recorded attendance from the student information system, for every child: school year, days enrolled, days absent, excused and unexcused absences, tardies, attendance rate, longest streak, most-missed weekdays, and absence history grouped by date.

| Parameter | Type | Required | Description |
| --- | --- | --- | --- |
| `schoolId` | integer | no | ParentSquare school id (default: first school on the account, or PARENTSQUARE_SCHOOL_ID) |
| `schoolYearId` | integer | no | School year id from a previous call (default: active year) |
| `includeHistory` | boolean | no | Include absence history (default true) |

Example response:

```json
{"schoolId":10001,"count":1,"note":"School-recorded attendance from Attendance Plus (SIS data). parentsquare_get_attendance lists absences the parent reported instead.","students":[{"studentId":40000001,"name":"Student A Example","grade":"1st Grade","schoolYear":{"id":1101,"name":"2026 - 2027","startDate":"2026-08-12","endDate":"2027-05-26"},"schoolYears":[{"id":1101,"name":"2026 - 2027","active":true,"startDate":"2026-08-12","endDate":"2027-05-26"}],"summary":{"daysEnrolled":80,"daysAbsent":4,"excusedAbsences":3,"unexcusedAbsences":1,"daysTardy":0,"periodsTardy":0,"attendanceRate":95,"longestStreak":30,"mostMissedDaysOfWeek":["Monday"]},"absenceDays":1,"history":[{"date":"2026-12-01","type":"excused","reason":"Excused Absence","duration":"full_day","periods":[{"period":"7","section":"Science","type":"excused","reason":"Excused Absence"}],"sisCode":"A","description":null}]}]}
```

Notes: costs 4 requests per student, or 2 with `includeHistory: false`, plus navigation and roster requests.

## How it works

### Sign-in and session

Nothing contacts ParentSquare until the first tool call. Concurrent first calls share one login.

1. If `PARENTSQUARE_SESSION_COOKIE` is set, it is used as the cookie header.
2. Otherwise a cached session (`session.json`) is reused, if it belongs to the current credentials.
3. Otherwise password login: `GET /signin` (gets the `ps_s` cookie and an `authenticity_token`), then `POST /sessions` with `authenticity_token`, `session[email]` and `session[password]`. Success is a redirect that sets the session cookies (`ps_s`, `ps_r`, `ps_d`, `ps_a`, then `ps_k`).
4. GraphQL calls need an `X-CSRF-Token`, taken from `<meta name="csrf-token">` on a signed-in page.
5. If a request is redirected to `/signin` (expired session), the server logs in again once when email and password are configured.

The session cache stores the cookies and a salted SHA-256 digest of the email and password, never the password itself. If the email or password changes, the cached session is dropped and the server logs in again.

If ParentSquare rejects the credentials, the failure is recorded in `login-guard.json` and further login attempts pause for `PARENTSQUARE_LOGIN_BACKOFF_MIN` (default 15 minutes), doubling with each consecutive failure up to 16 times the base. Calls during the pause fail with `login_backoff` and send nothing. Changing the credentials, or a successful login, clears the pause.

Cloudflare challenges, CAPTCHA pages, 403 access-denied pages and maintenance pages are reported as `blocked`. They are kept separate from rejected credentials: they do not clear the saved session and do not count toward the login backoff.

### Verification codes (MFA)

If login stops at ParentSquare's verification-code step, tools fail with `verification_code_required` and the login is not retried. Call `parentsquare_submit_login_code` with the code ParentSquare sent. It submits the code for the login already waiting in this server process; it never starts a login or asks ParentSquare to send a code. This path is based on the web app's JavaScript and is covered by mocked tests only; MFA has not appeared on the account used for live testing. If password login cannot complete, `PARENTSQUARE_SESSION_COOKIE` is the fallback.

### Caches

| File | Default location | Mode | Contents |
| --- | --- | --- | --- |
| Session cache | `~/.cache/parentsquare-mcp/session.json` | 600 | Session cookies and a salted digest of the credentials. Never the password. |
| Roster cache | `~/.cache/parentsquare-mcp/roster.json` | 600 | Per account user and school: students (id, name, grade), each student's classes (section id, name, teachers) and groups (id, name), fetch timestamps, and recently checked unknown labels. |
| Login guard | `~/.cache/parentsquare-mcp/login-guard.json` | 600 | Failed login count, a digest of the credentials, and when the next login is allowed. |

Cache directories are created with mode 700. `XDG_CACHE_HOME`, `PARENTSQUARE_CACHE_FILE`, `PARENTSQUARE_ROSTER_FILE` and `PARENTSQUARE_LOGIN_GUARD_FILE` change the locations.

The roster maps classes and groups to children. It is built from the navigation, one dashboard per child, and one per-student `GetGroups` per child. It is rebuilt after `PARENTSQUARE_ROSTER_MAX_AGE_DAYS` (default 7), or on demand with `parentsquare_list_students` and `refresh: true`.

If an item is addressed to a class or group that no child in the roster has, and it matched no child, the server refreshes that part once (unknown class: dashboards; unknown group: per-student `GetGroups`) and joins again. At most one such refresh happens per tool call, and the same unknown label is not re-checked for `PARENTSQUARE_ROSTER_UNKNOWN_COOLDOWN_MIN` (default 10 minutes).

### Server-side child tagging

Every tool returns data for **all** children on the account in one call, and no tool accepts a child parameter. The school feed, calendar, sign-ups, photos and files pages are account-wide and include each child's class and group items, so fetching child by child would cost more requests and return the same data. A filter filled in by an assistant could also silently drop a sibling.

Instead, the server tags items itself with `students: [{id, name}]`:

- `parentsquare_list_posts`, `parentsquare_get_post`, `parentsquare_list_events`, `parentsquare_get_event`, `parentsquare_list_signups`, `parentsquare_get_signup`, `parentsquare_list_photos`, `parentsquare_list_files`, `parentsquare_list_groups`, `parentsquare_list_links` and `parentsquare_list_documents` carry `students`.
- A `school` or `district` audience means all children.
- A `class:<name>` or `group:<name>` audience means the children whose roster entry lists that class or group. A grade-wide post that lists several homerooms matches the child in any of them.
- An audience that still matches no child after a refresh gets `students: []`, and `scope` is kept.
- `parentsquare_get_attendance` reports name the student; each report also gets `students`.
- Message tools are not tagged, because messages are between the parent and staff.
- `parentsquare_get_calendar_ics` is not tagged: the ICS feed has no audience or calendar field.
- `parentsquare_get_attendance_plus` returns one entry per child, each with the child's id and name.

In `view: "brief"`, children are shown by first name after `for`, joined with `+`.

### Request volume

Measured offline against scrubbed fixtures with 2 children and a password login. Counts include login and navigation requests.

| Tool | Cold (first start, empty caches) | Warm (new process, cached session and roster) | Same process, later call |
| --- | --- | --- | --- |
| `parentsquare_healthcheck` | 3 | 1 | 1 |
| `parentsquare_submit_login_code` | only while a login waits for a code | | |
| `parentsquare_list_schools_and_students` | 8 | 2 | 2 |
| `parentsquare_list_students` | 8 | 0 | 0 |
| `parentsquare_list_groups` | 9 | 3 | 1 |
| `parentsquare_list_posts` | 9 | 3 | 1 |
| `parentsquare_get_post` | 9 | 3 | 1 |
| `parentsquare_list_notices` | 5 | 3 | 1 |
| `parentsquare_list_message_threads` | 5 | 3 | 1 |
| `parentsquare_get_message_thread` | 6 | 4 | 2 |
| `parentsquare_search_messages` | 5 | 3 | 1 |
| `parentsquare_get_unread_message_count` | 5 | 3 | 1 |
| `parentsquare_get_attendance` | 7 | 5 | 3 |
| `parentsquare_list_events` | 12 | 6 | 4 |
| `parentsquare_get_event` | 9 | 3 | 1 |
| `parentsquare_get_calendar_ics` | 5 | 3 | 1 |
| `parentsquare_list_signups` | 9 | 3 | 1 |
| `parentsquare_get_signup` | 9 | 3 | 1 |
| `parentsquare_list_photos` | 9 | 3 | 1 |
| `parentsquare_list_files` | 9 | 3 | 1 |
| `parentsquare_get_directory` | 5 | 3 | 1 |
| `parentsquare_list_links` | 9 | 3 | 1 |
| `parentsquare_list_links` with `includeClassesAndGroups: true` | 12 | 6 | 4 |
| `parentsquare_list_documents` | 9 | 3 | 1 |
| `parentsquare_get_attendance_plus` | 16 | 10 | 8 |
| `parentsquare_get_attendance_plus` with `includeHistory: false` | 12 | 6 | 4 |

- **Cold** includes 2 login requests (`GET /signin`, `POST /sessions`). Tools that tag children also build the roster once: one dashboard and one `GetGroups` per child, so 4 requests with 2 children.
- **Warm** means a new server process with a valid cached session and a fresh roster. Most tools first load the navigation (`GET /`, then the school feed), which is why a warm call usually costs 3.
- **Same process:** later calls reuse the navigation loaded earlier in that process, so they usually cost 2 less.
- Attendance Plus costs 4 requests per child (school years, profile, day history, absence history), or 2 without history, so its totals grow with the number of children.
- Paging, retries, session re-login and roster refreshes for unknown classes add requests.

### Errors, timeouts and rate limits

Every request times out after `PARENTSQUARE_TIMEOUT_MS` (default 30 seconds) with cause `timeout`. Requests are serialized with at least `PARENTSQUARE_MIN_DELAY_MS` (default 350 ms) between them. HTTP 429 is retried up to `PARENTSQUARE_MAX_429_RETRIES` times (default 2), honoring `Retry-After` when it is at most `PARENTSQUARE_MAX_RETRY_AFTER_MS` (default 60 seconds); otherwise the call fails with `rate_limited`.

Tool errors are returned as `isError` results with JSON: `{"error", "cause", "step", "message", "fix"}`. `step` names the request or stage that failed, for example `login: POST /sessions`. Cookie values, CSRF and authenticity tokens, and the password are redacted from every message.

## Data notes and caveats

### Parent-reported attendance vs Attendance Plus

`parentsquare_get_attendance` lists absences the **parent reported** through ParentSquare, with reasons and attachments. `parentsquare_get_attendance_plus` returns the **school's recorded attendance** from the student information system: days enrolled and absent, excused and unexcused absences, tardies, attendance rate and absence history. The two can differ, for example when an absence was not reported by the parent, or a reported absence was recorded differently by the school. Use Attendance Plus for official totals.

### Calendar: list_events or get_calendar_ics

Compared live over the ICS feed's coverage, both returned the same events, matched one to one. Differences:

- **Past events:** the ICS feed only holds upcoming events (from about today to the end of the school year). `parentsquare_list_events` also returns past events for any date range.
- **Scope:** only `parentsquare_list_events` says which calendar an event came from (district, school, class, group) and tags `students`.
- **End dates:** for single-day, all-day ParentSquare events the ICS `end` can equal the start date, while `parentsquare_list_events` gives the next day (exclusive). Use the ICS `endDateInclusive`, or subtract a day from an all-day `list_events` end.
- **Links:** `parentsquare_list_events` links district events to their source calendar; the ICS has no URL.
- **Requests:** `parentsquare_get_calendar_ics` reads one feed; `parentsquare_list_events` reads four calendars.

Use `parentsquare_list_events` for past events, date ranges and per-child tags. Use `parentsquare_get_calendar_ics` when the upcoming feed is enough, or when you want the raw `.ics` text.

### Documents fields are inferred

The live test account has no documents, so only the empty result is verified live. The document fields (`title`, `sentAt`, `signatureRequired`, `deadline`, `signed`, `viewUrl`, `reviewAndSignUrl` and the rest) come from the front-end bundle and scrubbed fixtures, and may differ from real documents.

### Sign-up counts

`summary` is ParentSquare's own badge and is inconsistent: `53/53 Items` means 53 filled of 53 requested units, but `74/11 Items` means 74 filled units across 11 items. `parentsquare_list_signups` also returns `counts` computed from the item rows: `items`, `itemsFilled`, `itemsOpen`, `filledUnits`, `openUnits`, `requestedUnits`.

### Other limitations

- Most data comes from HTML parsing; markup changes will break parsers.
- Notices: only the empty state has been seen; notice-item parsing is unverified.
- Comments: no captured post had comments, so comment parsing is unverified.
- Password login is verified for an account without MFA. Session lifetime is unknown.
- Realtime updates (Pusher) are not used.

## Troubleshooting

| Symptom | Cause | What to do |
| --- | --- | --- |
| `cause: "credential_missing"` | No session and no credentials | Set `PARENTSQUARE_EMAIL` and `PARENTSQUARE_PASSWORD`, or `PARENTSQUARE_SESSION_COOKIE`. The `.env` file is read from the working directory. |
| `cause: "credential_rejected"` | ParentSquare rejected the email or password | Check both values. Further logins pause (see backoff). |
| `cause: "login_backoff"` | Logins paused after rejected credentials | Fix the credentials, or wait for the pause to end. To clear it now, delete `login-guard.json`. Changing the email or password also clears it. |
| `cause: "verification_code_required"` | Login paused for an MFA code | Call `parentsquare_submit_login_code` with the code, in the same stdio server process. Or use `PARENTSQUARE_SESSION_COOKIE`. |
| `cause: "blocked"` | Challenge, CAPTCHA, access denied or maintenance page | Do not retry in a loop. Try again later, or sign in with a browser session cookie. |
| `cause: "rate_limited"` | HTTP 429 and retries exhausted or `Retry-After` too long | Wait and retry later. |
| `cause: "session_expired"` | Session no longer valid and could not be renewed | Delete the session cache and call again. |
| `cause: "parse_error"` | Page markup changed | ParentSquare's private API may have changed. |
| Wrong child tags, or missing classes | Stale roster | Call `parentsquare_list_students` with `refresh: true`. |
| Server does not start | Node older than 22, or (from source) not built | Check `node --version`. If you run from source, run `npm run build`. |

**Clearing the caches:** stop the server, then delete `~/.cache/parentsquare-mcp/` (or the files set by the cache variables). The next call signs in again and rebuilds the roster.

**Healthcheck output:** `parentsquare_healthcheck` returns `version`, `credentialSources` (each `set` or `not set`), `sessionCacheFile`, `sessionCacheExists`, `status`, and when signed in `sessionSource` (`cache`, `login` or `env cookie`), `accountBound`, `httpStatus` and `requests`. A non-`ok` status comes with a suggested fix.

## Security and privacy

- Credentials come only from environment variables or a local `.env` file. The password is never written to disk; the session cache holds cookies and a salted digest.
- The session cache holds cookies that grant access to the account. Cache files are written with mode 600 in a mode 700 directory. Protect them like a password.
- The server is read-only. The only request that changes anything is signing in, plus `parentsquare_submit_login_code` when a login waits for a code. It never posts, comments, signs documents or reports absences.
- Data stays between your machine and ParentSquare, plus the MCP client you connect. The server sends no telemetry.
- Responses can include children's records, messages, attendance and contact details. Treat tool output as private.
- Error messages are redacted.

## Development

Run these in `server/`:

```bash
npm ci
npm run build          # TypeScript -> dist/
npm run typecheck
npm test               # build + offline tests (vitest), no network
npm run test:coverage  # same, with coverage thresholds
npm run test:fixtures  # offline fixture checks only
npm run test:live      # live, read-only: calls every tool once over stdio and prints pass/fail
npm run mcpb           # build the Claude Desktop bundle: mcpb-build/parentsquare-mcp-0.6.1.mcpb
npm pack               # local tarball
```

The offline tests use a local mock site and scrubbed fixtures (names, ids, emails and tokens replaced with placeholders). `tests/sync.test.ts` checks that versions match across `package.json`, `VERSION`, the OpenAPI file, `manifest.json` and `CHANGELOG.md`, that the README tool table lists exactly the registered tools, that every tool has a reference section documenting exactly its parameters, that every environment variable read by the source is in the configuration table (and vice versa), and that no tool accepts a child filter.

CI (GitHub Actions) runs on Node 22 and 24: install, build, tests with coverage, and `npm pack --dry-run`. Dependabot checks npm packages and GitHub Actions weekly.

## Changelog and license

- API map: [docs/API-MAP.md](docs/API-MAP.md)
- OpenAPI description: [docs/openapi.yaml](docs/openapi.yaml)
- Changelog: [CHANGELOG.md](CHANGELOG.md)
- License: [MIT](LICENSE)
