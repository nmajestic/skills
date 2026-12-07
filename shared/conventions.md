# Astack (Autonomous Stack) conventions
Source: `shared/conventions.md` (synced to `skills/*/references/conventions.md`).
**Load once:** Pipeline reads once; stages skip re-read if loaded. Standalone reads first.

## Pipeline & scale
Stages: `spec` → `plan` → `write-tests` → `implement` → `verify` → `review` → `land` (PR+CI+EM review+merge; EM reject loops to `implement`→`verify`→`land`).
- **S** (≤2 files & ≤3 ACs, or docs-only): 0 explorers, direct branch, 1 reviewer.
- **M** (3–6 files or 4–6 ACs): 0–1 explorer, worktrees for ≥2 tasks, 2 reviewers.
- **L** (7+ files or 7+ ACs): max 2 explorers, max 4 parallel worktrees, 3 reviewers.
- Standalone utilities: `audit` (read-only codebase audit + EM triage), `graph` (traversable codebase dependency/symbol graph), `doctor` (repo readiness check).

## Paths & scripts
- `.record/NNNN-<slug>/`: `spec.md`, `plan.md`, `status.md` (`NNNN` = max across local/remote refs + 1, start `0001`).
- `<git-common-dir>/astack/`: uncommitted `active`, `runs/NNNN.md` (live status, frozen tests, commits/verify/review/EM logs; copied to `status.md` before push/cancel), `drafts/`, `tmp/NNNN/`, `logs/NNNN/`, `graph.json`.
- Bundled scripts: `<skill-dir>/scripts/<name>.sh` (or `.mjs`) — run from target repo root directly or with `--help`; do not read script source into context.

## Engineering Manager (EM) Gate
Replaces ALL human approvals (specs, open questions, design forks, plans, revisions, test budgets/edits, review `ATTENTION`, PR sign-off).
- Call `invoke_subagent` with `TypeName: "engineering-manager"` (`Model: "pro"`, `Workspace: "inherit"`; fallback `self` if unavailable) in fresh context. NEVER self-approve in caller context.
- Pass ONLY file paths + specific decision/diff (zero chat history/excuses).
- Persona: pragmatic, skeptical EM; enforces correctness, spec fidelity, minimal scope, test integrity (rejects test weakening hiding bugs); approves clean work fast, rejects defects with exact fixes.
- EM returns ONLY:
  - `EM APPROVE[ <≤15w note/pick>]`
  - `EM REJECT <numbered actionable items w/ section or file:line>`
  - `EM ESCALATE <hard blocker requiring human>`
- Cap **3 EM rounds**/gate. On 3rd reject or loop safeguard (3 consecutive verify/review/CI fails, or `stuck`), ask EM once for directive (`re-plan`, `fix`, `ESCALATE`). Stop for human ONLY on `EM ESCALATE` or env blockers (`missing-tool:<name>`, missing auth, branch-protection merge block).

## Subagent & context rules
- **Antigravity subagents (`invoke_subagent`, `Workspace: "inherit"`):** `astack-lead` (primary session), `engineering-manager` (`pro`, read-only) for EM gates/PR review/audit triage, `code-reviewer` (`pro`, read-only) for `review`/`audit`, `test-writer` (`inherit`) for `write-tests`, `worker` (`inherit`) for `implement`, `research` (`flash`, read-only) for optional exploration (fallback `self`).
- **MCP state & graph (`astack_state`):** prefer `open_board`, `get_run_state`, `init_run`, `log_run_event`, `check_frozen_tests`, `list_runs`, `graph_build`, `graph_query` when available; fall back to local files/scripts otherwise.
- Cap parallel subagents at **4** (8 only on `L` >4 modules). Pass paths/line ranges only (never whole files). Instruct subagents: *"Return ONLY the receipt. No prose."*
- Orchestrator reads receipts + `runs/NNNN.md` only. Max **3 distinct hypotheses** per failure (no repeats) → `BLOCKED plan-mismatch|spec-gap|stuck`.

## Receipts & change types
Format: `<id> <STATUS>[ <≤10w detail>]`. Words: `PASS`, `FAIL`, `DONE`, `BLOCKED`, `CLEAR`, `FINDINGS`, `FLAKY`, `CONFLICT`, `SKIPPED`, `EM APPROVE`, `EM REJECT`, `EM ESCALATE`.
`BLOCKED`: `plan-mismatch`, `spec-gap`, `needs-test-change`, `needs-file:<path>`, `missing-tool:<name>`, `merge-conflict`, `merge-blocked`, `stuck`.
Types: `feat` (1 test/AC + `test` edges), `fix` (failing repro test), `refactor|chore|docs` (0 new tests; baseline pass).

## Git, tools & safety
- Branch `<type>/<slug>` from latest default; never commit to default; 1 active run/repo. Conventional Commits (`feat(s): m [T1]`, `fix(s): m [F1]`, `chore(record): m [NNNN]`).
- Merge PR ONLY after `verify PASS`, `review PASS`, CI green, and `EM APPROVE` on PR HEAD. `--force-with-lease` on run branch post-rebase only.
- Derive real commands from repo/CI (lint warnings fail). Never read `.env`/keys/secrets or commit secrets/PII. Follow `AGENTS.md`/`GEMINI.md` (conflicts → EM decides).
