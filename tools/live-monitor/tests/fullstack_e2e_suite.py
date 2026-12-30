#!/usr/bin/env python3
"""
LinQ 実フロント × 実Worker 直結統合 E2E テストスイート

/api/* を偽装せず、Node 22 のローカル HTTP ブリッジで
tools/live-monitor/*（実ブラウザ画面）と workers/linq-api.js（実 Worker + linq-policy.js + schema.sql SQLite D1）
を直結し、Headless Chromium（Playwright）で以下の6シナリオを機械検証する。

- FS-1: 5ファイル連続自動生成 + app.js 途中切れ（MAX_TOKENS）自動結合 + 4観点レビュー合格 + ZIP解禁 + 実費/残高厳密一致
- FS-2: リロード時の /api/me 401 JWT_EXPIRED および実 HTTP 302（opaqueredirect）で開発者モードへ降格せず再ログイン復旧→完走
- FS-3: 自動構築中の /api/chat 401 認証切れ時に完成済み4ファイルを保護し再ログイン案内を表示
- FS-4: 第2段コード検査で .zebra-stripe / 解説文 / README 0誤爆 + 本物の Stripe('pk_test_123') コード確実遮断
- FS-5: 第1段個人設定 existing_tools の Stripe/Supabase 0誤爆 + constraints_memo H-1 のクレジット消費0遮断
- FS-6: 第1段ブロック発生時に承認済み要件ロック・探索証跡・生成済みファイルが破壊されないこと
- FS-7: 版数不一致通知（自動リロードなし）・401認証切れ時の下書き保存＆復元・自動構築中503(AI_RATE_LIMITED)の1回自動リトライ完走
"""

import json
import subprocess
import sys
import urllib.parse
import urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright

REPO_ROOT = Path(__file__).resolve().parents[3]

BRIDGE_JS = r"""
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { handleWorkerRequest } from "./workers/linq-api.js";
import { TERMS_TEXT, TERMS_VERSION, computeSha256Hex } from "./workers/linq-policy.js";

const STATIC_DIR = path.resolve("tools/live-monitor");
const SCHEMA_SQL = fs.readFileSync(path.resolve("workers/schema.sql"), "utf8");
const db = new DatabaseSync(":memory:");
db.exec(SCHEMA_SQL);

const sha = await computeSha256Hex(TERMS_TEXT);
const USER_EMAIL = "fullstack-test@example.com";
db.prepare(
  "INSERT INTO consent_logs (email, terms_version, terms_sha256, accepted_at, ip_address, user_agent) VALUES (?, ?, ?, ?, ?, ?)"
).run(USER_EMAIL, TERMS_VERSION, sha, new Date().toISOString(), "127.0.0.1", "fullstack-e2e");

const d1 = {
  prepare(sql) {
    let bound = [];
    return {
      bind(...params) {
        bound = params;
        return this;
      },
      _execSync() {
        const r = db.prepare(sql).run(...bound);
        return { success: true, changes: r.changes, meta: { changes: r.changes } };
      },
      async run() {
        return this._execSync();
      },
      async first() {
        const r = db.prepare(sql).get(...bound);
        return r === undefined ? null : r;
      },
      async all() {
        return { results: db.prepare(sql).all(...bound) };
      },
    };
  },
  async batch(stmts) {
    const results = [];
    db.exec("BEGIN");
    try {
      for (const st of stmts || []) {
        if (st && typeof st._execSync === "function") {
          results.push(st._execSync());
        } else if (st && typeof st.run === "function") {
          results.push(await st.run());
        }
      }
      db.exec("COMMIT");
      return results;
    } catch (err) {
      try { db.exec("ROLLBACK"); } catch (_) {}
      throw err;
    }
  },
};

const env = {
  DB: d1,
  ALLOW_TEST_AUTH: "1",
  __TEST_AUTH_EMAIL: USER_EMAIL,
  GEMINI_API_KEY: "dummy-fullstack-test-key",
  ADMIN_API_TOKEN: "dummy-fullstack-admin-token",
};

let authMode = "ok"; // ok | jwt401 | redirect302
let chatAuthFailOnce = false;
let chat401Once = false;
let chat503Once = false;
let appVersionOverride = "";
let scenarioMode = "devmap_full"; // devmap_full | benign_keywords | real_stripe_code
let upstreamCalls = 0;

function makeGeminiResp(text, finishReason = "STOP", inTok = 800, outTok = 1100, thoughtTok = 120) {
  return new Response(
    JSON.stringify({
      candidates: [{ content: { parts: [{ text }] }, finishReason }],
      usageMetadata: {
        promptTokenCount: inTok,
        candidatesTokenCount: outTok,
        thoughtsTokenCount: thoughtTok,
      },
    }),
    { status: 200, headers: { "Content-Type": "application/json" } }
  );
}

const mockFetch = async (_url, init) => {
  upstreamCalls += 1;
  const body = JSON.parse(init.body || "{}");
  const userText = (body?.contents?.slice(-1)?.[0]?.parts || [])
    .map((p) => p.text || "")
    .join("\n");
  const sysText = body?.systemInstruction?.parts?.[0]?.text || "";

  if (sysText.includes("品質・安全性チェッカー")) {
    return makeGeminiResp(
      "[REVIEW:PASS]\n" +
        "- 機密・個人情報保護: 違反0件（全5ファイルに秘密情報・個人情報の直書きなし）\n" +
        "- 非破壊・権限安全: 違反0件（静的表示のみで元データ破壊・外部送信なし）\n" +
        "- ライセンス・版数固定: 違反0件（標準HTML/CSS/JSのみで外部ライブラリ同梱なし）\n" +
        "- 構文・実行整合性: 違反0件（README.md / index.html / style.css / data.js / app.js の構文と参照一致）",
      "STOP",
      1200,
      300,
      50
    );
  }
  if (userText.includes("既存サービスの比較")) {
    return makeGeminiResp("[STAGE:explore]\n標準HTML/CSS/JSのみで作成可能です。", "STOP", 400, 120, 40);
  }
  if (userText.includes("index.html")) {
    return makeGeminiResp(
      '[STAGE:build]\n[FILE:index.html]\n<!doctype html><html><head><link rel="stylesheet" href="./style.css"></head><body><div id="app"></div><script src="./data.js"></script><script src="./app.js"></script></body></html>\n[/FILE]'
    );
  }
  if (userText.includes("style.css")) {
    return makeGeminiResp(
      "[STAGE:build]\n[FILE:style.css]\nbody { margin: 0; font-family: sans-serif; }\n.zebra-stripe { background: rgba(255,255,255,0.04); }\n.header-tools { display: flex; gap: 8px; }\n[/FILE]"
    );
  }
  if (userText.includes("data.js")) {
    const note =
      scenarioMode === "benign_keywords"
        ? "Stripe決済・Supabase・SwiftUI・React Native の導入比較（対象外解説のみ）"
        : "他社分離・認証・バックアップの考え方";
    const rows = Array.from(
      { length: 12 },
      (_, i) => `  { id: ${i + 1}, title: "工程${i + 1}", note: "${note}" }`
    ).join(",\n");
    return makeGeminiResp(`[STAGE:build]\n[FILE:data.js]\nwindow.DEVMAP_DATA = [\n${rows}\n];\n[/FILE]`);
  }
  if (userText.includes("app.js") && scenarioMode === "real_stripe_code") {
    return makeGeminiResp(
      "[STAGE:build]\n[FILE:app.js]\nconst stripeClient = Stripe('pk_test_123');\nconsole.log(stripeClient);\n[/FILE]"
    );
  }
  if (userText.includes("app.js") && userText.includes("途中で途切れました")) {
    return makeGeminiResp(
      '[STAGE:build]\n[FILE:app.js]\n  el.textContent = "DevMap Ready (" + window.DEVMAP_DATA.length + ")";\n}\ndocument.addEventListener("DOMContentLoaded", renderDevMap);\n[/FILE]'
    );
  }
  if (userText.includes("app.js")) {
    return makeGeminiResp(
      '[STAGE:build]\n[FILE:app.js]\nfunction renderDevMap() {\n  const el = document.getElementById("app");\n  if (!el) return;\n',
      "MAX_TOKENS",
      900,
      16384,
      200
    );
  }
  if (scenarioMode === "benign_keywords") {
    return makeGeminiResp(
      '[STAGE:build]\n[MANIFEST:["README.md","index.html","style.css","data.js","app.js"]]\n5ファイル構成で順に作成します。\n[FILE:README.md]\n# DevMap\n外部決済が必要な場合は @stripe/stripe-js や https://js.stripe.com/v3/ を使う別案件としてご相談ください。\n[/FILE]'
    );
  }
  return makeGeminiResp(
    '[STAGE:build]\n[MANIFEST:["README.md","index.html","style.css","data.js","app.js"]]\n5ファイル構成で順に作成します。\n[FILE:README.md]\n# DevMap\nブラウザで開くだけで動く図解マップツールです。\n[/FILE]'
  );
};

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".css": "text/css; charset=utf-8",
};

const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url, "http://127.0.0.1");
  if (urlObj.pathname === "/__test/reset") {
    authMode = urlObj.searchParams.get("auth") || "ok";
    scenarioMode = urlObj.searchParams.get("scenario") || "devmap_full";
    chatAuthFailOnce = urlObj.searchParams.get("chat_auth_fail_once") === "1";
    chat401Once = urlObj.searchParams.get("chat_401_once") === "1";
    chat503Once = urlObj.searchParams.get("chat_503_once") === "1";
    appVersionOverride = urlObj.searchParams.get("app_version") || "";
    upstreamCalls = 0;
    db.prepare("DELETE FROM user_quotas").run();
    db.prepare("DELETE FROM quota_reservations").run();
    db.prepare("DELETE FROM usage_events").run();
    db.prepare("DELETE FROM user_profiles").run();
    db.prepare("DELETE FROM chat_logs").run();
    db.prepare("DELETE FROM diagnostic_logs").run();
    const existingTools = urlObj.searchParams.get("existing_tools") || "";
    const constraintsMemo = urlObj.searchParams.get("constraints_memo") || "";
    if (existingTools || constraintsMemo) {
      db.prepare(
        "INSERT OR REPLACE INTO user_profiles (email, industry, existing_tools, constraints_memo, updated_at) VALUES (?, ?, ?, ?, ?)"
      ).run(USER_EMAIL, "EC運営", existingTools, constraintsMemo, new Date().toISOString());
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true }));
    return;
  }
  if (urlObj.pathname === "/__test/config") {
    if (urlObj.searchParams.has("auth")) authMode = urlObj.searchParams.get("auth");
    if (urlObj.searchParams.has("scenario")) scenarioMode = urlObj.searchParams.get("scenario");
    if (urlObj.searchParams.has("chat_auth_fail_once")) {
      chatAuthFailOnce = urlObj.searchParams.get("chat_auth_fail_once") === "1";
    }
    if (urlObj.searchParams.has("chat_401_once")) {
      chat401Once = urlObj.searchParams.get("chat_401_once") === "1";
    }
    if (urlObj.searchParams.has("chat_503_once")) {
      chat503Once = urlObj.searchParams.get("chat_503_once") === "1";
    }
    if (urlObj.searchParams.has("app_version")) {
      appVersionOverride = urlObj.searchParams.get("app_version") || "";
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ authMode, scenarioMode, chatAuthFailOnce, chat401Once, chat503Once, appVersionOverride }));
    return;
  }
  if (urlObj.pathname === "/__test/state") {
    const qRow = db.prepare("SELECT * FROM user_quotas WHERE email = ?").get(USER_EMAIL) || null;
    const resCount = db.prepare("SELECT COUNT(*) AS cnt FROM quota_reservations").get().cnt;
    const ev = db.prepare("SELECT COUNT(*) AS cnt, COALESCE(SUM(cost_jpy), 0.0) AS cost FROM usage_events WHERE email = ?").get(USER_EMAIL);
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ upstreamCalls, qRow, resCount, ev }));
    return;
  }
  if (urlObj.pathname.startsWith("/api/")) {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const bodyBuf = Buffer.concat(chunks);
    const bodyText = bodyBuf.toString("utf8");

    if (urlObj.pathname === "/api/me") {
      if (authMode === "jwt401") {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "JWT_EXPIRED" }));
        return;
      }
      if (authMode === "redirect302") {
        res.writeHead(302, {
          Location: "https://white-term-7f23.cloudflareaccess.com/cdn-cgi/access/login/linq.rahiseko.workers.dev",
          "Content-Type": "text/html; charset=UTF-8",
        });
        res.end("<html><body>302 Found</body></html>");
        return;
      }
    }
    if (urlObj.pathname === "/api/chat" && chat401Once) {
      chat401Once = false;
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "AUTH_REQUIRED" }));
      return;
    }
    if (urlObj.pathname === "/api/chat" && chat503Once) {
      let parsedBody = {};
      try {
        parsedBody = JSON.parse(bodyText || "{}");
      } catch {}
      const reqText = String(parsedBody.text || "");
      if (reqText.includes("app.js") && reqText.includes("のみを作成")) {
        chat503Once = false;
        res.writeHead(503, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "AI_RATE_LIMITED", requestId: "req-retry-test" }));
        return;
      }
    }
    if (urlObj.pathname === "/api/chat" && chatAuthFailOnce) {
      let parsedBody = {};
      try {
        parsedBody = JSON.parse(bodyText || "{}");
      } catch {}
      const reqText = String(parsedBody.text || "");
      if (reqText.includes("app.js") && reqText.includes("のみを作成")) {
        chatAuthFailOnce = false;
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "JWT_EXPIRED" }));
        return;
      }
    }

    const webReq = new Request(`https://linq.rahiseko.workers.dev${req.url}`, {
      method: req.method,
      headers: req.headers,
      body: ["GET", "HEAD"].includes(req.method) ? undefined : bodyBuf,
    });
    const webResp = await handleWorkerRequest(webReq, env, {}, mockFetch);
    const outHeaders = {};
    webResp.headers.forEach((v, k) => {
      outHeaders[k] = v;
    });
    if (urlObj.pathname === "/api/me" && appVersionOverride && webResp.status === 200) {
      const meObj = await webResp.json();
      meObj.appVersion = appVersionOverride;
      outHeaders["x-linq-app-version"] = appVersionOverride;
      delete outHeaders["content-length"];
      res.writeHead(200, outHeaders);
      res.end(JSON.stringify(meObj));
      return;
    }
    res.writeHead(webResp.status, outHeaders);
    res.end(Buffer.from(await webResp.arrayBuffer()));
    return;
  }
  const rel = urlObj.pathname === "/" ? "/index.html" : urlObj.pathname;
  const fp = path.join(STATIC_DIR, rel);
  if (!fs.existsSync(fp) || !fs.statSync(fp).isFile()) {
    res.writeHead(404);
    res.end("not found");
    return;
  }
  res.writeHead(200, { "Content-Type": MIME[path.extname(fp)] || "application/octet-stream" });
  fs.createReadStream(fp).pipe(res);
});

server.listen(0, "127.0.0.1", () => {
  console.log("PORT=" + server.address().port);
});
"""

REQ_BODY = (
    "使う人・人数・決裁者: 自分ひとり（代表が決裁）\n"
    "端末・OS: Windows PC\n"
    "既存ツールと乗り換え・連携可否: ブラウザ完結\n"
    "AI利用の有無: ブラウザの ChatGPT のみ\n"
    "導入・権限の制約: ソフト追加不可・ブラウザのみで完結\n"
    "データ・機密と実物見本の有無: 個人情報なし・見本あり\n"
    "頻度・処理量と正確さ基準: 毎週5件・誤り0件\n"
    "費用の条件: 無料0円（追加費用なし）\n"
    "希望時期・進め方: まずMVPで今週中にテスト\n"
    "安全・禁止事項: 元ファイルの直接上書きや勝手な外部送信・削除は禁止し読み取り専用"
)


def api_get(url):
    with urllib.request.urlopen(url, timeout=10) as r:
        return json.loads(r.read().decode("utf-8"))


def kick_off_build(page):
    page.evaluate(
        "(t) => window.__LINQ_STUDIO__.applySimulatedAiTurnForTest(t)",
        f"[STAGE:requirements][GATE:requirements_ok]\n{REQ_BODY}",
    )
    page.click(".req-approve-btn")
    page.wait_for_selector(".std-only-btn:not(:disabled)", timeout=10000)
    page.wait_for_function("() => !window.__LINQ_STUDIO__.getDiagnosticState().isSending", timeout=10000)
    page.click(".std-only-btn")


def main():
    print("=== LinQ Fullstack Integration E2E Suite (Real Frontend x Real Worker x SQLite D1) ===")
    proc = subprocess.Popen(
        ["node", "--input-type=module", "-e", BRIDGE_JS],
        cwd=str(REPO_ROOT),
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    try:
        port_line = proc.stdout.readline().strip()
        assert port_line.startswith("PORT="), f"Failed to start bridge: {port_line!r} stderr={proc.stderr.read()}"
        port = int(port_line.split("=", 1)[1])
        base_url = f"http://127.0.0.1:{port}/"
        page_errors = []

        with sync_playwright() as p:
            browser = p.chromium.launch()

            # ------------------------------------------------------------------
            # FS-1: 5-file build + truncated app.js auto-stitch + 4-pillar review + quota exact sync
            # ------------------------------------------------------------------
            api_get(f"{base_url}__test/reset?auth=ok&scenario=devmap_full")
            ctx1 = browser.new_context(viewport={"width": 1280, "height": 800})
            page1 = ctx1.new_page()
            page1.on("pageerror", lambda e: page_errors.append(f"FS-1: {e}"))
            page1.goto(f"{base_url}?mode=customer", wait_until="load")
            page1.evaluate("() => window.__LINQ_STUDIO__.getReadyPromise()")
            kick_off_build(page1)
            page1.wait_for_function(
                "() => { const d = window.__LINQ_STUDIO__.getDiagnosticState(); return d.filesCount === 5 && d.reviewPassed && !d.isSending && !d.reviewRunning; }",
                timeout=20000,
            )
            d1 = page1.evaluate("() => window.__LINQ_STUDIO__.getDiagnosticState()")
            st1 = api_get(f"{base_url}__test/state")
            assert d1["customerMode"] is True and d1["customerSessionStatus"] == "ready"
            assert d1["fileNames"] == ["README.md", "app.js", "data.js", "index.html", "style.css"], d1["fileNames"]
            assert d1["reviewPassed"] is True
            assert st1["resCount"] == 0, f"Residual reservations found: {st1['resCount']}"
            assert abs(float(st1["qRow"]["used_jpy"]) - float(st1["ev"]["cost"])) < 0.001, st1
            print("PASS [FS-1]: 5-file build, MAX_TOKENS auto-stitch, 4-pillar review PASS, ZIP unlock, exact quota sync")

            paused_snapshot_raw = page1.evaluate(
                """() => {
                    const snap = JSON.parse(localStorage.getItem('linq_session_v2'));
                    snap.files = snap.files.filter(([k]) => k !== 'app.js');
                    snap.filesCount = snap.files.length;
                    snap.flowState.reviewPassed = false;
                    snap.flowState.reviewedDigest = '';
                    snap.flowState.reviewedZipSha256 = '';
                    snap.flowState.buildPlan = {
                      manifest: ['README.md', 'index.html', 'style.css', 'data.js', 'app.js'],
                      status: 'paused',
                      currentFile: 'app.js',
                      partialFile: null,
                      lastError: '一時停止テスト',
                      updatedAt: new Date().toISOString()
                    };
                    return JSON.stringify(snap);
                }"""
            )
            ctx1.close()

            # ------------------------------------------------------------------
            # FS-2: Reload with /api/me 401 JWT_EXPIRED & real HTTP 302 (opaqueredirect) -> NO downgrade -> relogin -> complete
            # ------------------------------------------------------------------
            for auth_mode in ("jwt401", "redirect302"):
                api_get(f"{base_url}__test/reset?auth=ok&scenario=devmap_full")
                ctx2 = browser.new_context(viewport={"width": 1280, "height": 800})
                page2 = ctx2.new_page()
                page2.on("pageerror", lambda e: page_errors.append(f"FS-2({auth_mode}): {e}"))
                page2.goto(f"{base_url}?mode=customer", wait_until="load")
                page2.evaluate("(v) => localStorage.setItem('linq_session_v2', v)", paused_snapshot_raw)
                api_get(f"{base_url}__test/config?auth={auth_mode}")
                page2.reload(wait_until="load")
                page2.evaluate("() => window.__LINQ_STUDIO__.getReadyPromise()")
                page2.wait_for_selector(".customer-relogin-btn:not(:disabled)", timeout=10000)
                d2 = page2.evaluate("() => window.__LINQ_STUDIO__.getDiagnosticState()")
                has_cls = page2.evaluate("() => document.body.classList.contains('customer-mode')")
                txt2 = page2.locator("#chatLog").inner_text()
                assert d2["customerMode"] is True and has_cls is True, f"{auth_mode}: downgraded!"
                assert d2["customerSessionStatus"] == "auth_expired", d2
                assert "AI接続設定が未完了" not in txt2, f"{auth_mode}: BYOK error leaked!"
                assert "SHA-256照合済み" not in txt2, f"{auth_mode}: developer restore text leaked!"
                assert "⚙ 設定" not in txt2, f"{auth_mode}: developer settings hint leaked!"
                assert page2.locator(".resume-build-btn:not(:disabled)").count() == 1

                # Clicking resume while still expired MUST stay in customer mode and NOT show BYOK error
                page2.click(".resume-build-btn:not(:disabled)")
                page2.wait_for_timeout(400)
                txt2_still = page2.locator("#chatLog").inner_text()
                assert "AI接続設定が未完了" not in txt2_still, f"{auth_mode}: resume fell back to BYOK!"

                # Restore session and click resume -> completes remaining app.js + review
                api_get(f"{base_url}__test/config?auth=ok")
                page2.click(".resume-build-btn:not(:disabled)")
                page2.wait_for_function(
                    "() => { const d = window.__LINQ_STUDIO__.getDiagnosticState(); return d.filesCount === 5 && d.reviewPassed && !d.isSending && !d.reviewRunning; }",
                    timeout=20000,
                )
                ctx2.close()
            print("PASS [FS-2]: /api/me 401 & real HTTP 302 (opaqueredirect) keep customer-mode, show relogin UI, zero BYOK fallback, and resume cleanly")

            # ------------------------------------------------------------------
            # FS-3: Mid-build /api/chat 401 preserves 4 saved files and displays relogin UI
            # ------------------------------------------------------------------
            api_get(f"{base_url}__test/reset?auth=ok&scenario=devmap_full&chat_auth_fail_once=1")
            ctx3 = browser.new_context(viewport={"width": 1280, "height": 800})
            page3 = ctx3.new_page()
            page3.on("pageerror", lambda e: page_errors.append(f"FS-3: {e}"))
            page3.goto(f"{base_url}?mode=customer", wait_until="load")
            page3.evaluate("() => window.__LINQ_STUDIO__.getReadyPromise()")
            kick_off_build(page3)
            page3.wait_for_function(
                "() => { const d = window.__LINQ_STUDIO__.getDiagnosticState(); return d.buildPlan.status === 'paused' && !d.isSending; }",
                timeout=15000,
            )
            d3 = page3.evaluate("() => window.__LINQ_STUDIO__.getDiagnosticState()")
            txt3 = page3.locator("#chatLog").inner_text()
            assert d3["filesCount"] == 4, d3
            assert d3["customerSessionStatus"] == "auth_expired", d3
            assert page3.locator(".customer-relogin-btn:not(:disabled)").count() == 1
            assert "AI接続設定が未完了" not in txt3
            ctx3.close()
            print("PASS [FS-3]: Mid-build /api/chat 401 preserves 4 saved files and surfaces relogin recovery UI")

            # ------------------------------------------------------------------
            # FS-4: Stage 2 benign CSS/prose/README pass + real Stripe code blocked
            # ------------------------------------------------------------------
            api_get(f"{base_url}__test/reset?auth=ok&scenario=benign_keywords")
            ctx4a = browser.new_context(viewport={"width": 1280, "height": 800})
            page4a = ctx4a.new_page()
            page4a.on("pageerror", lambda e: page_errors.append(f"FS-4a: {e}"))
            page4a.goto(f"{base_url}?mode=customer", wait_until="load")
            page4a.evaluate("() => window.__LINQ_STUDIO__.getReadyPromise()")
            kick_off_build(page4a)
            page4a.wait_for_function(
                "() => { const d = window.__LINQ_STUDIO__.getDiagnosticState(); return d.filesCount === 5 && d.reviewPassed && !d.isSending && !d.reviewRunning; }",
                timeout=20000,
            )
            ctx4a.close()

            api_get(f"{base_url}__test/reset?auth=ok&scenario=real_stripe_code")
            ctx4b = browser.new_context(viewport={"width": 1280, "height": 800})
            page4b = ctx4b.new_page()
            page4b.on("pageerror", lambda e: page_errors.append(f"FS-4b: {e}"))
            page4b.goto(f"{base_url}?mode=customer", wait_until="load")
            page4b.evaluate("() => window.__LINQ_STUDIO__.getReadyPromise()")
            kick_off_build(page4b)
            page4b.wait_for_function(
                "() => { const d = window.__LINQ_STUDIO__.getDiagnosticState(); return d.buildPlan.status === 'paused' && !d.isSending; }",
                timeout=15000,
            )
            d4b = page4b.evaluate("() => window.__LINQ_STUDIO__.getDiagnosticState()")
            txt4b = page4b.locator("#chatLog").inner_text()
            assert d4b["filesCount"] == 4 and "app.js" not in d4b["fileNames"], d4b
            assert "対象外機能の制限に該当" in txt4b and "Stripe" in txt4b, txt4b
            ctx4b.close()
            print("PASS [FS-4]: Stage 2 zero false positives (.zebra-stripe/prose/README) & real Stripe code blocked")

            # ------------------------------------------------------------------
            # FS-5: Stage 1 profile existing_tools passes & constraints_memo H-1 blocked at 0 cost
            # ------------------------------------------------------------------
            api_get(f"{base_url}__test/reset?auth=ok&scenario=devmap_full&existing_tools=Stripe%2CSupabase")
            ctx5a = browser.new_context(viewport={"width": 1280, "height": 800})
            page5a = ctx5a.new_page()
            page5a.on("pageerror", lambda e: page_errors.append(f"FS-5a: {e}"))
            page5a.goto(f"{base_url}?mode=customer", wait_until="load")
            page5a.evaluate("() => window.__LINQ_STUDIO__.getReadyPromise()")
            kick_off_build(page5a)
            page5a.wait_for_function(
                "() => { const d = window.__LINQ_STUDIO__.getDiagnosticState(); return d.filesCount === 5 && d.reviewPassed && !d.isSending && !d.reviewRunning; }",
                timeout=20000,
            )
            ctx5a.close()

            api_get(
                f"{base_url}__test/reset?auth=ok&scenario=devmap_full&constraints_memo="
                + urllib.parse.quote("Stripe決済を必ず組み込む")
            )
            ctx5b = browser.new_context(viewport={"width": 1280, "height": 800})
            page5b = ctx5b.new_page()
            page5b.on("pageerror", lambda e: page_errors.append(f"FS-5b: {e}"))
            page5b.goto(f"{base_url}?mode=customer", wait_until="load")
            page5b.evaluate("() => window.__LINQ_STUDIO__.getReadyPromise()")
            page5b.fill("#chatInput", "シンプルな見積ツールを作りたいです")
            page5b.click(".send-btn")
            page5b.wait_for_function("() => !window.__LINQ_STUDIO__.getDiagnosticState().isSending", timeout=10000)
            page5b.wait_for_timeout(400)
            st5b = api_get(f"{base_url}__test/state")
            txt5b = page5b.locator("#chatLog").inner_text()
            assert st5b["upstreamCalls"] == 0, st5b
            assert float(st5b["qRow"]["used_jpy"]) == 0.0, st5b
            assert "LinQ のみでは完結しないため対応していません" in txt5b, txt5b
            ctx5b.close()
            print("PASS [FS-5]: Stage 1 existing_tools (Stripe/Supabase) passes & constraints_memo H-1 blocked at 0 cost")

            # ------------------------------------------------------------------
            # FS-6: Stage 1 block preserves requirements lock, exploration evidence, and saved files
            # ------------------------------------------------------------------
            api_get(f"{base_url}__test/reset?auth=ok&scenario=devmap_full")
            ctx6 = browser.new_context(viewport={"width": 1280, "height": 800})
            page6 = ctx6.new_page()
            page6.on("pageerror", lambda e: page_errors.append(f"FS-6: {e}"))
            page6.goto(f"{base_url}?mode=customer", wait_until="load")
            page6.evaluate("(v) => localStorage.setItem('linq_session_v2', v)", paused_snapshot_raw)
            page6.reload(wait_until="load")
            page6.evaluate("() => window.__LINQ_STUDIO__.getReadyPromise()")
            before6 = page6.evaluate("() => window.__LINQ_STUDIO__.getDiagnosticState()")
            assert before6["requirementsLocked"] is True and before6["explorationVerified"] is True and before6["filesCount"] == 4
            page6.fill("#chatInput", "Stripe決済で払えますか？")
            page6.click(".send-btn")
            page6.wait_for_function("() => !window.__LINQ_STUDIO__.getDiagnosticState().isSending", timeout=10000)
            page6.wait_for_timeout(400)
            after6 = page6.evaluate("() => window.__LINQ_STUDIO__.getDiagnosticState()")
            txt6 = page6.locator("#chatLog").inner_text()
            assert "LinQ のみでは完結しないため対応していません" in txt6, txt6
            assert after6["requirementsLocked"] is True, f"requirementsLocked wiped! {after6}"
            assert after6["explorationVerified"] is True, f"explorationVerified wiped! {after6}"
            assert after6["filesCount"] == 4, f"saved files wiped! {after6}"

            # ST-43 regression: Stage 1 block containing a change keyword ("追加") must NOT wipe lock/exploration/files
            page6.fill("#chatInput", "ここにStripeでクレジットカード決済機能を追加してください")
            page6.click(".send-btn")
            page6.wait_for_function("() => !window.__LINQ_STUDIO__.getDiagnosticState().isSending", timeout=10000)
            page6.wait_for_timeout(400)
            after6b = page6.evaluate("() => window.__LINQ_STUDIO__.getDiagnosticState()")
            assert after6b["requirementsLocked"] is True, f"ST-43 requirementsLocked wiped! {after6b}"
            assert after6b["explorationVerified"] is True, f"ST-43 explorationVerified wiped! {after6b}"
            assert after6b["filesCount"] == 4, f"ST-43 saved files wiped! {after6b}"
            ctx6.close()
            print("PASS [FS-6]: Stage 1 block (incl. '追加' keyword) preserves requirements lock, exploration evidence, and saved files")

            # ------------------------------------------------------------------
            # FS-7: Version mismatch notice (no auto-reload), 401 draft save/restore, 1x 503 AI_RATE_LIMITED retry
            # ------------------------------------------------------------------
            api_get(f"{base_url}__test/reset?auth=ok&scenario=devmap_full&app_version=2099-01-01.future&chat_401_once=1")
            ctx7 = browser.new_context(viewport={"width": 1280, "height": 800})
            page7 = ctx7.new_page()
            page7.on("pageerror", lambda e: page_errors.append(f"FS-7: {e}"))
            nav_count_7 = {"count": 0}
            page7.on("framenavigated", lambda frame: nav_count_7.__setitem__("count", nav_count_7["count"] + 1) if frame == page7.main_frame else None)
            page7.goto(f"{base_url}?mode=customer", wait_until="load")
            page7.evaluate("() => window.__LINQ_STUDIO__.getReadyPromise()")
            page7.wait_for_timeout(400)
            d7a = page7.evaluate("() => window.__LINQ_STUDIO__.getDiagnosticState()")
            assert d7a["versionMismatch"] is True, d7a
            assert page7.locator(".customer-reload-version-btn:not(:disabled)").count() == 1
            assert nav_count_7["count"] == 1, f"Unexpected auto-reload: nav_count={nav_count_7['count']}"

            draft_msg = "下書き保存テスト用の入力文"
            page7.fill("#chatInput", draft_msg)
            page7.click(".send-btn")
            page7.wait_for_function(
                "() => !window.__LINQ_STUDIO__.getDiagnosticState().isSending && document.querySelectorAll('.customer-relogin-btn:not(:disabled)').length === 1",
                timeout=10000,
            )
            saved_draft = page7.evaluate("() => sessionStorage.getItem('linq_pending_draft_v1')")
            assert saved_draft == draft_msg, f"Draft not saved: {saved_draft!r}"

            api_get(f"{base_url}__test/config?auth=ok&app_version=")
            page7.reload(wait_until="load")
            page7.evaluate("() => window.__LINQ_STUDIO__.getReadyPromise()")
            page7.wait_for_timeout(300)
            restored_draft_val = page7.input_value("#chatInput")
            assert restored_draft_val == draft_msg, f"Draft not restored: {restored_draft_val!r}"
            cleared_draft = page7.evaluate("() => sessionStorage.getItem('linq_pending_draft_v1')")
            assert cleared_draft is None, f"Draft key should be consumed: {cleared_draft!r}"
            ctx7.close()

            api_get(f"{base_url}__test/reset?auth=ok&scenario=devmap_full&chat_503_once=1")
            ctx7b = browser.new_context(viewport={"width": 1280, "height": 800})
            page7b = ctx7b.new_page()
            page7b.on("pageerror", lambda e: page_errors.append(f"FS-7b: {e}"))
            page7b.goto(f"{base_url}?mode=customer", wait_until="load")
            page7b.evaluate("(v) => localStorage.setItem('linq_session_v2', v)", paused_snapshot_raw)
            page7b.reload(wait_until="load")
            page7b.evaluate("() => window.__LINQ_STUDIO__.getReadyPromise()")
            page7b.wait_for_function("() => document.querySelectorAll('.resume-build-btn:not(:disabled)').length >= 1", timeout=10000)
            page7b.click(".resume-build-btn:not(:disabled)")
            page7b.wait_for_function(
                "() => { const d = window.__LINQ_STUDIO__.getDiagnosticState(); return d.filesCount === 5 && d.reviewPassed && !d.isSending && !d.reviewRunning; }",
                timeout=25000,
            )
            st7b = api_get(f"{base_url}__test/state")
            assert st7b["resCount"] == 0, st7b
            ctx7b.close()
            print("PASS [FS-7]: Version mismatch notice (no auto-reload), 401 draft save/restore, and 1x 503 AI_RATE_LIMITED auto-retry")

            browser.close()

        assert not page_errors, f"Uncaught page errors: {page_errors}"
        print("ALL 7 FULLSTACK INTEGRATION E2E TESTS PASSED (0 page errors).")
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()


if __name__ == "__main__":
    main()
