#!/usr/bin/env python3
"""Live Production Monitor & Local Studio HTTP/SSE server for agente / LinQ.

Python 3 standard library only. Binds strictly to 127.0.0.1.
Endpoints:
  GET  /                     -> serves index.html (with X-LinQ-Token meta tag)
  GET  /about.html           -> serves about.html
  GET  /linq-*.js            -> serves allowlisted ES Modules (linq-core.js, linq-syntax.js, linq-scene3d.js, linq-app.js)
  GET  /agente-brain.json    -> serves compiled agente brain JSON
  GET  /api/agent-stream     -> Server-Sent Events (text/event-stream)
  GET  /api/state            -> current JSON state
  GET  /api/backend          -> detected local AI CLI / API backend
  POST /api/event            -> updates 3D monitor state
  POST /api/gate-state       -> 2-phase one-time challenge & HMAC-verified gate state endpoint (auth required)
  POST /api/explore-oss      -> server-side direct GitHub OSS verification endpoint (auth required)
  POST /api/syntax-check     -> official-parser syntax check (ast.parse / node --check, never executes) (auth required)
  POST /api/chat             -> local AI chat / sandboxed CLI turn (auth required)
  POST /api/cancel           -> terminates active CLI process trees (auth required)
"""

from __future__ import annotations

import argparse
from datetime import datetime, timezone
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import hmac
import json
from pathlib import Path
import queue
import secrets
import signal
import sys
import threading
import time
from typing import Any
import webbrowser

HOST = "127.0.0.1"
DEFAULT_PORT = 8787
KEEPALIVE_SECONDS = 15.0
MAX_BODY_BYTES = 128 * 1024
MAX_SYNTAX_BODY_BYTES = 4 * 1024 * 1024  # /api/syntax-check carries whole deliverable files

STATE_DEFAULTS: dict[str, dict[str, Any]] = {
    "idle": {"tag": "IDLE", "title": "待機中", "agents": 1},
    "thinking": {"tag": "THINKING", "title": "思考・設計中", "agents": 1},
    "running": {"tag": "PARALLEL", "title": "並列エージェント稼働", "agents": 3},
    "verifying": {"tag": "VERIFYING", "title": "独立検証中", "agents": 3},
    "done": {"tag": "COMPLETED", "title": "完了", "agents": 1},
}

BASE_DIR = Path(__file__).resolve().parent
INDEX_FILE = BASE_DIR / "index.html"

ALLOWLISTED_STATIC_JS = {
    "/linq-core.js": "linq-core.js",
    "/linq-syntax.js": "linq-syntax.js",
    "/linq-scene3d.js": "linq-scene3d.js",
    "/linq-flow3d.js": "linq-flow3d.js",
    "/linq-app.js": "linq-app.js",
}


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def _clamp_agents(value: Any, fallback: int) -> int:
    try:
        n = int(value)
    except (TypeError, ValueError):
        return fallback
    return max(1, min(4, n))


class EventBroker:
    """Thread-safe state store and SSE fan-out broker."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._closed = False
        self._subscribers: set[queue.Queue[str | None]] = set()
        self._state: dict[str, Any] = {
            "state": "idle",
            "tag": STATE_DEFAULTS["idle"]["tag"],
            "title": STATE_DEFAULTS["idle"]["title"],
            "agents": STATE_DEFAULTS["idle"]["agents"],
            "updated_at": _utc_now_iso(),
        }

    def get_state(self) -> dict[str, Any]:
        with self._lock:
            return dict(self._state)

    def subscribe(self) -> tuple[dict[str, Any], queue.Queue[str | None]]:
        q: queue.Queue[str | None] = queue.Queue(maxsize=64)
        with self._lock:
            snapshot = dict(self._state)
            if not self._closed:
                self._subscribers.add(q)
            else:
                q.put_nowait(None)
        return snapshot, q

    def unsubscribe(self, q: queue.Queue[str | None]) -> None:
        with self._lock:
            self._subscribers.discard(q)

    def update(self, payload: dict[str, Any]) -> dict[str, Any]:
        state = payload.get("state")
        if not isinstance(state, str) or state not in STATE_DEFAULTS:
            valid = ", ".join(STATE_DEFAULTS.keys())
            raise ValueError(f"Invalid state: {state!r}. Expected one of: {valid}")

        defaults = STATE_DEFAULTS[state]
        raw_tag = payload.get("tag")
        raw_title = payload.get("title")
        tag = raw_tag.strip() if isinstance(raw_tag, str) and raw_tag.strip() else defaults["tag"]
        title = raw_title.strip() if isinstance(raw_title, str) and raw_title.strip() else defaults["title"]
        agents = _clamp_agents(payload.get("agents"), defaults["agents"])

        new_state: dict[str, Any] = {
            "state": state,
            "tag": tag,
            "title": title,
            "agents": agents,
            "updated_at": _utc_now_iso(),
        }
        serialized = json.dumps(new_state, ensure_ascii=False)

        with self._lock:
            self._state = new_state
            subscribers = list(self._subscribers)

        for q in subscribers:
            try:
                q.put_nowait(serialized)
            except queue.Full:
                try:
                    q.get_nowait()
                except queue.Empty:
                    pass
                try:
                    q.put_nowait(serialized)
                except queue.Full:
                    pass

        return dict(new_state)

    def close_all(self) -> None:
        with self._lock:
            self._closed = True
            subscribers = list(self._subscribers)
            self._subscribers.clear()
        for q in subscribers:
            try:
                q.put_nowait(None)
            except queue.Full:
                try:
                    q.get_nowait()
                except queue.Empty:
                    pass
                try:
                    q.put_nowait(None)
                except queue.Full:
                    pass


class MonitorHTTPServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True

    def __init__(
        self,
        server_address: tuple[str, int],
        handler_cls: type[BaseHTTPRequestHandler],
        broker: EventBroker,
        verbose: bool = False,
        preferred_backend: str = "auto",
    ) -> None:
        self.broker = broker
        self.verbose = verbose
        self.preferred_backend = preferred_backend
        self.session_token = secrets.token_urlsafe(32)
        self._rate_lock = threading.Lock()
        self._chat_timestamps: list[float] = []
        super().__init__(server_address, handler_cls)

    def allow_chat_request(self, limit: int = 20, window_sec: float = 60.0) -> bool:
        now = time.monotonic()
        with self._rate_lock:
            self._chat_timestamps = [t for t in self._chat_timestamps if now - t < window_sec]
            if len(self._chat_timestamps) >= limit:
                return False
            self._chat_timestamps.append(now)
            return True


class MonitorHandler(BaseHTTPRequestHandler):
    server: MonitorHTTPServer  # type: ignore[assignment]

    def log_message(self, format: str, *args: Any) -> None:
        if getattr(self.server, "verbose", False):
            super().log_message(format, *args)

    def _send_bytes(
        self,
        status: int,
        content_type: str,
        body: bytes,
        extra_headers: dict[str, str] | None = None,
    ) -> None:
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
        if extra_headers:
            for k, v in extra_headers.items():
                self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def _send_json(self, status: int, data: dict[str, Any]) -> None:
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self._send_bytes(status, "application/json; charset=utf-8", body)

    def _is_allowed_host(self) -> bool:
        host = (self.headers.get("Host") or "").strip().lower()
        if not host:
            return False
        port = self.server.server_address[1]
        allowed = {
            f"127.0.0.1:{port}",
            f"localhost:{port}",
            "127.0.0.1",
            "localhost",
        }
        return host in allowed

    def _is_allowed_origin(self) -> bool:
        sec_fetch_site = (self.headers.get("Sec-Fetch-Site") or "").strip().lower()
        if sec_fetch_site and sec_fetch_site not in ("same-origin", "none"):
            return False
        origin = self.headers.get("Origin")
        if not origin:
            return True
        port = self.server.server_address[1]
        allowed = {
            f"http://127.0.0.1:{port}",
            f"http://localhost:{port}",
        }
        return origin in allowed

    def _is_authenticated(self) -> bool:
        token = self.headers.get("X-LinQ-Token", "")
        expected = getattr(self.server, "session_token", "")
        if not expected or not token:
            return False
        return hmac.compare_digest(token, expected)

    def do_GET(self) -> None:
        if not self._is_allowed_host():
            self._send_json(HTTPStatus.FORBIDDEN, {"error": "Forbidden Host header"})
            return

        path = self.path.split("?", 1)[0]

        if path == "/favicon.ico":
            self.send_response(HTTPStatus.NO_CONTENT)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return

        if path in ("/", "/index.html"):
            if not INDEX_FILE.is_file():
                self._send_json(HTTPStatus.NOT_FOUND, {"error": "index.html not found"})
                return
            html = INDEX_FILE.read_text(encoding="utf-8")
            token = getattr(self.server, "session_token", "")
            meta_tag = f'<meta name="linq-session-token" content="{token}">'
            if "</head>" in html:
                html = html.replace("</head>", f"  {meta_tag}\n</head>", 1)
            self._send_bytes(HTTPStatus.OK, "text/html; charset=utf-8", html.encode("utf-8"))
            return

        if path == "/about.html":
            about_file = BASE_DIR / "about.html"
            if not about_file.is_file():
                self._send_json(HTTPStatus.NOT_FOUND, {"error": "about.html not found"})
                return
            self._send_bytes(HTTPStatus.OK, "text/html; charset=utf-8", about_file.read_bytes())
            return

        if path in ALLOWLISTED_STATIC_JS:
            js_file = BASE_DIR / ALLOWLISTED_STATIC_JS[path]
            if not js_file.is_file():
                self._send_json(HTTPStatus.NOT_FOUND, {"error": f"{ALLOWLISTED_STATIC_JS[path]} not found"})
                return
            self._send_bytes(HTTPStatus.OK, "application/javascript; charset=utf-8", js_file.read_bytes())
            return

        if path == "/agente-brain.json":
            brain_file = BASE_DIR / "agente-brain.json"
            if not brain_file.is_file():
                self._send_json(HTTPStatus.NOT_FOUND, {"error": "agente-brain.json not found"})
                return
            self._send_bytes(HTTPStatus.OK, "application/json; charset=utf-8", brain_file.read_bytes())
            return

        if path == "/api/state":
            self._send_json(HTTPStatus.OK, self.server.broker.get_state())
            return

        if path == "/api/backend":
            from chat_backend import detect_backend
            self._send_json(HTTPStatus.OK, detect_backend(self.server.preferred_backend))
            return

        if path == "/api/agent-stream":
            self._handle_sse()
            return

        self._send_json(HTTPStatus.NOT_FOUND, {"error": "Not found"})

    def do_POST(self) -> None:
        if not self._is_allowed_host():
            self._send_json(HTTPStatus.FORBIDDEN, {"error": "Forbidden Host header"})
            return

        path = self.path.split("?", 1)[0]
        protected_paths = ("/api/chat", "/api/cancel", "/api/gate-state", "/api/explore-oss", "/api/syntax-check")
        if path not in ("/api/event", *protected_paths):
            self._send_json(HTTPStatus.NOT_FOUND, {"error": "Not found"})
            return

        if not self._is_allowed_origin():
            self._send_json(HTTPStatus.FORBIDDEN, {"error": "Forbidden origin"})
            return

        if path in protected_paths:
            if not self._is_authenticated():
                self._send_json(HTTPStatus.UNAUTHORIZED, {"error": "Unauthorized: missing or invalid X-LinQ-Token"})
                return
            if path == "/api/chat" and not self.server.allow_chat_request():
                self._send_json(HTTPStatus.TOO_MANY_REQUESTS, {"error": "Rate limit exceeded (max 20/min)"})
                return

        if path == "/api/cancel":
            from chat_backend import cancel_active_turn
            stopped = cancel_active_turn()
            self.server.broker.update({"state": "idle", "tag": "CANCELLED", "title": "処理を停止しました", "agents": 1})
            self._send_json(HTTPStatus.OK, {"ok": True, "stopped": stopped})
            return

        raw_len = self.headers.get("Content-Length")
        if raw_len is None:
            self._send_json(HTTPStatus.LENGTH_REQUIRED, {"error": "Content-Length required"})
            return
        try:
            length = int(raw_len)
        except ValueError:
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid Content-Length"})
            return
        body_limit = MAX_SYNTAX_BODY_BYTES if path == "/api/syntax-check" else MAX_BODY_BYTES
        if length < 0 or length > body_limit:
            self._send_json(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, {"error": "Payload too large"})
            return

        raw_body = self.rfile.read(length)
        try:
            payload = json.loads(raw_body.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid JSON body"})
            return

        if not isinstance(payload, dict):
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": "JSON body must be an object"})
            return

        if path == "/api/syntax-check":
            from chat_backend import formal_syntax_check
            res = formal_syntax_check(payload.get("files"))
            self._send_json(HTTPStatus.OK if res.get("ok") else HTTPStatus.BAD_REQUEST, res)
            return

        if path == "/api/explore-oss":
            from chat_backend import explore_and_verify_github_oss
            pid = str(payload.get("project_id") or "").strip()
            query = str(payload.get("query") or "").strip()
            spec_hash = str(payload.get("spec_hash") or "").strip()
            try:
                spec_ver = int(payload.get("spec_version") or 1)
            except (TypeError, ValueError, OverflowError):
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": "spec_version must be an integer"})
                return
            res = explore_and_verify_github_oss(pid, query, spec_hash=spec_hash, spec_version=spec_ver)
            status = HTTPStatus.OK if res.get("ok") else HTTPStatus.BAD_REQUEST
            self._send_json(status, res)
            return

        if path == "/api/gate-state":
            from chat_backend import (
                clear_server_project_gate,
                confirm_requirements_approval,
                confirm_standard_only_exploration,
                prepare_requirements_approval_challenge,
                prepare_standard_only_challenge,
                verify_and_register_project_gate,
            )
            pid = str(payload.get("project_id") or "").strip()
            if not pid:
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": "project_id is required"})
                return
            action = str(payload.get("action") or "sync").strip()
            try:
                spec_ver = int(payload.get("spec_version") or 1)
            except (TypeError, ValueError, OverflowError):
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": "spec_version must be an integer"})
                return

            if action == "reset":
                clear_server_project_gate(pid)
                self._send_json(HTTPStatus.OK, {"ok": True, "project_id": pid, "reset": True})
                return
            if action == "prepare_approval":
                res = prepare_requirements_approval_challenge(
                    project_id=pid,
                    requirements_text=str(payload.get("requirements_text") or ""),
                    spec_version=spec_ver,
                )
                self._send_json(HTTPStatus.OK if res.get("ok") else HTTPStatus.BAD_REQUEST, res)
                return
            if action == "confirm_approval":
                res = confirm_requirements_approval(
                    project_id=pid,
                    requirements_text=str(payload.get("requirements_text") or ""),
                    approval_token=str(payload.get("approval_token") or ""),
                    spec_version=spec_ver,
                )
                self._send_json(HTTPStatus.OK if res.get("ok") else HTTPStatus.FORBIDDEN, res)
                return
            if action == "prepare_standard_only":
                res = prepare_standard_only_challenge(
                    project_id=pid,
                    spec_hash=str(payload.get("spec_hash") or ""),
                    spec_version=spec_ver,
                    reason=str(payload.get("reason") or ""),
                )
                self._send_json(HTTPStatus.OK if res.get("ok") else HTTPStatus.BAD_REQUEST, res)
                return
            if action == "confirm_standard_only":
                res = confirm_standard_only_exploration(
                    project_id=pid,
                    spec_hash=str(payload.get("spec_hash") or ""),
                    exploration_token=str(payload.get("exploration_token") or ""),
                    spec_version=spec_ver,
                    reason=str(payload.get("reason") or ""),
                )
                self._send_json(HTTPStatus.OK if res.get("ok") else HTTPStatus.FORBIDDEN, res)
                return

            res = verify_and_register_project_gate(
                project_id=pid,
                requirements_text=str(payload.get("requirements_text") or ""),
                exploration_evidence=payload.get("exploration_evidence"),
                spec_version=spec_ver,
                req_attestation=str(payload.get("req_attestation") or ""),
                exp_attestation=str(payload.get("exp_attestation") or ""),
            )
            status = HTTPStatus.OK if res.get("ok") else HTTPStatus.BAD_REQUEST
            self._send_json(status, res)
            return

        if path == "/api/chat":
            from chat_backend import run_chat_turn
            msg = str(payload.get("message", "")).strip()
            if not msg:
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": "message is required"})
                return
            history = payload.get("history")
            if not isinstance(history, list):
                history = []
            repo_root = BASE_DIR.parent.parent
            res = run_chat_turn(
                msg,
                history,
                self.server.broker,
                repo_root=repo_root,
                preferred_backend=self.server.preferred_backend,
                project_id=str(payload.get("project_id") or "default"),
                stage=str(payload.get("stage") or "hearing"),
                requirements_locked=bool(payload.get("requirements_locked", False)),
                exploration_verified=bool(payload.get("exploration_verified", False)),
                allow_write=bool(payload.get("allow_write", False)),
            )
            status = HTTPStatus.FORBIDDEN if res.get("blocked") else HTTPStatus.OK
            self._send_json(status, res)
            return

        try:
            updated = self.server.broker.update(payload)
        except ValueError as exc:
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(exc)})
            return

        self._send_json(HTTPStatus.OK, updated)

    def _handle_sse(self) -> None:
        snapshot, q = self.server.broker.subscribe()
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Cache-Control", "no-cache, no-transform")
        self.send_header("Connection", "keep-alive")
        self.send_header("X-Accel-Buffering", "no")
        self.end_headers()

        try:
            initial = json.dumps(snapshot, ensure_ascii=False)
            self.wfile.write(f"retry: 2000\n\ndata: {initial}\n\n".encode("utf-8"))
            self.wfile.flush()

            while True:
                try:
                    msg = q.get(timeout=KEEPALIVE_SECONDS)
                except queue.Empty:
                    self.wfile.write(b": keepalive\n\n")
                    self.wfile.flush()
                    continue

                if msg is None:
                    break

                self.wfile.write(f"data: {msg}\n\n".encode("utf-8"))
                self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, OSError):
            pass
        finally:
            self.server.broker.unsubscribe(q)
            self.close_connection = True


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="agente Live Production Monitor server (127.0.0.1 only)."
    )
    parser.add_argument(
        "--port",
        type=int,
        default=DEFAULT_PORT,
        help=f"Local port to bind on {HOST} (default: {DEFAULT_PORT})",
    )
    parser.add_argument(
        "--verbose",
        action="store_true",
        help="Enable HTTP request access logs.",
    )
    parser.add_argument(
        "--backend",
        default="auto",
        choices=("auto", "claude", "codex", "gemini", "openai", "anthropic"),
        help="AI chat backend (default: auto-detect CLI or API key).",
    )
    parser.add_argument(
        "--no-browser",
        action="store_true",
        help="Do not automatically open the browser on startup.",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    broker = EventBroker()
    server = MonitorHTTPServer(
        (HOST, args.port),
        MonitorHandler,
        broker=broker,
        verbose=args.verbose,
        preferred_backend=args.backend,
    )

    def _shutdown_signal(_signum: int, _frame: Any) -> None:
        broker.close_all()
        threading.Thread(target=server.shutdown, daemon=True).start()

    for sig_name in ("SIGINT", "SIGTERM"):
        sig = getattr(signal, sig_name, None)
        if sig is not None:
            try:
                signal.signal(sig, _shutdown_signal)
            except (ValueError, OSError):
                pass

    url = f"http://{HOST}:{args.port}/"
    print(f"agente live monitor listening on {url}", flush=True)
    if not args.no_browser:
        threading.Timer(0.6, lambda: webbrowser.open(url)).start()
    try:
        server.serve_forever(poll_interval=0.5)
    except KeyboardInterrupt:
        pass
    finally:
        broker.close_all()
        server.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
