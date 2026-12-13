"""dev-flow ステップ別ゲート検査（ステップ1〜7）。

使い方:
    python3 skills/dev-flow/scripts/flow_gate.py <記録ファイル> <ステップ番号1-7> [--workspace <実装フォルダ>]

ステップNが完了条件を構造的に満たしているかを機械的に検査し、
1つでも不足・未確定・意味不整合があれば終了コード1で止める（読み取り専用）。
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
import re
import sys

# 第8回監査 C-2 / 第9回監査 R9-C03: 質問形・候補・推測・条件付きの値は本人合意済みの確定値ではない（linq-core.js / chat_backend.py と同一）
TENTATIVE_OR_QUESTION_RE = re.compile(
    r"[?？]|(?:です|ます|でしょう|ません)か(?![A-Za-z0-9一-龯ぁ-んァ-ヶ])|でしょうか|かな(?:[。．、\s]|$)|かもしれ|かも(?:[。．、\s]|$)|候補|案として|見込み|たぶん|多分|おそらく|恐らく|と思(?:う|います|われ)|予想|できれば|なるべく|想定|(?:なら|であれば|だったら)(?:よい|良い|いい|可|OK|ＯＫ|大丈夫)",
    re.IGNORECASE,
)
DEFERRED_OR_UNCERTAIN_RE = re.compile(
    r"(?:決ま|確定|分か|わか|判明|揃|そろ|固ま|まとま)[りる]次第|次第(?:決定|連絡|共有|確定|相談)?|"
    r"(?:確認|検討|調整|相談|調査|稟議|見積(?:もり)?|承認|選定|協議|ヒアリング)(?:中|待ち|予定|の上|のうえ|次第|後)|"
    r"<未記入>|\[未確定\]|(?<!解消・)未確定|\bTODO\b|\bTBD\b|\bN/?A\b|[（(]?未実施[）)]?|実施予定|"
    r"未定|未聴取|未確認|未設定|保留|後日|のちほど|後ほど|別途|要相談|後で相談|あとで相談|後で決め|あとで決め|追って|これから決め|"
    r"AI推測|AI推定|一般論で代用|聞き取り省略|分からない|わからない|不明|おまかせ|お任せ|一任(?:します)?|適当(?:に|で)?|"
    r"何でも(?:よい|いい|可)|どちらでも(?:よい|いい|可)|不問|同上|上記(?:参照|と同じ|の通り)|(?<![ァ-ヶー])仮(?![定名])",
    re.IGNORECASE,
)

BARE_META_STATUS_RE = re.compile(
    r"^(?:確認済(?:み)?|合意済(?:み)?|承認済(?:み)?|聴取済(?:み)?|入力済(?:み)?|設定済(?:み)?|記入済(?:み)?|確定済(?:み)?|"
    r"完了|済(?:み)?|OK|ＯＫ|Yes|YES|はい|了解|承知(?:しました)?|問題なし|異議なし|特になし|なし|無し|あり|有り|同じ|同様|"
    r"[-ー―‐_./／\\?？!！*＊・\s]+)$",
    re.IGNORECASE,
)


def _load_canonical_slots() -> list[tuple[str, re.Pattern[str]]]:
    cur = Path(__file__).resolve().parent
    for parent in (cur, *cur.parents):
        cfg_path = parent / "docs" / "security" / "shared-config.json"
        if cfg_path.is_file():
            data = json.loads(cfg_path.read_text(encoding="utf-8"))
            slots = data.get("requirementSlots") or []
            if len(slots) == 10:
                return [(str(s["name"]), re.compile(str(s["anchorRegex"]), re.IGNORECASE)) for s in slots]
    raise RuntimeError("共通定義（docs/security/shared-config.json の requirementSlots）が見つかりません。")


CANONICAL_SLOTS = _load_canonical_slots()


def extract_section(text: str, heading_prefix: str) -> str:
    """指定見出し配下の本文のみを抽出する（コードブロック内の見出し・偽記述は完全に除外）。"""
    lines = text.splitlines()
    in_code = False
    fence_char = ""
    fence_len = 0
    capturing = False
    captured: list[str] = []
    target_re = re.compile(rf"^##\s+{re.escape(heading_prefix)}.*$")

    for line in lines:
        if not in_code:
            m_open = re.match(r"^\s*(`{3,}|~{3,})", line)
            if m_open:
                fence = m_open.group(1)
                in_code = True
                fence_char = fence[0]
                fence_len = len(fence)
                continue
            if not capturing:
                if target_re.match(line):
                    capturing = True
                continue
            if re.match(r"^##\s+", line):
                break
            captured.append(line)
        else:
            m_close = re.match(rf"^\s*{re.escape(fence_char)}{{{fence_len},}}\s*$", line)
            if m_close:
                in_code = False
                fence_char = ""
                fence_len = 0

    return "\n".join(captured).strip()


def has_unfilled_placeholder(section: str) -> bool:
    return bool(re.search(r"<未記入>|\bTODO\b|\bTBD\b|[（(]?未実施[）)]?|実施予定|\[未確定\]|(?:決ま|確定)[りる]次第|後日決定", section))


def main() -> None:
    ap = argparse.ArgumentParser(add_help=False)
    ap.add_argument("record_file", nargs="?")
    ap.add_argument("step_num", nargs="?")
    ap.add_argument("--workspace", dest="workspace_dir", default=None)
    args, unknown = ap.parse_known_args()

    if unknown or not args.record_file or not args.step_num:
        print("NG: 使い方: python3 skills/dev-flow/scripts/flow_gate.py <記録ファイル> <ステップ番号1-7> [--workspace <実装フォルダ>]")
        sys.exit(1)

    record_path = Path(args.record_file)
    try:
        step = int(args.step_num)
    except ValueError:
        print("NG: ステップ番号は 1〜7 の整数で指定してください。")
        sys.exit(1)

    if step < 1 or step > 7:
        print("NG: ステップ番号は 1〜7 の範囲で指定してください。")
        sys.exit(1)

    if not record_path.is_file():
        print(f"NG: 記録ファイルが見つかりません: {record_path}")
        sys.exit(1)

    try:
        text = record_path.read_text(encoding="utf-8-sig")
    except (UnicodeDecodeError, OSError) as exc:
        print(f"NG: 記録ファイルを UTF-8 テキストとして読み込めません: {exc}")
        sys.exit(1)

    errors: list[str] = []

    skills_sec = extract_section(text, "使用スキル記録")
    if not skills_sec:
        errors.append("『## 使用スキル記録』セクションがありません。")

    def need_skill(step_num: int, skill_name: str) -> None:
        pat = rf"ステップ{step_num}.*{re.escape(skill_name)}.*読み込み済み"
        if not re.search(pat, skills_sec):
            errors.append(
                f"使用スキル記録: ステップ{step_num} の『{skill_name}（読み込み済み）』記録がありません。"
            )

    def need_section_terms(
        heading_prefix: str,
        terms: list[str],
        label: str,
        display_heading: str | None = None,
    ) -> str:
        sec = extract_section(text, heading_prefix)
        if not sec:
            shown = display_heading or heading_prefix
            errors.append(f"『## {shown}』セクションがありません。")
            return ""
        if has_unfilled_placeholder(sec):
            errors.append(f"{label}: 未記入・先送りプレースホルダー（<未記入>/TODO/TBD/未実施/実施予定/[未確定]/決まり次第/後日決定）が残っています。")
        for term in terms:
            if term not in sec:
                errors.append(f"{label}: 必須項目『{term}』の記載がありません。")
        return sec

    def has_field_value(sec: str, field: str, value: str) -> bool:
        field_pat = rf"(?m)^\s*(?:[-*]\s*)?(?:\*\*)?{re.escape(field)}(?:（[^）\n]*）|\([^)\n]*\))?(?:\*\*)?(?:（[^）\n]*）|\([^)\n]*\))?\s*[:：]\s*(.*?)\s*$"
        vals = [m.group(1).strip() for m in re.finditer(field_pat, sec)]
        return len(vals) == 1 and vals[0] == value

    # ステップ1: グリリング（自律要否＋決定木＋確定条件10枠構造契約＋用語定義＋最終合意）
    if step >= 1:
        need_skill(1, "grill-with-docs")
        s1 = need_section_terms(
            "1. グリリング記録",
            ["自律エージェント要否", "要望・困りごと", "技術・運用の確認結果", "確定条件", "用語定義", "共通認識の最終合意"],
            "ステップ1（グリリング）",
        )
        if s1:
            slot_bodies: list[str] = []
            for slot_name, anchor_re in CANONICAL_SLOTS:
                m_slot = re.search(
                    rf"(?m)^\s*-\s*`?{re.escape(slot_name)}`?\s*[:：]\s*\[([^\]]+)\]\s*(.*)$",
                    s1,
                )
                if not m_slot:
                    errors.append(f"ステップ1（グリリング）: 確定条件の枠『{slot_name}』が記載されていません。")
                    continue
                tag, body = m_slot.group(1).strip(), m_slot.group(2).strip()
                if tag != "本人確認":
                    errors.append(
                        f"ステップ1（グリリング）: 確定条件『{slot_name}』が `[本人確認]` になっていません（AI推測による穴埋めは禁止）。"
                    )
                    continue
                if len(body) < 3 or BARE_META_STATUS_RE.match(body):
                    errors.append(
                        f"ステップ1（グリリング）: 確定条件『{slot_name}』が空または状態語のみ（確認済み / OK 等）で具体的な確定値になっていません。"
                    )
                    continue
                if DEFERRED_OR_UNCERTAIN_RE.search(body):
                    errors.append(
                        f"ステップ1（グリリング）: 確定条件『{slot_name}』の内容に未確定・先送り・委任表現が含まれています。"
                    )
                    continue
                if TENTATIVE_OR_QUESTION_RE.search(body):
                    errors.append(
                        f"ステップ1（グリリング）: 確定条件『{slot_name}』が質問形・候補・推測の表現（〜ですか？／候補／想定 等）で、本人が合意した確定値になっていません。"
                    )
                    continue
                if not anchor_re.search(body):
                    errors.append(
                        f"ステップ1（グリリング）: 確定条件『{slot_name}』に該当分野の具体的な確定事実（人数/OS/ツール/金額/安全条件等）が含まれていません。"
                    )
                    continue
                slot_bodies.append(body.lower())

            if len(slot_bodies) == 10:
                counts: dict[str, int] = {}
                for b in slot_bodies:
                    counts[b] = counts.get(b, 0) + 1
                if len(counts) < 7 or max(counts.values()) >= 3:
                    errors.append(
                        "ステップ1（グリリング）: 複数の確定条件枠に同一文言が使い回されており、各枠固有の確定条件になっていません。"
                    )

            if not has_field_value(s1, "共通認識の最終合意", "合意済み"):
                errors.append("ステップ1（グリリング）: 『共通認識の最終合意: 合意済み』の記録がありません。")

    # ステップ2: スパイク・Go/No-Go・MVP要件定義
    if step >= 2:
        s2 = need_section_terms(
            "2.",
            [
                "実物スパイク結果",
                "Go/No-Go判定",
                "目的・ゴール",
                "対象範囲",
                "完了条件",
                "安全境界",
                "利用環境と導入可否",
                "費用と契約境界",
                "決定的処理とAIの境界",
                "要件定義の利用者合意",
            ],
            "ステップ2（スパイク・Go/No-Go・MVP要件定義）",
            display_heading="2. スパイク・Go/No-Go・MVP要件定義",
        )
        if s2:
            s2_verdict = None
            for v in ("Go", "縮小Go", "既存ツール採用", "撤退"):
                if has_field_value(s2, "Go/No-Go判定", v):
                    s2_verdict = v
                    break
            if s2_verdict is None:
                errors.append(
                    "ステップ2（スパイク・Go/No-Go・MVP要件定義）: 『Go/No-Go判定』は Go / 縮小Go / 既存ツール採用 / 撤退 のいずれかを記録してください。"
                )
            elif step >= 3 and s2_verdict not in ("Go", "縮小Go"):
                errors.append(
                    f"ステップ{step}: ステップ2の『Go/No-Go判定』が『{s2_verdict}』のため、ステップ3以降（設計・構築・検証・本運用）へ進むことはできません。"
                )
            if not has_field_value(s2, "要件定義の利用者合意", "合意済み"):
                errors.append(
                    "ステップ2（スパイク・Go/No-Go・MVP要件定義）: 『要件定義の利用者合意: 合意済み』の記録がありません。"
                )
            m_env = re.search(
                r"(?m)^\s*(?:[-*]\s*)?(?:\*\*)?利用環境と導入可否(?:（[^）\n]*）)?(?:\*\*)?(?:（[^）\n]*）)?\s*(?:[:：](?P<inline>.*)|(?P<rest>.*))$",
                s2,
            )
            if not m_env:
                errors.append(
                    "ステップ2（スパイク・Go/No-Go・MVP要件定義）: 『利用環境と導入可否』の項目ブロックが見つかりません。"
                )
            else:
                inline_val = (m_env.group("inline") or m_env.group("rest") or "").strip()
                after_env = s2[m_env.end():]
                next_field = re.search(r"(?m)^\s*[-*]\s*\*\*", after_env)
                block_body = after_env[:next_field.start()] if next_field else after_env
                env_block = f"{inline_val}\n{block_body}"
                if ("確定条件" not in env_block) and not (
                    "端末・OS" in env_block and "導入・権限の制約" in env_block
                ):
                    errors.append(
                        "ステップ2（スパイク・Go/No-Go・MVP要件定義）: 利用環境と導入可否にステップ1の確定条件の本人確認根拠が紐付けられていません。"
                    )

    # ステップ3: 最小設計と採用部品・体制（A-04: 教訓DB先行検索必須）
    if step >= 3:
        need_skill(3, "orchestrate")
        s3 = need_section_terms(
            "3.",
            [
                "フォルダ構成",
                "探した場所と未確認",
                "採否一覧",
                "採用バージョン",
                "中間報告と追加確認",
                "実行時安全設計",
                "教訓DB先行検索",
                "実装体制（展開要否・編集境界）",
            ],
            "ステップ3（最小設計と採用部品・体制）",
            display_heading="3. 最小設計と採用部品・体制",
        )
        if s3 and not has_field_value(s3, "中間報告と追加確認", "確認済み"):
            errors.append(
                "ステップ3（最小設計と採用部品・体制）: 『中間報告と追加確認: 確認済み』の記録がありません。"
            )

    # ステップ4: MVP実装記録（--workspace 指定時は記載ファイルの実在・非空も検証）
    if step >= 4:
        s4 = need_section_terms(
            "4.",
            ["変更・作成ファイル一覧", "実物データ動作確認"],
            "ステップ4（MVP実装）",
            display_heading="4. MVP実装記録",
        )
        if s4 and args.workspace_dir:
            ws = Path(args.workspace_dir)
            listed_files = re.findall(r"^\s*[-*]\s*`([^`\n]+)`\s*[:：]", s4, flags=re.M)
            if not listed_files:
                errors.append("ステップ4（MVP実装）: 『変更・作成ファイル一覧』に `- `パス`: 説明` 形式の記載がありません。")
            ws_resolved = ws.resolve()
            for rel_f in listed_files:
                rel_s = rel_f.strip()
                if (
                    not rel_s
                    or "\\" in rel_s
                    or rel_s.startswith("/")
                    or re.match(r"^[A-Za-z]:", rel_s)
                    or ".." in Path(rel_s).parts
                ):
                    errors.append(f"ステップ4（MVP実装）: 成果物パス『{rel_f}』は不正です（絶対パス・..・バックスラッシュは禁止）。")
                    continue
                fp = ws / rel_s
                try:
                    inside = fp.resolve().is_relative_to(ws_resolved)
                except OSError:
                    inside = False
                if fp.is_symlink() or not inside:
                    errors.append(f"ステップ4（MVP実装）: 成果物『{rel_f}』がシンボリックリンクまたは作業フォルダ外を指しています。")
                    continue
                if not fp.is_file() or fp.stat().st_size == 0:
                    errors.append(f"ステップ4（MVP実装）: 記録された成果物ファイル『{rel_f}』が実在しないか空です。")

    # ステップ5: 安全検証・レビュー記録（A-04: 教訓DB照合・更新確認必須）
    if step >= 5:
        need_skill(5, "code-review")
        s5 = need_section_terms(
            "5.",
            [
                "独立レビュー役",
                "レビュー判定",
                "致命的バッドシナリオ",
                "コードのみブラインドテスト",
                "ブラウザのみブラインドテスト",
                "デバッグ・検証結果",
                "教訓DB照合・更新確認",
            ],
            "ステップ5（安全検証・レビュー）",
            display_heading="5. 安全検証・レビュー記録",
        )
        if s5 and not has_field_value(s5, "レビュー判定", "合格"):
            errors.append("ステップ5（安全検証・レビュー）: 『レビュー判定: 合格』になっていません。")

    # ステップ6: MVP一区切り・実使用確認記録
    if step >= 6:
        s6 = need_section_terms(
            "6.",
            ["実使用確認結果", "フィードバックと修正候補", "MVP区切り判定"],
            "ステップ6（MVP一区切り・実使用確認）",
            display_heading="6. MVP一区切り・実使用確認記録",
        )
        if s6:
            s6_verdict = None
            for v in ("修正ループ", "本運用昇格", "MVP完了", "撤退"):
                if has_field_value(s6, "MVP区切り判定", v):
                    s6_verdict = v
                    break
            if s6_verdict is None:
                errors.append(
                    "ステップ6（MVP一区切り・実使用確認）: 『MVP区切り判定』は 修正ループ / 本運用昇格 / MVP完了 / 撤退 のいずれかを記録してください。"
                )
            elif step >= 7 and s6_verdict != "本運用昇格":
                errors.append(
                    f"ステップ7（本運用・本納品昇格）: ステップ6の『MVP区切り判定』が『{s6_verdict}』のため、ステップ7へ進むことはできません（『本運用昇格』のみ許可）。"
                )

    # ステップ7: 本運用・本納品昇格記録
    if step >= 7:
        s7 = need_section_terms(
            "7.",
            [
                "納品方法・パッケージ",
                "顧客向けマニュアル",
                "ロールバック・オフボーディング",
                "保守・モデル廃止・メモリ棚卸し",
                "マニュアル通りブラウザブラインドテスト",
                "本運用ゲート判定",
            ],
            "ステップ7（本運用・本納品昇格）",
            display_heading="7. 本運用・本納品昇格記録",
        )
        if s7 and not has_field_value(s7, "本運用ゲート判定", "合格"):
            errors.append("ステップ7（本運用・本納品昇格）: 『本運用ゲート判定: 合格』になっていません。")

    if errors:
        print("\n".join(f"NG: {e}" for e in errors))
        sys.exit(1)

    print(f"OK: ステップ{step}のゲート合格（{record_path.name}）")
    sys.exit(0)


if __name__ == "__main__":
    main()
