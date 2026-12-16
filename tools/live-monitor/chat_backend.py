"""Real AI chat & gate verification backend for agente / LinQ Live Studio (Python 3 stdlib only, zero extra deps).

Security & Structural Guarantees (ADR-0007 / ADR-0008):
  1. Fail-Closed Brain Integrity (A-02): Verifies agente-brain.json SHA-256 before every turn; NEVER falls back to a mini prompt.
  2. Full Browser/Local Prompt Parity (A-01 / A-04): Injects corePrompt + stageSkills[stage] + locked requirements + verified exploration
     + on-demand active lessons (verbatim Layer 1/2) + studioDirectives across ALL CLI and REST API backends.
  3. Cryptographic One-Time Human Approval & Direct Server GitHub Verification (B-3): Never trusts client-claimed booleans or unsigned JSON;
     requires one-time server challenge consumption for human approval and direct GitHub HTTPS verification for OSS evidence.
  4. Out-of-Repo Workspace Isolation & Pre/Post File Snapshot Enforcement (B-3): Isolates CLI execution outside the agente git tree,
     enforces CLI sandbox flags, and rolls back any unauthorized/unsafe file mutations.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import signal
import stat
import subprocess
import tempfile
import threading
import time
from typing import Any
import urllib.error
import urllib.parse
import urllib.request

from build_brain import compute_canonical_brain_hash

BUILD_INTENT_RE = re.compile(r"進め|作っ|構築|実装|直し|修正|検証|テスト|^go$|^ok$", re.IGNORECASE)
CLI_TIMEOUT_SECONDS = 180
API_TIMEOUT_SECONDS = 90
CHALLENGE_TTL_SECONDS = 900.0
MAX_WORKSPACE_FILE_BYTES = 5 * 1024 * 1024

_THIS_DIR = Path(__file__).resolve().parent
_AGENTE_REPO_ROOT = _THIS_DIR.parents[1]
_SHARED_CFG_PATH = _AGENTE_REPO_ROOT / "docs" / "security" / "shared-config.json"
_BRAIN_JSON_PATH = _THIS_DIR / "agente-brain.json"

_PROC_LOCK = threading.Lock()
_ACTIVE_PROCS: set[subprocess.Popen[str]] = set()
_CANCEL_EPOCH = 0

_GATE_LOCK = threading.Lock()
_SERVER_ATTEST_KEY = secrets.token_bytes(32)
_SERVER_PROJECT_GATES: dict[str, dict[str, Any]] = {}
_PENDING_CHALLENGES: dict[str, dict[str, Any]] = {}
# 第8回監査 B-4: per-project gate generations (separate `req` & `exp`). Bumped whenever a gate is cleared, downgraded,
# re-approved, or re-explored (even on failed re-exploration), and bound into HMAC attestations to defeat replay.
_GATE_GENERATIONS: dict[str, dict[str, int]] = {}
_PROJECT_TURN_LOCKS: dict[str, threading.Lock] = {}

_BRAIN_CACHE_LOCK = threading.Lock()
_BRAIN_CACHE: dict[str, Any] = {"mtime_ns": -1, "size": -1, "path": "", "data": None}


class BrainIntegrityError(RuntimeError):
    """Raised when agente-brain.json is missing, corrupted, or fails SHA-256 integrity verification (Fail-Closed)."""


def load_verified_brain(brain_path: Path | None = None) -> dict[str, Any]:
    """A-02: Load and cryptographically verify agente-brain.json (Fail-Closed: NEVER falls back to a degraded prompt)."""
    target = (brain_path or _BRAIN_JSON_PATH).resolve()
    if not target.is_file():
        raise BrainIntegrityError(f"必須ルール（{target.name}）が見つからないため安全側で停止しました。")
    try:
        st = target.stat()
    except OSError as exc:
        raise BrainIntegrityError(f"必須ルール（{target.name}）の状態取得に失敗しました: {exc}") from exc

    with _BRAIN_CACHE_LOCK:
        if (
            _BRAIN_CACHE["data"] is not None
            and _BRAIN_CACHE["path"] == str(target)
            and _BRAIN_CACHE["mtime_ns"] == st.st_mtime_ns
            and _BRAIN_CACHE["size"] == st.st_size
        ):
            return _BRAIN_CACHE["data"]

    try:
        brain = json.loads(target.read_text(encoding="utf-8"))
    except Exception as exc:
        raise BrainIntegrityError(f"必須ルール（{target.name}）のJSON解析に失敗しました: {exc}") from exc

    if not isinstance(brain, dict):
        raise BrainIntegrityError(f"必須ルール（{target.name}）のルート構造が不正です。")

    core = brain.get("corePrompt")
    stage_skills = brain.get("stageSkills")
    directives = brain.get("studioDirectives")
    shared_cfg = brain.get("sharedConfig")
    recorded_hash = brain.get("sourceHash")
    active_lessons = brain.get("activeLessons")

    if (
        not isinstance(core, str) or len(core.strip()) < 1000
        or not isinstance(stage_skills, dict) or not stage_skills
        or not isinstance(directives, str) or not directives.strip()
        or not isinstance(shared_cfg, dict)
        or not isinstance(active_lessons, list)
        or not isinstance(recorded_hash, str) or len(recorded_hash) != 64
    ):
        raise BrainIntegrityError(f"必須ルール（{target.name}）に必須フィールド（corePrompt / stageSkills / studioDirectives / sourceHash）が欠落しています。")

    computed_hash = compute_canonical_brain_hash(brain)
    if not hmac.compare_digest(computed_hash, recorded_hash):
        raise BrainIntegrityError(
            f"必須ルール（{target.name}）のSHA-256整合検証に失敗しました（本文改ざんまたは未ビルド状態）。"
        )

    with _BRAIN_CACHE_LOCK:
        if brain_path is None:
            _BRAIN_CACHE["path"] = str(target)
            _BRAIN_CACHE["mtime_ns"] = st.st_mtime_ns
            _BRAIN_CACHE["size"] = st.st_size
            _BRAIN_CACHE["data"] = brain
    return brain


def get_core_system_prompt(brain_path: Path | None = None) -> str:
    return str(load_verified_brain(brain_path)["corePrompt"])


try:
    SYSTEM_PROMPT = get_core_system_prompt()
except BrainIntegrityError:
    SYSTEM_PROMPT = ""


def _load_shared_config_data() -> dict[str, Any]:
    return json.loads(_SHARED_CFG_PATH.read_text(encoding="utf-8"))


DEFAULT_MODELS: dict[str, str] = dict(_load_shared_config_data()["models"]["defaults"])


def select_relevant_lessons_prompt(active_lessons: list[dict[str, Any]], stage: str, context_text: str = "", max_results: int = 3) -> str:
    """A-04 (ADR-0006): On-demand active lessons selector matching linq-core.js (verbatim Layer 1/2, zero hearing bulk load)."""
    st = (stage or "").strip().lower()
    if not active_lessons or st in ("hearing", "requirements"):
        return ""
    active_only = [l for l in active_lessons if isinstance(l, dict) and l.get("status") == "active"]
    if not active_only:
        return ""

    recurring = sorted(
        (l for l in active_only if int(l.get("count") or 0) >= 2),
        key=lambda x: (-int(x.get("count") or 0), str(x.get("id") or "")),
    )[:3]

    ctx_low = (context_text or "").lower()
    scored: list[tuple[int, dict[str, Any]]] = []
    for lesson in active_only:
        score = 0
        for tag in (lesson.get("tags") or []):
            tl = str(tag or "").lower()
            if tl and tl in ctx_low:
                score += 3
        hay = f"{lesson.get('title') or ''} {lesson.get('conclusion') or ''}".lower()
        for tok in re.findall(r"[a-z0-9_-]{3,}|[一-龯ァ-ヶー]{2,}", hay):
            if tok in ctx_low:
                score += 1
        if score > 0:
            scored.append((score, lesson))
    scored.sort(key=lambda item: (-item[0], -int(item[1].get("count") or 0)))

    picked: dict[str, dict[str, Any]] = {}
    for r in recurring:
        picked[str(r.get("id"))] = r
    for _sc, lesson in scored:
        if len(picked) >= max_results + len(recurring):
            break
        lid = str(lesson.get("id"))
        if lid not in picked:
            picked[lid] = lesson

    if not picked:
        return ""

    blocks: list[str] = []
    for l in picked.values():
        cnt = int(l.get("count") or 0)
        badge = f" [再発{cnt}回・重点注意]" if cnt >= 2 else ""
        blocks.append(
            f"### {l.get('id')}: {l.get('title')}{badge}\n"
            f"- 結論: {l.get('conclusion')}\n"
            f"{str(l.get('layer2_summary') or '').strip()}".strip()
        )
    return (
        f"\n\n=== 教訓DB（オンデマンド参照・正本原文パススルー / 工程: {st}） ===\n"
        "過去の監査・運用で記録された再発防止教訓です。設計・実装・検証時に必ず遵守してください：\n\n"
        + "\n\n".join(blocks)
    )


def build_turn_system_prompt(
    stage: str = "hearing",
    project_gate: dict[str, Any] | None = None,
    can_write: bool = False,
    context_text: str = "",
    brain_path: Path | None = None,
) -> str:
    """A-01 / A-04: Build full turn system prompt identical in structure to browser getFullSystemPrompt()."""
    brain = load_verified_brain(brain_path)
    st = (stage or "hearing").strip().lower()
    core_prompt = str(brain["corePrompt"])
    stage_skills_map = brain["stageSkills"]
    stage_skill_text = str(stage_skills_map.get(st) or "")
    stage_block = f"\n\n=== 現在工程（{st}）の専門スキル ===\n{stage_skill_text}" if stage_skill_text else ""

    gate = project_gate or {}
    req_verified = bool(gate.get("requirements_verified") or gate.get("requirementsLocked"))
    req_text = str(gate.get("requirements_text") or gate.get("requirementsText") or "")
    spec_hash = str(gate.get("spec_hash") or gate.get("requirementsHash") or "")
    if req_verified and req_text and not spec_hash:
        spec_hash = hashlib.sha256(req_text.encode("utf-8")).hexdigest()

    approved_req_block = ""
    if req_verified and req_text and spec_hash:
        sver = gate.get("spec_version") or gate.get("specVersion") or 1
        approved_req_block = (
            f"\n\n=== 承認済み要件（正本 / 仕様v{sver} / SHA-256: {spec_hash}） ===\n"
            "以下の承認済み要件から逸脱してはなりません。変更が必要な場合は必ず利用者の再承認を得てください。\n"
            f"{req_text}"
        )

    exp_verified = bool(gate.get("exploration_verified") or gate.get("explorationVerified"))
    exp_ev = gate.get("exploration_evidence") or gate.get("explorationEvidence")
    verified_exp_block = ""
    if exp_verified and isinstance(exp_ev, dict):
        if exp_ev.get("mode") == "github_api" or exp_ev.get("repos") or exp_ev.get("candidates"):
            repo_list = exp_ev.get("repos") or exp_ev.get("candidates") or []
            vetted = [
                f"- {r.get('fullName')} ({r.get('license')} / {r.get('url')})"
                for r in repo_list
                if isinstance(r, dict) and r.get("keep") is not False
            ]
            if vetted:
                verified_exp_block = (
                    "\n\n=== 検証済み外部装備・実在OSS証跡（これ以外の未検証OSSを無断追加しないこと） ===\n"
                    + "\n".join(vetted)
                )
        elif exp_ev.get("mode") == "standard_only_confirmed" or exp_ev.get("standardOnly"):
            verified_exp_block = (
                "\n\n=== 外部装備方針（利用者本人確認済み） ===\n"
                f"- 新規外部OSS不使用（標準機能・既存SaaSのみ）: {exp_ev.get('reason', '')}"
            )

    combined_ctx = f"{req_text}\n{context_text or ''}"
    lessons_block = select_relevant_lessons_prompt(brain.get("activeLessons") or [], st, combined_ctx)

    mode_block = (
        f"\n\n=== 現在の実行権限境界（工程: {st}） ===\n"
        + (
            "- 現在工程は構築/修復（書き込み許可済み）です。必要な成果物を `[FILE:相対パス]...[/FILE]` で出力してください。"
            if can_write
            else "- 現在工程は読み取り専用（書き込み禁止）です。ファイルの作成・変更・削除コマンドや `[FILE:...]` の出力は行わないでください。"
        )
    )

    return core_prompt + stage_block + approved_req_block + verified_exp_block + lessons_block + str(brain["studioDirectives"]) + mode_block


def _terminate_process_tree(proc: subprocess.Popen[str]) -> bool:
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


def _select_history_window(
    history: list[dict[str, Any]] | None,
    max_messages: int = 40,
    head_preserve: int = 2,
    max_single_chars: int = 2000,
    max_total_chars: int = 24000,
) -> list[dict[str, str]]:
    if not isinstance(history, list) or max_messages <= 0:
        return []
    items: list[dict[str, str]] = []
    for t in history:
        if not isinstance(t, dict):
            continue
        raw_text = t.get("text")
        if raw_text is None:
            raw_text = t.get("content")
        txt = str(raw_text or "").strip()[:max_single_chars].strip()
        if not txt:
            continue
        raw_role = str(t.get("role") or "").strip().lower()
        role = "assistant" if raw_role in ("ai", "assistant", "model") else "user"
        items.append({"role": role, "text": txt})

    head = max(0, min(head_preserve, max_messages))
    if len(items) > max_messages:
        tail_count = max_messages - head
        items = items[:head] + (items[-tail_count:] if tail_count > 0 else [])

    total_chars = sum(len(m["text"]) for m in items)
    while total_chars > max_total_chars and len(items) > head + 2:
        removed = items.pop(head)
        total_chars -= len(removed["text"])
    while total_chars > max_total_chars and items:
        removed = items.pop(0)
        total_chars -= len(removed["text"])
    return items


def _format_prompt_with_history(system_prompt: str, message: str, history: list[dict[str, str]]) -> str:
    recent = _select_history_window(history)
    lines = [system_prompt, ""]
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


def _call_gemini(system_prompt: str, message: str, history: list[dict[str, str]]) -> str:
    api_key = os.environ["GEMINI_API_KEY"]
    model = os.environ.get("GEMINI_MODEL", DEFAULT_MODELS["gemini"])
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
    contents: list[dict[str, Any]] = []
    for t in _select_history_window(history):
        role = "user" if t.get("role") == "user" else "model"
        if not contents and role != "user":
            continue
        if contents and contents[-1]["role"] == role:
            contents[-1]["parts"].append({"text": t.get("text", "")})
        else:
            contents.append({"role": role, "parts": [{"text": t.get("text", "")}]})
    if contents and contents[-1]["role"] == "user":
        contents[-1]["parts"].append({"text": message})
    else:
        contents.append({"role": "user", "parts": [{"text": message}]})
    data = _http_post_json(
        url,
        {"x-goog-api-key": api_key},
        {"system_instruction": {"parts": [{"text": system_prompt}]}, "contents": contents},
    )
    cands = data.get("candidates") or []
    parts = (cands[0].get("content") or {}).get("parts") or [] if cands else []
    return "".join(p.get("text", "") for p in parts).strip() or "（応答が空でした）"


def _call_openai(system_prompt: str, message: str, history: list[dict[str, str]]) -> str:
    api_key = os.environ["OPENAI_API_KEY"]
    model = os.environ.get("OPENAI_MODEL", DEFAULT_MODELS["openai"])
    msgs = [{"role": "system", "content": system_prompt}]
    for t in _select_history_window(history):
        msgs.append({"role": "user" if t.get("role") == "user" else "assistant", "content": t.get("text", "")})
    msgs.append({"role": "user", "content": message})
    data = _http_post_json(
        "https://api.openai.com/v1/chat/completions",
        {"Authorization": f"Bearer {api_key}"},
        {"model": model, "messages": msgs},
    )
    choices = data.get("choices") or []
    return ((choices[0].get("message") or {}).get("content") or "").strip() if choices else "（応答が空でした）"


def _call_anthropic(system_prompt: str, message: str, history: list[dict[str, str]]) -> str:
    api_key = os.environ["ANTHROPIC_API_KEY"]
    model = os.environ.get("ANTHROPIC_MODEL", DEFAULT_MODELS["claude"])
    msgs: list[dict[str, str]] = []
    for t in _select_history_window(history):
        role = "user" if t.get("role") == "user" else "assistant"
        if not msgs and role != "user":
            continue
        if msgs and msgs[-1]["role"] == role:
            msgs[-1]["content"] += "\n" + t.get("text", "")
        else:
            msgs.append({"role": role, "content": t.get("text", "")})
    if msgs and msgs[-1]["role"] == "user":
        msgs[-1]["content"] += "\n" + message
    else:
        msgs.append({"role": "user", "content": message})
    data = _http_post_json(
        "https://api.anthropic.com/v1/messages",
        {"x-api-key": api_key, "anthropic-version": "2023-06-01"},
        {
            "model": model,
            "max_tokens": 4096,
            "system": [{"type": "text", "text": system_prompt, "cache_control": {"type": "ephemeral"}}],
            "messages": msgs,
        },
    )
    blocks = data.get("content") or []
    return "".join(b.get("text", "") for b in blocks if b.get("type") == "text").strip() or "（応答が空でした）"


SAFE_PROJECT_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
WINDOWS_RESERVED_NAME_RE = re.compile(r"^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)", re.IGNORECASE)
WRITE_STAGES = {"build", "debug"}
KNOWN_STAGES = {"hearing", "requirements", "explore", "plan", "build", "review", "debug", "done"}


def _load_shared_rules() -> tuple[
    list[tuple[re.Pattern[str], str]],
    re.Pattern[str],
    tuple[str, ...],
    tuple[str, ...],
    list[dict[str, Any]],
]:
    data = _load_shared_config_data()
    sec = data["secrets"]
    patterns = [(re.compile(item["regex"]), item["label"]) for item in sec["patterns"]]
    assign_re = re.compile(sec["assignRegex"], re.IGNORECASE)
    hints = tuple(sec["placeholderHints"])
    sample_domains = tuple(sec.get("publicSampleEmailDomains") or ("example.com", "example.org", "example.net", "example.jp", "example.co.jp"))
    slots = []
    for s in data["requirementSlots"]:
        slots.append({
            "index": int(s["index"]),
            "key": str(s["key"]),
            "name": str(s["name"]),
            "label_re": re.compile(s["labelRegex"], re.IGNORECASE),
            "anchor_re": re.compile(s["anchorRegex"], re.IGNORECASE),
        })
    return patterns, assign_re, hints, sample_domains, slots


_SECRET_PATTERNS, _ASSIGN_SECRET_RE, _PLACEHOLDER_HINTS, _PUBLIC_SAMPLE_DOMAINS, _CANONICAL_SLOTS = _load_shared_rules()
_CC_RE = re.compile(r"(?<![0-9])(?:\d[ -]?){13,19}(?![0-9])")
_MYNUM_RE = re.compile(r"(?:マイナンバー|個人番号)[^\n]{0,16}(?<![0-9])\d{4}[-\s]?\d{4}[-\s]?\d{4}(?![0-9])")
_EMAIL_RE = re.compile(r"[A-Za-z0-9._%+-]+@([A-Za-z0-9.-]+\.[A-Za-z]{2,})")
_PHONE_RE = re.compile(
    r"(?<![0-9A-Za-z_-])(?:0[5789]0(?:[-\s]?\d{4}[-\s]?\d{4})|0\d{1,4}-\d{1,4}-\d{3,4}|\+81[-\s]?[1-9]\d[-\s]?\d{3,4}[-\s]?\d{4})(?![0-9A-Za-z_-])"
)
_PII_NAME_LABEL_RE = re.compile(r"(?:顧客名|氏名|お名前|本名|担当者名|代表者名|宛名)\s*[:：]\s*\S+")
_PII_ADDR_LABEL_RE = re.compile(r"(?:住所|所在地|送付先|配送先|自宅住所)\s*[:：]\s*\S+")
_JP_UNLABELED_ADDR_RE = re.compile(
    r"〒\s*\d{3}-\d{4}|(?:北海道|青森県|岩手県|宮城県|秋田県|山形県|福島県|茨城県|栃木県|群馬県|埼玉県|千葉県|東京都|神奈川県|新潟県|富山県|石川県|福井県|山梨県|長野県|岐阜県|静岡県|愛知県|三重県|滋賀県|京都府|大阪府|兵庫県|奈良県|和歌山県|鳥取県|島根県|岡山県|広島県|山口県|徳島県|香川県|愛媛県|高知県|福岡県|佐賀県|長崎県|熊本県|大分県|宮崎県|鹿児島県|沖縄県)\s*[^\s、。，．\n]{1,14}?(?:市|区|町|村|郡)[^\n。]{0,24}?(?:\d+\s*[-ー－丁目番号]|\d+丁目|[一二三四五六七八九十]+丁目)"
)
_HONORIFIC_GENERIC_NOUNS = {
    "お客", "皆", "みな", "担当", "ご担当", "担当者", "ご担当者", "利用", "ご利用", "利用者", "ご利用者",
    "依頼者", "ご依頼者", "相談者", "ご相談者", "契約者", "ご契約者", "購入者", "ご購入者", "代表", "代表者",
    "社長", "部長", "課長", "店長", "オーナー", "ユーザー", "ユーザ", "クライアント", "カスタマー", "メンバー",
    "クリエーター", "クリエイター", "エンジニア", "デザイナー", "スタッフ", "関係者", "取引先", "お取引先",
    "企業", "貴社", "御社", "会社", "法人", "店舗", "会員", "患者", "生徒", "保護者", "先生", "講師",
    "制作者", "管理者", "運営者", "開発者", "審査官", "監査官", "第三者", "相手", "お相手", "先方",
}
# 複合一般語のみ除外（〜一様・〜文様・〜多様・〜有様 は人名と衝突するため絶対に除外しない）
_NON_NAME_HONORIFIC_COMPOUNDS = (
    "仕様", "同様", "態様", "模様", "紋様", "異様", "左様", "様様",
    "同氏", "両氏", "各氏", "諸氏", "彼氏", "摂氏", "華氏", "某氏", "御殿", "宮殿", "神殿", "沈殿",
)
_HONORIFIC_GENERIC_SUFFIXES = (
    "担当者", "利用者", "依頼者", "相談者", "契約者", "購入者", "代表者", "関係者", "取引先",
    "制作者", "管理者", "運営者", "開発者", "審査官", "監査官", "責任者", "決裁者",
    "発注者", "受注者", "提供者", "申請者", "承認者", "保護者", "事業者", "従業員",
)
_HONORIFIC_NAME_RE = re.compile(r"([一-龯々ヶ]{1,4})(?:[ 　]+([一-龯々ヶ]{1,4}))?\s*(?:様|殿|氏)(?![A-Za-z0-9一-龯])")

_SAFE_SPDX_LICENSES = {"MIT", "Apache-2.0", "BSD-2-Clause", "BSD-3-Clause", "ISC", "MPL-2.0", "0BSD", "Unlicense"}

_DEFERRED_OR_UNCERTAIN_RE = re.compile(
    r"(?:決ま|確定|分か|わか|判明|揃|そろ|固ま|まとま)[りる]次第|次第(?:決定|連絡|共有|確定|相談)?|(?:確認|検討|調整|相談|調査|稟議|見積(?:もり)?|承認|選定|協議|ヒアリング)(?:中|待ち|予定|の上|のうえ|次第|後)|<未記入>|\[未確定\]|(?<!解消・)未確定|\bTODO\b|\bTBD\b|\bN/?A\b|未定|未聴取|未確認|未設定|未実施|実施予定|保留|後日|のちほど|後ほど|別途|要相談|相談のうえ|相談して|後で相談|あとで相談|後で決め|あとで決め|追って|これから決め|AI推測|AI推定|一般論で代用|聞き取り省略|分からない|わからない|不明|おまかせ|お任せ|一任(?:します)?|適当(?:に|で)?|何でも(?:よい|いい|可)|どちらでも(?:よい|いい|可)|不問|同上|上記(?:参照|と同じ|の通り)|(?<![ァ-ヶー])仮(?![定名])",
    re.IGNORECASE,
)
_BARE_META_STATUS_RE = re.compile(
    r"^(?:確認済(?:み)?|合意済(?:み)?|承認済(?:み)?|聴取済(?:み)?|入力済(?:み)?|設定済(?:み)?|記入済(?:み)?|確定済(?:み)?|完了|済(?:み)?|OK|ＯＫ|Yes|YES|はい|了解|承知(?:しました)?|問題なし|異議なし|特になし|なし|無し|あり|有り|同じ|同様|[-ー―‐_./／\\?？!！*＊・\s]+)$",
    re.IGNORECASE,
)
# 第8回監査 C-2 / 第9回監査 R9-C03: question-form / candidate / tentative / conditional slot values are not agreed requirements (linq-core.js と同一)
_TENTATIVE_OR_QUESTION_RE = re.compile(
    r"[?？]|(?:です|ます|でしょう|ません)か(?![A-Za-z0-9一-龯ぁ-んァ-ヶ])|でしょうか|かな(?:[。．、\s]|$)|かもしれ|かも(?:[。．、\s]|$)|候補|案として|見込み|たぶん|多分|おそらく|恐らく|と思(?:う|います|われ)|予想|できれば|なるべく|想定|(?:なら|であれば|だったら)(?:よい|良い|いい|可|OK|ＯＫ|大丈夫)",
    re.IGNORECASE,
)
# 第8回監査 C-3: safety-boundary loosening always requires re-approval (linq-core.js と同一)
_SAFETY_LOOSENING_RES = [
    re.compile(r"(?:元(?:の)?(?:資料|ファイル|データ|動画|字幕|SRT|原稿|シート|ドキュメント)|原本|オリジナル(?:ファイル|データ)?)[^。\n]{0,12}?(?:書き込|書込|上書き|書き換え|編集|更新|削除|消[しす]|移動)", re.IGNORECASE),
    re.compile(r"(?:自動で?|そのまま|勝手に|確認なしで?|確認せずに?|承認なしで?)[^。\n]{0,8}?(?:送信|削除|共有|公開|確定|投稿|上書き|送付|提出)", re.IGNORECASE),
    re.compile(r"(?:外部|社外|クライアント|顧客|先方|取引先)[^。\n]{0,8}?(?:へ|に)[^。\n]{0,6}?(?:直接)?(?:送信|共有|公開|送付)(?:する|して|します|したい|可|OK|許可)", re.IGNORECASE),
    re.compile(
        r"(?:Drive|ドライブ|共有フォルダ|クラウド|ファイル|資料|データ)[^。\n]{0,12}?(?:削除|上書き|書き込|書き換え|消し|消す|共有|公開)[^。\n]{0,6}?(?:もよい|も良い|もいい|OK|構(?:わない|いません)|かま(?:わない|いません)|問題(?:は|も)?(?:ない|ありません)|差し支え(?:ない|ありません)|支障(?:は|も)?(?:ない|ありません)|許可|可能)",
        re.IGNORECASE,
    ),
]
# 許容の二重否定（「問題ない」「差し支えない」「構いません」等）は禁止の再確認より先に安全緩和として確定する
_SAFETY_PERMISSIVE_AFTER_RE = re.compile(
    r"^[^。\n]{0,12}?(?:問題(?:は|も)?(?:ない|ありません|なし)|構(?:わない|いません)|かま(?:わない|いません)|差し支え(?:ない|ありません)|支障(?:は|も)?(?:ない|ありません))",
    re.IGNORECASE,
)
_SAFETY_NEGATION_AFTER_RE = re.compile(r"^[^。\n]{0,10}?(?:ない|ません|禁止|不可|NG|させない|しない|しません|せず|厳禁|しないで)", re.IGNORECASE)
_DELIVERABLE_FORMATS_SRC = (
    "PDF|Excel|エクセル|xlsx|CSV|Word|ワード|docx|HTML|ZIP|SRT|PowerPoint|パワポ|pptx|Markdown|マークダウン|テキスト|txt|JSON|PNG|JPE?G|MP4|MOV|Googleドキュメント|スプレッドシート"
)
_DELIVERABLE_FMT_RE = re.compile(
    rf"(?:納品物|納品形式|納品|成果物|出力(?:形式|先)?|書き出し|保存形式|フォーマット|ファイル形式|形式)[^。\n]{{0,12}}?({_DELIVERABLE_FORMATS_SRC})"
    rf"|({_DELIVERABLE_FORMATS_SRC})\s*(?:形式)?\s*(?:で|に)\s*(?:して|する|します|したい|出力|納品|書き出|保存|変更)",
    re.IGNORECASE,
)
# 第9回監査 R9-C03: delivery channel changes (e.g. "完成品をメールで届ける")
_DELIVERABLE_CHANNEL_RE = re.compile(
    r"(?:完成品|成果物|納品物|ファイル|結果|データ|出力)[^。\n]{0,12}?(メール|Slack|Chatwork|チャットワーク|LINE|Teams|Drive|ドライブ|郵送|FAX|チャット)[^。\n]{0,8}?(?:で|に)[^。\n]{0,6}?(?:届け|送[るりっ]|共有|納品|渡[すし]|配布)"
    r"|(メール|郵送|FAX)\s*で\s*(?:届け|納品|送付|送[るりっ])",
    re.IGNORECASE,
)


def is_safety_loosening_message(text: str) -> bool:
    t = text or ""
    for rx in _SAFETY_LOOSENING_RES:
        for m in rx.finditer(t):
            after = t[m.end(): m.end() + 16]
            if _SAFETY_PERMISSIVE_AFTER_RE.match(after) or not _SAFETY_NEGATION_AFTER_RE.match(after):
                return True
    return False


_PURE_PROGRESSION_ONLY_RE = re.compile(
    r"^(?:では|それでは|じゃあ|はい[、。\s]*)?(?:次(?:の[\s\S]{0,16}?(?:工程|ステップ|段階))?(?:へ|に)?進[めみん]|続[けき]|お願い(?:します|いたします)?|進めて(?:ください)?|始めて(?:ください)?|検索(?:して|を実行)|探して|設計して|計画(?:して|を出して)|構築(?:して|へ進んで)|実装(?:して|を開始)|作って(?:ください)?|ファイルを(?:生成|出力)して|独立レビュー(?:して|を実行)|レビュー(?:して|お願い)|OKです|了解です|問題ありません|そのままで大丈夫です)[。！!？?\s]*$",
    re.IGNORECASE,
)
_REQ_EXPLICIT_CHANGE_RE = re.compile(
    r"(?:要件|仕様|条件|対象|範囲|ゴール|完了条件|予算|費用|月額|上限|料金|コスト|OS|端末|パソコン|PC|環境|ツール|連携|乗り換え|AI|モデル|権限|制約|インストール|データ|個人情報|機密|サンプル|見本|頻度|件数|精度|利用者|使う人|ユーザー|担当|人数|決裁|安全|禁止|出力|形式|保存先|納期|時期|スケジュール)[\s\S]{0,60}?(?:変更|変え|直し|修正|追加|削っ|削除|やめ|切り替え|見直し|別のに|ではなく|じゃなくて|ではなくて|じゃなく|じゃありません|ではありません|から[^\n。]{1,28}(?:へ|に))|(?:変更|変え|直し|修正|追加|切り替え|見直し)(?:したい|てほしい|してください|ます|たい|お願い)|やっぱり|やはり|(?:ではなく|じゃなくて|ではなくて)[^\n。]{1,28}(?:です|にします|にして|お願い|に変更)",
    re.IGNORECASE,
)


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


def _is_public_sample_email_domain(domain: str) -> bool:
    low = (domain or "").strip().lower()
    if not low:
        return False
    return any(low == d or low.endswith("." + d) for d in _PUBLIC_SAMPLE_DOMAINS)


def _has_unlabeled_personal_name(text: str) -> bool:
    for m in _HONORIFIC_NAME_RE.finditer(text):
        p1 = m.group(1) or ""
        p2 = m.group(2) or ""
        comb = p1 + p2
        if p2:
            if comb in _HONORIFIC_GENERIC_NOUNS or p2 in _HONORIFIC_GENERIC_NOUNS or p2.endswith(_HONORIFIC_GENERIC_SUFFIXES):
                continue
        else:
            if comb in _HONORIFIC_GENERIC_NOUNS or comb.endswith(_HONORIFIC_GENERIC_SUFFIXES):
                continue
            full_tok = m.group(0)
            if not re.search(r"\s(?:様|殿|氏)$", full_tok) and full_tok.endswith(_NON_NAME_HONORIFIC_COMPOUNDS):
                continue
        if (p2 and len(p1) >= 1 and len(p2) >= 1) or (not p2 and len(comb) >= 3):
            return True
    return False


def scan_outbound_secrets(text: str) -> list[str]:
    """B-4: Pre-transmission secret & PII scanner matching linq-core.js (allows RFC 2606 example.com sample emails; catches unlabeled address/name/phone)."""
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
    for m in _EMAIL_RE.finditer(text):
        if not _is_public_sample_email_domain(m.group(1)):
            findings.append("メールアドレス（個人情報）")
            break
    if _PHONE_RE.search(text):
        findings.append("電話番号（個人情報）")
    if _PII_NAME_LABEL_RE.search(text) or _has_unlabeled_personal_name(text):
        findings.append("顧客氏名（個人情報）")
    if _PII_ADDR_LABEL_RE.search(text) or _JP_UNLABELED_ADDR_RE.search(text):
        findings.append("住所（個人情報）")
    return list(dict.fromkeys(findings))


def validate_requirements_text_structural(text: str) -> tuple[bool, list[str], dict[str, str]]:
    """C-3 / ADR-0008: Server-side structural 10-slot requirements validator matching linq-core.js."""
    s = (text or "").strip()
    errors: list[str] = []
    parsed_slots: dict[str, str] = {}
    if len(s) < 80:
        errors.append("要件本文が空、または短すぎます。")
    if _DEFERRED_OR_UNCERTAIN_RE.search(s):
        errors.append("要件本文に未確定・先送り・委任・推測表現が含まれています。")

    lines = [ln.strip() for ln in s.splitlines() if ln.strip()]
    used: set[int] = set()
    missing: list[str] = []

    for slot in _CANONICAL_SLOTS:
        matched_val = ""
        for idx, raw_ln in enumerate(lines):
            if idx in used:
                continue
            ln = re.sub(r"^[-*•・\d.\)\]]+\s*", "", raw_ln).replace("**", "").replace("`", "")
            m = re.match(r"^([^:：]{1,48})\s*[:：]\s*(.+)$", ln)
            if not m:
                continue
            label_p = m.group(1).strip()
            val_p = re.sub(r"^\[本人確認\]\s*", "", m.group(2).strip()).strip()
            if not slot["label_re"].search(label_p):
                continue
            if (
                len(val_p) < 2
                or _BARE_META_STATUS_RE.match(val_p)
                or _DEFERRED_OR_UNCERTAIN_RE.search(val_p)
                or _TENTATIVE_OR_QUESTION_RE.search(val_p)
                or not slot["anchor_re"].search(val_p)
            ):
                continue
            used.add(idx)
            matched_val = val_p
            break
        if not matched_val:
            missing.append(f"{slot['index']}. {slot['name']}")
        else:
            parsed_slots[slot["key"]] = matched_val

    if missing:
        errors.append(f"確定条件10枠のうち具体的確定値が不足している枠があります: {', '.join(missing)}")

    if len(parsed_slots) == 10:
        norm_vals = [v.strip().lower() for v in parsed_slots.values()]
        counts: dict[str, int] = {}
        for nv in norm_vals:
            counts[nv] = counts.get(nv, 0) + 1
        if len(counts) < 7 or max(counts.values()) >= 3:
            errors.append("複数の確定条件枠に同一文言が使い回されています。")

    return len(errors) == 0, errors, parsed_slots


def _server_validate_requirements_text(text: str) -> bool:
    ok, _errs, _slots = validate_requirements_text_structural(text)
    return ok


def is_server_requirement_change_message(
    user_text: str,
    current_stage: str = "",
    requirements_locked: bool = False,
    approved_slots: dict[str, str] | None = None,
) -> bool:
    """C-3: Server-side semantic spec-change detector invalidating locked approvals when new slot facts are asserted."""
    t = (user_text or "").strip()
    if not t:
        return False
    if not requirements_locked and current_stage in ("hearing", "requirements"):
        return True
    if _PURE_PROGRESSION_ONLY_RE.match(t):
        return False
    if _REQ_EXPLICIT_CHANGE_RE.search(t):
        return True
    if is_safety_loosening_message(t):
        return True

    facts: list[tuple[str, str]] = []
    for m in re.finditer(r"(\d[\d,]*\s*(?:万円|千円|円|ドル|usd)|[¥￥$]\s*\d[\d,]*|0円|ゼロ円)", t, re.IGNORECASE):
        facts.append(("budget", re.sub(r"[\s,]+", "", m.group(1)).lower()))
    if re.search(r"無料(?:枠|プラン)?(?:のみ|だけ|で)", t):
        facts.append(("budget", "0円無料のみ"))
    bm = re.search(r"(?:予算|費用|月額|料金|コスト|上限)\s*(?:は|を|が|：|:)\s*([^\n。、]+)", t, re.IGNORECASE)
    if bm:
        facts.append(("budget", re.sub(r"[\s,]+", "", bm.group(1)).lower()))
    for m in re.finditer(r"(\d+\s*(?:名|人|社|部署)|[一二三四五六七八九十]+\s*(?:名|人))", t):
        facts.append(("users", re.sub(r"\s+", "", m.group(1)).lower()))
    um = re.search(r"(?:利用者|使う人|ユーザー|対象者|担当者|決裁者|人数)\s*(?:は|を|が|：|:)\s*([^\n。、]+)", t)
    if um:
        facts.append(("users", re.sub(r"\s+", "", um.group(1)).lower()))
    for m in re.finditer(r"(Windows\s*\d*|MacBook(?:\s*(?:Pro|Air))?|macOS|Mac|Linux|Ubuntu|iPhone|iPad|iOS|Android|Chromebook)", t, re.IGNORECASE):
        facts.append(("os", re.sub(r"\s+", "", m.group(1)).lower()))
    if re.search(r"(?:スマホ|タブレット)(?:で|を|のみ|だけ|中心|対応|でも)", t):
        facts.append(("os", "スマホ"))
    for m in re.finditer(r"(Slack|LINE|Chatwork|チャットワーク|Teams|Notion|kintone|Excel|エクセル|スプレッドシート|Gmail|Salesforce|HubSpot)", t, re.IGNORECASE):
        facts.append(("existingTools", m.group(1).lower()))
    for m in re.finditer(r"(Claude(?:\s*Code)?|Cursor|Codex|ChatGPT|Gemini|Copilot)", t, re.IGNORECASE):
        facts.append(("aiEnv", re.sub(r"\s+", "", m.group(1)).lower()))
    if re.search(r"AI(?:は)?(?:未導入|使っていない|不使用)", t, re.IGNORECASE):
        facts.append(("aiEnv", "ai未導入"))
    if re.search(r"(?:インストール|ソフト導入|追加導入)[^。\n]{0,12}(?:禁止|不可|できない|NG)", t, re.IGNORECASE):
        facts.append(("constraints", "インストール不可"))
    if re.search(r"管理者権限[^。\n]{0,8}(?:なし|ない|不可)", t):
        facts.append(("constraints", "管理者権限なし"))
    if re.search(r"(?:個人情報|マイナンバー|社外秘|顧客実データ)[^。\n]{0,16}(?:含まれ|入[るり]|扱[いうっ]|あり|使う|入力)", t):
        facts.append(("data", "個人情報"))
    if re.search(r"(?:個人情報|マイナンバー)[^。\n]{0,16}(?:なし|含まない|扱わない)", t):
        facts.append(("data", "個人情報なし"))
    fm = re.search(r"(毎日|毎週|毎月|月間|1日)\s*(\d+\s*(?:件|回|本|枚|時間))", t)
    if fm:
        facts.append(("volume", (fm.group(1) + re.sub(r"\s+", "", fm.group(2))).lower()))
    sm = re.search(r"(?:納期|期限|希望時期)\s*(?:は|を|が|：|:)\s*([^\n。、]+)", t)
    if sm:
        facts.append(("schedule", re.sub(r"\s+", "", sm.group(1)).lower()))
    if re.search(r"(?:自動送信|そのまま送信|上書き保存|自動削除)[^。\n]{0,10}(?:する|したい|許可|OK)", t, re.IGNORECASE):
        facts.append(("safety", "自動実行許可"))
    for m in _DELIVERABLE_FMT_RE.finditer(t):
        facts.append(("deliverable", re.sub(r"\s+", "", (m.group(1) or m.group(2) or "")).lower()))
    for m in _DELIVERABLE_CHANNEL_RE.finditer(t):
        facts.append(("deliverable", re.sub(r"\s+", "", (m.group(1) or m.group(2) or "")).lower()))

    if not facts:
        return False
    if not approved_slots:
        return True

    def _has_tok(hay: str, needle: str) -> bool:
        if not needle:
            return True
        if needle[0].isdigit():
            return re.search(rf"(?<!\d){re.escape(needle)}", hay) is not None
        return needle in hay

    norm_all = "\n".join(re.sub(r"[,，\s]+", "", str(v)).lower() for v in approved_slots.values())
    for slot_key, tok in facts:
        slot_val = re.sub(r"[,，\s]+", "", str(approved_slots.get(slot_key, ""))).lower()
        if not _has_tok(slot_val, tok) and not _has_tok(norm_all, tok):
            return True
    return False


def _is_valid_two_sided_iso_timestamp(ts_str: str, max_days: int = 730) -> bool:
    """C-2 #8: Enforce both upper bound (reject future dates beyond 5 min skew, e.g. 2099) and lower bound (<= max_days)."""
    try:
        dt = datetime.fromisoformat(ts_str.strip().replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        now = datetime.now(timezone.utc)
        if dt > now + timedelta(minutes=5):
            return False
        return (now - dt) <= timedelta(days=max_days)
    except Exception:
        return False


def is_server_oss_candidate_vetted(repo: Any) -> bool:
    """C-2 #7 & #8: Cross-field identity (`name` == `repoName`, `url` == `https://github.com/owner/repo`) + safe SPDX + 2-sided date check."""
    if not isinstance(repo, dict) or repo.get("keep") is False or repo.get("archived") is True:
        return False
    name = str(repo.get("name") or "").strip()
    full_name = str(repo.get("fullName") or "").strip()
    raw_url = str(repo.get("url") or "").strip()
    lic = str(repo.get("license") or "").strip()
    pushed = str(repo.get("pushedAt") or "").strip()

    fn_m = re.match(r"^([A-Za-z0-9_.-]+)/([A-Za-z0-9_.-]+)$", full_name)
    if not name or not fn_m or not raw_url:
        return False
    owner, repo_name = fn_m.group(1), fn_m.group(2)
    if name.lower() != repo_name.lower():
        return False

    parsed_u = urllib.parse.urlparse(raw_url)
    if (
        parsed_u.scheme != "https"
        or (parsed_u.hostname or "").lower() != "github.com"
        or parsed_u.query
        or parsed_u.fragment
        or parsed_u.username
        or parsed_u.password
    ):
        return False
    clean_path = re.sub(r"\.git$", "", parsed_u.path.rstrip("/"), flags=re.IGNORECASE)
    if clean_path.lower() != f"/{owner}/{repo_name}".lower():
        return False

    if lic not in _SAFE_SPDX_LICENSES:
        return False
    if not pushed or not _is_valid_two_sided_iso_timestamp(pushed, max_days=730):
        return False
    return True


def _server_validate_exploration_evidence(ev: Any, expected_spec_hash: str = "") -> bool:
    if not isinstance(ev, dict) or ev.get("verified") is not True:
        return False
    if expected_spec_hash:
        ev_hash = str(ev.get("specHash") or "").strip()
        if ev_hash != expected_spec_hash:
            return False
    verified_at = str(ev.get("verifiedAt") or "").strip()
    if not verified_at or not _is_valid_two_sided_iso_timestamp(verified_at, max_days=365):
        return False
    mode = ev.get("mode")
    if mode == "standard_only_confirmed":
        reason = str(ev.get("reason") or "").strip()
        return len(reason) >= 10 and not _DEFERRED_OR_UNCERTAIN_RE.search(reason)
    if mode == "github_api":
        query = str(ev.get("query") or "").strip()
        repos = ev.get("repos")
        if len(query) < 2 or not isinstance(repos, list) or not repos:
            return False
        return any(is_server_oss_candidate_vetted(r) for r in repos)
    return False


def _gate_gen_locked(project_id: str, kind: str) -> int:
    """Caller must hold _GATE_LOCK. `kind` is 'req' or 'exp'."""
    entry = _GATE_GENERATIONS.get(project_id)
    if not isinstance(entry, dict):
        return 0
    return int(entry.get(kind, 0))


def _bump_gate_gen_locked(project_id: str, kind: str) -> int:
    """Caller must hold _GATE_LOCK. Invalidates attestations for `kind` ('req', 'exp', or 'both')."""
    entry = _GATE_GENERATIONS.setdefault(project_id, {"req": 0, "exp": 0})
    if kind == "both":
        entry["req"] = int(entry.get("req", 0)) + 1
        entry["exp"] = int(entry.get("exp", 0)) + 1
        return entry["req"]
    nxt = int(entry.get(kind, 0)) + 1
    entry[kind] = nxt
    return nxt


def _purge_project_challenges_locked(project_id: str, kind: str | None = None) -> None:
    """Caller must hold _GATE_LOCK."""
    stale = [
        k
        for k, v in _PENDING_CHALLENGES.items()
        if v.get("project_id") == project_id and (kind is None or v.get("kind") == kind)
    ]
    for k in stale:
        _PENDING_CHALLENGES.pop(k, None)


def _normalize_json_value(v: Any) -> Any:
    """Make a JSON value canonical across JS/Python round-trips (integral floats -> int)."""
    if isinstance(v, bool) or v is None or isinstance(v, (int, str)):
        return v
    if isinstance(v, float):
        return int(v) if v.is_integer() else v
    if isinstance(v, dict):
        return {str(k): _normalize_json_value(x) for k, x in v.items()}
    if isinstance(v, (list, tuple)):
        return [_normalize_json_value(x) for x in v]
    return str(v)


def canonical_evidence_digest(ev: Any) -> str:
    """第8回監査 B-4: SHA-256 of the exploration evidence CONTENT (excluding the attestation field itself)."""
    if not isinstance(ev, dict):
        return ""
    body = {k: v for k, v in ev.items() if k != "serverAttestation"}
    raw = json.dumps(_normalize_json_value(body), sort_keys=True, ensure_ascii=False, separators=(",", ":"))
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def _sign_server_attestation(
    kind: str,
    project_id: str,
    spec_version: int,
    spec_hash: str,
    generation: int,
    evidence_digest: str = "",
) -> str:
    msg = f"{kind}:{project_id}:{spec_version}:{spec_hash}:g{int(generation)}:{evidence_digest}".encode("utf-8")
    return hmac.new(_SERVER_ATTEST_KEY, msg, hashlib.sha256).hexdigest()


def _verify_server_attestation(
    token: str,
    kind: str,
    project_id: str,
    spec_version: int,
    spec_hash: str,
    generation: int,
    evidence_digest: str = "",
) -> bool:
    if not token or not isinstance(token, str):
        return False
    expected = _sign_server_attestation(kind, project_id, spec_version, spec_hash, generation, evidence_digest)
    return hmac.compare_digest(token, expected)


def _purge_expired_challenges_locked() -> None:
    now = time.monotonic()
    expired = [k for k, v in _PENDING_CHALLENGES.items() if now > float(v.get("expires_at", 0))]
    for k in expired:
        _PENDING_CHALLENGES.pop(k, None)


def prepare_requirements_approval_challenge(
    project_id: str,
    requirements_text: str,
    spec_version: int = 1,
) -> dict[str, Any]:
    """B-3: Step 1 of 2-phase human approval. Validates 10-slot contract and issues a one-time approval challenge nonce."""
    pid = (project_id or "").strip()
    if not SAFE_PROJECT_ID_RE.match(pid):
        return {"ok": False, "error": f"不正な project_id です: {pid!r}"}
    req_trimmed = (requirements_text or "").strip()
    req_ok, errors, slots = validate_requirements_text_structural(req_trimmed)
    if not req_ok:
        return {"ok": False, "error": " / ".join(errors)}
    spec_hash = hashlib.sha256(req_trimmed.encode("utf-8")).hexdigest()
    nonce = secrets.token_urlsafe(32)
    sver = max(1, int(spec_version or 1))
    with _GATE_LOCK:
        _purge_expired_challenges_locked()
        _PENDING_CHALLENGES[nonce] = {
            "kind": "requirements",
            "project_id": pid,
            "spec_hash": spec_hash,
            "spec_version": sver,
            "slots": slots,
            "expires_at": time.monotonic() + CHALLENGE_TTL_SECONDS,
        }
    return {
        "ok": True,
        "project_id": pid,
        "spec_hash": spec_hash,
        "spec_version": sver,
        "approval_token": nonce,
    }


def confirm_requirements_approval(
    project_id: str,
    requirements_text: str,
    approval_token: str,
    spec_version: int = 1,
) -> dict[str, Any]:
    """B-3: Step 2 of 2-phase human approval. Consumes the single-use challenge token upon explicit user button click."""
    pid = (project_id or "").strip()
    if not SAFE_PROJECT_ID_RE.match(pid):
        return {"ok": False, "error": f"不正な project_id です: {pid!r}"}
    tok = (approval_token or "").strip()
    if not tok:
        return {"ok": False, "error": "承認チャレンジトークン（approval_token）がありません。"}

    req_trimmed = (requirements_text or "").strip()
    req_ok, errors, slots = validate_requirements_text_structural(req_trimmed)
    if not req_ok:
        return {"ok": False, "error": " / ".join(errors)}
    spec_hash = hashlib.sha256(req_trimmed.encode("utf-8")).hexdigest()
    sver = max(1, int(spec_version or 1))

    with _GATE_LOCK:
        _purge_expired_challenges_locked()
        ch = _PENDING_CHALLENGES.pop(tok, None)
        if (
            not ch
            or ch.get("kind") != "requirements"
            or ch.get("project_id") != pid
            or not hmac.compare_digest(str(ch.get("spec_hash") or ""), spec_hash)
            or int(ch.get("spec_version") or 0) != sver
        ):
            return {"ok": False, "error": "承認チャレンジトークンが無効・期限切れ・または仕様ハッシュと不一致です。"}

        req_gen = _bump_gate_gen_locked(pid, "both")
        _purge_project_challenges_locked(pid)
        req_attest = _sign_server_attestation("req", pid, sver, spec_hash, req_gen)
        _SERVER_PROJECT_GATES[pid] = {
            "requirements_verified": True,
            "exploration_verified": False,
            "requirements_text": req_trimmed,
            "spec_hash": spec_hash,
            "spec_version": sver,
            "approved_slots": slots,
            "exploration_evidence": None,
            "req_attestation": req_attest,
            "exp_attestation": "",
        }
    return {
        "ok": True,
        "project_id": pid,
        "requirements_verified": True,
        "exploration_verified": False,
        "spec_hash": spec_hash,
        "spec_version": sver,
        "req_attestation": req_attest,
    }


def prepare_standard_only_challenge(
    project_id: str,
    spec_hash: str,
    spec_version: int = 1,
    reason: str = "",
) -> dict[str, Any]:
    """B-3: Step 1 of 2-phase human confirmation for standard-only (zero new external OSS) projects."""
    pid = (project_id or "").strip()
    if not SAFE_PROJECT_ID_RE.match(pid):
        return {"ok": False, "error": f"不正な project_id です: {pid!r}"}
    clean_reason = (reason or "").strip()
    if len(clean_reason) < 10 or _DEFERRED_OR_UNCERTAIN_RE.search(clean_reason):
        return {"ok": False, "error": "標準機能のみ採用の理由が短すぎるか未確定表現を含んでいます。"}
    sver = max(1, int(spec_version or 1))
    with _GATE_LOCK:
        _purge_expired_challenges_locked()
        cur = _SERVER_PROJECT_GATES.get(pid)
        if not cur or not cur.get("requirements_verified") or cur.get("spec_hash") != spec_hash:
            return {"ok": False, "error": "先に最新仕様の要件承認を完了してください。"}
        nonce = secrets.token_urlsafe(32)
        _PENDING_CHALLENGES[nonce] = {
            "kind": "standard_only",
            "project_id": pid,
            "spec_hash": spec_hash,
            "spec_version": sver,
            "reason": clean_reason,
            "expires_at": time.monotonic() + CHALLENGE_TTL_SECONDS,
        }
    return {"ok": True, "project_id": pid, "exploration_token": nonce}


def confirm_standard_only_exploration(
    project_id: str,
    spec_hash: str,
    exploration_token: str,
    spec_version: int = 1,
    reason: str = "",
) -> dict[str, Any]:
    """B-3: Step 2 of 2-phase human confirmation for standard-only exploration."""
    pid = (project_id or "").strip()
    tok = (exploration_token or "").strip()
    sver = max(1, int(spec_version or 1))
    if not SAFE_PROJECT_ID_RE.match(pid) or not tok:
        return {"ok": False, "error": "不正な案件IDまたは探索確認トークンです。"}
    caller_reason = str(reason or "").strip()
    with _GATE_LOCK:
        _purge_expired_challenges_locked()
        ch = _PENDING_CHALLENGES.pop(tok, None)
        cur = _SERVER_PROJECT_GATES.get(pid)
        if (
            not ch
            or not cur
            or ch.get("kind") != "standard_only"
            or ch.get("project_id") != pid
            or not cur.get("requirements_verified")
            or cur.get("spec_hash") != spec_hash
            or not hmac.compare_digest(str(ch.get("spec_hash") or ""), spec_hash)
            or int(ch.get("spec_version") or 0) != sver
        ):
            return {"ok": False, "error": "探索確認トークンが無効・期限切れ・または承認済み仕様と不一致です。"}
        ch_reason = str(ch.get("reason") or "").strip()
        if caller_reason and caller_reason != ch_reason:
            return {"ok": False, "error": "探索確認の理由が事前確認時と一致しません。"}
        final_reason = ch_reason
        now_iso = datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
        ev = {
            "verified": True,
            "mode": "standard_only_confirmed",
            "verifiedAt": now_iso,
            "specHash": spec_hash,
            "specVersion": sver,
            "reason": final_reason,
        }
        exp_gen = _bump_gate_gen_locked(pid, "exp")
        exp_attest = _sign_server_attestation(
            "exp", pid, sver, spec_hash, exp_gen, canonical_evidence_digest(ev)
        )
        ev["serverAttestation"] = exp_attest
        cur["exploration_verified"] = True
        cur["exploration_evidence"] = ev
        cur["exp_attestation"] = exp_attest
    return {
        "ok": True,
        "project_id": pid,
        "exploration_verified": True,
        "exploration_evidence": ev,
        "exp_attestation": exp_attest,
    }


def explore_and_verify_github_oss(
    project_id: str,
    query: str,
    spec_hash: str = "",
    spec_version: int = 1,
    http_get_fn: Any = None,
) -> dict[str, Any]:
    """B-3: Server-side direct GitHub repository search & authenticity verification (never trusts client-fabricated repo JSON)."""
    pid = (project_id or "").strip()
    q = (query or "").strip()
    if not SAFE_PROJECT_ID_RE.match(pid):
        return {"ok": False, "error": f"不正な project_id です: {pid!r}", "repos": []}
    if len(q) < 2:
        return {"ok": False, "error": "検索キーワードが短すぎます。", "repos": []}

    if not re.fullmatch(r"[0-9a-f]{64}", (spec_hash or "").strip().lower()):
        return {"ok": False, "error": "承認済み要件のハッシュ（spec_hash）が必要です。", "repos": []}
    try:
        sver_in = int(spec_version)
    except (TypeError, ValueError):
        return {"ok": False, "error": "spec_version が不正です。", "repos": []}
    with _GATE_LOCK:
        cur0 = _SERVER_PROJECT_GATES.get(pid)
        if (
            not cur0
            or not cur0.get("requirements_verified")
            or not hmac.compare_digest(str(cur0.get("spec_hash") or ""), spec_hash.strip().lower())
            or int(cur0.get("spec_version") or 0) != sver_in
        ):
            return {"ok": False, "error": "要件が未承認、または承認済み仕様と一致しません。", "repos": []}

    url = f"https://api.github.com/search/repositories?q={urllib.parse.quote(q)}&sort=stars&order=desc&per_page=6"
    headers = {"Accept": "application/vnd.github+json", "User-Agent": "LinQ-Server-Verifier/2.0"}
    try:
        if http_get_fn is not None:
            data = http_get_fn(url, headers)
        else:
            req = urllib.request.Request(url, headers=headers, method="GET")
            with urllib.request.urlopen(req, timeout=20) as resp:
                data = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        if exc.code in (403, 429):
            return {"ok": False, "error": "GitHub検索APIの回数上限に達しました。1分ほど待ってから再試行してください。", "repos": []}
        return {"ok": False, "error": f"GitHub検索HTTP {exc.code}", "repos": []}
    except (urllib.error.URLError, OSError, ValueError) as exc:
        return {"ok": False, "error": f"GitHub検索通信エラー: {exc}", "repos": []}

    items = (data.get("items") or [])[:4] if isinstance(data, dict) else []
    if not items:
        with _GATE_LOCK:
            cur = _SERVER_PROJECT_GATES.get(pid)
            if cur:
                cur["exploration_verified"] = False
                cur.pop("exploration_evidence", None)
                cur.pop("exp_attestation", None)
            _bump_gate_gen_locked(pid, "exp")
        return {"ok": False, "error": f"「{q}」に一致するOSSリポジトリは見つかりませんでした。", "repos": []}

    repos: list[dict[str, Any]] = []
    for repo in items:
        if not isinstance(repo, dict):
            continue
        lic_obj = repo.get("license") if isinstance(repo.get("license"), dict) else {}
        spdx = str(lic_obj.get("spdx_id") or "不明")
        cand = {
            "name": str(repo.get("name") or ""),
            "fullName": str(repo.get("full_name") or ""),
            "stars": int(repo.get("stargazers_count") or 0),
            "license": spdx,
            "archived": bool(repo.get("archived")),
            "pushedAt": str(repo.get("pushed_at") or ""),
            "url": str(repo.get("html_url") or ""),
            "keep": True,
        }
        cand["keep"] = is_server_oss_candidate_vetted(cand)
        repos.append(cand)

    has_vetted = any(r.get("keep") for r in repos)
    now_iso = datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
    sver = max(1, sver_in)
    spec_hash = spec_hash.strip().lower()
    exp_attest = ""
    registered = False
    server_ev: dict[str, Any] | None = None

    with _GATE_LOCK:
        cur = _SERVER_PROJECT_GATES.get(pid)
        if not has_vetted:
            if cur:
                cur["exploration_verified"] = False
                cur.pop("exploration_evidence", None)
                cur.pop("exp_attestation", None)
            _bump_gate_gen_locked(pid, "exp")
            return {
                "ok": False,
                "error": "安全基準（ライセンス・更新状況・アーカイブ有無）を満たす候補がありませんでした。",
                "project_id": pid,
                "repos": repos,
                "has_vetted": False,
                "exploration_verified": False,
            }
        if (
            cur
            and cur.get("requirements_verified")
            and cur.get("spec_hash") == spec_hash
            and int(cur.get("spec_version") or 0) == sver
        ):
            bound_hash = str(cur.get("spec_hash") or spec_hash)
            bound_ver = int(cur.get("spec_version") or sver)
            ev = {
                "verified": True,
                "mode": "github_api",
                "query": q,
                "verifiedAt": now_iso,
                "specHash": bound_hash,
                "specVersion": bound_ver,
                "repos": repos,
            }
            exp_gen = _bump_gate_gen_locked(pid, "exp")
            exp_attest = _sign_server_attestation(
                "exp", pid, bound_ver, bound_hash, exp_gen, canonical_evidence_digest(ev)
            )
            ev["serverAttestation"] = exp_attest
            server_ev = ev
            cur["exploration_verified"] = True
            cur["exploration_evidence"] = ev
            cur["exp_attestation"] = exp_attest
            registered = True

    return {
        "ok": True,
        "project_id": pid,
        "repos": repos,
        "has_vetted": has_vetted,
        "exploration_verified": registered,
        "verified_at": now_iso,
        "exp_attestation": exp_attest,
        "exploration_evidence": server_ev,
    }


def verify_and_register_project_gate(
    project_id: str,
    requirements_text: str = "",
    exploration_evidence: Any = None,
    spec_version: int = 1,
    req_attestation: str = "",
    exp_attestation: str = "",
) -> dict[str, Any]:
    """B-3: Synchronize / downgrade server gate state.
    CRITICAL SECURITY PROPERTY: Client-supplied `sync` calls WITHOUT valid server HMAC attestations can ONLY maintain
    an already-authenticated gate of the exact same `spec_hash` or DOWNGRADE/REVOKE it — NEVER self-elevate to True!
    """
    pid = (project_id or "").strip()
    if not SAFE_PROJECT_ID_RE.match(pid):
        return {"ok": False, "error": f"不正な project_id です: {pid!r}"}

    req_trimmed = (requirements_text or "").strip()
    req_struct_ok, _errs, slots = validate_requirements_text_structural(req_trimmed) if req_trimmed else (False, [], {})
    spec_hash = hashlib.sha256(req_trimmed.encode("utf-8")).hexdigest() if req_struct_ok else ""
    sver = max(1, int(spec_version or 1))
    exp_struct_ok = _server_validate_exploration_evidence(exploration_evidence, expected_spec_hash=spec_hash) if req_struct_ok else False

    ev_attest = ""
    if isinstance(exploration_evidence, dict):
        ev_attest = str(exploration_evidence.get("serverAttestation") or exp_attestation or "")
    else:
        ev_attest = str(exp_attestation or "")

    supplied_ev_digest = canonical_evidence_digest(exploration_evidence)

    with _GATE_LOCK:
        existing = _SERVER_PROJECT_GATES.get(pid) or {}
        req_gen = _gate_gen_locked(pid, "req")
        exp_gen = _gate_gen_locked(pid, "exp")
        already_req_ok = bool(
            existing.get("requirements_verified")
            and existing.get("spec_hash") == spec_hash
            and int(existing.get("spec_version") or 0) == sver
        )
        # 第8回監査 B-4: attestations are bound to the current gate generation -> a revoked gate cannot be revived by replay
        signed_req_ok = bool(req_struct_ok and _verify_server_attestation(req_attestation, "req", pid, sver, spec_hash, req_gen))
        final_req_ok = bool(req_struct_ok and (already_req_ok or signed_req_ok))

        existing_ev = existing.get("exploration_evidence")
        already_exp_ok = bool(
            final_req_ok
            and existing.get("exploration_verified")
            and existing.get("spec_hash") == spec_hash
            and supplied_ev_digest
            and supplied_ev_digest == canonical_evidence_digest(existing_ev)
        )
        # 第8回監査 B-4: exploration attestation is bound to the evidence CONTENT digest, not only to the spec hash
        signed_exp_ok = bool(
            final_req_ok
            and exp_struct_ok
            and supplied_ev_digest
            and _verify_server_attestation(ev_attest, "exp", pid, sver, spec_hash, exp_gen, supplied_ev_digest)
        )
        final_exp_ok = bool(final_req_ok and exp_struct_ok and (already_exp_ok or signed_exp_ok))

        req_downgraded = bool(existing.get("requirements_verified")) and not final_req_ok
        exp_downgraded = bool(existing.get("exploration_verified")) and not final_exp_ok
        if req_downgraded:
            _bump_gate_gen_locked(pid, "both")
            _purge_project_challenges_locked(pid)
        elif exp_downgraded:
            _bump_gate_gen_locked(pid, "exp")
            _purge_project_challenges_locked(pid, kind="standard_only")

        new_req_gen = _gate_gen_locked(pid, "req")
        new_exp_gen = _gate_gen_locked(pid, "exp")
        _SERVER_PROJECT_GATES[pid] = {
            "requirements_verified": final_req_ok,
            "exploration_verified": final_exp_ok,
            "requirements_text": req_trimmed if final_req_ok else "",
            "spec_hash": spec_hash if final_req_ok else "",
            "spec_version": sver if final_req_ok else 0,
            "approved_slots": slots if final_req_ok else {},
            "exploration_evidence": exploration_evidence if final_exp_ok else None,
            "req_attestation": _sign_server_attestation("req", pid, sver, spec_hash, new_req_gen) if final_req_ok else "",
            "exp_attestation": _sign_server_attestation("exp", pid, sver, spec_hash, new_exp_gen, supplied_ev_digest) if final_exp_ok else "",
        }
        new_req_attest = _SERVER_PROJECT_GATES[pid]["req_attestation"]
        new_exp_attest = _SERVER_PROJECT_GATES[pid]["exp_attestation"]

    return {
        "ok": True,
        "project_id": pid,
        "requirements_verified": final_req_ok,
        "exploration_verified": final_exp_ok,
        "req_attestation": new_req_attest,
        "exp_attestation": new_exp_attest,
    }


def clear_server_project_gate(project_id: str) -> None:
    pid = (project_id or "").strip()
    with _GATE_LOCK:
        _SERVER_PROJECT_GATES.pop(pid, None)
        _bump_gate_gen_locked(pid, "both")  # 第8回監査 B-4: revoke every attestation issued before this reset
        _purge_project_challenges_locked(pid)


def get_server_project_gate(project_id: str) -> dict[str, Any]:
    with _GATE_LOCK:
        st = _SERVER_PROJECT_GATES.get((project_id or "").strip())
        if not st:
            return {
                "requirements_verified": False,
                "exploration_verified": False,
                "requirements_text": "",
                "spec_hash": "",
                "spec_version": 0,
                "approved_slots": {},
                "exploration_evidence": None,
            }
        return dict(st)


def resolve_isolated_project_workspace(
    repo_root: Path,
    project_id: str | None,
    workspace_base: Path | None = None,
) -> Path:
    """B-3: Physically isolate per-project CLI workspaces OUTSIDE the real agente git repository tree
    so CLI tools (`claude`, `codex`) never traverse up into `agente/.git` or mutate repository files.
    """
    pid = (project_id or "default").strip()
    if not SAFE_PROJECT_ID_RE.match(pid):
        raise ValueError(f"不正な project_id です（英数字・ハイフン・アンダースコアのみ許可）: {pid!r}")

    resolved_repo = repo_root.resolve()
    env_base = os.environ.get("LINQ_WORKSPACE_ROOT", "").strip()

    if workspace_base is not None:
        base = workspace_base.resolve()
    elif env_base:
        base = Path(env_base).resolve()
    elif resolved_repo == _AGENTE_REPO_ROOT or _AGENTE_REPO_ROOT in resolved_repo.parents:
        base = (Path(tempfile.gettempdir()) / "linq-isolated-workspaces").resolve()
    else:
        # Support isolated temporary test directories passed as repo_root in unit tests
        base = (resolved_repo / "workspaces").resolve()

    if base == _AGENTE_REPO_ROOT or _AGENTE_REPO_ROOT in base.parents:
        raise ValueError("隔離ワークスペースを agente リポジトリ本体配下に配置することは禁止されています。")

    target = (base / pid).resolve()
    if base not in target.parents:
        raise ValueError("隔離ワークスペース外のパスは許可されていません")
    target.mkdir(parents=True, exist_ok=True)
    return target


class WorkspaceSnapshotError(RuntimeError):
    """Raised when the pre-CLI workspace snapshot cannot be taken completely (Fail-Closed: the CLI must NOT run)."""


def _sha256_of_file(p: Path) -> str:
    h = hashlib.sha256()
    with open(p, "rb") as fh:
        for chunk in iter(lambda: fh.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


class _OversizeBackup:
    """第8回監査 B-3: Pre-existing file larger than MAX_WORKSPACE_FILE_BYTES.
    The full original bytes are copied to an on-disk backup OUTSIDE the isolated workspace (not held in memory),
    so a tampered/deleted large file is RESTORED byte-for-byte instead of being deleted."""

    __slots__ = ("size", "sha256", "backup_path")

    def __init__(self, size: int, sha256: str, backup_path: Path) -> None:
        self.size = size
        self.sha256 = sha256
        self.backup_path = backup_path

    def matches(self, p: Path) -> bool:
        try:
            if _is_link_or_junction(p):
                return False
            st = os.lstat(p)
            if not stat.S_ISREG(st.st_mode) or st.st_size != self.size:
                return False
            return _sha256_of_file(p) == self.sha256
        except OSError:
            return False

    def restore_to(self, fp: Path) -> None:
        """Atomically restore original bytes (copy to a temp file in the same folder, verify hash, then os.replace)."""
        tmp = fp.parent / f".linq-restore-{secrets.token_hex(8)}.tmp"
        try:
            shutil.copyfile(self.backup_path, tmp)
            if _sha256_of_file(tmp) != self.sha256:
                raise OSError("バックアップの SHA-256 が一致しません")
            os.replace(tmp, fp)
        finally:
            if os.path.lexists(tmp):
                try:
                    tmp.unlink()
                except OSError:
                    pass


def _atomic_write_bytes(fp: Path, data: bytes) -> None:
    """Atomically replace `fp` with `data` via a sibling temp file (succeeds even if existing `fp` is chmod 0444/0000)."""
    tmp = fp.parent / f".linq-restore-{secrets.token_hex(8)}.tmp"
    try:
        tmp.write_bytes(data)
        os.replace(tmp, fp)
    finally:
        if os.path.lexists(tmp):
            try:
                tmp.unlink()
            except OSError:
                pass


class WorkspaceSnapshot(dict):
    """dict[rel_path -> bytes | _OversizeBackup] + on-disk backup folder for large files (call discard() when done)."""

    def __init__(self) -> None:
        super().__init__()
        self.backup_dir: Path | None = None

    def discard(self) -> None:
        if self.backup_dir is not None:
            shutil.rmtree(self.backup_dir, ignore_errors=True)
            self.backup_dir = None


def _is_link_or_junction(p: Path) -> bool:
    """True for symlinks, Windows junctions and any reparse point (never descend into / follow these)."""
    try:
        if os.path.islink(p):
            return True
        isjunction = getattr(os.path, "isjunction", None)
        if isjunction is not None and isjunction(p):
            return True
        attrs = getattr(os.lstat(p), "st_file_attributes", 0)
        reparse = getattr(stat, "FILE_ATTRIBUTE_REPARSE_POINT", 0x400)
        return bool(attrs & reparse)
    except FileNotFoundError:
        return False
    except OSError:
        return True


def _walk_workspace(ws_dir: Path, walk_errors: list[str] | None = None) -> list[tuple[Path, str]]:
    """Walk the workspace WITHOUT following symlinks/junctions.
    Returns (path, kind) with kind in ('link', 'file', 'special', 'dir'), deepest-first.
    FIFOs, sockets, and device nodes are classified as 'special' so callers never block reading them."""
    out: list[tuple[Path, str]] = []

    def _on_err(exc: OSError) -> None:
        if walk_errors is not None:
            walk_errors.append(f"{getattr(exc, 'filename', None) or ws_dir}: {exc}")

    for root, dirs, files in os.walk(ws_dir, topdown=True, followlinks=False, onerror=_on_err):
        root_p = Path(root)
        keep_dirs = []
        for d in dirs:
            dp = root_p / d
            if _is_link_or_junction(dp):
                out.append((dp, "link"))
            else:
                out.append((dp, "dir"))
                keep_dirs.append(d)
        dirs[:] = keep_dirs  # never descend into links / junctions
        for f in files:
            fp = root_p / f
            if _is_link_or_junction(fp):
                out.append((fp, "link"))
                continue
            try:
                st = os.lstat(fp)
                out.append((fp, "file" if stat.S_ISREG(st.st_mode) else "special"))
            except OSError:
                out.append((fp, "special"))
    out.sort(key=lambda t: len(t[0].parts), reverse=True)
    return out


def _ensure_dirs_writable_inside(ws_resolved: Path, target_dir: Path | None = None) -> None:
    """Ensure non-symlink directories inside `ws_resolved` grant owner rwx (0o700) so restore can write/unlink."""
    if target_dir is not None:
        try:
            rel_parts = target_dir.relative_to(ws_resolved).parts
        except ValueError:
            return
        cur = ws_resolved
        for part in ("", *rel_parts):
            if part:
                cur = cur / part
            if _is_link_or_junction(cur):
                return
            try:
                st = os.lstat(cur)
                if stat.S_ISDIR(st.st_mode) and (st.st_mode & 0o700) != 0o700:
                    os.chmod(cur, stat.S_IMODE(st.st_mode) | 0o700)
            except OSError:
                return
        return

    try:
        if not _is_link_or_junction(ws_resolved):
            st_root = os.lstat(ws_resolved)
            if stat.S_ISDIR(st_root.st_mode) and (st_root.st_mode & 0o700) != 0o700:
                os.chmod(ws_resolved, stat.S_IMODE(st_root.st_mode) | 0o700)
    except OSError:
        return

    for root, dirs, _files in os.walk(ws_resolved, topdown=True, followlinks=False):
        root_p = Path(root)
        keep = []
        for d in dirs:
            dp = root_p / d
            if _is_link_or_junction(dp):
                continue
            try:
                st = os.lstat(dp)
                if stat.S_ISDIR(st.st_mode):
                    if (st.st_mode & 0o700) != 0o700:
                        os.chmod(dp, stat.S_IMODE(st.st_mode) | 0o700)
                    keep.append(d)
            except OSError:
                pass
        dirs[:] = keep


MAX_SNAPSHOT_MEM_BYTES = 256 * 1024 * 1024  # 256MB: spill additional files to on-disk backup instead of OOM
MAX_SNAPSHOT_BACKUP_TOTAL_BYTES = 2 * 1024 * 1024 * 1024  # 2GB: refuse to run the CLI rather than run without a backup


def _snapshot_workspace(ws_dir: Path) -> WorkspaceSnapshot:
    """Capture a COMPLETE restorable snapshot of the isolated workspace before spawning the CLI.

    第8回監査 B-3: small files (up to memory cap) are held in memory; larger files are copied byte-for-byte
    to an on-disk backup folder outside the workspace. Any special file (FIFO/socket), unreadable dir/file,
    or failed backup raises WorkspaceSnapshotError (Fail-Closed) so the CLI never runs without restore data.
    """
    snap = WorkspaceSnapshot()
    if not ws_dir.is_dir():
        return snap
    ws_resolved = ws_dir.resolve()
    mem_total = 0
    backup_total = 0
    walk_errs: list[str] = []
    try:
        entries = _walk_workspace(ws_dir, walk_errors=walk_errs)
        if walk_errs:
            raise WorkspaceSnapshotError(f"作業場所の走査に失敗したため実行を中止しました（{walk_errs[0]}）。")
        for p, kind in entries:
            rel = p.relative_to(ws_dir).as_posix()
            if kind == "special":
                raise WorkspaceSnapshotError(f"{rel}: 通常ファイル以外（FIFO/ソケット等）が含まれるため実行を中止しました。")
            if kind != "file":
                continue
            try:
                st = os.lstat(p)
                if not stat.S_ISREG(st.st_mode):
                    raise WorkspaceSnapshotError(f"{rel}: 通常ファイルではないため実行を中止しました。")
                if st.st_size <= MAX_WORKSPACE_FILE_BYTES and mem_total + st.st_size <= MAX_SNAPSHOT_MEM_BYTES:
                    raw = p.read_bytes()
                    st_after = os.lstat(p)
                    if (
                        len(raw) != st.st_size
                        or st_after.st_ino != st.st_ino
                        or st_after.st_dev != st.st_dev
                        or st_after.st_size != st.st_size
                        or st_after.st_mtime_ns != st.st_mtime_ns
                    ):
                        raise WorkspaceSnapshotError(f"{rel}: 退避中にファイルが変化したため実行を中止しました。")
                    mem_total += len(raw)
                    snap[rel] = raw
                    continue
                backup_total += st.st_size
                if backup_total > MAX_SNAPSHOT_BACKUP_TOTAL_BYTES:
                    raise WorkspaceSnapshotError(
                        "作業場所の退避合計サイズが上限（2GB）を超えるため、元に戻せる保証がなく実行を中止しました。"
                    )
                if snap.backup_dir is None:
                    bdir = Path(tempfile.mkdtemp(prefix="linq-ws-backup-")).resolve()
                    if bdir == ws_resolved or ws_resolved in bdir.parents:
                        shutil.rmtree(bdir, ignore_errors=True)
                        raise WorkspaceSnapshotError("退避先が作業場所の内側になるため実行を中止しました。")
                    snap.backup_dir = bdir
                bpath = snap.backup_dir / f"{len(snap):06d}.bin"
                shutil.copyfile(p, bpath)
                digest = _sha256_of_file(bpath)
                st_after = os.lstat(p)
                if (
                    st_after.st_ino != st.st_ino
                    or st_after.st_dev != st.st_dev
                    or st_after.st_size != st.st_size
                    or st_after.st_mtime_ns != st.st_mtime_ns
                    or bpath.stat().st_size != st.st_size
                ):
                    raise WorkspaceSnapshotError(f"{rel}: 退避中にファイルが変化したため実行を中止しました。")
                snap[rel] = _OversizeBackup(st.st_size, digest, bpath)
            except OSError as exc:
                raise WorkspaceSnapshotError(f"{rel}: 実行前の退避（バックアップ）に失敗したため実行を中止しました（{exc}）。") from exc
    except BaseException:
        snap.discard()
        raise
    return snap


def _restore_workspace_snapshot(ws_dir: Path, snap: dict[str, Any]) -> list[str]:
    """Roll the workspace back to `snap`. Returns a list of restore failures (empty = fully restored)."""
    failures: list[str] = []
    # R9-B01: if the workspace root itself was deleted or replaced with a file/symlink, recreate it before restoring.
    if os.path.lexists(ws_dir) and (_is_link_or_junction(ws_dir) or not ws_dir.is_dir()):
        try:
            ws_dir.unlink()
        except OSError:
            try:
                os.rmdir(ws_dir)
            except OSError as exc:
                failures.append(f"作業フォルダ自体が不正なファイル／リンクに置換されており取り除けませんでした（{exc}）")
                return failures
    if not os.path.lexists(ws_dir):
        try:
            ws_dir.mkdir(parents=True, exist_ok=True)
        except OSError as exc:
            failures.append(f"消失した作業フォルダを再作成できませんでした（{exc}）")
            return failures
    if not ws_dir.is_dir():
        failures.append("作業フォルダがディレクトリではないため復元できませんでした")
        return failures
    ws_resolved = ws_dir.resolve()
    _ensure_dirs_writable_inside(ws_resolved)
    restore_walk_errs: list[str] = []
    # Remove links/junctions (link only, never target), special files (FIFO/socket), and extra files not in snapshot
    for p, kind in _walk_workspace(ws_dir, walk_errors=restore_walk_errs):
        rel = p.relative_to(ws_dir).as_posix()
        if kind == "link":
            try:
                p.unlink()
            except OSError:
                try:
                    os.rmdir(p)  # Windows directory junction / dir symlink (removes the link, not the target)
                except OSError:
                    failures.append(f"{rel}: リンクを取り除けませんでした")
        elif kind == "special":
            try:
                p.unlink()
            except OSError:
                failures.append(f"{rel}: 特殊ファイルを取り除けませんでした")
        elif kind == "file" and rel not in snap:
            try:
                if p.resolve().is_relative_to(ws_resolved):
                    p.unlink()
            except OSError:
                failures.append(f"{rel}: 許可されていない新規ファイルを取り除けませんでした")
        elif kind == "dir":
            try:
                if not any(p.iterdir()):
                    p.rmdir()
            except OSError:
                pass
    for we in restore_walk_errs:
        failures.append(f"作業場所の走査に失敗しました: {we}")
    # Restore original file contents atomically (never follow links or escape the isolated workspace)
    for rel, content in snap.items():
        fp = ws_dir / rel
        _ensure_dirs_writable_inside(ws_resolved, fp.parent)
        try:
            inside = fp.resolve().is_relative_to(ws_resolved) and fp.parent.resolve().is_relative_to(ws_resolved)
        except OSError:
            inside = False
        if (os.path.lexists(fp) and _is_link_or_junction(fp)) or not inside:
            failures.append(f"{rel}: 作業場所の外を指すため復元を見送りました")
            continue
        try:
            fp.parent.mkdir(parents=True, exist_ok=True)
            if isinstance(content, _OversizeBackup):
                if not content.matches(fp):
                    content.restore_to(fp)
                continue
            already_same = False
            try:
                st_cur = os.lstat(fp)
                if stat.S_ISREG(st_cur.st_mode) and st_cur.st_size == len(content):
                    already_same = fp.read_bytes() == content
            except OSError:
                already_same = False
            if already_same:
                continue
            _atomic_write_bytes(fp, content)
        except OSError as exc:
            failures.append(f"{rel}: 元の内容へ復元できませんでした（{exc}）")
    return failures


def enforce_workspace_file_policy(ws_dir: Path, before_snap: dict[str, Any], can_write: bool) -> list[str]:
    """B-3 / R9-B01: Enforce post-CLI workspace file boundaries, rolling back unauthorized mutations or unsafe files."""
    violations: list[str] = []
    if _is_link_or_junction(ws_dir) or not ws_dir.is_dir():
        violations.append("作業フォルダ自体が削除または置換されたため安全側で復元します")
        for fail in _restore_workspace_snapshot(ws_dir, before_snap):
            violations.append(f"⚠ 復元失敗: {fail}")
        return violations

    ws_resolved = ws_dir.resolve()
    seen_rels: set[str] = set()
    walk_errs: list[str] = []

    for p, kind in _walk_workspace(ws_dir, walk_errors=walk_errs):
        rel = p.relative_to(ws_dir).as_posix()
        if kind == "link":
            violations.append(f"{rel}: シンボリックリンク／ジャンクションの作成は禁止されています")
            continue
        if kind == "special":
            violations.append(f"{rel}: 特殊ファイル（FIFO/ソケット等）の作成は禁止されています")
            continue
        if kind != "file":
            continue
        try:
            if ws_resolved not in p.resolve().parents:
                violations.append(f"{rel}: 隔離ワークスペース外へのパス脱出を検出しました")
                continue
        except OSError:
            violations.append(f"{rel}: パス解決に失敗しました")
            continue

        seen_rels.add(rel)
        prev = before_snap.get(rel)
        if isinstance(prev, _OversizeBackup):
            if not prev.matches(p):
                violations.append(f"{rel}: 既存の大容量ファイル（5MB超）の変更を検出しました（退避済みの元データへ復元します）")
            continue
        if not can_write:
            if rel not in before_snap:
                violations.append(f"{rel}: 読み取り専用工程でのファイル作成・変更を検出しました")
            else:
                try:
                    st_ro = os.lstat(p)
                    if not stat.S_ISREG(st_ro.st_mode) or st_ro.st_size != len(before_snap[rel]) or p.read_bytes() != before_snap[rel]:
                        violations.append(f"{rel}: 読み取り専用工程でのファイル作成・変更を検出しました")
                except OSError as exc:
                    violations.append(f"{rel}: 読み取り専用工程でのファイル改変または読取不能を検出しました（{exc}）")
            continue

        for seg in rel.split("/"):
            if WINDOWS_RESERVED_NAME_RE.match(seg) or seg.endswith((".", " ")):
                violations.append(f"{rel}: Windows 非互換ファイル名を検出しました")
                break
        try:
            st_cur = os.lstat(p)
            size = st_cur.st_size
        except OSError as exc:
            violations.append(f"{rel}: ファイル情報の取得に失敗したため安全側で巻き戻します（{exc}）")
            continue
        if size > MAX_WORKSPACE_FILE_BYTES:
            violations.append(f"{rel}: ファイルサイズ上限（5MB）を超えています")
            continue
        try:
            raw = p.read_bytes()
        except OSError as exc:
            violations.append(f"{rel}: ファイルの読み取りに失敗したため安全側で巻き戻します（{exc}）")
            continue
        if b"\x00" not in raw:
            text = raw.decode("utf-8", errors="ignore")
            sec_hits = scan_outbound_secrets(text)
            if sec_hits:
                violations.append(f"{rel}: 生成ファイル内に禁止機密・個人情報（{'・'.join(sec_hits)}）を検出しました")

    for werr in walk_errs:
        violations.append(f"作業場所内のフォルダ読み取り失敗を検出したため安全側で巻き戻します（{werr}）")

    if not can_write:
        deleted = set(before_snap.keys()) - seen_rels
        for d_rel in sorted(deleted):
            violations.append(f"{d_rel}: 読み取り専用工程でのファイル削除を検出しました")
    else:
        for d_rel in sorted(k for k, v in before_snap.items() if isinstance(v, _OversizeBackup) and k not in seen_rels):
            violations.append(f"{d_rel}: 既存の大容量ファイル（5MB超）の削除を検出しました（退避済みの元データへ復元します）")

    if violations:
        for fail in _restore_workspace_snapshot(ws_dir, before_snap):
            violations.append(f"⚠ 復元失敗: {fail}")
    return violations


FORMAL_SYNTAX_MAX_FILES = 200
FORMAL_SYNTAX_MAX_FILE_BYTES = 512 * 1024


def formal_syntax_check(files: Any) -> dict[str, Any]:
    """第8回監査 C-5: run the OFFICIAL language parsers locally (Python `ast.parse`, Node.js `node --check`).

    Never executes the code. Returns {"ok", "passed", "issues", "checked", "skipped"}; a file type whose official
    parser is not available is reported in `skipped` (never silently treated as passed).
    """
    import ast as _ast

    if not isinstance(files, dict) or len(files) > FORMAL_SYNTAX_MAX_FILES:
        return {
            "ok": False,
            "passed": False,
            "error": "files は 200 件以内のオブジェクトで指定してください。",
            "issues": [],
            "checked": [],
            "skipped": [],
        }
    issues: list[str] = []
    checked: list[str] = []
    skipped: list[str] = []
    node_bin = shutil.which("node")
    for raw_path, content in files.items():
        path = str(raw_path)
        if not isinstance(content, str) or len(content.encode("utf-8")) > FORMAL_SYNTAX_MAX_FILE_BYTES:
            skipped.append(f"{path}（サイズ超過または不正な内容）")
            continue
        low = path.lower()
        if low.endswith(".py"):
            try:
                _ast.parse(content, filename=path)
                checked.append(path)
            except SyntaxError as exc:
                issues.append(f"{path} L{exc.lineno}: Python 正式構文エラー: {exc.msg}")
                checked.append(path)
        elif low.endswith((".js", ".mjs", ".cjs")):
            if not node_bin:
                skipped.append(f"{path}（Node.js 未導入のため正式検査不可）")
                continue
            if low.endswith(".mjs"):
                suffix = ".mjs"
            elif low.endswith(".cjs"):
                suffix = ".cjs"
            elif re.search(r"^\s*(?:import|export)\s", content, re.M):
                suffix = ".mjs"
            else:
                suffix = ".js"
            with tempfile.TemporaryDirectory(prefix="linq-syntax-") as td:
                tmpf = Path(td) / f"check{suffix}"
                tmpf.write_text(content, encoding="utf-8")
                try:
                    cp = subprocess.run([node_bin, "--check", str(tmpf)], capture_output=True, text=True, timeout=20)
                except (OSError, subprocess.TimeoutExpired) as exc:
                    skipped.append(f"{path}（Node.js 実行失敗: {exc}）")
                    continue
            checked.append(path)
            if cp.returncode != 0:
                first = next((ln for ln in (cp.stderr or "").splitlines() if "SyntaxError" in ln), (cp.stderr or "").strip()[:200])
                issues.append(f"{path}: JavaScript 正式構文エラー: {first}")
    # `ok` means the check itself ran; `passed` means zero syntax issues were found.
    return {"ok": True, "passed": not issues, "issues": issues, "checked": checked, "skipped": skipped}


def validate_cli_execution_gate(
    stage: str = "hearing",
    requirements_locked: bool = False,
    exploration_verified: bool = False,
    allow_write: bool = False,
) -> tuple[bool, str, bool]:
    st = (stage or "hearing").strip().lower()
    if st not in KNOWN_STAGES:
        return False, f"未知の工程 '{stage}' のため安全側で CLI 実行を拒否しました。", False
    if allow_write and st not in WRITE_STAGES:
        return False, f"読み取り専用工程 '{st}' では書き込み許可（allow_write=True）を使用できません。", False
    if st in WRITE_STAGES:
        if not requirements_locked:
            return False, "要件定義の本人承認（ワンタイム承認チャレンジ確認済み）が未完了のため、構築/書き込み系の実行を拒否しました。", False
        if not exploration_verified:
            return False, "実在OSS・外部装備のサーバー検証証跡（exploration_verified）が未完了のため、構築/書き込み系の実行を拒否しました。", False
        if not allow_write:
            return False, "書き込み許可（allow_write）が明示されていないため、構築/書き込み系の実行を拒否しました。", False
        return True, "", True
    return True, "", False


def _get_project_turn_lock(project_id: str) -> threading.Lock:
    with _GATE_LOCK:
        lk = _PROJECT_TURN_LOCKS.get(project_id)
        if lk is None:
            lk = threading.Lock()
            _PROJECT_TURN_LOCKS[project_id] = lk
        return lk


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
    brain_path: Path | None = None,
) -> dict[str, Any]:
    with _PROC_LOCK:
        start_epoch = _CANCEL_EPOCH

    pid = (project_id or "default").strip()
    backend = detect_backend(preferred_backend)
    bid = backend["id"]

    # A-02: Fail-Closed brain integrity verification BEFORE any execution
    try:
        load_verified_brain(brain_path)
    except BrainIntegrityError as exc:
        broker.update({"state": "idle", "tag": "BLOCKED", "title": "必須ルール検証失敗により安全停止しました"})
        return {
            "ok": False,
            "blocked": True,
            "backend": backend,
            "reply": f"⛔ {exc}",
            "final_state": "idle",
        }

    # B-4: Pre-transmission secret/PII scan across message + full history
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

    # C-3 / P0: Automatic server-side invalidation of prior approval when user message modifies or re-declares requirements
    srv_gate = get_server_project_gate(pid)
    if srv_gate["requirements_verified"] and is_server_requirement_change_message(
        message,
        current_stage=stage,
        requirements_locked=True,
        approved_slots=srv_gate.get("approved_slots") or None,
    ):
        clear_server_project_gate(pid)
        srv_gate = get_server_project_gate(pid)

    effective_req_locked = bool(requirements_locked and srv_gate["requirements_verified"])
    effective_exp_verified = bool(exploration_verified and srv_gate["exploration_verified"])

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

    # B-1: Prevent concurrent overlapping turns on the same project
    proj_lock = _get_project_turn_lock(pid)
    if not proj_lock.acquire(blocking=False):
        return {
            "ok": False,
            "blocked": True,
            "backend": backend,
            "reply": "🔒 同一案件で進行中のAI処理が完了するまでお待ちください（または停止ボタンを押してください）。",
            "final_state": "idle",
        }

    before_snap: WorkspaceSnapshot = WorkspaceSnapshot()
    try:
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
                workspace_dir = resolve_isolated_project_workspace(repo_root, pid)
                before_snap = _snapshot_workspace(workspace_dir)
            except (ValueError, WorkspaceSnapshotError) as exc:
                is_snap_err = isinstance(exc, WorkspaceSnapshotError)
                broker.update({
                    "state": "idle",
                    "tag": "BLOCKED",
                    "title": "実行前の退避に失敗したため実行を遮断しました" if is_snap_err else "不正な案件IDのため実行を遮断しました",
                })
                return {
                    "ok": False,
                    "blocked": True,
                    "backend": backend,
                    "reply": f"🔒 実行前ゲート遮断: {exc}",
                    "final_state": "idle",
                }

        turn_system_prompt = build_turn_system_prompt(
            stage=stage,
            project_gate=srv_gate,
            can_write=can_write,
            context_text=combined_outbound,
            brain_path=brain_path,
        )

        # 第8回監査 B-5: scan the FINAL assembled outbound payload (system prompt incl. approved requirements & lessons)
        final_findings = scan_outbound_secrets(turn_system_prompt)
        if final_findings:
            broker.update({"state": "idle", "tag": "BLOCKED", "title": "送信前機密検査により遮断しました"})
            return {
                "ok": False,
                "blocked": True,
                "backend": backend,
                "reply": f"🔒 最終送信データ（システム指示・承認済み要件を含む）の機密検査で禁止情報（{'・'.join(final_findings)}）を検出したため、送信を遮断しました。",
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
                prompt = _format_prompt_with_history(turn_system_prompt, message, history)
                cmd = ["claude", "-p"]
                if not can_write:
                    cmd.extend(["--permission-mode", "plan"])
                reply = _call_cli(cmd, cwd=workspace_dir or repo_root, stdin_text=prompt, expected_epoch=start_epoch)
            elif bid == "codex":
                prompt = _format_prompt_with_history(turn_system_prompt, message, history)
                cmd = [
                    "codex",
                    "exec",
                    "--sandbox",
                    "workspace-write" if can_write else "read-only",
                    "--skip-git-repo-check",
                    "-",
                ]
                reply = _call_cli(cmd, cwd=workspace_dir or repo_root, stdin_text=prompt, expected_epoch=start_epoch)
            elif bid == "gemini":
                reply = _call_gemini(turn_system_prompt, message, history)
            elif bid == "openai":
                reply = _call_openai(turn_system_prompt, message, history)
            else:
                reply = _call_anthropic(turn_system_prompt, message, history)
        except Exception as exc:
            restore_fail: list[str] = []
            if workspace_dir is not None:
                restore_fail = _restore_workspace_snapshot(workspace_dir, before_snap)
            with _PROC_LOCK:
                cancelled = _CANCEL_EPOCH != start_epoch
            broker.update({"state": "idle", "tag": "CANCELLED" if cancelled else "ERROR", "title": "処理を停止しました" if cancelled else "エラーで安全停止しました"})
            base_msg = "（処理を停止しました）" if cancelled else f"AI呼び出し中にエラーが発生しました: {exc}"
            if restore_fail:
                base_msg += "\n⚠ 作業場所の一部を元に戻せませんでした:\n" + "\n".join(f"・{f}" for f in restore_fail)
            return {
                "ok": False,
                "cancelled": cancelled,
                "backend": backend,
                "reply": base_msg,
                "final_state": "idle",
            }

        if workspace_dir is not None:
            try:
                ws_violations = enforce_workspace_file_policy(workspace_dir, before_snap, can_write=can_write)
            except Exception as exc:
                restore_fail = _restore_workspace_snapshot(workspace_dir, before_snap)
                ws_violations = [f"ファイル境界検査中に予期せぬエラーが発生したため安全側でロールバックしました（{exc}）"]
                for fail in restore_fail:
                    ws_violations.append(f"⚠ 復元失敗: {fail}")
            if ws_violations:
                broker.update({"state": "idle", "tag": "BLOCKED", "title": "ファイル操作境界違反を検出しロールバックしました"})
                return {
                    "ok": False,
                    "blocked": True,
                    "backend": backend,
                    "reply": "🔒 CLIファイル操作境界違反を検出しロールバックしました:\n" + "\n".join(f"・{v}" for v in ws_violations),
                    "final_state": "idle",
                }

        with _PROC_LOCK:
            cancelled_late = _CANCEL_EPOCH != start_epoch
        if cancelled_late:
            late_fail = _restore_workspace_snapshot(workspace_dir, before_snap) if workspace_dir is not None else []
            msg = "（処理を停止しました）"
            if late_fail:
                msg += "\n⚠ 作業場所の一部を元に戻せませんでした:\n" + "\n".join(f"・{f}" for f in late_fail)
            return {"ok": False, "cancelled": True, "backend": backend, "reply": msg, "final_state": "idle"}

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
    finally:
        before_snap.discard()
        proj_lock.release()
