# CONTEXT MEMO — read this first in a new Claude session

> Purpose: full working context for Jiramage development. If you (Claude) are
> reading this in a fresh session, this file + the docs/ changelogs + the code
> are everything you need. Last updated: 2026-10-26, at **v0.1.9-beta.2**
> (commit `852de0d` pushed) **+ one big UNCOMMITTED round on top** — see
> "Current state" below. beta.2 is the LAST demo version before 0.2.0.

## Who / what

- User: **pawat.t** (MpLab, orbitdigital, Thai dev team). Communicates in short
  informal English; "Capa page" = Capacity Planner, "bottom" = button, etc.
  Their own Jira account displays as **"[Orbit][BE]Pawat T. (BANK)"** — rows
  showing assignee "BANK" ARE the user.
- Project: **jiramage-ui** — React 18 + Vite 5 + Tailwind v4 internal Jira
  dashboard. Two modes:
  - **individual mode**: Jira only, zero Firebase (env `VITE_FIREBASE_API_KEY`
    missing/REPLACE → firebase pages hidden, everything else works)
  - **team mode**: + Firebase (auth, Firestore: team board, PR review, inbox,
    settings, capacity plans, Teamage teams; Integration Plan REMOVED in
    beta.2)
- Team members on Firestore team **mp**: pawat.t (lead), peradone.c,
  tanawat.k. QA Mode retired; a QA team is just a Teamage team now.

## Hard rules (user-set — do not violate)

1. **New features come with tests.** Suite now: **348 unit tests / 50 files**
   + **31 e2e smoke checks** (`node e2e/smoke.mjs`, real Jira READS only).
2. **User commits themselves.** Never commit/push unless explicitly asked.
   (When asked: attribution lines per the session's system reminder.)
3. **.env edits: only append complete lines at the END of the file.** Never
   splice mid-file. `.env` + `serviceAccount.json` are gitignored — NEVER
   commit them.
4. Deployment deferred to **0.2.0**; local-only until then.
5. Changelog per version (`docs/v0.1.9.md` now); known issues in
   `docs/KNOWN-ISSUES.md`. Update with every feature/fix.
6. **Firestore bulk mutations**: snapshot to disk FIRST, PATCH only with
   `?updateMask.fieldPaths=...`, verify after (memory rule from the Oct-9
   incident). Build REST URLs from the listed doc `name` and re-encode the
   final id segment (`encodeURIComponent`) — raw `|` vs `%7C` once created
   junk docs AND left real rows unstamped.
7. Never write to real Jira from tests (reads OK; Jira search is POST — don't
   mock all non-GETs).

## How to verify work (established pattern)

- `npm run build` → `npx vitest run` (348/50 green) → `node e2e/smoke.mjs`
  (30 checks; spawns its own vite :5199, individual mode; data-dependent
  checks `[skip]` cleanly).
- Manual browser verification: temp probe script copied into `e2e/.tmp-*.mjs`
  (puppeteer-core resolves only from the project dir), spawn vite on a spare
  port with `VITE_FIREBASE_API_KEY: 'REPLACE-disabled'`, Chrome at
  `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`. Screenshot,
  LOOK at the screenshot (phone 390px AND desktop 1440px), iterate, DELETE the
  tmp files. NOTE: resizing the viewport mid-session reloads the SPA — set the
  phone viewport before navigation.
- Python .replace() edits MUST assert the old string exists + is unique.
- Dev StrictMode double-fires effects/requests; prod doesn't — measure perf in
  context before blaming the app.

## Architecture map (key files)

- `src/App.jsx` — shell; URL = source of truth. Membership effect gated on
  `cfgReady` (TEAMS can come from Firebase); `applyTeamConfig` re-runs after
  `applyTeamRoster`; `freshCfgRef`/`configDiffers` handle the staleness race.
  `planEmails` memo lives in **AppShell** (not App). Reassign/Transition
  modals mount here.
- **Teams (full data isolation, beta.2)** — `src/services/teamsApi.js`:
  `activeTeamSlug()/teamStamp()/inActiveTeam()`; every Firestore create is
  stamped `{team}`, reads filter in-memory; teams-off = passthrough.
- **Config system** — `src/config/configFields.js` is THE shared field spec
  (14 fields; kinds incl. `listLower`): vite build-time + runtime overlay +
  Settings editor. `perTeam: true` fields (Dev Prompt via settingsApi, plus
  JIRA_PROJECT, JIRA_TEAM_FROM, CONFLUENCE_SPEC_SPACE, BURN_STATUSES,
  BURN_FINISHED_STATUSES) store as `<ENV>__<team>` on the same
  `settings/config` doc; precedence **team Firebase > shared Firebase > .env >
  default** (`storeKeyOf`/`keysOf` in `src/services/configApi.js`).
  **TEAMS / TEAM_LEADS are shared Firebase config** (`listLower`) — one save
  turns teams ON for every member regardless of local .env (root cause of the
  unstamped-PR bug: peradone's client ran teams-off and wrote stampless docs).
  Firestore `settings/config` is seeded `TEAMS=mp`, `TEAM_LEADS=pawat.t@…`.
- `src/pages/SettingsPage.jsx` — two `ConfigEditor` boxes: team box (perTeam
  fields, keys `JIRA_PROJECT__mp`) + shared box (ALL fields, `sharedKeys`,
  "fallback" chip); history sliced per box; slim Fixed-config view when
  Firebase is on.
- `src/services/jiraApi.js` — all calls through `/jira` dev proxy (regex key
  `'^/jira/'` in vite.config.js — don't change). Notable: `fetchStoriesByKeys`
  (chunked `key in (…)` — the capacity perf fix), `fetchUnassignedIssues`
  (narrowed JQL), `searchUsers`, `assignIssue` (accountId `null` = unassign),
  `fetchIssuePeople` (reporter+assignee for the Reassign modal),
  `resolveAccountIds` (cached), `MENTION_RE` + `jiraMentionToken` (email
  username, else squashed displayName), ADF builders (`textToAdf`,
  `commentAdf`).
- `src/features/pr/mentions.jsx` — `MentionTextarea`: local candidates +
  optional async `search` prop (debounced 250ms, out-of-order guard) + `onPick`
  (carries accountId). Jira comment box (StoryDetail) searches ALL Jira users;
  PR-board comments stay team-only ON PURPOSE (they notify in-app).
- `src/features/story/StoryDetail.jsx` — card detail (page + overlay).
  CommentBox: mentions resolve team roster → dropdown picks → exact-token
  Jira lookup at post time. Comments card needs `overflow-visible!` (the
  shared `card` util has `overflow-hidden`, which clips the mention dropdown —
  same fix as PrDetail).
- `src/features/story/AdfContent.jsx` — ADF renderer; root container has
  `min-w-0 [overflow-wrap:anywhere]` (a 400-char Datadog URL once widened the
  whole card grid → phone sideways scroll, DX-34150).
- `src/features/issues/ReassignModal.jsx` — assign modal with SUGGESTIONS
  rows (avatar style, NO emoji — user rejected "AI website" chips): "Assign
  to me" (auth user else CFG.email; resolves accountId on click), reporter
  ("Reporter of this card"), "Unassign" (dashed avatar, accountId null). Rows
  hide when pointless.
- `src/pages/CapacityPage.jsx` — planner (shared engine in
  `src/features/capacity/capacity.js`). First load = team's tasks only
  (`fetchStoriesByKeys` for releases); unassigned cards are LAZY behind the
  "load unassigned" button (`unassignedState` idle|loading|loaded). Measured:
  7.3s→2.5s first load.
- `src/config/nav.js` — THE route map (pure, tested): `buildRoutes`,
  `sidebarItemsOf` (Inbox `inSidebar:false`, Teamage lead-only), `navKeysOf`
  (1–9 in visible sidebar order), `LEGACY_PATHS` (/my-tasks → /tasks?mine=1).
- `src/pages/TasksPage.jsx` — merged My Tasks + Team Task; `?mine=1` toggle
  switches to the myIssues dataset.
- **GitHub (PR Review Level 1)** — `server/githubPlugin.js` = GitHub App
  user OAuth ("Connect GitHub", cookie `jm_gh`, in-memory sessions, 8h
  token refresh) + read-only `/github/prs` + `/github/files` + `/github/blob` (server builds the GraphQL;
  `GITHUB_REPOS` allowlist; CSRF origin check). Pure helpers shared with the
  browser: `src/features/pr/github.js`. UI: `useGithub`, `GithubPr.jsx`.
  `GITHUB_CLIENT_ID` must be the `Iv…` Client ID, not the numeric App ID.
- `e2e/smoke.mjs` — 31 checks (GitHub routes: server-side only) incl. settings boxes, capacity lazy-unassigned,
  mention/assign UI (read-only), phone overflow.
- Pages are LAZY chunks; moved CFG fields must be read at render/call time
  (module-level captures break the config overlay).

## Current state — IMPORTANT for next session

- Pushed: `852de0d` = v0.1.9-beta.2 (team isolation, per-team settings,
  capacity perf).
- `5b58d97` (pushed, message reuses "0.1.9 beta 1") = the round below.
- **UNCOMMITTED (2026-11-24) — beta.2 menu cleanup**: My Tasks + Team Task
  → one **Tasks** page (`/tasks`, "My tasks only" chip = `?mine=1`);
  Integration Plan removed (page, service, tests, `INTEGRATION_ROLES` field;
  Firestore `integration` data + rules left alone); Inbox out of the sidebar
  (bell "View all in Inbox"). **+ 2026-11-25 PR Review ↔ GitHub Level 1**
  (Connect GitHub per user, live PR strip, Mark-as-Merged hint, title
  auto-fill) + **auto Merged** (owner/reviewer board flips status via a
  transaction; no rules change) + **Changes card** on PR detail (files +
  diff via `/github/files`, parser `diff.js`) — `docs/PLAN-PR-GITHUB.md`. GitHub App installed
  on the org with **All repositories**; user's `GITHUB_REPOS` is EMPTY (no
  allowlist) — all 12 board repos load (verified by the user 2026-11-25).
  **+ 2026-11-25 bug-hunt round** (changelog "🐛 Bug-hunt + smoothness"):
  shared `useEscape` (top layer only), `server/guards.js` (cross-site Jira
  writes refused, OAuth state cookie, safeReturn), toast store outside
  React tree (`useToastState`), `refreshEvery()` (≥30s), burn cache key
  includes `updated` (v3), Jira errors via `jiraErrorText`. KNOWN-ISSUES
  #8 (Firebase self-sign-up — console setting for the user), #9, #10.
  332 unit / 47 files, 31 e2e green.
  **+ 2026-12-08 Team Board "Sync from Jira"** (`features/board/SyncModal.jsx`
  + pure `jiraSync.js`; `createTasks` batch in teamBoardApi): release →
  match by SUBTASK_PREFIX_BE subtasks or CONFLUENCE_SPEC_SPACE pages →
  add stories not on the board, owner = syncer. Neither key is in the
  user's .env (team config in Firebase, if set). 348 unit / 50 files.
- Earlier round (now in `5b58d97`; teammates peradone/tanawat need it
  pulled + reload for seeded TEAMS to apply):
  1. TEAMS/TEAM_LEADS → shared Firebase config + cfgReady-gated membership
     (+ seeded Firestore; .env.example warning)
  2. Jira-wide @mention search in card comments (+ `jiraMentionToken`)
  3. Responsive fixes: comment-footer flex-text, mention dropdown clipping,
     AdfContent long-URL wrap (DX-34150)
  4. Quick-assign SUGGESTIONS in ReassignModal (+ `fetchIssuePeople`, tests,
     e2e check)
  All verified green: 233 unit / 36 files, 20/20 e2e, build clean; changelog
  `docs/v0.1.9.md` updated per change.
- **Firestore data**: all docs team-stamped `mp` and verified (0 unstamped,
  0 cat1); Oct-9 migration damage repaired (junk `{team:'mp'}` docs deleted,
  real Tiering rows stamped, byte-identical verify).
- Known issues: `docs/KNOWN-ISSUES.md` (#6 bandwidth note, #7 turning TEAMS
  off after use merges all teams' data; whole-doc last-write-wins still open
  for 0.2).
- Roadmap: PLAN-ORG-SSO.md Phase A tree + server-side rules, Phase C,
  0.2.0 = real hosting + server-side Jira token + concurrency fixes.

## Env vars (user's real .env — append-only!)

`JIRA_*` (url/email/token/projects APP,DX), `JIRA_TEAM_FROM`, `TEAM_EMAILS`,
`REFRESH_INTERVAL`, `WORK_TIME`, `WORK_DAYS`, `CONFLUENCE_SPEC_SPACE`,
`SUBTASK_PREFIX_{BE,FE,QA}`, `BURN_STATUSES`,
`BURN_FINISHED_STATUSES`, `TEAMS`, `TEAM_LEADS` (these two now live in shared
Firebase config — .env is just fallback), Firebase web keys,
`GITHUB_CLIENT_ID`/`GITHUB_CLIENT_SECRET`/`GITHUB_REPOS` (server-only),
`JIRA_POINT_FIELD`/`JIRA_RELEASE_FIELD`. Parsed in vite.config.js into `CFG`
(src/config/appConfig.js re-exports). `FIREBASE_SERVICE_ACCOUNT` →
serviceAccount.json (gitignored) powers SSO lookup + admin REST scripts.

## Working style that fits this user

- Ship fast, verify with real screenshots (phone AND desktop), iterate until
  good — "check until you think is good" means it.
- Lead with what changed + proof (screenshot, measured numbers).
- When user reports a bug, reproduce with live data and find the root cause
  before patching (DX-34150 "responsive bug" = one unbreakable 400-char URL;
  "member has no team field" = TEAMS missing from THEIR .env, not a race).
- UI must look like a real product, not "AI website" — reuse the app's own
  visual language (Avatar rows, field/line/accent tokens), no emoji-chip UI.
- Always update the current version's changelog; end with reminders if the
  user must act (commit/push, firestore.rules republish, teammates git pull).
