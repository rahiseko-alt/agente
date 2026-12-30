#!/usr/bin/env python3
"""Tests for agente's 3-AI shared hook guard, pre-push hook, and skill discovery symlinks."""

from __future__ import annotations

import json
import os
from pathlib import Path
import subprocess
import sys
import unittest

ROOT = Path(__file__).resolve().parents[1]
GUARD_PY = ROOT / "scripts" / "hooks" / "guard.py"
PRE_PUSH = ROOT / ".githooks" / "pre-push"


def run_guard(agent: str, event: str, payload: dict | None = None, cwd: Path | None = None) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, str(GUARD_PY), "--agent", agent, "--event", event],
        input=json.dumps(payload) if payload is not None else "",
        capture_output=True,
        text=True,
        cwd=str(cwd or ROOT),
    )


class AgenteMultiAiGuardTests(unittest.TestCase):
    def test_skill_discovery_symlinks_resolve_to_canonical_skills(self) -> None:
        canonical = (ROOT / "skills").resolve()
        for rel in (".agents/skills", ".claude/skills"):
            sym = ROOT / rel
            self.assertTrue(sym.is_symlink(), f"{rel} must be a symlink")
            self.assertEqual(os.readlink(sym), "../skills")
            self.assertEqual(sym.resolve(), canonical)

    def test_antigravity_claude_codex_guard_blocks_protected_files_and_secrets(self) -> None:
        for rel in ("AGENTS.md", "scripts/hooks/guard.py", "skills/dev-flow/scripts/flow_gate.py", "skills/make-sellable-agent/scripts/gate.py", ".github/workflows/guardrails.yml"):
            r_ag = run_guard("antigravity", "pre_tool_use", {
                "toolCall": {"name": "replace_file_content", "args": {"TargetFile": str(ROOT / rel), "ReplacementContent": "x"}}
            }, cwd=ROOT / ".agents")
            self.assertEqual(r_ag.returncode, 0)
            self.assertEqual(json.loads(r_ag.stdout)["decision"], "deny")

            r_cc = run_guard("claude", "pre_tool_use", {
                "tool_name": "Edit",
                "tool_input": {"file_path": rel, "new_string": "x"},
            })
            self.assertEqual(r_cc.returncode, 2)

        fake_secret = "sk-" + "proj-" + ("A1b2C3d4E5" * 3)
        r_sec = run_guard("antigravity", "pre_tool_use", {
            "toolCall": {"name": "write_to_file", "args": {"TargetFile": str(ROOT / "src/tmp.py"), "CodeContent": f"K='{fake_secret}'\n"}}
        })
        self.assertEqual(r_sec.returncode, 0)
        self.assertEqual(json.loads(r_sec.stdout)["decision"], "deny")

        r_cx = run_guard("codex", "pre_tool_use", {
            "tool_name": "Bash",
            "tool_input": {"command": "git push --force origin main"},
        })
        self.assertEqual(r_cx.returncode, 2)

    def test_pre_push_blocks_direct_main(self) -> None:
        r_blk = subprocess.run([sys.executable, str(PRE_PUSH)], input="refs/heads/main 111 refs/heads/main 000\n", capture_output=True, text=True)
        self.assertEqual(r_blk.returncode, 1)


if __name__ == "__main__":
    unittest.main()
