#!/usr/bin/env python3
"""Regression tests for CLI workspace rollback safety (CR-3 / review findings 1 & 5).

- A link pointing outside the isolated workspace is removed as a link only; the outside target is NEVER deleted.
- A pre-existing file larger than the size limit is NOT deleted by rollback.
- Unauthorized new files are rolled back; original contents are restored.
"""

from __future__ import annotations

import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import chat_backend as cb  # noqa: E402


def main() -> int:
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        ws = root / "ws"
        outside = root / "outside"
        ws.mkdir()
        outside.mkdir()
        (outside / "customer_master.txt").write_text("DO NOT DELETE", encoding="utf-8")
        (ws / "keep.txt").write_text("original", encoding="utf-8")
        big = ws / "big.bin"
        big.write_bytes(b"\0" * (cb.MAX_WORKSPACE_FILE_BYTES + 10))

        before = cb._snapshot_workspace(ws)

        # Simulated CLI misbehaviour in a read-only stage
        (ws / "keep.txt").write_text("tampered", encoding="utf-8")
        (ws / "new.txt").write_text("unauthorized", encoding="utf-8")
        (ws / "escape_dir").symlink_to(outside, target_is_directory=True)
        (ws / "escape_file").symlink_to(outside / "customer_master.txt")

        violations = cb.enforce_workspace_file_policy(ws, before, can_write=False)
        assert violations, "violations expected"
        assert (outside / "customer_master.txt").read_text(encoding="utf-8") == "DO NOT DELETE", "outside target deleted!"
        assert not (ws / "escape_dir").exists() and not (ws / "escape_dir").is_symlink()
        assert not (ws / "escape_file").exists() and not (ws / "escape_file").is_symlink()
        assert not (ws / "new.txt").exists()
        assert (ws / "keep.txt").read_text(encoding="utf-8") == "original"
        assert big.exists() and big.stat().st_size == cb.MAX_WORKSPACE_FILE_BYTES + 10, "oversize file deleted!"

        # Writable stage: unchanged pre-existing oversize file must not be a violation
        before2 = cb._snapshot_workspace(ws)
        (ws / "ok.py").write_text("print('ok')\n", encoding="utf-8")
        v2 = cb.enforce_workspace_file_policy(ws, before2, can_write=True)
        assert v2 == [], f"unexpected violations: {v2}"

        # Finding A: tampered oversize file (shrunk) must be flagged and removed, never left unchecked
        before3 = cb._snapshot_workspace(ws)
        big.write_text("tampered small content", encoding="utf-8")
        v3 = cb.enforce_workspace_file_policy(ws, before3, can_write=True)
        assert any("大容量" in v for v in v3), v3
        assert not big.exists(), "tampered oversize file left in workspace!"

        # Finding B: snapshot file replaced by a non-empty directory must not raise; violation still returned
        before4 = cb._snapshot_workspace(ws)
        (ws / "keep.txt").unlink()
        (ws / "keep.txt").mkdir()
        (ws / "keep.txt" / "inner.txt").write_text("x", encoding="utf-8")
        v4 = cb.enforce_workspace_file_policy(ws, before4, can_write=False)
        assert v4, "violation expected for read-only mutation"

    print("OK: workspace_rollback_suite.py ワークスペース巻き戻し安全性（外部実体非削除・大容量既存保持）合格")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
