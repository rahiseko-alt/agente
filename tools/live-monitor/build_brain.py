#!/usr/bin/env python3
"""Compile the real agente repository rules, skills, and lessons into agente-brain.json
so the browser studio (GitHub Pages & local server) runs the exact same agente brain.
"""
import json
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = Path(__file__).resolve().parent / "agente-brain.json"

CORE_FILES = [
    ("AGENTS.md", "運用ルール（AGENTS.md）"),
    ("CONTEXT.md", "前提・話し方・禁止語句（CONTEXT.md）"),
    ("skills/dev-flow/SKILL.md", "標準制作フロー（dev-flow）"),
    ("skills/grill-with-docs/SKILL.md", "ヒアリング・グリリング手順（grill-with-docs）"),
    ("skills/orchestrate/SKILL.md", "オーケストレーション・体制設計（orchestrate）"),
    ("skills/code-review/SKILL.md", "独立レビュー基準（code-review）"),
    ("skills/make-sellable-agent/SKILL.md", "顧客向け専用エージェント納品基準（make-sellable-agent）"),
]


def read_if_exists(rel: str, limit: int = 12000) -> str:
    p = ROOT / rel
    if not p.is_file():
        return ""
    text = p.read_text(encoding="utf-8", errors="replace").strip()
    return text[:limit]


def main() -> None:
    sections = []
    loaded_files = []
    for rel, title in CORE_FILES:
        body = read_if_exists(rel)
        if body:
            sections.append(f"=== {title} ({rel}) ===\n{body}")
            loaded_files.append(rel)

    lessons_idx = read_if_exists("docs/lessons/index.json", limit=6000)
    if lessons_idx:
        sections.append(f"=== 教訓DB索引 (docs/lessons/index.json) ===\n{lessons_idx}")
        loaded_files.append("docs/lessons/index.json")

    skills_dir = ROOT / "skills"
    skill_names = sorted(
        d.name for d in skills_dir.iterdir()
        if d.is_dir() and (d / "SKILL.md").is_file()
    ) if skills_dir.is_dir() else []

    payload = {
        "builtAt": datetime.now(timezone.utc).isoformat(),
        "loadedFiles": loaded_files,
        "skills": skill_names,
        "brainPrompt": "\n\n".join(sections),
    }
    OUT.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Built {OUT} ({len(loaded_files)} files, {len(payload['brainPrompt'])} chars, {len(skill_names)} skills)")


if __name__ == "__main__":
    main()
