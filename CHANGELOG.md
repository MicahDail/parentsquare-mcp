# Changelog

All notable changes to parentsquare-mcp. Versions before 0.5.0 were never published; they are listed from the project's development notes.

## [0.6.1]

### Changed
- npm-ready docs: the README install steps are npx-first (`npx -y parentsquare-mcp`) for every client, with no links to the private GitHub repository. The CI badge was removed.
- The API map, OpenAPI description and changelog now ship inside the package (`docs/API-MAP.md`, `docs/openapi.yaml`, `CHANGELOG.md`), and the README links to them with relative paths. `.env.example` is included too.
- Removed `repository`, `homepage` and `bugs` from `package.json` and the repository URL from `manifest.json`, because they pointed to the private repository. Added `publishConfig.access = "public"`.

## [0.6.0]

### Changed
- Rewrote `server/README.md` as full documentation (features, client setup, configuration, per-tool reference with scrubbed examples, how it works, caveats, troubleshooting, security, development) and made the root README point to it. Corrected the documented Node requirement to 22 or newer.
- Added `server/tests/readme-sync.test.ts`, which fails when the README's per-tool sections, parameters or environment variables drift from the code; the existing tool-table check now reads only the Tools section.

### Added
- `parentsquare_list_links`: Links page (`/schools/:id/links`), optionally the class and group Links pages, tagged with `scope` and `students`.
- `parentsquare_list_documents`: Documents page (GraphQL `ParentSecureDocumentsView`) with metadata and view / review-and-sign URLs; `status`, `includeBody`, `limit`/`offset` paging. No file contents are downloaded and nothing is signed.
- `parentsquare_get_attendance_plus`: school-recorded attendance (Attendance Plus) for every child: summary per school year and absence history grouped by date with missed periods.
- API map: Links, Documents, student dashboards, Attendance Plus, and a live comparison of the ICS feed with `list_events`; README guidance on which calendar tool to use.

## [0.5.0]

### Changed
- **Breaking:** every tool is renamed with a `parentsquare_` prefix (e.g. `list_posts` -> `parentsquare_list_posts`).
- Tool results are minified JSON instead of indented JSON.
- Tool registration is split into per-domain files under `src/tools/`.

### Added
- Auth/session hardening: 30 s request timeouts, lazy login shared by concurrent calls, persisted failed-login backoff, session cache bound to a salted digest of the credentials, detection of block/challenge/maintenance pages, MFA detection with `verification_code_required`, `parentsquare_submit_login_code`, and HTTP 429 handling with `Retry-After`.
- `parentsquare_healthcheck` tool with named causes and fixes.
- Typed errors (auth, blocked, rate limited, timeout, network, HTTP, parse) that name the failed step and redact secrets.
- `view: "brief"` on `parentsquare_list_posts`, `parentsquare_list_events` and `parentsquare_list_message_threads`.
- Vitest suite: mocked-HTTP unit tests, the fixture checks ported to vitest, roster tests, MCP tool tests and docs/version/tool sync tests, with coverage thresholds.
- GitHub Actions CI (Node 22, 24; Node 20 is end-of-life), Dependabot, release-please config.
- MIT license, package metadata, Claude Desktop `manifest.json` and a local `.mcpb` build script.

## [0.4.0]

- The server joins items to children itself using a cached roster of each child's classes and groups (`roster.json`), and tags posts, events, sign-ups, photos, files, groups and attendance reports with `students: [{id, name}]`.
- Unknown classes or groups trigger at most one roster refresh per call, with a cooldown; the roster is rebuilt after 7 days.
- Added `list_groups`; removed the `studentId` filter from `list_message_threads`.

## [0.3.0]

- Removed the per-child `student` filter added in 0.2.0: one default call already returns every child's items. Scope labels are derived from the same page without extra requests.

## [0.2.0]

- Added `list_students`, per-child scope labels and a `student` filter, and structured sign-up `counts`.

## [0.1.1]

- Added `get_calendar_ics` for the school's login-only iCalendar feed.

## [0.1.0]

- First version: unofficial read-only MCP server over stdio (optional Streamable HTTP) with password login, session cookie cache, 18 read tools, API map and OpenAPI draft.
