"""dev-flow ステップ別ゲート検査（ステップ1〜7）。

使い方:
    python3 skills/dev-flow/scripts/flow_gate.py <記録ファイル> <ステップ番号1-7>

ステップNが完了条件を満たしているかを機械的に検査し、
1つでも不足があれば終了コード1で止める（読み取り専用）。
"""

import re
import sys
from pathlib import Path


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
    return bool(re.search(r"<未記入>|\bTODO\b|\bTBD\b|[（(]?未実施[）)]?|実施予定|\[未確定\]", section))


def main() -> None:
    if len(sys.argv) != 3:
        print("NG: 使い方: python3 skills/dev-flow/scripts/flow_gate.py <記録ファイル> <ステップ番号1-7>")
        sys.exit(1)

    record_path = Path(sys.argv[1])
    try:
        step = int(sys.argv[2])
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
            errors.append(f"{label}: 未記入プレースホルダー（<未記入>/TODO/TBD/未実施/実施予定/[未確定]）が残っています。")
        for term in terms:
            if term not in sec:
                errors.append(f"{label}: 必須項目『{term}』の記載がありません。")
        return sec

    def has_field_value(sec: str, field: str, value: str) -> bool:
        field_pat = rf"(?m)^\s*(?:[-*]\s*)?(?:\*\*)?{re.escape(field)}(?:（[^）\n]*）|\([^)\n]*\))?(?:\*\*)?(?:（[^）\n]*）|\([^)\n]*\))?\s*[:：]\s*(.*?)\s*$"
        vals = [m.group(1).strip() for m in re.finditer(field_pat, sec)]
        return len(vals) == 1 and vals[0] == value

    # ステップ1: グリリング（自律要否＋決定木＋確定条件10枠＋用語定義＋最終合意）
    if step >= 1:
        need_skill(1, "grill-with-docs")
        s1 = need_section_terms(
            "1. グリリング記録",
            ["自律エージェント要否", "要望・困りごと", "技術・運用の確認結果", "確定条件", "用語定義", "共通認識の最終合意"],
            "ステップ1（グリリング）",
        )
        if s1:
            required_slots = (
                "使う人・人数・決裁者",
                "端末・OS",
                "既存ツールと乗り換え・連携可否",
                "AI利用の有無",
                "導入・権限の制約",
                "データ・機密と実物見本の有無",
                "頻度・処理量と正確さ基準",
                "費用の条件（月額上限・初期目安）",
                "希望時期・進め方",
                "安全・禁止事項",
            )
            for slot in required_slots:
                m_slot = re.search(
                    rf"(?m)^\s*-\s*`?{re.escape(slot)}`?\s*[:：]\s*\[([^\]]+)\]\s*(.*)$",
                    s1,
                )
                if not m_slot:
                    errors.append(f"ステップ1（グリリング）: 確定条件の枠『{slot}』が記載されていません。")
                    continue
                tag, body = m_slot.group(1).strip(), m_slot.group(2).strip()
                if tag != "本人確認":
                    errors.append(
                        f"ステップ1（グリリング）: 確定条件『{slot}』が `[本人確認]` になっていません（全枠が埋まるまで平易な言葉で質問を続けてください。AI推測による穴埋めは禁止）。"
                    )
                    continue
                if len(body) < 3:
                    errors.append(f"ステップ1（グリリング）: 確定条件『{slot}』の内容が空または短すぎます。")
                elif re.search(
                    r"<未記入>|\bTODO\b|\bTBD\b|未確認|未確定|未実施|実施予定|未聴取|確認待ち|AI推測|AI推定|一般論で代用|聞き取り省略|分からない|不明",
                    body,
                ):
                    errors.append(
                        f"ステップ1（グリリング）: 確定条件『{slot}』の内容に未確定・推測表現が含まれています。"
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

    # ステップ3: 最小設計と採用部品・体制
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
                "実装体制（展開要否・編集境界）",
            ],
            "ステップ3（最小設計と採用部品・体制）",
            display_heading="3. 最小設計と採用部品・体制",
        )
        if s3 and not has_field_value(s3, "中間報告と追加確認", "確認済み"):
            errors.append(
                "ステップ3（最小設計と採用部品・体制）: 『中間報告と追加確認: 確認済み』の記録がありません。"
            )

    # ステップ4: MVP実装記録
    if step >= 4:
        need_section_terms(
            "4.",
            ["変更・作成ファイル一覧", "実物データ動作確認"],
            "ステップ4（MVP実装）",
            display_heading="4. MVP実装記録",
        )

    # ステップ5: 安全検証・レビュー記録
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
