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


def _format_prompt_with_history(system_prompt: str, message: str, history: list[dict[str, str]]) -> str:
    recent = history[-10:]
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
    contents = []
    for t in history[-10:]:
        contents.append({"role": "user" if t.get("role") == "user" else "model", "parts": [{"text": t.get("text", "")}]})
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


def _call_anthropic(system_prompt: str, message: str, history: list[dict[str, str]]) -> str:
    api_key = os.environ["ANTHROPIC_API_KEY"]
    model = os.environ.get("ANTHROPIC_MODEL", DEFAULT_MODELS["claude"])
    msgs = []
    for t in history[-10:]:
        msgs.append({"role": "user" if t.get("role") == "user" else "assistant", "content": t.get("text", "")})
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
        if comb in _HONORIFIC_GENERIC_NOUNS or p1 in _HONORIFIC_GENERIC_NOUNS or p2 in _HONORIFIC_GENERIC_NOUNS:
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


def _sign_server_attestation(kind: str, project_id: str, spec_version: int, spec_hash: str) -> str:
    msg = f"{kind}:{project_id}:{spec_version}:{spec_hash}".encode("utf-8")
    return hmac.new(_SERVER_ATTEST_KEY, msg, hashlib.sha256).hexdigest()


def _verify_server_attestation(token: str, kind: str, project_id: str, spec_version: int, spec_hash: str) -> bool:
    if not token or not isinstance(token, str):
        return False
    expected = _sign_server_attestation(kind, project_id, spec_version, spec_hash)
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

        req_attest = _sign_server_attestation("req", pid, sver, spec_hash)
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
        final_reason = (reason or str(ch.get("reason") or "")).strip()
        now_iso = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
        exp_attest = _sign_server_attestation("exp", pid, sver, spec_hash)
        ev = {
            "verified": True,
            "mode": "standard_only_confirmed",
            "verifiedAt": now_iso,
            "specHash": spec_hash,
            "specVersion": sver,
            "reason": final_reason,
            "serverAttestation": exp_attest,
        }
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
    now_iso = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    sver = max(1, sver_in)
    spec_hash = spec_hash.strip().lower()
    exp_attest = ""
    registered = False

    with _GATE_LOCK:
        cur = _SERVER_PROJECT_GATES.get(pid)
        if not has_vetted:
            if cur:
                cur["exploration_verified"] = False
                cur.pop("exploration_evidence", None)
                cur.pop("exp_attestation", None)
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
            exp_attest = _sign_server_attestation("exp", pid, bound_ver, bound_hash)
            ev = {
                "verified": True,
                "mode": "github_api",
                "query": q,
                "verifiedAt": now_iso,
                "specHash": bound_hash,
                "specVersion": bound_ver,
                "repos": repos,
                "serverAttestation": exp_attest,
            }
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

    with _GATE_LOCK:
        existing = _SERVER_PROJECT_GATES.get(pid) or {}
        already_req_ok = bool(
            existing.get("requirements_verified")
            and existing.get("spec_hash") == spec_hash
            and int(existing.get("spec_version") or 0) == sver
        )
        signed_req_ok = bool(req_struct_ok and _verify_server_attestation(req_attestation, "req", pid, sver, spec_hash))
        final_req_ok = bool(req_struct_ok and (already_req_ok or signed_req_ok))

        already_exp_ok = bool(
            final_req_ok
            and existing.get("exploration_verified")
            and existing.get("spec_hash") == spec_hash
        )
        signed_exp_ok = bool(
            final_req_ok
            and exp_struct_ok
            and _verify_server_attestation(ev_attest, "exp", pid, sver, spec_hash)
        )
        final_exp_ok = bool(final_req_ok and exp_struct_ok and (already_exp_ok or signed_exp_ok))

        _SERVER_PROJECT_GATES[pid] = {
            "requirements_verified": final_req_ok,
            "exploration_verified": final_exp_ok,
            "requirements_text": req_trimmed if final_req_ok else "",
            "spec_hash": spec_hash if final_req_ok else "",
            "spec_version": sver if final_req_ok else 0,
            "approved_slots": slots if final_req_ok else {},
            "exploration_evidence": exploration_evidence if final_exp_ok else None,
            "req_attestation": _sign_server_attestation("req", pid, sver, spec_hash) if final_req_ok else "",
            "exp_attestation": _sign_server_attestation("exp", pid, sver, spec_hash) if final_exp_ok else "",
        }

    return {
        "ok": True,
        "project_id": pid,
        "requirements_verified": final_req_ok,
        "exploration_verified": final_exp_ok,
    }


def clear_server_project_gate(project_id: str) -> None:
    pid = (project_id or "").strip()
    with _GATE_LOCK:
        _SERVER_PROJECT_GATES.pop(pid, None)
        stale_tokens = [k for k, v in _PENDING_CHALLENGES.items() if v.get("project_id") == pid]
        for k in stale_tokens:
            _PENDING_CHALLENGES.pop(k, None)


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


class _OversizeMarker:
    """Pre-existing file larger than MAX_WORKSPACE_FILE_BYTES: tracked by size + mtime (content not held in memory)."""

    __slots__ = ("size", "mtime_ns")

    def __init__(self, size: int, mtime_ns: int) -> None:
        self.size = size
        self.mtime_ns = mtime_ns

    def matches(self, p: Path) -> bool:
        try:
            st = p.stat()
        except OSError:
            return False
        return st.st_size == self.size and st.st_mtime_ns == self.mtime_ns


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
    except OSError:
        return True


def _walk_workspace(ws_dir: Path) -> list[tuple[Path, str]]:
    """Walk the workspace WITHOUT following symlinks/junctions. Returns (path, kind) with kind in link/file/dir,
    ordered deepest-first so callers can safely delete children before parents."""
    out: list[tuple[Path, str]] = []
    for root, dirs, files in os.walk(ws_dir, topdown=True, followlinks=False):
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
            out.append((fp, "link" if _is_link_or_junction(fp) else "file"))
    out.sort(key=lambda t: len(t[0].parts), reverse=True)
    return out


def _snapshot_workspace(ws_dir: Path) -> dict[str, Any]:
    """Capture complete content snapshot of isolated workspace before spawning CLI."""
    snap: dict[str, Any] = {}
    if not ws_dir.is_dir():
        return snap
    for p, kind in _walk_workspace(ws_dir):
        if kind != "file":
            continue
        rel = p.relative_to(ws_dir).as_posix()
        try:
            st = p.stat()
            if st.st_size <= MAX_WORKSPACE_FILE_BYTES:
                snap[rel] = p.read_bytes()
            else:
                snap[rel] = _OversizeMarker(st.st_size, st.st_mtime_ns)
        except OSError:
            pass
    return snap


def _restore_workspace_snapshot(ws_dir: Path, snap: dict[str, Any]) -> None:
    if not ws_dir.is_dir():
        return
    ws_resolved = ws_dir.resolve()
    # Remove links/junctions (the link itself only, never its target) and new files not in snapshot
    for p, kind in _walk_workspace(ws_dir):
        rel = p.relative_to(ws_dir).as_posix()
        if kind == "link":
            try:
                p.unlink()
            except OSError:
                try:
                    os.rmdir(p)  # Windows directory junction / dir symlink (removes the link, not the target)
                except OSError:
                    pass
        elif kind == "file" and rel not in snap:
            try:
                if p.resolve().is_relative_to(ws_resolved):
                    p.unlink()
            except OSError:
                pass
        elif kind == "dir":
            try:
                if not any(p.iterdir()):
                    p.rmdir()
            except OSError:
                pass
    # Restore original file contents (never follow links or escape the isolated workspace)
    for rel, content in snap.items():
        fp = ws_dir / rel
        try:
            inside = fp.resolve().is_relative_to(ws_resolved) and fp.parent.resolve().is_relative_to(ws_resolved)
        except OSError:
            inside = False
        if fp.is_symlink() or not inside:
            continue
        if isinstance(content, _OversizeMarker):
            # Original bytes were never held; a tampered oversize file must not remain unchecked -> remove it.
            if fp.is_file() and not content.matches(fp):
                try:
                    fp.unlink()
                except OSError:
                    pass
            continue
        try:
            fp.parent.mkdir(parents=True, exist_ok=True)
            fp.write_bytes(content)
        except OSError:
            continue


def enforce_workspace_file_policy(ws_dir: Path, before_snap: dict[str, Any], can_write: bool) -> list[str]:
    """B-3: Enforce post-CLI workspace file boundaries, rolling back unauthorized mutations or unsafe files."""
    violations: list[str] = []
    if not ws_dir.is_dir():
        return violations

    ws_resolved = ws_dir.resolve()
    seen_rels: set[str] = set()

    for p, kind in _walk_workspace(ws_dir):
        rel = p.relative_to(ws_dir).as_posix()
        if kind == "link":
            violations.append(f"{rel}: シンボリックリンク／ジャンクションの作成は禁止されています")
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
        if isinstance(prev, _OversizeMarker):
            if not prev.matches(p):
                violations.append(f"{rel}: 既存の大容量ファイル（5MB超）の変更を検出しました")
                try:
                    if p.stat().st_size <= MAX_WORKSPACE_FILE_BYTES:
                        raw_t = p.read_bytes()
                        if b"\x00" not in raw_t:
                            hits_t = scan_outbound_secrets(raw_t.decode("utf-8", errors="ignore"))
                            if hits_t:
                                violations.append(f"{rel}: 生成ファイル内に禁止機密・個人情報（{'・'.join(hits_t)}）を検出しました")
                except OSError:
                    pass
            continue
        if not can_write:
            if rel not in before_snap or p.read_bytes() != before_snap[rel]:
                violations.append(f"{rel}: 読み取り専用工程でのファイル作成・変更を検出しました")
            continue

        for seg in rel.split("/"):
            if WINDOWS_RESERVED_NAME_RE.match(seg) or seg.endswith((".", " ")):
                violations.append(f"{rel}: Windows 非互換ファイル名を検出しました")
                break
        size = p.stat().st_size
        if size > MAX_WORKSPACE_FILE_BYTES:
            violations.append(f"{rel}: ファイルサイズ上限（5MB）を超えています")
            continue
        raw = p.read_bytes()
        if b"\x00" not in raw:
            text = raw.decode("utf-8", errors="ignore")
            sec_hits = scan_outbound_secrets(text)
            if sec_hits:
                violations.append(f"{rel}: 生成ファイル内に禁止機密・個人情報（{'・'.join(sec_hits)}）を検出しました")

    if not can_write:
        deleted = set(before_snap.keys()) - seen_rels
        for d_rel in sorted(deleted):
            violations.append(f"{d_rel}: 読み取り専用工程でのファイル削除を検出しました")

    if violations:
        _restore_workspace_snapshot(ws_dir, before_snap)
    return violations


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
        before_snap: dict[str, bytes] = {}
        if bid in ("claude", "codex"):
            try:
                workspace_dir = resolve_isolated_project_workspace(repo_root, pid)
                before_snap = _snapshot_workspace(workspace_dir)
            except ValueError as exc:
                broker.update({"state": "idle", "tag": "BLOCKED", "title": "不正な案件IDのため実行を遮断しました"})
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
            if workspace_dir is not None:
                _restore_workspace_snapshot(workspace_dir, before_snap)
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

        if workspace_dir is not None:
            ws_violations = enforce_workspace_file_policy(workspace_dir, before_snap, can_write=can_write)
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
            if _CANCEL_EPOCH != start_epoch:
                if workspace_dir is not None:
                    _restore_workspace_snapshot(workspace_dir, before_snap)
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
    finally:
        proj_lock.release()
