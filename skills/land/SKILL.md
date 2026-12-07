---
name: land
description: Astack stage 7. Rebase, push, create or update a ready-for-review pull request, watch CI, run an independent Engineering Manager PR review (looping back to fix rejections), and merge once approved and green. Use at the end of an Astack run.
license: MIT
---

# land
Publish verified code, watch CI, pass **Engineering Manager PR review**, and **merge**. Standalone: read `references/conventions.md` first.

## Preconditions
Latest `verify` in `runs/NNNN.md` is `PASS` (and `review` is `PASS` on initial open); zero unverified code changes; `gh auth status` OK (else `land BLOCKED missing-tool:gh`).

## Steps
1. **Precheck & rebase:** run `bash <skill-dir>/scripts/pr-helper.sh precheck --run <NNNN> [--reviewed-sha <sha>]` and `bash <skill-dir>/scripts/pr-helper.sh rebase`.
   - `REBASE REBASED` → `land FAIL rebased`. `REBASE CONFLICT` → `land BLOCKED merge-conflict`.
2. **Sync record & push:** copy `<git-common-dir>/astack/runs/NNNN.md` → `.record/NNNN-<slug>/status.md`; if changed, commit `chore(record): run summary [NNNN]`. Push `git push -u origin <branch>` (`--force-with-lease` only after rebase).
3. **Open or update PR (never draft):** write compact PR body to `<git-common-dir>/astack/tmp/NNNN/pr-body.md` (`# <type>(<scope>): <summary>`, `Closes #N`, `## Summary` 2–4 factual sentences, `## ACs` pass table, `## Verification & Review` 1-liner, `## Record`). Run `gh pr create --base <default> --title ... --body-file ...` or `gh pr edit <n> --body-file ...`; store `PR=<n> <url>` in `active` & `runs/NNNN.md`.
4. **Watch CI:** `gh pr checks <n> --watch`. On fail, save `gh run view <id> --log-failed | tail -n 80` to `<git-common-dir>/astack/logs/NNNN/ci-r<k>.log` → `land FAIL ci round <k>: <jobs>`.
5. **EM PR Review:** run `bash <skill-dir>/scripts/pr-helper.sh diff --run <NNNN> --round <k>`. Spawn fresh-context **EM** subagent with PR URL, `spec.md`, `plan.md` (`Interfaces`/`Decisions`/`Risks`), `DIFF_FILE`, verify+CI pass summary, and prior `em-pr-r<k-1>.md` if `k > 1`. Post EM verdict summary via `gh pr comment <n> -b "..."` (NEVER `gh pr review --approve`/`--request-changes`).
   - `EM REJECT`: save items to `<git-common-dir>/astack/tmp/NNNN/em-pr-r<k>.md`, log in `runs/NNNN.md`, do NOT merge → `land FAIL em-review round <k>: <count> items`.
   - `EM ESCALATE`: → `land BLOCKED em-escalate: <reason>`.
6. **Merge (on `EM APPROVE`):** run `bash <skill-dir>/scripts/pr-helper.sh merge <n>`.
   - Behind base / branch-protection fail → `land FAIL rebased` or `land BLOCKED merge-blocked: <reason>`.
   - `MERGE PASS <sha>` → log in `runs/NNNN.md`, return `land DONE <url> <sha>`.

## Rules & receipt
Never merge without `verify PASS`, `review PASS`, green CI, and `EM APPROVE` on PR HEAD. 3 consecutive CI or EM-review fails → EM directive (`EM ESCALATE` stops for user).
`land DONE <url> <sha>` · `land FAIL rebased|ci|em-review` · `land BLOCKED <reason>`
