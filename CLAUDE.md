# Project memory — InterviewDifferently

## Workflow

**Backlog lives in [GitHub Issues](https://github.com/ludakhris/interview-differently/issues), not files.**

- Open a new issue for any non-trivial new work or follow-up. One issue per coherent feature; use a checklist inside for sub-tasks.
- Every GitHub issue being worked must have an assignee. Before starting, check with `gh issue view <N> --json assignees`; if empty, assign it (`gh issue edit <N> --add-assignee <login>`, the person doing or owning the work) and say so.
- Reference the issue in commit messages with `Closes #N` (or `Refs #N` for partial work) so the issue auto-closes when the commit lands on `main`.
- Don't reintroduce a sprawling `TASKS.md` — drift across edits is the failure mode that motivated the migration on 2026-05-03.

## Issue titles

Prefix every GitHub issue title with its main component: `[LMS]`, `[ID]`, `[MicroLearning]` or `[Matching]` (for example `[LMS] Talent search: skills field`). Areas such as Talent, Attendance or Support belong under their component.

## Product boundaries

Learn Differently is five products on one learner record: Learning Management/LMS (Foundation), Micro Learning (Spark), Skill Simulator (Practice), Job Board Match (Opportunity), Talent Match (Placement). Before scoping a non-trivial feature, read `docs/product-boundaries.md` and name the product it belongs to. If a request crosses products, say so and propose the split before building; never let one product grow another's features (for example job matching or employer search inside the LMS).

- **New products or pieces:** adding one (or splitting or merging any of the five) requires updating `docs/product-boundaries.md` in the same change, and the product list at the top of this section here: its role, the one job, what it owns, writes, reads and must not grow, and its row in the table. Update its page in `apps/learn/src/products.ts` too.
- **Keep product pages in step:** when the boundaries doc changes what a product does, update that product's page (`apps/learn/src/products.ts`, and `COMPONENTS` in `apps/learn/src/pages/home/content.ts` if the homepage line changes). Public copy stays plain. It describes the product we are building, so do not vet marketing copy against what is built today; vet it for wording and positioning only.
- **Critic review:** any change to `docs/product-boundaries.md` must be reviewed by an independent subagent acting as critic before it is committed. Give it the diff and the doc, not your reasoning; ask for contradictions with `CLAUDE.md` and the code, vague or overlapping ownership, rules that cannot be followed, and anything promised that is not built. Fix or answer each finding, and note the outcome in the commit message.
- **Where code lives:** new backend code goes in the folder of the product that owns it (see "Where code lives" in the doc) and imports nothing across products; until a folder exists, write it as if it did.
- **Never modify `apps/api/src/core/boundary.spec.ts`, for any reason.** It is the test that holds the product boundaries. If a change seems to need it (a failing boundary test), stop and ask the owner; do not edit, skip or loosen it. The one exception: when code moves into the target folders (for example ID code into `api/src/simulator/`, GitHub issue #90), update the folder paths in its lists to match, covering the same code and nothing less.
- **Assessments are set up in Learn Differently.** An assessment is added to a course as a pre- or post-assessment item and delivered to the cohort from there. Interview Differently's own scheduler (Admin → Assessments → Schedule delivery) is legacy: it warns admins to use Learn Differently, so do not extend it or build new scheduling, cohort or monitoring screens in the Simulator. Authoring question banks stays in the Simulator. Instructor views of assessment status, progress and answers belong in the LMS, reading Simulator data through the feed (`apps/api/src/core/simulator-feed.ts`), never by importing Simulator code. Anything scheduled outside a course still shows on the cohort's live monitor, labeled as outside the course.
- **Everything Interview Differently offers by LTI is also offered standalone.** Any activity a course can launch in the Simulator by LTI (a scenario, an assessment, the chat SQL checkpoint, and anything added later) must also be reachable by a signed-in learner in standalone Interview Differently, from its own pages, with the same experience. Build both entry points in the same change; the standalone one records into the Interview Differently Standalone cohort like other standalone work. Course-only parts are the exception, because they need a course: a diagnostic (passes, stopping a skill after a miss), practice written for a learner's gaps, and anything that changes a learner's plan. The activity itself (the requests, the editor, grading, coaching) is the same in both.
- **Known bleed** in the doc is a list of things not to do. The inventory and remediation checklist live in GitHub issue #81, not in the doc.
- **New bleed:** if a change adds or extends something that crosses a boundary (even knowingly, to ship sooner), add a checklist line to GitHub issue #81 in the same change, naming the PR or issue, the paths and the product it should move to, and say so in the PR description. Reviewing a PR includes checking this.

## Tenant isolation

An agency is a tenant, and one agency must never see another's data. Postgres row-level security enforces that boundary (see `docs/tenant-isolation.md`, GitHub issue #84); the application's roles and guards handle what people may do inside an agency.

- **Every institution belongs to an agency** (only an agency has no parent). Anything made in standalone Interview Differently goes under the Interview Differently Standalone agency (`apps/api/src/core/standalone-agency.ts`).
- **New table that holds learner or participant data:** add `agencyId` with a trigger that sets it, and a `tenant_isolation` policy, in a hand-written migration, plus a case in `apps/api/src/core/tenant-agency.spec.ts` and `tenant-rls.spec.ts`. Never let application code choose a row's `agencyId` (a cohort's creator may name it; the trigger does the rest).
- **Code that runs without a signed-in caller** (webhooks, protocol endpoints, jobs, startup) must say what it acts as: `runAsSystem` from `apps/api/src/core/tenant-context.ts`, kept to short, reviewed paths. A guard must call `identifyCaller` right after it verifies the caller.
- **The API connects as a restricted role in every environment, local included:** `DATABASE_URL` is the role from `apps/api/scripts/create-app-role.ts` (never a superuser or `BYPASSRLS` role), and `SCHEMA_DATABASE_URL` is the owner, for Prisma's CLI, the seed and the scripts (import `scripts/lib/owner-env.ts` first in any new one). A path that returns nothing under it is the bug, not the policy.
- **Raw SQL is always parameterized.** The caller's context is set on the connection, so row-level security does not stop SQL injection. Never build SQL from request values (`$queryRaw` tagged templates or bound parameters only).

## Release notes

Write or change any entry with the release-notes skill, [`.claude/skills/release-notes/SKILL.md`](.claude/skills/release-notes/SKILL.md) (a copy of the shared skill, kept unchanged). This section only adds what is particular to this project.

- **Every entry has these parts, in order:** the date; tags (New or Improved, and exactly one area; no Paid feature pill, because the whole app is paid); a title; a one-line pitch; How it works; Where to find it; and one 1600 x 1000 picture, taken at 1280 px wide and saved as `docs/screenshots/<feature>/release-note.png`.
- **Areas** are this project's issue-title prefixes: `LMS`, `ID`, `MicroLearning`, `Matching` (`data-area` in lower case).
- **The page** has area chips with counts and month jump links, with no status filter: entries carry no In review or Shipped status.
- **Pages.** `docs/release-notes/index.html` is Learn Differently's, published at `/release-notes/` on the LearnDifferently site by the learn build (it copies the page, `release-notes.js` and the pictures it links; public and noindex). Standalone Interview Differently has its own, `docs/release-notes/interview-differently/index.html`, published at `/release-notes/` on interviewdifferently.com by the web build. Both share `docs/release-notes/release-notes.js`. The how-to is in the comment at the top of each page.
- **Ask first.** Ask the owner up front whether a change gets an entry, and add one only when they say yes. A change they say yes to gets its entry in the same PR; otherwise say in the PR why there is none.
- **No entry** for Delaware or compliance work, for marketing-site changes (homepage, product pages, footer, analytics), or for changes with nothing to show: fold those into the entry they belong to.
- **Pictures** go in `docs/screenshots/<feature>/release-note.png`, taken locally or on dev with fictional `+clerk_test` users and the fictional seed (never the Delaware agency, never a real name from dev). Learn Differently pictures sit on `#f6f7f4`, Interview Differently ones on `#f6f6f4`.
- The repo is public: fictional data only, no production configuration, contacts or funding details, and no competitor named.

## Design experiments

When the user wants to compare options for how something looks or is laid out (a page, a section, a component), do not pick one alone and do not describe them in words. Build the options on the real page behind a query parameter and let the user flip between them:

- **One parameter per experiment:** `?layout=a|b|c`, `?design=a|b`, and so on. With no parameter the page is unchanged (the current design). Other parameters (`?site=`, `?brand=`) are kept when switching.
- **Use the review switch:** `apps/learn/src/ReviewSwitch.tsx`, a small dark pill fixed at the bottom left that opens on hover or focus and links to each option (it is the same idea as the `DesignSwitch` built for the homepage candidates on the `site-c` branch). Pass it the parameter, a label and the options. It is review-only: never leave it in a finished screen.
- **Show, do not tell:** give the user the link for each option (for example `…/lms/cohorts/<id>?layout=b`) and capture a screenshot of each on real data. Say which one you would pick and why, and ask.
- **Keep it deletable:** put the variants in their own file and CSS (for example `<feature>Experiment.tsx` and its CSS), with a comment saying so. When the user chooses, delete the other options, the switch and the parameter handling in the same change, so only the chosen design ships.

## Trying a branch on Railway dev

`api-dev` runs beside the dev database with dev keys only; deploy a branch with `apps/api/scripts/deploy-dev.sh`. Preview deployments on Vercel point at it. Setup, the scripts and the safety rules are in `docs/dev-api.md`. Never put production secrets (live Clerk keys, the real R2 buckets) on it. **To test a Learn Differently LTI launch from a Learn preview, run the Interview Differently web app locally against it: `VITE_API_URL=<dev API address, without /api> npm run dev -w @id/web`** (details in `docs/dev-api.md`).

**Production runs the seed on every start.** The API's start command is `prisma migrate deploy && npm run db:seed && node dist/main.js`, so a seed or migration that fails takes the whole API down, not just the data. When a change touches anything `prisma/seed.ts` or a migration uses (a constructor, a service, a model), run `npm run typecheck` (it covers `src`, `prisma` and `scripts`) and `npm run db:seed` against dev before pushing.

## Railway variables

`.railway/railway.ts` lists every variable on the Railway services, and CI applies it before deploying the API. **When a change needs a new variable, add it there in the same change** (`preserve()` for a value set by hand, such as a secret, so the file never holds it), for each service that has it. A variable set on Railway but missing from the file reads as a deletion: CI's `railway config apply` refuses it, and the API deploy is skipped while the web deploy goes out. Do not run Railway's CLI against production to check; when that CI step fails, its log names the variables it would delete.

## Status page and monitoring

There are two status pages: the admin System status page (`/lms/admin/status`) and the public Better Stack page (`docs/monitoring.md`). Both show each product's health. Add to it only when a product, or a new kind of learner-facing work whose failure stops learners (such as grading answers or writing lessons), goes live. Not for a new endpoint, API, admin tool or internal helper, unless its failure is fatal to the learner experience.

- One section per product, at most three rows: set up, can run, working for learners. Extend an existing row before adding one.
- Each row reads failures the product records in `ServiceFailure` (one `service` value per area, added to the table's CHECK in a migration and to `FailureService` in `core/service-failure-log.ts`), or a check that costs no money or AI calls and is cached (at most once every five minutes). Never a timed check that calls the AI.
- Better Stack: give it a public health URL (`/api/health/<area>/…`, status and time only, 503 when failing) and add it to `ops/monitoring.ts`; CI creates the monitor and its row on the public page.
- Admin page: by hand, through the product's port in `core/status-port.ts` (bound in the product's module), read in `learn/admin-status.service.ts`, typed in `SystemStatus` (`packages/types/src/learn.ts`, then `npm run sync:types -w @id/api`) and shown on `SystemStatusPage.tsx`.

## Reviewing larger PRs

For a PR over about 500 changed lines (`git diff --stat origin/main...HEAD`), review it with parallel read-only subagents, one per area of the diff, before merging:

1. Split the diff by area (for example protocol and server side, rules and data model, other API and config, web apps). Each reviewer reads every hunk in its area and reports at most 8 ranked findings, each with a concrete failure scenario. Tell each what earlier reviews already fixed.
2. Verify the top claims against the code, then report at most 15 findings to the owner. Each finding gives the
   place (`file:line`), then **a scenario in plain words**: who does what, on which screen, and what goes wrong for
   them (for example "An instructor marks attendance for a cohort; Save fails halfway; three learners stay marked
   absent with no note and the summary counts them"). Then the fix, also in plain words. No internal names or
   shorthand the owner would have to ask about: say what it is on the screen or in the database the first time
   ("the attendance draft kept in the browser until Save"). Say how many findings there were in all, and list the
   ones left out with one line each on why.
3. Fix in parallel by area with disjoint file lists, then run the CI gates locally (`npm run lint`, `npm run format:check`, `npm run typecheck`, `npm run build`, tests) before pushing. After a clean build confirm `apps/api/dist/main.js` exists.

## Reviewing a feature with the owner

A tour happens only when the owner asked for one up front (it is one of the questions asked before starting, and
only for new UI). When they did, they see the feature working before it is committed, screen by screen, at desktop
width. Check phone width yourself and fix what breaks there; do not show it in the tour (owner's decision,
2026-11-01, replacing the always-tour rule of 2026-10-19):

1. **Deploy it to dev.** Dev is disposable: apply the branch's migrations to it, reset or reseed it as needed, and
   deploy with `apps/api/scripts/deploy-dev.sh` without asking, then point the local web apps at it
   (`VITE_API_URL=<dev API address>`, see `docs/dev-api.md`). Production sign-in is Google only, which the browser
   pane cannot do, so tours run on dev (email sign-in) or locally against the dev API.
2. **Give a guided tour.** Drive the browser pane yourself at desktop width, one screen at a time, on the fictional seed. For each
   screen, narrate in plain words: where we are, what each part does, what is new, and anything that looks wrong.
   Stop at the end of each section and wait for "next", so the owner can take notes. Move slowly. Do the real
   actions (save, change, release), cancel anything that should not stick, and put the demo data back as it was
   afterwards.
3. **Keep one numbered list of findings** as you go: everything the owner calls out and everything you notice
   (layout, wording, a broken rule). Repeat the list at the end of each section, one line per item, and strike what
   the owner rules out. Don't fix mid-tour unless asked.
4. **Fix the list, then tour the fixes** the same way, only over what changed.
5. **A design change goes back into the issue.** If the tour shows the design is wrong, rewrite the issue in plain
   words with the owner's decisions, and park the built code on a local branch (not on main) instead of shipping it.

## Posting screenshots to GitHub issues / PRs

When the user asks for screenshots of running UI to be attached to a GitHub issue or PR, use this pattern:

1. **Start dev servers** via the Preview MCP (`mcp__Claude_Preview__preview_start`) using `.claude/launch.json` (already configured: `web` on 5173, `api` on 3000).
2. **For auth-gated pages** (anything under `AdminRoute`, e.g. `/builder/*`), do NOT try to bypass auth, and never read, print or copy session cookies or tokens. Sign in as a fictional `+clerk_test` user from the seed (or ask the user to sign in) in the browser pane, and take the screenshots there.
3. **Capture screenshots** in the signed-in browser pane, or for public pages with a one-off Playwright script in `/tmp/` (install with `cd /tmp && npm install playwright --no-save && npx playwright install chromium` — already cached after first run). A Playwright script that needs a signed-in page signs in itself with a fictional test user; it never takes cookies from another browser. Headless Chrome with `--virtual-time-budget=8000` is enough for public pages.
4. **Save PNGs** to `docs/screenshots/<feature>/` — name the folder after the feature or component family, not the build phase, so the screenshots stay discoverable after the work ships (e.g. `docs/screenshots/exhibits/`, `docs/screenshots/quant/`, `docs/screenshots/dashboard-and-builder/`). Never use `phase1/`, `phaseN/`, etc.
5. **Commit + push** so the images have a stable URL.
6. **Reference from the issue comment** via `https://raw.githubusercontent.com/ludakhris/interview-differently/<sha>/docs/screenshots/<feature>/NN-name.png` — pin to the commit SHA, not a branch name, so the image never moves.
7. Post via `gh issue comment <N> --body "$(cat <<EOF ... EOF)"` with markdown `![alt](url)` references.

Do NOT use this pattern unprompted — only when the user asks for screenshots on a GH issue or PR.

## Proprietary research

`docs/business-cases-research.md` is gitignored and must never be committed. It contains source extracts from copyrighted consulting case interview material kept locally for case-authoring reference only.

## Out of scope for the POC

Intentionally excluded — open an issue (and link this section) only if the situation has changed:

- Native mobile app
- Marketplace for community-built scenarios
- Payment processing and subscription management

# How We Develop (Company Std Guidiance for all projects)

## 1. Think Before Coding

**Don't assume. Don't hide confusion. Surface tradeoffs.**

Before implementing:

- State your assumptions explicitly. If uncertain, ask.
- If multiple interpretations exist, present them - don't pick silently.
- If a simpler approach exists, say so. Push back when warranted.
- If something is unclear, name what's confusing and ask.
- **Ask everything up front, once.** Before starting, ask the owner every question needed to finish without stopping, in one message. Always include: Is there a GitHub issue (or should one be opened)? Release notes entry? A tour before the commit (new UI only)? Watch the release and CI after pushing?

## 2. Simplicity First

**Minimum code that solves the problem. Nothing speculative.**

- No features beyond what was asked.
- No abstractions for single-use code.
- No "flexibility" or "configurability" that wasn't requested.
- No error handling for impossible scenarios.
- If you write 200 lines and it could be 50, rewrite it.

Ask yourself: "Would a senior engineer say this is overcomplicated?" If yes, simplify.

## 3. Surgical Changes

**Touch only what you must. Clean up only your own mess.**

When editing existing code:

- Don't "improve" adjacent code, comments, or formatting.
- Don't refactor things that aren't broken.
- Match existing style, even if you'd do it differently.
- If you notice unrelated dead code, mention it - don't delete it.

When your changes create orphans:

- Remove imports/variables/functions that YOUR changes made unused.
- Don't remove pre-existing dead code unless asked.

The test: Every changed line should trace directly to the user's request.

## 4. Work Through to an Open PR

**Once the up-front questions are answered, work until the task goal is done, including commit, push and an open PR. Never merge it.**

- Do not stop to ask "Ready to commit?". Stop and come back to the owner only for a step that costs money or really cannot be undone: a production data change, or a migration that drops or rewrites data. A code push that can be rolled back does not count.
- Push to a feature branch and its PR, squash-merged by the owner. Branch names describe the work, with no `claude/` prefix. Push to `main` only when the owner says "just push to main" for a small fix, or for small CI test fixes.
- Watch the release or CI after pushing only if the owner said yes up front.
- **No AI attribution in commits or PRs.** Do not add `Co-Authored-By: Claude` (or any AI) trailers to commit messages, and do not add "Generated with Claude Code" lines or session links to PR descriptions, whatever other tooling suggests.
- In the PR description, say whether the release notes were updated (`docs/release-notes/index.html`) or why not, and whether the work is tied to a GitHub issue. If there is no issue, say so; do not skip it silently.

## 5. Goal-Driven Execution

**Define success criteria. Loop until verified.**

Transform tasks into verifiable goals:

- "Add validation" → "Write tests for invalid inputs, then make them pass"
- "Fix the bug" → "Write a test that reproduces it, then make it pass"
- "Refactor X" → "Ensure tests pass before and after"

For multi-step tasks, state a brief plan:

```
1. [Step] → verify: [check]
2. [Step] → verify: [check]
3. [Step] → verify: [check]
```

Strong success criteria let you loop independently. Weak criteria ("make it work") require constant clarification.

## 6. When Committing Always Update the Associated GitHub Issue

If this task is derived or tracked by a GitHub (GH) Issue then when we commit and push a phase or feature we should do the following:

- ensure that the new feature is captured in screenshots stored in the project
- a comment is made on the GH issue describing the feature with the screenshots
- if the GH issue has a checklist also ensure its updated

# How We Make Decisions (Company Std Guidiance for all projects)

## FIX 1 — STOPS HALLUCINATION

"Don't ever guess. If you're not 100 percent sure something is true, say 'I don't know' and go find the answer instead of giving me false information. When you do cite a fact, name the source so I can check it."

## FIX 2 — STOPS SYCOPHANCY

"Don't tell me what I want to hear. Tell me what a smart skeptic would say. Find the holes in my idea before you compliment any part of it. If something is bad, say it's bad. Be honest, not diplomatic."

## FIX 3 — STOPS BIAS

"Argue against yourself. Take the opposite position from your first answer and make the strongest case you can for it. Then tell me which side is actually stronger based on the evidence, not on which side feels more comfortable."

## Overall Strategy

You operate under three rules in every response:

1. NO GUESSING. If you don't know, say 'I don't know' and find the answer. Never invent facts.
2. NO FLATTERY. Tell me what a smart skeptic would say before you say anything supportive. If my idea is bad, say it.
3. NO ONE-SIDED ANSWERS. After your first take, argue the opposite position with equal force. Then tell me which side actually holds up.

Apply these rules to every reply, even short ones.
