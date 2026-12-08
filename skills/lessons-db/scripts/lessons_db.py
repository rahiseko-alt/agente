"""agente 教訓データベース（教訓DB）ローカル管理・3層検索スクリプト。

Python 標準ライブラリ（sqlite3 FTS5 trigram + <=2文字 LIKE 併用）のみで動作する。
テキスト正本（docs/lessons/L-*.md）を唯一の正本とし、ローカル検索DB（.local/lessons.sqlite）は
自動構築・再構築する。全コマンドの出力は固定 JSON 形式。

使い方:
    python3 skills/lessons-db/scripts/lessons_db.py validate
    python3 skills/lessons-db/scripts/lessons_db.py build
    python3 skills/lessons-db/scripts/lessons_db.py search --query "認証" --layer 1 --limit 5
    python3 skills/lessons-db/scripts/lessons_db.py get --id L-001 --layer 2
    python3 skills/lessons-db/scripts/lessons_db.py add --id L-005 --slug ... --title ... --conclusion ... --summary ... --detail ...
    python3 skills/lessons-db/scripts/lessons_db.py bump --id L-001
    python3 skills/lessons-db/scripts/lessons_db.py deprecate --id L-001 --reason "..."
"""

from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import os
import re
import sqlite3
import sys
import tempfile
from pathlib import Path
from typing import Any

def _find_repo_root() -> Path:
    cur = Path(__file__).resolve().parent
    for parent in (cur, *cur.parents):
        if (parent / "docs" / "security" / "shared-config.json").is_file():
            return parent
    return Path(__file__).resolve().parents[3]


REPO_ROOT = _find_repo_root()
DEFAULT_LESSONS_DIR = REPO_ROOT / "docs" / "lessons"
DEFAULT_DB_PATH = REPO_ROOT / ".local" / "lessons.sqlite"
DEFAULT_CONTEXT_PATH = REPO_ROOT / "CONTEXT.md"

ID_RE = re.compile(r"^L-\d{3,}$")
SLUG_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
VALID_STATUSES = {"active", "deprecated"}

from contextlib import contextmanager
import time


def emit(payload: dict[str, Any], exit_code: int = 0) -> None:
    print(json.dumps(payload, ensure_ascii=False, indent=2))
    sys.exit(exit_code)


def _load_shared_secrets() -> tuple[list[tuple[re.Pattern[str], str]], re.Pattern[str], tuple[str, ...]]:
    cfg_path = REPO_ROOT / "docs" / "security" / "shared-config.json"
    if not cfg_path.is_file():
        emit(
            {
                "ok": False,
                "error": "missing_shared_config",
                "detail": f"共通セキュリティ定義が見つかりません: {cfg_path}",
            },
            1,
        )
    try:
        data = json.loads(cfg_path.read_text(encoding="utf-8"))
        sec = data["secrets"]
        patterns = [(re.compile(item["regex"]), item["label"]) for item in sec["patterns"]]
        assign_re = re.compile(sec["assignRegex"], re.IGNORECASE)
        hints = tuple(sec["placeholderHints"])
        return patterns, assign_re, hints
    except Exception as exc:
        emit(
            {
                "ok": False,
                "error": "invalid_shared_config",
                "detail": f"共通セキュリティ定義の読み込みに失敗しました: {exc}",
            },
            1,
        )
        raise  # unreachable


SECRET_PATTERNS, ASSIGN_SECRET_RE, PLACEHOLDER_HINTS = _load_shared_secrets()


def _is_pid_alive(pid: int) -> bool:
    """同一ホスト上で指定 PID のプロセスが稼働中か確認する（稼働中ならロックを絶対に奪わない）。"""
    if pid <= 0:
        return False
    try:
        os.kill(pid, 0)
        return True
    except ProcessLookupError:
        return False
    except PermissionError:
        # 別ユーザー所有だがプロセス自体は確実に生存している
        return True
    except OSError:
        return False


def _read_lock_holder_pid(lock_path: Path) -> int | None:
    try:
        first_line = lock_path.read_text(encoding="ascii", errors="ignore").splitlines()[0].strip()
        return int(first_line)
    except (OSError, IndexError, ValueError):
        return None


@contextmanager
def lessons_write_lock(lessons_dir: Path, timeout_sec: float = 10.0):
    """OS非依存（Windows/macOS/Linux対応）の排他ロック（並行更新によるカウント消失・破損を防止）。"""
    lessons_dir.mkdir(parents=True, exist_ok=True)
    lock_path = lessons_dir / ".lessons.lock"
    max_attempts = max(1, int(timeout_sec / 0.05) + 1)
    deadline = time.monotonic() + timeout_sec
    fd: int | None = None
    for _attempt in range(max_attempts):
        try:
            fd = os.open(str(lock_path), os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
            os.write(fd, f"{os.getpid()}\n{int(time.time())}\n".encode("ascii"))
            break
        except FileExistsError:
            # 60秒超のロックでも保持者PIDが生存中なら絶対に奪わない（終了済み孤立ロックのみ安全回収）
            try:
                if time.time() - lock_path.stat().st_mtime > 60.0:
                    holder_pid = _read_lock_holder_pid(lock_path)
                    if holder_pid is None or not _is_pid_alive(holder_pid):
                        lock_path.unlink(missing_ok=True)
                        continue
            except OSError:
                pass
            if time.monotonic() >= deadline:
                break
            time.sleep(0.05)
    if fd is None:
        emit({"ok": False, "error": "lock_timeout", "detail": "教訓DBの排他ロック取得がタイムアウトしました。"}, 1)
    try:
        yield
    finally:
        if fd is not None:
            try:
                os.close(fd)
            except OSError:
                pass
        try:
            if _read_lock_holder_pid(lock_path) == os.getpid():
                lock_path.unlink(missing_ok=True)
        except OSError:
            pass


def check_runtime_environment() -> None:
    if sys.version_info < (3, 11):
        emit(
            {
                "ok": False,
                "error": "unsupported_python",
                "detail": f"Python >= 3.11 が必要です（現在: {sys.version.split()[0]}）。",
            },
            1,
        )
    if sqlite3.sqlite_version_info < (3, 34, 0):
        emit(
            {
                "ok": False,
                "error": "unsupported_sqlite",
                "detail": f"SQLite >= 3.34.0（FTS5 trigram対応）が必要です（現在: {sqlite3.sqlite_version}）。",
            },
            1,
        )
    con = sqlite3.connect(":memory:")
    try:
        opts = {r[0] for r in con.execute("PRAGMA compile_options").fetchall()}
    finally:
        con.close()
    if "ENABLE_FTS5" not in opts:
        emit(
            {
                "ok": False,
                "error": "fts5_unavailable",
                "detail": "この環境の SQLite では ENABLE_FTS5 が無効です。",
            },
            1,
        )


def load_avoid_terms(context_path: Path | None) -> list[str]:
    if context_path is None or not context_path.is_file():
        return []
    text = context_path.read_text(encoding="utf-8-sig")
    m = re.search(r"(?im)^##\s+_Avoid_\b.*$", text)
    if not m:
        return []
    after = text[m.end() :]
    next_h2 = re.search(r"(?m)^##\s+", after)
    section = after[: next_h2.start()] if next_h2 else after
    section = re.sub(r"<!--[\s\S]*?-->", "", section)
    section = re.sub(r"```[\s\S]*?```", "", section)

    terms: list[str] = []
    for line in section.splitlines():
        stripped = line.strip()
        if not (stripped.startswith("- ") or stripped.startswith("* ")):
            continue
        item = stripped[2:].strip()
        if not item:
            continue
        term = re.split(r"[：:(（—]", item, maxsplit=1)[0].strip()
        term = term.strip("`\"'「」『』 ")
        if term:
            terms.append(term)
    return terms


def check_text_safety(text: str, label: str, avoid_terms: list[str]) -> list[str]:
    errors: list[str] = []
    for lineno, line in enumerate(text.splitlines(), start=1):
        for regex, desc in SECRET_PATTERNS:
            if regex.search(line):
                errors.append(f"{label}:{lineno}: 秘密情報（{desc}）が検出されました。")
        for m in ASSIGN_SECRET_RE.finditer(line):
            val = m.group(1)
            low = val.lower()
            if any(h in low for h in PLACEHOLDER_HINTS) or len(set(val)) <= 2:
                continue
            errors.append(f"{label}:{lineno}: 秘密情報らしい生値の代入が検出されました。")
        for term in avoid_terms:
            if term and term.lower() in line.lower():
                errors.append(
                    f"{label}:{lineno}: CONTEXT.md の _Avoid_ 禁止語句『{term}』が含まれています。"
                )
    return errors


def parse_lesson_file(
    fpath: Path, avoid_terms: list[str]
) -> tuple[dict[str, Any] | None, list[str]]:
    errors: list[str] = []
    rel = fpath.name
    try:
        raw = fpath.read_text(encoding="utf-8-sig")
    except (UnicodeDecodeError, OSError) as exc:
        return None, [f"{rel}: UTF-8 として読み込めません（{exc}）。"]

    errors.extend(check_text_safety(raw, rel, avoid_terms))

    normalized = raw.replace("\r\n", "\n").replace("\r", "\n")
    fm_match = re.match(r"^---\n(.*?)\n---\n(.*)$", normalized, re.S)
    if not fm_match:
        errors.append(f"{rel}: 先頭に YAML フロントマター（--- ... ---）がありません。")
        return None, errors

    meta: dict[str, str] = {}
    for line in fm_match.group(1).splitlines():
        if not line.strip():
            continue
        if ":" not in line:
            errors.append(f"{rel}: フロントマターの行形式が不正です: {line}")
            continue
        k, v = line.split(":", 1)
        meta[k.strip()] = v.strip()

    lesson_id = meta.get("id", "")
    if not ID_RE.match(lesson_id):
        errors.append(f"{rel}: id は L-001 形式で指定してください（現在: '{lesson_id}'）。")

    count_raw = meta.get("count", "")
    count_val = 0
    try:
        count_val = int(count_raw)
        if count_val < 1:
            errors.append(f"{rel}: count は 1 以上の整数にしてください（現在: {count_raw}）。")
    except ValueError:
        errors.append(f"{rel}: count は 1 以上の整数にしてください（現在: '{count_raw}'）。")

    status = meta.get("status", "")
    if status not in VALID_STATUSES:
        errors.append(
            f"{rel}: status は active または deprecated にしてください（現在: '{status}'）。"
        )

    updated = meta.get("updated", "")
    if not DATE_RE.match(updated):
        errors.append(f"{rel}: updated は YYYY-MM-DD 形式にしてください（現在: '{updated}'）。")

    last_occurred_raw = meta.get("last_occurred", "").strip()
    if last_occurred_raw and last_occurred_raw.lower() != "null":
        if not DATE_RE.match(last_occurred_raw):
            errors.append(
                f"{rel}: last_occurred は YYYY-MM-DD 形式にしてください（現在: '{last_occurred_raw}'）。"
            )
        last_occurred: str | None = last_occurred_raw
    else:
        last_occurred = None

    tags_raw = meta.get("tags", "")
    tags = [t.strip() for t in tags_raw.split(",") if t.strip()]

    body = fm_match.group(2)

    def extract_layer(header: str, next_header: str | None) -> str:
        if next_header:
            m = re.search(
                rf"(?m)^{re.escape(header)}\s*$\n(.*?)(?=^{re.escape(next_header)}\s*$)",
                body,
                re.S,
            )
        else:
            m = re.search(rf"(?m)^{re.escape(header)}\s*$\n(.*)$", body, re.S)
        if not m:
            errors.append(f"{rel}: 必須セクション『{header}』が見つかりません。")
            return ""
        content = m.group(1).strip()
        if not content:
            errors.append(f"{rel}: セクション『{header}』の本文が空です。")
        return content

    l1 = extract_layer("# 第1層（索引）", "# 第2層（要約）")
    l2 = extract_layer("# 第2層（要約）", "# 第3層（詳細）")
    l3 = extract_layer("# 第3層（詳細）", None)

    title_m = re.search(r"(?m)^-\s*タイトル\s*[:：]\s*(.+)$", l1)
    conc_m = re.search(r"(?m)^-\s*結論\s*[:：]\s*(.+)$", l1)
    title = title_m.group(1).strip() if title_m else ""
    conclusion = conc_m.group(1).strip() if conc_m else ""
    if not title:
        errors.append(f"{rel}: 第1層（索引）に『- タイトル: ...』がありません。")
    if not conclusion:
        errors.append(f"{rel}: 第1層（索引）に『- 結論: ...』がありません。")

    if errors:
        return None, errors

    tags_str = ", ".join(tags)
    search_text = f"{lesson_id}\n{title}\n{conclusion}\n{tags_str}\n{l2}\n{l3}"
    return (
        {
            "id": lesson_id,
            "file": rel,
            "count": count_val,
            "status": status,
            "updated": updated,
            "last_occurred": last_occurred,
            "tags": tags,
            "title": title,
            "conclusion": conclusion,
            "layer2_summary": l2,
            "layer3_detail": l3,
            "search_text": search_text,
        },
        [],
    )


def list_lesson_files(lessons_dir: Path) -> list[Path]:
    if not lessons_dir.is_dir():
        return []
    files: list[Path] = []
    for p in sorted(lessons_dir.iterdir()):
        if not p.is_file():
            continue
        if p.name.lower() == "readme.md":
            continue
        if p.suffix.lower() != ".md":
            continue
        files.append(p)
    return files


def compute_fingerprint(files: list[Path]) -> str:
    h = hashlib.sha256()
    for p in files:
        raw = p.read_bytes()
        h.update(p.name.encode("utf-8"))
        h.update(b"\x00")
        h.update(hashlib.sha256(raw).digest())
        h.update(b"\n")
    return h.hexdigest()


def load_all_lessons(
    lessons_dir: Path, context_path: Path | None
) -> tuple[list[dict[str, Any]], str, list[str]]:
    if not lessons_dir.is_dir():
        return [], "", [f"教訓フォルダが見つかりません: {lessons_dir}"]
    files = list_lesson_files(lessons_dir)
    avoid_terms = load_avoid_terms(context_path)
    lessons: list[dict[str, Any]] = []
    errors: list[str] = []
    seen_ids: dict[str, str] = {}

    for fpath in files:
        parsed, f_errors = parse_lesson_file(fpath, avoid_terms)
        errors.extend(f_errors)
        if parsed is None:
            continue
        lid = parsed["id"]
        if lid in seen_ids:
            errors.append(
                f"重複ID『{lid}』が検出されました（{seen_ids[lid]} と {parsed['file']}）。"
            )
            continue
        seen_ids[lid] = parsed["file"]
        lessons.append(parsed)

    fingerprint = compute_fingerprint(files)
    return lessons, fingerprint, errors


def populate_sqlite(
    con: sqlite3.Connection, lessons: list[dict[str, Any]], fingerprint: str
) -> None:
    con.execute("CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)")
    con.execute(
        """
        CREATE TABLE lessons (
            id TEXT PRIMARY KEY,
            file TEXT NOT NULL,
            count INTEGER NOT NULL,
            status TEXT NOT NULL,
            updated TEXT NOT NULL,
            last_occurred TEXT,
            tags_json TEXT NOT NULL,
            title TEXT NOT NULL,
            conclusion TEXT NOT NULL,
            layer2_summary TEXT NOT NULL,
            layer3_detail TEXT NOT NULL,
            search_text TEXT NOT NULL
        )
        """
    )
    con.execute(
        "CREATE VIRTUAL TABLE lessons_fts USING fts5(id UNINDEXED, search_text, tokenize='trigram')"
    )
    for item in lessons:
        con.execute(
            "INSERT INTO lessons VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                item["id"],
                item["file"],
                item["count"],
                item["status"],
                item["updated"],
                item["last_occurred"],
                json.dumps(item["tags"], ensure_ascii=False),
                item["title"],
                item["conclusion"],
                item["layer2_summary"],
                item["layer3_detail"],
                item["search_text"],
            ),
        )
        con.execute(
            "INSERT INTO lessons_fts(id, search_text) VALUES (?, ?)",
            (item["id"], item["search_text"]),
        )
    con.execute(
        "INSERT INTO meta(key, value) VALUES (?, ?)",
        ("source_fingerprint", fingerprint),
    )
    con.execute(
        "INSERT INTO meta(key, value) VALUES (?, ?)",
        ("schema_version", "1"),
    )
    con.commit()


def build_db_atomic(
    db_path: Path, lessons: list[dict[str, Any]], fingerprint: str
) -> None:
    db_path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(
        prefix=".lessons-tmp-", suffix=".sqlite", dir=str(db_path.parent)
    )
    os.close(fd)
    tmp_path = Path(tmp_name)
    try:
        con = sqlite3.connect(str(tmp_path))
        try:
            populate_sqlite(con, lessons, fingerprint)
        finally:
            con.close()
        os.replace(str(tmp_path), str(db_path))
    except Exception:
        if tmp_path.exists():
            tmp_path.unlink(missing_ok=True)
        raise


def open_ready_db(
    lessons_dir: Path, db_path: Path, context_path: Path | None
) -> tuple[sqlite3.Connection, str]:
    files = list_lesson_files(lessons_dir)
    current_fp = compute_fingerprint(files) if lessons_dir.is_dir() else ""

    if db_path.is_file():
        try:
            con = sqlite3.connect(str(db_path))
            con.row_factory = sqlite3.Row
            row = con.execute(
                "SELECT value FROM meta WHERE key = 'source_fingerprint'"
            ).fetchone()
            if row and row["value"] == current_fp:
                return con, "disk_cached"
            con.close()
        except sqlite3.Error:
            pass

    lessons, fp, errors = load_all_lessons(lessons_dir, context_path)
    if errors:
        emit({"ok": False, "error": "validation_failed", "errors": errors}, 1)

    try:
        build_db_atomic(db_path, lessons, fp)
        con = sqlite3.connect(str(db_path))
        con.row_factory = sqlite3.Row
        return con, "disk_rebuilt"
    except OSError:
        # 読み取り専用環境ではインメモリへフォールバックして検索継続
        con = sqlite3.connect(":memory:")
        con.row_factory = sqlite3.Row
        populate_sqlite(con, lessons, fp)
        return con, "memory_fallback"


def format_row(row: sqlite3.Row, layer: int) -> dict[str, Any]:
    count_val = int(row["count"])
    item: dict[str, Any] = {
        "id": row["id"],
        "count": count_val,
        "status": row["status"],
        "updated": row["updated"],
        "last_occurred": row["last_occurred"],
        "title": row["title"],
        "conclusion": row["conclusion"],
        "tags": json.loads(row["tags_json"]),
        "needs_layer3": count_val >= 2,
        "promote_candidate": count_val >= 2,
    }
    if layer >= 2:
        item["layer2_summary"] = row["layer2_summary"]
    if layer >= 3:
        item["layer3_detail"] = row["layer3_detail"]
    return item


def get_recurring_top(con: sqlite3.Connection, limit: int = 3) -> list[dict[str, Any]]:
    rows = con.execute(
        """
        SELECT id, count, status, updated, last_occurred, title, conclusion, tags_json
        FROM lessons
        WHERE status = 'active' AND count >= 2
        ORDER BY count DESC, updated DESC, id ASC
        LIMIT ?
        """,
        (limit,),
    ).fetchall()
    result: list[dict[str, Any]] = []
    for r in rows:
        result.append(
            {
                "id": r["id"],
                "count": int(r["count"]),
                "status": r["status"],
                "updated": r["updated"],
                "last_occurred": r["last_occurred"],
                "title": r["title"],
                "conclusion": r["conclusion"],
                "promote_candidate": True,
                "promote_notice": "発生回数2回以上：AGENTS.md の常時ルールまたは guardrails.yml の機械検査へ昇格候補です。",
            }
        )
    return result


def escape_like(token: str) -> str:
    return token.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def tokenize_query(query: str) -> list[str]:
    cleaned = query.replace("\u3000", " ").strip()
    if not cleaned:
        return []
    raw_tokens = [t.strip() for t in cleaned.split() if t.strip()]
    tokens: list[str] = []
    for t in raw_tokens:
        # 記号だけのトークンはノイズ・誤動作防止のため除外
        if re.fullmatch(r"[\W_]+", t):
            continue
        tokens.append(t)
    return tokens


def cmd_validate(args: argparse.Namespace) -> None:
    lessons, fp, errors = load_all_lessons(args.lessons_dir, args.context)
    if errors:
        emit(
            {
                "ok": False,
                "checked_count": len(list_lesson_files(args.lessons_dir)),
                "errors": errors,
            },
            1,
        )
    active = sum(1 for x in lessons if x["status"] == "active")
    deprecated = sum(1 for x in lessons if x["status"] == "deprecated")
    emit(
        {
            "ok": True,
            "checked_count": len(lessons),
            "active_count": active,
            "deprecated_count": deprecated,
            "fingerprint": fp,
            "errors": [],
        },
        0,
    )


def cmd_build(args: argparse.Namespace) -> None:
    lessons, fp, errors = load_all_lessons(args.lessons_dir, args.context)
    if errors:
        emit({"ok": False, "error": "validation_failed", "errors": errors}, 1)
    build_db_atomic(args.db, lessons, fp)
    active = sum(1 for x in lessons if x["status"] == "active")
    deprecated = sum(1 for x in lessons if x["status"] == "deprecated")
    emit(
        {
            "ok": True,
            "db_path": str(args.db),
            "indexed_count": len(lessons),
            "active_count": active,
            "deprecated_count": deprecated,
            "fingerprint": fp,
        },
        0,
    )


def cmd_search(args: argparse.Namespace) -> None:
    con, db_mode = open_ready_db(args.lessons_dir, args.db, args.context)
    try:
        tokens = tokenize_query(args.query)
        recurring_top = get_recurring_top(con, limit=3)

        if not tokens:
            emit(
                {
                    "ok": True,
                    "query": args.query,
                    "layer": args.layer,
                    "db_mode": db_mode,
                    "results": [],
                    "recurring_top": recurring_top,
                },
                0,
            )

        matched_ids: set[str] | None = None
        bm25_scores: dict[str, float] = {}

        fts_sql = (
            "SELECT l.id, bm25(lessons_fts) AS score "
            "FROM lessons_fts f JOIN lessons l ON l.id = f.id "
            "WHERE lessons_fts MATCH ?"
            if args.include_deprecated
            else "SELECT l.id, bm25(lessons_fts) AS score "
            "FROM lessons_fts f JOIN lessons l ON l.id = f.id "
            "WHERE lessons_fts MATCH ? AND l.status = 'active'"
        )
        like_sql = (
            "SELECT l.id FROM lessons l "
            "WHERE LOWER(l.search_text) LIKE LOWER(?) ESCAPE '\\'"
            if args.include_deprecated
            else "SELECT l.id FROM lessons l "
            "WHERE LOWER(l.search_text) LIKE LOWER(?) ESCAPE '\\' AND l.status = 'active'"
        )

        for tok in tokens:
            cur_ids: set[str] = set()
            if len(tok) >= 3:
                fts_expr = '"' + tok.replace('"', '""') + '"'
                rows = con.execute(fts_sql, (fts_expr,)).fetchall()
                for r in rows:
                    cur_ids.add(r["id"])
                    bm25_scores[r["id"]] = bm25_scores.get(r["id"], 0.0) + float(
                        r["score"]
                    )
            else:
                like_pat = f"%{escape_like(tok)}%"
                rows = con.execute(like_sql, (like_pat,)).fetchall()
                for r in rows:
                    cur_ids.add(r["id"])

            if matched_ids is None:
                matched_ids = cur_ids
            else:
                matched_ids &= cur_ids
            if not matched_ids:
                break

        results: list[dict[str, Any]] = []
        if matched_ids:
            rows = []
            for lid in matched_ids:
                row = con.execute(
                    "SELECT * FROM lessons WHERE id = ?", (lid,)
                ).fetchone()
                if row is not None:
                    rows.append(row)
            rows_sorted = sorted(
                rows,
                key=lambda r: (
                    -int(r["count"]),
                    bm25_scores.get(r["id"], 0.0),
                    -int(r["updated"].replace("-", "")),
                    r["id"],
                ),
            )
            for r in rows_sorted[: max(1, args.limit)]:
                results.append(format_row(r, args.layer))

        emit(
            {
                "ok": True,
                "query": args.query,
                "layer": args.layer,
                "db_mode": db_mode,
                "results": results,
                "recurring_top": recurring_top,
            },
            0,
        )
    finally:
        con.close()


def cmd_get(args: argparse.Namespace) -> None:
    if not ID_RE.match(args.id):
        emit({"ok": False, "error": "invalid_id", "id": args.id}, 1)
    con, db_mode = open_ready_db(args.lessons_dir, args.db, args.context)
    try:
        row = con.execute(
            "SELECT * FROM lessons WHERE id = ?", (args.id,)
        ).fetchone()
        if not row:
            emit({"ok": False, "error": "not_found", "id": args.id}, 1)
        emit(
            {
                "ok": True,
                "layer": args.layer,
                "db_mode": db_mode,
                "lesson": format_row(row, args.layer),
            },
            0,
        )
    finally:
        con.close()


def atomic_write_text(target: Path, content: str) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(
        prefix=".lesson-md-", suffix=".tmp", dir=str(target.parent)
    )
    os.close(fd)
    tmp_path = Path(tmp_name)
    try:
        tmp_path.write_text(content, encoding="utf-8")
        os.replace(str(tmp_path), str(target))
    except Exception:
        if tmp_path.exists():
            tmp_path.unlink(missing_ok=True)
        raise


def cmd_add(args: argparse.Namespace) -> None:
    if not ID_RE.match(args.id):
        emit({"ok": False, "error": "invalid_id", "detail": "id は L-001 形式で指定してください。"}, 1)
    if not SLUG_RE.match(args.slug):
        emit(
            {
                "ok": False,
                "error": "invalid_slug",
                "detail": "slug は半角英小文字・数字・ハイフンのみ使用できます。",
            },
            1,
        )
    if "\n" in args.title or "\r" in args.title or "\n" in args.conclusion or "\r" in args.conclusion:
        emit(
            {
                "ok": False,
                "error": "invalid_single_line_field",
                "detail": "title と conclusion に改行を含めることはできません。",
            },
            1,
        )

    existing, _, val_errors = load_all_lessons(args.lessons_dir, args.context)
    if val_errors:
        emit({"ok": False, "error": "existing_validation_failed", "errors": val_errors}, 1)
    if any(item["id"] == args.id for item in existing):
        emit(
            {
                "ok": False,
                "error": "duplicate_id",
                "detail": f"ID『{args.id}』は既に存在します。再発時は bump コマンドを使ってください。",
            },
            1,
        )

    today = dt.date.today().isoformat()
    tags_clean = ", ".join(t.strip() for t in (args.tags or "").split(",") if t.strip())
    md = (
        f"---\n"
        f"id: {args.id}\n"
        f"count: 1\n"
        f"status: active\n"
        f"updated: {today}\n"
        f"last_occurred: {today}\n"
        f"tags: {tags_clean}\n"
        f"---\n"
        f"# 第1層（索引）\n"
        f"- タイトル: {args.title.strip()}\n"
        f"- 結論: {args.conclusion.strip()}\n\n"
        f"# 第2層（要約）\n"
        f"{args.summary.strip()}\n\n"
        f"# 第3層（詳細）\n"
        f"{args.detail.strip()}\n"
    )

    avoid_terms = load_avoid_terms(args.context)
    safety_errors = check_text_safety(md, f"{args.id}-{args.slug}.md", avoid_terms)
    if safety_errors:
        emit({"ok": False, "error": "safety_blocked", "errors": safety_errors}, 1)

    target = (args.lessons_dir / f"{args.id}-{args.slug}.md").resolve()
    if target.parent != args.lessons_dir.resolve():
        emit({"ok": False, "error": "path_traversal_blocked"}, 1)

    atomic_write_text(target, md)
    lessons, fp, errors = load_all_lessons(args.lessons_dir, args.context)
    if errors:
        target.unlink(missing_ok=True)
        emit({"ok": False, "error": "post_write_validation_failed", "errors": errors}, 1)
    build_db_atomic(args.db, lessons, fp)
    emit(
        {
            "ok": True,
            "action": "add",
            "id": args.id,
            "file": target.name,
            "count": 1,
            "status": "active",
            "updated": today,
        },
        0,
    )


def find_lesson_file_by_id(lessons_dir: Path, lesson_id: str) -> Path | None:
    for p in list_lesson_files(lessons_dir):
        try:
            text = p.read_text(encoding="utf-8-sig")
        except (UnicodeDecodeError, OSError):
            continue
        norm = text.replace("\r\n", "\n").replace("\r", "\n")
        fm = re.match(r"^---\n(.*?)\n---\n", norm, re.S)
        if not fm:
            continue
        if re.search(rf"(?m)^id\s*:\s*{re.escape(lesson_id)}\s*$", fm.group(1)):
            return p
    return None


def update_frontmatter_fields(text: str, updates: dict[str, str]) -> str:
    norm = text.replace("\r\n", "\n").replace("\r", "\n")
    m = re.match(r"^---\n(.*?)\n---\n(.*)$", norm, re.S)
    if not m:
        raise ValueError("フロントマターが見つかりません。")
    lines = m.group(1).splitlines()
    seen: set[str] = set()
    new_lines: list[str] = []
    for line in lines:
        if ":" in line:
            k = line.split(":", 1)[0].strip()
            if k in updates:
                new_lines.append(f"{k}: {updates[k]}")
                seen.add(k)
                continue
        new_lines.append(line)
    for k, v in updates.items():
        if k not in seen:
            new_lines.append(f"{k}: {v}")
    return "---\n" + "\n".join(new_lines) + "\n---\n" + m.group(2)


def cmd_bump(args: argparse.Namespace) -> None:
    if not ID_RE.match(args.id):
        emit({"ok": False, "error": "invalid_id", "id": args.id}, 1)
    fpath = find_lesson_file_by_id(args.lessons_dir, args.id)
    if not fpath:
        emit({"ok": False, "error": "not_found", "id": args.id}, 1)

    avoid_terms = load_avoid_terms(args.context)
    parsed, errors = parse_lesson_file(fpath, avoid_terms)
    if errors or parsed is None:
        emit({"ok": False, "error": "validation_failed", "errors": errors}, 1)

    new_count = parsed["count"] + 1
    today = dt.date.today().isoformat()
    raw = fpath.read_text(encoding="utf-8-sig")
    updated_text = update_frontmatter_fields(
        raw,
        {"count": str(new_count), "updated": today, "last_occurred": today},
    )
    atomic_write_text(fpath, updated_text)
    lessons, fp, post_errors = load_all_lessons(args.lessons_dir, args.context)
    if post_errors:
        atomic_write_text(fpath, raw)
        emit({"ok": False, "error": "post_write_validation_failed", "errors": post_errors}, 1)
    build_db_atomic(args.db, lessons, fp)
    emit(
        {
            "ok": True,
            "action": "bump",
            "id": args.id,
            "file": fpath.name,
            "count": new_count,
            "updated": today,
            "promote_candidate": new_count >= 2,
            "promote_notice": (
                "発生回数2回以上：AGENTS.md の常時ルールまたは guardrails.yml の機械検査へ昇格を検討してください。"
                if new_count >= 2
                else None
            ),
        },
        0,
    )


def cmd_deprecate(args: argparse.Namespace) -> None:
    if not ID_RE.match(args.id):
        emit({"ok": False, "error": "invalid_id", "id": args.id}, 1)
    fpath = find_lesson_file_by_id(args.lessons_dir, args.id)
    if not fpath:
        emit({"ok": False, "error": "not_found", "id": args.id}, 1)

    avoid_terms = load_avoid_terms(args.context)
    parsed, errors = parse_lesson_file(fpath, avoid_terms)
    if errors or parsed is None:
        emit({"ok": False, "error": "validation_failed", "errors": errors}, 1)

    if args.reason:
        reason_errors = check_text_safety(args.reason, "reason", avoid_terms)
        if reason_errors:
            emit({"ok": False, "error": "safety_blocked", "errors": reason_errors}, 1)

    today = dt.date.today().isoformat()
    raw = fpath.read_text(encoding="utf-8-sig")
    updated_text = update_frontmatter_fields(
        raw, {"status": "deprecated", "updated": today}
    )
    if args.reason:
        updated_text = updated_text.rstrip() + f"\n- 廃止理由（{today}）: {args.reason.strip()}\n"

    atomic_write_text(fpath, updated_text)
    lessons, fp, post_errors = load_all_lessons(args.lessons_dir, args.context)
    if post_errors:
        atomic_write_text(fpath, raw)
        emit({"ok": False, "error": "post_write_validation_failed", "errors": post_errors}, 1)
    build_db_atomic(args.db, lessons, fp)
    emit(
        {
            "ok": True,
            "action": "deprecate",
            "id": args.id,
            "file": fpath.name,
            "status": "deprecated",
            "updated": today,
        },
        0,
    )


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="agente 教訓DB（3層構造・SQLite FTS5）管理CLI"
    )
    common = argparse.ArgumentParser(add_help=False)
    common.add_argument("--lessons-dir", type=Path, default=DEFAULT_LESSONS_DIR)
    common.add_argument("--db", type=Path, default=DEFAULT_DB_PATH)
    common.add_argument("--context", type=Path, default=DEFAULT_CONTEXT_PATH)

    sub = parser.add_subparsers(dest="command", required=True)

    p_val = sub.add_parser("validate", parents=[common], help="正本Markdownを全件検証")
    p_val.set_defaults(func=cmd_validate)

    p_build = sub.add_parser("build", parents=[common], help="検索DBを再構築")
    p_build.set_defaults(func=cmd_build)

    p_search = sub.add_parser("search", parents=[common], help="教訓を検索（固定JSON）")
    p_search.add_argument("--query", required=True, help="検索語")
    p_search.add_argument("--limit", type=int, default=5, help="最大件数")
    p_search.add_argument("--layer", type=int, choices=[1, 2], default=1, help="取得層（1または2）")
    p_search.add_argument("--include-deprecated", action="store_true", help="廃止教訓も含める")
    p_search.set_defaults(func=cmd_search)

    p_get = sub.add_parser("get", parents=[common], help="ID指定で指定層を取得")
    p_get.add_argument("--id", required=True, help="教訓ID（例: L-001）")
    p_get.add_argument("--layer", type=int, choices=[1, 2, 3], default=2, help="取得層（1〜3）")
    p_get.set_defaults(func=cmd_get)

    p_add = sub.add_parser("add", parents=[common], help="新規教訓を追加")
    p_add.add_argument("--id", required=True)
    p_add.add_argument("--slug", required=True)
    p_add.add_argument("--title", required=True)
    p_add.add_argument("--conclusion", required=True)
    p_add.add_argument("--summary", required=True)
    p_add.add_argument("--detail", required=True)
    p_add.add_argument("--tags", default="")
    p_add.set_defaults(func=cmd_add)

    p_bump = sub.add_parser("bump", parents=[common], help="既存教訓の発生回数を+1")
    p_bump.add_argument("--id", required=True)
    p_bump.set_defaults(func=cmd_bump)

    p_dep = sub.add_parser("deprecate", parents=[common], help="教訓を廃止状態にする")
    p_dep.add_argument("--id", required=True)
    p_dep.add_argument("--reason", default="")
    p_dep.set_defaults(func=cmd_deprecate)

    return parser


def main() -> None:
    check_runtime_environment()
    parser = build_parser()
    args = parser.parse_args()
    if args.command in ("add", "bump", "deprecate", "build"):
        with lessons_write_lock(args.lessons_dir):
            args.func(args)
    else:
        args.func(args)


if __name__ == "__main__":
    main()
