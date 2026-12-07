#!/usr/bin/env bash
# Install Astack skills (and Antigravity subagents) standalone.
#
#   scripts/install.sh --tool antigravity              # ~/.gemini/config/{skills,agents}
#   scripts/install.sh --tool antigravity --project .  # ./.agents/{skills,agents}
#   scripts/install.sh --tool gemini                   # ~/.gemini/skills
#   scripts/install.sh --tool gemini --project .       # ./.gemini/skills
#   scripts/install.sh --tool claude                   # ~/.claude/skills
#   scripts/install.sh --tool opencode                 # ~/.config/opencode/skills
#   scripts/install.sh --tool claude --project .       # ./.claude/skills
#   add --force to replace skills/agents that are already installed
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
tool=""
project=""
force=0

usage() { sed -n '2,11p' "$0" | sed 's/^# \{0,1\}//'; exit 1; }

while [ $# -gt 0 ]; do
  case "$1" in
    --tool) tool="${2:-}"; shift 2 ;;
    --project) project="${2:-}"; shift 2 ;;
    --force) force=1; shift ;;
    -h|--help) usage ;;
    *) echo "Unknown option: $1"; usage ;;
  esac
done

agents_dest=""
case "$tool" in
  antigravity)
    if [ -n "$project" ]; then
      dest="$project/.agents/skills"
      agents_dest="$project/.agents/agents"
    else
      dest="$HOME/.gemini/config/skills"
      agents_dest="$HOME/.gemini/config/agents"
    fi
    ;;
  gemini)
    if [ -n "$project" ]; then dest="$project/.gemini/skills"; else dest="$HOME/.gemini/skills"; fi ;;
  claude)
    if [ -n "$project" ]; then dest="$project/.claude/skills"; else dest="$HOME/.claude/skills"; fi ;;
  opencode)
    if [ -n "$project" ]; then dest="$project/.opencode/skills"; else dest="$HOME/.config/opencode/skills"; fi ;;
  *) usage ;;
esac

mkdir -p "$dest"
[ -n "$agents_dest" ] && mkdir -p "$agents_dest"

# Refuse to overwrite anything unless --force is given.
if [ "$force" -eq 0 ]; then
  clashes=""
  for skill in "$root"/skills/*/; do
    name=$(basename "$skill")
    [ -e "$dest/$name" ] && clashes="$clashes skills/$name"
  done
  if [ -n "$agents_dest" ] && [ -d "$root/agents" ]; then
    for agent in "$root"/agents/*.md; do
      [ -f "$agent" ] || continue
      aname=$(basename "$agent")
      [ -e "$agents_dest/$aname" ] && clashes="$clashes agents/$aname"
    done
  fi
  if [ -n "$clashes" ]; then
    echo "Already installed:$clashes"
    echo "Re-run with --force to replace them."
    exit 1
  fi
fi

for skill in "$root"/skills/*/; do
  name=$(basename "$skill")
  rm -rf "${dest:?}/$name"
  cp -R "$skill" "$dest/$name"
  echo "installed $name -> $dest/$name"
done

if [ -n "$agents_dest" ] && [ -d "$root/agents" ]; then
  for agent in "$root"/agents/*.md; do
    [ -f "$agent" ] || continue
    aname=$(basename "$agent")
    cp "$agent" "$agents_dest/$aname"
    echo "installed agent $aname -> $agents_dest/$aname"
  done
fi

echo "Done. Start a run with the run skill."
