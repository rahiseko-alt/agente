"""段階ゲート検査。
使い方:
  python3 gate.py <案件フォルダ> <段階番号1-5> [--agent-dir <本体フォルダ>]
  python3 gate.py --print-digest <案件フォルダまたは本体フォルダ>

段階N が「終わった」と言えるかを、製品ハッシュ・実出力SHA-256・80%以上閾値・ZIP実構造検証・UAT日付/未記入不在検証に基づいて機械で検査する。1つでも失敗すれば終了コード1。
"""
from __future__ import annotations

import argparse
from datetime import date, datetime, timedelta, timezone
import hashlib
import json
import math
from pathlib import Path
import re
import stat
import sys

PLACEHOLDER_RE = re.compile(
    r"<未記入>|\bTODO\b|\bTBD\b|未実施|実施予定|\[未確定\]|(?:決ま|確定)[りる]次第|後日決定|未確認の端末"
)
UAT_UNFILLED_RE = re.compile(
    r"<[^>\n]{1,40}>|\bTODO\b|\bTBD\b|未実施|未確認|未記入|実施予定|確認待ち|保留|(?:決ま|確定)[りる]次第|後日"
)
VERDICT_LINE_RE = re.compile(
    r"(?m)^\s*(?:[-*]\s*)?(?:\*\*)?(?:最終判定|総合判定|全体判定)(?:（[^）\n]*）|\([^)\n]*\))?(?:\*\*)?\s*[:：]\s*(.*?)\s*$"
)
CAVEAT_PASS_RE = re.compile(
    r"条件付き合格|合格見込み|合格\s*[（(]\s*仮|本番投入不可|納品不可|重大欠陥|要(?:再)?修正|未修正\s*[1-9１-９]"
)
TABLE_CELL_CAVEAT_RE = re.compile(
    r"不合格|条件付き|見込み|保留|(?<![ァ-ヶー])仮(?![定名])|未修正|重大欠陥|要(?:再)?修正|不可"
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
# customer/・docs/agent/ = 顧客保護領域。evidence/・操作フロー.md = stock/ 管理用の付帯資料（納品 ZIP には入れない）
DIGEST_EXCLUDED_PREFIXES = ("customer/", "docs/agent/", "evidence/")
DIGEST_EXCLUDED_ROOT_FILES = {"操作フロー.md"}
MIN_SUBSTANTIVE_OUTPUT_CHARS = 12


def _digest_included(rel: str) -> bool:
    parts = rel.split("/")
    if any(part in DIGEST_EXCLUDED_PARTS for part in parts):
        return False
    if any(rel.startswith(pref) for pref in DIGEST_EXCLUDED_PREFIXES):
        return False
    return rel not in DIGEST_EXCLUDED_ROOT_FILES


def _digest_of_entries(files: list[tuple[str, bytes]]) -> str:
    files = sorted(files, key=lambda item: item[0])
    h = hashlib.sha256()
    for rel, raw in files:
        h.update(rel.encode("utf-8"))
        h.update(b"\x00")
        h.update(str(len(raw)).encode("ascii"))
        h.update(b"\x00")
        h.update(raw)
        h.update(b"\x00\x00")
    return f"sha256:{len(files)}:{h.hexdigest()}"


def compute_agent_dir_digest(agent_dir: Path) -> str:
    """R4-A03: 本体フォルダの決定論的 SHA-256 ダイジェスト（OS非依存のPOSIXパス文字列順ソート）。"""
    files: list[tuple[str, bytes]] = []
    for p in agent_dir.rglob("*"):
        if not p.is_file():
            continue
        rel = p.relative_to(agent_dir).as_posix()
        if _digest_included(rel):
            files.append((rel, p.read_bytes()))
    return _digest_of_entries(files)


def compute_zip_product_digest(zip_path: Path) -> str:
    """第8回監査 C-6: 納品 ZIP の中身から、compute_agent_dir_digest と同じ規則でダイジェストを計算する。
    ZIP 内の全ファイルが1つの安全な最上位フォルダ配下にある場合のみその1階層を取り除いて比較する（展開はしない）。
    前提: ヘッダサイズと CRC を二重偽装した ZIP 爆弾への生ストリーム検査は verify_agent_repo.verify_zip_archive を先に通すこと。"""
    import zipfile

    MAX_ZIP_ENTRIES = 2000
    MAX_UNCOMPRESSED_BYTES = 100 * 1024 * 1024  # 100 MB

    with zipfile.ZipFile(zip_path) as zf:
        infos = zf.infolist()
        if not infos:
            raise ValueError("ZIP が空です")
        if len(infos) > MAX_ZIP_ENTRIES:
            raise ValueError(f"ZIP のエントリ数が上限（{MAX_ZIP_ENTRIES}件）を超えています: {len(infos)}")
        if sum(i.file_size for i in infos) > MAX_UNCOMPRESSED_BYTES or sum(i.compress_size for i in infos) > MAX_UNCOMPRESSED_BYTES:
            raise ValueError("ZIP のサイズが上限（100MB）を超えています")

        # Validate EVERY entry (including directories) BEFORE checking single top-folder stripping
        for info in infos:
            name = info.filename
            norm = name.replace("\\", "/")
            if info.flag_bits & 0x1:
                raise ValueError(f"ZIP 内に暗号化エントリが含まれています: {name}")
            if stat.S_ISLNK((info.external_attr >> 16) & 0o170000):
                raise ValueError(f"ZIP 内にシンボリックリンクが含まれています: {name}")
            if "\x00" in norm or norm.startswith("/") or re.match(r"^[A-Za-z]:", norm) or ".." in norm.split("/"):
                raise ValueError(f"ZIP 内に危険なパスがあります: {name}")

        file_infos = [i for i in infos if not i.is_dir()]
        names = [i.filename.replace("\\", "/") for i in file_infos]
        tops = {n.split("/", 1)[0] for n in names}
        top_seg = next(iter(tops)) if len(tops) == 1 else ""
        strip_top = bool(
            names
            and len(tops) == 1
            and all("/" in n for n in names)
            and top_seg not in ("", ".", "..")
            and ":" not in top_seg
        )
        seen_rels: set[str] = set()
        files: list[tuple[str, bytes]] = []
        actual_total = 0
        for info, name in zip(file_infos, names):
            rel = name.split("/", 1)[1] if strip_top else name
            if not rel or rel.startswith("/") or re.match(r"^[A-Za-z]:", rel) or ".." in rel.split("/") or rel in seen_rels:
                raise ValueError(f"ZIP 内に不正または重複するパスがあります: {name}")
            seen_rels.add(rel)
            if _digest_included(rel):
                chunks: list[bytes] = []
                with zf.open(info, "r") as zfh:
                    while True:
                        buf = zfh.read(65536)
                        if not buf:
                            break
                        actual_total += len(buf)
                        if actual_total > MAX_UNCOMPRESSED_BYTES:
                            raise ValueError("ZIP の展開サイズが上限（100MB）を超えています")
                        chunks.append(buf)
                files.append((rel, b"".join(chunks)))
    return _digest_of_entries(files)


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


def _sha256_file(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def _is_valid_pass_cell(cell: str) -> bool:
    """括弧書き打ち消しを一切許さず、分数がある場合は 0<分母 かつ 分母の80%以上（切り上げ）〜分母以下を厳密検証する（results.json の80%基準と一致）。"""
    s = cell.strip()
    m = TABLE_CELL_PASS_RE.match(s)
    if not m or TABLE_CELL_CAVEAT_RE.search(s) or PLACEHOLDER_RE.search(s):
        return False
    if m.group(1) is not None and m.group(2) is not None:
        num = int(m.group(1))
        denom = int(m.group(2))
        if denom <= 0:
            return False
        min_req = max(1, math.ceil(denom * 0.8))
        if not (min_req <= num <= denom):
            return False
    return True


def _resolve_agent_dirs(project_dir: Path, explicit_agent_dir: str | None = None) -> list[Path]:
    if explicit_agent_dir:
        p = Path(explicit_agent_dir).resolve()
        return [p] if p.is_dir() and (p / "VERSION").is_file() else []
    if project_dir.is_dir() and (project_dir / "VERSION").is_file():
        return [project_dir]
    if not project_dir.is_dir():
        return []
    return sorted(
        (p for p in project_dir.iterdir() if p.is_dir() and (p / "VERSION").is_file()),
        key=lambda p: p.name,
    )


def verify_stage3_evals(project_dir: Path, agent_dirs: list[Path], summary_text: str, err: list[str]) -> None:
    evals_dir = project_dir / "evals"
    cases = sorted([p for p in evals_dir.glob("*/") if p.is_dir()], key=lambda p: p.name) if evals_dir.is_dir() else []
    if len(cases) < 3:
        err.append(f"evals/ の実例フォルダが3件未満です（現在: {len(cases)}件）")
        return

    case_dir_names = {c.name for c in cases}

    # 1. 各ケースフォルダに prompt.md, criteria.md と実質内容を伴う出力ファイル群が実在することを確認（1文字ダミー等を拒否）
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
            err.append(f"evals/{case_dir.name}/ に実行結果ファイル（output-with-agent.md 等）がありません")
        else:
            for out_f in output_files:
                body = out_f.read_text(encoding="utf-8-sig", errors="replace").strip()
                if not body:
                    err.append(f"evals/{case_dir.name}/{out_f.name} が空です")
                elif len(body) < MIN_SUBSTANTIVE_OUTPUT_CHARS:
                    err.append(
                        f"evals/{case_dir.name}/{out_f.name} の出力内容が短すぎます（ダミー出力の疑い: {len(body)}文字 < {MIN_SUBSTANTIVE_OUTPUT_CHARS}文字）"
                    )

    # 2. C-4 / P0: 構造化実行証跡 JSON（evals/results.json）の厳密検証（output_sha256・score/max_score・80%以上閾値・製品ダイジェスト必須）
    results_json = evals_dir / "results.json"
    if not results_json.is_file():
        err.append("evals/results.json がありません（製品ハッシュおよび実出力SHA-256紐付け済みの results.json が必須です）")
        return
    try:
        data = json.loads(results_json.read_text(encoding="utf-8-sig"))
    except json.JSONDecodeError as exc:
        err.append(f"evals/results.json のJSON構文エラー: {exc}")
        return
    if not isinstance(data, dict):
        err.append("evals/results.json のルートが JSON オブジェクトではありません")
        return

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

    if "evaluated_at" in data:
        ev_at = str(data.get("evaluated_at") or "").strip()
        try:
            dt = datetime.fromisoformat(ev_at.replace("Z", "+00:00"))
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone.utc)
            if dt > datetime.now(timezone.utc) + timedelta(minutes=5):
                err.append(f"evals/results.json の evaluated_at '{ev_at}' が未来日時になっています")
                return
        except ValueError:
            err.append(f"evals/results.json の evaluated_at '{ev_at}' が有効なISO日時形式ではありません")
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

        # C-4: score & max_score are MANDATORY (no scoreless pass-only bypass), and pass_threshold cannot be lowered below 80% of max_score
        sc = row.get("score")
        mx = row.get("max_score")
        if (
            not isinstance(sc, int) or isinstance(sc, bool)
            or not isinstance(mx, int) or isinstance(mx, bool)
            or mx <= 0 or sc < 0 or sc > mx
        ):
            err.append(f"evals/results.json のケース '{cid}' に有効な整数点数（score / max_score）がありません（score={sc}, max_score={mx}）")
            row_err = True
        else:
            min_allowed_threshold = max(1, math.ceil(mx * 0.8))
            threshold = row.get("pass_threshold", mx)
            if (
                not isinstance(threshold, int) or isinstance(threshold, bool)
                or threshold < min_allowed_threshold or threshold > mx or sc < threshold
            ):
                err.append(
                    f"evals/results.json のケース '{cid}' の点数 {sc}/{mx}（基準 {threshold}、最低許容基準 {min_allowed_threshold}点＝80%以上）が合格基準を満たしていません"
                )
                row_err = True

        # C-4: output_sha256 is MANDATORY so results.json is cryptographically bound to actual case output files
        actual_out_sha = compute_case_outputs_sha256(evals_dir / cid)
        rec_out_sha = row.get("output_sha256")
        if not isinstance(rec_out_sha, str) or rec_out_sha.strip() != actual_out_sha:
            err.append(
                f"evals/results.json のケース '{cid}' に必須の output_sha256 が無いか実出力ファイルと一致しません"
            )
            row_err = True

        # 第8回監査 C-6: prompt_sha256 / criteria_sha256 are MANDATORY (bind the score to the exact input & rubric)
        for fname, key in (("prompt.md", "prompt_sha256"), ("criteria.md", "criteria_sha256")):
            f_path = evals_dir / cid / fname
            rec_sha = row.get(key)
            if not isinstance(rec_sha, str) or not f_path.is_file() or rec_sha.strip() != _sha256_file(f_path):
                err.append(f"evals/results.json のケース '{cid}' に必須の {key} が無いか {fname} と一致しません")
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

    # 3. summary.md の整合性検証（矛盾・未実施・括弧打ち消し・空疎1行文の拒否）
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
    if verdict_values and any(v != "合格" for v in verdict_values):
        err.append(f"evals/summary.md の判定行に『合格』単独以外の値が含まれています: {verdict_values}")
        return

    table_rows = [
        [c.strip() for c in line.strip().strip("|").split("|")]
        for line in summary_text.splitlines()
        if line.strip().startswith("|") and not re.match(r"^\|\s*[-:]+", line.strip())
    ]
    has_valid_table = False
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
            has_valid_table = True

    # C-4: Reject vacuous summary.md that contains neither an explicit `最終判定: 合格` line nor a valid >=3-case score table
    if not verdict_values and not has_valid_table:
        err.append("evals/summary.md に『最終判定: 合格』行または3ケース以上の採点結果表がありません")


def verify_stage4_package(project_dir: Path, agent_dirs: list[Path], acc_text: str, err: list[str]) -> None:
    if not acc_text.strip():
        err.append("acceptance.md が空です")
    elif (acc_text.count("- [ ]") + acc_text.count("- [x]")) < 7:
        err.append("acceptance.md に必須7項目の受入確認チェックリストが含まれていません")

    zips = sorted(project_dir.glob("*.zip"))
    if not zips:
        err.append("納品用 ZIP がありません")
        return

    primary_zips = [z for z in zips if "update" not in z.name.lower()] or zips
    update_zips = [z for z in zips if "update" in z.name.lower()]

    # Link verify_agent_repo.py to structurally validate every ZIP archive (no empty/corrupt/unverified ZIP bypass)
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import verify_agent_repo as var_mod

    target_ver = (agent_dirs[0] / "VERSION").read_text(encoding="utf-8-sig").strip() if agent_dirs else ""
    matched_primary = [z for z in primary_zips if target_ver and target_ver in z.name] or [primary_zips[-1]]

    failed_primary: set[Path] = set()
    for zp in matched_primary:
        zip_errs: list[str] = []
        var_mod.verify_zip_archive(zp, is_update_zip=False, errors=zip_errs)
        if zip_errs:
            failed_primary.add(zp)
        for ze in zip_errs:
            err.append(f"ZIP検証エラー ({zp.name}): {ze}")

    # 第8回監査 C-6: 採点した製品と納品 ZIP の中身が同一であることを、results.json の product_digest で機械照合する
    graded_digest = ""
    rj = project_dir / "evals" / "results.json"
    try:
        rd = json.loads(rj.read_text(encoding="utf-8-sig")) if rj.is_file() else {}
        graded_digest = str(rd.get("product_digest") or "").strip() if isinstance(rd, dict) else ""
    except (OSError, json.JSONDecodeError):
        graded_digest = ""
    if not graded_digest.startswith("sha256:"):
        err.append("evals/results.json の product_digest が読めないため、採点対象と納品 ZIP の同一性を確認できません")
    else:
        for zp in matched_primary:
            if zp in failed_primary:
                continue
            try:
                zd = compute_zip_product_digest(zp)
            except Exception as exc:  # noqa: BLE001 - any unreadable ZIP must fail closed
                err.append(f"納品 ZIP ({zp.name}) の中身のダイジェストを計算できません: {exc}")
                continue
            if zd != graded_digest:
                err.append(
                    f"納品 ZIP ({zp.name}) の中身 {zd} が採点対象の製品 {graded_digest} と一致しません（採点後の差し替え・混入の疑い）"
                )

    for uz in update_zips:
        if target_ver and target_ver not in uz.name:
            continue
        uz_errs: list[str] = []
        var_mod.verify_zip_archive(uz, is_update_zip=True, errors=uz_errs)
        for ze in uz_errs:
            err.append(f"差分ZIP検証エラー ({uz.name}): {ze}")


def verify_stage5_uat(acc_text: str, err: list[str]) -> None:
    if not acc_text.strip():
        err.append("acceptance.md が空です")
        return
    if acc_text.count("- [x]") < 7 or "- [ ]" in acc_text:
        err.append("acceptance.md の7項目がすべて [x] ではありません")
    if UAT_UNFILLED_RE.search(acc_text):
        err.append("acceptance.md に未記入・未確認・予定プレースホルダーが残っています（実機UAT完了後に実測値を記入してください）")
    date_matches = re.findall(r"\b(20\d{2})-(\d{2})-(\d{2})\b", acc_text)
    if not date_matches:
        err.append("acceptance.md に実機受入確認の実施日（YYYY-MM-DD）が記録されていません")
    else:
        today = (datetime.now(timezone.utc) + timedelta(days=1)).date()
        valid_dates = 0
        for y_s, m_s, d_s in date_matches:
            try:
                dt = date(int(y_s), int(m_s), int(d_s))
                if dt > today:
                    err.append(f"acceptance.md の確認実施日 ({dt.isoformat()}) が未来日になっています")
                else:
                    valid_dates += 1
            except ValueError:
                err.append(f"acceptance.md に無効な日付 ({y_s}-{m_s}-{d_s}) が記載されています")
        if valid_dates == 0:
            err.append("acceptance.md に有効な過去または当日の確認実施日が記録されていません")


def main() -> None:
    if len(sys.argv) == 3 and sys.argv[1] == "--print-digest":
        d = Path(sys.argv[2])
        agent_dirs = _resolve_agent_dirs(d)
        if not agent_dirs:
            print("NG: 本体フォルダ（VERSION あり）が見つかりません")
            sys.exit(1)
        print(compute_agent_dir_digest(agent_dirs[0]))
        sys.exit(0)

    ap = argparse.ArgumentParser(add_help=False)
    ap.add_argument("project_dir", nargs="?")
    ap.add_argument("stage_num", nargs="?")
    ap.add_argument("--agent-dir", dest="agent_dir", default=None)
    args, unknown = ap.parse_known_args()

    if unknown or not args.project_dir or not args.stage_num:
        print("NG: 使い方: python3 gate.py <案件フォルダ> <段階番号1-5> [--agent-dir <本体フォルダ>]")
        sys.exit(1)

    d = Path(args.project_dir)
    try:
        n = int(args.stage_num)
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

    agent_dirs = _resolve_agent_dirs(d, args.agent_dir)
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
        verify_stage3_evals(d, agent_dirs, sm, err)
    if n >= 4:
        need_skill("code-review", 4)
        acc_s4 = read("acceptance.md")
        for a in agent_dirs:
            if not (a / "docs/manual/manual.html").is_file():
                err.append("manual.html がありません")
        verify_stage4_package(d, agent_dirs, acc_s4, err)
    if n >= 5:
        acc_s5 = read("acceptance.md")
        verify_stage5_uat(acc_s5, err)
    print("\n".join("NG: " + e for e in err) or f"OK: 段階{n}のゲート合格")
    sys.exit(1 if err else 0)


if __name__ == "__main__":
    main()
