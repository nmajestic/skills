# Astack

**Autonomous Stack** — spec-driven engineering skills for Claude Code and OpenCode, from idea to merged pull request.

Astack runs changes through seven delivery stages (`spec` through `land`) orchestrated by `run`, routes approvals and pull request reviews through a fresh-context Engineering Manager (EM) subagent, separates deterministic shell checks from code review judgment, and includes a standalone `audit` skill for codebase analysis.

## Quickstart

**Prerequisites:** `git`, plus the GitHub CLI (`gh`) authenticated for `land` and issue creation.

### Install as a Claude Code plugin

```text
/plugin marketplace add nmajestic/skills
/plugin install astack@nmajestic
```

Plugin skills are namespaced under `astack:` (for example `/astack:run`, `/astack:audit`).

### Install as standalone skills (Claude Code or OpenCode)

```bash
git clone https://github.com/nmajestic/skills
cd skills

scripts/install.sh --tool claude                      # ~/.claude/skills
scripts/install.sh --tool opencode                    # ~/.config/opencode/skills
scripts/install.sh --tool claude --project ~/code/app # project-local install
```

OpenCode also reads `~/.claude/skills`, so a Claude install covers both tools. Standalone installs use plain skill names (`run`, `spec`, `audit`, and so on).

### Core commands

Start an end-to-end delivery run:

```text
/astack:run add a --json flag to the export command
```

Manage an active run:
- `run resume` — continue an interrupted run from `<git-common-dir>/astack/runs/NNNN.md`
- `run status` — print a compact status summary
- `run cancel` — clean up temporary worktrees, record `CANCELLED`, and switch back to the default branch

Run a codebase or module audit (read-only by default):

```text
/astack:audit [path] [--focus all|security|bugs|perf|deps|tests]
```

Every stage also works standalone (for example `/astack:review` or `/astack:verify` on an existing branch). In OpenCode, invoke by name (e.g. `"use the run skill to ..."`).

## Pipeline overview

```mermaid
flowchart LR
  spec["spec"] --> em1{"EM Gate"}
  em1 -- "Approve" --> plan["plan"]
  em1 -- "Reject" --> spec
  plan --> em2{"EM Gate"}
  em2 -- "Approve" --> tests["write-tests"]
  em2 -- "Reject" --> plan
  tests --> impl["implement (Build / Fix)"]
  impl --> verify["verify"]
  verify -- "PASS" --> review["review"]
  verify -- "FAIL" --> impl
  review -- "PASS" --> land["land (PR + CI)"]
  review -- "FINDINGS" --> impl
  land -- "CI green" --> empr{"EM PR Review"}
  land -- "CI / rebase fail" --> impl
  empr -- "Reject" --> impl
  empr -- "Approve" --> merged["Merged"]
```

### Skills

| Skill | Stage / Role | Purpose |
|---|---|---|
| `run` | Orchestrator | Runs preflight checks, initializes `<git-common-dir>/astack/`, drives stages 1–7, and routes EM/CI/review failures until merged. |
| `spec` | Stage 1 | Turns an idea or issue into Given/When/Then acceptance criteria (`AC-*`), edge cases (`test` vs `no test`), and Run Scale in `.record/NNNN-<slug>/spec.md`. |
| `plan` | Stage 2 | Scans repo layout and tools via `repo-scan.sh`, frames real design forks, defines exact interfaces, and assigns disjoint wave tasks in `.record/NNNN-<slug>/plan.md`. |
| `write-tests` | Stage 3 | Writes failing tests straight from `spec.md` (firewalled from `plan.md` implementation tasks) into dedicated test files and commits them frozen. |
| `implement` | Stage 4 | Executes waves (directly on branch for 1-task waves; sequential worktrees for parallel waves) and applies fixes reported by `verify`, `review`, CI, or EM PR review. |
| `verify` | Stage 5 | Runs tests (with flaky retry), lint (warnings fail), format check, type-check, build, audit, and rule checks in parallel via `run-checks.sh` without editing code. |
| `review` | Stage 6 | Prepares a lockfile-stripped diff via `prepare-diff.sh` and runs 1–3 fresh-context reviewers across 8 lenses with self-verification. |
| `land` | Stage 7 | Rebases, syncs `status.md`, pushes, opens/updates the PR, watches CI, runs an independent EM PR review, and merges once green and approved. |
| `audit` | Standalone | Scans a codebase or subdirectory with `audit-scan.sh`, dispatches 1–3 bounded auditors, and runs EM triage to produce ranked findings and spec-ready work items. |

### Run scale

Inferred in `spec` and confirmed in `plan`, **Run Scale** sets subagent fan-out while preserving all seven stages:

| Scale | Scope criteria | Exploration / Workers / Review |
|---|---|---|
| `S` | ≤2 code files and ≤3 ACs (or docs-only) | 0 explorers; direct branch commits; 1 consolidated reviewer |
| `M` | 3–6 code files or 4–6 ACs | 0–1 fast explorer; worktrees for ≥2-task waves; 2 reviewers |
| `L` | 7+ code files or 7+ ACs | Max 2 fast explorers; max 4 parallel worktrees (8 if >4 modules); 3 reviewers |

## Engineering Manager gates & safety boundaries

Instead of pausing for manual approval at intermediate checkpoints, Astack spawns a fresh-context **Engineering Manager (EM)** subagent (preferring a distinct or higher-capability reasoning model when supported) with only the relevant file paths, trade-offs, or diff. The caller never self-approves.

| Gate | What the EM reviews | Possible outcomes |
|---|---|---|
| `spec` approval | Draft `spec.md` and open questions | `EM APPROVE` (with answers) or `EM REJECT` (revise up to 3 rounds) |
| `plan` & forks | `plan.md`, trade-off table for design forks, or plan revisions (`rN`) | `EM APPROVE` (with chosen fork options) or `EM REJECT` |
| Frozen tests | `write-tests` budget overruns or `implement` `needs-test-change` requests | `EM APPROVE` (logged in `ApprovedTestChanges`) or `EM REJECT` (fix code instead) |
| Review `ATTENTION` | Reviewer questions on EM-approved spec/plan decisions | `EM APPROVE` (route fix/update) or `EM REJECT` (close as EM decision) |
| PR review (`land`) | Live PR URL, `spec.md`, `plan.md`, verify + CI status, and lockfile-free diff | `EM APPROVE` -> merge; `EM REJECT` -> post PR comment and loop to `implement` (Fix) -> `verify` -> `land` |
| Loop safeguard | 3 consecutive `verify`, `review`, CI, or EM failures, or worker `stuck` | One EM unblocking directive (`re-plan`, `fix`, or `EM ESCALATE`) |

**Safety boundaries:**
- A PR cannot be merged unless `verify PASS`, `review PASS`, green CI checks, and `EM APPROVE` on the current PR `HEAD` all hold.
- Reviews on self-authored PRs are posted via `gh pr comment` (never `gh pr review --approve`/`--request-changes`).
- Execution stops for the human operator on `EM ESCALATE` or unfixable environment blockers (`missing-tool:<name>`, missing auth/permissions, or branch-protection merge blocks).

## Codebase auditing (`audit`)

`/astack:audit [path] [--focus all|security|bugs|perf|deps|tests]` runs a three-step read-only audit without editing repository files or creating commits:

1. **Deterministic pre-scan (`audit-scan.sh`):** Computes scale (`S`/`M`/`L`), maps git churn hotspots, largest files, trust-boundary files, and untested directories, and runs dependency CVE tools (`npm`/`pnpm`/`cargo`/`pip-audit`/`govulncheck`/`bundle-audit`), redacted secret detection (`[REDACTED SECRET MATCH]`), and focus-filtered code sink scans.
2. **Bounded fresh-context auditors:** Dispatches 1 (`S` or single `--focus`), 2 (`M`), or 3 (`L`) auditors constrained by file budget (`S` ≤8, `M` ≤15, `L` ≤25 files) and `skills/audit/references/rubric.md`. Each finding requires a concrete reproduction or impact at a verified `file:line`.
3. **EM triage & optional handoff:** A fresh-context EM spot-checks claims against cited code lines, deduplicates, ranks confirmed findings `P0`–`P3`, writes `<git-common-dir>/astack/tmp/audit-<ts>/audit-report.md`, and groups fixes into Work Items (`A1`, `A2`, …) that you can optionally feed into `run`, open as GitHub issues (`gh issue create`), or save to `.record/`.

## Review lenses & deterministic scripts

### The 8 review lenses

`review` consolidates lenses across 1–3 fresh-context reviewers (by scale and diff size), each required to open cited lines and disprove false positives before reporting:

| Lens | Focus |
|---|---|
| `spec-auditor` | Acceptance criteria and `test`-tagged edge cases met; interfaces match `plan.md`; no out-of-scope changes |
| `bug-hunter` | Inverted/wrong conditions, off-by-one errors, null/empty/boundary bugs, invalid state ordering |
| `attacker` | Untrusted input to sinks (injection, traversal, deserialization), authn/authz gaps, secret/PII exposure, unsafe memory, risky deps |
| `performance` | Algorithmic blowups, N+1 queries, blocking I/O on async/hot paths, unbounded caches/queues |
| `reliability` | Swallowed errors, panics on recoverable paths, non-atomic writes, leaked handles/locks, races, missing timeouts/retries |
| `maintainer` | Duplicated helpers, dead code, unnecessary complexity, convention violations, comments stating what instead of why |
| `test-skeptic` | Weak/tautological assertions, mocking the system under test, non-determinism, tests beyond spec/budget |
| `consumer` | Confusing CLI/API params or defaults, unhelpful error messages, breaking changes, stale user-facing docs |

### Bundled scripts

| Script | Skill | Responsibility |
|---|---|---|
| `preflight.sh` | `run` | Verifies git/remote/clean tree/upstream sync, checks `gh auth status` and active runs, computes `NEXT_RUN` |
| `repo-scan.sh` | `plan` | Emits bounded instruction files, pruned depth-3 tree, manifests, package/CI scripts, and tool availability |
| `worktree.sh` | `implement` | Creates/cleans `astack-wt/` worktrees sequentially and symlinks read-only dependency dirs (`node_modules`, `.venv`, `venv`) |
| `run-checks.sh` | `verify` | Executes checks in parallel, retries failed `tests` once for `FLAKY`, runs rule checks (`clean-tree`, `frozen-tests`, `deps`, `hygiene`, `secrets`), emits `--tail` excerpts |
| `prepare-diff.sh` | `review` | Writes one shared diff excluding lockfiles/minified assets/sourcemaps while tracking `HAS_DEPS`, `HAS_TESTS`, `DOCS_ONLY` |
| `pr-helper.sh` | `land` | Runs PR `precheck`, safe upstream `rebase`, lockfile-free PR `diff`, and strategy-aware `merge` verification |
| `audit-scan.sh` | `audit` | Maps churn/size/boundary/untested hotspots and runs CVE, redacted secret, and code-sink scans |

## State & record layout

Committed artifacts stay minimal inside the branch under `.record/`, while per-round logs and temporary files live uncommitted inside Git's common dir:

```text
.record/0007-checkout-flow/          # Committed on run branch
  spec.md                            # EM-approved specification
  plan.md                            # EM-approved plan, interfaces, waves, coverage
  status.md                          # Synced summary of tests, commits, verify, review, EM PR review & merge

<git-common-dir>/astack/             # Uncommitted local state (worktree-safe)
  active                             # Current run metadata (run, branch, scale, pr, return_to)
  runs/NNNN.md                       # Live status, frozen test info, round logs
  drafts/                            # Draft specs prior to EM approval
  tmp/NNNN/                          # Prepared diffs, PR body, EM review notes, audit reports
  logs/NNNN/                         # Full check logs and CI failure tails
```

## Repo layout & contributing

```text
.claude-plugin/        plugin and marketplace manifests (version kept identical)
skills/<name>/         SKILL.md, references/, scripts/
shared/conventions.md  shared rules for all skills (source of truth)
scripts/               sync-shared.sh, check.sh, install.sh
```

Edit [`shared/conventions.md`](shared/conventions.md) instead of editing `skills/*/references/conventions.md` directly, then sync and validate before committing:

```bash
bash scripts/sync-shared.sh
bash scripts/check.sh
```

## License

MIT
