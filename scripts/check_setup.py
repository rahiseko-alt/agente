#!/usr/bin/env python3
"""Automated anti-forget setup verification for multi-AI template repositories.

Usage:
    python3 scripts/check_setup.py [--fix] [--offline] [--json] [--strict] [--repo-root <dir>]

Checks:
1. git_hooks: git core.hooksPath == .githooks (auto-fixable with --fix)
2. codex_hooks_trust: .local/hook-heartbeat.json['codex'] matches current .codex/hooks.json & guard.py SHA-256
3. github_branch_protection: GitHub main branch protection status via gh api
   - OK: protected
   - WARN: Public/Pro repo unprotected -> actionable command & Settings URL
   - INFO: Free Private repo (HTTP 403) -> covered by .githooks/pre-push + guard.py + guardrails CI
4. context_initialized: checks if CONTEXT.md still contains template placeholder
"""

from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess
import sys
from typing import Any


def find_repo_root() -> Path:
    cur = Path(__file__).resolve().parent
    for parent in (cur, *cur.parents):
        if (parent / ".git").exists():
            return parent
    return Path.cwd().resolve()


def sha256_file(path: Path) -> str:
    if not path.is_file():
        return ""
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def parse_github_owner_repo(remote_url: str) -> str | None:
    s = remote_url.strip()
    m = re.search(r"github\.com[:/](?P<slug>[A-Za-z0-9_.\-]+/[A-Za-z0-9_.\-]+?)(?:\.git)?/?$", s)
    return m.group("slug") if m else None


def get_origin_slug(repo_root: Path) -> str | None:
    try:
        r = subprocess.run(
            ["git", "remote", "get-url", "origin"],
            cwd=str(repo_root),
            capture_output=True,
            text=True,
            timeout=5,
        )
        if r.returncode != 0:
            return None
        return parse_github_owner_repo(r.stdout)
    except (OSError, subprocess.SubprocessError):
        return None


def check_git_hooks(repo_root: Path, fix: bool) -> dict[str, str]:
    if not (repo_root / ".git").exists():
        return {"id": "git_hooks", "status": "INFO", "message": "Git 管理フォルダではないため対象外です。"}
    if not (repo_root / ".githooks").is_dir():
        return {"id": "git_hooks", "status": "WARN", "message": ".githooks/ フォルダが見つかりません。python3 scripts/sync_template.py --apply で同期してください。"}

    def get_path() -> str:
        r = subprocess.run(
            ["git", "config", "--local", "--get", "core.hooksPath"],
            cwd=str(repo_root),
            capture_output=True,
            text=True,
            timeout=5,
        )
        return r.stdout.strip() if r.returncode == 0 else ""

    cur = get_path()
    if cur != ".githooks" and fix:
        subprocess.run(
            ["git", "config", "--local", "core.hooksPath", ".githooks"],
            cwd=str(repo_root),
            capture_output=True,
            text=True,
            timeout=5,
        )
        cur = get_path()
    if cur == ".githooks":
        return {"id": "git_hooks", "status": "OK", "message": "Git 保護フック（.githooks/pre-push）が有効です。"}
    return {
        "id": "git_hooks",
        "status": "WARN",
        "message": "Git 保護フック（.githooks）が未有効です。python3 scripts/check_setup.py --fix を実行してください。",
    }


def check_codex_hooks_trust(repo_root: Path) -> dict[str, str]:
    codex_cfg = repo_root / ".codex" / "hooks.json"
    guard_py = repo_root / "scripts" / "hooks" / "guard.py"
    if not codex_cfg.is_file() or not guard_py.is_file():
        return {"id": "codex_hooks_trust", "status": "INFO", "message": "Codex フック定義が見つからないため確認をスキップしました。"}

    hb_path = repo_root / ".local" / "hook-heartbeat.json"
    cur_hooks_hash = sha256_file(codex_cfg)
    cur_guard_hash = sha256_file(guard_py)

    if hb_path.is_file():
        try:
            hb = json.loads(hb_path.read_text(encoding="utf-8"))
            entry = hb.get("codex") if isinstance(hb, dict) else None
            if (
                isinstance(entry, dict)
                and entry.get("hooks_sha256") == cur_hooks_hash
                and entry.get("guard_sha256") == cur_guard_hash
            ):
                seen = entry.get("last_seen_utc", "")
                return {
                    "id": "codex_hooks_trust",
                    "status": "OK",
                    "message": f"Codex フック承認・通電済み（最終確認: {seen}）",
                }
        except (OSError, json.JSONDecodeError):
            pass

    return {
        "id": "codex_hooks_trust",
        "status": "WARN",
        "message": "OpenAI Codex のフックが未承認、または更新後に未再承認です。Codex で /hooks を開いて .codex/hooks.json を信頼承認してください。",
    }


def check_github_branch_protection(repo_root: Path, offline: bool) -> dict[str, str]:
    if offline:
        return {"id": "github_branch_protection", "status": "INFO", "message": "オフラインモードのため GitHub ブランチ保護は未確認です。"}

    slug = get_origin_slug(repo_root)
    if not slug:
        return {"id": "github_branch_protection", "status": "INFO", "message": "GitHub origin が見つからないためブランチ保護は未確認です。"}

    try:
        r = subprocess.run(
            ["gh", "api", f"repos/{slug}/branches/main/protection"],
            cwd=str(repo_root),
            capture_output=True,
            text=True,
            timeout=10,
        )
    except (OSError, subprocess.SubprocessError):
        return {"id": "github_branch_protection", "status": "INFO", "message": f"gh コマンドを実行できなかったため {slug} のブランチ保護は未確認です。"}

    combined = f"{r.stdout}\n{r.stderr}"
    if r.returncode == 0:
        return {"id": "github_branch_protection", "status": "OK", "message": f"GitHub main ブランチ保護が有効です（{slug}）。"}
    if "Upgrade to GitHub Pro" in combined or "make this repository public" in combined:
        return {
            "id": "github_branch_protection",
            "status": "INFO",
            "message": (
                f"GitHub Free の非公開リポのため Branch Protection API は非対応です（{slug}）。"
                "代替として .githooks/pre-push + guard.py + guardrails CI の3重防御で保護します"
                "（Public化・Pro移行後は python3 scripts/setup_github_protection.py で有効化可能）。"
            ),
        }
    if "Branch not protected" in combined or "404" in combined:
        return {
            "id": "github_branch_protection",
            "status": "WARN",
            "message": (
                f"GitHub main ブランチ保護が未設定です（{slug}）。"
                f"python3 scripts/setup_github_protection.py を実行するか、"
                f"https://github.com/{slug}/settings/branches で設定してください。"
            ),
        }
    return {
        "id": "github_branch_protection",
        "status": "INFO",
        "message": f"GitHub ブランチ保護を確認できませんでした（{slug}）。",
    }


def check_context_initialized(repo_root: Path) -> dict[str, str]:
    ctx = repo_root / "CONTEXT.md"
    if not ctx.is_file():
        return {"id": "context_initialized", "status": "WARN", "message": "CONTEXT.md が見つかりません。"}
    text = ctx.read_text(encoding="utf-8")
    if "<このリポジトリで解決する課題" in text:
        slug = get_origin_slug(repo_root)
        if slug and slug.lower().endswith("/template"):
            return {"id": "context_initialized", "status": "INFO", "message": "テンプレート本体リポのため CONTEXT.md はひな形のままです。"}
        return {"id": "context_initialized", "status": "WARN", "message": "CONTEXT.md にテンプレートの未記入プレースホルダーが残っています。案件内容に書き換えてください。"}
    return {"id": "context_initialized", "status": "OK", "message": "CONTEXT.md は初期化済みです。"}


def main() -> int:
    ap = argparse.ArgumentParser(description="Verify anti-forget setup status")
    ap.add_argument("--fix", action="store_true", help="Auto-fix local settings (core.hooksPath=.githooks)")
    ap.add_argument("--offline", action="store_true", help="Skip GitHub API check")
    ap.add_argument("--json", action="store_true", help="Output JSON")
    ap.add_argument("--strict", action="store_true", help="Exit 1 if any check is WARN")
    ap.add_argument("--repo-root", type=Path, default=None, help="Target repo directory")
    args = ap.parse_args()

    repo_root = (args.repo_root or find_repo_root()).resolve()
    checks = [
        check_git_hooks(repo_root, fix=args.fix),
        check_codex_hooks_trust(repo_root),
        check_github_branch_protection(repo_root, offline=args.offline),
        check_context_initialized(repo_root),
    ]
    has_warn = any(c["status"] == "WARN" for c in checks)

    if args.json:
        print(json.dumps({"ok": not has_warn, "checks": checks}, ensure_ascii=False, indent=2))
    else:
        icon = {"OK": "✅", "INFO": "ℹ️", "WARN": "⚠️"}
        for c in checks:
            print(f"{icon.get(c['status'], '•')} [{c['status']}] {c['id']}: {c['message']}")
        if has_warn:
            print("\n⚠️ セットアップ未完了の項目があります。上記メッセージに従って対応してください。")

    return 1 if (args.strict and has_warn) else 0


if __name__ == "__main__":
    sys.exit(main())
