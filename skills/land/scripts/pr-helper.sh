#!/usr/bin/env bash
# Deterministic PR lifecycle helper for Astack land stage.
# Subcommands: precheck, rebase, diff, merge
set -uo pipefail

sub="${1:-}"
[ -n "$sub" ] || { echo "ERROR usage: pr-helper.sh <precheck|rebase|diff|merge> ..." >&2; exit 2; }
shift

detect_default_branch() {
  local def
  def="$(git symbolic-ref --short refs/remotes/origin/HEAD 2>/dev/null | sed 's|^origin/||' || true)"
  if [ -z "$def" ]; then
    if git show-ref --verify --quiet refs/remotes/origin/main || git rev-parse --verify main >/dev/null 2>&1; then
      def="main"
    elif git show-ref --verify --quiet refs/remotes/origin/master || git rev-parse --verify master >/dev/null 2>&1; then
      def="master"
    else
      def="main"
    fi
  fi
  printf '%s' "$def"
}

case "$sub" in
  precheck)
    run_id=""
    reviewed_sha=""
    while [ $# -gt 0 ]; do
      case "$1" in
        --run) run_id="${2:-}"; shift 2 ;;
        --reviewed-sha) reviewed_sha="${2:-}"; shift 2 ;;
        *) echo "ERROR unknown flag: $1" >&2; exit 2 ;;
      esac
    done
    [ -n "$run_id" ] || { echo "ERROR --run is required" >&2; exit 2; }

    default_branch="$(detect_default_branch)"
    current_branch="$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo HEAD)"
    head_sha="$(git rev-parse --short HEAD 2>/dev/null || echo none)"

    dirty="$(git status --porcelain 2>/dev/null)"
    clean=1; [ -n "$dirty" ] && clean=0

    code_clean=1
    if [ -n "$reviewed_sha" ]; then
      code_diff="$(git diff --name-only "$reviewed_sha" HEAD -- . ':!.record' 2>/dev/null || echo "DIFF_ERR")"
      [ -n "$code_diff" ] && code_clean=0
    fi

    gh_auth="missing"
    pr_number="none"
    pr_url="none"
    if command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1; then
      gh_auth="ok"
      if pr_json="$(gh pr view --json number,url 2>/dev/null)"; then
        if command -v python3 >/dev/null 2>&1; then
          pr_number="$(printf '%s' "$pr_json" | python3 -c 'import sys,json;d=json.load(sys.stdin);print(d.get("number","none"))' 2>/dev/null || echo none)"
          pr_url="$(printf '%s' "$pr_json" | python3 -c 'import sys,json;d=json.load(sys.stdin);print(d.get("url","none"))' 2>/dev/null || echo none)"
        else
          pr_number="$(printf '%s' "$pr_json" | sed -n 's/.*"number":\([0-9]*\).*/\1/p' | head -n1)"
          pr_url="$(printf '%s' "$pr_json" | sed -n 's/.*"url":"\([^"]*\)".*/\1/p' | head -n1)"
          [ -z "$pr_number" ] && pr_number="none"
          [ -z "$pr_url" ] && pr_url="none"
        fi
      fi
    fi

    echo "DEFAULT_BRANCH=$default_branch"
    echo "CURRENT_BRANCH=$current_branch"
    echo "HEAD_SHA=$head_sha"
    echo "CLEAN=$clean"
    echo "CODE_CLEAN=$code_clean"
    echo "GH_AUTH=$gh_auth"
    echo "PR_NUMBER=$pr_number"
    echo "PR_URL=$pr_url"
    ;;

  rebase)
    default_branch="$(detect_default_branch)"
    if ! git fetch origin "$default_branch" >/dev/null 2>&1; then
      git fetch origin >/dev/null 2>&1 || { echo "REBASE FAIL fetch-error"; exit 1; }
    fi
    behind="$(git rev-list --count "HEAD..origin/$default_branch" 2>/dev/null || echo 0)"
    if [ "$behind" -eq 0 ]; then
      echo "REBASE UP_TO_DATE"
      exit 0
    fi
    if git rebase "origin/$default_branch" >/dev/null 2>&1; then
      new_sha="$(git rev-parse --short HEAD)"
      echo "REBASE REBASED $new_sha"
    else
      git rebase --abort >/dev/null 2>&1 || true
      echo "REBASE CONFLICT"
    fi
    ;;

  diff)
    run_id=""
    round="1"
    while [ $# -gt 0 ]; do
      case "$1" in
        --run) run_id="${2:-}"; shift 2 ;;
        --round) round="${2:-1}"; shift 2 ;;
        *) echo "ERROR unknown flag: $1" >&2; exit 2 ;;
      esac
    done
    [ -n "$run_id" ] || { echo "ERROR --run is required" >&2; exit 2; }

    default_branch="$(detect_default_branch)"
    git_common="$(git rev-parse --git-common-dir 2>/dev/null || echo .git)"
    tmp_dir="$git_common/astack/tmp/$run_id"
    mkdir -p "$tmp_dir"

    base_ref="origin/$default_branch"
    git rev-parse --verify "$base_ref" >/dev/null 2>&1 || base_ref="$default_branch"
    diff_path="$tmp_dir/em-pr-r${round}.diff"

    git diff "${base_ref}..HEAD" -- . \
      ':!.record' \
      ':(exclude,glob)**/package-lock.json' \
      ':(exclude,glob)**/pnpm-lock.yaml' \
      ':(exclude,glob)**/yarn.lock' \
      ':(exclude,glob)**/Cargo.lock' \
      ':(exclude,glob)**/poetry.lock' \
      ':(exclude,glob)**/uv.lock' \
      ':(exclude,glob)**/go.sum' \
      ':(exclude,glob)**/Gemfile.lock' \
      ':(exclude,glob)**/*.min.js' \
      ':(exclude,glob)**/*.min.css' \
      ':(exclude,glob)**/*.map' > "$diff_path"
    diff_lines="$(wc -l < "$diff_path" | tr -d ' ')"
    head_sha="$(git rev-parse --short HEAD)"

    echo "DIFF_FILE=$diff_path"
    echo "DIFF_LINES=$diff_lines"
    echo "HEAD_SHA=$head_sha"
    git diff --stat "${base_ref}..HEAD" -- . ':!.record'
    ;;

  merge)
    pr_num="${1:-}"
    [ -n "$pr_num" ] || { echo "ERROR usage: pr-helper.sh merge <pr-number>" >&2; exit 2; }

    merge_flag="--squash"
    if repo_json="$(gh repo view --json squashMergeAllowed,mergeCommitAllowed,rebaseMergeAllowed 2>/dev/null)"; then
      if command -v python3 >/dev/null 2>&1; then
        merge_flag="$(printf '%s' "$repo_json" | python3 -c '
import sys, json
d = json.load(sys.stdin)
if d.get("squashMergeAllowed"): print("--squash")
elif d.get("mergeCommitAllowed"): print("--merge")
elif d.get("rebaseMergeAllowed"): print("--rebase")
else: print("--squash")
' 2>/dev/null || echo "--squash")"
      fi
    fi

    if ! merge_out="$(gh pr merge "$pr_num" "$merge_flag" --delete-branch 2>&1)"; then
      compact_err="$(printf '%s' "$merge_out" | tr '\t\r\n' '   ' | sed 's/  */ /g; s/^ //; s/ $//' | cut -c1-160)"
      echo "MERGE FAIL ${compact_err:-gh pr merge failed}"
      exit 1
    fi

    view_json="$(gh pr view "$pr_num" --json state,mergeCommit 2>/dev/null || true)"
    pr_state=""
    merge_sha=""
    if [ -n "$view_json" ] && command -v python3 >/dev/null 2>&1; then
      pr_state="$(printf '%s' "$view_json" | python3 -c 'import sys,json;d=json.load(sys.stdin);print(d.get("state",""))' 2>/dev/null || true)"
      merge_sha="$(printf '%s' "$view_json" | python3 -c 'import sys,json;d=json.load(sys.stdin);mc=d.get("mergeCommit") or {};print((mc.get("oid") or "")[:7])' 2>/dev/null || true)"
    else
      printf '%s' "$view_json" | grep -q '"MERGED"' && pr_state="MERGED"
      merge_sha="$(printf '%s' "$view_json" | sed -n 's/.*"oid":"\([^"]*\)".*/\1/p' | head -n1 | cut -c1-7)"
    fi

    if [ "$pr_state" != "MERGED" ]; then
      echo "MERGE FAIL state=${pr_state:-unknown}"
      exit 1
    fi

    default_branch="$(detect_default_branch)"
    git checkout "$default_branch" >/dev/null 2>&1 || true
    git pull --ff-only origin "$default_branch" >/dev/null 2>&1 || true
    echo "MERGE PASS ${merge_sha:-merged}"
    ;;

  *)
    echo "ERROR unknown subcommand: $sub" >&2
    exit 2
    ;;
esac
