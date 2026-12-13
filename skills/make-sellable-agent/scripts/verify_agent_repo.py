"""顧客テンプレートおよび納品エージェントの機械検証スクリプト（OS非依存・標準ライブラリのみ）。

使い方:
    python3 skills/make-sellable-agent/scripts/verify_agent_repo.py <対象フォルダ> [--mode template|customer]
    python3 skills/make-sellable-agent/scripts/verify_agent_repo.py <対象フォルダ> --mode customer --zip <初回ZIP> --update-zip <差分ZIP>

必須ファイル、7つの安全・運用要件、mcp-config.json の版数固定と最小権限、
manual.html の構文・タブ整合性・オフライン完結性、および ZIP の保護領域分離を機械的に検査する。
1つでも不合格があれば終了コード 1 を返す（読み取り専用）。
"""

import argparse
import html as html_lib
import json
import re
import stat
import struct
import sys
import zipfile
import zlib
from html.parser import HTMLParser
from pathlib import Path


def _find_shared_config() -> Path | None:
    cur = Path(__file__).resolve().parent
    for parent in (cur, *cur.parents):
        candidate = parent / "docs" / "security" / "shared-config.json"
        if candidate.is_file():
            return candidate
    return None


def _load_shared_secrets() -> tuple[list[tuple[re.Pattern[str], str]], re.Pattern[str], tuple[str, ...]]:
    cfg_path = _find_shared_config()
    if cfg_path is not None and cfg_path.is_file():
        data = json.loads(cfg_path.read_text(encoding="utf-8"))
        sec = data["secrets"]
        patterns = [(re.compile(item["regex"]), item["label"]) for item in sec["patterns"]]
        assign_re = re.compile(sec["assignRegex"], re.IGNORECASE)
        hints = tuple(sec["placeholderHints"])
        return patterns, assign_re, hints
    raise RuntimeError("共通セキュリティ定義（docs/security/shared-config.json）が見つかりません。")


SECRET_PATTERNS, ASSIGN_SECRET_RE, PLACEHOLDER_HINTS = _load_shared_secrets()
WINDOWS_RESERVED_NAME_RE = re.compile(r"^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)", re.IGNORECASE)
PY_DANGEROUS_SHELL_RE = re.compile(r"\bos\.(?:system|popen)\s*\(|\bshell\s*=\s*True\b")

FORBIDDEN_PACKAGES = [
    "@modelcontextprotocol/" + "server-gdrive",
]


def scan_text_content_safety(rel_str: str, body: str, errors: list[str]) -> None:
    for pkg in FORBIDDEN_PACKAGES:
        if pkg in body:
            errors.append(f"{rel_str}: 禁止パッケージ '{pkg}' が含まれています。")
    for pat, desc in SECRET_PATTERNS:
        if pat.search(body):
            errors.append(f"{rel_str}: {desc} が混入している可能性があります。")
    for m in ASSIGN_SECRET_RE.finditer(body):
        val = m.group(1)
        low = val.lower()
        if any(h in low for h in PLACEHOLDER_HINTS) or len(set(val)) <= 2:
            continue
        errors.append(f"{rel_str}: 秘密情報らしい生値の代入が検出されました。")
        break
    if rel_str.lower().endswith(".py"):
        code_lines = [ln.split("#", 1)[0] for ln in body.splitlines()]
        if PY_DANGEROUS_SHELL_RE.search("\n".join(code_lines)):
            errors.append(f"{rel_str}: 危険なシェル実行（os.system / os.popen / shell=True）が含まれています。")

PROTECTED_PREFIXES = (
    "customer/",
    "mcp-config.json",
    "docs/agent/",
)

FORBIDDEN_ZIP_PARTS = (
    "/evals/",
    "/.git/",
    "/node_modules/",
    "/.DS_Store",
    "/Thumbs.db",
    "/.env",
)


class ManualHTMLValidator(HTMLParser):
    """manual.html のタグ整合性・タブ対応・外部依存なしを検証するパーサ。"""

    TRACKED_TAGS = {"html", "head", "body", "nav", "section", "script", "style"}

    def __init__(self) -> None:
        super().__init__()
        self.stack: list[str] = []
        self.tag_errors: list[str] = []
        self.section_ids: list[str] = []
        self.tab_targets: list[str] = []
        self.external_refs: list[str] = []
        self.has_title = False
        self.has_charset = False
        self.has_lang_ja = False
        self.has_script = False

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        attr_map = {k.lower(): (v or "") for k, v in attrs}
        t = tag.lower()
        if t in self.TRACKED_TAGS:
            self.stack.append(t)
        if t == "html" and attr_map.get("lang", "").lower().startswith("ja"):
            self.has_lang_ja = True
        if t == "meta" and attr_map.get("charset", "").lower() == "utf-8":
            self.has_charset = True
        if t == "title":
            self.has_title = True
        if t == "script":
            self.has_script = True
            src = attr_map.get("src", "").strip()
            if src.lower().startswith(("http://", "https://", "//")):
                self.external_refs.append(f"<script src='{src}'>")
        if t == "link":
            href = attr_map.get("href", "").strip()
            if href.lower().startswith(("http://", "https://", "//")):
                self.external_refs.append(f"<link href='{href}'>")
        if t == "img":
            src = attr_map.get("src", "").strip()
            if src.lower().startswith(("http://", "https://", "//")):
                self.external_refs.append(f"<img src='{src}'>")
        if t == "section":
            sid = attr_map.get("id", "").strip()
            if sid:
                self.section_ids.append(sid)
        if t == "button":
            onclick = attr_map.get("onclick", "")
            m = re.search(r"show\(['\"]([^'\"]+)['\"]\)", onclick)
            if m:
                self.tab_targets.append(m.group(1))
            data_tab = attr_map.get("data-tab", "").strip()
            if data_tab and not m:
                self.tab_targets.append(data_tab)

    def handle_endtag(self, tag: str) -> None:
        t = tag.lower()
        if t in self.TRACKED_TAGS:
            if not self.stack or self.stack[-1] != t:
                self.tag_errors.append(f"閉じタグ不整合: </{t}>（現在スタック: {self.stack}）")
            else:
                self.stack.pop()


def read_text_safe(path: Path, errors: list[str], label: str) -> str:
    if not path.is_file():
        errors.append(f"必須ファイル欠落: {label}")
        return ""
    try:
        content = path.read_text(encoding="utf-8-sig")
    except (UnicodeDecodeError, OSError) as exc:
        errors.append(f"UTF-8 読込失敗 ({label}): {exc}")
        return ""
    if not content.strip():
        errors.append(f"ファイルが空です: {label}")
    return content


def check_any_keywords(text: str, groups: list[tuple[str, list[str]]], label: str, errors: list[str]) -> None:
    for item_name, keywords in groups:
        if not any(kw in text for kw in keywords):
            errors.append(f"{label}: 必須項目『{item_name}』の記載がありません（候補語: {' / '.join(keywords)}）")


def check_unpinned_workspace_mcp(text: str, label: str, errors: list[str]) -> None:
    unescaped = html_lib.unescape(text)
    # "workspace-mcp" / 'workspace-mcp' / `workspace-mcp` / uvx workspace-mcp で ==X.Y.Z が無い場合を検出
    for m in re.finditer(r'(?:uvx\s+|["\'`])workspace-mcp([^"\'` \n\r\t]*)', unescaped):
        suffix = m.group(1)
        if not re.match(r"^==\d+\.\d+\.\d+", suffix):
            errors.append(f"{label}: workspace-mcp のバージョンが厳密固定（==X.Y.Z）されていません: workspace-mcp{suffix}")


def verify_mcp_config(path: Path, errors: list[str]) -> None:
    raw = read_text_safe(path, errors, "mcp-config.json")
    if not raw:
        return
    try:
        data = json.loads(raw)
    except json.JSONDecodeError as exc:
        errors.append(f"mcp-config.json: JSON構文エラー: {exc}")
        return

    if not isinstance(data, dict):
        errors.append("mcp-config.json: ルートは JSON オブジェクトである必要があります。")
        return

    servers = data.get("mcpServers")
    if not isinstance(servers, dict) or not servers:
        errors.append("mcp-config.json: mcpServers が空またはオブジェクトではありません。")
        return

    for name, cfg in servers.items():
        if not isinstance(cfg, dict):
            errors.append(f"mcp-config.json: サーバー設定 '{name}' が不正です。")
            continue
        url = cfg.get("url")
        cmd = cfg.get("command")
        args = cfg.get("args") or []
        if url:
            if not isinstance(url, str) or not url.startswith("https://"):
                errors.append(f"mcp-config.json ({name}): リモート URL は https:// で始まる必要があります。")
        elif cmd:
            if not isinstance(args, list):
                errors.append(f"mcp-config.json ({name}): args は配列である必要があります。")
                continue
            joined = " ".join(str(a) for a in args)
            if "@latest" in joined:
                errors.append(f"mcp-config.json ({name}): @latest の使用は禁止です（厳密バージョン固定が必要）。")
            for a in args:
                s = str(a)
                if s == "workspace-mcp" or (s.startswith("workspace-mcp") and not re.match(r"^workspace-mcp==\d+\.\d+\.\d+$", s)):
                    errors.append(f"mcp-config.json ({name}): workspace-mcp は 'workspace-mcp==X.Y.Z' 形式で厳密固定してください（現在: {s}）。")
            if any(str(a).startswith("workspace-mcp") for a in args):
                if "--read-only" not in [str(a) for a in args]:
                    errors.append(f"mcp-config.json ({name}): workspace-mcp には最小権限のため '--read-only' が必須です。")
        else:
            errors.append(f"mcp-config.json ({name}): 'url' または 'command' のいずれかが必要です。")


def verify_manual_html(path: Path, errors: list[str]) -> str:
    html = read_text_safe(path, errors, "docs/manual/manual.html")
    if not html:
        return ""
    if "<!doctype html>" not in html.lower():
        errors.append("docs/manual/manual.html: <!DOCTYPE html> 宣言がありません。")
    parser = ManualHTMLValidator()
    try:
        parser.feed(html)
        parser.close()
    except Exception as exc:
        errors.append(f"docs/manual/manual.html: HTML解析エラー: {exc}")
        return html

    if not parser.has_lang_ja:
        errors.append("docs/manual/manual.html: <html lang=\"ja\"> がありません。")
    if not parser.has_charset:
        errors.append("docs/manual/manual.html: <meta charset=\"utf-8\"> がありません。")
    if not parser.has_title:
        errors.append("docs/manual/manual.html: <title> がありません。")
    if not parser.has_script:
        errors.append("docs/manual/manual.html: タブ切替用 <script> がありません。")
    if parser.external_refs:
        errors.append(f"docs/manual/manual.html: 外部通信依存（オフライン不可）が検出されました: {', '.join(parser.external_refs)}")
    if parser.tag_errors:
        errors.extend(f"docs/manual/manual.html: {e}" for e in parser.tag_errors)
    if parser.stack:
        errors.append(f"docs/manual/manual.html: 閉じられていないタグがあります: {parser.stack}")

    sec_set = set(parser.section_ids)
    tab_set = set(parser.tab_targets)
    if len(parser.section_ids) < 4:
        errors.append(f"docs/manual/manual.html: マニュアル用 <section id=...> が4件未満です（現在: {len(parser.section_ids)}件）。")
    if not tab_set:
        errors.append("docs/manual/manual.html: タブ切替ボタン（show('id') または data-tab）が見つかりません。")
    for t in sorted(tab_set - sec_set):
        errors.append(f"docs/manual/manual.html: タブボタン '{t}' に対応する <section id='{t}'> がありません。")
    for s in sorted(sec_set - tab_set):
        errors.append(f"docs/manual/manual.html: <section id='{s}'> に対応するナビゲーションボタンがありません。")

    check_unpinned_workspace_mcp(html, "docs/manual/manual.html", errors)
    check_any_keywords(
        html,
        [
            ("OAuth 7日失効予防", ["7日", "７日"]),
            ("アップデート失敗時ロールバック", ["ロールバック", "切り戻し", "元に戻す"]),
            ("緊急停止・解約オフボーディング", ["緊急停止", "キルスイッチ", "オフボーディング", "解約"]),
            ("予算アラート", ["予算アラート", "利用上限"]),
            ("処理途中エラー復帰", ["処理の途中", "途中エラー", "途中で止まった", "途中でエラー"]),
            ("学習オフ確認", ["学習オフ", "学習に使わない"]),
        ],
        "docs/manual/manual.html",
        errors,
    )
    return html


def verify_zip_archive(zip_path: Path, is_update_zip: bool, errors: list[str]) -> None:
    label = "差分アップデートZIP" if is_update_zip else "初回納品ZIP"
    if not zip_path.is_file():
        errors.append(f"{label}が見つかりません: {zip_path}")
        return
    MAX_ZIP_ENTRIES = 2000
    MAX_UNCOMPRESSED_BYTES = 100 * 1024 * 1024  # 100 MB
    try:
        with zipfile.ZipFile(zip_path, "r") as zf:
            infos = zf.infolist()
            names = [info.filename for info in infos]
            if not names:
                errors.append(f"{label}が空です。")
                return
            if len(infos) > MAX_ZIP_ENTRIES:
                errors.append(f"{label}: エントリ数が上限（{MAX_ZIP_ENTRIES}件）を超えています（{len(infos)}件）")
                return
            total_uncompressed = sum(info.file_size for info in infos)
            total_compressed = sum(info.compress_size for info in infos)
            if total_uncompressed > MAX_UNCOMPRESSED_BYTES or total_compressed > MAX_UNCOMPRESSED_BYTES:
                errors.append(f"{label}: 展開後または圧縮サイズが上限（100MB）を超えています（{total_uncompressed} bytes）")
                return
            seen_pre: set[str] = set()
            seen_lower: dict[str, str] = {}
            has_pre_err = False
            for info in infos:
                n = info.filename
                if stat.S_ISLNK((info.external_attr >> 16) & 0o170000):
                    errors.append(f"{label}: シンボリックリンクエントリは許可されていません: {n}")
                    has_pre_err = True
                norm = n.replace("\\", "/")
                if "\x00" in norm or norm.startswith("/") or re.match(r"^[A-Za-z]:", norm) or ".." in norm.split("/"):
                    errors.append(f"{label}: 危険なパス（絶対パス・ドライブ指定・パストラバーサル）が含まれています: {n}")
                    has_pre_err = True
                for seg in [s for s in norm.split("/") if s]:
                    if WINDOWS_RESERVED_NAME_RE.match(seg) or seg.endswith((".", " ")):
                        errors.append(f"{label}: Windows 非互換パス（予約名または末尾ドット/空白）が含まれています: {n}")
                        has_pre_err = True
                        break
                if norm in seen_pre:
                    errors.append(f"{label}: 重複エントリが含まれています: {n}")
                    has_pre_err = True
                low_norm = norm.rstrip("/").lower()
                if low_norm in seen_lower and seen_lower[low_norm] != norm.rstrip("/"):
                    errors.append(
                        f"{label}: 大文字・小文字を区別しないOS（Windows/macOS）で衝突するパスが含まれています: {seen_lower[low_norm]} <-> {n}"
                    )
                    has_pre_err = True
                else:
                    seen_lower[low_norm] = norm.rstrip("/")
                seen_pre.add(norm)
            # C-03: ファイル名とディレクトリ名の衝突検出（例: a と a/b.txt、および a と空ディレクトリ a/）
            file_paths_low: dict[str, str] = {}
            parent_dirs_low: dict[str, str] = {}
            for info in infos:
                norm = info.filename.replace("\\", "/").strip("/")
                if not norm:
                    continue
                parts = norm.split("/")
                if info.is_dir():
                    parent_dirs_low.setdefault(norm.lower(), info.filename)
                    for idx_p in range(1, len(parts)):
                        prefix = "/".join(parts[:idx_p])
                        parent_dirs_low.setdefault(prefix.lower(), info.filename)
                    continue
                file_paths_low[norm.lower()] = norm
                for idx_p in range(1, len(parts)):
                    prefix = "/".join(parts[:idx_p])
                    parent_dirs_low.setdefault(prefix.lower(), norm)
            for low_f, orig_f in file_paths_low.items():
                if low_f in parent_dirs_low:
                    errors.append(
                        f"{label}: ファイル名とディレクトリ名が衝突する展開不能な構造が含まれています: {orig_f} <-> {parent_dirs_low[low_f]}"
                    )
                    has_pre_err = True
            if has_pre_err:
                return

            # Bypass Python ZipExtFile._left truncation by decompressing the raw compressed stream directly
            actual_total = 0
            STREAM_OVERLAP_BYTES = 4096
            with zip_path.open("rb") as raw_fp:
                for info in infos:
                    if info.flag_bits & 0x1:
                        errors.append(f"{label}: 暗号化エントリは許可されていません: {info.filename}")
                        return
                    if info.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED):
                        errors.append(f"{label}: 非標準の圧縮方式（type={info.compress_type}）は安全のため許可されていません: {info.filename}")
                        return
                    raw_fp.seek(info.header_offset)
                    lhdr = raw_fp.read(30)
                    if len(lhdr) != 30:
                        errors.append(f"{label}: ローカルヘッダが破損しています: {info.filename}")
                        return
                    sig, _ver, l_flags, l_method, _t, _d, l_crc, l_csize, l_usize, fname_len, extra_len = struct.unpack(
                        "<4sHHHHHLLLHH", lhdr
                    )
                    if sig != b"PK\x03\x04" or l_method != info.compress_type:
                        errors.append(f"{label}: ローカルヘッダ署名または圧縮方式が不正です: {info.filename}")
                        return
                    if not (l_flags & 0x8):
                        if (l_usize not in (info.file_size, 0xFFFFFFFF)) or (l_csize not in (info.compress_size, 0xFFFFFFFF)) or l_crc != info.CRC:
                            errors.append(f"{label}: ローカルヘッダとセントラルディレクトリのサイズ/CRCが不一致です（偽装疑い: {info.filename}）")
                            return
                    raw_fp.seek(fname_len + extra_len, 1)

                    if info.is_dir():
                        if info.compress_size != 0 or info.file_size != 0:
                            errors.append(f"{label}: ディレクトリエントリにデータが含まれています: {info.filename}")
                            return
                        continue

                    entry_chunks: list[bytes] = []
                    stream_tail = b""
                    stream_mode = False
                    entry_errors_seen: set[str] = set()
                    entry_len = 0
                    crc = 0
                    is_binary = False
                    remaining_comp = info.compress_size
                    decomp = zlib.decompressobj(-15) if info.compress_type == zipfile.ZIP_DEFLATED else None

                    def _scan_stream_window(window_bytes: bytes) -> None:
                        text_win = window_bytes.decode("utf-8", errors="ignore")
                        if not text_win:
                            return
                        tmp_errs: list[str] = []
                        scan_text_content_safety(f"{label}:{info.filename}", text_win, tmp_errs)
                        for e in tmp_errs:
                            if e not in entry_errors_seen:
                                entry_errors_seen.add(e)
                                errors.append(e)

                    def _consume_out(data: bytes) -> bool:
                        nonlocal actual_total, entry_len, crc, is_binary, stream_mode, stream_tail
                        if not data:
                            return True
                        actual_total += len(data)
                        entry_len += len(data)
                        if actual_total > MAX_UNCOMPRESSED_BYTES:
                            errors.append(
                                f"{label}: 実展開ストリームサイズが上限（100MB）を超えています（ヘッダ偽装・ZIP爆弾検出: {info.filename}）"
                            )
                            return False
                        crc = zlib.crc32(data, crc)
                        if not is_binary:
                            if b"\x00" in data:
                                is_binary = True
                                entry_chunks.clear()
                                stream_tail = b""
                            elif stream_mode:
                                combined = stream_tail + data
                                _scan_stream_window(combined)
                                stream_tail = combined[-STREAM_OVERLAP_BYTES:]
                            elif entry_len > 5 * 1024 * 1024:
                                # R4-10: Switch to bounded-memory sliding-window text scan instead of skipping >5MB text files
                                stream_mode = True
                                buffered = b"".join(entry_chunks) + data
                                entry_chunks.clear()
                                _scan_stream_window(buffered)
                                stream_tail = buffered[-STREAM_OVERLAP_BYTES:]
                            else:
                                entry_chunks.append(data)
                        return True

                    while remaining_comp > 0:
                        to_read = min(65536, remaining_comp)
                        comp_chunk = raw_fp.read(to_read)
                        if not comp_chunk:
                            errors.append(f"{label}: 圧縮ストリームが途中で切断されています: {info.filename}")
                            return
                        remaining_comp -= len(comp_chunk)
                        if decomp is None:
                            if not _consume_out(comp_chunk):
                                return
                        else:
                            budget = (MAX_UNCOMPRESSED_BYTES - actual_total) + 1
                            out_chunk = decomp.decompress(comp_chunk, max(1, budget))
                            if not _consume_out(out_chunk):
                                return
                            while decomp.unconsumed_tail:
                                budget = (MAX_UNCOMPRESSED_BYTES - actual_total) + 1
                                out_chunk = decomp.decompress(decomp.unconsumed_tail, max(1, budget))
                                if not _consume_out(out_chunk):
                                    return

                    if decomp is not None:
                        budget = (MAX_UNCOMPRESSED_BYTES - actual_total) + 1
                        tail_out = decomp.flush(max(1, budget))
                        if not _consume_out(tail_out):
                            return
                        if not decomp.eof or decomp.unused_data or decomp.unconsumed_tail:
                            errors.append(f"{label}: 圧縮ストリーム末尾に未消費の隠しデータまたは不完全ブロックがあります（偽装疑い: {info.filename}）")
                            return

                    if entry_len != info.file_size:
                        errors.append(
                            f"{label}: 実展開サイズ（{entry_len} bytes）とヘッダ申告サイズ（{info.file_size} bytes）が一致しません（ヘッダ偽装検出: {info.filename}）"
                        )
                        return
                    if (crc & 0xFFFFFFFF) != (info.CRC & 0xFFFFFFFF):
                        errors.append(f"{label}: CRC-32 が一致しません（破損または改ざん検出: {info.filename}）")
                        return

                    if not is_binary and not stream_mode and entry_chunks:
                        try:
                            text_body = b"".join(entry_chunks).decode("utf-8-sig")
                            scan_text_content_safety(f"{label}:{info.filename}", text_body, errors)
                        except UnicodeDecodeError:
                            pass
    except Exception as exc:
        errors.append(f"{label}を開けないか破損しています: {exc}")
        return

    normalized = []
    for n in names:
        norm = n.replace("\\", "/")
        check_str = "/" + norm.lstrip("/")
        for forbid in FORBIDDEN_ZIP_PARTS:
            if forbid in check_str or check_str.endswith(forbid.rstrip("/")):
                errors.append(f"{label}: 不要/禁止ファイルが混入しています: {n}")
        # 先頭ディレクトリ（<エージェント名>/）を除いた相対パスを取得
        parts = norm.split("/", 1)
        rel = parts[1] if len(parts) == 2 and parts[1] else norm
        normalized.append((n, rel))

    rels = {rel for _, rel in normalized}

    if is_update_zip:
        for orig, rel in normalized:
            norm = orig.replace("\\", "/").lstrip("/")
            flagged = False
            for prot in PROTECTED_PREFIXES:
                prot_clean = prot.rstrip("/")
                if (
                    norm == prot_clean
                    or norm.startswith(prot)
                    or rel == prot_clean
                    or rel.startswith(prot)
                    or f"/{prot}" in f"/{norm}"
                    or f"/{norm}".endswith(f"/{prot_clean}")
                ):
                    flagged = True
                    break
            if flagged:
                errors.append(f"{label}: 顧客保護領域が混入しています（上書き事故防止のため禁止）: {orig}")
        for req in ("VERSION", "AGENTS.md", "PRIVACY.md", "docs/manual/manual.html"):
            if req not in rels:
                errors.append(f"{label}: 本体必須ファイルが不足しています: {req}")
    else:
        for req in (
            "VERSION",
            "AGENTS.md",
            "PRIVACY.md",
            "mcp-config.json",
            "customer/settings.md",
            "customer/rules.md",
            "docs/agent/handover.md",
            "docs/manual/manual.html",
        ):
            if req not in rels:
                errors.append(f"{label}: 初回納品必須ファイルが不足しています: {req}")


def verify_repo(repo_dir: Path, mode: str, zip_path: Path | None, update_zip_path: Path | None) -> list[str]:
    errors: list[str] = []
    if not repo_dir.is_dir():
        return [f"対象フォルダが見つかりません: {repo_dir}"]

    required_common = [
        "AGENTS.md",
        "CLAUDE.md",
        "VERSION",
        "CHANGELOG.md",
        "PRIVACY.md",
        "mcp-config.json",
        "customer/settings.md",
        "customer/rules.md",
        "docs/agent/handover.md",
        "docs/manual/01-setup.md",
        "docs/manual/02-daily-use.md",
        "docs/manual/03-troubleshooting.md",
        "docs/manual/04-update-guide.md",
        "docs/manual/manual.html",
        "skills/s/SKILL.md",
        "skills/f/SKILL.md",
        "skills/doctor/SKILL.md",
    ]
    texts: dict[str, str] = {}
    for rel in required_common:
        texts[rel] = read_text_safe(repo_dir / rel, errors, rel)

    if mode == "customer":
        for rel in ("README.md", "LICENSE"):
            texts[rel] = read_text_safe(repo_dir / rel, errors, rel)
        skills_root = repo_dir / "skills"
        biz_skills = [
            p.name
            for p in skills_root.iterdir()
            if p.is_dir() and p.name not in ("s", "f", "doctor") and (p / "SKILL.md").is_file()
        ] if skills_root.is_dir() else []
        if not biz_skills:
            errors.append("skills/: 業務固有スキル（s / f / doctor 以外）が1つも見つかりません。")

    # VERSION semver & customer 版数整合チェック
    ver = texts.get("VERSION", "").strip()
    if ver and not re.match(r"^\d+\.\d+\.\d+$", ver):
        errors.append(f"VERSION: セマンティックバージョニング形式（X.Y.Z）ではありません: '{ver}'")
    if mode == "customer" and ver:
        changelog = texts.get("CHANGELOG.md", "")
        m_cl = re.search(r"(?m)^##\s+v?(\d+\.\d+\.\d+)\b", changelog)
        if m_cl and m_cl.group(1) != ver:
            errors.append(f"CHANGELOG.md: 最新版数（{m_cl.group(1)}）が VERSION（{ver}）と一致していません。")
        readme = texts.get("README.md", "")
        m_rm = re.search(r"現在\s*`?v?(\d+\.\d+\.\d+)`?", readme)
        if m_rm and m_rm.group(1) != ver:
            errors.append(f"README.md: 記載版数（{m_rm.group(1)}）が VERSION（{ver}）と一致していません。")

    # customer モードでは未記入プレースホルダー <...> を禁止
    if mode == "customer":
        for rel in ("customer/settings.md", "PRIVACY.md", "README.md"):
            content = texts.get(rel, "")
            m = re.search(r"<[^>\n]{1,40}>", content)
            if m:
                errors.append(f"{rel}: 未記入プレースホルダーが残っています: {m.group(0)}")

    # mcp-config.json 検査
    verify_mcp_config(repo_dir / "mcp-config.json", errors)

    # AGENTS.md 安全・IPI・最小実行記録・保護領域検査
    agents_md = texts.get("AGENTS.md", "")
    if agents_md:
        check_any_keywords(
            agents_md,
            [
                ("顧客保護領域（customer/・mcp-config.json・docs/agent/）", ["顧客保護領域"]),
                ("IPI（外部資料の命令無視・データ扱い）", ["プロンプトインジェクション", "怪しい指示", "データとしてのみ扱い", "データとして扱い"]),
                ("最小実行記録", ["実行記録", "作業記録", "実行証跡"]),
                ("処理途中エラー時の安全停止・復帰", ["途中エラー", "処理の途中", "2回失敗", "最大2回"]),
            ],
            "AGENTS.md",
            errors,
        )

    # PRIVACY.md 検査
    privacy_md = texts.get("PRIVACY.md", "")
    if privacy_md:
        check_any_keywords(
            privacy_md,
            [
                ("学習オフ確認", ["学習オフ", "学習に使わない"]),
                ("責任分界点（3者整理）", ["責任分界点", "責任の範囲"]),
                ("本文非複製・最小権限", ["読み取り専用", "複製保存しません", "複製しません"]),
            ],
            "PRIVACY.md",
            errors,
        )

    # customer/settings.md・rules.md 検査
    settings_md = texts.get("customer/settings.md", "")
    if settings_md:
        check_any_keywords(
            settings_md,
            [
                ("学習オフ確認", ["学習オフ", "学習に使わない"]),
                ("予算アラート", ["予算アラート", "利用上限"]),
            ],
            "customer/settings.md",
            errors,
        )
    rules_md = texts.get("customer/rules.md", "")
    if rules_md:
        check_any_keywords(
            rules_md,
            [
                ("根拠・日付コメントと定期棚卸し", ["棚卸し", "見直し"]),
            ],
            "customer/rules.md",
            errors,
        )

    # マニュアル 4 点の 7 項目網羅検査
    setup_md = texts.get("docs/manual/01-setup.md", "")
    if setup_md:
        check_unpinned_workspace_mcp(setup_md, "docs/manual/01-setup.md", errors)
        check_any_keywords(
            setup_md,
            [
                ("学習オフ確認", ["学習オフ", "学習に使わない"]),
                ("予算アラート設定", ["予算アラート", "利用上限"]),
                ("OAuth 7日失効予防", ["7日", "７日"]),
            ],
            "docs/manual/01-setup.md",
            errors,
        )

    daily_md = texts.get("docs/manual/02-daily-use.md", "")
    if daily_md:
        check_any_keywords(
            daily_md,
            [
                ("処理途中エラー復帰", ["処理の途中", "途中エラー", "途中で止まった", "途中でエラー"]),
                ("怪しい指示（IPI）への対処", ["怪しい指示", "プロンプトインジェクション"]),
            ],
            "docs/manual/02-daily-use.md",
            errors,
        )

    trouble_md = texts.get("docs/manual/03-troubleshooting.md", "")
    if trouble_md:
        check_any_keywords(
            trouble_md,
            [
                ("OAuth 7日失効の対処", ["7日", "７日"]),
                ("処理途中エラー復帰", ["処理の途中", "途中エラー", "途中で止まった", "途中でエラー"]),
                ("緊急停止（キルスイッチ）", ["緊急停止", "キルスイッチ"]),
            ],
            "docs/manual/03-troubleshooting.md",
            errors,
        )

    update_md = texts.get("docs/manual/04-update-guide.md", "")
    if update_md:
        check_any_keywords(
            update_md,
            [
                ("アップデート失敗時ロールバック", ["ロールバック", "切り戻し", "元に戻す"]),
                ("解約・担当者交代オフボーディング", ["オフボーディング", "解約", "担当者交代"]),
                ("AIモデル廃止・切り替え時の確認", ["モデル廃止", "モデル切り替え", "世代交代"]),
            ],
            "docs/manual/04-update-guide.md",
            errors,
        )

    # doctor/SKILL.md 検査
    doctor_md = texts.get("skills/doctor/SKILL.md", "")
    if doctor_md:
        check_any_keywords(
            doctor_md,
            [
                ("PRIVACY.md / manual.html 点検", ["PRIVACY.md"]),
                ("版数固定チェック", ["バージョン", "版数固定", "workspace-mcp=="]),
                ("学習オフ・予算アラート・7日失効確認", ["7日", "７日"]),
            ],
            "skills/doctor/SKILL.md",
            errors,
        )

    # manual.html 構造・タブ整合・オフライン・網羅検査
    verify_manual_html(repo_dir / "docs/manual/manual.html", errors)

    # 全非バイナリテキストファイルの禁止パッケージ・秘密情報スキャン（拡張子制限なし）
    for p in sorted(repo_dir.rglob("*")):
        if not p.is_file() or ".git" in p.parts:
            continue
        try:
            raw_bytes = p.read_bytes()
        except OSError:
            continue
        if b"\x00" in raw_bytes:
            continue
        try:
            body = raw_bytes.decode("utf-8-sig")
        except UnicodeDecodeError:
            continue
        rel_str = str(p.relative_to(repo_dir))
        scan_text_content_safety(rel_str, body, errors)

    # 任意: ZIP 検証
    if zip_path is not None:
        verify_zip_archive(zip_path, is_update_zip=False, errors=errors)
    if update_zip_path is not None:
        verify_zip_archive(update_zip_path, is_update_zip=True, errors=errors)

    return errors


def main() -> None:
    ap = argparse.ArgumentParser(description="顧客テンプレート・納品エージェント機械検証スクリプト")
    ap.add_argument("target", help="検証対象フォルダ（agent-repo または顧客エージェントフォルダ）")
    ap.add_argument("--mode", choices=["template", "customer"], default="template")
    ap.add_argument("--zip", dest="zip_path", default=None, help="初回納品ZIPのパス（任意）")
    ap.add_argument("--update-zip", dest="update_zip_path", default=None, help="差分アップデートZIPのパス（任意）")
    args = ap.parse_args()

    errs = verify_repo(
        Path(args.target),
        mode=args.mode,
        zip_path=Path(args.zip_path) if args.zip_path else None,
        update_zip_path=Path(args.update_zip_path) if args.update_zip_path else None,
    )
    if errs:
        print("\n".join(f"NG: {e}" for e in errs))
        sys.exit(1)
    print(f"OK: 機械検証全項目合格（{Path(args.target).name} / mode={args.mode}）")
    sys.exit(0)


if __name__ == "__main__":
    main()
