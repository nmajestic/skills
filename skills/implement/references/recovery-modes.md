# Implement recovery modes

## Redo mode (after EM-approved plan revision)
1. Revert `REDO` tasks in reverse order (`git revert --no-edit <sha>`), log in `<git-common-dir>/astack/runs/NNNN.md`.
2. Rebuild `REDO` tasks via standard Build mode against revised `plan.md`.

## Rebase mode (after `land BLOCKED merge-conflict`)
Run in **1 worker** directly on run branch:
1. `git fetch origin && git rebase origin/<default>`, preserving both upstream and planned changes.
2. Frozen test conflict → `BLOCKED needs-test-change` (EM gate). Broken plan assumption → `git rebase --abort` + `BLOCKED plan-mismatch: <why>`.
3. Quick build/test check, return `rebase DONE <new HEAD>`.

## Worktree fallback (if script unavailable)
Create `../<repo>.astack-wt/<NNNN>/<id>` on branch `astack-wt/<NNNN>/<id>` sequentially; symlink `node_modules`/`.venv`/`venv`; cleanup with `git worktree remove --force`, `git branch -D`, `git worktree prune`.
