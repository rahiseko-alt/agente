#!/usr/bin/env python3
"""Regression tests for CLI workspace rollback safety (CR-3 / review findings 1 & 5).

- A link pointing outside the isolated workspace is removed as a link only; the outside target is NEVER deleted.
- A pre-existing file larger than the size limit is NOT deleted by rollback.
- Unauthorized new files are rolled back; original contents are restored.
"""

from __future__ import annotations

import shutil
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

        before.discard()
        before2.discard()

        # 第8回監査 B-3: a tampered oversize file must be flagged AND RESTORED byte-for-byte (never deleted)
        import hashlib
        import os

        payload = os.urandom(cb.MAX_WORKSPACE_FILE_BYTES + 1234)
        big.write_bytes(payload)
        orig_sha = hashlib.sha256(payload).hexdigest()
        before3 = cb._snapshot_workspace(ws)
        assert before3.backup_dir is not None and before3.backup_dir.is_dir(), "large-file backup folder expected"
        assert ws.resolve() not in before3.backup_dir.resolve().parents, "backup must live outside the workspace"
        big.write_text("tampered small content", encoding="utf-8")
        v3 = cb.enforce_workspace_file_policy(ws, before3, can_write=True)
        assert any("大容量" in v for v in v3), v3
        assert not any("復元失敗" in v for v in v3), v3
        assert big.exists(), "tampered oversize file was deleted instead of restored!"
        assert hashlib.sha256(big.read_bytes()).hexdigest() == orig_sha, "oversize file not restored byte-identical"

        # Same-size tamper (only content differs) must also be detected and restored (hash, not size/mtime)
        tampered = bytearray(payload)
        tampered[100] ^= 0xFF
        big.write_bytes(bytes(tampered))
        v3b = cb.enforce_workspace_file_policy(ws, before3, can_write=False)
        assert any("大容量" in v for v in v3b), v3b
        assert hashlib.sha256(big.read_bytes()).hexdigest() == orig_sha, "same-size tamper not restored"

        # Deleting a pre-existing oversize file in a WRITABLE stage must be flagged and restored
        big.unlink()
        v3c = cb.enforce_workspace_file_policy(ws, before3, can_write=True)
        assert any("削除" in v for v in v3c), v3c
        assert big.exists() and hashlib.sha256(big.read_bytes()).hexdigest() == orig_sha, "deleted oversize file not restored"

        bdir = before3.backup_dir
        before3.discard()
        assert not bdir.exists(), "backup folder must be removed by discard()"

        # Finding B: snapshot file replaced by a non-empty directory must not raise; violation still returned
        before4 = cb._snapshot_workspace(ws)
        (ws / "keep.txt").unlink()
        (ws / "keep.txt").mkdir()
        (ws / "keep.txt" / "inner.txt").write_text("x", encoding="utf-8")
        v4 = cb.enforce_workspace_file_policy(ws, before4, can_write=False)
        assert v4, "violation expected for read-only mutation"
        before4.discard()

        # Fail-Closed: an unreadable file must abort the snapshot (the CLI must not run without a backup)
        if hasattr(os, "geteuid") and os.geteuid() != 0:
            locked = ws / "locked.txt"
            locked.write_text("secret", encoding="utf-8")
            locked.chmod(0)
            try:
                try:
                    cb._snapshot_workspace(ws)
                except cb.WorkspaceSnapshotError:
                    pass
                else:
                    raise AssertionError("unreadable file must raise WorkspaceSnapshotError")
            finally:
                locked.chmod(0o600)

        # 第8回独立レビュー指摘1: CLI alters + chmod 0000 existing file -> policy check catches OSError and restores bytes;
        # chmod 0444 small file -> atomic replace restores original bytes; mkfifo -> removed without blocking
        if hasattr(os, "geteuid") and os.geteuid() != 0:
            before5 = cb._snapshot_workspace(ws)
            big.write_text("tampered then locked", encoding="utf-8")
            big.chmod(0)
            (ws / "keep.txt").write_text("locked readonly tamper", encoding="utf-8")
            (ws / "keep.txt").chmod(0o444)
            try:
                v5 = cb.enforce_workspace_file_policy(ws, before5, can_write=True)
            finally:
                if big.exists():
                    big.chmod(0o600)
                before5.discard()
            assert any("大容量" in v for v in v5), v5
            assert not any("復元失敗" in v for v in v5), v5
            assert big.exists() and hashlib.sha256(big.read_bytes()).hexdigest() == orig_sha, "chmod-0 large file not restored"
            assert (ws / "keep.txt").read_text(encoding="utf-8") == "original", "chmod-0444 small file not restored"

        if hasattr(os, "mkfifo"):
            before6 = cb._snapshot_workspace(ws)
            fifo_p = ws / "blocked.pipe"
            os.mkfifo(fifo_p)
            v6 = cb.enforce_workspace_file_policy(ws, before6, can_write=True)
            before6.discard()
            assert any("特殊ファイル" in v for v in v6), v6
            assert not os.path.lexists(fifo_p), "FIFO must be removed during rollback"

        # 第8回第2回独立レビュー指摘1: workspace root itself chmod 0000/0555 with empty snapshot must restore & clean
        if hasattr(os, "geteuid") and os.geteuid() != 0:
            for root_mode, cw in ((0o000, True), (0o000, False), (0o555, False)):
                ws_root_test = root / f"ws-root-{root_mode:o}-{int(cw)}"
                ws_root_test.mkdir()
                before_empty = cb._snapshot_workspace(ws_root_test)
                (ws_root_test / "evil2.txt").write_text("rogue", encoding="utf-8")
                ws_root_test.chmod(root_mode)
                try:
                    v_root = cb.enforce_workspace_file_policy(ws_root_test, before_empty, can_write=cw)
                finally:
                    if ws_root_test.exists():
                        ws_root_test.chmod(0o700)
                    before_empty.discard()
                assert v_root, f"root chmod {root_mode:o} (can_write={cw}) must yield violations"
                assert not any("復元失敗" in v for v in v_root), v_root
                assert not (ws_root_test / "evil2.txt").exists(), f"evil2.txt remained after root chmod {root_mode:o}"

        # 第9回監査 R9-B01: deleting or replacing the workspace root itself must recreate ws_dir and restore ALL files (including >5MB)
        ws_gone = root / "ws-gone"
        ws_gone.mkdir()
        small_gone = ws_gone / "keep.txt"
        small_gone.write_text("original-keep", encoding="utf-8")
        big_gone = ws_gone / "big-keep.bin"
        big_gone_bytes = b"R9B01" * (1100 * 1024)  # >5MB
        big_gone.write_bytes(big_gone_bytes)
        before_gone = cb._snapshot_workspace(ws_gone)
        shutil.rmtree(ws_gone)
        assert not ws_gone.exists()
        v_gone = cb.enforce_workspace_file_policy(ws_gone, before_gone, can_write=True)
        before_gone.discard()
        assert any("作業フォルダ自体" in v for v in v_gone), v_gone
        assert not any("復元失敗" in v for v in v_gone), v_gone
        assert ws_gone.is_dir(), "workspace root must be recreated"
        assert small_gone.read_text(encoding="utf-8") == "original-keep"
        assert big_gone.read_bytes() == big_gone_bytes

        # Replacing workspace root with a regular file must also be detected and restored
        ws_repl = root / "ws-replaced"
        ws_repl.mkdir()
        (ws_repl / "doc.txt").write_text("must-survive", encoding="utf-8")
        before_repl = cb._snapshot_workspace(ws_repl)
        shutil.rmtree(ws_repl)
        ws_repl.write_text("not-a-dir", encoding="utf-8")
        v_repl = cb.enforce_workspace_file_policy(ws_repl, before_repl, can_write=False)
        before_repl.discard()
        assert any("作業フォルダ自体" in v for v in v_repl), v_repl
        assert not any("復元失敗" in v for v in v_repl), v_repl
        assert ws_repl.is_dir() and (ws_repl / "doc.txt").read_text(encoding="utf-8") == "must-survive"

    print("OK: workspace_rollback_suite.py ワークスペース巻き戻し安全性（外部実体非削除・大容量既存保持・作業フォルダ消失復元）合格")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
