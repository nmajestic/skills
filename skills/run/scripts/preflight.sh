#!/usr/bin/env bash
# Deterministic Astack preflight check.
# Emits compact KEY=VALUE state and PREFLIGHT PASS|FAIL.
set -uo pipefail

if ! repo_root="$(git rev-parse --show-toplevel 2>/dev/null)"; then
  echo "PREFLIGHT FAIL not-a-git-repo"
  exit 1
fi

if ! origin_url="$(git remote get-url origin 2>/dev/null)"; then
  echo "PREFLIGHT FAIL no-origin-remote"
  exit 1
fi

git_common="$(git rev-parse --git-common-dir 2>/dev/null || echo .git)"
case "$git_common" in
  /*) common_abs="$git_common" ;;
  *) common_abs="$(cd "$git_common" && pwd)" ;;
esac

default_branch="$(git symbolic-ref --short refs/remotes/origin/HEAD 2>/dev/null | sed 's|^origin/||' || true)"
if [ -z "$default_branch" ]; then
  if git rev-parse --verify main >/dev/null 2>&1 || git show-ref --verify --quiet refs/remotes/origin/main; then
    default_branch="main"
  elif git rev-parse --verify master >/dev/null 2>&1 || git show-ref --verify --quiet refs/remotes/origin/master; then
    default_branch="master"
  else
    default_branch="$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo main)"
  fi
fi

current_branch="$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo HEAD)"

dirty="$(git status --porcelain 2>/dev/null)"
clean=1
[ -n "$dirty" ] && clean=0

head_sha="$(git rev-parse HEAD 2>/dev/null || true)"
remote_sha="$(git ls-remote origin "refs/heads/$default_branch" 2>/dev/null | awk 'NR==1{print $1}' || true)"
if [ -z "$remote_sha" ]; then
  remote_sha="$(git rev-parse "origin/$default_branch" 2>/dev/null || true)"
fi
up_to_date=0
if [ -n "$head_sha" ] && [ -n "$remote_sha" ] && [ "$head_sha" = "$remote_sha" ]; then
  up_to_date=1
fi

active_file="$common_abs/astack/active"
active="none"
if [ -f "$active_file" ] && [ -s "$active_file" ]; then
  active="$(tr '\n' ' ' < "$active_file" | sed 's/  */ /g; s/^ //; s/ $//')"
fi

gh_auth="na"
case "$origin_url" in
  *github.com*|*github*)
    if command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1; then
      gh_auth="ok"
    else
      gh_auth="missing"
    fi
    ;;
esac

max_num=0
while IFS= read -r entry; do
  base="${entry##*/}"
  case "$base" in
    [0-9][0-9][0-9][0-9]*)
      num_str="$(printf '%s' "$base" | sed 's/^\([0-9][0-9][0-9][0-9]\).*/\1/')"
      num=$((10#$num_str))
      [ "$num" -gt "$max_num" ] && max_num="$num"
      ;;
  esac
done < <(git for-each-ref --format='%(refname)' 2>/dev/null | while IFS= read -r r; do git ls-tree --name-only "$r" .record/ 2>/dev/null || true; done | sort -u)
next_run="$(printf '%04d' $((max_num + 1)))"

echo "REPO_ROOT=$repo_root"
echo "ORIGIN=$origin_url"
echo "DEFAULT_BRANCH=$default_branch"
echo "CURRENT_BRANCH=$current_branch"
echo "CLEAN=$clean"
echo "UP_TO_DATE=$up_to_date"
echo "ACTIVE=$active"
echo "GH_AUTH=$gh_auth"
echo "NEXT_RUN=$next_run"

reasons=""
[ "$clean" -eq 0 ] && reasons="${reasons:+$reasons,}dirty-tree"
[ "$current_branch" != "$default_branch" ] && reasons="${reasons:+$reasons,}not-on-default-branch"
[ "$up_to_date" -eq 0 ] && reasons="${reasons:+$reasons,}not-up-to-date"
[ "$active" != "none" ] && reasons="${reasons:+$reasons,}active-run"
[ "$gh_auth" = "missing" ] && reasons="${reasons:+$reasons,}missing-tool:gh"

if [ -z "$reasons" ]; then
  echo "PREFLIGHT PASS"
else
  echo "PREFLIGHT FAIL $reasons"
fi
