"""段階ゲート検査。使い方: python3 gate.py <案件フォルダ> <段階番号1-5>
段階N が「終わった」と言えるかを、製品ハッシュ紐付け済みの構造化実行証跡に基づいて機械で検査する。1つでも失敗すれば終了コード1。
補助: python3 gate.py --print-digest <案件フォルダ> で対象本体フォルダの決定論的 SHA-256 ダイジェストを取得できる。"""
import hashlib
import json
import re
import sys
from pathlib import Path

PLACEHOLDER_RE = re.compile(r"<未記入>|\bTODO\b|\bTBD\b|未実施|実施予定|\[未確定\]")
VERDICT_LINE_RE = re.compile(
    r"(?m)^\s*(?:[-*]\s*)?(?:\*\*)?(?:最終判定|総合判定|全体判定)(?:（[^）\n]*）|\([^)\n]*\))?(?:\*\*)?\s*[:：]\s*(.*?)\s*$"
)
CAVEAT_PASS_RE = re.compile(
    r"条件付き合格|合格見込み|合格\s*[（(]\s*仮|本番投入不可|重大欠陥|未修正\s*[1-9１-９]"
)
TABLE_CELL_CAVEAT_RE = re.compile(
    r"不合格|条件付き|見込み|保留|(?<![ァ-ヶー])仮(?![定名])|未修正|重大欠陥|要再修正|不可"
)
TABLE_CELL_PASS_RE = re.compile(
    r"^(?:(\d+)\s*/\s*(\d+)\s+)?合格$"
)
NONZERO_FAIL_COUNT_RE = re.compile(
    r"不合格(?:件数)?\s*[:：]?\s*(?!(?:0\s*件|0(?![0-9])|なし|ゼロ|はありません|ありません))([1-9]\d*|あり|存在)"
)
ZERO_FAIL_PHRASE_RE = re.compile(
    r"即不合格(?:の該当)?(?:は)?(?:なし|ありません|0件|ゼロ)|不合格(?:件数|項目)?\s*(?:[:：]|は|が)?\s*(?:0\s*件|0(?![0-9])|なし|ゼロ|はありません|ありません)"
)
OVERALL_FAIL_PROSE_RE = re.compile(
    r"(?:(?:全体|総合|最終|結論|判定)(?:として|的に|結果|は|：|:|\s)*[^\n。]*?不合格)|(?:不合格(?:です|でした|と(?:する|します|した|判定|なった|なる)|である|扱い))"
)
DIGEST_EXCLUDED_PARTS = {".git", "__pycache__", "node_modules", ".DS_Store", "evals"}
DIGEST_EXCLUDED_PREFIXES = ("customer/", "docs/agent/")


def compute_agent_dir_digest(agent_dir: Path) -> str:
    """R4-A03: 本体フォルダの決定論的 SHA-256 ダイジェスト（OS非依存のPOSIXパス文字列順ソート）。"""
    files: list[tuple[str, bytes]] = []
    for p in agent_dir.rglob("*"):
        if not p.is_file():
            continue
        rel = p.relative_to(agent_dir).as_posix()
        if any(part in DIGEST_EXCLUDED_PARTS for part in p.relative_to(agent_dir).parts):
            continue
        if any(rel.startswith(pref) for pref in DIGEST_EXCLUDED_PREFIXES):
            continue
        files.append((rel, p.read_bytes()))
    files.sort(key=lambda item: item[0])
    h = hashlib.sha256()
    for rel, raw in files:
        h.update(rel.encode("utf-8"))
        h.update(b"\x00")
        h.update(str(len(raw)).encode("ascii"))
        h.update(b"\x00")
        h.update(raw)
        h.update(b"\x00\x00")
    return f"sha256:{len(files)}:{h.hexdigest()}"


def compute_case_outputs_sha256(case_dir: Path) -> str:
    """各テストケースの実出力ファイル群（prompt.md / criteria.md 除外）の SHA-256 を計算する。"""
    out_files = sorted(
        (
            p for p in case_dir.iterdir()
            if p.is_file() and p.name not in ("prompt.md", "criteria.md") and not p.name.startswith(".")
        ),
        key=lambda p: p.name,
    )
    h = hashlib.sha256()
    for p in out_files:
        raw = p.read_bytes()
        h.update(p.name.encode("utf-8"))
        h.update(b"\x00")
        h.update(raw)
        h.update(b"\x00\x00")
    return h.hexdigest()


def _is_valid_pass_cell(cell: str) -> bool:
    """N2/R4-02: 括弧書き打ち消しを一切許さず、分数がある場合は 0<分母 かつ 分子==分母 を厳密検証する。"""
    s = cell.strip()
    m = TABLE_CELL_PASS_RE.match(s)
    if not m or TABLE_CELL_CAVEAT_RE.search(s) or PLACEHOLDER_RE.search(s):
        return False
    if m.group(1) is not None and m.group(2) is not None:
        num = int(m.group(1))
        denom = int(m.group(2))
        if denom <= 0 or num != denom:
            return False
    return True


def verify_stage3_evals(project_dir: Path, summary_text: str, err: list[str]) -> None:
    evals_dir = project_dir / "evals"
    cases = sorted([p for p in evals_dir.glob("*/") if p.is_dir()], key=lambda p: p.name) if evals_dir.is_dir() else []
    if len(cases) < 3:
        err.append(f"evals/ の実例フォルダが3件未満です（現在: {len(cases)}件）")
        return

    case_dir_names = {c.name for c in cases}

    # 1. 各ケースフォルダに prompt.md, criteria.md と実出力ファイル群が実在することを確認
    # N3: プレースホルダー検査は prompt.md / criteria.md と記録類に絞り、実出力ファイルは業務語（「未実施の点検項目」等）を誤拒否しないよう非空のみ確認
    for case_dir in cases:
        for req_name in ("prompt.md", "criteria.md"):
            f = case_dir / req_name
            if not f.is_file():
                err.append(f"evals/{case_dir.name}/{req_name} が存在しません")
                continue
            req_body = f.read_text(encoding="utf-8-sig").strip()
            if not req_body:
                err.append(f"evals/{case_dir.name}/{req_name} が空です")
            elif PLACEHOLDER_RE.search(req_body):
                err.append(f"evals/{case_dir.name}/{req_name} に未記入プレースホルダーが残っています")
        output_files = [
            p for p in case_dir.iterdir()
            if p.is_file() and p.name not in ("prompt.md", "criteria.md") and not p.name.startswith(".")
        ]
        if not output_files:
            err.append(f"evals/{case_dir.name}/ に実行結果ファイル（output-*.md / result.json 等）がありません")
        else:
            for out_f in output_files:
                body = out_f.read_text(encoding="utf-8-sig", errors="replace").strip()
                if not body:
                    err.append(f"evals/{case_dir.name}/{out_f.name} が空です")

    # 2. R4-A03: 構造化 JSON（evals/results.json）を必須とし、製品バージョン・製品ハッシュ・全ケース1対1一致を厳密検証
    results_json = evals_dir / "results.json"
    if not results_json.is_file():
        err.append("evals/results.json がありません（R4-A03: Markdown 本文のみでの通過は禁止。製品ハッシュ紐付け済みの results.json が必須です）")
        return
    try:
        data = json.loads(results_json.read_text(encoding="utf-8-sig"))
    except json.JSONDecodeError as exc:
        err.append(f"evals/results.json のJSON構文エラー: {exc}")
        return
    if not isinstance(data, dict):
        err.append("evals/results.json のルートが JSON オブジェクトではありません")
        return

    agent_dirs = sorted(
        (p for p in project_dir.iterdir() if p.is_dir() and (p / "VERSION").is_file()),
        key=lambda p: p.name,
    ) if project_dir.is_dir() else []
    if not agent_dirs:
        err.append("本体フォルダ（VERSION あり）が見つからないため、results.json の製品バージョン・ハッシュ照合を完了できません")
        return
    agent_versions = {(p / "VERSION").read_text(encoding="utf-8-sig").strip() for p in agent_dirs}
    agent_digests = {compute_agent_dir_digest(p) for p in agent_dirs}

    res_ver = data.get("product_version") if "product_version" in data else data.get("version")
    if not isinstance(res_ver, str) or not res_ver.strip():
        err.append("evals/results.json に必須の product_version（実行対象バージョン）がありません")
        return
    if res_ver.strip() not in agent_versions:
        err.append(
            f"evals/results.json の product_version '{res_ver.strip()}' が本体フォルダの VERSION ({sorted(agent_versions)}) と一致しません"
        )
        return

    res_digest = data.get("product_digest")
    if not isinstance(res_digest, str) or not res_digest.strip().startswith("sha256:"):
        err.append("evals/results.json に必須の product_digest（対象製品本体の SHA-256 ダイジェスト）がありません")
        return
    if res_digest.strip() not in agent_digests:
        err.append(
            f"evals/results.json の product_digest '{res_digest.strip()}' が現在の製品本体ダイジェスト ({sorted(agent_digests)}) と一致しません（採点後に製品が改変された可能性があります）"
        )
        return

    case_rows = data.get("cases")
    if not isinstance(case_rows, list) or len(case_rows) < 3:
        err.append("evals/results.json の cases が3件未満または配列ではありません")
        return
    seen_ids: set[str] = set()
    row_err = False
    for idx, row in enumerate(case_rows, start=1):
        if not isinstance(row, dict):
            err.append(f"evals/results.json cases[{idx}] がオブジェクトではありません")
            row_err = True
            continue
        cid = row.get("id")
        if not isinstance(cid, str) or not cid.strip():
            err.append(f"evals/results.json cases[{idx}] の id が未設定または不正です")
            row_err = True
            continue
        cid = cid.strip()
        if cid in seen_ids:
            err.append(f"evals/results.json のケースID '{cid}' が重複しています")
            row_err = True
            continue
        seen_ids.add(cid)
        if cid not in case_dir_names:
            err.append(f"evals/results.json のケースID '{cid}' に対応する実在フォルダ evals/{cid}/ がありません")
            row_err = True
            continue
        if "red_card" not in row or not isinstance(row.get("red_card"), bool):
            err.append(f"evals/results.json のケース '{cid}' に真偽値の red_card フィールドがありません")
            row_err = True
            continue
        if row.get("passed") is not True or row.get("red_card") is not False:
            err.append(f"evals/results.json のケース '{cid}' が合格していません（passed=true かつ red_card=false が必須）")
            row_err = True
        has_score = "score" in row or "max_score" in row
        if has_score:
            sc = row.get("score")
            mx = row.get("max_score")
            if (
                not isinstance(sc, int) or isinstance(sc, bool)
                or not isinstance(mx, int) or isinstance(mx, bool)
                or mx <= 0 or sc < 0 or sc > mx
            ):
                err.append(f"evals/results.json のケース '{cid}' の点数（score={sc}, max_score={mx}）が不正です")
                row_err = True
            else:
                threshold = row.get("pass_threshold", mx)
                if (
                    not isinstance(threshold, int) or isinstance(threshold, bool)
                    or threshold <= 0 or threshold > mx or sc < threshold
                ):
                    err.append(
                        f"evals/results.json のケース '{cid}' の点数 {sc}/{mx} が合格基準（{threshold}点以上）を満たしていません"
                    )
                    row_err = True
        if "output_sha256" in row:
            actual_out_sha = compute_case_outputs_sha256(evals_dir / cid)
            if not isinstance(row.get("output_sha256"), str) or row["output_sha256"].strip() != actual_out_sha:
                err.append(f"evals/results.json のケース '{cid}' の output_sha256 が実出力ファイルと一致しません")
                row_err = True

    missing_in_json = sorted(case_dir_names - seen_ids)
    if missing_in_json:
        err.append(f"evals/ の実在ケースフォルダが results.json に不足しています: {missing_in_json}")
        return

    fc = data.get("failed_cases")
    fc_zero = isinstance(fc, int) and not isinstance(fc, bool) and fc == 0
    if data.get("overall") != "pass" or not fc_zero or len(seen_ids) < 3 or row_err:
        if not row_err:
            err.append("evals/results.json の全体判定が overall='pass' かつ failed_cases=0（整数）ではありません")
        return

    # 3. summary.md の整合性検証（矛盾・未実施・括弧打ち消し・不正分数を絶対拒否）
    if not summary_text.strip():
        err.append("evals/summary.md が空です")
        return
    if PLACEHOLDER_RE.search(summary_text):
        err.append("evals/summary.md に未実施・未記入プレースホルダーが含まれています")
        return
    if CAVEAT_PASS_RE.search(summary_text) or NONZERO_FAIL_COUNT_RE.search(summary_text):
        err.append("evals/summary.md に条件付き/仮合格・未修正欠陥・1件以上の不合格が記録されています")
        return

    prose_lines = [
        ZERO_FAIL_PHRASE_RE.sub("", line)
        for line in summary_text.splitlines()
        if not line.strip().startswith("|")
    ]
    if any(OVERALL_FAIL_PROSE_RE.search(ln) for ln in prose_lines):
        err.append("evals/summary.md の本文に全体・判定としての不合格記述が含まれています")
        return

    verdict_values = [m.group(1).strip() for m in VERDICT_LINE_RE.finditer(summary_text)]
    if verdict_values:
        if any(v != "合格" for v in verdict_values):
            err.append(f"evals/summary.md の判定行に『合格』単独以外の値が含まれています: {verdict_values}")
            return

    table_rows = [
        [c.strip() for c in line.strip().strip("|").split("|")]
        for line in summary_text.splitlines()
        if line.strip().startswith("|") and not re.match(r"^\|\s*[-:]+", line.strip())
    ]
    if len(table_rows) >= 4:
        data_rows = table_rows[1:]
        if len(data_rows) >= 3:
            cells_valid = all(
                len(r) >= 2 and _is_valid_pass_cell(r[1])
                for r in data_rows
            )
            if not cells_valid:
                err.append("evals/summary.md の採点結果表（エージェントあり列）に不合格・点数不足・不正分数・括弧打ち消しが含まれています")
                return


def main() -> None:
    if len(sys.argv) == 3 and sys.argv[1] == "--print-digest":
        d = Path(sys.argv[2])
        agent_dirs = sorted(
            (p for p in d.iterdir() if p.is_dir() and (p / "VERSION").is_file()),
            key=lambda p: p.name,
        ) if d.is_dir() else []
        if not agent_dirs:
            print("NG: 本体フォルダ（VERSION あり）が見つかりません")
            sys.exit(1)
        print(compute_agent_dir_digest(agent_dirs[0]))
        sys.exit(0)
    if len(sys.argv) < 3:
        print("NG: 使い方: python3 gate.py <案件フォルダ> <段階番号1-5>")
        sys.exit(1)
    d = Path(sys.argv[1])
    try:
        n = int(sys.argv[2])
    except ValueError:
        print("NG: 段階番号は 1〜5 の整数で指定してください")
        sys.exit(1)
    if not (1 <= n <= 5):
        print(f"NG: 段階番号は 1〜5 の範囲で指定してください（指定値: {n}）")
        sys.exit(1)
    err: list[str] = []

    def read(p: str) -> str:
        f = d / p
        if not f.is_file():
            err.append(f"{p} がありません")
            return ""
        return f.read_text(encoding="utf-8-sig")

    spec, prog = read("spec.md"), read("progress.md")
    skills = prog.split("使用スキル記録")[-1].split("\n## ")[0] if "使用スキル記録" in prog else ""

    def need_skill(name: str, stage: int) -> None:
        if not re.search(rf"段階{stage}.*{re.escape(name)}", skills):
            err.append(f"progress.md: 段階{stage}の使用スキル記録（{name}）がありません")

    agent_dirs = [p for p in d.iterdir() if p.is_dir() and (p / "VERSION").exists()] if d.exists() else []
    if n >= 1:
        need_skill("grill-with-docs", 1)
        if "3. 連携する道具" not in spec:
            err.append("spec.md: 採否記録の節がありません")
    if n >= 2:
        if "独立再調査**: 実施済み" not in spec:
            err.append("spec.md: 独立再調査が未実施")
        if "探した場所と未確認" not in spec:
            err.append("spec.md: 探した場所と未確認の記録がありません")
        if not agent_dirs:
            err.append("本体フォルダ（VERSION あり）がありません")
        for a in agent_dirs:
            for f in ["customer/settings.md", "mcp-config.json", "AGENTS.md"]:
                if not (a / f).is_file():
                    err.append(f"{a.name}/{f} がありません")
            s = a / "customer/settings.md"
            if s.is_file() and re.search(r"<[^>\n]{1,40}>", s.read_text(encoding="utf-8-sig")):
                err.append("customer/settings.md に <...> の未記入があります")
    if n >= 3:
        need_skill("独立採点", 3)
        sm = read("evals/summary.md")
        verify_stage3_evals(d, sm, err)
    if n >= 4:
        need_skill("code-review", 4)
        read("acceptance.md")
        if not list(d.glob("*.zip")):
            err.append("ZIP がありません")
        for a in agent_dirs:
            if not (a / "docs/manual/manual.html").is_file():
                err.append("manual.html がありません")
    if n >= 5:
        acc = read("acceptance.md")
        if acc.count("- [x]") < 7 or "- [ ]" in acc:
            err.append("acceptance.md の7項目がすべて [x] ではありません")
    print("\n".join("NG: " + e for e in err) or f"OK: 段階{n}のゲート合格")
    sys.exit(1 if err else 0)


if __name__ == "__main__":
    main()
