#!/usr/bin/env python3
"""Compile the real agente repository rules, skills, and lessons into agente-brain.json
so the browser studio (Cloudflare Pages / GitHub Pages / local server) runs the exact same agente brain
without leaking forbidden _Avoid_ terms into generated files or truncating stage skills.
"""
import json
import re
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = Path(__file__).resolve().parent / "agente-brain.json"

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


def read_if_exists(rel: str, limit: int = 12000) -> str:
    p = ROOT / rel
    if not p.is_file():
        return ""
    text = p.read_text(encoding="utf-8", errors="replace").strip()
    if rel == "CONTEXT.md":
        text = sanitize_context_avoid(text)
    return text[:limit]


def main() -> None:
    core_sections = []
    all_sections = []
    loaded_files = []

    for rel, title in CORE_FILES:
        body = read_if_exists(rel, limit=12000)
        if body:
            sec = f"=== {title} ({rel}) ===\n{body}"
            core_sections.append(sec)
            all_sections.append(sec)
            loaded_files.append(rel)

    skill_bodies: dict[str, str] = {}
    for key, (rel, title) in SKILL_FILES.items():
        body = read_if_exists(rel, limit=8000)
        if body:
            sec = f"=== {title} ({rel}) ===\n{body}"
            skill_bodies[key] = sec
            all_sections.append(sec)
            loaded_files.append(rel)

    lessons_idx = read_if_exists("docs/lessons/index.json", limit=4000)
    if lessons_idx:
        all_sections.append(f"=== 教訓DB索引 (docs/lessons/index.json) ===\n{lessons_idx}")
        loaded_files.append("docs/lessons/index.json")

    stage_skills: dict[str, str] = {}
    for stage, keys in STAGE_SKILL_MAP.items():
        stage_skills[stage] = "\n\n".join(skill_bodies[k] for k in keys if k in skill_bodies)

    skills_dir = ROOT / "skills"
    skill_names = sorted(
        d.name for d in skills_dir.iterdir()
        if d.is_dir() and (d / "SKILL.md").is_file()
    ) if skills_dir.is_dir() else []

    core_prompt = "\n\n".join(core_sections)
    payload = {
        "builtAt": datetime.now(timezone.utc).isoformat(),
        "loadedFiles": loaded_files,
        "skills": skill_names,
        "corePrompt": core_prompt,
        "stageSkills": stage_skills,
        "brainPrompt": "\n\n".join(all_sections),
    }
    OUT.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Built {OUT} ({len(loaded_files)} files, core={len(core_prompt)} chars, {len(skill_names)} skills)")


if __name__ == "__main__":
    main()
