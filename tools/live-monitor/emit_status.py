#!/usr/bin/env python3
"""Lightweight fail-safe CLI to emit status events to the agente Live Monitor.

Python 3 standard library only. Posts to http://127.0.0.1:<port>/api/event with a
0.5s timeout and always exits 0 even if the monitor server is not running.
"""

from __future__ import annotations

import argparse
import json
import sys
from typing import Any
from urllib import request

HOST = "127.0.0.1"
DEFAULT_PORT = 8787
TIMEOUT_SECONDS = 0.5
VALID_STATES = ("idle", "thinking", "running", "verifying", "done")


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Emit a status event to the local agente Live Monitor (fail-safe)."
    )
    parser.add_argument(
        "--state",
        required=True,
        choices=VALID_STATES,
        help="Agent visual state.",
    )
    parser.add_argument(
        "--title",
        default=None,
        help="Optional caption title displayed in the monitor.",
    )
    parser.add_argument(
        "--tag",
        default=None,
        help="Optional uppercase tag displayed above the title.",
    )
    parser.add_argument(
        "--agents",
        type=int,
        default=None,
        help="Optional active agent count (1..4).",
    )
    parser.add_argument(
        "--port",
        type=int,
        default=DEFAULT_PORT,
        help=f"Local monitor port on {HOST} (default: {DEFAULT_PORT}).",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)

    payload: dict[str, Any] = {"state": args.state}
    if args.title is not None:
        payload["title"] = args.title
    if args.tag is not None:
        payload["tag"] = args.tag
    if args.agents is not None:
        payload["agents"] = max(1, min(4, args.agents))

    data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    url = f"http://{HOST}:{args.port}/api/event"
    req = request.Request(
        url,
        data=data,
        headers={"Content-Type": "application/json; charset=utf-8"},
        method="POST",
    )

    try:
        with request.urlopen(req, timeout=TIMEOUT_SECONDS) as resp:
            resp.read()
    except Exception:
        # Fail-safe non-blocking: exit 0 cleanly even if server is offline or times out.
        return 0

    return 0


if __name__ == "__main__":
    sys.exit(main())
