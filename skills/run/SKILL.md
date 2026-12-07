---
name: run
description: Orchestrates all 7 Astack delivery stages from idea to merged PR with Engineering Manager gates, or handles resume/status/cancel. Use for end-to-end changes. Don't use for read-only codebase audits (use audit) or single stages.
license: MIT
---

# run
Thin orchestrator across 7 Astack stages. Read `references/conventions.md` once at start; tell stages not to re-read. Load each stage skill only when its turn via `lookup_skill` (Antigravity), `activate_skill` (Gemini CLI), or skill name (`astack:<stage>` / `<stage>`). For `resume`/`cancel`/split specs, read `references/lifecycle.md`.

## Commands & Start
- `run <idea|issue>` | `resume` (or no args if active) | `status` (summarize `runs/NNNN.md`) | `cancel`.
1. Run `bash <skill-dir>/scripts/preflight.sh`. Stop on `PREFLIGHT FAIL` (`ACTIVE!=none` → offer `resume`/`cancel`; `missing-tool:gh` → stop).
2. Run `spec` (using `NEXT_RUN`).
3. On `spec DONE <type>/<slug> scale=<S|M|L>`: write `run=NNNN-<slug>\nbranch=<type>/<slug>\nscale=<S|M|L>\npr=none\nreturn_to=review` to `<git-common-dir>/astack/active`. Initialize `<git-common-dir>/astack/runs/NNNN.md`:
   `# Run NNNN-<slug>` / `- Branch: <type>/<slug> | Scale: <S|M|L> | State: RUNNING | PR: none | FrozenCommit: none | FrozenFiles: none | Budget: 0/0 | ApprovedTestChanges: none` / `## Log` table (`Stage/ID | Status/SHA | Note`).

## Routing
| Receipt | Next |
|---|---|
| `spec DONE` | `plan` |
| `plan DONE` | `write-tests` |
| `plan BLOCKED spec-gap` | `spec` (revise+EM) → `plan` |
| `write-tests DONE` | `implement` (Build) |
| `implement DONE` | `verify` |
| `implement BLOCKED plan-mismatch\|needs-file` | `plan` (revision+EM) → `implement` (Redo) |
| `implement BLOCKED spec-gap` | `spec` → `plan` → continue |
| `implement BLOCKED needs-test-change` | EM gate (`EM APPROVE` → add file to `ApprovedTestChanges` in `runs/NNNN.md` → `implement`; `EM REJECT` → `implement` Fix) |
| `implement BLOCKED stuck` | EM directive → act, or stop for user on `EM ESCALATE` |
| `verify PASS` | `land` if `return_to=land`; else `review` |
| `verify FAIL` (<3 consecutive) | `implement` (Fix) → `verify` (3rd → EM directive / `EM ESCALATE`) |
| `review PASS` | Set `return_to=land` in `active` → `land` |
| `review FINDINGS` (<3 consecutive) | `implement` (Fix) → `verify` → `review` (Fix) (3rd → EM directive / `EM ESCALATE`) |
| `land FAIL rebased` | `verify` → `land` (`return_to=land`) |
| `land BLOCKED merge-conflict` | `implement` (Rebase) → `verify` → `land` |
| `land FAIL ci` (<3 consecutive) | `implement` (Fix) → `verify` → `land` (3rd → EM directive / `EM ESCALATE`) |
| `land FAIL em-review` (<3 consecutive) | If EM item needs plan revision → `plan` (revise) → `implement` (Redo); if EM requires test edit → log `ApprovedTestChanges`; run `implement` (Fix) → `verify` → `land` (3rd → EM directive / `EM ESCALATE`) |
| `BLOCKED missing-tool:<x>` / `merge-blocked` / `EM ESCALATE` | Set `State: BLOCKED` in `runs/NNNN.md`; stop for user |
| `land DONE <url> <merge-sha>` | Delete `active`; if split spec, run next part (`references/lifecycle.md`); report 1-paragraph summary |

## Rules
- Never skip stages/gates. `write-tests`, `review`, and `EM` gates MUST run with fresh context.
- Read receipts + `runs/NNNN.md` only—never source, diffs, or logs unless routing a failure.
