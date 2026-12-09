#!/usr/bin/env python3
"""Compile the real agente repository rules, skills, lessons, and shared config into agente-brain.json
so the browser studio runs the exact same agente brain without leaking forbidden _Avoid_ terms
or drifting from source rules.

Usage:
    python3 tools/live-monitor/build_brain.py          # rebuild agente-brain.json
    python3 tools/live-monitor/build_brain.py --check  # exit 1 if agente-brain.json is out of sync
"""
import argparse
import hashlib
import json
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = Path(__file__).resolve().parent / "agente-brain.json"
SHARED_CONFIG_PATH = ROOT / "docs" / "security" / "shared-config.json"

CORE_FILES = [
    ("AGENTS.md", "運用ルール（AGENTS.md）"),
    ("CONTEXT.md", "前提・話し方（CONTEXT.md）"),
]

SKILL_FILES = {
    "dev-flow": ("skills/dev-flow/SKILL.md", "標準制作フロー（dev-flow）"),
    "grill-with-docs": ("skills/grill-with-docs/SKILL.md", "ヒアリング・グリリング手順（grill-with-docs）"),
    "orchestrate": ("skills/orchestrate/SKILL.md", "オーケストレーション・体制設計（orchestrate）"),
    "code-review": ("skills/code-review/SKILL.md", "独立レビュー基準（code-review）"),
    "make-sellable-agent": ("skills/make-sellable-agent/SKILL.md", "顧客向け専用エージェント納品基準（make-sellable-agent）"),
}

STAGE_SKILL_MAP = {
    "hearing": ["grill-with-docs", "dev-flow"],
    "requirements": ["grill-with-docs", "dev-flow"],
    "explore": ["dev-flow"],
    "plan": ["dev-flow", "orchestrate"],
    "build": ["dev-flow", "orchestrate"],
    "review": ["code-review"],
    "debug": ["code-review", "dev-flow"],
    "done": ["make-sellable-agent"],
}


def sanitize_context_avoid(text: str) -> str:
    """Replace raw _Avoid_ literal terms in CONTEXT.md with a safe operational directive
    so generated agente-brain.json never trips Guardrails _Avoid_ contamination checks.
    """
    m = re.search(r"(?im)^##\s+_Avoid_\b.*$", text)
    if not m:
        return text
    after = text[m.end():]
    next_h2 = re.search(r"(?m)^##\s+", after)
    tail = after[next_h2.start():] if next_h2 else ""
    safe_block = (
        "\n\n## _Avoid_（安全サマリー）\n"
        "- 非推奨・アーカイブ済みの旧Google Drive MCPパッケージや禁止語句は一切使用せず、"
        "標準の公式推奨 workspace-mcp を採用すること。\n\n"
    )
    return text[:m.start()].rstrip() + safe_block + tail.lstrip()


def read_if_exists(rel: str) -> str:
    p = ROOT / rel
    if not p.is_file():
        return ""
    text = p.read_text(encoding="utf-8", errors="replace").strip()
    if rel == "CONTEXT.md":
        text = sanitize_context_avoid(text)
    return text


def build_payload() -> dict:
    core_sections = []
    all_sections = []
    loaded_files = []

    for rel, title in CORE_FILES:
        body = read_if_exists(rel)
        if body:
            sec = f"=== {title} ({rel}) ===\n{body}"
            core_sections.append(sec)
            all_sections.append(sec)
            loaded_files.append(rel)

    skill_bodies: dict[str, str] = {}
    for key, (rel, title) in SKILL_FILES.items():
        body = read_if_exists(rel)
        if body:
            sec = f"=== {title} ({rel}) ===\n{body}"
            skill_bodies[key] = sec
            all_sections.append(sec)
            loaded_files.append(rel)

    lessons_doc = read_if_exists("docs/lessons/README.md")
    if lessons_doc:
        all_sections.append(f"=== 教訓DB運用ルール (docs/lessons/README.md) ===\n{lessons_doc}")
        loaded_files.append("docs/lessons/README.md")

    stage_skills: dict[str, str] = {}
    for stage, keys in STAGE_SKILL_MAP.items():
        stage_skills[stage] = "\n\n".join(skill_bodies[k] for k in keys if k in skill_bodies)

    skills_dir = ROOT / "skills"
    skill_names = sorted(
        d.name for d in skills_dir.iterdir()
        if d.is_dir() and (d / "SKILL.md").is_file()
    ) if skills_dir.is_dir() else []

    shared_cfg = json.loads(SHARED_CONFIG_PATH.read_text(encoding="utf-8"))
    loaded_files.append("docs/security/shared-config.json")

    core_prompt = "\n\n".join(core_sections)
    brain_prompt = "\n\n".join(all_sections)
    canonical = json.dumps(
        {
            "loadedFiles": loaded_files,
            "skills": skill_names,
            "corePrompt": core_prompt,
            "stageSkills": stage_skills,
            "brainPrompt": brain_prompt,
            "sharedConfig": shared_cfg,
        },
        ensure_ascii=False,
        sort_keys=True,
    )
    source_hash = hashlib.sha256(canonical.encode("utf-8")).hexdigest()

    return {
        "builtAt": datetime.now(timezone.utc).isoformat(),
        "sourceHash": source_hash,
        "loadedFiles": loaded_files,
        "skills": skill_names,
        "corePrompt": core_prompt,
        "stageSkills": stage_skills,
        "brainPrompt": brain_prompt,
        "sharedConfig": shared_cfg,
    }


def _compute_canonical_hash(obj: dict) -> str:
    canonical = json.dumps(
        {
            "loadedFiles": obj.get("loadedFiles"),
            "skills": obj.get("skills"),
            "corePrompt": obj.get("corePrompt"),
            "stageSkills": obj.get("stageSkills"),
            "brainPrompt": obj.get("brainPrompt"),
            "sharedConfig": obj.get("sharedConfig"),
        },
        ensure_ascii=False,
        sort_keys=True,
    )
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def main() -> None:
    parser = argparse.ArgumentParser(description="Build or verify agente-brain.json")
    parser.add_argument("--check", action="store_true", help="Verify agente-brain.json is up to date")
    args = parser.parse_args()

    payload = build_payload()
    if args.check:
        if not OUT.is_file():
            print(f"ERROR: {OUT} が存在しません。build_brain.py を実行してください。")
            sys.exit(1)
        current = json.loads(OUT.read_text(encoding="utf-8"))
        actual_body_hash = _compute_canonical_hash(current)
        if current.get("sourceHash") != payload["sourceHash"] or actual_body_hash != payload["sourceHash"]:
            print(
                "ERROR: tools/live-monitor/agente-brain.json の本文またはハッシュが最新の正本ルール・設定と一致していません。"
                "`python3 tools/live-monitor/build_brain.py` を再実行してください。"
            )
            sys.exit(1)
        print(f"OK: agente-brain.json は正本ルール・共通設定と本文含め完全一致しています (sha256={payload['sourceHash'][:16]}...)")
        return

    OUT.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    print(
        f"Built {OUT} ({len(payload['loadedFiles'])} files, core={len(payload['corePrompt'])} chars, "
        f"{len(payload['skills'])} skills, sha256={payload['sourceHash'][:16]}...)"
    )


if __name__ == "__main__":
    main()
