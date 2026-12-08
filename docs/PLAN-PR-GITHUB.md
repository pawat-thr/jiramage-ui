# PR Review ↔ GitHub integration — plan for discussion

> Status: **Level 1 ✅ built (2026-11-25)** — with per-user GitHub sign-in
> (token option C, via a GitHub App) instead of a shared token. Levels 2–4
> still proposals. Written 2026-11-24 for v0.1.9-beta.2; each level ships +
> verifies on its own.
>
> **What was built for Level 1:** `server/githubPlugin.js` ("Connect GitHub"
> OAuth + read-only `/github/prs`), `src/features/pr/github.js` (parser,
> GraphQL, normalize, status mapping), `useGithub` + `GithubPr.jsx` (live
> strip, Connect chip), PR detail banner "Mark as Merged", New-PR title
> auto-fill. `GITHUB_REPOS` stayed `.env`-only (the server enforces it; a
> per-team Firebase field can come with Level 2).
>
> **Also built (2026-11-25):** "Changes" on PR detail — files changed +
> per-file diff (`POST /github/files`, read-only). Next candidates: commits
> list, activity timeline, review comments on code lines, CI check details
> (all possible with the current permissions, except PR conversation
> comments may need "Issues: Read").
> Legend: ⬜ not started · 🔶 in progress · ✅ done

---

## 1. Where we are today

PR Review is a **manual board** in Firestore (`prs` collection). It never
talks to GitHub:

| Today | How |
|---|---|
| Add a PR | paste the GitHub URL + type a title by hand |
| Reviewers | pick team members (jiramage emails) |
| Status | Open → In Review → Changes Requested → Approved → Merged, **clicked by hand** |
| Comments | jiramage-only thread (+ in-app @mention notifications) |
| GitHub state | invisible — you open the link to see CI, reviews, merged or not |

The pain this causes: status goes stale (the PR is merged on GitHub but still
"In Review" here), and you leave the app to check CI and approvals.

---

## 2. The idea in one sentence

Let jiramage **read** each PR from GitHub, so the card shows the real state
(CI, approvals, merged) and the status keeps itself up to date. Write back to
GitHub only later, and only if you want it.

---

## 3. Levels (pick any prefix: 1, 1+2, 1+2+3 …)

### Level 1 — Live PR card (read-only) ✅

When a card has a GitHub link, jiramage fetches it and shows:

- real title (**auto-filled** when you paste the link in "New PR")
- state: Draft / Open / **Merged** / Closed
- **CI checks**: ✓ passing · ✗ failing · ● running
- review state: Approved / Changes requested / Waiting, and who did it
- size: `+120 −30 · 6 files`, branch name, last update time
- "Merged on GitHub — mark as Merged?" one-click hint when the states disagree

Nothing is saved to Firestore and nothing is written to GitHub. The data is
fetched when you open the board, refreshed on `REFRESH_INTERVAL`, and cached
briefly in the browser.

**Size: S–M** (about 1–2 days with tests).

### Level 2 — Status syncs itself 🔶 (Merged only, built 2026-11-25)

> Built: GitHub merged → card **Merged** automatically, written by the
> owner's / a reviewer's open board (no rules change). Not built: the other
> rows of the table below.


Same data as Level 1, but jiramage **updates the card status automatically**:

| GitHub | jiramage status |
|---|---|
| draft | Open |
| open, no review yet | Open |
| open, review requested / commented | In Review |
| a reviewer requested changes | Changes Requested |
| approved (by required reviewers) | Approved |
| merged | Merged |
| closed without merge | **new status "Closed"** (decision below) |

Who runs the sync: any teammate who has the board open (locally there's no
server that can receive GitHub webhooks, so "someone looking at the board"
is the trigger). Writing the status needs a **firestore.rules change**: today
only the PR owner and the reviewers may change `status`, so a sync run by
another teammate would be rejected.

**Size: M**. **Needs**: rules republish.

### Level 3 — Write back to GitHub ⬜ (optional, bigger)

- assigning a reviewer in jiramage also **requests the review on GitHub**
- (maybe) a jiramage comment can be posted to the GitHub PR too

This acts *on GitHub as someone*, which means either a shared bot account
or **each user signs in with GitHub** (like Atlassian SSO today). It also
needs a mapping from jiramage email → GitHub username.

**Size: L**. Best done together with 0.2.0 hosting.

### Level 4 — Auto-discover PRs ⬜ (optional)

"Open PRs by my team" list from the configured repos → one click to add to
the board. Bonus: detect the Jira key in the branch or title (`DX-12345`)
and link the card to the Jira story automatically.

**Size: M**. Needs the email → GitHub username mapping (see step 4).

---

## 4. How jiramage reaches GitHub (same pattern as Jira)

The token must **never reach the browser**. We copy what already works for
Jira:

```
browser ──/github/*──▶ vite dev-server proxy ──(adds token)──▶ api.github.com
```

- new `.env` lines (appended at the END, as always):
  `GITHUB_TOKEN=…` and `GITHUB_REPOS=org/repo-a,org/repo-b`
- the proxy **only allows the listed repos** and **read requests**, so it
  can't be used to read anything else with the token
- one **GraphQL** request can load many PRs at once (title, state, checks,
  reviews, size), which stays far below GitHub's 5,000 requests/hour limit

### Token options

| Option | Good | Bad | Fits |
|---|---|---|---|
| **A. Fine-grained personal token, read-only** (recommended now) | 5-minute setup; read-only scope to chosen repos | tied to one person; org may need to approve it | Level 1, 2, 4 |
| B. GitHub App | proper "bot" identity, webhooks, org-managed | more setup; webhooks need a public server (0.2.0) | Level 2 with webhooks, Level 3 as bot |
| C. GitHub OAuth per user (like Atlassian SSO) | every action is *you* on GitHub | most work; one more login | Level 3 as yourself |

---

## 5. Step-by-step build plan (Level 1 + 2)

1. **Proxy**: add the `/github` proxy to `vite.config.js` (token header,
   repo allowlist, GET + GraphQL only). Tests for the allowlist.
2. **Config**: `GITHUB_REPOS` becomes a team-config field (`perTeam`, so
   each team lists its own repos); `GITHUB_TOKEN` stays `.env`-only (secret).
   The Settings "Fixed configuration" view shows whether a token is set,
   never the token itself.
3. **API layer** `src/services/githubApi.js`: `parsePrUrl(url)` →
   `{owner, repo, number}`; `fetchPrs([...])`, one GraphQL query per batch,
   returning a small normalized shape; `ghToJiramageStatus(pr)` (the
   mapping table above as a pure function). Unit tests for all three.
4. **(Level 3/4 only) people mapping**: Settings → Profile gets a "GitHub
   username" field saved to `profiles/{email}.githubLogin`.
5. **UI, Level 1**: PR card + PR detail show the live GitHub strip (state,
   CI, reviews, size); "New PR" auto-fills the title from the link; a
   mismatch hint ("Merged on GitHub") on the card. Phone + desktop
   screenshots like every UI change.
6. **UI, Level 2**: a `useGithubSync` hook writes the mapped status
   (field-level `updateDoc` of `status` + `ghSyncedAt` only, never the whole
   doc); the owner still gets the "status changed" inbox notification;
   firestore.rules allows any team member to update exactly those fields.
7. **Tests + e2e**: unit tests for the parser/mapping/hook; e2e smoke stays
   read-only (individual mode has no PR board, so the GitHub checks are unit
   tests plus one manual team-mode run).
8. **Docs**: changelog entry, `.env.example` lines, KNOWN-ISSUES note
   (sync only runs while someone has the board open).

---

## 6. Decisions for you

1. **Which levels?** (recommendation: 1 now, 2 right after, 3+4 with 0.2.0)
2. **GitHub.com or GitHub Enterprise Server?** Enterprise changes the API
   base URL (`https://<host>/api/v3` + `/api/graphql`).
3. **Token**: OK to use a fine-grained read-only personal token for now?
   Does the org require owner approval for fine-grained tokens?
4. **Which repos?** (the `GITHUB_REPOS` list per team)
5. **Closed-without-merge PRs**: add a new "Closed" status, or hide them
   from the board?
6. **Level 2 overrides**: if someone sets a status by hand and GitHub
   disagrees, who wins? (suggest: GitHub wins only for *Merged* / *Closed*;
   the review states follow GitHub until someone sets the status by hand,
   then sync pauses for that card)
7. **Keep jiramage comments separate from GitHub comments?** (suggest: yes
   for now. GitHub review comments stay on GitHub, and the card links to them)

---

## 7. Risks / known limits

- **No webhooks locally**: Level 2 syncs only while someone has the board
  open (or on refresh). Real-time webhooks need the 0.2.0 server.
- **Token owner leaves** → the token dies; a GitHub App (option B) fixes this
  in 0.2.0.
- **Private repos the token can't see** show "no access" on the card instead
  of breaking the board.
- **Rules change (Level 2)** must be republished in the Firebase console, the
  same flow as every rules update.
- Team isolation is still client-side (KNOWN-ISSUES #6); this doesn't make
  it better or worse.
