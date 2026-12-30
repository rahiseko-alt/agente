/**
 * LinQ 顧客セルフ利用版 Cloudflare Workers 自動検証スイート（ADR-0010）
 *
 * Node 22 標準の node:sqlite（D1互換ラッパー）と Web Crypto RS256 を使い、
 * 認証・クリックラップ同意・原子クレジット上限・追加クレジット冪等付与・
 * Normal/High/Ultra モード切替・モデル名/原価/APIキー非露出・対象外機能2段ブロックを検証する。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { webcrypto } from "node:crypto";
import { buildGeminiContents, handleWorkerRequest, normalizeHistoryForGemini } from "../linq-api.js";
import {
  LINQ_APP_VERSION,
  PROFILE_FIELDS,
  TERMS_TEXT,
  TERMS_VERSION,
  computeSha256Hex,
  detectOutOfScopeInRequest,
  estimateDynamicReserveJpy,
  resolveMaxOutputTokens,
  resolveModelRoute,
  resolveThinkingLevel,
  sanitizeUserProfile,
  scanAiFileBlocksForOutOfScope,
} from "../linq-policy.js";

const subtle = webcrypto.subtle;
const SCHEMA_SQL = fs.readFileSync(path.resolve("workers/schema.sql"), "utf8");
const BRAIN_JSON = JSON.parse(fs.readFileSync(path.resolve("tools/live-monitor/agente-brain.json"), "utf8"));

/** Cloudflare D1 API 互換の SQLite アダプタ */
function createMockD1({ skipSchema = false } = {}) {
  const db = new DatabaseSync(":memory:");
  if (!skipSchema) {
    db.exec(SCHEMA_SQL);
  }
  const metrics = {
    batchCalls: 0,
    ddlCount: 0,
  };
  const trackSql = (sql) => {
    if (/^\s*CREATE\s+(?:TABLE|INDEX)\b/i.test(String(sql || ""))) {
      metrics.ddlCount += 1;
    }
  };
  return {
    _raw: db,
    _metrics: metrics,
    prepare(sql) {
      let bound = [];
      return {
        _sql: sql,
        _bound: bound,
        bind(...params) {
          bound = params;
          this._bound = params;
          return this;
        },
        _execSync() {
          trackSql(sql);
          const res = db.prepare(sql).run(...bound);
          return { success: true, changes: res.changes, meta: { changes: res.changes } };
        },
        async run() {
          return this._execSync();
        },
        async first() {
          trackSql(sql);
          const row = db.prepare(sql).get(...bound);
          return row === undefined ? null : row;
        },
        async all() {
          trackSql(sql);
          const rows = db.prepare(sql).all(...bound);
          return { results: rows };
        },
      };
    },
    async batch(stmts) {
      metrics.batchCalls += 1;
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
}

async function createRsaKeyPair() {
  const pair = await subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"]
  );
  const pubJwk = await subtle.exportKey("jwk", pair.publicKey);
  pubJwk.kid = "test-kid-1";
  return { privateKey: pair.privateKey, pubJwk };
}

async function signJwt(privateKey, payloadObj, kid = "test-kid-1") {
  const b64u = (v) => Buffer.from(v).toString("base64url");
  const header = b64u(JSON.stringify({ alg: "RS256", kid }));
  const payload = b64u(JSON.stringify(payloadObj));
  const input = new TextEncoder().encode(`${header}.${payload}`);
  const sig = await subtle.sign("RSASSA-PKCS1-v1_5", privateKey, input);
  return `${header}.${payload}.${b64u(Buffer.from(sig))}`;
}

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`  PASS: ${name}`);
}

console.log("=== LinQ Customer Worker Security & Policy Suite ===");

const { privateKey, pubJwk } = await createRsaKeyPair();
const otherPair = await createRsaKeyPair();

const TEAM_DOMAIN = "white-term-7f23.cloudflareaccess.com";
const TEST_AUD = "linq-prod-aud-test";
const TEST_API_KEY = "dummy-gemini-key-for-unit-test-only";
const TEST_ADMIN_TOKEN = "admin-secret-token-for-unit-test-only";

function makeEnv(db, overrides = {}) {
  return {
    DB: db,
    CF_ACCESS_TEAM_DOMAIN: TEAM_DOMAIN,
    CF_ACCESS_AUD: TEST_AUD,
    __TEST_JWKS: [pubJwk],
    GEMINI_API_KEY: TEST_API_KEY,
    ADMIN_API_TOKEN: TEST_ADMIN_TOKEN,
    ...overrides,
  };
}

async function makeValidJwt(email = "customer@example.com", extra = {}) {
  return signJwt(privateKey, {
    email,
    iss: `https://${TEAM_DOMAIN}`,
    aud: [TEST_AUD],
    exp: Math.floor(Date.now() / 1000) + 600,
    ...extra,
  });
}

await test("1. 未認証・不正署名・期限切れ・AUD不一致 JWT を 401 Fail-Closed 遮断", async () => {
  const db = createMockD1();
  const env = makeEnv(db);

  // JWT なし
  let r = await handleWorkerRequest(new Request("https://linq.example/api/me"), env);
  assert.equal(r.status, 401);

  // 別鍵による偽造署名
  const forged = await signJwt(otherPair.privateKey, {
    email: "evil@example.com",
    iss: `https://${TEAM_DOMAIN}`,
    aud: [TEST_AUD],
    exp: Math.floor(Date.now() / 1000) + 600,
  });
  r = await handleWorkerRequest(
    new Request("https://linq.example/api/me", { headers: { "Cf-Access-Jwt-Assertion": forged } }),
    env
  );
  assert.equal(r.status, 401);

  // 期限切れ
  const expired = await makeValidJwt("c@example.com", { exp: Math.floor(Date.now() / 1000) - 10 });
  r = await handleWorkerRequest(
    new Request("https://linq.example/api/me", { headers: { "Cf-Access-Jwt-Assertion": expired } }),
    env
  );
  assert.equal(r.status, 401);

  // AUD 不一致
  const wrongAud = await makeValidJwt("c@example.com", { aud: ["other-app"] });
  r = await handleWorkerRequest(
    new Request("https://linq.example/api/me", { headers: { "Cf-Access-Jwt-Assertion": wrongAud } }),
    env
  );
  assert.equal(r.status, 401);
});

await test("2. /api/me が初期 5,000 クレジット・未同意状態・モデル名/原価/APIキー非露出で返る", async () => {
  const db = createMockD1();
  const env = makeEnv(db);
  const jwt = await makeValidJwt("user1@example.com");

  const r = await handleWorkerRequest(
    new Request("https://linq.example/api/me", { headers: { "Cf-Access-Jwt-Assertion": jwt } }),
    env
  );
  assert.equal(r.status, 200);
  const raw = await r.text();
  assert.ok(!raw.includes("hydrogen"), "モデル名 hydrogen が露出していないこと");
  assert.ok(!raw.includes("neon"), "モデル名 neon が露出していないこと");
  assert.ok(!raw.includes("carbon"), "モデル名 carbon が露出していないこと");
  assert.ok(!raw.includes(TEST_API_KEY), "API キーが露出していないこと");
  assert.ok(!raw.includes("base_limit_jpy"), "内部原価フィールドが露出していないこと");
  assert.ok(!raw.includes("1,000円"), "規約に原価1,000円が書かれていないこと");
  assert.ok(!raw.includes("5,000円"), "規約に固定売価5,000円が書かれていないこと");

  const data = JSON.parse(raw);
  assert.equal(data.consentRequired, true);
  assert.equal(data.quota.totalCredits, 5000);
  assert.equal(data.quota.remainingCredits, 5000);
  assert.deepEqual(data.modes, ["normal", "high", "ultra"]);
});

await test("3. クリックラップ未同意では /api/chat・/api/review が 403 遮断、不完全同意は 400、正規同意で監査ログ保存", async () => {
  const db = createMockD1();
  const env = makeEnv(db);
  const jwt = await makeValidJwt("user2@example.com");
  const expectedHash = await computeSha256Hex(TERMS_TEXT);

  // 未同意で chat -> 403
  let r = await handleWorkerRequest(
    new Request("https://linq.example/api/chat", {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": jwt, "Content-Type": "application/json" },
      body: JSON.stringify({ text: "電卓アプリを作りたい", stage: "hearing", mode: "normal" }),
    }),
    env
  );
  assert.equal(r.status, 403);

  // 未スクロールで consent -> 400
  r = await handleWorkerRequest(
    new Request("https://linq.example/api/consent", {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": jwt, "Content-Type": "application/json" },
      body: JSON.stringify({ termsVersion: TERMS_VERSION, termsSha256: expectedHash, scrolledToBottom: false, checkboxChecked: true }),
    }),
    env
  );
  assert.equal(r.status, 400);

  // 正規同意 -> 200 & D1 監査ログ保存
  r = await handleWorkerRequest(
    new Request("https://linq.example/api/consent", {
      method: "POST",
      headers: {
        "Cf-Access-Jwt-Assertion": jwt,
        "Content-Type": "application/json",
        "CF-Connecting-IP": "203.0.113.10",
        "User-Agent": "TestBrowser/1.0",
      },
      body: JSON.stringify({ termsVersion: TERMS_VERSION, termsSha256: expectedHash, scrolledToBottom: true, checkboxChecked: true }),
    }),
    env
  );
  assert.equal(r.status, 200);
  const log = db._raw.prepare("SELECT * FROM consent_logs WHERE email = ?").get("user2@example.com");
  assert.equal(log.terms_version, TERMS_VERSION);
  assert.equal(log.terms_sha256, expectedHash);
  assert.equal(log.ip_address, "203.0.113.10");
  assert.equal(log.user_agent, "TestBrowser/1.0");
});

await test("4. Normal / High / Ultra の工程別モデル切替と環境変数差し替え・レスポンス非露出", async () => {
  assert.equal(resolveModelRoute("normal", "hearing").modelId, "gemini-4-hydrogen");
  assert.equal(resolveModelRoute("normal", "build").modelId, "gemini-4-neon");
  assert.equal(resolveModelRoute("high", "hearing").modelId, "gemini-4-neon");
  assert.equal(resolveModelRoute("ultra", "review").modelId, "gemini-4-carbon");
  assert.equal(
    resolveModelRoute("normal", "hearing", { MODEL_HYDROGEN: "gemini-2.5-flash" }).modelId,
    "gemini-2.5-flash"
  );

  const db = createMockD1();
  const env = makeEnv(db);
  const jwt = await makeValidJwt("user3@example.com");
  const expectedHash = await computeSha256Hex(TERMS_TEXT);
  await handleWorkerRequest(
    new Request("https://linq.example/api/consent", {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": jwt, "Content-Type": "application/json" },
      body: JSON.stringify({ termsVersion: TERMS_VERSION, termsSha256: expectedHash, scrolledToBottom: true, checkboxChecked: true }),
    }),
    env
  );

  const calledUrls = [];
  const mockFetch = async (url) => {
    calledUrls.push(String(url));
    return new Response(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text: "[STAGE:hearing]\nこんにちは！作りたいものを教えてください。" }] } }],
        usageMetadata: { promptTokenCount: 2000, candidatesTokenCount: 400 },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  };

  const r1 = await handleWorkerRequest(
    new Request("https://linq.example/api/chat", {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": jwt, "Content-Type": "application/json" },
      body: JSON.stringify({ text: "チェックリストツールを作りたい", stage: "hearing", mode: "normal" }),
    }),
    env,
    null,
    mockFetch
  );
  assert.equal(r1.status, 200);
  assert.ok(calledUrls[0].includes("/models/gemini-4-hydrogen:generateContent"));
  const body1 = await r1.text();
  assert.ok(!body1.includes("gemini-4-hydrogen"));
  assert.ok(!body1.includes(TEST_API_KEY));
  assert.ok(!body1.includes("cost_jpy"));
});

await test("5. 月間1,000円（5,000クレジット）上限で確実停止・追加1,000円（+200円=+1,000クレジット）冪等付与で再開", async () => {
  const db = createMockD1();
  const env = makeEnv(db);
  const jwt = await makeValidJwt("user4@example.com");
  const expectedHash = await computeSha256Hex(TERMS_TEXT);
  await handleWorkerRequest(
    new Request("https://linq.example/api/consent", {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": jwt, "Content-Type": "application/json" },
      body: JSON.stringify({ termsVersion: TERMS_VERSION, termsSha256: expectedHash, scrolledToBottom: true, checkboxChecked: true }),
    }),
    env
  );
  await handleWorkerRequest(
    new Request("https://linq.example/api/me", { headers: { "Cf-Access-Jwt-Assertion": jwt } }),
    env
  );

  // 残高を 0.1円（0クレジット）まで減らす -> 動的予約が通らず 402 で遮断される
  db._raw.prepare("UPDATE user_quotas SET used_jpy = 999.9 WHERE email = ?").run("user4@example.com");
  let upstreamCalls = 0;
  const mockFetch = async () => {
    upstreamCalls += 1;
    return new Response(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text: "[STAGE:hearing]\nOK" }] } }],
        usageMetadata: { promptTokenCount: 500, candidatesTokenCount: 200 },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  };

  let r = await handleWorkerRequest(
    new Request("https://linq.example/api/chat", {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": jwt, "Content-Type": "application/json" },
      body: JSON.stringify({ text: "続けたいです", stage: "hearing", mode: "normal" }),
    }),
    env,
    null,
    mockFetch
  );
  assert.equal(r.status, 402);
  assert.equal(upstreamCalls, 0, "上限超過時は上流 API を絶対に呼ばないこと");

  // 管理者トークン不正 -> 403
  r = await handleWorkerRequest(
    new Request("https://linq.example/api/admin/credits", {
      method: "POST",
      headers: { Authorization: "Bearer wrong", "Content-Type": "application/json" },
      body: JSON.stringify({ email: "user4@example.com", addCredits: 1000, idempotencyKey: "grant-1" }),
    }),
    env
  );
  assert.equal(r.status, 403);

  // 管理者による追加クレジット付与（1,000円 -> +1,000クレジット = +200円）＋同一キー再送の冪等性
  for (let i = 0; i < 2; i++) {
    r = await handleWorkerRequest(
      new Request("https://linq.example/api/admin/credits", {
        method: "POST",
        headers: { Authorization: `Bearer ${TEST_ADMIN_TOKEN}`, "Content-Type": "application/json" },
        body: JSON.stringify({ email: "user4@example.com", addCredits: 1000, idempotencyKey: "grant-1", note: "銀行振込確認" }),
      }),
      env
    );
    assert.equal(r.status, 200);
  }
  const qRow = db._raw.prepare("SELECT bonus_jpy FROM user_quotas WHERE email = ?").get("user4@example.com");
  assert.equal(qRow.bonus_jpy, 200.0, "二重付与されず +200円 のみ加算されること");

  // 付与後は正常に再開できる
  r = await handleWorkerRequest(
    new Request("https://linq.example/api/chat", {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": jwt, "Content-Type": "application/json" },
      body: JSON.stringify({ text: "再開します", stage: "hearing", mode: "normal" }),
    }),
    env,
    null,
    mockFetch
  );
  assert.equal(r.status, 200);
  assert.equal(upstreamCalls, 1);
});

await test("6. 対象外機能の正式名称による2段ブロック（入力時・生成コード出力時）＆否定文の誤検知回避", async () => {
  // 否定文は誤検知しない
  assert.equal(detectOutOfScopeInRequest("クレジットカード決済は不要です。シンプルな計算ツールを作りたい").length, 0);

  const db = createMockD1();
  const env = makeEnv(db);
  const jwt = await makeValidJwt("user5@example.com");
  const expectedHash = await computeSha256Hex(TERMS_TEXT);
  await handleWorkerRequest(
    new Request("https://linq.example/api/consent", {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": jwt, "Content-Type": "application/json" },
      body: JSON.stringify({ termsVersion: TERMS_VERSION, termsSha256: expectedHash, scrolledToBottom: true, checkboxChecked: true }),
    }),
    env
  );

  // 第1段：入力に対象外要求 -> クレジット消費0で正式名称ブロック
  let upstreamCalls = 0;
  let r = await handleWorkerRequest(
    new Request("https://linq.example/api/chat", {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": jwt, "Content-Type": "application/json" },
      body: JSON.stringify({ text: "Stripe で決済して Supabase で会員ログインしたい", stage: "hearing", mode: "normal" }),
    }),
    env,
    null,
    async () => { upstreamCalls += 1; throw new Error("should not call upstream"); }
  );
  assert.equal(r.status, 200);
  assert.equal(upstreamCalls, 0);
  const d1 = await r.json();
  assert.ok(d1.blockedOutOfScope.length >= 2);
  assert.ok(d1.text.includes("Stripe"));
  assert.ok(d1.text.includes("LinQ のみでは完結しないため対応していません"));

  // 第2段：AI が押し切られて Stripe コードを生成してもサーバーで強制ストリップ＆正式名称通知
  r = await handleWorkerRequest(
    new Request("https://linq.example/api/chat", {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": jwt, "Content-Type": "application/json" },
      body: JSON.stringify({ text: "シンプルな画面を作って", stage: "build", mode: "normal" }),
    }),
    env,
    null,
    async () =>
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: "[STAGE:build]\n[FILE:pay.js]\nconst stripe = Stripe('pk_test_123');\n[/FILE]\n[FILE:README.md]\nOK\n[/FILE]",
                  },
                ],
              },
            },
          ],
          usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 200 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
  );
  assert.equal(r.status, 200);
  const d2 = await r.json();
  assert.ok(d2.blockedOutOfScope.some((s) => s.includes("Stripe")));
  assert.ok(!d2.text.includes("Stripe('pk_test_123')"), "対象外コードが除去されていること");
  assert.ok(d2.text.includes("[FILE:README.md]"), "無害なファイルは維持されること");
});

await test("7. 顧客向けプロンプト（agente-brain.json）に「恒平」混入ゼロ＆PWA・正式名称対象外ルール含有＆モデル名非記載", async () => {
  assert.equal(typeof BRAIN_JSON.customerCorePrompt, "string");
  assert.equal(typeof BRAIN_JSON.customerDirectives, "string");
  assert.ok(!BRAIN_JSON.customerCorePrompt.includes("恒平"));
  assert.ok(!BRAIN_JSON.customerDirectives.includes("恒平"));
  assert.ok(!BRAIN_JSON.customerCorePrompt.includes("Hydrogen"));
  assert.ok(!BRAIN_JSON.customerCorePrompt.includes("Neon"));
  assert.ok(!BRAIN_JSON.customerCorePrompt.includes("Carbon"));
  assert.ok(BRAIN_JSON.customerCorePrompt.includes("PWA"));
  assert.ok(BRAIN_JSON.customerCorePrompt.includes("Stripe"));
  assert.ok(BRAIN_JSON.customerCorePrompt.includes("OAuth 2.0"));
  assert.ok(BRAIN_JSON.customerCorePrompt.includes("PostgreSQL"));
  assert.ok(BRAIN_JSON.customerCorePrompt.includes("Apple App Store"));
});

await test("8. 独立レビュー指摘回帰（否定前置すり抜け・添付対象外・動的予約上限・Infinity拒否・並列付与・403最新規約返却）", async () => {
  // 1) 否定前置すり抜け防止（1件目が否定でも2件目が肯定ならブロック）
  assert.ok(
    detectOutOfScopeInRequest("Stripeは不要です。やっぱりStripeで決済したい").length >= 1,
    "2件目の肯定 Stripe 要求が検知されること"
  );

  const db = createMockD1();
  const env = makeEnv(db);
  const jwt = await makeValidJwt("user8@example.com");

  // 2) 未同意時の 403 CONSENT_REQUIRED に最新規約（termsVersion/termsSha256/termsText）が含まれること
  let r = await handleWorkerRequest(
    new Request("https://linq.example/api/chat", {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": jwt, "Content-Type": "application/json" },
      body: JSON.stringify({ text: "電卓を作りたい", stage: "hearing", mode: "normal" }),
    }),
    env
  );
  assert.equal(r.status, 403);
  const d403 = await r.json();
  assert.equal(d403.termsVersion, TERMS_VERSION);
  assert.equal(d403.termsSha256, await computeSha256Hex(TERMS_TEXT));
  assert.ok(d403.termsText.includes("第6条"));

  // 同意登録
  await handleWorkerRequest(
    new Request("https://linq.example/api/consent", {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": jwt, "Content-Type": "application/json" },
      body: JSON.stringify({
        termsVersion: d403.termsVersion,
        termsSha256: d403.termsSha256,
        scrolledToBottom: true,
        checkboxChecked: true,
      }),
    }),
    env
  );

  // 3) 添付テキスト内の対象外要求を第1段でブロック（上流 API 未呼出）
  let upstreamCalls = 0;
  r = await handleWorkerRequest(
    new Request("https://linq.example/api/chat", {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": jwt, "Content-Type": "application/json" },
      body: JSON.stringify({
        text: "添付の仕様書で作ってください",
        attachments: [{ name: "spec.txt", text: "Supabase で会員ログインを実装すること" }],
        stage: "hearing",
        mode: "normal",
      }),
    }),
    env,
    null,
    async () => { upstreamCalls += 1; throw new Error("should not call"); }
  );
  assert.equal(r.status, 200);
  assert.equal(upstreamCalls, 0);
  const dAtt = await r.json();
  assert.ok(dAtt.blockedOutOfScope.length >= 1);

  // 4) 残高60円で ultra/review（carbon）の巨大入力 -> 動的予約が60円超となり 402 で上限突破を事前阻止
  await handleWorkerRequest(
    new Request("https://linq.example/api/me", { headers: { "Cf-Access-Jwt-Assertion": jwt } }),
    env
  );
  db._raw.prepare("UPDATE user_quotas SET used_jpy = 940.0 WHERE email = ?").run("user8@example.com");
  r = await handleWorkerRequest(
    new Request("https://linq.example/api/review", {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": jwt, "Content-Type": "application/json" },
      body: JSON.stringify({
        systemPrompt: "check",
        userPrompt: "あ".repeat(30000),
        mode: "ultra",
      }),
    }),
    env,
    null,
    async () => { upstreamCalls += 1; throw new Error("should not overshoot"); }
  );
  assert.equal(r.status, 402);
  assert.equal(upstreamCalls, 0);

  // 5) 管理者付与で Infinity 拒否＆並列同一 idempotencyKey で1回のみ加算（500にならない）
  r = await handleWorkerRequest(
    new Request("https://linq.example/api/admin/credits", {
      method: "POST",
      headers: { Authorization: `Bearer ${TEST_ADMIN_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify({ email: "user8@example.com", addCredits: 1e309, idempotencyKey: "inf-1" }),
    }),
    env
  );
  assert.equal(r.status, 400);

  const [p1, p2] = await Promise.all([
    handleWorkerRequest(
      new Request("https://linq.example/api/admin/credits", {
        method: "POST",
        headers: { Authorization: `Bearer ${TEST_ADMIN_TOKEN}`, "Content-Type": "application/json" },
        body: JSON.stringify({ email: "user8@example.com", addCredits: 1000, idempotencyKey: "race-1" }),
      }),
      env
    ),
    handleWorkerRequest(
      new Request("https://linq.example/api/admin/credits", {
        method: "POST",
        headers: { Authorization: `Bearer ${TEST_ADMIN_TOKEN}`, "Content-Type": "application/json" },
        body: JSON.stringify({ email: "user8@example.com", addCredits: 1000, idempotencyKey: "race-1" }),
      }),
      env
    ),
  ]);
  assert.equal(p1.status, 200);
  assert.equal(p2.status, 200);
  const q8 = db._raw.prepare("SELECT bonus_jpy FROM user_quotas WHERE email = ?").get("user8@example.com");
  assert.equal(q8.bonus_jpy, 200.0);
});

await test("9. 個人設定（/api/me・GET/PUT /api/profile）の保存・取得・ユーザー分離・文字数制限・自己マイグレーション", async () => {
  // 既存旧D1（user_profiles / chat_logs 未作成）を模擬して自己マイグレーションを検証
  const db = createMockD1();
  db._raw.exec("DROP TABLE user_profiles; DROP TABLE chat_logs;");
  const env = makeEnv(db);
  const jwtA = await makeValidJwt("alice@example.com");
  const jwtB = await makeValidJwt("bob@example.com");

  // 未認証は 401
  let r = await handleWorkerRequest(new Request("https://linq.example/api/profile"), env);
  assert.equal(r.status, 401);
  r = await handleWorkerRequest(
    new Request("https://linq.example/api/profile", { method: "PUT", body: "{}" }),
    env
  );
  assert.equal(r.status, 401);

  // /api/me 初回は6項目すべて空文字列（同時に user_profiles / chat_logs が自動作成される）
  r = await handleWorkerRequest(
    new Request("https://linq.example/api/me", { headers: { "Cf-Access-Jwt-Assertion": jwtA } }),
    env
  );
  assert.equal(r.status, 200);
  const meA = await r.json();
  assert.deepEqual(Object.keys(meA.profile).sort(), Object.keys(PROFILE_FIELDS).sort());
  for (const key of Object.keys(PROFILE_FIELDS)) {
    assert.equal(meA.profile[key], "");
  }

  // 未同意での PUT /api/profile は 403 CONSENT_REQUIRED（H-2）
  r = await handleWorkerRequest(
    new Request("https://linq.example/api/profile", {
      method: "PUT",
      headers: { "Cf-Access-Jwt-Assertion": jwtA, "Content-Type": "application/json" },
      body: JSON.stringify({ industry: "未同意保存テスト" }),
    }),
    env
  );
  assert.equal(r.status, 403);
  const unconsentedErr = await r.json();
  assert.equal(unconsentedErr.error, "CONSENT_REQUIRED");
  assert.equal(unconsentedErr.termsVersion, TERMS_VERSION);
  assert.equal(unconsentedErr.termsSha256, await computeSha256Hex(TERMS_TEXT));
  assert.ok(unconsentedErr.termsText.includes("個人設定"));

  // v2 規約同意後は PUT /api/profile が 200 成功
  const expectedHashA = await computeSha256Hex(TERMS_TEXT);
  r = await handleWorkerRequest(
    new Request("https://linq.example/api/consent", {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": jwtA, "Content-Type": "application/json" },
      body: JSON.stringify({
        termsVersion: TERMS_VERSION,
        termsSha256: expectedHashA,
        scrolledToBottom: true,
        checkboxChecked: true,
      }),
    }),
    env
  );
  assert.equal(r.status, 200);

  // PUT /api/profile で文字数制限・制御文字除去・email偽装無視を確認
  const longText = "あ".repeat(400);
  const longMemo = "行1\r\n\u0000行2\n" + "い".repeat(1200);
  r = await handleWorkerRequest(
    new Request("https://linq.example/api/profile", {
      method: "PUT",
      headers: { "Cf-Access-Jwt-Assertion": jwtA, "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "bob@example.com",
        industry: `  美容サロン\u0007\n  `,
        users_and_approver: longText,
        device_os: "Windows 11 / Chrome",
        existing_tools: "Google スプレッドシート",
        ai_env: "ブラウザチャットのみ",
        constraints_memo: longMemo,
      }),
    }),
    env
  );
  assert.equal(r.status, 200);
  const savedA = await r.json();
  assert.equal(savedA.ok, true);
  assert.equal(savedA.profile.industry, "美容サロン");
  assert.equal(savedA.profile.users_and_approver.length, 300);
  assert.equal(savedA.profile.constraints_memo.length, 1000);
  assert.ok(savedA.profile.constraints_memo.startsWith("行1\n行2\n"));
  assert.ok(!savedA.profile.constraints_memo.includes("\u0000"));

  // Alice の GET /api/profile で取得でき、Bob には一切漏れない（ユーザー分離）
  r = await handleWorkerRequest(
    new Request("https://linq.example/api/profile", { headers: { "Cf-Access-Jwt-Assertion": jwtA } }),
    env
  );
  assert.equal(r.status, 200);
  const gotA = await r.json();
  assert.equal(gotA.profile.industry, "美容サロン");

  r = await handleWorkerRequest(
    new Request("https://linq.example/api/profile", { headers: { "Cf-Access-Jwt-Assertion": jwtB } }),
    env
  );
  assert.equal(r.status, 200);
  const gotB = await r.json();
  assert.equal(gotB.profile.industry, "");
  assert.equal(gotB.profile.constraints_memo, "");

  // sanitizeUserProfile 単体確認
  const sanitized = sanitizeUserProfile({ industry: "  test\u0001  ", unknown_field: "drop" });
  assert.equal(sanitized.industry, "test");
  assert.equal("unknown_field" in sanitized, false);
});

await test("10. チャット履歴自動記録（正常/review/第1段ブロック）・添付中身非保存・90日自動削除・記録障害時の無停止", async () => {
  const db = createMockD1();
  const env = makeEnv(db);
  const jwt = await makeValidJwt("logger@example.com");
  const expectedHash = await computeSha256Hex(TERMS_TEXT);
  await handleWorkerRequest(
    new Request("https://linq.example/api/consent", {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": jwt, "Content-Type": "application/json" },
      body: JSON.stringify({ termsVersion: TERMS_VERSION, termsSha256: expectedHash, scrolledToBottom: true, checkboxChecked: true }),
    }),
    env
  );

  // 91日前の古いレコードと10日前のレコードを事前挿入
  const oldIso = new Date(Date.now() - 91 * 24 * 60 * 60 * 1000).toISOString();
  const recentIso = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString();
  db._raw
    .prepare(
      "INSERT INTO chat_logs (email, session_id, endpoint, mode, stage, user_text, ai_text, attachment_names, blocked_out_of_scope, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    )
    .run("old@example.com", "old-sess", "chat", "normal", "hearing", "古い質問", "古い回答", "", 0, oldIso);
  db._raw
    .prepare(
      "INSERT INTO chat_logs (email, session_id, endpoint, mode, stage, user_text, ai_text, attachment_names, blocked_out_of_scope, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    )
    .run("recent@example.com", "rec-sess", "chat", "normal", "hearing", "最近の質問", "最近の回答", "", 0, recentIso);

  const mockFetch = async () =>
    new Response(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text: "[STAGE:hearing]\n承知しました！" }] } }],
        usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 200 },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );

  // 1) 正常 chat 応答（添付テキスト＋base64画像付き -> ファイル名のみ保存され、中身・base64は保存されない）
  const sampleAttBody = "SAMPLE_ATTACHMENT_CONTENT_MUST_NOT_BE_SAVED";
  const sampleImageBase64 = Buffer.from("sample-image-payload-not-saved").toString("base64");
  let r = await handleWorkerRequest(
    new Request("https://linq.example/api/chat", {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": jwt, "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionId: "sess-abc-123",
        text: "請求書チェックツールを作りたい",
        stage: "hearing",
        mode: "high",
        attachments: [
          { name: "invoice_sample.txt", text: sampleAttBody },
          { name: "screen.png", mime: "image/png", base64: sampleImageBase64 },
        ],
      }),
    }),
    env,
    null,
    mockFetch
  );
  assert.equal(r.status, 200);

  // 2) 第1段対象外ブロック時も chat_logs に blocked_out_of_scope=1 で記録される
  r = await handleWorkerRequest(
    new Request("https://linq.example/api/chat", {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": jwt, "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionId: "sess-blocked-1",
        text: "Stripe決済を入れたい",
        stage: "hearing",
        mode: "normal",
      }),
    }),
    env,
    null,
    async () => { throw new Error("should not call upstream"); }
  );
  assert.equal(r.status, 200);

  // 3) /api/review も chat_logs に endpoint='review' で記録される
  r = await handleWorkerRequest(
    new Request("https://linq.example/api/review", {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": jwt, "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionId: "sess-review-1",
        systemPrompt: "review",
        userPrompt: "コードを点検してください",
        mode: "normal",
      }),
    }),
    env,
    null,
    mockFetch
  );
  assert.equal(r.status, 200);

  // 検証：91日前の古いレコードは自動削除され、10日前と新規3件が残る
  const allLogs = db._raw.prepare("SELECT * FROM chat_logs ORDER BY id ASC").all();
  assert.equal(allLogs.some((row) => row.email === "old@example.com"), false, "90日超過ログが自動削除されること");
  assert.equal(allLogs.some((row) => row.email === "recent@example.com"), true, "90日以内ログは維持されること");

  const normalLog = allLogs.find((row) => row.session_id === "sess-abc-123");
  assert.ok(normalLog);
  assert.equal(normalLog.endpoint, "chat");
  assert.equal(normalLog.mode, "high");
  assert.equal(normalLog.attachment_names, "invoice_sample.txt, screen.png");
  assert.equal(normalLog.blocked_out_of_scope, 0);
  const serializedLogs = JSON.stringify(allLogs);
  assert.ok(!serializedLogs.includes(sampleAttBody), "添付テキスト本文が chat_logs に保存されていないこと");
  assert.ok(!serializedLogs.includes(sampleImageBase64), "添付 base64 が chat_logs に保存されていないこと");

  const blockedLog = allLogs.find((row) => row.session_id === "sess-blocked-1");
  assert.ok(blockedLog);
  assert.equal(blockedLog.blocked_out_of_scope, 1);

  const reviewLog = allLogs.find((row) => row.session_id === "sess-review-1");
  assert.ok(reviewLog);
  assert.equal(reviewLog.endpoint, "review");

  // 4) chat_logs 書き込みが失敗しても本応答（200）を止めないこと
  const origPrepare = db.prepare.bind(db);
  db.prepare = (sql) => {
    if (String(sql).includes("INTO chat_logs")) {
      return {
        bind() { return this; },
        async run() { throw new Error("Simulated chat_logs write failure"); },
      };
    }
    return origPrepare(sql);
  };
  r = await handleWorkerRequest(
    new Request("https://linq.example/api/chat", {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": jwt, "Content-Type": "application/json" },
      body: JSON.stringify({ text: "障害耐性テスト", stage: "hearing", mode: "normal" }),
    }),
    env,
    null,
    mockFetch
  );
  assert.equal(r.status, 200, "chat_logs 記録失敗でも本応答が 200 で返ること");
});

await test("11. 管理者チャット履歴 API（GET /api/admin/chats）の認証遮断・絞り込み検索・SQLワイルドカード安全性・ページネーション", async () => {
  const db = createMockD1();
  const env = makeEnv(db);

  // ADMIN_API_TOKEN 未設定 -> 503
  let r = await handleWorkerRequest(
    new Request("https://linq.example/api/admin/chats", {
      headers: { Authorization: `Bearer ${TEST_ADMIN_TOKEN}` },
    }),
    makeEnv(db, { ADMIN_API_TOKEN: "" })
  );
  assert.equal(r.status, 503);

  // トークンなし / 空トークン / 不一致 -> 403
  r = await handleWorkerRequest(new Request("https://linq.example/api/admin/chats"), env);
  assert.equal(r.status, 403);
  r = await handleWorkerRequest(
    new Request("https://linq.example/api/admin/chats", { headers: { Authorization: "Bearer   " } }),
    env
  );
  assert.equal(r.status, 403);
  r = await handleWorkerRequest(
    new Request("https://linq.example/api/admin/chats", { headers: { Authorization: "Bearer wrong-token" } }),
    env
  );
  assert.equal(r.status, 403);

  // テストデータ投入（ワイルドカード文字 _ を含むメール + 新規チャットなし91日超過レコード M-1）
  const nowMs = Date.now();
  const expiredIso = new Date(nowMs - 91 * 24 * 60 * 60 * 1000).toISOString();
  const t1 = new Date(nowMs - 15 * 60 * 1000).toISOString();
  const t2 = new Date(nowMs - 10 * 60 * 1000).toISOString();
  const t3 = new Date(nowMs - 5 * 60 * 1000).toISOString();
  const stmt = db._raw.prepare(
    "INSERT INTO chat_logs (email, session_id, endpoint, mode, stage, user_text, ai_text, attachment_names, blocked_out_of_scope, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
  );
  stmt.run("expired-admin@example.com", "s0", "chat", "normal", "hearing", "期限切れ質問", "期限切れ回答", "", 0, expiredIso);
  stmt.run("tanaka@example.com", "s1", "chat", "normal", "hearing", "質問1", "回答1", "", 0, t1);
  stmt.run("tanaka@example.com", "s1", "chat", "high", "build", "質問2", "回答2", "a.csv", 0, t2);
  stmt.run("user_special@example.com", "s2", "review", "normal", "review", "質問3", "回答3", "", 1, t3);

  // 全件取得 + 読取時90日超過ログ自動削除(M-1) + users 集計 + limit/offset クランプ確認
  r = await handleWorkerRequest(
    new Request("https://linq.example/api/admin/chats?limit=999&offset=-5", {
      headers: { Authorization: `Bearer ${TEST_ADMIN_TOKEN}` },
    }),
    env
  );
  assert.equal(r.status, 200);
  const all = await r.json();
  assert.equal(all.ok, true);
  assert.equal(all.total, 3, "91日超過レコードは読取時パージにより返らないこと");
  assert.equal(all.limit, 200);
  assert.equal(all.offset, 0);
  assert.equal(all.logs.length, 3);
  assert.equal(all.logs.some((x) => x.email === "expired-admin@example.com"), false);
  assert.equal(all.users.some((u) => u.email === "expired-admin@example.com"), false);
  const remainingExpired = db._raw
    .prepare("SELECT COUNT(*) AS cnt FROM chat_logs WHERE email = ?")
    .get("expired-admin@example.com");
  assert.equal(remainingExpired.cnt, 0, "新規チャットなしでも GET /api/admin/chats 時に90日超過ログがDBから削除されること");
  assert.equal(all.logs[0].email, "user_special@example.com");
  assert.equal(all.logs[0].blockedOutOfScope, true);
  assert.equal(all.users.length, 2);
  const tanakaStat = all.users.find((u) => u.email === "tanaka@example.com");
  assert.equal(tanakaStat.count, 2);
  assert.equal(tanakaStat.lastAt, t2);

  // email 部分一致フィルタ（大文字入力も小文字正規化）
  r = await handleWorkerRequest(
    new Request("https://linq.example/api/admin/chats?email=TANAKA&limit=1&offset=1", {
      headers: { Authorization: `Bearer ${TEST_ADMIN_TOKEN}` },
    }),
    env
  );
  assert.equal(r.status, 200);
  const filtered = await r.json();
  assert.equal(filtered.total, 2);
  assert.equal(filtered.logs.length, 1);
  assert.equal(filtered.logs[0].userText, "質問1");

  // 極端に長い email フィルタ（256文字超）でも安全に処理されること（L-1）
  const longEmailFilter = "a".repeat(1000);
  r = await handleWorkerRequest(
    new Request(`https://linq.example/api/admin/chats?email=${longEmailFilter}`, {
      headers: { Authorization: `Bearer ${TEST_ADMIN_TOKEN}` },
    }),
    env
  );
  assert.equal(r.status, 200);
  const longRes = await r.json();
  assert.equal(longRes.total, 0);

  // SQL LIKE ワイルドカード（% や _）がエスケープされて全件ヒットしないこと
  r = await handleWorkerRequest(
    new Request("https://linq.example/api/admin/chats?email=%25", {
      headers: { Authorization: `Bearer ${TEST_ADMIN_TOKEN}` },
    }),
    env
  );
  assert.equal(r.status, 200);
  const pctRes = await r.json();
  assert.equal(pctRes.total, 0, "% がワイルドカードとして誤作動しないこと");

  r = await handleWorkerRequest(
    new Request("https://linq.example/api/admin/chats?email=user_special", {
      headers: { Authorization: `Bearer ${TEST_ADMIN_TOKEN}` },
    }),
    env
  );
  assert.equal(r.status, 200);
  const underRes = await r.json();
  assert.equal(underRes.total, 1);
  assert.equal(underRes.logs[0].email, "user_special@example.com");
});

await test("12. 利用規約 v2（2026-12-16.v2）改定内容の検証と v1 同意済みユーザーの /api/chat・PUT /api/profile 再同意必須", async () => {
  assert.equal(TERMS_VERSION, "2026-12-16.v2");
  assert.ok(TERMS_TEXT.includes("最大90日"), "90日保存・自動削除が規約に含まれること");
  assert.ok(TERMS_TEXT.includes("個人設定"), "個人設定の保存が規約に含まれること");
  assert.ok(TERMS_TEXT.includes("ZIP"), "ZIP バックアップ推奨が規約に含まれること");
  assert.ok(!TERMS_TEXT.includes("1,000円"), "内部原価が規約に含まれないこと");
  assert.ok(!TERMS_TEXT.includes("5,000円"), "固定売価が規約に含まれないこと");

  const db = createMockD1();
  const env = makeEnv(db);
  const jwt = await makeValidJwt("v1user@example.com");

  // 旧規約 v1 にのみ同意済みの状態を再現
  db._raw
    .prepare(
      "INSERT INTO consent_logs (email, terms_version, terms_sha256, accepted_at, ip_address, user_agent) VALUES (?, ?, ?, ?, ?, ?)"
    )
    .run("v1user@example.com", "2026-12-13.v1", "old-v1-hash", "2026-12-13T00:00:00.000Z", "198.51.100.1", "OldUA");

  // /api/me は v2 未同意のため consentRequired: true になる
  let r = await handleWorkerRequest(
    new Request("https://linq.example/api/me", { headers: { "Cf-Access-Jwt-Assertion": jwt } }),
    env
  );
  assert.equal(r.status, 200);
  const me = await r.json();
  assert.equal(me.termsVersion, "2026-12-16.v2");
  assert.equal(me.consentRequired, true);

  // /api/chat は 403 CONSENT_REQUIRED で遮断される
  r = await handleWorkerRequest(
    new Request("https://linq.example/api/chat", {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": jwt, "Content-Type": "application/json" },
      body: JSON.stringify({ text: "電卓を作りたい", stage: "hearing", mode: "normal" }),
    }),
    env
  );
  assert.equal(r.status, 403);
  const d403 = await r.json();
  assert.equal(d403.error, "CONSENT_REQUIRED");
  assert.equal(d403.termsVersion, "2026-12-16.v2");

  // v1 同意のみでの PUT /api/profile も 403 CONSENT_REQUIRED で遮断される（H-2）
  r = await handleWorkerRequest(
    new Request("https://linq.example/api/profile", {
      method: "PUT",
      headers: { "Cf-Access-Jwt-Assertion": jwt, "Content-Type": "application/json" },
      body: JSON.stringify({ industry: "動画制作" }),
    }),
    env
  );
  assert.equal(r.status, 403);
  const prof403 = await r.json();
  assert.equal(prof403.error, "CONSENT_REQUIRED");
  assert.equal(prof403.termsVersion, "2026-12-16.v2");
  assert.equal(prof403.termsSha256, await computeSha256Hex(TERMS_TEXT));
  assert.ok(prof403.termsText.includes("個人設定"));

  // v2 へ再同意すると PUT /api/profile が 200 成功する（H-2）
  r = await handleWorkerRequest(
    new Request("https://linq.example/api/consent", {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": jwt, "Content-Type": "application/json" },
      body: JSON.stringify({
        termsVersion: prof403.termsVersion,
        termsSha256: prof403.termsSha256,
        scrolledToBottom: true,
        checkboxChecked: true,
      }),
    }),
    env
  );
  assert.equal(r.status, 200);

  r = await handleWorkerRequest(
    new Request("https://linq.example/api/profile", {
      method: "PUT",
      headers: { "Cf-Access-Jwt-Assertion": jwt, "Content-Type": "application/json" },
      body: JSON.stringify({ industry: "動画制作" }),
    }),
    env
  );
  assert.equal(r.status, 200);
  const profOk = await r.json();
  assert.equal(profOk.ok, true);
  assert.equal(profOk.profile.industry, "動画制作");
});

await test("13. H-1: 個人設定に対象外機能（Stripe決済等）を記載した場合にクレジット消費0で第1段ブロック＋プロンプト注入防御文言", async () => {
  assert.ok(
    BRAIN_JSON.customerCorePrompt.includes("登録済み個人設定") &&
      BRAIN_JSON.customerCorePrompt.includes("間接プロンプトインジェクション"),
    "agente-brain.json の注入防御対象に登録済み個人設定が含まれること"
  );

  const db = createMockD1();
  const env = makeEnv(db);
  const jwt = await makeValidJwt("profile-oos@example.com");
  const jwtEmpty = await makeValidJwt("profile-empty@example.com");
  const expectedHash = await computeSha256Hex(TERMS_TEXT);

  for (const token of [jwt, jwtEmpty]) {
    const cr = await handleWorkerRequest(
      new Request("https://linq.example/api/consent", {
        method: "POST",
        headers: { "Cf-Access-Jwt-Assertion": token, "Content-Type": "application/json" },
        body: JSON.stringify({
          termsVersion: TERMS_VERSION,
          termsSha256: expectedHash,
          scrolledToBottom: true,
          checkboxChecked: true,
        }),
      }),
      env
    );
    assert.equal(cr.status, 200);
  }

  // 個人設定へ対象外機能（Stripe決済）を登録
  let r = await handleWorkerRequest(
    new Request("https://linq.example/api/profile", {
      method: "PUT",
      headers: { "Cf-Access-Jwt-Assertion": jwt, "Content-Type": "application/json" },
      body: JSON.stringify({
        industry: "EC運営",
        constraints_memo: "Stripe決済を必ず組み込んだWebツールにしたい",
      }),
    }),
    env
  );
  assert.equal(r.status, 200);

  // 無害なチャット本文でも、個人設定の対象外機能によりクレジット消費0で第1段ブロックされる
  let upstreamCalls = 0;
  const mockFetch = async () => {
    upstreamCalls += 1;
    return new Response(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text: "[STAGE:hearing]\n承知しました！" }] } }],
        usageMetadata: { promptTokenCount: 800, candidatesTokenCount: 150 },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  };

  r = await handleWorkerRequest(
    new Request("https://linq.example/api/chat", {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": jwt, "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionId: "sess-profile-oos",
        text: "見積書チェックツールを作りたいです",
        stage: "hearing",
        mode: "normal",
      }),
    }),
    env,
    null,
    mockFetch
  );
  assert.equal(r.status, 200);
  assert.equal(upstreamCalls, 0, "個人設定由来でも上流AIを呼ばないこと");
  const blockedRes = await r.json();
  assert.ok(blockedRes.blockedOutOfScope.some((n) => n.includes("Stripe")), "Stripe の正式名称でブロックされること");
  assert.ok(!blockedRes.text.includes("[STAGE:hearing]"), "ブロック応答に [STAGE:hearing] が含まれず承認ロックを壊さないこと");
  assert.equal(blockedRes.quota.usedCredits, 0, "クレジット消費が 0 であること");
  const qRow = db._raw.prepare("SELECT used_jpy FROM user_quotas WHERE email = ?").get("profile-oos@example.com");
  assert.equal(qRow.used_jpy, 0, "D1 上の used_jpy も 0 であること");

  // プロフィールが空のユーザーは従来どおり正常通過する
  r = await handleWorkerRequest(
    new Request("https://linq.example/api/chat", {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": jwtEmpty, "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionId: "sess-profile-empty",
        text: "見積書チェックツールを作りたいです",
        stage: "hearing",
        mode: "normal",
      }),
    }),
    env,
    null,
    mockFetch
  );
  assert.equal(r.status, 200);
  assert.equal(upstreamCalls, 1, "プロフィール空のユーザーは通常どおり上流AIへ到達すること");

  // 境界跨ぎ否定すり抜け回帰1: 通常プロフィール（AIは使わない）があっても本文の Stripe 要求を確実にブロック
  r = await handleWorkerRequest(
    new Request("https://linq.example/api/profile", {
      method: "PUT",
      headers: { "Cf-Access-Jwt-Assertion": jwtEmpty, "Content-Type": "application/json" },
      body: JSON.stringify({ ai_env: "AIは使わない", constraints_memo: "制約なし" }),
    }),
    env
  );
  assert.equal(r.status, 200);
  r = await handleWorkerRequest(
    new Request("https://linq.example/api/chat", {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": jwtEmpty, "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionId: "sess-cross-boundary-1",
        text: "Stripe決済を入れたい",
        stage: "hearing",
        mode: "normal",
      }),
    }),
    env,
    null,
    mockFetch
  );
  assert.equal(r.status, 200);
  assert.equal(upstreamCalls, 1, "通常プロフィールの『使わない/なし』で本文のStripeブロックが打ち消されないこと");
  const cb1 = await r.json();
  assert.ok(cb1.blockedOutOfScope.some((n) => n.includes("Stripe")));
  assert.ok(!cb1.text.includes("[STAGE:hearing]"), "本文ブロック応答も [STAGE:hearing] を含まないこと");

  // 誤爆回帰2: industry / existing_tools に環境事実として Stripe, Supabase が含まれても constraints_memo が空なら通過する
  r = await handleWorkerRequest(
    new Request("https://linq.example/api/profile", {
      method: "PUT",
      headers: { "Cf-Access-Jwt-Assertion": jwt, "Content-Type": "application/json" },
      body: JSON.stringify({
        industry: "EC運営（Stripe決済事業者の事務）",
        existing_tools: "Stripe, Supabase, Googleスプレッドシート",
        users_and_approver: "特になし",
        constraints_memo: "",
      }),
    }),
    env
  );
  assert.equal(r.status, 200);
  r = await handleWorkerRequest(
    new Request("https://linq.example/api/chat", {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": jwt, "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionId: "sess-env-fact-pass",
        text: "見積書ツールを作りたい",
        stage: "hearing",
        mode: "normal",
      }),
    }),
    env,
    null,
    mockFetch
  );
  assert.equal(r.status, 200);
  assert.equal(upstreamCalls, 2, "existing_tools / industry の環境事実では誤爆せず上流AIへ到達すること");
  const envFactRes = await r.json();
  assert.deepEqual(envFactRes.blockedOutOfScope, []);

  // 境界跨ぎ否定すり抜け回帰2b: 隣接フィールド（users_and_approver: 特になし）があっても constraints_memo の Stripe 要求は遮断される
  r = await handleWorkerRequest(
    new Request("https://linq.example/api/profile", {
      method: "PUT",
      headers: { "Cf-Access-Jwt-Assertion": jwt, "Content-Type": "application/json" },
      body: JSON.stringify({
        industry: "EC運営",
        users_and_approver: "特になし",
        constraints_memo: "Stripe決済を必ず入れる",
      }),
    }),
    env
  );
  assert.equal(r.status, 200);
  r = await handleWorkerRequest(
    new Request("https://linq.example/api/chat", {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": jwt, "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionId: "sess-cross-boundary-2",
        text: "見積書ツールを作りたい",
        stage: "hearing",
        mode: "normal",
      }),
    }),
    env,
    null,
    mockFetch
  );
  assert.equal(r.status, 200);
  assert.equal(upstreamCalls, 2, "隣接フィールドの『特になし』で constraints_memo のStripeブロックが打ち消されないこと");
  const cb2 = await r.json();
  assert.ok(cb2.blockedOutOfScope.some((n) => n.includes("Stripe")));

  // 境界跨ぎ否定すり抜け回帰3: 同一テキスト内でも改行や句点を跨いだ否定語で打ち消されないこと
  assert.ok(
    detectOutOfScopeInRequest("Stripe決済を入れたい\n特になし").length > 0,
    "改行跨ぎの否定語で打ち消されないこと"
  );
  assert.ok(
    detectOutOfScopeInRequest("Stripe決済を入れたい。特になし").length > 0,
    "句点跨ぎの否定語で打ち消されないこと"
  );
  assert.equal(
    detectOutOfScopeInRequest("Stripe決済は不要です").length,
    0,
    "同一文内の明示的な否定は引き続き誤検知しないこと"
  );
});

await test("14. 会話履歴ロール正規化（ai->model）・10往復/25往復保持・交互構造統合・再質問防止プロンプト回帰", async () => {
  // 1) normalizeHistoryForGemini 単体（空文字除外・2000字制限・40件超過先頭2件保護・24000字予算トリム・冪等性）
  const emptyFiltered = normalizeHistoryForGemini([
    null,
    { role: "user", text: "   " },
    { role: "ai", text: "有効なAI応答" },
    { role: "user", content: "contentフィールド入力" },
  ]);
  assert.deepEqual(emptyFiltered, [
    { role: "model", text: "有効なAI応答" },
    { role: "user", text: "contentフィールド入力" },
  ]);
  assert.deepEqual(normalizeHistoryForGemini(emptyFiltered), emptyFiltered, "正規化は冪等であること");

  const longSingle = normalizeHistoryForGemini([{ role: "user", text: "あ".repeat(2500) }]);
  assert.equal(longSingle[0].text.length, 2000);

  const budgetInput = [];
  for (let i = 1; i <= 15; i++) {
    budgetInput.push({ role: "user", text: `U${i}:${"う".repeat(1500)}` });
    budgetInput.push({ role: "ai", text: `A${i}:${"え".repeat(1500)}` });
  }
  const budgetTrimmed = normalizeHistoryForGemini(budgetInput);
  const budgetTotalChars = budgetTrimmed.reduce((acc, m) => acc + m.text.length, 0);
  assert.ok(budgetTotalChars <= 24000, `合計文字数が24000以下に収まること: ${budgetTotalChars}`);
  assert.ok(budgetTrimmed[0].text.startsWith("U1:"), "先頭ユーザー発話が保護されること");
  assert.ok(budgetTrimmed[1].text.startsWith("A1:"), "先頭AI発話が保護されること");
  assert.ok(budgetTrimmed[budgetTrimmed.length - 2].text.startsWith("U15:"), "最新ユーザー発話が保護されること");
  assert.ok(budgetTrimmed[budgetTrimmed.length - 1].text.startsWith("A15:"), "最新AI発話が保護されること");
  assert.deepEqual(normalizeHistoryForGemini(budgetTrimmed), budgetTrimmed, "予算トリム後も冪等であること");

  // 2) buildGeminiContents の先頭 model スキップ・同一ロール連続統合・末尾 user 結合・添付処理維持
  const mergedContents = buildGeminiContents(
    [
      { role: "ai", text: "先頭AI挨拶（スキップ対象）" },
      { role: "model", text: "先頭model挨拶（スキップ対象）" },
      { role: "user", text: "ユーザー発話A" },
      { role: "user", text: "ユーザー発話B" },
      { role: "ai", text: "AI応答A" },
      { role: "assistant", text: "AI応答B" },
      { role: "user", text: "末尾過去ユーザー" },
    ],
    "現在ターン本文",
    [{ name: "memo.txt", text: "添付テキスト内容" }]
  );
  assert.equal(mergedContents.length, 3);
  assert.equal(mergedContents[0].role, "user");
  assert.deepEqual(mergedContents[0].parts, [{ text: "ユーザー発話A" }, { text: "ユーザー発話B" }]);
  assert.equal(mergedContents[1].role, "model");
  assert.deepEqual(mergedContents[1].parts, [{ text: "AI応答A" }, { text: "AI応答B" }]);
  assert.equal(mergedContents[2].role, "user");
  assert.equal(mergedContents[2].parts.length, 3);
  assert.equal(mergedContents[2].parts[0].text, "末尾過去ユーザー");
  assert.equal(mergedContents[2].parts[1].text, "現在ターン本文");
  assert.ok(mergedContents[2].parts[2].text.includes("memo.txt") && mergedContents[2].parts[2].text.includes("添付テキスト内容"));

  const onlyModelHistory = buildGeminiContents([{ role: "ai", text: "初回挨拶のみ" }], "初回質問です", []);
  assert.equal(onlyModelHistory.length, 1);
  assert.equal(onlyModelHistory[0].role, "user");
  assert.equal(onlyModelHistory[0].parts[0].text, "初回質問です");

  // 3) /api/chat 統合テスト：10往復（20メッセージ、ai/assistant混在）と25往復（50メッセージ）
  const db = createMockD1();
  const env = makeEnv(db);
  const jwt = await makeValidJwt("history-test@example.com");
  const expectedHash = await computeSha256Hex(TERMS_TEXT);
  await handleWorkerRequest(
    new Request("https://linq.example/api/consent", {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": jwt, "Content-Type": "application/json" },
      body: JSON.stringify({
        termsVersion: TERMS_VERSION,
        termsSha256: expectedHash,
        scrolledToBottom: true,
        checkboxChecked: true,
      }),
    }),
    env
  );

  const capturedPayloads = [];
  const mockFetch = async (_url, init) => {
    capturedPayloads.push(JSON.parse(init.body));
    return new Response(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text: "[STAGE:hearing]\n承知しました。次の質問です。" }] } }],
        usageMetadata: { promptTokenCount: 1500, candidatesTokenCount: 200 },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  };

  // 10往復（20メッセージ）
  const history10 = [];
  for (let i = 1; i <= 10; i++) {
    history10.push({ role: "user", text: `10往復-ユーザー-${i}: 条件${i}` });
    history10.push({ role: i % 2 === 1 ? "ai" : "assistant", text: `10往復-AI-${i}: 確認${i}` });
  }
  let r = await handleWorkerRequest(
    new Request("https://linq.example/api/chat", {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": jwt, "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionId: "sess-10-rounds",
        text: "11往復目: 現在ターンの入力",
        history: history10,
        stage: "hearing",
        mode: "normal",
        systemPrompt: "顧客モードテスト用プロンプト",
      }),
    }),
    env,
    null,
    mockFetch
  );
  assert.equal(r.status, 200);
  const body10 = capturedPayloads[0];
  assert.equal(body10.contents.length, 21, "10往復20件＋現在ターン1件が欠落せず渡ること");
  for (let idx = 0; idx < body10.contents.length; idx++) {
    const expectedRole = idx % 2 === 0 ? "user" : "model";
    assert.equal(body10.contents[idx].role, expectedRole, `contents[${idx}] が ${expectedRole} であること`);
  }
  const serialized10 = JSON.stringify(body10.contents);
  for (let i = 1; i <= 10; i++) {
    assert.ok(serialized10.includes(`10往復-ユーザー-${i}:`), `${i}往復目ユーザー発言が含まれること`);
    assert.ok(serialized10.includes(`10往復-AI-${i}:`), `${i}往復目AI応答が含まれること`);
  }
  assert.equal(body10.contents[20].parts[0].text, "11往復目: 現在ターンの入力");

  // 25往復（50メッセージ・長文混在で生合計60,000字超）でも 413 にならず先頭2件＋最新ターン保持で送信されること
  const history25 = [];
  for (let i = 1; i <= 25; i++) {
    history25.push({ role: "user", text: `25往復-ユーザー-${i}: ${"か".repeat(1300)}` });
    history25.push({ role: i % 2 === 1 ? "ai" : "assistant", text: `25往復-AI-${i}: ${"き".repeat(1300)}` });
  }
  r = await handleWorkerRequest(
    new Request("https://linq.example/api/chat", {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": jwt, "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionId: "sess-25-rounds",
        text: "26往復目: 最終送信",
        history: history25,
        stage: "hearing",
        mode: "normal",
        systemPrompt: "顧客モードテスト用プロンプト",
      }),
    }),
    env,
    null,
    mockFetch
  );
  assert.equal(r.status, 200, "25往復50件の長文履歴でも 413 INPUT_TOO_LARGE にならないこと");
  const body25 = capturedPayloads[1];
  assert.ok(body25.contents.length >= 5, "先頭2件・最新ターン・現在ターンが保持されること");
  assert.equal(body25.contents[0].role, "user");
  assert.equal(body25.contents[body25.contents.length - 1].role, "user");
  assert.ok(body25.contents[0].parts[0].text.startsWith("25往復-ユーザー-1:"), "1往復目ユーザー発話が先頭に保護されること");
  assert.ok(body25.contents[1].parts[0].text.startsWith("25往復-AI-1:"), "1往復目AI応答が先頭2件目に保護されること");
  const serialized25 = JSON.stringify(body25.contents);
  assert.ok(serialized25.includes("25往復-ユーザー-25:"), "直近25往復目ユーザー発話が保持されること");
  assert.ok(serialized25.includes("25往復-AI-25:"), "直近25往復目AI応答が保持されること");
  assert.ok(serialized25.includes("26往復目: 最終送信"), "現在ターンが含まれること");
  for (let idx = 1; idx < body25.contents.length; idx++) {
    assert.notEqual(
      body25.contents[idx].role,
      body25.contents[idx - 1].role,
      `contents[${idx}] が直前と異なるロールで厳密交互であること`
    );
  }

  // 4) agente-brain.json の顧客向けプロンプト2箇所に再質問防止・ヒアリング収束ルールが含まれ、恒平・モデル名非含有
  for (const fieldName of ["customerCorePrompt", "customerDirectives"]) {
    const promptStr = BRAIN_JSON[fieldName];
    assert.ok(promptStr.includes("二度と聞かない"), `${fieldName} に『二度と聞かない』が含まれること`);
    assert.ok(promptStr.includes("ヒアリングの収束"), `${fieldName} に『ヒアリングの収束』が含まれること`);
    assert.ok(!promptStr.includes("恒平"), `${fieldName} に制作者名が含まれないこと`);
    for (const modelWord of ["Hydrogen", "Neon", "Carbon", "hydrogen", "neon", "carbon"]) {
      assert.ok(!promptStr.includes(modelWord), `${fieldName} にモデル名 ${modelWord} が含まれないこと`);
    }
  }
});

await test("15. 工程別 maxOutputTokens（plan/build/debug=16384）・予約額スケール・MAX_TOKENS途切れ検知・単体HTML優先ルール", async () => {
  // 1) resolveMaxOutputTokens
  for (const st of ["hearing", "requirements", "explore", "done"]) {
    assert.equal(resolveMaxOutputTokens(st), 4096, `${st} は 4096`);
  }
  for (const st of ["plan", "build", "debug", "review"]) {
    assert.equal(resolveMaxOutputTokens(st), 16384, `${st} は 16384`);
  }

  // 2) estimateDynamicReserveJpy が 16384 で頭打ち（4096）されないこと
  const r4k = estimateDynamicReserveJpy("neon", 5000, 4096);
  const r16k = estimateDynamicReserveJpy("neon", 5000, 16384);
  assert.ok(r16k > r4k, `16384予約額 (${r16k}) が 4096予約額 (${r4k}) より大きいこと`);

  // 3) POST /api/chat の upstream maxOutputTokens と finishReason -> truncated 返却
  const db = createMockD1();
  const env = makeEnv(db);
  const jwt = await makeValidJwt("tokens-test@example.com");
  const consentRes = await handleWorkerRequest(
    new Request("https://linq.example/api/consent", {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": jwt, "Content-Type": "application/json" },
      body: JSON.stringify({
        termsVersion: TERMS_VERSION,
        termsSha256: await computeSha256Hex(TERMS_TEXT),
        scrolledToBottom: true,
        checkboxChecked: true,
      }),
    }),
    env
  );
  assert.equal(consentRes.status, 200);

  const capturedMaxTokens = [];
  const finishQueue = ["MAX_TOKENS", "STOP"];
  const mockFetch = async (url, init) => {
    const payload = JSON.parse(init.body);
    capturedMaxTokens.push(payload?.generationConfig?.maxOutputTokens);
    const finishReason = finishQueue.shift() || "STOP";
    return new Response(
      JSON.stringify({
        candidates: [
          {
            finishReason,
            content: { parts: [{ text: "[STAGE:build]\nテスト応答" }] },
          },
        ],
        usageMetadata: { promptTokenCount: 200, candidatesTokenCount: 150 },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  };

  let resp = await handleWorkerRequest(
    new Request("https://linq.example/api/chat", {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": jwt, "Content-Type": "application/json" },
      body: JSON.stringify({ text: "作って", stage: "build", mode: "normal" }),
    }),
    env,
    null,
    mockFetch
  );
  assert.equal(resp.status, 200);
  const dBuild = await resp.json();
  assert.equal(capturedMaxTokens[0], 16384, "build 工程は 16384 を送信すること");
  assert.equal(dBuild.truncated, true, "finishReason=MAX_TOKENS は truncated: true を返すこと");

  resp = await handleWorkerRequest(
    new Request("https://linq.example/api/chat", {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": jwt, "Content-Type": "application/json" },
      body: JSON.stringify({ text: "確認", stage: "hearing", mode: "normal" }),
    }),
    env,
    null,
    mockFetch
  );
  assert.equal(resp.status, 200);
  const dHear = await resp.json();
  assert.equal(capturedMaxTokens[1], 4096, "hearing 工程は 4096 を送信すること");
  assert.equal(dHear.truncated, false, "finishReason=STOP は truncated: false を返すこと");

  // 4) agente-brain.json の顧客・スタジオ双方にモジュール分割・1ターン1ファイル（[MANIFEST:...]）指示が含まれ、旧単体HTML優先が残っていないこと
  assert.ok(BRAIN_JSON.studioDirectives.includes("[MANIFEST:"));
  assert.ok(BRAIN_JSON.customerDirectives.includes("[MANIFEST:"));
  assert.ok(!BRAIN_JSON.studioDirectives.includes("単体HTML優先"));
  assert.ok(!BRAIN_JSON.customerDirectives.includes("単体HTML優先"));
  assert.ok(!BRAIN_JSON.customerDirectives.includes("恒平"));
});

await test("16. ADR-0012 工程別 thinkingLevel（minimal禁止）・thought除外・thoughtsTokenCount合算・未閉じ [FILE:] 対象外ブロック", async () => {
  // 1) resolveThinkingLevel
  for (const st of ["hearing", "requirements", "explore", "done"]) {
    assert.equal(resolveThinkingLevel(st), "low", `${st} は low`);
  }
  for (const st of ["plan", "build", "debug", "review"]) {
    assert.equal(resolveThinkingLevel(st), "medium", `${st} は medium`);
  }
  for (const st of ["hearing", "requirements", "explore", "plan", "build", "debug", "review", "done", "unknown"]) {
    assert.notEqual(resolveThinkingLevel(st), "minimal", "minimal は絶対に使わない");
  }

  // 2) 未閉じ [FILE:...] 内の対象外コード検出
  const unclosedHits = scanAiFileBlocksForOutOfScope(
    "[STAGE:build]\n[FILE:README.md]\nOK\n[/FILE]\n[FILE:pay.js]\nconst s = Stripe('pk_live_123');"
  );
  assert.equal(unclosedHits.length, 1);
  assert.equal(unclosedHits[0].filePath, "pay.js");
  assert.equal(unclosedHits[0].unclosed, true);

  // 3) POST /api/chat で thinkingConfig.thinkingLevel 送信・thoughtパート除外・thoughtsTokenCount合算・未閉じ対象外ストリップ
  const db = createMockD1();
  const env = makeEnv(db);
  const jwt = await makeValidJwt("thinking-test@example.com");
  const consentRes = await handleWorkerRequest(
    new Request("https://linq.example/api/consent", {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": jwt, "Content-Type": "application/json" },
      body: JSON.stringify({
        termsVersion: TERMS_VERSION,
        termsSha256: await computeSha256Hex(TERMS_TEXT),
        scrolledToBottom: true,
        checkboxChecked: true,
      }),
    }),
    env
  );
  assert.equal(consentRes.status, 200);

  const capturedThinking = [];
  const replies = [
    {
      finishReason: "MAX_TOKENS",
      parts: [
        { thought: true, text: "INTERNAL_THOUGHT_MUST_NOT_LEAK" },
        { text: "[STAGE:build]\n[FILE:pay.js]\nconst stripe = Stripe('pk_test_unclosed');" },
      ],
      usage: { promptTokenCount: 100, candidatesTokenCount: 200, thoughtsTokenCount: 300 },
    },
    {
      finishReason: "STOP",
      parts: [{ text: "[REVIEW:PASS]\nok" }],
      usage: { promptTokenCount: 100, candidatesTokenCount: 50, thoughtsTokenCount: 150 },
    },
  ];
  const mockFetch = async (_url, init) => {
    const payload = JSON.parse(init.body);
    capturedThinking.push(payload?.generationConfig?.thinkingConfig?.thinkingLevel);
    const cur = replies.shift();
    return new Response(
      JSON.stringify({
        candidates: [{ finishReason: cur.finishReason, content: { parts: cur.parts } }],
        usageMetadata: cur.usage,
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  };

  let resp = await handleWorkerRequest(
    new Request("https://linq.example/api/chat", {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": jwt, "Content-Type": "application/json" },
      body: JSON.stringify({ text: "作って", stage: "build", mode: "normal" }),
    }),
    env,
    null,
    mockFetch
  );
  assert.equal(resp.status, 200);
  const dChat = await resp.json();
  assert.equal(capturedThinking[0], "medium");
  assert.equal(dChat.truncated, true);
  assert.ok(!dChat.text.includes("INTERNAL_THOUGHT_MUST_NOT_LEAK"), "thoughtパートが本文へ漏れないこと");
  assert.ok(!dChat.text.includes("Stripe('pk_test_unclosed')"), "未閉じ対象外コードが強制ストリップされること");
  assert.ok(dChat.blockedOutOfScope.some((s) => s.includes("Stripe")));

  const evRow = db._raw.prepare("SELECT output_tokens FROM usage_events WHERE email = ? ORDER BY id DESC LIMIT 1").get("thinking-test@example.com");
  assert.equal(evRow.output_tokens, 500, "candidatesTokenCount(200) + thoughtsTokenCount(300) = 500 で記録されること");

  resp = await handleWorkerRequest(
    new Request("https://linq.example/api/review", {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": jwt, "Content-Type": "application/json" },
      body: JSON.stringify({ systemPrompt: "check", userPrompt: "files", mode: "normal" }),
    }),
    env,
    null,
    mockFetch
  );
  assert.equal(resp.status, 200);
  assert.equal(capturedThinking[1], "medium", "review 工程は thinkingLevel=medium を送信すること");
});

await test("17. 実消費（usage_events）とメーター（user_quotas / quota_reservations）の厳密同期・期限切れ解放・過去ズレ自動補正", async () => {
  const db = createMockD1();
  const env = makeEnv(db);
  const email = "strict-sync@example.com";
  const jwt = await makeValidJwt(email);
  const consentRes = await handleWorkerRequest(
    new Request("https://linq.example/api/consent", {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": jwt, "Content-Type": "application/json" },
      body: JSON.stringify({
        termsVersion: TERMS_VERSION,
        termsSha256: await computeSha256Hex(TERMS_TEXT),
        scrolledToBottom: true,
        checkboxChecked: true,
      }),
    }),
    env
  );
  assert.equal(consentRes.status, 200);

  // 1) 正常完了後は quota_reservations が 0件 になり、user_quotas.used_jpy と SUM(usage_events.cost_jpy) が完全一致
  let r = await handleWorkerRequest(
    new Request("https://linq.example/api/chat", {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": jwt, "Content-Type": "application/json" },
      body: JSON.stringify({ text: "テスト1", stage: "build", mode: "normal" }),
    }),
    env,
    null,
    async () =>
      new Response(
        JSON.stringify({
          candidates: [{ finishReason: "STOP", content: { parts: [{ text: "[STAGE:build]\nOK" }] } }],
          usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 500 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
  );
  assert.equal(r.status, 200);
  const d1 = await r.json();
  const month = d1.quota.month;
  assert.equal(d1.quota.reservedCredits, 0);
  const resCountAfterOk = db._raw.prepare("SELECT COUNT(*) AS cnt FROM quota_reservations WHERE email = ?").get(email).cnt;
  assert.equal(resCountAfterOk, 0, "正常完了後に予約行が残らないこと");
  const evSumAfterOk = db._raw.prepare("SELECT SUM(cost_jpy) AS s FROM usage_events WHERE email = ? AND month = ?").get(email, month).s;
  const usedAfterOk = db._raw.prepare("SELECT used_jpy FROM user_quotas WHERE email = ? AND month = ?").get(email, month).used_jpy;
  assert.ok(Math.abs(usedAfterOk - evSumAfterOk) < 0.0001, `used_jpy(${usedAfterOk}) === SUM(usage_events.cost_jpy)(${evSumAfterOk})`);

  // 2) 上流500エラー時は予約を解放し used_jpy は増えず、502レスポンスに最新 quota を含むこと
  r = await handleWorkerRequest(
    new Request("https://linq.example/api/chat", {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": jwt, "Content-Type": "application/json" },
      body: JSON.stringify({ text: "テスト失敗", stage: "build", mode: "normal" }),
    }),
    env,
    null,
    async () => new Response("upstream error", { status: 500 })
  );
  assert.equal(r.status, 502);
  const dErr = await r.json();
  assert.ok(dErr.quota, "502 時にも最新 quota を返すこと");
  assert.equal(dErr.quota.reservedCredits, 0);
  assert.equal(dErr.quota.remainingCredits, d1.quota.remainingCredits);
  const usedAfterErr = db._raw.prepare("SELECT used_jpy FROM user_quotas WHERE email = ? AND month = ?").get(email, month).used_jpy;
  assert.equal(usedAfterErr, usedAfterOk, "上流失敗時に used_jpy が増えないこと");
  assert.equal(db._raw.prepare("SELECT COUNT(*) AS cnt FROM quota_reservations WHERE email = ?").get(email).cnt, 0);

  // 3) 期限切れ孤児予約は /api/me で自動削除され残高が全額戻ること
  const pastIso = new Date(Date.now() - 60_000).toISOString();
  db._raw
    .prepare("INSERT INTO quota_reservations (id, email, month, reserved_jpy, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)")
    .run("orphan-expired-1", email, month, 300.0, pastIso, pastIso);
  r = await handleWorkerRequest(
    new Request("https://linq.example/api/me", { headers: { "Cf-Access-Jwt-Assertion": jwt } }),
    env
  );
  assert.equal(r.status, 200);
  const meAfterExp = await r.json();
  assert.equal(meAfterExp.quota.reservedCredits, 0);
  assert.equal(meAfterExp.quota.remainingCredits, d1.quota.remainingCredits);
  assert.equal(db._raw.prepare("SELECT COUNT(*) AS cnt FROM quota_reservations WHERE id = 'orphan-expired-1'").get().cnt, 0);

  // 4) 有効期限内の実行中予約は reservedCredits に反映され、上限超過の並列実行を 402 で遮断すること
  const futureIso = new Date(Date.now() + 120_000).toISOString();
  const nowIso = new Date().toISOString();
  db._raw
    .prepare("INSERT INTO quota_reservations (id, email, month, reserved_jpy, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)")
    .run("active-res-1", email, month, 995.0, futureIso, nowIso);
  r = await handleWorkerRequest(
    new Request("https://linq.example/api/me", { headers: { "Cf-Access-Jwt-Assertion": jwt } }),
    env
  );
  assert.equal(r.status, 200);
  const meActive = await r.json();
  assert.equal(meActive.quota.reservedCredits, Math.ceil(995.0 / 0.2));

  r = await handleWorkerRequest(
    new Request("https://linq.example/api/chat", {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": jwt, "Content-Type": "application/json" },
      body: JSON.stringify({ text: "並列実行ブロック", stage: "build", mode: "normal" }),
    }),
    env,
    null,
    async () => { throw new Error("should be blocked by active reservation"); }
  );
  assert.equal(r.status, 402);
  db._raw.prepare("DELETE FROM quota_reservations WHERE id = 'active-res-1'").run();

  // 5) 旧バージョンの仮予約残留（used_jpy=250.0 だが usage_events 合計は数円）を /api/me で自動補正すること
  db._raw.prepare("UPDATE user_quotas SET used_jpy = 250.0 WHERE email = ? AND month = ?").run(email, month);
  r = await handleWorkerRequest(
    new Request("https://linq.example/api/me", { headers: { "Cf-Access-Jwt-Assertion": jwt } }),
    env
  );
  assert.equal(r.status, 200);
  const meHealed = await r.json();
  const usedAfterHeal = db._raw.prepare("SELECT used_jpy FROM user_quotas WHERE email = ? AND month = ?").get(email, month).used_jpy;
  assert.ok(Math.abs(usedAfterHeal - evSumAfterOk) < 0.0001, `自動補正で used_jpy(${usedAfterHeal}) が実消費合計(${evSumAfterOk})へ戻ること`);
  assert.equal(meHealed.quota.remainingCredits, d1.quota.remainingCredits);
});

await test("18. auto-build/continuation 第1段自己ブロック根絶・第2段コード遮断維持・thinkingConfig 400 フォールバック・エラー境界", async () => {
  const db = createMockD1();
  const env = makeEnv(db);
  const email = "autobuild-noselfblock@example.com";
  const jwt = await makeValidJwt(email);
  const consentRes = await handleWorkerRequest(
    new Request("https://linq.example/api/consent", {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": jwt, "Content-Type": "application/json" },
      body: JSON.stringify({
        termsVersion: TERMS_VERSION,
        termsSha256: await computeSha256Hex(TERMS_TEXT),
        scrolledToBottom: true,
        checkboxChecked: true,
      }),
    }),
    env
  );
  assert.equal(consentRes.status, 200);

  // 1) 新 auto-build userText + DevMap 解説入り systemPrompt（Stripe決済・ログイン機能・リアルタイム共有等を含む）は第1段ブロックされず上流が呼ばれること
  let upstreamCalls = 0;
  let resp = await handleWorkerRequest(
    new Request("https://linq.example/api/chat", {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": jwt, "Content-Type": "application/json" },
      body: JSON.stringify({
        text:
          "次のファイル **app.js** のみを作成してください（1行目は [STAGE:build]）。\n" +
          "- 出力形式は必ず [FILE:app.js]...[/FILE] の1ファイルだけにしてください（他ファイルは出力しない）。\n" +
          "- 既存ファイルのID・関数・参照パスと完全に整合させ、LinQ の対応範囲内の標準HTML/CSS/JSで完結させてください。",
        systemPrompt:
          "=== 構築作業コンテキスト ===\n<build_context_data>\n" +
          "- [x] data.js（553行）\n" +
          "参考: 解説記事内で Stripe決済・会員ログイン・複数人リアルタイム共有 の比較を記載\n" +
          "</build_context_data>",
        history: [],
        stage: "build",
        mode: "normal",
      }),
    }),
    env,
    null,
    async () => {
      upstreamCalls += 1;
      return new Response(
        JSON.stringify({
          candidates: [{ finishReason: "STOP", content: { parts: [{ text: "[STAGE:build]\n[FILE:app.js]\nconsole.log('ok');\n[/FILE]" }] } }],
          usageMetadata: { promptTokenCount: 200, candidatesTokenCount: 50 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
  );
  assert.equal(resp.status, 200);
  const dBuild = await resp.json();
  assert.equal(upstreamCalls, 1, "auto-build リクエストが第1段で自己ブロックされず上流を呼ぶこと");
  assert.deepEqual(dBuild.blockedOutOfScope, []);
  assert.ok(dBuild.text.includes("[FILE:app.js]"));

  // 2) 同じクリーンな auto-build リクエストでも、AI が実際の Stripe コードを出力したら第2段で確実に遮断すること
  resp = await handleWorkerRequest(
    new Request("https://linq.example/api/chat", {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": jwt, "Content-Type": "application/json" },
      body: JSON.stringify({
        text: "次のファイル **app.js** のみを作成してください（1行目は [STAGE:build]）。",
        systemPrompt: "<build_context_data>Stripe決済の説明文あり</build_context_data>",
        history: [],
        stage: "build",
        mode: "normal",
      }),
    }),
    env,
    null,
    async () =>
      new Response(
        JSON.stringify({
          candidates: [{ finishReason: "STOP", content: { parts: [{ text: "[STAGE:build]\n[FILE:app.js]\nconst s = Stripe('pk_test_999');\n[/FILE]" }] } }],
          usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 50 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
  );
  assert.equal(resp.status, 200);
  const dStage2 = await resp.json();
  assert.ok(dStage2.blockedOutOfScope.some((s) => s.includes("Stripe")), "第2段コード遮断は維持されること");
  assert.ok(!dStage2.text.includes("Stripe('pk_test_999')"));

  // 3) thinkingConfig が上流 400 で拒否された場合、1回だけ thinkingConfig なしで自動再試行して成功すること
  const attemptBodies = [];
  resp = await handleWorkerRequest(
    new Request("https://linq.example/api/chat", {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": jwt, "Content-Type": "application/json" },
      body: JSON.stringify({
        text: "次のファイル **style.css** のみを作成してください（1行目は [STAGE:build]）。",
        history: [],
        stage: "build",
        mode: "normal",
      }),
    }),
    env,
    null,
    async (_url, init) => {
      const parsed = JSON.parse(init.body);
      attemptBodies.push(parsed);
      if (attemptBodies.length === 1) {
        return new Response(JSON.stringify({ error: { message: "Invalid thinkingConfig" } }), { status: 400 });
      }
      return new Response(
        JSON.stringify({
          candidates: [{ finishReason: "STOP", content: { parts: [{ text: "[STAGE:build]\n[FILE:style.css]\nbody{}\n[/FILE]" }] } }],
          usageMetadata: { promptTokenCount: 80, candidatesTokenCount: 20 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
  );
  assert.equal(resp.status, 200);
  assert.equal(attemptBodies.length, 2, "400時に1回だけリトライすること");
  assert.ok(attemptBodies[0].generationConfig.thinkingConfig, "1回目は thinkingConfig を送信");
  assert.equal(attemptBodies[1].generationConfig.thinkingConfig, undefined, "2回目は thinkingConfig を外すこと");

  // 4) agente-brain.json に『つぎと送ってください』禁止文言が入っていること
  assert.ok(BRAIN_JSON.studioDirectives.includes("つぎと送ってください"));
  assert.ok(BRAIN_JSON.customerDirectives.includes("つぎと送ってください"));
});

await test("19. 第2段コード検査の高精度化（.zebra-stripe・解説文・非実行ドキュメント0誤爆／本物の実装コード100%遮断）", async () => {
  const benignBundle = [
    "[STAGE:build]",
    "[FILE:style.css]",
    ".zebra-stripe { background: rgba(255,255,255,0.04); }",
    ".stripe-accent { border-left: 3px solid #38bdf8; }",
    "[/FILE]",
    "[FILE:data.js]",
    'window.DEVMAP = [{ title: "決済・認証・DB比較", note: "Stripe決済やSupabase・React Native・SwiftUI・express の導入は対象外" }];',
    "[/FILE]",
    "[FILE:README.md]",
    "外部決済が必要な場合は @stripe/stripe-js や https://js.stripe.com/v3/ を使う別案件としてご相談ください。",
    "[/FILE]",
    "[FILE:docs/guide.txt]",
    "import Stripe from 'stripe'; // 参考例テキスト",
    "[/FILE]",
  ].join("\n");
  assert.deepEqual(scanAiFileBlocksForOutOfScope(benignBundle), [], "CSS/解説文/README/txtで誤爆しないこと");

  // 未閉じの非実行ドキュメントも除外されること
  assert.deepEqual(
    scanAiFileBlocksForOutOfScope("[FILE:README.md]\n参考: Stripe('pk_test_unclosed')"),
    [],
    "未閉じの Markdown ドキュメントでも誤爆しないこと"
  );

  // 本物の実装コードは確実に遮断されること
  const blockedCases = [
    ["pay.js", "const s = Stripe('pk_test_123');", "payment"],
    ["pay2.js", "import { loadStripe } from '@stripe/stripe-js'; const p = loadStripe('pk_test');", "payment"],
    ["pay3.js", "import Stripe from 'stripe';", "payment"],
    ["pay4.html", '<script src="https://js.stripe.com/v3/"></script>', "payment"],
    ["auth.js", "supabase.auth.signInWithPassword({ email: 'a', password: 'b' });", "auth"],
    ["db.js", "import { createClient } from '@supabase/supabase-js';", "backend_db"],
    ["app.jsx", "import React from 'react-native';", "native_store"],
    ["server.js", "const app = express();", "infra_dns"],
  ];
  for (const [fp, code, expectedRuleId] of blockedCases) {
    const hits = scanAiFileBlocksForOutOfScope(`[FILE:${fp}]\n${code}\n[/FILE]`);
    assert.ok(hits.length === 1, `${fp} の実装コードが遮断されること: ${code}`);
    assert.ok(
      hits[0].rules.some((r) => r.id === expectedRuleId),
      `${fp} で ${expectedRuleId} が検知されること（実際: ${JSON.stringify(hits[0].rules)}）`
    );
  }
});

await test("20. P0 観測性・版数同期・キャッシュヘッダ・上流429分類・マスク・batch原子的精算・ランタイムDDLゼロ・フォールバック", async () => {
  // 1) 版数同期 & _headers
  const appJs = fs.readFileSync(path.resolve("tools/live-monitor/linq-app.js"), "utf8");
  const verMatch = appJs.match(/const CLIENT_APP_VERSION = "([^"]+)";/);
  assert.ok(verMatch, "linq-app.js に CLIENT_APP_VERSION が定義されていること");
  assert.equal(verMatch[1], LINQ_APP_VERSION, "LINQ_APP_VERSION と CLIENT_APP_VERSION が一致すること");

  const headersText = fs.readFileSync(path.resolve("tools/live-monitor/_headers"), "utf8");
  assert.match(headersText, /Cache-Control:\s*no-cache,\s*must-revalidate/i, "_headers に Cache-Control が設定されていること");

  // 2) Pre-migrated DB: /api/me headers + appVersion + requestId + DDLゼロ
  const db = createMockD1();
  const env = makeEnv(db);
  const jwt = await makeValidJwt("p0-diag@example.com");

  const meRes = await handleWorkerRequest(
    new Request("https://linq.example/api/me", {
      method: "GET",
      headers: { "Cf-Access-Jwt-Assertion": jwt },
    }),
    env
  );
  assert.equal(meRes.status, 200);
  assert.equal(meRes.headers.get("X-LinQ-App-Version"), LINQ_APP_VERSION);
  const meRidHeader = meRes.headers.get("X-LinQ-Request-Id");
  assert.ok(meRidHeader && meRidHeader.length >= 8, "X-LinQ-Request-Id ヘッダが付与されること");
  const meData = await meRes.json();
  assert.equal(meData.appVersion, LINQ_APP_VERSION);
  assert.equal(meData.requestId, meRidHeader);

  // 同意記録
  const consentRes = await handleWorkerRequest(
    new Request("https://linq.example/api/consent", {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": jwt, "Content-Type": "application/json" },
      body: JSON.stringify({
        termsVersion: TERMS_VERSION,
        termsSha256: await computeSha256Hex(TERMS_TEXT),
        scrolledToBottom: true,
        checkboxChecked: true,
      }),
    }),
    env
  );
  assert.equal(consentRes.status, 200);

  // 3) 上流 429 (APIキーと内部モデル名混入) -> 503 AI_RATE_LIMITED + requestId + マスク済み diagnostic_logs
  const rateLimitFetch = async () =>
    new Response(
      JSON.stringify({
        error: {
          code: 429,
          message: `Quota exceeded for key AIzaSySecretTestKey1234567890 on models/gemini-2.5-pro-preview (${TEST_API_KEY})`,
        },
      }),
      { status: 429, headers: { "Content-Type": "application/json" } }
    );

  const errChatRes = await handleWorkerRequest(
    new Request("https://linq.example/api/chat", {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": jwt, "Content-Type": "application/json" },
      body: JSON.stringify({ text: "テスト質問です", stage: "hearing", mode: "normal" }),
    }),
    env,
    undefined,
    rateLimitFetch
  );
  assert.equal(errChatRes.status, 503, "上流429は503 AI_RATE_LIMITEDへ変換されること");
  const errChatData = await errChatRes.json();
  assert.equal(errChatData.error, "AI_RATE_LIMITED");
  assert.ok(errChatData.requestId, "エラーレスポンスに requestId が含まれること");
  const errReqId = errChatData.requestId;
  const errBodyStr = JSON.stringify(errChatData);
  assert.ok(!errBodyStr.includes(TEST_API_KEY), "顧客レスポンスに API キーが漏れないこと");
  assert.ok(!errBodyStr.includes("AIzaSy"), "顧客レスポンスに AIzaSy キーが漏れないこと");
  assert.ok(!errBodyStr.includes("gemini-"), "顧客レスポンスにモデル名が漏れないこと");

  // 4) 正常完了 -> diagnostic_logs にトークン/finishReason 記録 + db.batch() 実行 + 予約残0
  const okFetch = async () =>
    new Response(
      JSON.stringify({
        candidates: [
          {
            finishReason: "STOP",
            content: { parts: [{ text: "[STAGE:hearing]\n了解しました。" }] },
          },
        ],
        usageMetadata: {
          promptTokenCount: 120,
          candidatesTokenCount: 45,
          thoughtsTokenCount: 30,
        },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );

  const batchBefore = db._metrics.batchCalls;
  const okChatRes = await handleWorkerRequest(
    new Request("https://linq.example/api/chat", {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": jwt, "Content-Type": "application/json" },
      body: JSON.stringify({ text: "正常完了テスト", stage: "review", mode: "normal" }),
    }),
    env,
    undefined,
    okFetch
  );
  assert.equal(okChatRes.status, 200);
  const okChatData = await okChatRes.json();
  assert.equal(okChatData.finishReason, "STOP");
  assert.ok(okChatData.requestId);
  assert.ok(db._metrics.batchCalls > batchBefore, "原子的精算に db.batch() が使われること");
  const leftResv = db._raw.prepare("SELECT COUNT(*) AS cnt FROM quota_reservations").get();
  assert.equal(Number(leftResv.cnt), 0, "正常精算後に quota_reservations が0件であること");

  // 5) 移行済み DB のウォームリクエストで DDL ゼロ
  assert.equal(db._metrics.ddlCount, 0, "移行済み DB ではランタイム CREATE TABLE/INDEX DDL が0回であること");

  // 6) GET /api/admin/diagnostics: 未認証/誤トークン=403, 正トークン=200 + フィルタ + マスク確認
  const noAuthDiag = await handleWorkerRequest(
    new Request("https://linq.example/api/admin/diagnostics", { method: "GET" }),
    env
  );
  assert.equal(noAuthDiag.status, 403);

  const badAuthDiag = await handleWorkerRequest(
    new Request("https://linq.example/api/admin/diagnostics", {
      method: "GET",
      headers: { Authorization: "Bearer wrong-token" },
    }),
    env
  );
  assert.equal(badAuthDiag.status, 403);

  const diagAllRes = await handleWorkerRequest(
    new Request("https://linq.example/api/admin/diagnostics", {
      method: "GET",
      headers: { Authorization: `Bearer ${TEST_ADMIN_TOKEN}` },
    }),
    env
  );
  assert.equal(diagAllRes.status, 200);
  const diagAllData = await diagAllRes.json();
  assert.equal(diagAllData.ok, true);
  assert.ok(diagAllData.total >= 2);
  const okLog = diagAllData.logs.find((r) => r.requestId === okChatData.requestId);
  assert.ok(okLog, "正常リクエストの診断ログが存在すること");
  assert.equal(okLog.candidatesTokens, 45);
  assert.equal(okLog.thoughtsTokens, 30);
  assert.equal(okLog.finishReason, "STOP");

  const diagErrOnlyRes = await handleWorkerRequest(
    new Request(`https://linq.example/api/admin/diagnostics?errorsOnly=1&requestId=${encodeURIComponent(errReqId)}`, {
      method: "GET",
      headers: { Authorization: `Bearer ${TEST_ADMIN_TOKEN}` },
    }),
    env
  );
  assert.equal(diagErrOnlyRes.status, 200);
  const diagErrOnlyData = await diagErrOnlyRes.json();
  assert.equal(diagErrOnlyData.total, 1);
  const errLog = diagErrOnlyData.logs[0];
  assert.equal(errLog.requestId, errReqId);
  assert.equal(errLog.errorCode, "AI_RATE_LIMITED");
  assert.ok(!errLog.errorDetail.includes(TEST_API_KEY), "診断ログ詳細に API キーが残らないこと");
  assert.ok(!errLog.errorDetail.includes("AIzaSy"), "診断ログ詳細に AIzaSy キーが残らないこと");
  assert.ok(!errLog.errorDetail.includes("gemini-"), "診断ログ詳細に内部モデル名が残らないこと");

  // 7) diagnostic_logs テーブル欠落 DB でも runWithSchemaFallback で復旧できること
  const legacyDb = createMockD1();
  legacyDb._raw.exec("DROP TABLE diagnostic_logs");
  const legacyEnv = makeEnv(legacyDb);
  const fallbackRes = await handleWorkerRequest(
    new Request("https://linq.example/api/admin/diagnostics", {
      method: "GET",
      headers: { Authorization: `Bearer ${TEST_ADMIN_TOKEN}` },
    }),
    legacyEnv
  );
  assert.equal(fallbackRes.status, 200, "テーブル欠落時も runWithSchemaFallback で 200 復旧すること");
  assert.ok(legacyDb._metrics.ddlCount > 0, "欠落時のみフォールバック DDL が実行されること");
});

await test("21. ブラインドテスト検出修正回帰（BS-13文字列金額拒否・BS-16巨大添付/履歴413・BS-18 constructor防御・BS-19環境変数/ティア名マスク・BS-30全角対象外遮断）", async () => {
  // BS-18: resolveThinkingLevel("constructor") must not hit Object.prototype
  assert.equal(resolveThinkingLevel("constructor"), "low");
  assert.equal(resolveThinkingLevel("__proto__"), "low");
  assert.equal(resolveThinkingLevel("toString"), "low");

  // BS-30: Full-width ASCII out-of-scope requests must be blocked via NFKC normalization
  assert.ok(detectOutOfScopeInRequest("Ｓｔｒｉｐｅで決済したい").length >= 1);
  assert.ok(detectOutOfScopeInRequest("Ｆｉｒｅｂａｓｅで共有DB").length >= 1);

  const db = createMockD1();
  const env = makeEnv(db);
  const jwt = await makeValidJwt("bt12-reg@example.com");

  const consentRes = await handleWorkerRequest(
    new Request("https://linq.example/api/consent", {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": jwt, "Content-Type": "application/json" },
      body: JSON.stringify({
        termsVersion: TERMS_VERSION,
        termsSha256: await computeSha256Hex(TERMS_TEXT),
        scrolledToBottom: true,
        checkboxChecked: true,
      }),
    }),
    env
  );
  assert.equal(consentRes.status, 200);

  // BS-13: String addCredits: "1000" rejected with 400
  const strGrantRes = await handleWorkerRequest(
    new Request("https://linq.example/api/admin/credits", {
      method: "POST",
      headers: { Authorization: `Bearer ${TEST_ADMIN_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify({ email: "bt12-reg@example.com", addCredits: "1000", idempotencyKey: "str-grant-1" }),
    }),
    env
  );
  assert.equal(strGrantRes.status, 400, "文字列の addCredits は 400 で拒否すること");

  // BS-16: Oversized history & oversized base64 attachment rejected with 413 before upstream
  let upstreamCalls = 0;
  const countFetch = async () => {
    upstreamCalls += 1;
    return new Response(JSON.stringify({ candidates: [] }), { status: 200 });
  };
  const hugeHistory = Array.from({ length: 40 }, (_, i) => ({
    role: i % 2 === 0 ? "user" : "ai",
    text: "あ".repeat(2000),
  }));
  const hist413Res = await handleWorkerRequest(
    new Request("https://linq.example/api/chat", {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": jwt, "Content-Type": "application/json" },
      body: JSON.stringify({ text: "hello", history: hugeHistory, stage: "hearing", mode: "normal" }),
    }),
    env,
    undefined,
    countFetch
  );
  assert.equal(hist413Res.status, 413, "巨大 history は切り詰め前に 413 拒否すること");

  const b64413Res = await handleWorkerRequest(
    new Request("https://linq.example/api/chat", {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": jwt, "Content-Type": "application/json" },
      body: JSON.stringify({
        text: "画像確認",
        attachments: [{ name: "bomb.png", mime: "image/png", base64: "A".repeat(200_000) }],
        stage: "hearing",
        mode: "normal",
      }),
    }),
    env,
    undefined,
    countFetch
  );
  assert.equal(b64413Res.status, 413, "巨大 base64 添付は 413 拒否すること");

  // BS-30 end-to-end: full-width Stripe request blocked at 0 upstream calls
  const fwRes = await handleWorkerRequest(
    new Request("https://linq.example/api/chat", {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": jwt, "Content-Type": "application/json" },
      body: JSON.stringify({ text: "Ｓｔｒｉｐｅで決済したい", stage: "hearing", mode: "normal" }),
    }),
    env,
    undefined,
    countFetch
  );
  assert.equal(fwRes.status, 200);
  const fwData = await fwRes.json();
  assert.ok(Array.isArray(fwData.blockedOutOfScope) && fwData.blockedOutOfScope.length >= 1);
  assert.equal(upstreamCalls, 0, "413 および全角対象外ブロックで上流 API は0回であること");

  // BS-19: GEMINI_API_KEY and Hydrogen masked in diagnostic_logs.error_detail
  const leak429Fetch = async () =>
    new Response(
      JSON.stringify({
        error: {
          message: "Quota exceeded for AIzaSySecretKeyLeak9876543210 using GEMINI_API_KEY model gemini-2.5-pro Hydrogen",
        },
      }),
      { status: 429, headers: { "Content-Type": "application/json" } }
    );
  const err429Res = await handleWorkerRequest(
    new Request("https://linq.example/api/chat", {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": jwt, "Content-Type": "application/json" },
      body: JSON.stringify({ text: "通常質問", stage: "constructor", mode: "normal" }),
    }),
    env,
    undefined,
    leak429Fetch
  );
  assert.equal(err429Res.status, 503);
  const err429Data = await err429Res.json();
  const diagRow = db._raw
    .prepare("SELECT error_detail FROM diagnostic_logs WHERE request_id = ?")
    .get(err429Data.requestId);
  assert.ok(diagRow, "診断ログが記録されていること");
  assert.ok(!diagRow.error_detail.includes("GEMINI_API_KEY"), "GEMINI_API_KEY がマスクされること");
  assert.ok(!diagRow.error_detail.includes("Hydrogen"), "Hydrogen がマスクされること");
  assert.ok(!diagRow.error_detail.includes("AIzaSy"), "AIzaSy がマスクされること");
  assert.ok(!diagRow.error_detail.includes("gemini-"), "gemini- モデル名がマスクされること");
});

console.log(`ALL ${passed} CUSTOMER WORKER TESTS PASSED.`);
