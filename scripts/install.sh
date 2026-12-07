#!/usr/bin/env bash
# Install Astack skills, subagents, and rules for Google Antigravity.
#
#   scripts/install.sh                  # ~/.gemini/config/{skills,agents,rules}
#   scripts/install.sh --project .      # ./.agents/{skills,agents,rules}
#   add --force to replace files that are already installed
#
# For full plugin install including lifecycle hooks and MCP server, run:
#   agy plugin install https://github.com/nmajestic/skills
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
project=""
force=0

usage() { sed -n '2,9p' "$0" | sed 's/^# \{0,1\}//'; exit 1; }

while [ $# -gt 0 ]; do
  case "$1" in
    --project) project="${2:-}"; shift 2 ;;
    --force) force=1; shift ;;
    -h|--help) usage ;;
    *) echo "Unknown option: $1"; usage ;;
  esac
done

if [ -n "$project" ]; then
  base_dest="$project/.agents"
else
  base_dest="$HOME/.gemini/config"
fi

skills_dest="$base_dest/skills"
agents_dest="$base_dest/agents"
rules_dest="$base_dest/rules"

mkdir -p "$skills_dest" "$agents_dest" "$rules_dest"

if [ "$force" -eq 0 ]; then
  clashes=""
  for skill in "$root"/skills/*/; do
    name=$(basename "$skill")
    [ -e "$skills_dest/$name" ] && clashes="$clashes skills/$name"
  done
  for agent in "$root"/agents/*.md; do
    [ -f "$agent" ] || continue
    aname=$(basename "$agent")
    [ -e "$agents_dest/$aname" ] && clashes="$clashes agents/$aname"
  done
  for rule in "$root"/rules/astack-*.md; do
    [ -f "$rule" ] || continue
    rname=$(basename "$rule")
    [ -e "$rules_dest/$rname" ] && clashes="$clashes rules/$rname"
  done
  if [ -n "$clashes" ]; then
    echo "Already installed:$clashes"
    echo "Re-run with --force to replace them."
    exit 1
  fi
fi

for skill in "$root"/skills/*/; do
  name=$(basename "$skill")
  rm -rf "${skills_dest:?}/$name"
  cp -R "$skill" "$skills_dest/$name"
  echo "installed skill $name -> $skills_dest/$name"
done

for agent in "$root"/agents/*.md; do
  [ -f "$agent" ] || continue
  aname=$(basename "$agent")
  cp "$agent" "$agents_dest/$aname"
  echo "installed agent $aname -> $agents_dest/$aname"
done

for rule in "$root"/rules/astack-*.md; do
  [ -f "$rule" ] || continue
  rname=$(basename "$rule")
  cp "$rule" "$rules_dest/$rname"
  echo "installed rule $rname -> $rules_dest/$rname"
done

echo "Done. Note: use 'agy plugin install https://github.com/nmajestic/skills' to also activate hooks.json and mcp_config.json."
