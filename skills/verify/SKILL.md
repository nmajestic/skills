---
name: verify
description: Astack stage 5. Run all automated checks in parallel via a single deterministic runner (tests with flaky retry, lint with warnings-as-errors, format, type-check, build, audit, and pipeline rule checks) without modifying code. Use after implement or to verify a branch.
license: MIT
---

# verify
Deterministic pass/fail gate. Zero edits to repo code. Standalone: read `references/conventions.md` first.

## Inputs & run
Read `plan.md` (`Commands`, `Risks`, CI checks), `spec.md` (ACs + `test` edges), and `<git-common-dir>/astack/runs/NNNN.md` (`FrozenCommit`, `FrozenFiles`, `Budget`, `ApprovedTestChanges`; fallback `.record/NNNN-<slug>/status.md`).

1. **Run all checks in 1 parallel shell execution:**
   ```bash
   bash <skill-dir>/scripts/run-checks.sh \
     --run <NNNN> --round <n> --tail 8 \
     --frozen-commit <hash> --frozen-files "<csv>" --approved-files "<csv>" \
     --check tests="<cmd>" --check lint="<cmd>" --check format="<cmd>" \
     --check type-check="<cmd>" --check build="<cmd>" --check audit="<cmd>" \
     [--skip <name>="<reason>"]
   ```
   *(Fallback if script unavailable: 1 subagent running same commands via `&` + `wait`.)*
2. **Finish rule checks inline from receipts:**
   - `ac-tests`: every AC + `test` edge has passing test in `runs/NNNN.md` (`refactor|chore|docs` 0-test satisfied by `tests PASS`).
   - `test-budget`: count ≤ budget unless EM-approved.
   - `deps CHECK`: verify modified deps appear in `plan.md` `Risks`; unlisted → `deps FAIL`.
   - `hygiene FAIL`: filter obvious test-fixture string false positives from tail/log; fail real debug prints/commented code/`TODO`/`FIXME`.
   - `audit FAIL`: if `deps PASS` and `plan.md` notes exact pre-existing advisories → `audit PASS (pre-existing)`.
3. **Record & return:** append 1 row to `<git-common-dir>/astack/runs/NNNN.md` (`Verify` round, SHA, PASS|FAIL, failing checks) — no git commit.
   - `verify PASS round <n>` | `verify FAIL round <n>: <checks>` (include tail excerpts + log paths) | `verify BLOCKED missing-tool:<name>`
