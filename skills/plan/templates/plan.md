# Plan: <title>

- **Run:** NNNN-<slug>
- **Spec:** spec.md (approved)
- **Scale:** S | M | L
- **Revision:** 1
- **Status:** draft

## Context
- **Key files:** <path — role>
- **Conventions:** <naming, errors, logging, test layout>
- **Reuse:** <existing helpers to reuse>
- **Landmines:** <coupling, traps, pre-existing issues>

## Commands
| Check | Command | Notes |
|---|---|---|
| test | `<cmd>` | |
| lint | `<cmd>` | warnings as errors |
| format | `<cmd>` | check mode only |
| type-check | `<cmd>` | or `N/A: <reason>` |
| build | `<cmd>` | |
| audit | `<cmd>` | note pre-existing advisories if any |
| ci | `<workflow paths>` | parity reference |

## Approach
<Chosen design in 2–4 sentences.>

### Decisions
| Fork | Chosen | Rejected | Why (user decision) |
|---|---|---|---|

## Interfaces
```
<exact new/changed signatures, types, schemas, routes, config keys, errors>
```

## Tasks

### T1: <title>
- **Commit:** `<type>(<scope>): <summary> [T1]`
- **Files:** `CREATE path/a`, `MODIFY path/b`
- **Depends on:** —
- **Serves:** AC-1, E-1
- **Change:** <exact change, zero open decisions>
- **Done check:** <concrete check>

## Waves
| Wave | Tasks |
|---|---|
| 1 | T1 |

## Coverage
| AC / Edge | Tasks | Dedicated test file |
|---|---|---|
| AC-1 | T1 | `<path>` |

## Risks
- <Breaking changes, migrations, new dependencies, or "None".>

## Changelog
- r1: initial plan
