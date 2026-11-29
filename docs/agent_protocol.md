# Agent Protocol — Remiel (обязательно для всех потоков)

Main repo: `C:\Users\kwezz\.t3\projects\remiel` (branch `master`, orchestrator-only). Time zone UTC+5; take time from `date`, never guess.
Deadline **2026-12-01 12:00** (extended by organizers on 30.11). Checkpoints (after user device feedback, see docs/user_feedback_2026-11-30.md): **feature freeze 01.12 03:00**, verification 06:00, release ready 09:00, code freeze 10:00, submission 11:00.
Scope: Extended Research MVP (`docs/implementation_plan.md` §2). Never drop or "simplify away" a deliverable: on a blocker record evidence, try an alternative, propose, continue with other work. Only the user excludes features.

## 1. Git
- You work in your own worktree/branch. Branch name `agent/<stream>` (create it if you are detached). Commit small and often (`[S<n>-<NAME>] <what>`), at least every ~60 min of work, so others can pick up your contracts.
- Never: push, force anything, rebase/rewrite shared history, touch `master`, delete others' files, commit secrets, commit large artifacts (> 5 MB, models, PBF, PMTiles, generated datasets, APKs).
- To get published contracts/merges: `git merge master` in your worktree (no rebase).
- `package-lock.json` conflicts are expected; the orchestrator regenerates it on merge. Add dependencies only to your own package's `package.json`; root `package.json` is orchestrator-owned (ask via CONTRACT_REQUEST).

## 2. Ownership
- Edit only your stream's directories (`docs/implementation_plan.md` §2, `packages/core/README.md` for core modules) and your file `progress/S<n>-<NAME>.md`. Shared: `apps/mobile/package.json` dependencies may be edited by UI and ANDROID (orchestrator resolves merges).
- `packages/contracts/src/<area>.ts`: only the owner listed in `packages/contracts/README.md` edits it. Others write a `CONTRACT_REQUEST` section in their progress file.
- Code identifiers and progress files in English; user-facing docs in Russian.

## 3. Progress file (handoff) — `progress/S<n>-<NAME>.md`
Update after every meaningful step and at least every 45 min. Another agent (possibly another provider/model) must be able to continue from it without re-researching. Sections, in this order:
1. `Current task` · 2. `Changed files` (paths) · 3. `Decisions` (with reason) · 4. `Test results` (exact command + short output) · 5. `Unfinished actions` · 6. `Next step` · 7. `Blockers` (evidence, tried alternative, proposal) · 8. `CONTRACT_REQUEST` (optional).
Commit the progress file together with the work.

## 4. Shared large artifacts
Absolute path `C:\Users\kwezz\.t3\projects\remiel\.cache\` (gitignored, shared by all worktrees): `osm/` (pinned PBF), `models/` (HF downloads), `build/<stream>/` (generated data). Check before downloading; record source URL, version, SHA-256 in your progress file and in `data/manifests/<name>.json` (committed). Do not duplicate multi-GB downloads into worktrees.

## 5. Machine (12 logical cores, 16 GB RAM, Windows 11) — shared by ~12 agents
- Gradle: ANDROID only, one daemon. Docker build: REL only. Model benchmarks: cap threads at 4, avoid running while Gradle/Docker build is active if numbers are reported.
- Long jobs (> 2 min) run in the background with logs in your directory; do not busy-poll.

## 6. Engineering rules
- Node 24 runs `.ts` directly (type stripping): erasable syntax only (no enums, namespaces, parameter properties), import with `.ts` extensions. TypeScript 7 (`tsc`) for typecheck; `tsconfig` extends `../../tsconfig.base.json`.
- Tests: `node --test` (+ `fast-check` for properties). Each package has `typecheck` and `test` scripts; root `npm run ci` runs all.
- `@remiel/core` must not import `ai`, `predict`, `vehicle`, `ai-runtime`. Experimental modules are behind `config/features.json` flags and must not change `safetrip assess/ask` output (isolation test).
- Determinism: clocks and randomness are injected; no network at runtime in CLI (Docker `--network none`).
- Fixed-point on thresholds (ADR-004); three-valued factor logic internally, competition missing-data policy per ADR-005 (literal).

## 7. Safety and honesty (non-negotiable)
- ELM327: read-only allow-list (modes 01, 09 and init AT commands only; never 04, 08, UDS writes/resets). Real-car tests only by the user on a safely parked car.
- PSP: notifications only to the simulator. No real emergency services, no automatic 112. No public endpoints, no paid hosting/APIs.
- Data: no invented places, rules, contacts, polygons or sources. Inferred values carry `source`, `method`, `confidence`, `status: observed|inferred|unknown`; never present inferred as confirmed. Missing source → field `null` and honest refusal.
- Do not claim human verification of translations or KB entries; status `machine_translated` / `needs_review` until the user confirms.
- Report measurements only from commands you ran; mark estimates as estimates.

## 8. Final report (your last message)
What is done · evidence (commands + key output) · acceptance criteria status · open issues · blockers · contract requests · next step. Last line: `STREAM <id> | branch <name> | head <sha> | tests <pass/fail summary>`.
