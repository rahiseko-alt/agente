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

SYSTEM_PROMPT = (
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
_PROC_LOCK = threading.Lock()
_ACTIVE_PROCS: set[subprocess.Popen[str]] = set()
_CANCEL_EPOCH = 0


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


def run_chat_turn(
    message: str,
    history: list[dict[str, str]],
    broker: Any,
    repo_root: Path,
    preferred_backend: str = "auto",
) -> dict[str, Any]:
    with _PROC_LOCK:
        start_epoch = _CANCEL_EPOCH

    backend = detect_backend(preferred_backend)
    bid = backend["id"]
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

    is_build = bool(BUILD_INTENT_RE.search(message))
    broker.update({
        "state": "running" if is_build else "thinking",
        "tag": "CONSTRUCTING" if is_build else "EXPLORING",
        "title": "AIが構築・処理を実行中" if is_build else "AIが探索・整理中",
        "agents": 1,
    })

    try:
        if bid == "claude":
            prompt = _format_prompt_with_history(message, history)
            reply = _call_cli(["claude", "-p"], cwd=repo_root, stdin_text=prompt, expected_epoch=start_epoch)
        elif bid == "codex":
            prompt = _format_prompt_with_history(message, history)
            reply = _call_cli(["codex", "exec", "-"], cwd=repo_root, stdin_text=prompt, expected_epoch=start_epoch)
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
    return {"ok": True, "backend": backend, "reply": reply, "final_state": final_state}
