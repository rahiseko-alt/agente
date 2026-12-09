"""Real AI chat backend for agente Live Studio (Python 3 stdlib only, zero extra deps).

Auto-detects available local CLI or API key in priority order:
  1. `claude` CLI (Claude Code) -> executes inside repo root with full workspace context
  2. `codex` CLI (OpenAI Codex) -> executes inside repo root
  3. `GEMINI_API_KEY`           -> Gemini REST API via urllib.request
  4. `OPENAI_API_KEY`           -> OpenAI Chat Completions API via urllib.request
  5. `ANTHROPIC_API_KEY`        -> Anthropic Messages API via urllib.request

Never logs or returns secret keys. Model defaults are loaded from docs/security/shared-config.json.
"""

from __future__ import annotations

import json
import os
from pathlib import Path
import re
import shutil
import signal
import subprocess
import threading
from typing import Any
import urllib.error
import urllib.request

_FALLBACK_SYSTEM_PROMPT = (
    "あなたは非エンジニア向けに専用エージェントや業務システムを仕立てる制作AIです。"
    "専門用語を避け、平易な日本語で結論から短く答えてください。"
    "ゼロからコードを自作するのではなく、既存SaaS・公式MCP・公式API・安全な実績OSS（MIT/Apache-2.0等）をリンクし、"
    "コードは最小のツナギ・クッション・安全ガードとして構成してください。"
    "ヒアリングの質問は1回2問まで・1問2行以内で簡潔に聞いてください。"
)

BUILD_INTENT_RE = re.compile(r"進め|作っ|構築|実装|直し|修正|検証|テスト|^go$|^ok$", re.IGNORECASE)
CLI_TIMEOUT_SECONDS = 180
API_TIMEOUT_SECONDS = 90

_SHARED_CFG_PATH = Path(__file__).resolve().parents[2] / "docs" / "security" / "shared-config.json"
_BRAIN_JSON_PATH = Path(__file__).resolve().parent / "agente-brain.json"
_PROC_LOCK = threading.Lock()
_ACTIVE_PROCS: set[subprocess.Popen[str]] = set()
_CANCEL_EPOCH = 0


def _load_unified_system_prompt() -> str:
    """A-01: agente本体正本（agente-brain.json の corePrompt）を読み込み、CLI/API 間のルールを統一する。"""
    try:
        if _BRAIN_JSON_PATH.is_file():
            brain = json.loads(_BRAIN_JSON_PATH.read_text(encoding="utf-8"))
            core = brain.get("corePrompt")
            if isinstance(core, str) and core.strip():
                return core
    except Exception:
        pass
    return _FALLBACK_SYSTEM_PROMPT


SYSTEM_PROMPT = _load_unified_system_prompt()


def _load_default_models() -> dict[str, str]:
    data = json.loads(_SHARED_CFG_PATH.read_text(encoding="utf-8"))
    return dict(data["models"]["defaults"])


DEFAULT_MODELS = _load_default_models()


def _terminate_process_tree(proc: subprocess.Popen[str]) -> bool:
    """N4 / R4-08: 子プロセスおよび孫プロセス（プロセスグループ/ツリー全体）を OS 別に確実に停止する。"""
    if proc.poll() is not None:
        return True
    try:
        if os.name == "nt":
            subprocess.run(
                ["taskkill", "/T", "/F", "/PID", str(proc.pid)],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=5,
                check=False,
            )
        else:
            pgid = os.getpgid(proc.pid)
            os.killpg(pgid, signal.SIGTERM)
            try:
                proc.wait(timeout=2)
            except subprocess.TimeoutExpired:
                os.killpg(pgid, signal.SIGKILL)
        proc.wait(timeout=2)
    except Exception:
        try:
            proc.kill()
            proc.wait(timeout=1)
        except Exception:
            pass
    return proc.poll() is not None


def cancel_active_turn() -> int:
    """Terminate all active CLI process trees and invalidate in-flight turns (H-08 / R3-07 / N4 / R4-08)."""
    global _CANCEL_EPOCH
    with _PROC_LOCK:
        _CANCEL_EPOCH += 1
        procs = list(_ACTIVE_PROCS)
        _ACTIVE_PROCS.clear()
    stopped = 0
    for proc in procs:
        if proc.poll() is None:
            _terminate_process_tree(proc)
            stopped += 1
    return stopped


def detect_backend(preferred: str = "auto") -> dict[str, str]:
    pref = (preferred or "auto").strip().lower()
    checks = [
        ("claude", lambda: bool(shutil.which("claude")), "Claude Code CLI（手元ツール連動）"),
        ("codex", lambda: bool(shutil.which("codex")), "Codex CLI（手元ツール連動）"),
        ("gemini", lambda: bool(os.environ.get("GEMINI_API_KEY")), "Gemini API（環境変数）"),
        ("openai", lambda: bool(os.environ.get("OPENAI_API_KEY")), "OpenAI API（環境変数）"),
        ("anthropic", lambda: bool(os.environ.get("ANTHROPIC_API_KEY")), "Anthropic API（環境変数）"),
    ]
    if pref != "auto":
        for name, ok_fn, label in checks:
            if name == pref and ok_fn():
                return {"id": name, "label": label}
        return {"id": "none", "label": f"指定バックエンド '{pref}' が利用できません"}

    for name, ok_fn, label in checks:
        if ok_fn():
            return {"id": name, "label": label}
    return {"id": "none", "label": "未接続（claude / codex CLI または APIキー未設定）"}


def _format_prompt_with_history(message: str, history: list[dict[str, str]]) -> str:
    recent = history[-8:]
    lines = [SYSTEM_PROMPT, ""]
    for turn in recent:
        role = "利用者" if turn.get("role") == "user" else "AI"
        lines.append(f"{role}: {turn.get('text', '')}")
    lines.append(f"利用者: {message}")
    lines.append("AI:")
    return "\n".join(lines)


def _call_cli(cmd: list[str], cwd: Path, stdin_text: str | None = None, expected_epoch: int | None = None) -> str:
    resolved = shutil.which(cmd[0]) or cmd[0]
    safe_cmd = [resolved, *cmd[1:]]
    popen_kwargs: dict[str, Any] = {
        "stdin": subprocess.PIPE if stdin_text is not None else subprocess.DEVNULL,
        "stdout": subprocess.PIPE,
        "stderr": subprocess.PIPE,
        "cwd": str(cwd),
        "text": True,
        "encoding": "utf-8",
        "errors": "replace",
    }
    if os.name == "nt":
        popen_kwargs["creationflags"] = getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0x00000200)
    else:
        popen_kwargs["start_new_session"] = True
    proc = subprocess.Popen(safe_cmd, **popen_kwargs)
    cancelled_at_spawn = False
    with _PROC_LOCK:
        if expected_epoch is not None and _CANCEL_EPOCH != expected_epoch:
            cancelled_at_spawn = True
        else:
            _ACTIVE_PROCS.add(proc)
    if cancelled_at_spawn:
        _terminate_process_tree(proc)
        proc.communicate()
        raise RuntimeError("CLI実行がキャンセルされました")
    try:
        stdout_s, stderr_s = proc.communicate(input=stdin_text, timeout=CLI_TIMEOUT_SECONDS)
    except subprocess.TimeoutExpired as exc:
        _terminate_process_tree(proc)
        proc.communicate()
        raise RuntimeError(f"CLI実行タイムアウト（{CLI_TIMEOUT_SECONDS}秒）") from exc
    finally:
        with _PROC_LOCK:
            _ACTIVE_PROCS.discard(proc)

    out = (stdout_s or "").strip()
    err = (stderr_s or "").strip()
    if proc.returncode != 0:
        raise RuntimeError(err or out or f"CLI終了コード {proc.returncode}")
    return out or "（応答が空でした）"


def _http_post_json(url: str, headers: dict[str, str], payload: dict[str, Any]) -> dict[str, Any]:
    body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(url, data=body, headers={"Content-Type": "application/json", **headers}, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=API_TIMEOUT_SECONDS) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        raise RuntimeError(f"API HTTP {exc.code}") from exc
    except urllib.error.URLError as exc:
        raise RuntimeError(f"API接続エラー: {exc.reason}") from exc


def _call_gemini(message: str, history: list[dict[str, str]]) -> str:
    api_key = os.environ["GEMINI_API_KEY"]
    model = os.environ.get("GEMINI_MODEL", DEFAULT_MODELS["gemini"])
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
    contents = []
    for t in history[-10:]:
        contents.append({"role": "user" if t.get("role") == "user" else "model", "parts": [{"text": t.get("text", "")}]})
    contents.append({"role": "user", "parts": [{"text": message}]})
    data = _http_post_json(
        url,
        {"x-goog-api-key": api_key},
        {"system_instruction": {"parts": [{"text": SYSTEM_PROMPT}]}, "contents": contents},
    )
    cands = data.get("candidates") or []
    parts = (cands[0].get("content") or {}).get("parts") or [] if cands else []
    return "".join(p.get("text", "") for p in parts).strip() or "（応答が空でした）"


def _call_openai(message: str, history: list[dict[str, str]]) -> str:
    api_key = os.environ["OPENAI_API_KEY"]
    model = os.environ.get("OPENAI_MODEL", DEFAULT_MODELS["openai"])
    msgs = [{"role": "system", "content": SYSTEM_PROMPT}]
    for t in history[-10:]:
        msgs.append({"role": "user" if t.get("role") == "user" else "assistant", "content": t.get("text", "")})
    msgs.append({"role": "user", "content": message})
    data = _http_post_json(
        "https://api.openai.com/v1/chat/completions",
        {"Authorization": f"Bearer {api_key}"},
        {"model": model, "messages": msgs},
    )
    choices = data.get("choices") or []
    return ((choices[0].get("message") or {}).get("content") or "").strip() if choices else "（応答が空でした）"


def _call_anthropic(message: str, history: list[dict[str, str]]) -> str:
    api_key = os.environ["ANTHROPIC_API_KEY"]
    model = os.environ.get("ANTHROPIC_MODEL", DEFAULT_MODELS["claude"])
    msgs = []
    for t in history[-10:]:
        msgs.append({"role": "user" if t.get("role") == "user" else "assistant", "content": t.get("text", "")})
    msgs.append({"role": "user", "content": message})
    data = _http_post_json(
        "https://api.anthropic.com/v1/messages",
        {"x-api-key": api_key, "anthropic-version": "2023-06-01"},
        {"model": model, "max_tokens": 1024, "system": SYSTEM_PROMPT, "messages": msgs},
    )
    blocks = data.get("content") or []
    return "".join(b.get("text", "") for b in blocks if b.get("type") == "text").strip() or "（応答が空でした）"


SAFE_PROJECT_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
WRITE_STAGES = {"build", "debug"}
KNOWN_STAGES = {"hearing", "requirements", "explore", "plan", "build", "review", "debug", "done"}


def _load_shared_secret_rules() -> tuple[list[tuple[re.Pattern[str], str]], re.Pattern[str], tuple[str, ...]]:
    data = json.loads(_SHARED_CFG_PATH.read_text(encoding="utf-8"))
    sec = data["secrets"]
    patterns = [(re.compile(item["regex"]), item["label"]) for item in sec["patterns"]]
    assign_re = re.compile(sec["assignRegex"], re.IGNORECASE)
    hints = tuple(sec["placeholderHints"])
    return patterns, assign_re, hints


_SECRET_PATTERNS, _ASSIGN_SECRET_RE, _PLACEHOLDER_HINTS = _load_shared_secret_rules()
_CC_RE = re.compile(r"(?<![0-9])(?:\d[ -]?){13,19}(?![0-9])")
_MYNUM_RE = re.compile(r"(?:マイナンバー|個人番号)[^\n]{0,16}(?<![0-9])\d{4}[-\s]?\d{4}[-\s]?\d{4}(?![0-9])")
_EMAIL_RE = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
_PHONE_RE = re.compile(r"(?<![0-9])(?:0[789]0[-\s]?\d{4}[-\s]?\d{4}|0\d{1,4}-\d{1,4}-\d{3,4})(?![0-9])")
_PII_LABEL_RE = re.compile(r"(?:顧客名|氏名|お名前|本名|住所|所在地)\s*[:：]\s*\S+")

_SAFE_SPDX_LICENSES = {"MIT", "Apache-2.0", "BSD-2-Clause", "BSD-3-Clause", "ISC", "MPL-2.0", "0BSD", "Unlicense"}
_UNCERTAIN_REQ_RE = re.compile(
    r"<未記入>|\[未確定\]|(?<!解消・)未確定|\bTODO\b|\bTBD\b|未定|未聴取|未確認|未設定|確認待ち|確認中|確認予定|検討中|調整中|保留|後日|のちほど|後ほど|別途|要相談|相談のうえ|相談して|後で相談|あとで相談|後で決め|あとで決め|追って|これから決め|AI推測|AI推定|分からない|わからない|不明|(?<![ァ-ヶー])仮(?![定名])"
)
_SLOT_LABEL_RES = [
    re.compile(r"(?:使う人|利用者|人数|担当|決裁者|対象者|ユーザー)"),
    re.compile(r"(?:端末|OS|パソコン|PC|(?<!AI)環境|Windows|macOS|スマホ)", re.IGNORECASE),
    re.compile(r"(?:既存ツール|(?<!AI)ツール|連携|乗り換え|Google|Excel|スプレッドシート|Slack|LINE|メール|CSV|SaaS)", re.IGNORECASE),
    re.compile(r"(?:AI利用|AI環境|AI有無|AIツール|Claude|Cursor|Codex|ChatGPT|Gemini|LLM)", re.IGNORECASE),
    re.compile(r"(?:導入|権限|制約|インストール|社内規定|制限)"),
    re.compile(r"(?:データ|機密|個人情報|実物|見本|サンプル|資料|ファイル)"),
    re.compile(r"(?:頻度|処理量|正確さ|精度|件数|回数|誤差|品質基準)"),
    re.compile(r"(?:費用|予算|月額|コスト|料金|課金|上限)"),
    re.compile(r"(?:希望時期|進め方|スケジュール|納期|目的|ゴール|対象範囲|範囲|完了条件|成果物|出力形式)"),
    re.compile(r"(?:安全|禁止|事前確認|確認境界|非破壊|削除|外部送信|保護|ロールバック)"),
]
_GATE_LOCK = threading.Lock()
_SERVER_PROJECT_GATES: dict[str, dict[str, Any]] = {}


def _is_valid_luhn(digits: str) -> bool:
    total = 0
    alt = False
    for ch in reversed(digits):
        n = ord(ch) - 48
        if alt:
            n *= 2
            if n > 9:
                n -= 9
        total += n
        alt = not alt
    return total % 10 == 0


def scan_outbound_secrets(text: str) -> list[str]:
    """Review #3 / B-02: サーバー側（/api/chat）でも外部API・CLI送信前に秘密情報・個人情報を検査する。"""
    findings: list[str] = []
    if not text:
        return findings
    for pat, label in _SECRET_PATTERNS:
        if pat.search(text):
            findings.append(label)
    for m in _ASSIGN_SECRET_RE.finditer(text):
        val = m.group(1)
        low = val.lower()
        if any(h in low for h in _PLACEHOLDER_HINTS) or len(set(val)) <= 2:
            continue
        findings.append("秘密情報らしい生値の代入")
        break
    for m in _CC_RE.finditer(text):
        digits = re.sub(r"[^0-9]", "", m.group(0))
        if 13 <= len(digits) <= 19 and set(digits) != {"0"} and _is_valid_luhn(digits):
            findings.append("クレジットカード番号形式")
            break
    if _MYNUM_RE.search(text):
        findings.append("マイナンバー（個人番号）形式")
    if _EMAIL_RE.search(text):
        findings.append("メールアドレス（個人情報）")
    if _PHONE_RE.search(text):
        findings.append("電話番号（個人情報）")
    if _PII_LABEL_RE.search(text):
        findings.append("顧客氏名・住所ラベル付き個人情報")
    return list(dict.fromkeys(findings))


def _server_validate_requirements_text(text: str) -> bool:
    s = (text or "").strip()
    if len(s) < 80 or _UNCERTAIN_REQ_RE.search(s):
        return False
    lines = [ln.strip() for ln in s.splitlines() if ln.strip()]
    used: set[int] = set()
    for pat in _SLOT_LABEL_RES:
        matched = False
        for idx, raw_ln in enumerate(lines):
            if idx in used:
                continue
            ln = re.sub(r"^[-*•・\d.\)\]]+\s*", "", raw_ln).replace("**", "")
            m = re.match(r"^([^:：]{1,40})\s*[:：]\s*(.+)$", ln)
            if not m:
                continue
            label_p, val_p = m.group(1).strip(), m.group(2).strip()
            if not pat.search(label_p) or len(val_p) < 2 or _UNCERTAIN_REQ_RE.search(val_p):
                continue
            used.add(idx)
            matched = True
            break
        if not matched:
            return False
    return True


def _is_recent_iso_timestamp(ts_str: str, max_days: int = 730) -> bool:
    from datetime import datetime, timedelta, timezone
    try:
        dt = datetime.fromisoformat(ts_str.strip().replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        now = datetime.now(timezone.utc)
        return (now - dt) <= timedelta(days=max_days)
    except Exception:
        return False


def _server_validate_exploration_evidence(ev: Any, expected_spec_hash: str = "") -> bool:
    if not isinstance(ev, dict) or ev.get("verified") is not True:
        return False
    if expected_spec_hash:
        ev_hash = str(ev.get("specHash") or "").strip()
        if ev_hash != expected_spec_hash:
            return False
    mode = ev.get("mode")
    if mode == "standard_only_confirmed":
        return bool(str(ev.get("verifiedAt") or "").strip() and str(ev.get("reason") or "").strip())
    if mode == "github_api":
        repos = ev.get("repos")
        if not isinstance(repos, list) or not repos:
            return False
        for r in repos:
            if not isinstance(r, dict) or r.get("keep") is False or r.get("archived") is True:
                continue
            name = str(r.get("name") or "").strip()
            full_name = str(r.get("fullName") or "").strip()
            url = str(r.get("url") or "").strip()
            lic = str(r.get("license") or "").strip()
            pushed = str(r.get("pushedAt") or "").strip()
            if (
                name
                and re.match(r"^[^/\s]+/[^/\s]+$", full_name)
                and re.match(r"^https://github\.com/[^/\s]+/[^/\s]+", url, re.IGNORECASE)
                and lic in _SAFE_SPDX_LICENSES
                and pushed
                and _is_recent_iso_timestamp(pushed)
            ):
                return True
    return False


def verify_and_register_project_gate(
    project_id: str,
    requirements_text: str = "",
    exploration_evidence: Any = None,
) -> dict[str, Any]:
    """B-01: クライアント自己申告を信用せず、サーバー側で要件10枠・探索証跡を検証して案件権限を上書き登録する（空値送信時は確実に失効）。"""
    import hashlib
    pid = (project_id or "").strip()
    if not SAFE_PROJECT_ID_RE.match(pid):
        return {"ok": False, "error": f"不正な project_id です: {pid!r}"}
    req_trimmed = (requirements_text or "").strip()
    req_ok = _server_validate_requirements_text(req_trimmed)
    spec_hash = hashlib.sha256(req_trimmed.encode("utf-8")).hexdigest() if req_ok else ""
    exp_ok = _server_validate_exploration_evidence(exploration_evidence, expected_spec_hash=spec_hash) if req_ok else False
    state = {
        "requirements_verified": req_ok,
        "exploration_verified": exp_ok,
    }
    with _GATE_LOCK:
        _SERVER_PROJECT_GATES[pid] = state
    return {
        "ok": True,
        "project_id": pid,
        "requirements_verified": state["requirements_verified"],
        "exploration_verified": state["exploration_verified"],
    }


def clear_server_project_gate(project_id: str) -> None:
    with _GATE_LOCK:
        _SERVER_PROJECT_GATES.pop((project_id or "").strip(), None)


def get_server_project_gate(project_id: str) -> dict[str, bool]:
    with _GATE_LOCK:
        st = _SERVER_PROJECT_GATES.get((project_id or "").strip())
        if not st:
            return {"requirements_verified": False, "exploration_verified": False}
        return dict(st)


def resolve_isolated_project_workspace(repo_root: Path, project_id: str | None) -> Path:
    """R4-A01: 案件ごとに隔離された専用作業ディレクトリを返す（リポジトリ本体直下を CLI の cwd に渡さない）。"""
    pid = (project_id or "default").strip()
    if not SAFE_PROJECT_ID_RE.match(pid):
        raise ValueError(f"不正な project_id です（英数字・ハイフン・アンダースコアのみ許可）: {pid!r}")
    base = (repo_root / ".local" / "workspaces").resolve()
    target = (base / pid).resolve()
    if base not in target.parents:
        raise ValueError("隔離ワークスペース外のパスは許可されていません")
    target.mkdir(parents=True, exist_ok=True)
    return target


def validate_cli_execution_gate(
    stage: str = "hearing",
    requirements_locked: bool = False,
    exploration_verified: bool = False,
    allow_write: bool = False,
) -> tuple[bool, str, bool]:
    """R4-A01: CLI 起動前に工程ゲートと書き込み権限を機械判定する。(allowed, reason, can_write)"""
    st = (stage or "hearing").strip().lower()
    if st not in KNOWN_STAGES:
        return False, f"未知の工程 '{stage}' のため安全側で CLI 実行を拒否しました。", False
    if allow_write and st not in WRITE_STAGES:
        return False, f"読み取り専用工程 '{st}' では書き込み許可（allow_write=True）を使用できません。", False
    if st in WRITE_STAGES:
        if not requirements_locked:
            return False, "要件定義の本人承認（requirements_locked）が未完了のため、構築/書き込み系の CLI 実行を拒否しました。", False
        if not exploration_verified:
            return False, "実在OSS・外部装備の探索証跡（exploration_verified）が未完了のため、構築/書き込み系の CLI 実行を拒否しました。", False
        if not allow_write:
            return False, "書き込み許可（allow_write）が明示されていないため、構築/書き込み系の CLI 実行を拒否しました。", False
        return True, "", True
    return True, "", False


def run_chat_turn(
    message: str,
    history: list[dict[str, str]],
    broker: Any,
    repo_root: Path,
    preferred_backend: str = "auto",
    project_id: str | None = None,
    stage: str = "hearing",
    requirements_locked: bool = False,
    exploration_verified: bool = False,
    allow_write: bool = False,
) -> dict[str, Any]:
    with _PROC_LOCK:
        start_epoch = _CANCEL_EPOCH

    backend = detect_backend(preferred_backend)
    bid = backend["id"]

    # BS-31 / Review #3 / B-02: Always enforce secret/PII scan and server-side execution gate BEFORE backend availability checks
    combined_outbound = "\n".join([str(message or ""), *(str(t.get("text", "")) for t in (history or []))])
    secret_findings = scan_outbound_secrets(combined_outbound)
    if secret_findings:
        broker.update({"state": "idle", "tag": "BLOCKED", "title": "送信前機密検査により遮断しました"})
        return {
            "ok": False,
            "blocked": True,
            "backend": backend,
            "reply": f"🔒 サーバー側送信前機密検査で禁止情報（{'・'.join(secret_findings)}）を検出したため、送信を遮断しました。",
            "final_state": "idle",
        }

    # B-01: Never trust client-declared gate booleans alone; enforce server-verified project gate state for write stages
    srv_gate = get_server_project_gate(project_id or "default")
    effective_req_locked = bool(requirements_locked and srv_gate["requirements_verified"])
    effective_exp_verified = bool(exploration_verified and srv_gate["exploration_verified"])

    # R4-A01: Pre-execution stage & permission gate BEFORE spawning any local CLI process
    allowed, block_reason, can_write = validate_cli_execution_gate(
        stage=stage,
        requirements_locked=effective_req_locked,
        exploration_verified=effective_exp_verified,
        allow_write=allow_write,
    )
    if not allowed:
        broker.update({"state": "idle", "tag": "BLOCKED", "title": "工程ゲートにより実行を遮断しました"})
        return {
            "ok": False,
            "blocked": True,
            "backend": backend,
            "reply": f"🔒 実行前ゲート遮断: {block_reason}",
            "final_state": "idle",
        }

    if bid == "none":
        broker.update({"state": "idle", "tag": "SETUP", "title": "AIバックエンド未接続"})
        return {
            "ok": False,
            "backend": backend,
            "reply": (
                "手元PCにAI接続先が見つかりませんでした。"
                "`claude` または `codex` CLI を導入するか、環境変数 "
                "`GEMINI_API_KEY` / `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` を設定して再起動してください。"
            ),
            "final_state": "idle",
        }

    workspace_dir: Path | None = None
    if bid in ("claude", "codex"):
        try:
            workspace_dir = resolve_isolated_project_workspace(repo_root, project_id)
        except ValueError as exc:
            broker.update({"state": "idle", "tag": "BLOCKED", "title": "不正な案件IDのため実行を遮断しました"})
            return {
                "ok": False,
                "blocked": True,
                "backend": backend,
                "reply": f"🔒 実行前ゲート遮断: {exc}",
                "final_state": "idle",
            }

    is_build = can_write or bool(BUILD_INTENT_RE.search(message))
    broker.update({
        "state": "running" if is_build else "thinking",
        "tag": "CONSTRUCTING" if is_build else "EXPLORING",
        "title": "AIが構築・処理を実行中" if is_build else "AIが探索・整理中",
        "agents": 1,
    })

    try:
        if bid == "claude":
            prompt = _format_prompt_with_history(message, history)
            cmd = ["claude", "-p"]
            if not can_write:
                cmd.extend(["--permission-mode", "plan"])
            reply = _call_cli(cmd, cwd=workspace_dir or repo_root, stdin_text=prompt, expected_epoch=start_epoch)
        elif bid == "codex":
            prompt = _format_prompt_with_history(message, history)
            cmd = ["codex", "exec"]
            if not can_write:
                cmd.extend(["--sandbox", "read-only"])
            cmd.append("-")
            reply = _call_cli(cmd, cwd=workspace_dir or repo_root, stdin_text=prompt, expected_epoch=start_epoch)
        elif bid == "gemini":
            reply = _call_gemini(message, history)
        elif bid == "openai":
            reply = _call_openai(message, history)
        else:
            reply = _call_anthropic(message, history)
    except Exception as exc:
        with _PROC_LOCK:
            cancelled = _CANCEL_EPOCH != start_epoch
        broker.update({"state": "idle", "tag": "CANCELLED" if cancelled else "ERROR", "title": "処理を停止しました" if cancelled else "エラーで安全停止しました"})
        return {
            "ok": False,
            "cancelled": cancelled,
            "backend": backend,
            "reply": "（処理を停止しました）" if cancelled else f"AI呼び出し中にエラーが発生しました: {exc}",
            "final_state": "idle",
        }

    with _PROC_LOCK:
        if _CANCEL_EPOCH != start_epoch:
            return {"ok": False, "cancelled": True, "backend": backend, "reply": "（処理を停止しました）", "final_state": "idle"}

    final_state = "done" if is_build else "idle"
    broker.update({
        "state": final_state,
        "tag": "COMPLETED" if is_build else "STANDBY",
        "title": "処理が完了しました" if is_build else "ヒアリング待機中",
        "agents": 1,
    })
    return {
        "ok": True,
        "backend": backend,
        "workspace": str(workspace_dir) if workspace_dir else "",
        "read_only": not can_write,
        "reply": reply,
        "final_state": final_state,
    }
