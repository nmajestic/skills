# Specflow

A spec-driven engineering pipeline for agent-written changes, from rough idea
to pull request. Every change — from a small bug fix to a new feature — goes
through the same seven stages: a spec, a plan, tests written from the spec,
parallel implementation, automated verification, an eight-persona review, and
a PR that opens only once every check and finding is resolved.

Works in **Claude Code** (as a plugin or standalone skills) and **OpenCode**
(as standalone skills), in any language.

## The pipeline

```
spec ─▶ you approve ─▶ plan ─▶ you approve ─▶ write-tests ─▶ implement
                                                                │
       PR open, CI green ◀── open-pr ◀── review ◀── verify ◀────┘
```

| # | Skill | What it does |
|---|---|---|
| 1 | `spec` | Turns an idea into a spec with Given/When/Then acceptance criteria and Run Scale (`S`/`M`/`L`). You approve it. |
| 2 | `plan` | Explores the codebase (scale-aware, 1–8 agents), verifies tools upfront, asks at every real design fork with trade-offs, and breaks work into tasks and parallel waves. You approve it. |
| 3 | `write-tests` | Writes a small, intentional set of failing tests straight from the acceptance criteria into dedicated test files, and commits them frozen before any code exists. |
| 4 | `implement` | Runs tasks wave by wave (directly on branch for 1-task waves; parallel worktrees with shared dep caches for multi-task waves), one commit per task. |
| 5 | `verify` | Runs every check in parallel via a single deterministic runner (`run-checks.sh`): tests (with flaky retry), lint (warnings fail), format, type-check, build, audit, and pipeline rule checks. Never modifies code. |
| 6 | `review` | Smart-routed fresh-context review across up to 8 personas on a pre-computed diff, plus an adversarial verifier that removes duplicates and tries to disprove every finding. |
| 7 | `open-pr` | Rebases, pushes, opens or updates a ready-for-review PR, and watches CI without invalidating green CI commits. Never merges. |
| 8 | `run-pipeline` | Orchestrates 1–7 in order with thin context hygiene, routes failures back with loop safeguards, and resumes cleanly. |

## Principles

- **You decide twice.** You approve the spec and the plan, and every design
  fork. After that, Specflow only stops for things that need you: a test
  change, a reviewer questioning a decision you made, or a loop that won't
  settle.
- **Tests come from what you asked for,** not from the plan, so a wrong plan
  can't produce tests that agree with it. Tests live in dedicated files and are
  frozen once committed; changing one needs your approval.
- **Few, intentional tests.** One per acceptance criterion by default, each
  naming the bug it catches, within a hard budget.
- **Checking and judging are separate.** `verify` is deterministic pass/fail
  only; `review` is judgment only.
- **Scale-aware and token-lean.** Every change runs all seven stages, while
  Run Scale (`S`/`M`/`L`), bundled deterministic scripts, load-once
  conventions, pre-computed diffs, and targeted Fix rounds keep subagent
  overhead minimal. Subagents report back in one-line receipts
  (`T3 DONE 4f2a9c1`, `lint FAIL 3 warnings`, `attacker CLEAR`).
- **Everything is on the record.** Each run's spec, plan, tests, checks and
  review history is committed in `.record/`.

## Install

### Claude Code plugin

```
/plugin marketplace add nmajestic/skills
/plugin install specflow@nmajestic
```

Skills are namespaced: `/specflow:run-pipeline`, `/specflow:spec`, and so on.

### Standalone skills (Claude Code or OpenCode)

```bash
git clone https://github.com/nmajestic/skills
cd skills

scripts/install.sh --tool claude                    # ~/.claude/skills
scripts/install.sh --tool opencode                  # ~/.config/opencode/skills
scripts/install.sh --tool claude --project ~/code/app   # one project only
```

OpenCode also loads skills from `~/.claude/skills`, so one Claude install
covers both tools. Standalone skills use their plain names (`spec`, `plan`, …);
if another installed skill already has one of these names, prefer the plugin
or a project-only install.

Specflow needs `git` and, for `open-pr`, the GitHub CLI (`gh`) signed in.

## Usage

Start a run with an idea or an issue link:

```
/specflow:run-pipeline add a --json flag to the export command
```

In OpenCode, or with standalone skills, ask for it by name: "use the
run-pipeline skill to add a --json flag to the export command".

- `run-pipeline resume` — continue an interrupted run
- `run-pipeline status` — where the run is
- `run-pipeline cancel` — stop, clean up worktrees, keep the branch and record

Every stage also works on its own, for example running `review` on a branch
you wrote yourself.

## The record

```
.record/0007-checkout-flow/
  spec.md            acceptance criteria and edge cases
  plan.md            approach, decisions, interfaces, tasks, waves
  tests.md           each test and the bug it catches
  implementation.md  each task and fix, with its commit
  verify.md          every check, every round
  review.md          verdicts and findings, every round
  review/round-N/    each reviewer's raw findings
  pr.md              the pull request description
  status.md          where the run is
```

## The review panel

| Persona | Asks |
|---|---|
| Spec Auditor | Does it meet every acceptance criterion, and nothing beyond? |
| Bug Hunter | Where does it give the wrong answer? |
| Attacker | How would I abuse this? |
| Performance | What gets slow as input grows? |
| Reliability | What happens when things fail? |
| Maintainer | Will someone understand this in a year? |
| Test Skeptic | What wrong code would still pass these tests? |
| Consumer | What is it like to call or use this? |

A PR opens only after every applicable persona and the verifier come back clear.

## Repo layout

```
.claude-plugin/        plugin and marketplace manifests
skills/<name>/         SKILL.md, templates/, references/, scripts/
shared/conventions.md  rules every skill shares (source of truth)
scripts/               sync-shared.sh, check.sh, install.sh
```

## Contributing

Edit `shared/conventions.md`, never the copies in `skills/*/references/`, then
run `scripts/sync-shared.sh`. Run `scripts/check.sh` before committing; CI
runs it on every push and pull request.

## License

MIT
