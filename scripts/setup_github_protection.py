#!/usr/bin/env python3
"""Apply standard GitHub branch protection (PR required, CODEOWNERS, guardrails check).

Usage:
    python3 scripts/setup_github_protection.py [--repo owner/repo] [--branch main] [--dry-run]

Exit codes:
    0: applied successfully (or --dry-run)
    2: GitHub Free private repo (API returns HTTP 403 requiring Pro or Public)
    1: other error
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
import re
import subprocess
import sys


def get_default_slug() -> str | None:
    try:
        r = subprocess.run(
            ["git", "remote", "get-url", "origin"],
            capture_output=True,
            text=True,
            timeout=5,
        )
        if r.returncode != 0:
            return None
        m = re.search(r"github\.com[:/](?P<slug>[A-Za-z0-9_.\-]+/[A-Za-z0-9_.\-]+?)(?:\.git)?/?$", r.stdout.strip())
        return m.group("slug") if m else None
    except (OSError, subprocess.SubprocessError):
        return None


def build_protection_payload() -> dict:
    return {
        "required_status_checks": {
            "strict": True,
            "contexts": ["guardrails"],
        },
        "enforce_admins": False,
        "required_pull_request_reviews": {
            "dismiss_stale_reviews": True,
            "require_code_owner_reviews": True,
            "required_approving_review_count": 1,
        },
        "restrictions": None,
        "allow_force_pushes": False,
        "allow_deletions": False,
    }


def main() -> int:
    ap = argparse.ArgumentParser(description="Configure GitHub branch protection in one command")
    ap.add_argument("--repo", default=None, help="owner/repo (default: git origin)")
    ap.add_argument("--branch", default="main", help="Target branch (default: main)")
    ap.add_argument("--dry-run", action="store_true", help="Print payload JSON without calling GitHub API")
    args = ap.parse_args()

    payload = build_protection_payload()
    slug = args.repo or get_default_slug()

    if args.dry_run:
        print(json.dumps({"repo": slug or "<origin>", "branch": args.branch, "payload": payload}, ensure_ascii=False, indent=2))
        return 0

    if not slug:
        sys.stderr.write("NG: リポジトリ名を特定できません。--repo owner/repo を指定してください。\n")
        return 1

    r = subprocess.run(
        ["gh", "api", "-X", "PUT", f"repos/{slug}/branches/{args.branch}/protection", "--input", "-"],
        input=json.dumps(payload),
        capture_output=True,
        text=True,
        timeout=15,
    )
    if r.returncode == 0:
        print(f"OK: {slug} ({args.branch}) に Branch Protection（PR必須・CODEOWNERS・guardrails必須チェック）を設定しました。")
        return 0

    combined = f"{r.stdout}\n{r.stderr}"
    if "Upgrade to GitHub Pro" in combined or "make this repository public" in combined:
        print(
            f"INFO: {slug} は GitHub Free の非公開リポのため、Branch Protection API は非対応です（HTTP 403）。\n"
            "  → 代替として .githooks/pre-push + scripts/hooks/guard.py + guardrails CI の3重防御が有効です。\n"
            "  → Public 化または GitHub Pro 移行後にこのコマンドを再実行すると有効化できます。"
        )
        return 2

    sys.stderr.write(f"NG: Branch Protection 設定に失敗しました（{slug}）:\n{combined.strip()}\n")
    return 1


if __name__ == "__main__":
    sys.exit(main())
