# Astack

**Autonomous Stack** — a Google Antigravity plugin for spec-driven software delivery, codebase analysis, and repository readiness checks.

Astack bundles all five Antigravity plugin primitives—**11 skills**, **5 custom agents**, **4 scoped rules**, **lifecycle hooks**, and a **local state & code-graph MCP server** with an interactive **MCP App Board**—with zero external runtime dependencies.

## Quickstart

**Prerequisites:** `git`, Node.js 18+ (for MCP server, hooks, and `/graph`), and `gh` authenticated for `/land` and GitHub issue creation.

### Install as an Antigravity plugin (recommended)

Installs all 11 skills, 5 custom agents, 4 modular rules, lifecycle hooks (`hooks.json`), and the `astack_state` MCP server (`mcp_config.json`):

```bash
agy plugin install https://github.com/nmajestic/skills
```

Or select the bundled primary orchestrator directly:

```bash
agy --agent astack-lead
```

### Install skills, agents, and rules standalone

```bash
git clone https://github.com/nmajestic/skills
cd skills

scripts/install.sh                  # ~/.gemini/config/{skills,agents,rules}
scripts/install.sh --project ~/app    # ~/app/.agents/{skills,agents,rules} (also loads in Remote Agents)
```

*(Note: standalone installs copy skills, agents, and rules; use `agy plugin install` to also enable `hooks.json` and `mcp_config.json`.)*

### Core commands

- Check workspace readiness: `/doctor`
- Index and traverse dependencies: `/graph build` · `/graph impact src/auth.ts` · `/graph hubs`
- Run a read-only codebase audit: `/audit [path] [--focus all|security|bugs|perf|deps|tests]`
- Deliver a change end-to-end: `/run add a --json flag to the export command`
- Manage an active run: `run resume` · `run status` · `run cancel`
- Open the live UI board in the Antigravity App: call `open_board` (or launch **Astack Board** from the Plugins menu)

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

### Skills (11)

| Skill | Role / Stage | Purpose |
|---|---|---|
| `run` | Orchestrator | Runs preflight checks, initializes `<git-common-dir>/astack/`, drives stages 1–7, and routes EM/CI/review failures until merged. |
| `spec` | Stage 1 | Turns an idea or issue into Given/When/Then acceptance criteria (`AC-*`), edge cases (`test` vs `no test`), and Run Scale in `.record/NNNN-<slug>/spec.md`. |
| `plan` | Stage 2 | Scans repo layout and tools via `repo-scan.sh`, frames design forks, defines interfaces, and assigns disjoint wave tasks in `.record/NNNN-<slug>/plan.md`. |
| `write-tests` | Stage 3 | Writes failing tests straight from `spec.md` (firewalled from `plan.md` implementation tasks) into dedicated test files and commits them frozen. |
| `implement` | Stage 4 | Executes waves (directly on branch for 1-task waves; sequential worktrees for parallel waves) and applies fixes from `verify`, `review`, CI, or EM PR review. |
| `verify` | Stage 5 | Runs tests (with flaky retry), lint (warnings fail), format check, type-check, build, audit, and rule checks in parallel via `run-checks.sh`. |
| `review` | Stage 6 | Prepares a lockfile-stripped diff via `prepare-diff.sh` and runs 1–3 fresh-context reviewers across 8 lenses with self-verification. |
| `land` | Stage 7 | Rebases, syncs `status.md`, pushes, opens/updates the PR, watches CI, runs an independent EM PR review, and merges once green and approved. |
| `audit` | Standalone | Scans a codebase or subdirectory with `audit-scan.sh`, dispatches 1–3 bounded auditors, and runs EM triage into ranked findings and work items. |
| `graph` | Standalone | Builds and queries a multi-language file, import, symbol, test-link, and blast-radius graph (`code-graph.mjs`). |
| `doctor` | Standalone | Verifies git state, `gh auth`, Node.js 18+, language toolchains, CI workflows, instructions, and cached graph readiness (`doctor-check.sh`). |

### Run scale

| Scale | Scope criteria | Exploration / Workers / Review |
|---|---|---|
| `S` | ≤2 code files and ≤3 ACs (or docs-only) | 0 explorers; direct branch commits; 1 consolidated reviewer |
| `M` | 3–6 code files or 4–6 ACs | 0–1 `research` (`flash`) explorer; worktrees for ≥2-task waves; 2 reviewers |
| `L` | 7+ code files or 7+ ACs | Max 2 `research` (`flash`) explorers; max 4 parallel worktrees (8 if >4 modules); 3 reviewers |

## Antigravity plugin architecture

### Custom agents (`agents/`)

| Agent | Role | Model | Tools / Isolation |
|---|---|---|---|
| `astack-lead` | Primary orchestrator (`mainAgent: true`) | `inherit` | Sandbox, inherits workspace MCP & customizations |
| `engineering-manager` | Approval gates, PR review, audit triage | `pro` | Read-only (`read_file`, `send_message`), `inheritMcp: false`, `inheritCustomizations: false` |
| `code-reviewer` | 8-lens diff review & codebase audits | `pro` | Read-only (`read_file`, `send_message`), `inheritMcp: false`, `inheritCustomizations: false` |
| `test-writer` | Spec-firewalled failing test author | `inherit` | File/shell/message sandbox, `inheritMcp: false`, `inheritCustomizations: false` |
| `worker` | Scoped build/fix/redo/rebase worker | `inherit` | File/shell/message sandbox, `inheritMcp: false`, `inheritCustomizations: false` |

Built-in `research` (`flash`) handles optional `M`/`L` exploration.

### Modular rules (`rules/`)

| Rule file | Trigger | Scope |
|---|---|---|
| `astack-core.md` | `always_on` | Delegate EM gates, block default-branch commits on active runs, black-box scripts, `gh pr comment` |
| `astack-record.md` | `glob` (`**/.record/**/*.md`) | `.record/NNNN-<slug>/` layout (`spec.md`, `plan.md`, `status.md`), no secrets/PII, disjoint wave ownership |
| `astack-testing.md` | `model_decision` | Minimal test budget, public interfaces, external-boundary fakes only, dedicated test files |
| `astack-security.md` | `model_decision` | Input validation, parameterized queries, no secret reads/logs, new deps tracked in `Risks` |

### Lifecycle hooks (`hooks.json` -> `scripts/astack-hooks.mjs`)

| Event | Matcher | Guardrail |
|---|---|---|
| `SessionStart` | — | Injects a 1-line `systemMessage` reminder only when `<git-common-dir>/astack/active` exists |
| `PreToolUse` | `read_file` | Denies reading `.env` (allows `.env.example`/`.sample`/`.template`), private keys (`id_rsa`, `*.pem`, `*.key`), `.git-credentials`, `.netrc` |
| `PreToolUse` | `edit_file\|write_file` | Denies modifying secret files and unapproved `FrozenFiles` during an active run |
| `PreToolUse` | `run_command` | Denies force-pushes to `main`/`master` (allows `--force-with-lease` on feature branches), `git clean -f`, `gh pr review --approve/--request-changes`, and `git commit` on `main`/`master` during an active run |
| `Stop` | — | Prompts cleanup if an active run still has leftover `astack-wt/` worktrees (guarded by `continuationActive`) |

### Local state MCP server & interactive Board (`mcp_config.json` -> `scripts/astack-mcp.mjs`)

The `state` stdio MCP server exposes 8 tools (namespaced as `astack_state_*` in Antigravity) and 2 resources with zero npm dependencies:

- **Tools:** `open_board`, `get_run_state`, `init_run`, `log_run_event`, `check_frozen_tests`, `list_runs`, `graph_build`, `graph_query`.
- **Resources:** `astack://dashboard` (`text/markdown`) and `ui://astack/board.html` (`text/html;profile=mcp-app`).
- **Interactive Board (`assets/board.html`):** Renders via `aux_pane` or `global` entrypoints in the Antigravity App with two tabs (**Pipeline & Runs** and **Code Graph**); Antigravity CLI receives plain text and structured JSON automatically. Cross-repo run telemetry is appended to `${PLUGIN_DATA}/history.jsonl`.

## Codebase graph (`/graph`)

`skills/graph/scripts/code-graph.mjs` indexes JS/TS, Python, Go, Rust, Shell, Ruby, Java, and C/C++ files into `<git-common-dir>/astack/graph.json`:

```bash
node skills/graph/scripts/code-graph.mjs build
node skills/graph/scripts/code-graph.mjs impact src/auth.ts
node skills/graph/scripts/code-graph.mjs neighbors src/auth.ts --depth 2 --dir both
node skills/graph/scripts/code-graph.mjs path src/index.ts src/db.ts
node skills/graph/scripts/code-graph.mjs symbol verifyToken
node skills/graph/scripts/code-graph.mjs hubs
node skills/graph/scripts/code-graph.mjs mermaid src/auth.ts
```

## Engineering Manager gates & safety boundaries

| Gate | What `engineering-manager` (`pro`) reviews | Outcomes |
|---|---|---|
| `spec` approval | Draft `spec.md` and open questions | `EM APPROVE` (with answers) or `EM REJECT` (revise up to 3 rounds) |
| `plan` & forks | `plan.md`, trade-off table for design forks, or plan revisions (`rN`) | `EM APPROVE` (with chosen fork options) or `EM REJECT` |
| Frozen tests | `write-tests` budget overruns or `implement` `needs-test-change` requests | `EM APPROVE` (logged in `ApprovedTestChanges`) or `EM REJECT` |
| Review `ATTENTION` | Reviewer questions on EM-approved spec/plan decisions | `EM APPROVE` (route fix/update) or `EM REJECT` |
| PR review (`land`) | Live PR URL, `spec.md`, `plan.md`, verify + CI status, and diff | `EM APPROVE` -> merge; `EM REJECT` -> post PR comment and loop to `implement` -> `verify` -> `land` |
| Loop safeguard | 3 consecutive `verify`, `review`, CI, or EM failures, or worker `stuck` | One EM directive (`re-plan`, `fix`, or `EM ESCALATE`) |

A PR cannot merge unless `verify PASS`, `review PASS`, green CI checks, and `EM APPROVE` on the current PR `HEAD` all hold. Execution stops for the user only on `EM ESCALATE` or environment blockers (`missing-tool:<name>`, missing auth, branch-protection merge block).

## State & repo layout

```text
.record/0007-checkout-flow/          # Committed on run branch
  spec.md                            # EM-approved specification
  plan.md                            # EM-approved plan, interfaces, waves, coverage
  status.md                          # Synced summary of tests, commits, verify, review, EM PR review & merge

<git-common-dir>/astack/             # Uncommitted local state (worktree-safe)
  active                             # Current run metadata (run, branch, scale, pr, return_to)
  runs/NNNN.md                       # Live status, frozen test info, round logs
  graph.json                         # Cached codebase dependency & symbol graph
  drafts/ | tmp/NNNN/ | logs/NNNN/   # Draft specs, prepared diffs, check logs, audit reports
```

```text
plugin.json            Antigravity plugin manifest (version 0.4.0)
hooks.json             Lifecycle hook bindings (scripts/astack-hooks.mjs)
mcp_config.json        Local stdio MCP server config (scripts/astack-mcp.mjs)
agents/                Custom Antigravity agents (5 definitions)
rules/                 Scoped Antigravity rules (4 files)
assets/                logo.svg and single-file MCP App Board UI (board.html)
skills/<name>/         11 skills (SKILL.md, references/, scripts/)
shared/conventions.md  Shared skill rules (source of truth)
scripts/               astack-hooks.mjs, astack-mcp.mjs, test-plugin.mjs, sync-shared.sh, check.sh, install.sh
```

Edit [`shared/conventions.md`](shared/conventions.md) instead of editing `skills/*/references/conventions.md` directly, then run validation (which checks manifests, skills, agents, rules, hooks, MCP config, syntax, and executes `scripts/test-plugin.mjs`):

```bash
bash scripts/sync-shared.sh
bash scripts/check.sh
```

## License

MIT
