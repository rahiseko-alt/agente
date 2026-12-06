"""dev-flow ステップ別ゲート検査。

使い方:
    python3 skills/dev-flow/scripts/flow_gate.py <記録ファイル> <ステップ番号1-5>

ステップNが完了条件を満たしているかを機械的に検査し、
1つでも不足があれば終了コード1で止める（読み取り専用）。
"""

import re
import sys
from pathlib import Path


def extract_section(text: str, heading_prefix: str) -> str:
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
                if capturing:
                    captured.append(line)
                continue
            if not capturing:
                if target_re.match(line):
                    capturing = True
                continue
            if re.match(r"^##\s+", line):
                break
            captured.append(line)
        else:
            if capturing:
                captured.append(line)
            m_close = re.match(rf"^\s*{re.escape(fence_char)}{{{fence_len},}}\s*$", line)
            if m_close:
                in_code = False
                fence_char = ""
                fence_len = 0

    return "\n".join(captured).strip()


def has_unfilled_placeholder(section: str) -> bool:
    return bool(re.search(r"<未記入>|\bTODO\b|\bTBD\b|（未実施）|実施予定", section))


def main() -> None:
    if len(sys.argv) != 3:
        print("NG: 使い方: python3 skills/dev-flow/scripts/flow_gate.py <記録ファイル> <ステップ番号1-5>")
        sys.exit(1)

    record_path = Path(sys.argv[1])
    try:
        step = int(sys.argv[2])
    except ValueError:
        print("NG: ステップ番号は 1〜5 の整数で指定してください。")
        sys.exit(1)

    if step < 1 or step > 5:
        print("NG: ステップ番号は 1〜5 の範囲で指定してください。")
        sys.exit(1)

    if not record_path.is_file():
        print(f"NG: 記録ファイルが見つかりません: {record_path}")
        sys.exit(1)

    text = record_path.read_text(encoding="utf-8-sig")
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

    def need_section_terms(heading: str, terms: list[str], label: str) -> str:
        sec = extract_section(text, heading)
        if not sec:
            errors.append(f"『## {heading}』セクションがありません。")
            return ""
        if has_unfilled_placeholder(sec):
            errors.append(f"{label}: 未記入プレースホルダー（<未記入>/TODO/TBD/未実施/実施予定）が残っています。")
        for term in terms:
            if term not in sec:
                errors.append(f"{label}: 必須項目『{term}』の記載がありません。")
        return sec

    # ステップ1: グリリング（決定木＋用語定義＋最終合意）
    if step >= 1:
        need_skill(1, "grill-with-docs")
        s1 = need_section_terms(
            "1. グリリング記録",
            ["要望・困りごと", "技術・運用の確認結果", "用語定義", "共通認識の最終合意"],
            "ステップ1（グリリング）",
        )
        if s1 and not re.search(r"共通認識の最終合意(?:\*\*)?\s*[:：]\s*合意済み", s1):
            errors.append("ステップ1（グリリング）: 『共通認識の最終合意: 合意済み』の記録がありません。")

    # ステップ2: 要件定義
    if step >= 2:
        need_section_terms(
            "2. 要件定義",
            ["目的・ゴール", "対象範囲", "完了条件", "安全境界"],
            "ステップ2（要件定義）",
        )

    # ステップ3: 計画立案 ⇄ OSS・スキル・知見探し（2回調査＋中間報告）＋ モデル配分計画
    if step >= 3:
        need_skill(3, "orchestrate")
        s3 = need_section_terms(
            "3. 計画立案とOSS",
            [
                "探した場所と未確認",
                "検索語",
                "調査対象",
                "OSS",
                "スキル",
                "知見",
                "独立再調査",
                "中間報告と追加確認",
                "採否一覧",
                "計画と調査の往復ログ",
            ],
            "ステップ3（計画立案・OSS・スキル・知見探し）",
        )
        if s3 and not re.search(r"独立再調査(?:\*\*)?\s*[:：]\s*実施済み", s3):
            errors.append("ステップ3（計画立案・調査）: 『独立再調査: 実施済み』の記録がありません。")
        if s3 and not re.search(r"中間報告と追加確認(?:\*\*)?\s*[:：]\s*確認済み", s3):
            errors.append("ステップ3（計画立案・調査）: 『中間報告と追加確認: 確認済み』の記録がありません。")
        need_section_terms(
            "4. 役割別モデル配分・オーケストレーション計画",
            ["指揮者", "調査", "実装", "レビュー", "編集境界"],
            "ステップ3（モデル配分・オーケストレーション計画）",
        )

    # ステップ4: オーケストレーション実行
    if step >= 4:
        need_skill(4, "orchestrate")
        need_section_terms(
            "5. 実行記録",
            ["変更・作成ファイル一覧", "ローカル動作確認"],
            "ステップ4（オーケストレーション実行）",
        )

    # ステップ5: レビュー＆デバッグ
    if step >= 5:
        need_skill(5, "code-review")
        s5 = need_section_terms(
            "6. レビュー・デバッグ記録",
            ["独立レビュー役", "レビュー判定", "デバッグ・検証結果"],
            "ステップ5（レビュー＆デバッグ）",
        )
        if s5 and not re.search(r"レビュー判定(?:\*\*)?\s*[:：]\s*合格", s5):
            errors.append("ステップ5（レビュー＆デバッグ）: 『レビュー判定: 合格』になっていません。")

    if errors:
        print("\n".join(f"NG: {e}" for e in errors))
        sys.exit(1)

    print(f"OK: ステップ{step}のゲート合格（{record_path.name}）")
    sys.exit(0)


if __name__ == "__main__":
    main()
