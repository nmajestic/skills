---
name: graph
description: Builds and queries a traversable dependency, symbol, blast-radius, and test-link graph of the codebase. Use to map architecture, trace callers, or compute impact. Don't use for bug or security auditing (use audit).
license: MIT
---

# graph
Build and traverse the repository dependency and symbol graph (`<git-common-dir>/astack/graph.json`). Read-only on repository code. Read `references/conventions.md` first (skip if loaded).

## Commands
- `graph build [--path <dir>]` — index files, imports, exports, test links, hubs, and cycles
- `graph neighbors <file> [--depth 1|2|3] [--dir in|out|both]` — traverse callers and dependencies
- `graph impact <file...>` — transitive blast radius, affected tests, and affected entrypoints
- `graph path <from> <to>` — shortest dependency path between two files
- `graph symbol <name>` — locate exported symbols and importing files
- `graph hubs [--top 15]` — rank fan-in/fan-out hubs, dependency cycles, and orphans
- `graph mermaid [<file|dir>] [--depth 2]` — emit bounded Mermaid `flowchart LR`

## Execution
1. If `astack_state` MCP tools are available, call `graph_build` or `graph_query` (`action: summary|neighbors|impact|path|symbol|hubs|mermaid`).
2. Otherwise run directly (do not read script source):
   `node <skill-dir>/scripts/code-graph.mjs <subcommand> ...`
3. Summarize the returned traversal concisely, linking cited `file:line` definitions or blast-radius files.
