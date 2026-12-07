---
name: audit
description: On-demand Astack codebase audit. Runs a deterministic hotspot and static pre-scan, dispatches 1–3 bounded fresh-context auditors across security, bugs, reliability, perf, deps, and test gaps, and uses an Engineering Manager to verify, rank, and group findings into actionable work items. Read-only by default; optionally feeds work items into run or GitHub issues.
license: MIT
---

# audit
Codebase or module audit. **Read-only by default** (modifies zero repo files or commits unless user selects a handoff). Read `references/conventions.md` first (skip if loaded). Load `references/rubric.md` ONLY inside auditor and EM prompts.

## Usage
`audit [path] [--focus all|security|bugs|perf|deps|tests]`

## Steps
1. **Pre-scan once:** run `bash <skill-dir>/scripts/audit-scan.sh [--path <p>] [--focus <f>]`. Capture `AUDIT_DIR`, `SCALE`, and Triage Map.
2. **Dispatch bounded fresh-context auditors** in 1 message (pass ONLY `references/rubric.md`, Triage Map, assigned focus/lenses, file budget, and output path `$AUDIT_DIR/auditor-<k>.md`; use primary reasoning model; return receipt ONLY):
   - `S` (≤15 code files) or single `--focus`: **1** auditor (budget ≤8 files).
   - `M` (16–60 code files, `all`): **2** parallel auditors (`security+reliability+deps` & `bugs+perf+tests`, budget ≤15 files total).
   - `L` (>60 code files, `all`): **3** parallel auditors (`security+deps`, `bugs+reliability`, `perf+tests`, budget ≤25 files total).
3. **EM Triage Gate (1 fresh-context subagent):** spawn fresh-context **Engineering Manager** with `references/rubric.md` (EM Triage Contract), Triage Map, and `$AUDIT_DIR/auditor-*.md`. EM disproves dubious claims against cited `file:line`, deduplicates, ranks `P0`–`P3`, groups into spec-ready Work Items (`A1..Am`), writes `$AUDIT_DIR/audit-report.md`, and returns receipt ONLY.
4. **Report & optional handoff:** print concise summary (counts by severity, top confirmed findings, Work Items `A1..Am`, and report path). Offer explicit next steps without modifying files:
   - Run `run` (`/astack:run`) on selected Work Item(s) (e.g. `A1`) to fix, test, PR, EM-review, and merge.
   - Create GitHub issue(s) (`gh issue create`) for selected Work Item(s).
   - Save report under `.record/` only if explicitly requested.

## Receipt
`audit DONE P0=<n> P1=<n> P2=<n> P3=<n> ITEMS=<m> <report-path>` · `audit CLEAR <report-path>`
