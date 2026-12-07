---
name: doctor
description: Checks repository readiness for autonomous Astack runs (git state, GitHub CLI auth, Node.js, language toolchains, CI workflows, instructions, and cached graph). Use before starting a run or diagnosing setup issues. Don't use to run a delivery pipeline (use run).
license: MIT
---

# doctor
Read-only environment and repository readiness check. Read `references/conventions.md` first (skip if loaded).

## Steps
1. Run directly (do not read script source): `bash <skill-dir>/scripts/doctor-check.sh`
2. If `astack_state` MCP tools are available, optionally call `get_run_state` to confirm MCP server connectivity.
3. Report each `FAIL` or `WARN` concisely with the exact command or action to resolve it, ending with the `DOCTOR READY | NEEDS_ATTENTION | BLOCKED` summary.
