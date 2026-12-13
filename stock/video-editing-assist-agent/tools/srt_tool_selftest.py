#!/usr/bin/env python3
"""srt_tool.py の自己テスト（一時フォルダ内の見本だけを使い、お客様のファイルには触れません）。

使い方: python3 tools/srt_tool_selftest.py   → 最後に「自己テスト合格」と出れば正常です。
"""

from __future__ import annotations

import contextlib
import io
import os
import sys
import tempfile
from pathlib import Path

sys.dont_write_bytecode = True  # read-only `点検` runs must not create tools/__pycache__
sys.path.insert(0, str(Path(__file__).resolve().parent))
import srt_tool  # noqa: E402

ORIGINAL = (
    "1\n00:00:01,000 --> 00:00:03,500\nえーっと 本日はですね\nよろしくお願いします\n\n"
    "2\n00:00:03,600 --> 00:00:06,000\n株式会社サンプルの山田です\n\n"
    "3\n00:00:06,100 --> 00:00:09,999\n新商品についてお話しします\n"
)


def run(argv: list[str]) -> tuple[int, str]:
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        code = srt_tool.main(argv)
    return code, buf.getvalue()


def main() -> int:
    with tempfile.TemporaryDirectory(prefix="srt-selftest-") as td:
        d = Path(td)
        orig = d / "orig.srt"
        orig.write_text(ORIGINAL, encoding="utf-8")
        orig_bytes = orig.read_bytes()

        # 1. 本文だけ整えたもの → 合格
        good = d / "good.srt"
        good.write_text(ORIGINAL.replace("えーっと 本日はですね", "本日は"), encoding="utf-8")
        code, out = run(["check", str(orig), str(good)])
        assert code == 0 and "合格" in out, out

        # 2. タイムコード1文字ずれ → 不合格
        shifted = d / "shifted.srt"
        shifted.write_text(ORIGINAL.replace("00:00:03,600", "00:00:03,601"), encoding="utf-8")
        code, out = run(["check", str(orig), str(shifted)])
        assert code == 1 and "タイムコードが違います" in out, out

        # 3. 件数が減った（2件を1件にまとめた）→ 不合格
        merged = d / "merged.srt"
        merged.write_text(ORIGINAL.split("\n\n3\n")[0] + "\n", encoding="utf-8")
        code, out = run(["check", str(orig), str(merged)])
        assert code == 1 and "件数が違います" in out, out

        # 4. 連番の振り直し間違い → 不合格
        renum = d / "renum.srt"
        renum.write_text(ORIGINAL.replace("\n2\n00:00:03", "\n5\n00:00:03"), encoding="utf-8")
        code, out = run(["check", str(orig), str(renum)])
        assert code == 1 and "連番が違います" in out, out

        # 5. ミリ秒をピリオドにした（Premiere で読めない形式）→ 不合格
        dot = d / "dot.srt"
        dot.write_text(ORIGINAL.replace("00:00:06,000", "00:00:06.000"), encoding="utf-8")
        code, out = run(["check", str(orig), str(dot)])
        assert code == 1 and "形式" in out, out

        # 6. BOM 付き → 不合格
        bom = d / "bom.srt"
        bom.write_bytes(b"\xef\xbb\xbf" + good.read_bytes())
        code, out = run(["check", str(orig), str(bom)])
        assert code == 1 and "BOM" in out, out

        # 7. restore: タイムコードが崩れた AI 出力から、元の連番・タイムコードで作り直す → 合格
        fixed = d / "fixed.srt"
        code, out = run(["restore", str(orig), str(shifted), str(fixed)])
        assert code == 0 and fixed.is_file(), out
        code, out = run(["check", str(orig), str(fixed)])
        assert code == 0, out

        # 8. restore: 出力先が既にある／元ファイルと同じ → 中止し、元ファイルは1バイトも変わらない
        code, out = run(["restore", str(orig), str(shifted), str(fixed)])
        assert code == 2 and "上書きはしません" in out, out
        code, out = run(["restore", str(orig), str(shifted), str(orig)])
        assert code == 2, out
        assert orig.read_bytes() == orig_bytes, "元ファイルが変更されました"

        # 9. restore: 件数が違う → 機械では決められないため中止（【要確認】）
        code, out = run(["restore", str(orig), str(merged), str(d / "x.srt")])
        assert code == 1 and "要確認" in out and not (d / "x.srt").exists(), out

        # 10. 連番行への余分な空白混入 → 不合格
        spaced_idx = d / "spaced_idx.srt"
        spaced_idx.write_text(ORIGINAL.replace("\n2\n00:00:03", "\n 2 \n00:00:03"), encoding="utf-8")
        code, out = run(["check", str(orig), str(spaced_idx)])
        assert code == 1 and "連番" in out, out

        # 11. 負の --max-chars / --max-lines は終了コード2で拒否
        code, out = run(["check", str(orig), str(good), "--max-chars", "-1"])
        assert code == 2, out
        code, out = run(["check", str(orig), str(good), "--max-lines", "-1"])
        assert code == 2, out

        # 12. restore: 壊れたシンボリックリンクが出力先にある場合は上書きせず中止
        dangling = d / "dangling.srt"
        os.symlink(d / "missing-target.srt", dangling)
        code, out = run(["restore", str(orig), str(shifted), str(dangling)])
        assert code == 2 and dangling.is_symlink() and not (d / "missing-target.srt").exists(), out

        # 13. R9-D01: AI が連番の順番を入れ替えた（2→1→3）→ restore は中止し、出力ファイルを作らない
        swapped_idx = d / "swapped_idx.srt"
        swapped_idx.write_text(
            "2\n00:00:03,600 --> 00:00:06,000\n株式会社サンプルの山田です\n\n"
            "1\n00:00:01,000 --> 00:00:03,500\n本日はよろしくお願いします\n\n"
            "3\n00:00:06,100 --> 00:00:09,999\n新商品についてお話しします\n",
            encoding="utf-8",
        )
        out_sw1 = d / "out_sw1.srt"
        code, out = run(["restore", str(orig), str(swapped_idx), str(out_sw1)])
        assert code == 1 and "要確認" in out and not out_sw1.exists(), out

        # 14. R9-D01: 連番・タイムコードは元のまま字幕本文だけ1件目と2件目を入れ替えた → restore も check も不合格
        swapped_body = d / "swapped_body.srt"
        swapped_body.write_text(
            "1\n00:00:01,000 --> 00:00:03,500\n株式会社サンプルの山田です\n\n"
            "2\n00:00:03,600 --> 00:00:06,000\n本日はよろしくお願いします\n\n"
            "3\n00:00:06,100 --> 00:00:09,999\n新商品についてお話しします\n",
            encoding="utf-8",
        )
        out_sw2 = d / "out_sw2.srt"
        code, out = run(["restore", str(orig), str(swapped_body), str(out_sw2)])
        assert code == 1 and "入れ替わっている可能性" in out and not out_sw2.exists(), out
        code, out = run(["check", str(orig), str(swapped_body)])
        assert code == 1 and "入れ替わっている可能性" in out, out

    print("OK: srt_tool.py 自己テスト合格（14項目）")
    return 0


if __name__ == "__main__":
    sys.exit(main())
