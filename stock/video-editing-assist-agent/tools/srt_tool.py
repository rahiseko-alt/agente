#!/usr/bin/env python3
"""SRT の連番・タイムコードを機械で照合／復元する小さな道具（Python 標準ライブラリのみ・外部通信なし）。

使い方（このフォルダで実行）:
  python3 tools/srt_tool.py check   元.srt 整形後.srt
      → 件数・連番・タイムコードが1文字も変わっていないか、形式と文字コード（UTF-8・BOMなし）を照合します。
  python3 tools/srt_tool.py restore 元.srt AIの出力.srt 出力先.srt
      → 字幕の本文だけを AI の出力から取り、連番とタイムコードは元ファイルの文字列をそのまま使って
        新しいファイルを作ります（元ファイル・AIの出力は書き換えません。出力先が既にある場合は中止します）。

オプション（check のみ・任意）:
  --max-chars N   1行の文字数が N を超える行を「要確認」として表示（合否には影響しません）
  --max-lines N   1件の行数が N を超える字幕を「要確認」として表示（合否には影響しません）

終了コード: 0 = 合格／作成成功、1 = 不一致・形式エラーあり、2 = 使い方の誤り・ファイルを読めない
"""

from __future__ import annotations

import argparse
import os
import re
import secrets
import sys
from dataclasses import dataclass, field
from pathlib import Path

TIMECODE_RE = re.compile(
    r"^(\d{2,}):([0-5]\d):([0-5]\d),(\d{3}) --> (\d{2,}):([0-5]\d):([0-5]\d),(\d{3})(?:[ \t].*)?$"
)
INDEX_RE = re.compile(r"^\d+$")
MAX_REPORT = 20


@dataclass
class Cue:
    index: str
    timecode: str
    text: list[str]
    line_no: int


@dataclass
class ParsedSrt:
    cues: list[Cue] = field(default_factory=list)
    errors: list[str] = field(default_factory=list)
    has_bom: bool = False
    crlf: bool = False


def _ms(h: str, m: str, s: str, ms: str) -> int:
    return ((int(h) * 60 + int(m)) * 60 + int(s)) * 1000 + int(ms)


def read_srt(path: Path) -> ParsedSrt:
    raw = path.read_bytes()
    res = ParsedSrt()
    if raw.startswith(b"\xef\xbb\xbf"):
        res.has_bom = True
        raw = raw[3:]
    try:
        text = raw.decode("utf-8")
    except UnicodeDecodeError as exc:
        res.errors.append(f"UTF-8 として読めません（{exc.start} バイト目付近）。文字コードを UTF-8 にしてください。")
        return res
    res.crlf = "\r\n" in text
    lines = re.split(r"\r\n|\n|\r", text)
    i = 0
    n = len(lines)
    while i < n:
        if not lines[i].strip():
            i += 1
            continue
        start_line = i + 1
        idx = lines[i]
        if not INDEX_RE.match(idx):
            res.errors.append(f"{start_line}行目: 連番の行であるはずが「{lines[i][:30]}」になっています。")
            return res
        if i + 1 >= n:
            res.errors.append(f"{start_line}行目: 連番 {idx} の次にタイムコード行がありません。")
            return res
        tc = lines[i + 1].rstrip()
        m = TIMECODE_RE.match(tc)
        if not m:
            res.errors.append(
                f"{start_line + 1}行目: タイムコードの形式が正しくありません（HH:MM:SS,mmm --> HH:MM:SS,mmm）: 「{tc[:60]}」"
            )
            return res
        if _ms(*m.group(1, 2, 3, 4)) >= _ms(*m.group(5, 6, 7, 8)):
            res.errors.append(f"{start_line + 1}行目: 開始時刻が終了時刻と同じか後になっています: 「{tc}」")
        j = i + 2
        body: list[str] = []
        while j < n and lines[j].strip():
            body.append(lines[j])
            j += 1
        res.cues.append(Cue(idx, tc, body, start_line))
        i = j
    if not res.cues and not res.errors:
        res.errors.append("字幕が1件も見つかりません（空のファイルか、SRT 形式ではありません）。")
    return res


def _load(path_str: str, label: str) -> ParsedSrt | None:
    p = Path(path_str)
    if not p.is_file():
        print(f"【エラー】{label}が見つかりません: {path_str}")
        return None
    try:
        return read_srt(p)
    except OSError as exc:
        print(f"【エラー】{label}を読めません: {exc}")
        return None


def compare(orig: ParsedSrt, new: ParsedSrt, new_label: str = "整形後") -> list[str]:
    problems: list[str] = []
    if orig.errors:
        problems += [f"元ファイル: {e}" for e in orig.errors]
    if new.errors:
        problems += [f"{new_label}: {e}" for e in new.errors]
    if problems:
        return problems
    if new.has_bom:
        problems.append(f"{new_label}: 先頭に BOM が付いています（UTF-8・BOM なしで保存してください）。")
    if len(orig.cues) != len(new.cues):
        problems.append(f"字幕の件数が違います（元 {len(orig.cues)} 件 → {new_label} {len(new.cues)} 件）。")
    shown = 0
    for k, (a, b) in enumerate(zip(orig.cues, new.cues), start=1):
        if a.index != b.index:
            problems.append(f"{k}件目: 連番が違います（元「{a.index}」→「{b.index}」・{new_label} {b.line_no}行目）。")
            shown += 1
        if a.timecode != b.timecode:
            problems.append(f"{k}件目: タイムコードが違います（元「{a.timecode}」→「{b.timecode}」・{new_label} {b.line_no + 1}行目）。")
            shown += 1
        if shown >= MAX_REPORT:
            problems.append(f"…ほかにも違いがあります（最初の {MAX_REPORT} 件だけ表示しました）。")
            break
    return problems


def cmd_check(args: argparse.Namespace) -> int:
    if args.max_chars < 0 or args.max_lines < 0:
        print("【エラー】--max-chars と --max-lines は 0 以上の整数で指定してください。")
        return 2
    orig = _load(args.original, "元ファイル")
    new = _load(args.edited, "整形後のファイル")
    if orig is None or new is None:
        return 2
    problems = compare(orig, new)
    notes: list[str] = []
    if not problems:
        expected = [str(k) for k in range(1, len(orig.cues) + 1)]
        if [c.index for c in orig.cues] != expected:
            notes.append("元ファイルの連番が 1 から順番になっていません（元のまま維持しています）。【要確認】")
        for k, c in enumerate(new.cues, start=1):
            if not any(t.strip() for t in c.text):
                notes.append(f"{k}件目: 本文が空です。【要確認】")
            if args.max_lines > 0 and len(c.text) > args.max_lines:
                notes.append(f"{k}件目: {len(c.text)} 行あります（目安 {args.max_lines} 行以内）。【要確認】")
            if args.max_chars > 0:
                for t in c.text:
                    if len(t) > args.max_chars:
                        notes.append(f"{k}件目: 「{t[:24]}…」が {len(t)} 文字です（目安 {args.max_chars} 文字以内）。【要確認】")
    if problems:
        print("【不合格】連番・タイムコード・形式の照合で違いが見つかりました。整形後のファイルは使わないでください。")
        for p in problems:
            print(f"  - {p}")
        print("  → 次の一手: python3 tools/srt_tool.py restore 元.srt 整形後.srt 新しい出力名.srt で作り直せる場合があります。")
        return 1
    print(f"【合格】{len(orig.cues)} 件すべてで、連番とタイムコードが元ファイルと1文字も変わっていません（UTF-8・BOM なし）。")
    for nline in notes[:MAX_REPORT]:
        print(f"  - {nline}")
    if len(notes) > MAX_REPORT:
        print(f"  - …ほか {len(notes) - MAX_REPORT} 件の要確認があります。")
    return 0


def cmd_restore(args: argparse.Namespace) -> int:
    src = Path(args.original)
    ai = Path(args.ai_output)
    out = Path(args.output)
    orig = _load(args.original, "元ファイル")
    new = _load(args.ai_output, "AI の出力")
    if orig is None or new is None:
        return 2
    try:
        same = out.resolve() in (src.resolve(), ai.resolve())
    except OSError:
        same = True
    if same:
        print("【中止】出力先が元ファイルまたは AI の出力と同じです。別の名前を指定してください（元ファイルは書き換えません）。")
        return 2
    if os.path.lexists(out) or out.is_symlink():
        print(f"【中止】出力先 {out} は既にあります。上書きはしません。別の名前を指定してください。")
        return 2
    if orig.errors or new.errors:
        for e in orig.errors:
            print(f"  - 元ファイル: {e}")
        for e in new.errors:
            print(f"  - AI の出力: {e}")
        print("【中止】形式エラーのため自動で作り直せません。【要確認】")
        return 1
    if len(orig.cues) != len(new.cues):
        print(
            f"【中止】字幕の件数が違うため（元 {len(orig.cues)} 件 / AI の出力 {len(new.cues)} 件）、"
            "どの本文がどの時間に当たるか機械では決められません。AI に件数を変えずに作り直してもらってください。【要確認】"
        )
        return 1
    nl = "\r\n" if orig.crlf else "\n"
    blocks = []
    for a, b in zip(orig.cues, new.cues):
        blocks.append(nl.join([a.index, a.timecode, *b.text]))
    data = (nl + nl).join(blocks) + nl
    tmp = out.with_name(f".{out.name}.tmp-{os.getpid()}-{secrets.token_hex(6)}")
    try:
        with open(tmp, "x", encoding="utf-8", newline="") as fh:
            fh.write(data)
        try:
            os.link(tmp, out)
        except FileExistsError:
            raise
        except OSError:
            if os.path.lexists(out) or out.is_symlink():
                raise FileExistsError(str(out))
            os.replace(tmp, out)
    except OSError as exc:
        print(f"【中止】出力ファイルを作れませんでした: {exc}")
        return 2
    finally:
        if os.path.lexists(tmp):
            try:
                tmp.unlink()
            except OSError:
                pass
    print(f"【作成】{out} を作りました（本文は AI の出力、連番・タイムコードは元ファイルの文字列のまま）。")
    rechecked = compare(orig, read_srt(out), new_label="作成したファイル")
    if rechecked:
        print("【不合格】作成後の再照合で違いが見つかりました。このファイルは使わないでください。")
        for p in rechecked:
            print(f"  - {p}")
        return 1
    print(f"【合格】作成後の再照合でも {len(orig.cues)} 件すべて一致しました。")
    return 0


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="SRT の連番・タイムコードを機械で照合／復元します。")
    sub = ap.add_subparsers(dest="cmd")
    c = sub.add_parser("check", help="元ファイルと整形後のファイルを照合する")
    c.add_argument("original")
    c.add_argument("edited")
    c.add_argument("--max-chars", type=int, default=0)
    c.add_argument("--max-lines", type=int, default=0)
    r = sub.add_parser("restore", help="連番・タイムコードを元ファイルから戻して新しいファイルを作る")
    r.add_argument("original")
    r.add_argument("ai_output")
    r.add_argument("output")
    args = ap.parse_args(argv)
    if args.cmd == "check":
        return cmd_check(args)
    if args.cmd == "restore":
        return cmd_restore(args)
    ap.print_help()
    return 2


if __name__ == "__main__":
    sys.exit(main())
