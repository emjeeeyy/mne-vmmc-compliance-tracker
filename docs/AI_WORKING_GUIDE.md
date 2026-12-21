# Working guide for an AI assistant on this project

Written 7 December 2026 for whoever continues the work with an AI (Claude Code, Codex, Copilot or similar). `AGENTS.md`
points here, so an assistant that reads `AGENTS.md` reads this too. It holds the working rules the project owner and
the previous assistant agreed in chat, which were not written down anywhere else. **What to build** is in
[`HANDOFF.md`](HANDOFF.md) §6; **how to work** is here.

## 1. Read first, in this order

1. `AGENTS.md` (repo root): the two-repo layout and the standing rules (check the paper, keep the docs in sync).
2. `docs/HANDOFF.md`: §2 status, §3 how to run, §4 tests, §5 test accounts, §6 "Start here" and the open-items table
   (rows 2 to 44). The open-items table is the **only** list of unfinished work.
3. `PAPER_REQUIREMENTS.md` (repo root): the paper digest. §8 lists every decision that overrides the paper.
4. `docs/SYSTEM_ARCHITECTURE.md`, then `BACKEND_ARCHITECTURE.md` / `FRONTEND_ARCHITECTURE.md` for the area you touch.

`Capstone-Paper.pdf` and `Capstone-Paper.txt` are git-ignored: ask the project owner for a copy and put them in the
repo root. Without them, work from `PAPER_REQUIREMENTS.md` and say so.

## 2. How to work with the project owner

- **One item at a time.** Do one plan item (or one numbered step of a row), verify it, sync the docs, then **stop and
  ask** before starting the next. Never chain items because they look related.
- **Analysis is not permission.** When asked to "analyze", "examine" or "what needs fixing", read the code, run the
  page, and report. Do not edit code until the project owner approves a specific step.
- **Answer "what's left / what's next" from HANDOFF §6** ("Start here" + the open-items table), then ask which to start.
- **Plain words.** The project owner is a student, not a specialist. Explain trade-offs in everyday language, give one
  recommendation, and say what each option sends, changes or leaves behind. If they ask "what does X mean", explain
  before acting.
- **Ask, don't guess, for anything outward or permanent:** commits, pushes, deploys, emails or texts to real people,
  data written to the real database, and any SQL against the live Supabase project. A request for an analysis is not
  approval to build; approval of one step is not approval of the next.
- **Build what is best, client checks later** (team decision, 5 December 2026). Open client questions do not block the
  build: decide on the system's merits, anchored to paper Chapters 1 to 3 (the ITIL v4 Monitoring and Event Management
  core), record the decision as a team decision in `PAPER_REQUIREMENTS.md` §8, and list it for the client meeting.
- **Report honestly.** If a test fails, show it. If something was only checked against a mocked API, say so. If a
  step stopped halfway, say what it did and did not do. If you find a bug in your own earlier work, say so first.

## 3. Check against the paper

Chapters 1 to 3 of the capstone paper are the specification. **Chapters 4 and 5 are unfinished drafts**: never treat
them as the spec or as evidence. Check every feature, screen, status word and number against the paper before
building and again before calling it done. Where the client or project owner decided differently, the decision
(`PAPER_REQUIREMENTS.md` §8) wins. A paper-versus-build difference that is not in §8 is a finding to report, not
something to quietly "fix".

**Wording rules already enforced by tests:** say "TB DOTS" (the program) and "an administrator", never "the TB DOTS
Unit" or "TB Head". The ADMIN role is just "the administrator" (the owner, 10 December 2026; older text that says HR is the admin is superseded); the tracked departments are the TB DOTS sections.

## 4. What "done" means for a change

1. **Tests first.** Add or update unit tests for the new rule (backend: Jest in `vmmc-backend`; frontend: Vitest for
   pure `src/lib/*` logic only, there are no component tests by design). Put logic in pure, testable functions.
2. **Both type-checks and both unit suites pass** (`npx tsc --noEmit` and `npm test` in each repo; counts in HANDOFF §4).
3. **Mutation check** for new logic: break each new condition on purpose and confirm a test fails.
4. **Browser check with a mocked API** (Playwright, scripts in your own scratch folder, not the repo) at 1440, 800, 390
   and 360 px, staff and admin as relevant. Inject the session through `sessionStorage` (`vmmc_session`), dismiss the
   cookie notice (`vmmc_cookie_notice_dismissed`), and route `http://localhost:8443/api/**`.
5. **A real pass ("test it for real always", the project owner, 6 December 2026).** Sign in through the real login page
   against the real running backend and click through the real pages. Before running, tell the project owner which
   accounts it uses, which real emails it triggers (every sign-in still emails a 6-digit code to the account's inbox,
   which the run simply ignores) and what permanent data it leaves. **Do not ask the project owner for the codes**
   (their instruction, 21 December 2026: reading out every code is a hassle): keep 2FA on and, right after the password
   step, swap the pending code for a known one the way `e2e/support/login-code.ts` does (`primeLoginCode`), then type
   it on the real screen; the real endpoint still checks it. Test accounts only; never turn `two_factor_enabled` off
   and never add a bypass to the backend. The dedicated test accounts are `VMMC-25-0024` (staff),
   `VMMC-25-0025` (unit head) and `VMMC-25-0026` (admin), see HANDOFF §5. Their shared password is `E2E_TEST_PASSWORD` in `vmmc-backend/.env` (the repository is public, so it is never written in the repo, a doc or a commit). Before a real pass of something stateful,
   check first that the account actually holds the data the step needs.
6. **Sync the docs before calling it done** (the hard rule in `AGENTS.md`): update **only** `docs/HANDOFF.md` and the
   three architecture docs. A real bug found and fixed gets a "found a real bug" callout. Unfinished work gets a row in
   the open-items table; a finished row is deleted; a row decided against is deleted and the decision recorded in
   `PAPER_REQUIREMENTS.md` §8 or the architecture doc. **Never add entries to `PROGRESS_REPORT_2.md` or
   `PROGRESS_REPORT_3.md`** (both are closed).
7. **Stop and ask** about the next step, and about committing.

## 5. Pitfalls already paid for

- **Phone and desktop are two separate trees** in most screens (`sm:hidden` / `hidden sm:block`), both mounted. Fix
  both; in Playwright use `:visible` / `locator('visible=true')`, or you will wait on the hidden copy. Two mounted
  copies of a stateful widget can both act (the header bells once both sent "mark as read").
- **Line endings:** several files are CRLF (`Layout.tsx`, `notifications.ts`, `me.controller.ts`, the backend and
  system architecture docs). Keep each file's existing style.
- **Tailwind vs inline style:** never control the same CSS property both ways (responsive classes lose to inline style).
- **Sizes:** admin pages and the navbar use the staff type scale; do not enlarge things on their own. The project
  owner sometimes browses at 70 percent zoom, so check wide widths too. Touch targets are 44 px on phones and tablets.
- **Measuring layout:** wait for `document.fonts.ready` first (Poppins widens text by about 15 px).
- **Fake clocks:** the API client retries a failed read after 0.5 s and 1.5 s; with `page.clock` each wait is scheduled
  only after the previous try fails, so step the clock several times.
- **`next dev` only:** the "Open Next.js Dev Tools" button is the first Tab stop in dev and absent in production.
- **Mock data must be shaped right:** a screen fed `[]` where it expects an object can crash and fake a finding.
- **Dates:** "today" and "this year" still use UTC in about 12 places (row 10); Manila is UTC+8.
- **Auth:** every sign-in needs the emailed code (2FA is mandatory). Sign-in endpoints are single-attempt on purpose.

## 6. The plan, in order (detail in HANDOFF §6)

Each phase is one or more approvals, one item at a time.

0. **Hand-over housekeeping:** make sure everything is committed and pushed (the project owner decides).
1. **Security updates** (row 28): `next` to 16.5.x in the frontend; `npm audit fix` in the backend (no major jumps);
   re-run both type-checks and both suites. No behaviour change. **Done 8 December 2026.**
2. **Nightly scan safety and Manila dates** (rows 29, 10): catch and count failures per record, show administrators
   "last scan: when, processed, failed", catch up after a restart; one shared Manila-date helper (`exam-date.ts` has
   the right one) used in all about 12 places. **Done 8 December 2026.**
3. **Finish the staff role.** Staff dashboard steps from row 44, one at a time: (1) one honest status (the X-ray row
   reads the real documents, "Pending review" / "Rejected, resubmit" with the reason, the banner built from the whole
   checklist, the cycle year from the record, a real status chip instead of "Account Active"; open decision: the
   proposed wording "Under clinical review" for an approved positive result, never naming the result) plus the account
   menu name fix (row 42c); (2) page titles per route and reduced motion app-wide; (3) privacy trim for plain staff
   only (unit heads keep their department figures); (4) yellow traffic light and buttons that fit the state and open
   Upload on the right category; (5) shorter hero, lighter images, self-hosted fonts; (6) polish. The navbar
   decisions are closed (21 December 2026). Staff and unit heads share one personal dashboard: own-record fixes are built once for both.
   (Steps 1 to 4 were built on 8 and 9 December 2026; step 5 is next. The separate staff-role list agreed on 9 December
   2026 is built and tried on the real database.)
4. **Unit-head role review** (asked for on 10 December 2026; row 88): a deep check that starts at the unit head's
   navbar (is a tab missing, to change or to remove?) and then goes into each tab it leads to (Dashboard, Upload
   Documents, Clearance & Logs, Profile): what to add, change, fix, update or remove, and that every control is
   connected to its right function with nothing broken. The frontend may change wherever that is best for the system.
   Findings first, approval, then one change at a time with tests first.
4b. **Administrator role review** (asked for on 10 December 2026; row 89): the same deep check for the administrator.
   Built (nine fixes, administrators do not file change requests, the Department dropdown, "Show less"; HANDOFF §2) and
   checked against a faked API and tried for real on 10 December 2026 (HANDOFF §2, "The real pass").
5. **One combined real-system pass, then deploy backend and frontend together** (rows 8, 9, 18, 19, 22, 24,
   25, 42). Needs the project owner's codes; leaves test data; do it in one sitting. Before deploying: the
   lock-out query in the `20261205` migration header, and `RESET_TOKEN_SECRET`, `BREVO_API_KEY`, `EMAIL_FROM`,
   `NODE_ENV=production` on the host. (Update, 10 December 2026: the backend and frontend were pushed and deployed before
   this pass, at the project owner's go-ahead; the checks in those rows are still owed, now against the live site.)
6. **Item 8** (row 16): exam-age warning, one set of status words. (Confirming a new email by code was built on
   9 December 2026.)
7. **Hardening before a real hospital load: built and live on 10 December 2026** (HANDOFF §2): paging past the 1000-row
   cap, a try limit on the forgotten-password code and per-route abuse limits, the stored sign-in token sealed and
   cleared, doses made unique, and a try counted before the sign-in and sign-up codes are checked (sign-up without the
   shared password was done on 9 December). What is left of it is rows 86 and 87.
8. **Quality and cleanup** (rows 35, 39 and 40): lint, stale seed data, splitting `Profile.tsx`.
   (The last three unused routes were removed on 21 December 2026.)
9. **Any time:** the client meeting (rows 2, 3, 6, 11, 27) and the paper and manuals (rows 4, 5, 7) before the defence.
   Phase 2 ideas (row 16) only if the project owner or the client asks.
10. **Last, the project owner’s order (9 December 2026): the speed work and the stress test** (row 75): fewer trips to
   Supabase per request, the Railway region, then a new test on a separate Supabase project, never the one the live
   site uses (declined by the owner on 21 December 2026, so it will not run). Chapter 4 keeps saying the stress test failed.

## 7. First message to send

When you start, read sections 1 to 6, then tell the project owner in plain words: what is in progress, what is
left (grouped as in HANDOFF §6), and the one step you recommend next with why. Then wait for their go-ahead.
