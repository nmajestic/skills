---
name: audit
description: Performs a read-only codebase or module audit (pre-scan, 1–3 bounded auditors, EM triage) producing ranked findings and work items. Use to audit existing code. Don't use for branch diff review (use review).
license: MIT
---

# audit
Codebase or module audit. **Read-only by default** (modifies zero repo files or commits unless user selects a handoff). Read `references/conventions.md` first (skip if loaded). Load `references/rubric.md` ONLY inside auditor and EM prompts.

## Usage
`audit [path] [--focus all|security|bugs|perf|deps|tests]`

## Steps
1. **Pre-scan once:** run `bash <skill-dir>/scripts/audit-scan.sh [--path <p>] [--focus <f>]` (if `graph_query` is available, also inspect `hubs` / cycles). Capture `AUDIT_DIR`, `SCALE`, and Triage Map.
2. **Dispatch bounded read-only auditors** (`code-reviewer`, `pro`) in 1 message (pass ONLY `references/rubric.md`, Triage Map, assigned focus/lenses, and file budget):
   - `S` (≤15 code files) or single `--focus`: **1** auditor (budget ≤8 files).
   - `M` (16–60 code files, `all`): **2** parallel auditors (`security+reliability+deps` & `bugs+perf+tests`, budget ≤15 files total).
   - `L` (>60 code files, `all`): **3** parallel auditors (`security+deps`, `bugs+reliability`, `perf+tests`, budget ≤25 files total).
   Each returns its compact findings table + receipt directly; caller saves each to `$AUDIT_DIR/auditor-<k>.md`.
3. **EM Triage Gate (`engineering-manager`, `pro`):** spawn fresh-context EM with `references/rubric.md` (EM Triage Contract), Triage Map, and `$AUDIT_DIR/auditor-*.md`. EM disproves weak claims against cited `file:line`, deduplicates, ranks `P0`–`P3`, groups into spec-ready Work Items (`A1..Am`), and returns the report + receipt directly; caller writes `$AUDIT_DIR/audit-report.md`.
4. **Report & optional handoff:** print concise summary (counts by severity, top confirmed findings, Work Items `A1..Am`, and report path). Offer explicit next steps without modifying files:
   - Run `/run` on selected Work Item(s) (e.g. `A1`) to fix, test, PR, EM-review, and merge.
   - Create GitHub issue(s) (`gh issue create`) for selected Work Item(s).
   - Save report under `.record/` only if explicitly requested.

## Receipt
`audit DONE P0=<n> P1=<n> P2=<n> P3=<n> ITEMS=<m> <report-path>` · `audit CLEAR <report-path>`
