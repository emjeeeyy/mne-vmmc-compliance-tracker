# VMMC TB DOTS Health Management System — System Documentation

This is the top-level "understand the whole system" document. Read this first for the big picture, then go deep on one half via:
- [`BACKEND_ARCHITECTURE.md`](BACKEND_ARCHITECTURE.md) — the NestJS/Supabase API
- [`FRONTEND_ARCHITECTURE.md`](FRONTEND_ARCHITECTURE.md) — the Next.js UI

The original build plan this whole system was executed against is [`VMMC_TBDOTS_BuildSpec.md`](../VMMC_TBDOTS_BuildSpec.md) — worth reading once for the *requirements reasoning* (what conflicts existed between the original documentation and the inherited mock frontend, and how each was resolved) that these architecture docs don't repeat.

> This document (and its two companions) lives in `docs/`, but all repo-relative paths mentioned below (`src/...`, `supabase/...`, etc.) are relative to `vmmc-backend/` or `vmmc-frontend/` as indicated — not to this file's own location.

---

## 1 · What this system is, in one paragraph

Veterans Memorial Medical Center needs to track TB (and related occupational-health) compliance for its personnel: annual chest X-ray / GeneXpert clearance tied to each employee's birthday, plus pre-employment screening, post-exposure-prophylaxis follow-up, and quarterly immunizations. The academic core is **ITIL 4 Monitoring & Event Management (M&E)** — a real, running surveillance engine that watches every employee's compliance timeline and clinical results, classifies what it sees into Informational/Warning/Exception events, and drives real consequences (status changes, tri-channel notifications, escalations to unit heads) from those events. Everything else in the system — auth, uploads, dashboards, reports — exists in service of that engine.

---

## 2 · The two repos, and how they connect

```
Capstone VMMC/
├── vmmc-backend/     NestJS API — the only thing that talks to Supabase
├── vmmc-frontend/    Next.js UI — talks only to the backend's REST API
└── VMMC_TBDOTS_BuildSpec.md
```

They are **fully independent deployable units** connected by exactly one contract: the backend's REST API (documented live at `/api/docs` and exported statically to `vmmc-backend/openapi.json` in development; **both are switched off when `NODE_ENV=production`**, so the live site does not publish a map of its routes). The frontend never talks to Supabase directly — no Supabase client, no Supabase keys anywhere in the frontend repo. This matters for the security story (§6): a compromised frontend build can't leak a service-role key, because it never has one.

```
 Browser                    vmmc-frontend                  vmmc-backend                  Supabase
┌─────────┐   HTTPS       ┌──────────────┐   fetch()     ┌──────────────┐  supabase-js  ┌──────────┐
│  User    │ ───────────▶ │  Next.js     │ ────────────▶ │  NestJS API  │ ────────────▶ │ Postgres │
│          │ ◀─────────── │  (App Router)│ ◀──────────── │  (RBAC, M&E) │ ◀──────────── │ Auth     │
└─────────┘               └──────────────┘               └──────────────┘               │ Storage  │
                                                                                          └──────────┘
```

### System Tree

This is the current runtime map. The frontend and backend are independent applications; the REST API is their only source-code boundary. The browser never connects directly to Supabase.

```mermaid
flowchart TD
  person[Staff / Unit Head / Admin] --> browser[Browser]

  subgraph frontend["vmmc-frontend: Next.js App Router"]
    browser --> routes[Public routes: login, signup, forgot password]
    browser --> privacy[Public privacy notice route]
    browser --> cookieNotice[Global essential-cookie notice]
    browser --> protected[Protected routes: dashboard, compliance, upload, profile, notifications]
    protected --> uiGuard[useAuthGuard checks the non-secret UI session shell]
    routes --> screens[Screen components in src/screens]
    privacy --> privacyPage[Data-use and session-cookie details]
    uiGuard --> screens
    screens --> apiClient[Shared API client: timeout, retry (reads and keyed writes only), JSON, credentials include]
  end

  subgraph backend["vmmc-backend: NestJS REST API"]
    apiClient -->|HTTP /api| entry[main.ts: Helmet, CORS, validation, exception filter]
    entry --> guards[Auth and role guards; audit interceptor]
    guards --> controllers[Feature controllers]
    controllers --> services[Feature services]
    services --> supabaseClient[Supabase service]
  end

  subgraph features["Backend feature areas"]
    controllers --> auth[Auth: login, OTP, signup, password reset]
    controllers --> records[Compliance, documents, signatures, tracking, imports]
    controllers --> selfserve[Profile, departments, dashboards, reports, registry]
    controllers --> operations[Change requests, audit trail, health]
  end

  subgraph platform["Supabase platform"]
    supabaseClient --> authStore[Supabase Auth]
    supabaseClient --> database[(Postgres + RLS)]
    supabaseClient --> storage[Private document storage]
  end

  subgraph monitoring["Monitoring and Event Management"]
    schedule[8 a.m. Manila scan, admin scan or start-up catch-up] --> monitor[MonitoringService]
    monitor --> classifier[EventClassifierService]
    services -->|Screening review and record changes| classifier
    classifier --> database
    classifier --> dispatcher[NotificationDispatcherService]
    dispatcher --> inApp[In-app notification]
    dispatcher --> email[Email: Brevo HTTPS]
    dispatcher --> sms[SMS: iProg SMS HTTPS]
    dispatcher --> notificationLog[Persist channel outcome]
    inApp --> database
    email --> notificationLog
    sms --> notificationLog
    classifier --> escalation[Exception escalation: unit head and every admin alerted]
    escalation --> database
  end

  authStore -. validates the HttpOnly session cookie .-> guards
```

```mermaid
flowchart TD
  login[Employee ID + password] --> otp[Email OTP challenge: required for every account]
  otp -->|Verified| session[Backend sets HttpOnly vmmc_session cookie]
  session --> passwordChange{Must change initial password?}
  passwordChange -->|Yes| change[Required first-login password screen]
  change --> dashboard[Dashboard]
  passwordChange -->|No| dashboard
  dashboard --> apiCalls[Protected API calls include cookie]
  apiCalls --> serverCheck[Backend validates token and role]
```

At the OTP challenge the screen offers **Resend code** (30-second cooldown). It repeats `POST /auth/login` with the Employee ID, portal and the password the screen still holds, so a resend always requires the password and the backend needs no new endpoint. Each call stores a new `login_otps` row and `verify-login-otp` only checks the newest unconsumed one, so the newest email is the only one that works. Each new code has its own budget of 5 wrong guesses; the only request limit is the global throttle (120 per minute), so a per-account limit on how often a login code can be issued is a known, unbuilt hardening step (`HANDOFF.md` §6).

**Local dev, both repos running together:**
```bash
# one command from the repo root (see package.json) — runs both via `concurrently`
npm run dev

# or manually, in two terminals:
# terminal 1
cd "vmmc-backend" && npm run start:dev        # http://localhost:8443/api

# terminal 2
cd "vmmc-frontend" && npm run dev             # http://localhost:3000
```

**Testing, at a glance:**
- Each repo owns its own **unit tests**, run independently: `vmmc-backend` (`npm test`, Jest, 1,499 tests as of 21 December 2026) and `vmmc-frontend` (`npm test`, Vitest, 682 tests, pure `src/lib/*` logic only — no jsdom/component rendering). The main flow (upload, approve, cleared, certificate) has its own backend test, `src/golden-path.spec.ts`, which runs the real services over an in-memory database instead of the live one, because a person can be cleared only once a year there (`BACKEND_ARCHITECTURE.md` §9).
- **End-to-end tests are consolidated in one place**: `e2e/` at this repo's root, run via `npm run test:e2e`. `e2e/api/` hits the backend directly over real HTTP (Playwright's `request` fixture, no browser); `e2e/ui/` drives the real frontend in a real browser. One Playwright suite, one command, covering both repos — not split per-repo like the unit tests are. Because 2FA is on for every account, the suite signs in through it without a bypass: `e2e/global-setup.ts` logs the test accounts in once through the real API, replacing the emailed code with a known one through the database (`e2e/support/login-code.ts`), and most specs reuse that session; the login specs go through the real screen (`PROGRESS_REPORT_3.md` Part AB). See `BACKEND_ARCHITECTURE.md` §9 for why the backend's old NestJS-generated e2e test was retired rather than physically moved here (a real Node module-resolution wall, not just preference). The test accounts' shared password is read from `E2E_TEST_PASSWORD` in `vmmc-backend/.env` and is never written in the repository, which is public (changed 21 December 2026; `HANDOFF.md` §2). **The automatic check** (21 December 2026): `.github/workflows/checks.yml` runs each repo's typecheck and unit tests on GitHub on every push to any branch and every pull request (two jobs, "Backend" and "Frontend", Node 24, a clean `npm ci`, no secrets and no `.env`). Branch protection on `main` (a classic rule the owner set in GitHub on 21 December 2026, not stored in the repo) requires both jobs to be green on a commit before it can be pushed to `main`, which deploys the live site; so push the working branch first, wait for the check, then push the same commit to `main`. It does not run lint or the `e2e/` suite (that suite needs the service-role key and writes to the real database).
The backend's `CORS_ORIGIN` env var must match the frontend's actual origin, and the frontend's `NEXT_PUBLIC_API_URL` must point at the backend — both `.env.example` files document the local-dev defaults, which already match each other out of the box.

---

## 3 · One request, traced end to end

The clearest way to actually understand how the two halves fit together is to trace one real user action all the way through both layers. Take the highest-stakes one: **an admin approves a document that turns out to be a positive result.**

1. **Frontend (`Upload.tsx`, admin's Review Queue):** admin clicks Approve on a pending document, with their saved digital signature attached. `api.patch('/documents/:id/review', { action: 'approve', signatureId })` — the shared API client (frontend docs §5) sends the request with `credentials: 'include'`, so the browser attaches the HttpOnly session cookie automatically.
2. **Backend, `SupabaseAuthGuard`:** verifies the token by calling `supabase.auth.getUser(token)` (this project uses asymmetric ES256 signing keys, so there's no local secret to verify against — see backend docs §4), attaches the caller's `EmployeeContext` to the request.
3. **Backend, `RolesGuard`:** confirms the caller is ADMIN.
4. **Backend, `DocumentsService.review()`:** validates the signature belongs to this admin, marks the document `APPROVED`, links it to the `compliance_records` row of the exam the employee is on (the birth month decides, not 1 January: backend docs §5.1a), and — **synchronously, in the same request** — calls `EventClassifierService.classify()` on that compliance record.
5. **The M&E engine (backend docs §5):** sees the newly-approved document is positive, emits an `EXCEPTION`/`CLINICAL_ALERT` event, sets `clinical_status = CRITICAL` on the compliance record. The approval also closes the *timeline*: the employee has submitted, so no more "please submit" reminders go out (since 4 December 2026; they used to continue). Only if this first approval came after the birth-month deadline is an `EXCEPTION`/`SLA_BREACH` still recorded, so the on-time rate counts the late submission (backend docs §5.2).
6. **Notification dispatch (backend docs §6):** the classifier's `emit()` hands the freshly-inserted event straight to `NotificationDispatcherService`, which fans it out to `IN_APP` (always), `SMS`, and `EMAIL` — logged-only unless real provider credentials are configured, so this is fully exercisable in a demo at zero cost.
7. **Escalation:** because the event is Exception-tier, `EscalationsService.createForEvent()` opens an escalation held by the employee's department's unit head (or, with no active head, the first active administrator) and returns who must be told. The dispatcher then gives **the unit head and every active administrator** their own in-app notice and email (`ESCALATION_NOTICE`, with no result or clinical detail in it), once only, however many times the event is handled (since 5 December 2026).
8. **Back on the frontend:** the admin's Review Queue list drops the now-resolved item (it re-fetches `GET /review-queue`, which only returns `PENDING` documents). Separately and independently, the affected unit head already has a notice in their bell and an email, and — next time they load `Dashboard.tsx` — sees the new escalation in their escalation list and can acknowledge it (only an administrator can mark it resolved, from Notifications); the affected employee sees a new notification in the bell dropdown (`GET /me/notifications`) and, if SMS/email credentials are live, a real message.
9. **Later, closing the case (since 6 December 2026):** the person stays Critical until an administrator records the physician's clearance from the Modules Registry's **Close case** window (`POST /clinical-cases/:employeeId/close`; backend docs §5.2). That makes them Cleared for the year, resolves the open clinical-alert escalation, tells them once in the app and writes an audit entry; no clearance certificate is issued for a positive result, so their registry row reads "Cleared by physician".
10. **A Hep B titer takes a shorter path (since 6 December 2026):** a titer has no compliance record, so steps 4 to 7 do not run for it. After saving the approval, `DocumentsService.review()` asks the classifier to tell the person: an Informational notice in the app if the reviewer read it reactive, or a Warning (in the app, by text and by email) saying it needs a follow-up if non-reactive. Neither message names the result, no escalation opens, and a failure to send is logged without undoing the approval (backend docs §5).
11. **An immunization certificate also takes a shorter path (since 6 December 2026):** the staff member uploads it like any document (category "Immunization Certificate", with the date the dose was given and no vaccine or dose), and it waits in the same Review Queue, so steps 4 to 7 do not run for it. In the review window the administrator records the vaccine, the dose number and the date from the certificate; `DocumentsService.review()` writes that dose to the person's `immunizations` record first, then marks the document approved (if the approval cannot be saved the dose is taken back out), then tells the person once, in the app only. The dose is the same record an administrator can type in directly, so the registry's Immunizations tab and the dashboard's Immunization row count it at once; while the certificate waits that row reads "Pending review", and after a rejection "Rejected, resubmit" with the reason, as long as the person has no up-to-date dose on file (a current dose decides the row, so once one is recorded it reads Verified whatever else is uploaded) (backend docs §8).
12. **Loading logbook data takes none of those steps (since 6 December 2026):** an administrator can load immunization, exposure and pre-employment records from a CSV file in the Modules Registry (`ImportModal.tsx`). **Check file** (`POST /imports/check/:kind`) reports every problem and what would be saved, and writes nothing; **Import** (`POST /imports/commit/:kind`) checks the same file again and saves all of it in one insert, or none of it. It adds records for people already on the staff list, matched by employee ID. It never sends a notice and never creates an event, so the classifier and the dispatcher are not involved: the nightly scan tells people about anything now overdue, exactly as for a hand-typed record, and the check says how many that will be so the data can be loaded before the alerts go live (backend docs §7). The annual physical exam is not importable: it is a verified document with readings behind it (HANDOFF open-items row 27).
13. **The people themselves come from a staff list (since 9 December 2026):** the same window and the same two steps load the hospital’s staff (`POST /imports/check/staff`, then `/imports/commit/staff`). Each person is added as Staff with no account, and only someone who has not signed up can be corrected by importing again. They then use Create account, which finds them by the email in the file. Nothing is sent. Their exam records are made at once, so the daily check reminds those already due unless it is switched off (backend docs §7).
14. **Someone the list missed can ask (since 9 December 2026):** on Create account, an address that is not on the list gets a code too, then a short form (`POST /auth/signup/request`). Nothing is added: an administrator accepts or rejects it (`/signup-requests`, from the overview or the Modules Registry), and only accepting creates the person, as Staff with no account. They are emailed either way, and an accepted person then creates their account like anyone on the list (backend docs §4).

Every one of those steps is a real, currently-working code path — not a description of an intended design. If you want to see it happen locally: log in as `VMMC-23-0001` (the seeded admin), approve a pending document with a positive result recorded, then log in as the affected employee's unit head and watch the escalation appear.

---

## 4 · How to build a full-stack feature yourself, start to finish

§3 traced a request *through* the system as it already exists. This section is the reverse: how a feature actually gets **built** across both repos, using a real one that shipped this way — the admin Profile's "Performance Overview" card, which went from three hardcoded numbers (`Reviews: 142`, `Approvals: 128`, `Uptime: 99%`) to real data end to end.

**1. Decide what real data actually answers the question.** "Uptime" was the first thing to go — it's a *system* metric, and it was sitting on a card titled "Performance Overview" for one specific *admin*. It never had a real source to begin with. The fix wasn't to fake an uptime number; it was to recognize the stat itself was the wrong thing to show there, and replace it with something that actually is a per-admin performance number: their approval rate.

**2. Build the backend piece first, in isolation, and prove it with curl before writing any UI.** (Full mechanics: backend doc §11.3.)
```ts
// vmmc-backend/src/me/profile.service.ts
async getPerformanceStats(currentUser: EmployeeContext) {
  const { count: reviews } = await client.from('documents').select('id', { count: 'exact', head: true })
    .eq('reviewed_by', currentUser.id);
  const { count: approvals } = await client.from('documents').select('id', { count: 'exact', head: true })
    .eq('reviewed_by', currentUser.id).eq('review_status', 'APPROVED');
  return { reviews, approvals, approvalRate: Math.round((approvals / reviews) * 100) };
}
```
```ts
// me.controller.ts
@Get('performance-stats')
@Roles('ADMIN')
getPerformanceStats(@CurrentUser() employee: EmployeeContext) {
  return this.profileService.getPerformanceStats(employee);
}
```
Then, **before touching the frontend at all**: `npx tsc --noEmit`, restart the dev server, `curl` it with a real admin token and confirm real numbers come back, `curl` it with a staff token and confirm a 403. This order matters — verifying the backend in isolation means that when the frontend integration doesn't work, you already know the bug is on the frontend side, not "somewhere in this whole stack."

**3. Wire the frontend to the now-proven-working endpoint.** (Full mechanics: frontend doc §9.2–9.3.)
```tsx
// vmmc-frontend/src/screens/Profile.tsx
const [performanceStats, setPerformanceStats] = useState<PerformanceStats>({ reviews: 0, approvals: 0, approvalRate: 0 })
useEffect(() => {
  if (role !== 'admin') return
  api.get<PerformanceStats>('/me/performance-stats').then(setPerformanceStats).catch(() => {})
}, [role])

const adminStats = [
  { label: 'Reviews', value: String(performanceStats.reviews), color: '#1f3151' },
  { label: 'Approvals', value: String(performanceStats.approvals), color: '#008d46' },
  { label: 'Approval Rate', value: `${performanceStats.approvalRate}%`, color: '#008d46' },
]
```
Note what *didn't* change: the JSX that renders `adminStats.map(s => ...)` — three call sites, unmodified. Structuring the fetched data into the exact same shape the old hardcoded array had is what makes this a small, safe diff instead of a rewrite of every render site.

**4. Verify the integration in an actual browser, not just `tsc`.** Type-checking proves the code compiles; it proves nothing about whether the right data reaches the right pixels. The real verification here was logging in as the seeded admin and confirming the card showed the *same* numbers curl had already shown in step 2 — closing the loop from "the backend returns correct data" to "the human looking at the screen sees correct data."

This four-step shape — **backend logic, proven in isolation → frontend wiring, reusing the existing render shape → browser verification that closes the loop** — is how every single feature in this system's build history was added, not just this one. If you're about to build something new, this is the order to do it in.

---

## 5 · RBAC, end to end

Three roles exist system-wide: `STAFF`, `UNIT_HEAD`, `ADMIN`. The frontend and backend each enforce this, but **only the backend's enforcement is trustworthy** — the frontend's role-based UI branching (`role === 'admin' ? ... : ...`) is a UX convenience, not a security boundary, since a client can always be tampered with. Every sensitive read/write is re-checked server-side regardless of what the UI sent, at two layers (backend docs §4):

- Coarse: `@Roles('ADMIN')` on routes that are flatly role-restricted.
- Fine-grained: in-handler checks (`assertRecordAccess`) that compare the *target* record's owner/department against the *caller's* identity — this is what stops a UNIT_HEAD from widening their own department-scoped view by editing a query string, and it's specifically what the audit interceptor is watching for (backend docs §10) when it logs a blocked cross-employee read.

An administrator operates the system and is not monitored by it: no exam, immunization, exposure or pre-employment record, no document upload of their own, and no department (the database requires one for the other two roles only). Nor do they file change requests (10 December 2026): they approve every request, so the server refuses one from them. Backend docs §4.

---

## 6 · Security & compliance posture

- **Transport & at-rest encryption:** TLS in transit (Supabase's managed endpoints + this app's own HTTPS-capable deployment), AES-256 at rest — both are Supabase-managed-Postgres platform guarantees, not something this codebase implements itself.
- **RBAC everywhere**, enforced server-side only (§5).
- **Immutable audit trail:** authenticated API requests and explicit authentication events are recorded with actor/action/entity/IP/user-agent/timestamp metadata; request and response bodies are never stored. Role denials and failed handlers are recorded too. Health/docs routes and anonymous non-auth requests are outside this coverage. Both `audit_logs` and the M&E `events` table are **append-only at the database level** — a Postgres trigger rejects `UPDATE`/`DELETE` outright, not just "the app doesn't do that."
- **PHI-conscious logging:** the audit interceptor and the global exception filter both deliberately log only metadata (who, what action, what path) — never request/response bodies, which is where exam results and contact info would otherwise leak into logs. The one authenticated request that is not logged is the header bell's automatic unread count, which returns a number and no message.
- **Upload gateway:** magic-byte file-type sniffing (never trusts client-supplied mimetype/extension) + a hard 5MB cap, before anything touches storage.
- **PIN/password:** bcrypt-hashed PINs, real Supabase Auth-backed passwords (never stored by this app directly). Sign-in uses the Supabase Auth account's own email, which Account Settings keeps in step with the contact address in `employees.email` (`BACKEND_ARCHITECTURE.md` §4, "Two emails, kept in step"); an earlier version let the two drift apart and locked people out after an email change. Since 9 December 2026 a new address is also **confirmed by a code sent to it** before anything changes, so a mistyped address cannot lock anyone out (`BACKEND_ARCHITECTURE.md` §4). The screens no longer offer a PIN: Change PIN became Change Password, and the PIN route was removed from the server on 21 December 2026.
- **Session credential and browser hardening:** the sign-in token normally lives only in the backend's `HttpOnly`, `SameSite=Lax` cookie. A cookie cannot work when the website and the API are on different sites (Vercel plus Railway/Render), and Safari, iPhones and incognito refuse it, so in that deployment the frontend keeps the token in the tab's `sessionStorage` and sends `Authorization: Bearer` (the backend accepts either). That makes the token readable by page script, so the frontend sends a strict nonce-based Content-Security-Policy (no inline or `eval` scripts, requests only to itself and the API) plus `nosniff`, a referrer policy and anti-framing headers. The cleaner permanent setup is the website and API under one domain, which keeps the HttpOnly cookie everywhere (frontend doc §4 has the mechanics, the traps and how it was verified).
- **Codes, the session waiting for a code, doses and long lists (10 December 2026).** Sign-in, sign-up and forgotten-password codes are bcrypt-hashed, last ten minutes, allow five wrong tries (the forgotten-password one claims each try before checking it, so guesses sent together cannot all be checked) and are limited in how often one account is sent them; every unauthenticated auth route also has its own per-address limit, set high enough for a ward behind one public address. The session that waits for a sign-in code is stored sealed (AES-256-GCM) and emptied once used, and code rows older than a day are deleted (`BACKEND_ARCHITECTURE.md` §4). The same vaccine dose cannot be recorded twice for a person and date (a unique index), and every list read of a growing table pages past the database's silent 1,000-row cap (§7 and §10).
- **Run only one backend at a time.** The daily scan (8 a.m. in Manila) is guarded against overlapping itself inside one process, but not against a second server. When two backends shared the database on 27 November, two staff members each got a duplicate reminder with its own email, text and escalation. A unique index (applied since) now stops that for the one-time notices; weekly and manual reminders repeat by design and could still be doubled. The backend runs on Railway (Hobby plan). A backend started on a developer's PC uses the same database. It does not scan by itself (that needs `NODE_ENV=production` or `SCAN_CATCH_UP=true`), so **never set either one there**; its *Run Compliance Scan* button still messages real staff (backend doc §5.3). `SCAN_PAUSED=true` switches the scan off altogether, button included, for the launch.
- **Data privacy:** the original design had per-employee privacy toggles (`employees.privacy_settings`). They were saved and never read, so on 9 December 2026 the screens dropped them for a **Privacy Notice** link; the routes were removed on 21 December 2026 and the column stays in the database, read by nothing. A staff member's own activity log shows only the three kinds the paper names (Logins, Document Access, Notifications), in plain sentences, and can be downloaded as one file; the administrator's audit trail still shows everything (`BACKEND_ARCHITECTURE.md` §8). RA 10173 (Philippine Data Privacy Act) / NPC 2022-01 concerns are as named in the original requirements.

---

## 7 · How this was actually built — the phase history

This system was built in **12 phases**, each one a complete vertical slice (backend capability + frontend wiring + live browser verification) rather than "build the whole backend, then the whole frontend." That order is worth understanding because later phases assume earlier ones are solid:

| Phase | What shipped |
|---|---|
| 0 – Foundations | Both repos scaffolded; typed API client with retry/timeout wired end to end (`GET /health` renders "ok" in the browser) |
| 1 – Schema | Full Postgres schema + seed data (4 departments, ~20 employees) |
| 2 – Auth + RBAC | Real login, JWT storage, role-gated routes |
| 3 – Registry + SLM | Compliance Tracker live with real SLA-cycle dates; STAFF-vs-UNIT_HEAD visibility gating |
| 3.5 – API contract | Swagger published, idempotency-key convention established |
| 4 – Upload gateway | Real file uploads, 5MB/type enforcement, idempotent retries |
| 5 – ★ M&E engine | The classifier itself: three event tiers, both Exception triggers, de-duplication, cron + manual scan |
| 6 – Review + Signature | Admin approve/reject flow, digital signature capture |
| 7 – Notifications + Escalation | Tri-channel dispatch, escalation lifecycle, notification bell |
| 8 – Dashboards + Reports | Real aggregate figures replacing every dashboard mock number; 3 institutional reports |
| 9 – Other 3 tracking areas | Pre-Employment, PEP logs, Quarterly Immunization — CRUD + scan integration |
| 10 – Audit + Security | Global audit interceptor, append-only DB enforcement, Devices/Activity Logs/Login History/PIN/Password all wired to real endpoints |
| 11 – SQA | 47 unit tests, a real concurrency bug found and fixed under load testing, Slow-3G evidence |
| 12 – Production-ready | Consistent error shape, structured logging, OpenAPI handoff artifact, production build verified |

Two follow-up passes after Phase 12 closed out the last known mock gaps: the Compliance Tracker's department filter (now fetched live from `/departments` instead of hardcoded) and the admin Profile's Performance Overview card (now real review/approval counts from the `documents` table, with the old "Uptime" stat — which never made sense as a *personal* performance metric — replaced by a real, derivable Approval Rate).

**A genuinely interesting finding from Phase 11 worth knowing about even if you don't read the backend doc in full:** the 50-concurrent-user stress test initially produced ~40% spurious login failures on *correct* credentials. The bug wasn't in any business logic — it was a shared, cached Supabase Auth client being reused across concurrent sign-in calls, corrupting internal state under load. The fix (construct a fresh client per sign-in) is a two-line change with an outsized lesson: **sequential manual testing will never catch a concurrency bug**, no matter how thoroughly you click through the app yourself.

A third pass, after both follow-ups above, tightened up dev experience and real-world performance rather than adding features: the backend and frontend swapped dev ports (backend → 8443, frontend → 3000, matching the more conventional expectation that "the app" lives on 3000) and gained a root-level `npm run dev` that boots both together; a second identity-display bug was found and fixed — `Layout.tsx`'s header pill and `Profile.tsx`'s profile card still had `"Juan Dela Cruz, RN"` / `"Dr. Arturo V."` hardcoded from the original Figma mockup, never wired up when the rest of `Profile.tsx` moved to real data, so every logged-in user saw someone else's name — fixed by sourcing both from the same real fetched employee record, with real `birthDate`/computed age also wired through to the mobile profile card; a real performance problem was found and fixed in the Dashboard/Compliance Tracker endpoints (see the backend doc §9 for the two root causes and the before/after numbers); and the "Loading…" text on those same two screens was replaced with shape-matched skeleton placeholders (`vmmc-frontend/src/components/Skeleton.tsx`).

A fourth pass focused on documentation, git hygiene, and testing infrastructure rather than app features: the three architecture docs moved into a shared `docs/` folder (previously split across both repos) alongside a new `HANDOFF.md` snapshot; `.gitignore` files were added/hardened in all three locations; real OTP email delivery was wired into the forgot-password flow (`AuthService.forgotPassword()` — previously the code only ever logged the code server-side, despite the SMTP infrastructure already existing for M&E notifications, per a stale "wired in Phase 7" comment that never actually got followed through when Phase 7 shipped); and end-to-end testing was consolidated into one `e2e/` suite at the repo root (Playwright — `e2e/api/` hits the backend directly, `e2e/ui/` drives the real frontend), replacing the backend's old NestJS-generated Jest e2e smoke test. That old test genuinely could not just be *moved* into `e2e/` — a real Node module-resolution wall (`@nestjs/testing` and the whole NestJS runtime only resolve from `vmmc-backend/node_modules`), not merely a style preference; see backend doc §9. A Vitest layer was also added for the frontend's pure logic (`src/lib/format.ts`, `src/lib/auth.ts`) — those functions were deliberately extracted out of the screen components that used to define them inline, specifically so they'd be unit-testable without dragging React/Next.js into the test.

A fifth pass fixed a real audit-logging bug and closed out a UI exploration cleanly. The Compliance Tracker's staff-facing "My Compliance Record" card went through several iterations — a second "Next Compliance Due" card, then a merge into one wider card with due-date and Recent Activity columns — before being reverted back to its original single-card layout on request; the only lasting artifacts from that exploration are the `formatFullDate`/`formatLogTime` extractions into `src/lib/format.ts` (now shared by `Dashboard.tsx` and `Profile.tsx`) and the audit-logging fix described next, both kept because they're independently useful regardless of that card's final layout. The bug: `AuditInterceptor` labeled every `/api/me/*` request identically ("Accessed Profile"), because it derived `entity_type` from only the URL's first path segment — fixed by extracting a unit-tested `deriveEntityType()` that splits the `me` module by its actual sub-resource (`me-profile`, `me-devices`, `me-activity-logs`, ...); see backend doc §9 for the full story.

A sixth pass made the repo actually team- and GitHub-ready, done deliberately in three separate phases rather than all at once. Phase 1: purged "you (and your groupmates)" language from every doc in favor of treating the team as one unit; added a real "what's left" section to `HANDOFF.md` (§6); and — the most structurally significant part — created a root `AGENTS.md`/`CLAUDE.md` establishing a standing rule that docs get updated as *part of* finishing a change, not as a follow-up task, which is why this very paragraph exists. Phase 2: the root `.gitignore` was extended to exclude `VMMC_TBDOTS_BuildSpec.md` and the whole `.claude/` folder from version control by request — the trade-off worth remembering is that `.claude/commands/` (the `/dev-restart` and `/verify` custom commands) and the permission allowlist won't automatically reach anyone who clones the repo, since they're no longer pushed. Phase 3: a third real test account was added — `VMMC-25-0023`, a `UNIT_HEAD` (Dietary) — which let the department-scoped Staff Registry view get exercised through a real login for the first time, and incidentally confirmed the fifth pass's card revert hadn't broken that view's shared `StaffCard` component.

A seventh pass integrated a groupmate's fork/branch (`login_update` — signup + first-login forced password reset) rather than adding a new feature from scratch, and is the reason a full `/verify` sweep earns its keep even on someone else's already-committed code: the branch's single commit passed a read-through review but failed at `npx tsc --noEmit` and, once that was fixed, still failed every login-dependent e2e test. Both root causes and their fixes are written up in full in the backend doc §9 (the fourth and fifth "real bug" callouts) — in short, a TypeScript interface not declaring a field the query already returned, and an `AuthService` query selecting `employees.must_change_password` from a column that had never actually been migrated into the database, which failed silently and surfaced only as a generic "Invalid Employee ID or password." on every login attempt. As of this pass the merge lived on a local `merge-login-update` branch, verified green (`tsc` × 2, unit tests × 2, 16/16 e2e) — but "16/16 e2e passing" turned out to overstate things, see below.

An eighth pass picked up where the seventh left off — bringing `Signup.tsx` and `FirstLoginReset.tsx` in line with this app's two-tree mobile/desktop convention (§6), since they were the only screens in the whole auth flow still using a single fluid layout instead of matching `Login.tsx`/`ForgotPassword.tsx`'s genuinely distinct mobile-native treatment — and found the pass's real prize along the way: **the entire first-login flow was completely unreachable, on every device, and the seventh pass's "16/16 e2e" had never actually caught it** because no e2e test drove a real signup or first-login-reset flow end to end, only pre-existing accounts with the flag already cleared. `useAuthGuard('auth')` on `/first-login` redirects to `/first-login` whenever `requiresPasswordChange()` is true — correct for *other* pages (send them to finish their password reset), catastrophic for the reset page itself, which redirected to itself forever and never called `setReady(true)`, so the component permanently rendered `null`. A real logged-in user landing there after signup would see a blank white screen with no error, no console warning, nothing to act on. Confirmed by flipping the real `VMMC-25-0021` test account's `must_change_password` to `true` via the service-role key, driving an actual login through the browser, and watching the page render zero characters of visible text — then confirmed fixed the same way, restoring the account's original password and flag afterward. Fixed with a dedicated `'first-login'` guard mode that only redirects away once `requiresPasswordChange()` is *false* (nothing left to do here), rather than reusing `'auth'`'s rule verbatim. This is the same lesson as the sixth pass's Layout/Profile hardcoded-name bug and the fifth pass's audit-logging bug: a screen can look finished, pass a type check, and even pass a test suite, and still be completely broken for a real user, if the one path that actually exercises it was never driven end to end.

A ninth pass widened the eighth pass's Dashboard-only tap-target fix to the whole app, per a direct follow-up ("buttons are too small even some text... to everything in the system"): every screen's `fontSize` under 12px (~195 instances) floored to 12, and every undersized `<button>`/`motion.button` across all nine screens brought up to the WCAG 44×44px target, with one deliberate exception left in place (an inline link within a sentence, which is WCAG's own carved-out exception). Two real mistakes were caught mid-pass rather than after: growing the notification bell's tap target would have detached its unread-count badge (fixed with an inner positioning wrapper), and adding `display: 'flex'` to the hamburger menu button would have permanently defeated the `lg:hidden` Tailwind class it depends on for responsive visibility — this doc's own §3 gotcha about inline styles beating classes, rediscovered the hard way and then avoided. Verified against the real rendered DOM at both viewports, not estimated. A small, unrelated layout bug was also found and fixed while in the area: the admin Dashboard's `Total Personnel`/`Critical Cases` card row was missing the `marginBottom: 24` every sibling section already had, so it sat flush against the Reports card below it.

A tenth pass tightened document access per the same Aug 31 feedback batch: `assertDocumentAccess()` previously let any STAFF member see every document from their own department, which the feedback flagged as broader than intended ("only department head, TB DOTS staff, and HR"). The fix needed a real decision first — "TB DOTS staff" didn't correspond to anything in the data model (departments were just OPD/RAD/DIET/ADM) — resolved by adding a real `TB DOTS Program` department (`TBDOTS` code) rather than inventing a new role dimension, keeping it consistent with how `HR` was already special-cased. The tightened rule: ADMIN, your own documents, your department head, or your own department being `HR`/`TBDOTS` — a plain STAFF colleague in the same department no longer qualifies on that basis alone. Verified with a live differential check against the real API (ADMIN still sees the full queue; a STAFF account in an unrelated department gets a clean empty result, not an error) plus a rewritten `assert-access.spec.ts` that directly encodes the new policy, including the case the old tests explicitly permitted and the new ones now explicitly forbid.

An eleventh pass closed out the last item from the Aug 31 feedback batch worth building solo: the "change request tracker," which had no scope beyond a cut-off adviser note ("specify..."). Resolved as an employee-record change-request workflow — `job_title`, `birth_date`, `employment_status`, and `department` now require admin approval instead of a direct edit, since `PATCH /me/profile` only ever covered `fullName`/`email`/`phone` and there was genuinely no way to correct a wrong `birth_date` (which drives the whole SLA cycle-date calculation) short of a raw DB edit. New `change-requests` module, reusing the existing `review_status` enum rather than inventing a parallel one — see backend doc §4. Verified live rather than with new unit tests: submitted a real request as the real STAFF test account, confirmed it surfaced in both the requester's own list and the admin queue, approved it and confirmed `employees.job_title` actually changed; separately submitted and rejected a second request and confirmed it didn't; confirmed re-reviewing an already-decided request fails with a clear 400 instead of silently no-op'ing. The frontend integration surfaced a real, non-obvious gotcha in this codebase's mobile/desktop pattern: `Profile.tsx`'s menu-row config arrays (`mobileMenuRows`/`adminMenuRows`) are only ever rendered inside the `sm:hidden` mobile tree — the desktop tree hand-builds its own separate set of cards, so a new entry pushed onto those arrays is reachable on mobile the instant it's written but silently unreachable on desktop until a matching card is added there too. Caught by testing both viewports rather than just one — see frontend doc §6 for the full writeup, now flagged so the next person adding a menu item doesn't lose the same hour rediscovering it.

A twelfth pass tackled the last item from the same Aug 31 batch that had a genuinely unresolvable literal reading: "reduce the upperboard (protecting those who care) as background or streamline as compact welcome bar." A thorough search — live screens, every source file, and the original Figma design-spec imports — turned up zero matches for "protecting those who care" anywhere in the codebase, confirming it was never existing text to locate. Read instead as a suggested tagline for a redesigned header rather than a location, with "streamline as compact welcome bar" taken as the actionable half of the two alternatives offered. Applied to `Layout.tsx`'s persistent top bar — the one header present on every single screen, the closest match for "upperboard" in a system with no other persistent chrome. Height trimmed 68px→60px; the right-side institutional block ("Veterans Memorial Medical Center" / "Admin Management Portal") — which duplicated context already visible in the left branding and the profile pill's own role label — replaced with a compact "Welcome back, {first name}" greeting; the left branding's second line (the compliance-registry tagline) dropped, collapsing it to one line. Verified visually at three widths (1280px, 800px tablet, and confirming the `hidden lg:block` welcome text degrades gracefully rather than crowding the bar at narrower widths) plus a full `/verify` re-run (19/19 frontend unit, 16/16 e2e) after. Flagged clearly in the handoff doc that this is an interpretation of ambiguous feedback, not a confirmed match to adviser intent — the change is isolated to one component and cheap to revisit if wrong.

A thirteenth pass closed out the PII information index, the last Aug 31 feedback item deferred at kickoff pending a scope decision: a downloadable CSV report matching the app's three existing reports, or a real on-screen table like the feedback's own word "table" suggests. The user chose the on-screen table. New `PiiIndex.tsx` screen at `/pii-index`, its own new 5th entry in both admin nav arrays (desktop sidebar and mobile bottom tab, which turned out to have room for a fifth icon without crowding), and a new `GET /reports/pii-index` endpoint living in the existing `reports/` module rather than a whole new one, since it's fundamentally the same shape as the other three reports — just ADMIN-only instead of UNIT_HEAD-inclusive, given it's a hospital-wide personal-data registry rather than department-scoped compliance figures (see backend doc §4). `employmentType` reuses `parseEmploymentTypeFromEmployeeId()` rather than adding a stored column, keeping one source of truth for what an employee ID format means. Verified live end to end: real ADMIN login sees all 23 active employees with correct COS/Permanent badges; search-filtering by department narrows correctly; CSV export produces a real downloadable file with matching headers and row count (confirmed via Playwright's actual download event, not just a click with no verification of output); a real STAFF login hitting the route directly sees a clean "Admin access only" message client-side rather than a raw 403, and the backend independently rejects the same request with a 403 if attempted directly. Full sweep after: 19/19 frontend unit tests, 16/16 e2e. *(The on-screen PII table was later removed from the UI at the user's request, see `PROGRESS_REPORT_3.md` Part R; the backend endpoint was removed on 19 December 2026, HANDOFF row 37.)*

A fourteenth pass covered three user-directed threads: a redesign of STAFF's own "My Compliance Record" from a small card stranded in an otherwise-empty grid into one unified dashboard panel (desktop + mobile, with a real Annual Cycle Progress bar computed client-side from actual exam/due dates, not a stored field — see frontend doc §7); a full audit of every real email the backend sends, ending in 12 designed HTML templates and real `nodemailer` HTML wiring replacing plain text everywhere, catching a genuine pre-existing gap along the way (every M&E email shared one identical subject line regardless of what happened — see backend doc §6); and three successive rounds of making the Activity Logs feed "actually accurate," which turned into real bug-hunting each time a fix only partially solved it (write-ups: backend doc §9, sixth through eighth "real bug" callouts). The common thread across all three: a feature that *looks* finished — renders, shows real data, passes a glance — can still misrepresent what's actually true (a green status strip only ever tracking clinical risk, not SLA timeline; an activity feed showing things the user never did) until someone actually traces the data it's built from back to its source.

A fifteenth pass deployed the system for real — frontend on Vercel, backend on Railway, Supabase unchanged as the managed layer — and found two more real bugs that only a live deployment could surface, both written up in backend doc §9 (bugs eight and nine): both app folders needed renaming to remove spaces (`vmmc frontend`/`vmmc backend` → `vmmc-frontend`/`vmmc-backend`), since Vercel flatly rejects a serverless function name containing one; and a trailing newline pasted into Railway's `CORS_ORIGIN` field crashed literally every request the backend received, including its own health check, which read exactly like a CORS misconfiguration from the frontend side until the actual Railway deploy logs (not the sanitized client-facing error) showed the real `ERR_INVALID_CHAR` exception. The first fix attempted — trusting the reverse proxy (`app.set('trust proxy', 1)`, for a plausible and separately-real `ThrottlerGuard` issue) — turned out not to be the actual cause once verified live again; worth keeping as a reminder that a plausible-sounding hypothesis still needs to be checked against reality, not just shipped and assumed fixed. Verified end to end against the real deployed infrastructure, not just "both dashboards show Ready": an actual login from the real Vercel origin against the real Railway backend, returning a genuine JWT and real user data.

A sixteenth pass (November 2026) was a phone-versus-desktop parity audit, frontend only. Because every screen is two separate JSX trees (frontend doc §6), a feature added to one tree silently does not exist in the other, and a throwaway Playwright crawl of all 18 pages at 360, 390, 768 and 1440px as each of the three roles, against the real backend, found that gap in a lot of places: staff and unit heads could not change their password, switch 2FA or download their data log on a phone, the unit-head phone Tracker had no search, and the admin phone lacked the system audit trail, contact editing, PIN and devices, the dashboard's department chart, compliance donut and overdue follow-up list with Send Reminder, and the whole Modules Registry. All were filled in by reusing the desktop's existing handlers, windows and components (no new endpoints, no backend or database change), in six phases, each one checked against the API before the next began. The crawl also found about 80 small defects (a 403 on every staff Clearance load, unnamed buttons and switches, text under the contrast minimum, sub-44px tap targets, two layouts that scrolled sideways on a 360px phone), fixed in the first phase. One thing was left out on purpose: the Data Privacy Settings rows are not on the admin phone, because their switches are saved but never read and "Encrypt Health Records" claims protection that does not exist (see the open decision in `HANDOFF.md` §6). The pattern worth keeping is the one this pass exposed: the same data and the same handler can be reachable from one tree and not the other with no error anywhere, so a new feature has to be checked in both trees at both widths (frontend doc §6 has the how-to and the audit's full list). After it: types clean, 109 frontend tests, e2e 20 of 20, and a whole-app crawl with 0 accessibility violations.

A pass on 9 December 2026 finished the **staff role** in one run, then tested it together on the real system with the project owner's sign-in codes: a mobile number that can really be removed (and a prompt to add one), a new email confirmed by a code, the rejected-document loop ("Send again" and "View my file"), a "session ended" message that returns the person to the same page, the activity log in plain words with a one-request download, controls that did nothing made honest ("Remember my ID", Change Password, a Privacy Notice link, a truthful devices window), the phone Profile card, readable history dates with "Not yet reviewed", and a little speed work (Profile reads its devices list and change requests only when they are opened). Backend and frontend, no migration, not yet committed or deployed. The story, the rules and the checks are in `HANDOFF.md` §2, `BACKEND_ARCHITECTURE.md` (§4, §8, §9) and `FRONTEND_ARCHITECTURE.md` (§8, "The staff-role list").

---

## 8 · Map: "if you want to understand X, go read Y"

| You want to understand... | Go read... |
|---|---|
| How the M&E engine classifies events | Backend doc §5, then `vmmc-backend/src/monitoring/event-classifier.service.ts` + its `.spec.ts` |
| Why someone can be "on-time yet CRITICAL" | Backend doc §3 (the two-dimension status model) |
| Why RBAC can't be bypassed from the browser | This doc §5, then backend doc §4 |
| Why styles are inline but layout is Tailwind | Frontend doc §3 |
| Why every screen has two near-duplicate JSX blocks | Frontend doc §6 |
| How tri-channel notifications work without costing money in a demo | Backend doc §6 |
| What actually broke under concurrent load, and how it was found | This doc §7, then backend doc §9 |
| How to actually build a new feature across both repos | This doc §4 |
| How the unit head's cards decide Cleared / Due Soon / Overdue | Backend doc, the Modules Registry section (`common/clearance-bucket.ts`), then frontend doc §8 (the unit head's section registry) |
| Where the unit head's dashboard counts come from (and why they match the registry) | Backend doc §5.5 ("Who is sent what", `dashboard/section-overview.ts`), then frontend doc §8 (the unit head's dashboard panel) |
| How a unit head sees their own submissions, and how the staff record window keeps the keyboard promise | Frontend doc §8 (the unit head's two views; the staff record window), then "One keyboard rule for every window" |
| How a unit head learns of an escalation and acknowledges it (the card, the wait, the bell's link, a failure said out loud) | Frontend doc §8 (the unit head's escalations card), then backend doc §5.5 for where the escalation comes from |
| The original requirements-vs-mock conflicts and how each was resolved | `VMMC_TBDOTS_BuildSpec.md` §3 |
