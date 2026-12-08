"""Real AI chat backend for agente Live Studio (Python 3 stdlib only, zero extra deps).

Auto-detects available local CLI or API key in priority order:
  1. `claude` CLI (Claude Code) -> executes inside repo root with full workspace context
  2. `codex` CLI (OpenAI Codex) -> executes inside repo root
  3. `GEMINI_API_KEY`           -> Gemini REST API via urllib.request
  4. `OPENAI_API_KEY`           -> OpenAI Chat Completions API via urllib.request
  5. `ANTHROPIC_API_KEY`        -> Anthropic Messages API via urllib.request

Never logs or returns secret keys.
"""

from __future__ import annotations

import json
import os
from pathlib import Path
import re
import shutil
import subprocess
from typing import Any
import urllib.error
import urllib.request

SYSTEM_PROMPT = (
    "あなたは非エンジニア向けに専用エージェントや業務システムを仕立てる制作AIです。"
    "専門用語を避け、平易な日本語で結論から短く答えてください。"
    "ヒアリングの質問は1回2問まで・1問2行以内で簡潔に聞いてください。"
)

BUILD_INTENT_RE = re.compile(r"進め|作っ|構築|実装|直し|修正|検証|テスト|^go$|^ok$", re.IGNORECASE)
CLI_TIMEOUT_SECONDS = 180
API_TIMEOUT_SECONDS = 90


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


def _call_cli(cmd: list[str], cwd: Path, stdin_text: str | None = None) -> str:
    resolved = shutil.which(cmd[0]) or cmd[0]
    safe_cmd = [resolved, *cmd[1:]]
    proc = subprocess.run(
        safe_cmd,
        input=stdin_text,
        cwd=str(cwd),
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=CLI_TIMEOUT_SECONDS,
    )
    out = (proc.stdout or "").strip()
    err = (proc.stderr or "").strip()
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
    model = os.environ.get("GEMINI_MODEL", "gemini-4-neon")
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
    model = os.environ.get("OPENAI_MODEL", "gpt-5.6-terra")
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
    model = os.environ.get("ANTHROPIC_MODEL", "claude-sonnet-5-5")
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
            reply = _call_cli(["claude", "-p"], cwd=repo_root, stdin_text=prompt)
        elif bid == "codex":
            prompt = _format_prompt_with_history(message, history)
            reply = _call_cli(["codex", "exec", "-"], cwd=repo_root, stdin_text=prompt)
        elif bid == "gemini":
            reply = _call_gemini(message, history)
        elif bid == "openai":
            reply = _call_openai(message, history)
        else:
            reply = _call_anthropic(message, history)
    except Exception as exc:
        broker.update({"state": "idle", "tag": "ERROR", "title": "エラーで安全停止しました"})
        return {
            "ok": False,
            "backend": backend,
            "reply": f"AI呼び出し中にエラーが発生しました: {exc}",
            "final_state": "idle",
        }

    final_state = "done" if is_build else "idle"
    broker.update({
        "state": final_state,
        "tag": "COMPLETED" if is_build else "STANDBY",
        "title": "処理が完了しました" if is_build else "ヒアリング待機中",
        "agents": 1,
    })
    return {"ok": True, "backend": backend, "reply": reply, "final_state": final_state}
