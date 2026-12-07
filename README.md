# Astack

**Autonomous Stack** — a spec-driven engineering pipeline for agent-written changes, from idea to merged pull request. An independent **Engineering Manager (EM)** subagent handles spec/plan approvals, design forks, PR review, fix routing, and final merge sign-off without interrupting you unless a hard blocker requires escalation.

Works in **Claude Code** (as a plugin or standalone skills) and **OpenCode** (as standalone skills), in any language.

## The pipeline

```
spec ─▶ EM approve ─▶ plan ─▶ EM approve ─▶ write-tests ─▶ implement
                                                               │
  merged ◀── EM PR review ◀── PR + CI ◀── land ◀── review ◀────┴─ verify
                   │                                                 ▲
                   └─────── EM reject ─▶ implement (Fix) ────────────┘
```

| # | Skill | What it does |
|---|---|---|
| 1 | `spec` | Turns an idea or issue into a Given/When/Then spec with Run Scale (`S`/`M`/`L`). Fresh-context EM approves or answers open questions. |
| 2 | `plan` | Runs `repo-scan.sh`, verifies tools upfront, frames design forks, and decomposes tasks/waves. Fresh-context EM picks forks and approves. |
| 3 | `write-tests` | Writes failing tests straight from `spec.md` (firewalled from plan tasks) and commits them frozen before implementation. |
| 4 | `implement` | Executes waves (direct branch for 1-task waves; worktrees for multi-task waves) and applies fixes from `verify`, `review`, CI, or EM feedback. |
| 5 | `verify` | Runs tests (with flaky retry), lint (warnings fail), format, type-check, build, audit, and rule checks in parallel via `run-checks.sh`. |
| 6 | `review` | Runs 1–3 consolidated fresh-context reviewers across 8 lenses on a lockfile-stripped diff, with built-in self-verification. |
| 7 | `land` | Rebases, pushes, opens/updates the PR, watches CI, runs an independent **EM PR review**, loops back to fix rejections, and merges once green and approved. |
| 8 | `run` | Orchestrates 1–7 via `preflight.sh` and local run logs, routing failures and EM rejections automatically until merged. |
| — | `audit` | Standalone codebase/module audit (`audit-scan.sh` + 1–3 bounded auditors + EM triage) producing ranked findings and work items. |

## Engineering Manager (EM) gate

Instead of pausing for human approval at every gate, Astack spawns a fresh-context **Engineering Manager** subagent (preferring a distinct/strong reasoning model when available) with only the relevant file paths, trade-offs, or PR diff:

- **Approves or rejects** `spec.md`, `plan.md` + design forks, plan revisions, frozen-test edits, and review `ATTENTION` items (`EM APPROVE` / `EM REJECT`).
- **Reviews the open PR** once CI is green against `spec.md`, `plan.md`, and the lockfile-free diff, posting a PR summary comment. If the EM rejects anything, `run` routes the exact items back through `implement` (Fix) → `verify` → `land` until the EM approves and merges.
- **Escalates (`EM ESCALATE`)** to you only on genuine hard blockers (missing tools/auth, branch-protection merge blocks, or unresolvable 3-round loops).

## Principles

- **Low context overhead.** Inline schemas (no template reads), deterministic shell scripts (`preflight.sh`, `repo-scan.sh`, `run-checks.sh`, `prepare-diff.sh`, `pr-helper.sh`, `audit-scan.sh`), 0–2 explorers, 1–3 consolidated reviewers, lockfile-stripped diffs, and compact local state in `<git-common-dir>/astack/runs/`.
- **Tests come from the spec,** firewalled from implementation details and frozen once committed.
- **Checking and judging are separate.** `verify` is deterministic pass/fail; `review` and the EM are judgment.
- **Lean record on branch.** Each run commits `spec.md`, `plan.md`, and final `status.md` under `.record/NNNN-<slug>/`.

## Install

### Claude Code plugin

```
/plugin marketplace add nmajestic/skills
/plugin install astack@nmajestic
```

Skills are namespaced: `/astack:run`, `/astack:spec`, and so on.

### Standalone skills (Claude Code or OpenCode)

```bash
git clone https://github.com/nmajestic/skills
cd skills

scripts/install.sh --tool claude                    # ~/.claude/skills
scripts/install.sh --tool opencode                  # ~/.config/opencode/skills
scripts/install.sh --tool claude --project ~/code/app   # one project only
```

Astack needs `git` and, for `land`, the GitHub CLI (`gh`) signed in.

## Usage

Start an autonomous end-to-end run:

```
/astack:run add a --json flag to the export command
```

In OpenCode or standalone installs: `"use the run skill to add a --json flag to the export command"`.

- `run resume` — continue an interrupted run
- `run status` — compact run summary
- `run cancel` — stop, clean worktrees, keep branch and record

## Codebase audit

Audit an entire codebase or module (read-only by default, with EM triage into spec-ready work items for `run` or GitHub issues):

```
/astack:audit [path] [--focus all|security|bugs|perf|deps|tests]
```

## The record

```
.record/0007-checkout-flow/
  spec.md    acceptance criteria and edge cases (EM-approved)
  plan.md    approach, fork decisions, interfaces, tasks, waves (EM-approved)
  status.md  summary of tests, commits, verify, review, EM PR review & merge
```

## The 8 review lenses

`spec-auditor` · `bug-hunter` · `attacker` · `performance` · `reliability` · `maintainer` · `test-skeptic` · `consumer`

Consolidated into 1–3 fresh-context reviewers (based on scale and diff lines) with built-in self-verification, followed by the final independent **EM PR review** on the live PR.

## Repo layout

```
.claude-plugin/        plugin and marketplace manifests
skills/<name>/         SKILL.md, references/, scripts/
shared/conventions.md  rules every skill shares (source of truth)
scripts/               sync-shared.sh, check.sh, install.sh
```

## Contributing

Edit `shared/conventions.md`, never the copies in `skills/*/references/`, then run `scripts/sync-shared.sh`. Run `scripts/check.sh` before committing; CI runs it on every push and pull request.

## License

MIT
