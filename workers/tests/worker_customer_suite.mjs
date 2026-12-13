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
import { handleWorkerRequest } from "../linq-api.js";
import {
  TERMS_TEXT,
  TERMS_VERSION,
  computeSha256Hex,
  detectOutOfScopeInRequest,
  resolveModelRoute,
} from "../linq-policy.js";

const subtle = webcrypto.subtle;
const SCHEMA_SQL = fs.readFileSync(path.resolve("workers/schema.sql"), "utf8");
const BRAIN_JSON = JSON.parse(fs.readFileSync(path.resolve("tools/live-monitor/agente-brain.json"), "utf8"));

/** Cloudflare D1 API 互換の SQLite アダプタ */
function createMockD1() {
  const db = new DatabaseSync(":memory:");
  db.exec(SCHEMA_SQL);
  return {
    _raw: db,
    prepare(sql) {
      let bound = [];
      return {
        bind(...params) {
          bound = params;
          return this;
        },
        async run() {
          const res = db.prepare(sql).run(...bound);
          return { success: true, changes: res.changes, meta: { changes: res.changes } };
        },
        async first() {
          const row = db.prepare(sql).get(...bound);
          return row === undefined ? null : row;
        },
        async all() {
          const rows = db.prepare(sql).all(...bound);
          return { results: rows };
        },
      };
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

console.log(`ALL ${passed} CUSTOMER WORKER TESTS PASSED.`);
