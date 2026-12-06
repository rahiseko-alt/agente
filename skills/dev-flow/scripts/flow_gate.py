"""dev-flow ステップ別ゲート検査（ステップ1〜6）。

使い方:
    python3 skills/dev-flow/scripts/flow_gate.py <記録ファイル> <ステップ番号1-6>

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
    return bool(re.search(r"<未記入>|\bTODO\b|\bTBD\b|[（(]?未実施[）)]?|実施予定", section))


def main() -> None:
    if len(sys.argv) != 3:
        print("NG: 使い方: python3 skills/dev-flow/scripts/flow_gate.py <記録ファイル> <ステップ番号1-6>")
        sys.exit(1)

    record_path = Path(sys.argv[1])
    try:
        step = int(sys.argv[2])
    except ValueError:
        print("NG: ステップ番号は 1〜6 の整数で指定してください。")
        sys.exit(1)

    if step < 1 or step > 6:
        print("NG: ステップ番号は 1〜6 の範囲で指定してください。")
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

    def has_field_value(sec: str, field: str, value: str) -> bool:
        pat = rf"(?m)^\s*(?:[-*]\s*)?(?:\*\*)?{re.escape(field)}(?:\*\*)?\s*[:：]\s*{re.escape(value)}(?:\b|$|[\s（(])"
        return bool(re.search(pat, sec))

    # ステップ1: グリリング（自律要否＋決定木＋用語定義＋最終合意）
    if step >= 1:
        need_skill(1, "grill-with-docs")
        s1 = need_section_terms(
            "1. グリリング記録",
            ["自律エージェント要否", "要望・困りごと", "技術・運用の確認結果", "用語定義", "共通認識の最終合意"],
            "ステップ1（グリリング）",
        )
        if s1 and not has_field_value(s1, "共通認識の最終合意", "合意済み"):
            errors.append("ステップ1（グリリング）: 『共通認識の最終合意: 合意済み』の記録がありません。")

    # ステップ2: 要件定義（導入可否・契約境界・コスト・決定的境界の上流ロック）
    if step >= 2:
        need_section_terms(
            "2. 要件定義",
            [
                "目的・ゴール",
                "対象範囲",
                "完了条件",
                "安全境界",
                "顧客環境と導入可否",
                "開発と本番の契約境界",
                "ランニングコストと責任分界点",
                "決定的処理とLLMの境界",
            ],
            "ステップ2（要件定義）",
        )

    # ステップ3: 計画立案 ⇄ OSS・スキル・知見探し（2回調査＋中間報告）＋ 設計・オーケストレーション確定
    if step >= 3:
        need_skill(3, "orchestrate")
        s3 = need_section_terms(
            "3. 計画立案とOSS",
            [
                "フォルダ構成",
                "探した場所と未確認",
                "検索語",
                "調査対象",
                "OSS",
                "スキル",
                "知見",
                "独立再調査",
                "中間報告と追加確認",
                "採否一覧",
                "採用バージョン",
                "顧客導入可否",
                "コンテキスト・実行時安全設計",
                "計画と調査の往復ログ",
            ],
            "ステップ3（計画立案・調査・設計）",
        )
        if s3 and not has_field_value(s3, "独立再調査", "実施済み"):
            errors.append("ステップ3（計画立案・調査）: 『独立再調査: 実施済み』の記録がありません。")
        if s3 and not has_field_value(s3, "中間報告と追加確認", "確認済み"):
            errors.append("ステップ3（計画立案・調査）: 『中間報告と追加確認: 確認済み』の記録がありません。")
        need_section_terms(
            "4. 役割別モデル配分・オーケストレーション計画",
            ["展開要否", "専任", "動的", "指揮者", "調査", "実装", "レビュー", "依存順", "編集境界", "失敗時ルール"],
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

    # ステップ5: 独立レビュー＆二面ブラインドデバッグ（致命的バッドシナリオ）
    if step >= 5:
        need_skill(5, "code-review")
        s5 = need_section_terms(
            "6. レビュー・デバッグ記録",
            [
                "独立レビュー役",
                "レビュー判定",
                "致命的バッドシナリオ",
                "コードのみブラインドテスト",
                "ブラウザのみブラインドテスト",
                "デバッグ・検証結果",
            ],
            "ステップ5（レビュー＆デバッグ）",
        )
        if s5 and not has_field_value(s5, "レビュー判定", "合格"):
            errors.append("ステップ5（レビュー＆デバッグ）: 『レビュー判定: 合格』になっていません。")

    # ステップ6: 納品準備・マニュアル作成・保守／撤収準備
    if step >= 6:
        s6 = need_section_terms(
            "7. 納品・マニュアル・保守準備記録",
            [
                "納品方法・パッケージ",
                "顧客向けマニュアル",
                "ロールバック・オフボーディング",
                "保守・モデル廃止・メモリ棚卸し",
                "マニュアル通りブラウザブラインドテスト",
                "納品ゲート判定",
            ],
            "ステップ6（納品・マニュアル・保守準備）",
        )
        if s6 and not has_field_value(s6, "納品ゲート判定", "合格"):
            errors.append("ステップ6（納品・マニュアル・保守準備）: 『納品ゲート判定: 合格』になっていません。")

    if errors:
        print("\n".join(f"NG: {e}" for e in errors))
        sys.exit(1)

    print(f"OK: ステップ{step}のゲート合格（{record_path.name}）")
    sys.exit(0)


if __name__ == "__main__":
    main()
