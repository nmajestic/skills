---
trigger: model_decision
description: Implementing, reviewing, or auditing code that handles auth, user input, shell commands, SQL, secrets, or dependencies
---
- Validate untrusted input at system boundaries, parameterize SQL queries, and avoid shell interpolation or unsafe deserialization.
- Never read or log `.env`, private keys, or credential stores, and record every added dependency in `plan.md` `Risks`.
