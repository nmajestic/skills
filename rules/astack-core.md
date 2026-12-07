---
trigger: always_on
---
- Never self-approve an Astack gate (`spec`, `plan`, design fork, frozen-test edit, review `ATTENTION`, or PR review); delegate to `engineering-manager`.
- During an active Astack run, never commit directly to the default branch (`main`/`master`) and never edit frozen test files unless approved by EM in `ApprovedTestChanges`.
- Run bundled skill scripts directly (or with `--help`) instead of reading their source into context.
- Post PR review verdicts on self-authored PRs using `gh pr comment` (never `gh pr review --approve` or `--request-changes`).
