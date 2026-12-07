# Pipeline lifecycle: Resume, Cancel, Split

## Resume
1. Read `<git-common-dir>/astack/active` (or locate `.record/NNNN-*/status.md` on run branch) and `<git-common-dir>/astack/runs/NNNN.md`.
2. `git checkout <branch>`; prune stale `astack-wt/NNNN/*` worktrees.
3. If `State: BLOCKED`, surface the blocker (or run EM gate if pending EM directive); otherwise resume from the last recorded stage in the routing table.

## Cancel
1. Remove `astack-wt/NNNN/*` worktrees/branches (`git worktree prune`).
2. Copy `runs/NNNN.md` with `State: CANCELLED` to `.record/NNNN-<slug>/status.md`, commit `chore(record): cancel run [NNNN]`.
3. Delete `<git-common-dir>/astack/active` and checkout default branch (keep run branch).

## Split ideas
When `spec.md` `## Split` defines ordered parts:
1. Complete part `k` through `land DONE <url> <merge-sha>`.
2. Confirm PR merged (`gh pr view <n> --json state` → `MERGED`), checkout default branch, `git pull --ff-only`, delete `active`, and auto-start part `k+1` from the split outline.
