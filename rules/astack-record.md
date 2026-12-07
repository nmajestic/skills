---
trigger: glob
globs: "**/.record/**/*.md"
---
- `.record/NNNN-<slug>/` stores only `spec.md`, `plan.md`, and `status.md`. Never write secrets, tokens, credentials, or PII into `.record/`.
- `spec.md` defines concrete Given/When/Then acceptance criteria with zero implementation details; `plan.md` assigns disjoint file ownership within every wave and maps tests to dedicated test files.
