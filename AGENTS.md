# capstone-vmmc

Root of a two-repo capstone project: `vmmc-backend` (NestJS + Supabase) and `vmmc-frontend` (Next.js), talking over a REST API. This root folder also holds the consolidated `e2e/` test suite, shared documentation (`docs/`), and repo-wide tooling config (root `package.json`, `.gitignore`, `playwright.config.ts`).

**Start with [`docs/HANDOFF.md`](docs/HANDOFF.md)** — current status, how to run it, test accounts, and what's actually left to do. [`docs/SYSTEM_ARCHITECTURE.md`](docs/SYSTEM_ARCHITECTURE.md) is the deep "how it works" doc; pair it with `docs/BACKEND_ARCHITECTURE.md` and `docs/FRONTEND_ARCHITECTURE.md`.

**If you are an AI assistant, also read [`docs/AI_WORKING_GUIDE.md`](docs/AI_WORKING_GUIDE.md) and follow it:** how to work with the project owner (one item at a time, analysis is not permission, ask before anything outward or permanent), what "done" means (tests first, a mocked browser check, a real pass with the owner's sign-in codes, the docs synced), the pitfalls already paid for, and the plan in order.

## Check the work against the capstone paper — standing rule

The system is defended against the capstone paper, so **check every feature, screen, status word, rule and number against it before building and again before calling it done.** [`PAPER_REQUIREMENTS.md`](PAPER_REQUIREMENTS.md) (repo root) is the digest, with PDF page numbers; the full paper is [`Capstone-Paper.pdf`](Capstone-Paper.pdf), with a greppable [`Capstone-Paper.txt`](Capstone-Paper.txt) (both git-ignored, local only).

- **Chapters 1 to 3 are the requirements. Chapters 4 and 5 are unfinished drafts** (the project owner, 5 December 2026): never treat them as the spec or as evidence; §9 of the digest lists what in them is stale or unproven.
- **Where the client or project owner decided differently from the paper, the decision wins** and the paper is what changes. Those are in §8 of the digest. A disagreement that is not listed there is a finding to report, not something to quietly "fix" in either direction.
- When a decision changes a row of the digest's §8 (a paper-versus-build difference is settled, or a new one is made), update that row in the same change. That is the only part of it kept current; the sync rule below still names the four docs to maintain.

## Keep the docs in sync — this is a hard rule, not a suggestion

After any change worth remembering, update whichever doc it actually affects **before** considering the change done:

- **A status change** (a bug fixed, a feature landed, a test account added, something reverted, a decision made) → update `docs/HANDOFF.md` (§2 status, §5 test accounts, §6 what's left, as applicable).
- **An architectural change** (new module, new pattern, a design decision with a real "why" behind it) → update the relevant `docs/BACKEND_ARCHITECTURE.md` / `docs/FRONTEND_ARCHITECTURE.md` / `docs/SYSTEM_ARCHITECTURE.md`.
- **A real bug found and fixed** (especially a non-obvious one) → worth its own callout in the relevant architecture doc's testing/cross-cutting section, matching the "found a real bug" narrative style already used throughout those docs — these callouts are some of the most valuable parts of the documentation, more useful to a future reader than the happy-path description around them.

**Unfinished work lives in one place: the "Open items at a glance" list at the top of `docs/HANDOFF.md` §6.** Anything found and not done, or started and not continued, gets a row there (what, who has to act first, where the detail is), so a groupmate can pick it up or leave it. When a row is **finished**, delete it (the story stays in HANDOFF §2 and the architecture docs). When it is **decided to leave** (the client said no, the current behaviour is already right, or it isn't needed), delete it and record the decision and its reason in `PAPER_REQUIREMENTS.md` §8 or the matching architecture doc, so nobody reopens it by accident.

Don't wait to be asked — do this proactively, as part of finishing the change, not as a separate follow-up task. Docs that quietly drift out of sync with the code are worse than no docs at all, because they actively mislead the next person (human or AI) who trusts them instead of just staying silent. If you're unsure whether a change is "worth remembering," err on the side of updating.

## Two independent repos, not a monorepo

`vmmc-backend` and `vmmc-frontend` each own their own `package.json`, `node_modules`, and unit tests — this root's own `package.json` exists only to (a) run both dev servers with one command (`npm run dev`) and (b) hold the consolidated `e2e/` suite (`npm run test:e2e`), which is the one thing that legitimately spans both repos. Don't add cross-repo imports or shared source code between them — the only real contract between them is the REST API.
