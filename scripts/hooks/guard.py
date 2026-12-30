#!/usr/bin/env python3
"""Unified 3-agent lifecycle hook guard (Antigravity / Claude Code / OpenAI Codex).

Usage:
    python3 scripts/hooks/guard.py --agent <antigravity|claude|codex> [--event <pre_tool_use|session_start>]

Single source of truth for:
1. SessionStart reminder injection (AGENTS.md / handover.md / s / dev-flow).
2. Global skill modification protection (Antigravity save_skill/update_skill/delete_skill -> force_ask).
3. Protected rule/hook/gate/CI file tamper protection (blocks AI writes, allows reads & execution).
4. Dangerous shell command blocking (force push, direct push to main/master, --no-verify, reset --hard, destructive rm -rf).
5. Secret leakage blocking on file write/edit contents using docs/security/shared-config.json.

Exit contract:
- Antigravity PreToolUse: ALWAYS exit 0 with JSON {"decision": "deny"|"force_ask", "reason": "..."} or {} (non-zero fails open!).
- Claude Code / Codex PreToolUse: exit 2 with stderr message to block, exit 0 (no stdout) to allow.
"""

from __future__ import annotations

import argparse
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import shlex
import subprocess
import sys
from typing import Any

REMINDER_TEXT = (
    "AGENTS.md と docs/agents/handover.md を確認し、"
    "最初の応答でセッション開始の儀式（skills/s/SKILL.md）を実施してください。"
    "あわせて python3 scripts/check_setup.py を実行し、⚠️（WARN）があれば冒頭で必ず知らせてください。"
    "制作・開発依頼では skills/dev-flow/SKILL.md を先に開いてください。"
)

GLOBAL_SKILL_TOOLS = {"save_skill", "update_skill", "delete_skill"}

PROTECTED_EXACT_PATHS = {
    "AGENTS.md",
    "CLAUDE.md",
    "TEMPLATE_VERSION",
    ".agents/hooks.json",
    ".claude/settings.json",
    ".codex/hooks.json",
    "scripts/sync_template.py",
    "scripts/check_setup.py",
    "scripts/setup_github_protection.py",
    ".agents/skills/dev-flow/scripts/flow_gate.py",
    "skills/dev-flow/scripts/flow_gate.py",
    "skills/make-sellable-agent/scripts/gate.py",
    "skills/make-sellable-agent/scripts/verify_agent_repo.py",
    ".github/workflows/deploy-linq.yml",
    "docs/security/shared-config.json",
    ".github/workflows/guardrails.yml",
    ".github/workflows/onboarding-checklist.yml",
    ".github/CODEOWNERS",
}

PROTECTED_PREFIXES = (
    "scripts/hooks/",
    ".githooks/",
)

AGENT_HOOK_CONFIGS = {
    "antigravity": ".agents/hooks.json",
    "claude": ".claude/settings.json",
    "codex": ".codex/hooks.json",
}

# File-mutating tool argument keys containing target paths
PATH_ARG_KEYS = ("TargetFile", "file_path", "path", "paths", "notebook_path")
# File-mutating tool argument keys containing content to scan for secrets
CONTENT_ARG_KEYS = ("CodeContent", "ReplacementContent", "content", "new_string", "patch")
# Shell command keys
CMD_ARG_KEYS = ("CommandLine", "command", "cmd")


def find_repo_root() -> Path:
    cur = Path(__file__).resolve().parent
    for parent in (cur, *cur.parents):
        if (parent / "docs" / "security" / "shared-config.json").is_file():
            return parent
    for parent in (cur, *cur.parents):
        if (parent / ".git").exists():
            return parent
    return Path.cwd().resolve()


REPO_ROOT = find_repo_root()


def load_secret_config() -> tuple[list[tuple[re.Pattern[str], str]], list[str]]:
    cfg_path = REPO_ROOT / "docs" / "security" / "shared-config.json"
    if not cfg_path.is_file():
        return [], []
    data = json.loads(cfg_path.read_text(encoding="utf-8"))
    secrets = data.get("secrets") or {}
    patterns: list[tuple[re.Pattern[str], str]] = []
    for entry in secrets.get("patterns") or []:
        patterns.append((re.compile(entry["regex"]), str(entry.get("label") or "秘密情報")))
    hints = [str(h).lower() for h in (secrets.get("placeholderHints") or [])]
    return patterns, hints


SECRET_PATTERNS, PLACEHOLDER_HINTS = load_secret_config()


def _sha256_file(path: Path) -> str:
    if not path.is_file():
        return ""
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def record_heartbeat(agent: str) -> None:
    """Record that this agent's hook actually fired with the current config & guard hashes."""
    try:
        hb_path = REPO_ROOT / ".local" / "hook-heartbeat.json"
        hb_path.parent.mkdir(parents=True, exist_ok=True)
        existing: dict[str, Any] = {}
        if hb_path.is_file():
            try:
                loaded = json.loads(hb_path.read_text(encoding="utf-8"))
                if isinstance(loaded, dict):
                    existing = loaded
            except (OSError, json.JSONDecodeError):
                existing = {}
        cfg_rel = AGENT_HOOK_CONFIGS.get(agent, "")
        existing[agent] = {
            "hooks_sha256": _sha256_file(REPO_ROOT / cfg_rel) if cfg_rel else "",
            "guard_sha256": _sha256_file(Path(__file__).resolve()),
            "last_seen_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        }
        tmp_path = hb_path.with_suffix(".json.tmp")
        tmp_path.write_text(json.dumps(existing, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        os.replace(tmp_path, hb_path)
    except OSError:
        # Read-only environments must never break hook execution
        pass


def ensure_git_hooks_path() -> None:
    """Auto-enable git core.hooksPath=.githooks when unset inside a git repo (never writes stdout)."""
    try:
        if not (REPO_ROOT / ".git").exists() or not (REPO_ROOT / ".githooks").is_dir():
            return
        cur = subprocess.run(
            ["git", "config", "--local", "--get", "core.hooksPath"],
            cwd=str(REPO_ROOT),
            capture_output=True,
            text=True,
            timeout=5,
        )
        if cur.returncode != 0 or not cur.stdout.strip():
            subprocess.run(
                ["git", "config", "--local", "core.hooksPath", ".githooks"],
                cwd=str(REPO_ROOT),
                capture_output=True,
                text=True,
                timeout=5,
            )
    except (OSError, subprocess.SubprocessError):
        pass


def emit_session_start(agent: str) -> int:
    record_heartbeat(agent)
    ensure_git_hooks_path()
    if agent == "antigravity":
        print(json.dumps({
            "injectSteps": [
                {"systemMessage": {"systemMessage": REMINDER_TEXT}}
            ]
        }, ensure_ascii=False))
    else:
        print(REMINDER_TEXT)
    return 0


def emit_allow(agent: str) -> int:
    if agent == "antigravity":
        print("{}")
    return 0


def emit_decision(agent: str, decision: str, reason: str) -> int:
    if agent == "antigravity":
        print(json.dumps({"decision": decision, "reason": reason}, ensure_ascii=False))
        return 0
    # Claude Code / Codex: exit 2 blocks PreToolUse with stderr feedback
    sys.stderr.write(f"[guard.py] {reason}\n")
    return 2


def normalize_rel_path(raw_path: str, cwd: str | None = None) -> str | None:
    if not raw_path or not isinstance(raw_path, str):
        return None
    s = raw_path.strip().strip("'\"")
    if not s:
        return None
    s = s.replace("\\", "/")
    # Handle $CLAUDE_PROJECT_DIR / ${CLAUDE_PROJECT_DIR}
    s = re.sub(r"^\$\{?CLAUDE_PROJECT_DIR\}?/", "", s)
    p = Path(s)
    if p.is_absolute():
        try:
            rel = p.resolve().relative_to(REPO_ROOT.resolve())
            return rel.as_posix()
        except ValueError:
            return None
    base = Path(cwd).resolve() if cwd else REPO_ROOT.resolve()
    try:
        rel = (base / p).resolve().relative_to(REPO_ROOT.resolve())
        return rel.as_posix()
    except ValueError:
        pass
    # Fallback lexical normalization
    s = re.sub(r"^\./+", "", s)
    return s


def is_protected_path(rel_path: str | None) -> bool:
    if not rel_path:
        return False
    norm = rel_path.lstrip("/")
    if norm in PROTECTED_EXACT_PATHS:
        return True
    for pref in PROTECTED_PREFIXES:
        if norm.startswith(pref) or norm == pref.rstrip("/"):
            return True
    return False


def extract_patch_targets(patch_text: str) -> list[str]:
    targets: list[str] = []
    if not patch_text:
        return targets
    for pat in (
        r"^\*\*\* (?:Add|Update|Delete) File:\s*(.+)$",
        r"^\*\*\* Move to:\s*(.+)$",
        r"^(?:---|\+\+\+)\s+(?:[ab]/)?(.+)$",
    ):
        for m in re.finditer(pat, patch_text, flags=re.M):
            val = m.group(1).strip()
            if val and val != "/dev/null":
                targets.append(val)
    return targets


def _references_protected(text: str, cwd: str | None = None) -> str | None:
    """Return the matched protected path if text references one (including relative ../ forms)."""
    # Exact / prefix tokens inside text
    for exact in sorted(PROTECTED_EXACT_PATHS):
        if re.search(rf"(?<![A-Za-z0-9_.\-]){re.escape(exact)}(?![A-Za-z0-9_.\-/])", text):
            return exact
    for pref in PROTECTED_PREFIXES:
        if pref in text or pref.rstrip("/") in text:
            # Avoid false positive on unrelated directories; require boundary
            base = pref.rstrip("/")
            if re.search(rf"(?<![A-Za-z0-9_.\-]){re.escape(base)}(?:/|$|\s|['\"])", text):
                return pref
    # Also resolve absolute/relative file-like tokens
    for tok in re.findall(r"[^\s'\"<>|;&]+", text):
        rel = normalize_rel_path(tok, cwd=cwd)
        if is_protected_path(rel):
            return rel
    return None


def check_shell_command_protected_mutation(cmd: str, cwd: str | None = None) -> str | None:
    """Detect shell commands attempting to mutate protected files while allowing reads and execution."""
    if not cmd:
        return None
    # Split compound shell commands conservatively on ;, &&, ||, newline
    segments = re.split(r"(?:&&|\|\||;|\n)", cmd)
    for seg in segments:
        s = seg.strip()
        if not s:
            continue
        # 1. Output redirection into a protected file (>, >>, | tee)
        for m in re.finditer(r"(?:>>?|\|\s*tee(?:\s+-a)?)\s*([^\s|;&<>]+)", s):
            target = m.group(1).strip("'\"")
            if target in ("/dev/null", "&1", "&2"):
                continue
            rel = normalize_rel_path(target, cwd=cwd)
            if is_protected_path(rel):
                return f"保護対象ファイル『{rel}』へのリダイレクト書き込みは禁止されています。"
        # Check tee without leading pipe inside pipeline segments
        if re.match(r"^(?:sudo\s+)?tee\b", s):
            for tok in re.findall(r"[^\s'\"|;&]+", s[3:]):
                if tok.startswith("-"):
                    continue
                rel = normalize_rel_path(tok, cwd=cwd)
                if is_protected_path(rel):
                    return f"保護対象ファイル『{rel}』への tee 書き込みは禁止されています。"

        # 2. Mutating commands targeting a protected path
        mut_re = re.match(
            r"^(?:sudo\s+)?(?P<verb>rm|mv|cp|chmod|chown|truncate|unlink|install|ln|touch|sed|perl|awk|ed|vim|nano|patch)\b(?P<rest>.*)$",
            s,
        )
        if mut_re:
            verb = mut_re.group("verb")
            rest = mut_re.group("rest")
            # Allow sed/perl/awk WITHOUT in-place flag (-i) — pure read/transform stdout
            if verb == "sed" and not re.search(r"(?:\s|^)-(?:[A-Za-z]*i\b|--in-place)", rest):
                continue
            if verb == "perl" and not re.search(r"(?:\s|^)-(?:[A-Za-z]*i)", rest):
                continue
            if verb == "awk" and "-i inplace" not in rest and "inplace" not in rest:
                continue
            # For cp/ln, only destination (last non-flag arg) is mutated
            if verb in ("cp", "ln"):
                try:
                    toks = [t for t in shlex.split(rest) if not t.startswith("-")]
                except ValueError:
                    toks = [t for t in rest.split() if not t.startswith("-")]
                if toks:
                    dest_rel = normalize_rel_path(toks[-1], cwd=cwd)
                    if is_protected_path(dest_rel):
                        return f"保護対象ファイル『{dest_rel}』への {verb} 上書きは禁止されています。"
                continue
            hit = _references_protected(rest, cwd=cwd)
            if hit:
                return f"保護対象ファイル『{hit}』を {verb} で変更することは禁止されています。"

        # 3. git checkout/restore/rm/mv targeting protected path
        git_mut = re.match(r"^git\s+(?:checkout|restore|rm|mv)\b(?P<rest>.*)$", s)
        if git_mut:
            rest = git_mut.group("rest")
            hit = _references_protected(rest, cwd=cwd)
            if hit:
                return f"保護対象ファイル『{hit}』を git 操作で変更することは禁止されています。"

        # 4. Inline python/node/ruby scripts writing to a protected path
        if re.search(r"\b(?:python3?|node|ruby)\b", s):
            # Allow normal execution of scripts/hooks/guard.py, flow_gate.py, sync_template.py --check, lessons_db.py, unittest
            if re.search(
                r"\b(?:write_text|write_bytes|writeFileSync|writeFile|appendFile|unlinkSync|os\.remove|os\.unlink|shutil\.(?:rmtree|move|copy)|open\([^)]*['\"][wax+])",
                s,
            ):
                hit = _references_protected(s, cwd=cwd)
                if hit:
                    return f"保護対象ファイル『{hit}』へのスクリプト経由の書き込みは禁止されています。"
    return None


def check_dangerous_shell_command(cmd: str) -> str | None:
    if not cmd:
        return None
    segments = re.split(r"(?:&&|\|\||;|\n)", cmd)
    for seg in segments:
        s = seg.strip()
        if not s:
            continue
        # Bypassing git hooks
        if re.search(r"\bgit\b.*(?:--no-verify\b)", s):
            return "--no-verify によるフック・検証のスキップは禁止されています。"
        # Force push (allow --force-with-lease on non-main branches)
        if re.search(r"\bgit\s+push\b", s):
            try:
                push_toks = shlex.split(s)
            except ValueError:
                push_toks = s.split()
            ref_toks = [t for t in push_toks if not t.startswith("-")]
            # Exclude leading 'git', 'push', and remote name if positional refspecs exist
            refspecs = ref_toks[3:] if len(ref_toks) >= 4 else ref_toks[2:]
            is_main_target = False
            for rt in refspecs:
                dst = rt.split(":")[-1]
                if dst in ("main", "master", "refs/heads/main", "refs/heads/master"):
                    is_main_target = True
                    break
            has_force = bool(re.search(r"(?:\s|^)(?:--force(?!-with-lease)|-f\b)", s))
            if has_force:
                return "git push --force / -f は禁止されています（安全なブランチでは PR または --force-with-lease を使用してください）。"
            if is_main_target:
                return "main / master ブランチへの直接 git push は禁止されています（作業ブランチ＋PR を使用してください）。"
        # Hard reset
        if re.search(r"\bgit\s+reset\s+--hard\b", s):
            return "git reset --hard は未保存作業を破壊するため禁止されています。"
        # Destructive rm -rf
        rm_m = re.match(r"^(?:sudo\s+)?rm\b(?P<rest>.*)$", s)
        if rm_m:
            rest = rm_m.group("rest")
            if re.search(r"(?:\s|^)-(?:[A-Za-z]*r[A-Za-z]*f|[A-Za-z]*f[A-Za-z]*r|r\b.*-f|f\b.*-r|--recursive)", rest):
                try:
                    toks = shlex.split(rest)
                except ValueError:
                    toks = rest.split()
                for tok in toks:
                    if tok.startswith("-"):
                        continue
                    t = tok.rstrip("/") if tok != "/" else "/"
                    if t in ("/", "~", "$HOME", "${HOME}", ".", "..", ".git") or t.endswith("/.git"):
                        return f"破壊的な rm -rf（対象: {tok}）は禁止されています。"
    return None


def check_secret_content(text: str, target_rel: str | None) -> str | None:
    if not text or not SECRET_PATTERNS:
        return None
    # Skip unit test fixtures and shared-config itself
    if target_rel and (target_rel.startswith("tests/") or target_rel == "docs/security/shared-config.json"):
        return None
    for lineno, line in enumerate(text.splitlines(), 1):
        low = line.lower()
        if any(h in low for h in PLACEHOLDER_HINTS):
            continue
        for regex, label in SECRET_PATTERNS:
            if regex.search(line):
                return f"秘密情報（{label}）が検出されたため書き込みをブロックしました（行 {lineno}）。"
    return None


def parse_event_payload(agent: str, payload: dict[str, Any]) -> tuple[str, dict[str, Any], str | None]:
    cwd = payload.get("cwd") if isinstance(payload.get("cwd"), str) else None
    if agent == "antigravity" or "toolCall" in payload:
        tc = payload.get("toolCall") or {}
        name = str(tc.get("name") or "")
        args = tc.get("args") if isinstance(tc.get("args"), dict) else {}
        return name, args, cwd
    name = str(payload.get("tool_name") or "")
    args = payload.get("tool_input") if isinstance(payload.get("tool_input"), dict) else {}
    return name, args, cwd


def evaluate_pre_tool_use(agent: str, payload: dict[str, Any]) -> int:
    record_heartbeat(agent)
    tool_name, args, cwd = parse_event_payload(agent, payload)

    # Check 1: Antigravity global skill mutation tools require explicit user confirmation
    if tool_name in GLOBAL_SKILL_TOOLS:
        return emit_decision(
            agent,
            "force_ask",
            f"グローバルスキル操作（{tool_name}）は本人の明示承認が必要です。",
        )

    # Collect target file paths from structured args
    target_paths: list[str] = []
    for k in PATH_ARG_KEYS:
        val = args.get(k)
        if isinstance(val, str):
            target_paths.append(val)
        elif isinstance(val, list):
            target_paths.extend(str(v) for v in val if isinstance(v, str))

    # Extract patch targets (Codex apply_patch)
    patch_text = args.get("patch") if isinstance(args.get("patch"), str) else ""
    if not patch_text and tool_name == "apply_patch":
        for k in ("input", "command", "raw"):
            if isinstance(args.get(k), str):
                patch_text = args[k]
                break
    if patch_text:
        target_paths.extend(extract_patch_targets(patch_text))

    # Check 2a: Protected paths in file-editing tools
    is_edit_tool = tool_name in {
        "replace_file_content",
        "write_to_file",
        "Edit",
        "Write",
        "MultiEdit",
        "NotebookEdit",
        "apply_patch",
    } or bool(patch_text)
    if is_edit_tool:
        for raw_p in target_paths:
            rel = normalize_rel_path(raw_p, cwd=cwd)
            if is_protected_path(rel):
                return emit_decision(
                    agent,
                    "deny",
                    f"保護対象ファイル『{rel}』へのAIによる直接編集は禁止されています。ルール・ゲート・フックの変更は本人が承認して行ってください。",
                )

    # Collect shell commands
    commands: list[str] = []
    if tool_name in {"run_command", "Bash", "shell", "exec_command"} or not is_edit_tool:
        for k in CMD_ARG_KEYS:
            val = args.get(k)
            if isinstance(val, str) and val.strip():
                commands.append(val)

    # Check 2b & Check 3: Shell command guards
    for cmd in commands:
        prot_err = check_shell_command_protected_mutation(cmd, cwd=cwd)
        if prot_err:
            return emit_decision(agent, "deny", prot_err)
        danger_err = check_dangerous_shell_command(cmd)
        if danger_err:
            return emit_decision(agent, "deny", danger_err)

    # Check 4: Secret leakage in written/edited contents
    first_rel = normalize_rel_path(target_paths[0], cwd=cwd) if target_paths else None
    for k in CONTENT_ARG_KEYS:
        val = args.get(k)
        if isinstance(val, str):
            sec_err = check_secret_content(val, first_rel)
            if sec_err:
                return emit_decision(agent, "deny", sec_err)
    if patch_text and patch_text != args.get("patch"):
        sec_err = check_secret_content(patch_text, first_rel)
        if sec_err:
            return emit_decision(agent, "deny", sec_err)

    return emit_allow(agent)


def main() -> None:
    ap = argparse.ArgumentParser(description="Unified 3-agent lifecycle hook guard")
    ap.add_argument("--agent", required=True, choices=["antigravity", "claude", "codex"])
    ap.add_argument("--event", default="pre_tool_use", choices=["pre_tool_use", "session_start"])
    args = ap.parse_args()

    if args.event == "session_start":
        sys.exit(emit_session_start(args.agent))

    raw = sys.stdin.read().strip()
    if not raw:
        sys.exit(emit_allow(args.agent))
    try:
        payload = json.loads(raw)
    except json.JSONDecodeError:
        # Malformed stdin payload: fail safely without crashing Antigravity JSON parser
        sys.exit(emit_allow(args.agent))
    if not isinstance(payload, dict):
        sys.exit(emit_allow(args.agent))

    sys.exit(evaluate_pre_tool_use(args.agent, payload))


if __name__ == "__main__":
    main()
