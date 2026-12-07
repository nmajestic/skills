---
name: implement
description: Astack stage 4. Execute an approved plan wave by wave (direct for 1-task waves, parallel worktrees for multi-task waves, 1 commit per task) until frozen failing tests pass, or apply fixes from verify/review/CI/EM-review. Use after write-tests.
license: MIT
---

# implement
Execute the approved plan without making design decisions. Read receipts only—never source/diffs. Standalone: read `references/conventions.md` first. Redo/Rebase: read `references/recovery-modes.md`.

## Preflight & modes
- Confirm on run branch; run `bash <skill-dir>/scripts/worktree.sh cleanup <NNNN>`; skip `DONE` tasks in `runs/NNNN.md`.
- **Build:** execute `plan.md` waves. **Fix:** apply specific items from `verify`/`review`/`CI`/`em-review`.

## Build mode (per wave)
1. **Strategy:** 1-task wave or `S` → **direct on run branch**. ≥2-task wave → pre-create worktrees sequentially (`worktree.sh create <NNNN> <id>`, add `--no-link-deps` if dep change; set `CARGO_TARGET_DIR` for Rust); dispatch up to 4 workers (8 only on `L`).
2. **Pass worker ONLY:** task block, `Interfaces`, `Context`, served ACs, commands, `FrozenFiles` (`runs/NNNN.md`), working dir.
3. **Worker contract:** owned files only (`BLOCKED needs-file:<path>`); never touch frozen tests (`BLOCKED needs-test-change`); compile + run related tests; max 3 distinct hypotheses in `notes/NNNN/<task>.md` (`BLOCKED plan-mismatch|spec-gap|stuck`); zero scope creep/extra deps/debug prints/`TODO`; commit `[Tn]`, return ONLY `<ID> DONE <sha>` or `<ID> BLOCKED <reason>: <detail>`.
4. **Integrate multi-task wave:** cherry-pick `DONE` commits in ID order (conflict → `--abort`, rerun from HEAD), `worktree.sh cleanup <NNNN>`, quick build check only if ≥2 merged. Update `runs/NNNN.md`. (`verify` runs full suite next.)

## Fix mode
- Default **1 worker directly on run branch** (parallel worktrees only if >4 unrelated files).
- Assign monotonic `F1`, `F2`, …; pass ONLY items + file paths + log/finding excerpts + conventions. Fix ONLY reported items; commit `[Fn]`; log in `runs/NNNN.md`.

## Blocked routing & receipt
Let in-flight workers finish, merge `DONE` commits, cleanup worktrees, then hand back: `plan-mismatch|needs-file` → `plan` (revise); `spec-gap` → `spec`; `needs-test-change` / `stuck` → EM gate; `missing-tool` → stop.
`implement DONE <n> commits` · `implement BLOCKED <task> <reason>`
