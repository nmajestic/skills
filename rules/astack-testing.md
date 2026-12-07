---
trigger: model_decision
description: Writing, modifying, or debugging tests during an Astack run
---
- Keep `new tests <= count(ACs) + count(test edge cases)` unless EM approves an overrun.
- Assert observable behavior through public interfaces; fake only external boundaries (network, clock, third-party services); keep tests deterministic inside dedicated test files.
