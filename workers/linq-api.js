/**
 * LinQ 顧客セルフ利用版 Cloudflare Workers API バックエンド（ADR-0010）
 *
 * 責務:
 * - Cloudflare Access JWT（Cf-Access-Jwt-Assertion）の Web Crypto RS256 Fail-Closed 検証
 * - クリックラップ利用規約の同意検証・追記型監査ログ（consent_logs）
 * - D1 原子 SQL によるユーザー別月間クレジット上限管理（初期 1,000円=5,000クレジット、追加 1,000円=+200円=+1,000クレジット）
 * - Normal / High / Ultra モード×工程別の Gemini モデル自動ルーティング（モデル名・原価・APIキーは顧客へ一切非露出）
 * - 対象外機能の正式名称による2段ブロック（入力時・生成コード出力時）
 * - 管理者用クレジット付与 API（定数時間トークン照合＋冪等キー）
 */

import {
  ALLOWED_MODES,
  DEFAULT_BASE_LIMIT_JPY,
  DEFAULT_USD_TO_JPY,
  LINQ_APP_VERSION,
  MAX_INPUT_CHARS,
  MAX_OUTPUT_TOKENS,
  TERMS_TEXT,
  TERMS_VERSION,
  calculateCostJpy,
  computeSha256Hex,
  detectOutOfScopeInRequest,
  estimateDynamicReserveJpy,
  formatOutOfScopeNotice,
  jpyFromCredits,
  resolveMaxOutputTokens,
  resolveModelRoute,
  resolveThinkingLevel,
  sanitizeUserProfile,
  scanAiFileBlocksForOutOfScope,
  toCustomerQuotaView,
} from "./linq-policy.js";

const JWKS_CACHE = new Map();
const JWKS_TTL_MS = 5 * 60 * 1000;
const EXTENDED_TABLES_READY = new WeakSet();
const CHAT_LOG_RETENTION_DAYS = 90;
const DIAGNOSTIC_LOG_RETENTION_DAYS = 30;
const DIAGNOSTIC_LOG_MAX_DETAIL_CHARS = 200;
const CHAT_LOG_MAX_USER_CHARS = 10_000;
const CHAT_LOG_MAX_AI_CHARS = 20_000;
const CHAT_LOG_MAX_ATTACHMENT_NAMES_CHARS = 500;
const CHAT_LOG_MAX_SESSION_ID_CHARS = 64;
const RESERVATION_TTL_MS = 180 * 1000;

function jsonResponse(body, status = 200, requestId = "") {
  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "X-LinQ-App-Version": LINQ_APP_VERSION,
  };
  if (requestId) {
    headers["X-LinQ-Request-Id"] = String(requestId);
  }
  return new Response(JSON.stringify(body), { status, headers });
}

function getCurrentJstMonth(now = new Date()) {
  const jst = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  const y = jst.getUTCFullYear();
  const m = String(jst.getUTCMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}

function base64UrlToUint8Array(str) {
  const padded = String(str || "").replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (String(str || "").length % 4)) % 4);
  const bin = atob(padded);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function decodeBase64UrlJson(segment) {
  const bytes = base64UrlToUint8Array(segment);
  return JSON.parse(new TextDecoder().decode(bytes));
}

async function constantTimeEqualAsync(a, b) {
  const strA = String(a || "");
  const strB = String(b || "");
  if (!strA || !strB) return false;
  const enc = new TextEncoder();
  const [hashA, hashB] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(strA)),
    crypto.subtle.digest("SHA-256", enc.encode(strB)),
  ]);
  const bytesA = new Uint8Array(hashA);
  const bytesB = new Uint8Array(hashB);
  let diff = 0;
  for (let i = 0; i < bytesA.length; i++) diff |= bytesA[i] ^ bytesB[i];
  return diff === 0;
}

async function fetchJwks(teamDomain, fetchImpl, forceRefresh = false) {
  const key = String(teamDomain || "").trim().toLowerCase();
  const cached = JWKS_CACHE.get(key);
  if (!forceRefresh && cached && Date.now() - cached.fetchedAt < JWKS_TTL_MS) {
    return cached.keys;
  }
  const url = `https://${key}/cdn-cgi/access/certs`;
  const resp = await fetchImpl(url, { method: "GET" });
  if (!resp.ok) throw new Error(`JWKS fetch failed (${resp.status})`);
  const data = await resp.json();
  const keys = Array.isArray(data?.keys) ? data.keys : [];
  JWKS_CACHE.set(key, { keys, fetchedAt: Date.now() });
  return keys;
}

/**
 * Cloudflare Access JWT を Web Crypto API（RS256）で厳密検証する（Fail-Closed）。
 */
export async function verifyCloudflareAccessJwt(token, env, fetchImpl = fetch) {
  const teamDomain = String(env.CF_ACCESS_TEAM_DOMAIN || "").trim().replace(/^https?:\/\//, "").replace(/\/+$/, "");
  const expectedAud = String(env.CF_ACCESS_AUD || "").trim();
  if (!teamDomain || !expectedAud) {
    return { ok: false, status: 503, error: "AUTH_NOT_CONFIGURED" };
  }
  const raw = String(token || "").trim();
  const parts = raw.split(".");
  if (parts.length !== 3) {
    return { ok: false, status: 401, error: "INVALID_JWT_FORMAT" };
  }

  let header;
  let payload;
  try {
    header = decodeBase64UrlJson(parts[0]);
    payload = decodeBase64UrlJson(parts[1]);
  } catch {
    return { ok: false, status: 401, error: "INVALID_JWT_ENCODING" };
  }

  if (header?.alg !== "RS256" || !header?.kid) {
    return { ok: false, status: 401, error: "UNSUPPORTED_JWT_ALG" };
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof payload?.exp !== "number" || payload.exp <= nowSec) {
    return { ok: false, status: 401, error: "JWT_EXPIRED" };
  }
  if (typeof payload?.nbf === "number" && payload.nbf > nowSec + 60) {
    return { ok: false, status: 401, error: "JWT_NOT_YET_VALID" };
  }
  const expectedIss = `https://${teamDomain}`;
  if (String(payload?.iss || "").replace(/\/+$/, "") !== expectedIss) {
    return { ok: false, status: 401, error: "JWT_ISS_MISMATCH" };
  }
  const audList = Array.isArray(payload?.aud) ? payload.aud : [payload?.aud];
  if (!audList.includes(expectedAud)) {
    return { ok: false, status: 401, error: "JWT_AUD_MISMATCH" };
  }

  const email = String(payload?.email || "").trim().toLowerCase();
  if (!email || !email.includes("@")) {
    return { ok: false, status: 401, error: "JWT_EMAIL_MISSING" };
  }

  let keys = [];
  try {
    if (Array.isArray(env.__TEST_JWKS)) {
      keys = env.__TEST_JWKS;
    } else {
      keys = await fetchJwks(teamDomain, fetchImpl, false);
    }
  } catch {
    return { ok: false, status: 503, error: "JWKS_UNAVAILABLE" };
  }

  let jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk && !Array.isArray(env.__TEST_JWKS)) {
    try {
      keys = await fetchJwks(teamDomain, fetchImpl, true);
      jwk = keys.find((k) => k.kid === header.kid);
    } catch {
      return { ok: false, status: 503, error: "JWKS_UNAVAILABLE" };
    }
  }
  if (!jwk) {
    return { ok: false, status: 401, error: "JWT_KEY_NOT_FOUND" };
  }

  try {
    const pubKey = await crypto.subtle.importKey(
      "jwk",
      jwk,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"]
    );
    const sigBytes = base64UrlToUint8Array(parts[2]);
    const signedInput = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
    const verified = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", pubKey, sigBytes, signedInput);
    if (!verified) {
      return { ok: false, status: 401, error: "JWT_SIGNATURE_INVALID" };
    }
  } catch {
    return { ok: false, status: 401, error: "JWT_VERIFY_ERROR" };
  }

  return { ok: true, email };
}

async function authenticateRequest(request, env, fetchImpl) {
  // テスト専用バイパスは本番に存在しない ALLOW_TEST_AUTH === "1" かつ __TEST_AUTH_EMAIL 指定時のみ
  if (env.ALLOW_TEST_AUTH === "1" && env.__TEST_AUTH_EMAIL) {
    return { ok: true, email: String(env.__TEST_AUTH_EMAIL).trim().toLowerCase() };
  }
  const jwt = request.headers.get("Cf-Access-Jwt-Assertion") || "";
  if (!jwt) {
    return { ok: false, status: 401, error: "AUTH_REQUIRED" };
  }
  return verifyCloudflareAccessJwt(jwt, env, fetchImpl);
}

async function ensureQuotaRow(db, email, month, env) {
  const baseLimit = Number(env.DEFAULT_MONTHLY_LIMIT_JPY || DEFAULT_BASE_LIMIT_JPY);
  const nowIso = new Date().toISOString();
  await db
    .prepare(
      "INSERT OR IGNORE INTO user_quotas (email, month, base_limit_jpy, bonus_jpy, used_jpy, updated_at) VALUES (?, ?, ?, 0.0, 0.0, ?)"
    )
    .bind(email, month, baseLimit, nowIso)
    .run();
  return db
    .prepare("SELECT email, month, base_limit_jpy, bonus_jpy, used_jpy FROM user_quotas WHERE email = ? AND month = ?")
    .bind(email, month)
    .first();
}

async function getLatestConsent(db, email, termsVersion) {
  return db
    .prepare(
      "SELECT terms_version, terms_sha256, accepted_at FROM consent_logs WHERE email = ? AND terms_version = ? ORDER BY id DESC LIMIT 1"
    )
    .bind(email, termsVersion)
    .first();
}

async function requireValidTermsConsent(db, email) {
  const termsSha256 = await computeSha256Hex(TERMS_TEXT);
  const consent = await getLatestConsent(db, email, TERMS_VERSION);
  if (!consent || consent.terms_sha256 !== termsSha256) {
    return {
      ok: false,
      response: jsonResponse(
        {
          error: "CONSENT_REQUIRED",
          termsVersion: TERMS_VERSION,
          termsSha256,
          termsText: TERMS_TEXT,
        },
        403
      ),
    };
  }
  return { ok: true, termsSha256, consent };
}

export async function ensureExtendedTables(db) {
  if (!db || EXTENDED_TABLES_READY.has(db)) return;
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS user_profiles (
        email TEXT PRIMARY KEY,
        industry TEXT NOT NULL DEFAULT '',
        users_and_approver TEXT NOT NULL DEFAULT '',
        device_os TEXT NOT NULL DEFAULT '',
        existing_tools TEXT NOT NULL DEFAULT '',
        ai_env TEXT NOT NULL DEFAULT '',
        constraints_memo TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL
      )`
    )
    .run();
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS chat_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        email TEXT NOT NULL,
        session_id TEXT NOT NULL DEFAULT '',
        endpoint TEXT NOT NULL DEFAULT 'chat',
        mode TEXT NOT NULL DEFAULT 'normal',
        stage TEXT NOT NULL DEFAULT 'hearing',
        user_text TEXT NOT NULL DEFAULT '',
        ai_text TEXT NOT NULL DEFAULT '',
        attachment_names TEXT NOT NULL DEFAULT '',
        blocked_out_of_scope INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      )`
    )
    .run();
  await db
    .prepare("CREATE INDEX IF NOT EXISTS idx_chat_logs_email_created ON chat_logs (email, created_at DESC)")
    .run();
  await db
    .prepare("CREATE INDEX IF NOT EXISTS idx_chat_logs_created ON chat_logs (created_at DESC)")
    .run();
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS quota_reservations (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL,
        month TEXT NOT NULL,
        reserved_jpy REAL NOT NULL,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL
      )`
    )
    .run();
  await db
    .prepare("CREATE INDEX IF NOT EXISTS idx_quota_reservations_email_month ON quota_reservations (email, month, expires_at)")
    .run();
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS diagnostic_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        request_id TEXT NOT NULL,
        email TEXT NOT NULL DEFAULT '',
        session_id TEXT NOT NULL DEFAULT '',
        endpoint TEXT NOT NULL DEFAULT '',
        mode TEXT NOT NULL DEFAULT '',
        stage TEXT NOT NULL DEFAULT '',
        http_status INTEGER NOT NULL DEFAULT 0,
        upstream_status INTEGER NOT NULL DEFAULT 0,
        finish_reason TEXT NOT NULL DEFAULT '',
        error_code TEXT NOT NULL DEFAULT '',
        error_detail TEXT NOT NULL DEFAULT '',
        input_tokens INTEGER NOT NULL DEFAULT 0,
        candidates_tokens INTEGER NOT NULL DEFAULT 0,
        thoughts_tokens INTEGER NOT NULL DEFAULT 0,
        elapsed_ms INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      )`
    )
    .run();
  await db
    .prepare("CREATE INDEX IF NOT EXISTS idx_diagnostic_logs_created ON diagnostic_logs (created_at DESC)")
    .run();
  await db
    .prepare("CREATE INDEX IF NOT EXISTS idx_diagnostic_logs_request_id ON diagnostic_logs (request_id)")
    .run();
  await db
    .prepare("CREATE INDEX IF NOT EXISTS idx_diagnostic_logs_email_created ON diagnostic_logs (email, created_at DESC)")
    .run();
  EXTENDED_TABLES_READY.add(db);
}

function isMissingTableError(err) {
  return /no such table/i.test(String(err?.message || err || ""));
}

async function runWithSchemaFallback(db, fn) {
  try {
    return await fn();
  } catch (err) {
    if (isMissingTableError(err) && db && !EXTENDED_TABLES_READY.has(db)) {
      await ensureExtendedTables(db);
      return await fn();
    }
    throw err;
  }
}

async function runAtomicStatements(db, stmts) {
  if (!db || !Array.isArray(stmts) || stmts.length === 0) return;
  if (typeof db.batch === "function") {
    await db.batch(stmts);
    return;
  }
  for (const s of stmts) {
    await s.run();
  }
}

function maskDiagnosticDetail(raw) {
  return String(raw || "")
    .replace(/[\u0000-\u001F\u007F]+/g, " ")
    .replace(/AIza[0-9A-Za-z\-_]{10,}/g, "[REDACTED_KEY]")
    .replace(/sk-(?:proj-|ant-)?[0-9A-Za-z\-_]{10,}/g, "[REDACTED_KEY]")
    .replace(/([?&]key=)[^&\s"']+/gi, "$1[REDACTED]")
    .replace(/Bearer\s+[A-Za-z0-9._\-]+/gi, "Bearer [REDACTED]")
    .replace(/gemini-[a-z0-9.\-]+/gi, "[MODEL]")
    .replace(/\b(?:GEMINI_API_KEY|ADMIN_API_TOKEN|CLOUDFLARE_API_TOKEN|CF_ACCESS_AUD)\b/gi, "[REDACTED_ENV]")
    .replace(/\b(?:Hydrogen|Neon|Carbon)\b/gi, "[TIER]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, DIAGNOSTIC_LOG_MAX_DETAIL_CHARS);
}

async function purgeExpiredDiagnosticLogs(db, now = new Date()) {
  const cutoffIso = new Date(now.getTime() - DIAGNOSTIC_LOG_RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString();
  await db.prepare("DELETE FROM diagnostic_logs WHERE created_at < ?").bind(cutoffIso).run();
}

async function recordDiagnosticLog(db, entry) {
  const now = new Date();
  const nowIso = now.toISOString();
  const requestId = String(entry?.requestId || "").slice(0, 64);
  const email = String(entry?.email || "").trim().toLowerCase().slice(0, 256);
  const sessionId = String(entry?.sessionId || "").replace(/[\u0000-\u001F\u007F]/g, "").trim().slice(0, CHAT_LOG_MAX_SESSION_ID_CHARS);
  const endpoint = String(entry?.endpoint || "").slice(0, 32);
  const mode = String(entry?.mode || "").slice(0, 16);
  const stage = String(entry?.stage || "").slice(0, 32);
  const httpStatus = Math.max(0, Math.trunc(Number(entry?.httpStatus || 0)));
  const upstreamStatus = Math.max(0, Math.trunc(Number(entry?.upstreamStatus || 0)));
  const finishReason = String(entry?.finishReason || "").slice(0, 32);
  const errorCode = String(entry?.errorCode || "").slice(0, 64);
  const errorDetail = maskDiagnosticDetail(entry?.errorDetail || "");
  const inputTokens = Math.max(0, Math.trunc(Number(entry?.inputTokens || 0)));
  const candidatesTokens = Math.max(0, Math.trunc(Number(entry?.candidatesTokens || 0)));
  const thoughtsTokens = Math.max(0, Math.trunc(Number(entry?.thoughtsTokens || 0)));
  const elapsedMs = Math.max(0, Math.trunc(Number(entry?.elapsedMs || 0)));

  if (httpStatus >= 400 || errorCode || (finishReason && finishReason.toUpperCase() !== "STOP")) {
    console.error(
      JSON.stringify({
        type: "linq_diag",
        requestId,
        endpoint,
        mode,
        stage,
        httpStatus,
        upstreamStatus,
        finishReason,
        errorCode,
        errorDetail,
        inputTokens,
        candidatesTokens,
        thoughtsTokens,
        elapsedMs,
      })
    );
  }

  if (!db) return;
  try {
    await runWithSchemaFallback(db, async () => {
      await db
        .prepare(
          `INSERT INTO diagnostic_logs (
            request_id, email, session_id, endpoint, mode, stage,
            http_status, upstream_status, finish_reason, error_code, error_detail,
            input_tokens, candidates_tokens, thoughts_tokens, elapsed_ms, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          requestId,
          email,
          sessionId,
          endpoint,
          mode,
          stage,
          httpStatus,
          upstreamStatus,
          finishReason,
          errorCode,
          errorDetail,
          inputTokens,
          candidatesTokens,
          thoughtsTokens,
          elapsedMs,
          nowIso
        )
        .run();
      await purgeExpiredDiagnosticLogs(db, now);
    });
  } catch {
    // 診断ログ記録失敗時は本応答を止めない
  }
}

/**
 * 期限切れ予約を掃除し、旧バージョンの仮予約残留（user_quotas.used_jpy > SUM(usage_events.cost_jpy)）を自動補正したうえで、
 * 実行中（有効期限内）の予約を含めた厳密な残高ビューを返す。
 */
async function getSyncedQuotaState(db, email, month, env, now = new Date()) {
  return runWithSchemaFallback(db, async () => {
    const row = await ensureQuotaRow(db, email, month, env);
    const nowIso = now.toISOString();

    await db
      .prepare("DELETE FROM quota_reservations WHERE email = ? AND month = ? AND expires_at <= ?")
      .bind(email, month, nowIso)
      .run();

    const evSum = await db
      .prepare("SELECT COUNT(*) AS cnt, COALESCE(SUM(cost_jpy), 0.0) AS total_cost FROM usage_events WHERE email = ? AND month = ?")
      .bind(email, month)
      .first();
    const evCount = Number(evSum?.cnt || 0);
    const actualTotal = Math.round(Math.max(0, Number(evSum?.total_cost || 0)) * 10000) / 10000;
    if (evCount > 0 && Number(row?.used_jpy || 0) > actualTotal + 0.01) {
      await db
        .prepare("UPDATE user_quotas SET used_jpy = ?, updated_at = ? WHERE email = ? AND month = ?")
        .bind(actualTotal, nowIso, email, month)
        .run();
      row.used_jpy = actualTotal;
    }

    const resRow = await db
      .prepare("SELECT COALESCE(SUM(reserved_jpy), 0.0) AS active_reserved FROM quota_reservations WHERE email = ? AND month = ? AND expires_at > ?")
      .bind(email, month, nowIso)
      .first();
    const activeReservedJpy = Math.max(0, Number(resRow?.active_reserved || 0));

    return {
      row,
      activeReservedJpy,
      quota: toCustomerQuotaView(row, month, activeReservedJpy),
    };
  });
}

async function getUserProfile(db, email) {
  return runWithSchemaFallback(db, async () => {
    const row = await db
      .prepare(
        "SELECT industry, users_and_approver, device_os, existing_tools, ai_env, constraints_memo, updated_at FROM user_profiles WHERE email = ?"
      )
      .bind(email)
      .first();
    return {
      profile: sanitizeUserProfile(row),
      updatedAt: row?.updated_at || null,
    };
  });
}

function extractAttachmentNames(attachments) {
  if (!Array.isArray(attachments) || attachments.length === 0) return "";
  return attachments
    .map((a) => String(a?.name || "").replace(/[\u0000-\u001F\u007F]/g, "").trim())
    .filter(Boolean)
    .join(", ")
    .slice(0, CHAT_LOG_MAX_ATTACHMENT_NAMES_CHARS);
}

async function purgeExpiredChatLogs(db, now = new Date()) {
  const cutoffIso = new Date(now.getTime() - CHAT_LOG_RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString();
  await db.prepare("DELETE FROM chat_logs WHERE created_at < ?").bind(cutoffIso).run();
}

async function recordChatLog(db, entry) {
  try {
    await runWithSchemaFallback(db, async () => {
      const now = new Date();
      const nowIso = now.toISOString();
      const sessionId = String(entry.sessionId || "")
        .replace(/[\u0000-\u001F\u007F]/g, "")
        .trim()
        .slice(0, CHAT_LOG_MAX_SESSION_ID_CHARS);
      const endpoint = String(entry.endpoint || "chat").slice(0, 32);
      const mode = ALLOWED_MODES.includes(String(entry.mode || "").toLowerCase())
        ? String(entry.mode).toLowerCase()
        : "normal";
      const stage = String(entry.stage || "hearing").slice(0, 32);
      const userText = String(entry.userText || "").slice(0, CHAT_LOG_MAX_USER_CHARS);
      const aiText = String(entry.aiText || "").slice(0, CHAT_LOG_MAX_AI_CHARS);
      const attachmentNames = extractAttachmentNames(entry.attachments);
      const blocked = entry.blockedOutOfScope ? 1 : 0;

      await db
        .prepare(
          "INSERT INTO chat_logs (email, session_id, endpoint, mode, stage, user_text, ai_text, attachment_names, blocked_out_of_scope, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
        )
        .bind(entry.email, sessionId, endpoint, mode, stage, userText, aiText, attachmentNames, blocked, nowIso)
        .run();

      await purgeExpiredChatLogs(db, now);
    });
  } catch {
    // chat_logs 記録失敗時は本応答を止めない
  }
}

function escapeLikePattern(str) {
  return String(str || "").replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

async function callGeminiUpstream(
  modelId,
  systemPrompt,
  contents,
  apiKey,
  fetchImpl,
  maxOutputTokens = MAX_OUTPUT_TOKENS,
  thinkingLevel = "low"
) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelId)}:generateContent`;
  const generationConfig = {
    temperature: 0.3,
    maxOutputTokens,
  };
  if (thinkingLevel) {
    generationConfig.thinkingConfig = { thinkingLevel };
  }
  const body = {
    contents,
    generationConfig,
  };
  if (systemPrompt) {
    body.systemInstruction = { parts: [{ text: String(systemPrompt) }] };
  }
  let resp;
  try {
    resp = await fetchImpl(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": String(apiKey),
      },
      body: JSON.stringify(body),
    });
    if (!resp.ok && resp.status === 400 && thinkingLevel && body.generationConfig?.thinkingConfig) {
      const fallbackConfig = { ...generationConfig };
      delete fallbackConfig.thinkingConfig;
      resp = await fetchImpl(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": String(apiKey),
        },
        body: JSON.stringify({ ...body, generationConfig: fallbackConfig }),
      });
    }
  } catch (netErr) {
    const err = new Error("UPSTREAM_NETWORK_ERROR");
    err.upstreamStatus = 0;
    err.errorCode = "AI_UPSTREAM_TIMEOUT";
    err.upstreamDetail = maskDiagnosticDetail(netErr?.message || "FETCH_FAILED");
    throw err;
  }
  if (!resp.ok) {
    // 顧客へ内部モデル名や API キーを含む上流エラー詳細をそのまま返さない（診断ログのみマスク保存）
    const rawErrText = await resp.text().catch(() => "");
    const err = new Error("UPSTREAM_AI_ERROR");
    err.upstreamStatus = resp.status;
    err.errorCode =
      resp.status === 429
        ? "AI_RATE_LIMITED"
        : resp.status === 503 || resp.status === 504
          ? "AI_UPSTREAM_TIMEOUT"
          : "AI_UPSTREAM_FAILED";
    err.upstreamDetail = maskDiagnosticDetail(rawErrText.slice(0, 300) || `HTTP_${resp.status}`);
    throw err;
  }
  const data = await resp.json();
  const cand = data?.candidates?.[0];
  const finishReason = String(cand?.finishReason || "");
  const text = (cand?.content?.parts || [])
    .filter((p) => !p?.thought)
    .map((p) => p?.text || "")
    .join("");
  const usage = data?.usageMetadata || {};
  const candidatesTokens = Number(usage.candidatesTokenCount || 0);
  const thoughtsTokens = Number(usage.thoughtsTokenCount || 0);
  return {
    text,
    finishReason,
    truncated: finishReason.toUpperCase() === "MAX_TOKENS",
    inputTokens: Number(usage.promptTokenCount || 0),
    candidatesTokens,
    thoughtsTokens,
    outputTokens: candidatesTokens + thoughtsTokens,
  };
}

export const MAX_HISTORY_MESSAGES = 40;
export const HEAD_PRESERVE_MESSAGES = 2;
export const MAX_SINGLE_HISTORY_CHARS = 2000;
export const MAX_TOTAL_HISTORY_CHARS = 24000;

export function normalizeHistoryForGemini(rawHistory) {
  if (!Array.isArray(rawHistory)) return [];
  let items = [];
  for (const h of rawHistory) {
    if (!h || typeof h !== "object") continue;
    const rawRole = String(h?.role || "").trim().toLowerCase();
    const role = rawRole === "ai" || rawRole === "assistant" || rawRole === "model" ? "model" : "user";
    const text = String(h?.text || h?.content || "").trim().slice(0, MAX_SINGLE_HISTORY_CHARS).trim();
    if (!text) continue;
    items.push({ role, text });
  }
  if (items.length > MAX_HISTORY_MESSAGES) {
    items = [
      ...items.slice(0, HEAD_PRESERVE_MESSAGES),
      ...items.slice(-(MAX_HISTORY_MESSAGES - HEAD_PRESERVE_MESSAGES)),
    ];
  }
  let totalChars = items.reduce((acc, m) => acc + m.text.length, 0);
  while (totalChars > MAX_TOTAL_HISTORY_CHARS && items.length > HEAD_PRESERVE_MESSAGES + 2) {
    const [removed] = items.splice(HEAD_PRESERVE_MESSAGES, 1);
    totalChars -= removed.text.length;
  }
  while (totalChars > MAX_TOTAL_HISTORY_CHARS && items.length > 0) {
    const [removed] = items.splice(0, 1);
    totalChars -= removed.text.length;
  }
  return items;
}

export function buildGeminiContents(history, userText, attachments) {
  const normalized = normalizeHistoryForGemini(history);
  const contents = [];
  for (const item of normalized) {
    if (contents.length === 0 && item.role !== "user") continue;
    const prev = contents[contents.length - 1];
    if (prev && prev.role === item.role) {
      prev.parts.push({ text: item.text });
    } else {
      contents.push({ role: item.role, parts: [{ text: item.text }] });
    }
  }
  const userParts = [{ text: String(userText || "") }];
  if (Array.isArray(attachments)) {
    for (const att of attachments.slice(0, 6)) {
      if (att?.base64 && att?.mime) {
        userParts.push({ inlineData: { mimeType: String(att.mime), data: String(att.base64) } });
      } else if (att?.text) {
        userParts.push({ text: `\n[添付ファイル: ${String(att.name || "file")}]\n${String(att.text).slice(0, 15000)}` });
      }
    }
  }
  const last = contents[contents.length - 1];
  if (last && last.role === "user") {
    last.parts.push(...userParts);
  } else {
    contents.push({ role: "user", parts: userParts });
  }
  return contents;
}

function stripBlockedFiles(aiText, blockedFilePaths) {
  const blockedSet = new Set(blockedFilePaths);
  const replacedClosed = String(aiText || "").replace(/\[FILE:([^\]]+)\]([\s\S]*?)\[\/FILE\]/gi, (full, p) => {
    const trimmed = String(p || "").trim();
    if (blockedSet.has(trimmed)) {
      return `（※対象外機能が含まれていたため、${trimmed} の出力を自動ブロックしました）`;
    }
    return full;
  });
  return replacedClosed.replace(/\[FILE:([^\]]+)\]([\s\S]*)$/i, (full, p) => {
    const trimmed = String(p || "").trim();
    if (blockedSet.has(trimmed)) {
      return `（※対象外機能が含まれていたため、${trimmed} の出力を自動ブロックしました）`;
    }
    return full;
  });
}

async function handleGetMe(request, env, fetchImpl, requestId = "") {
  const auth = await authenticateRequest(request, env, fetchImpl);
  if (!auth.ok) return jsonResponse({ error: auth.error, requestId }, auth.status, requestId);
  if (!env.DB) return jsonResponse({ error: "DB_NOT_CONFIGURED", requestId }, 503, requestId);

  const month = getCurrentJstMonth();
  const { quota } = await getSyncedQuotaState(env.DB, auth.email, month, env);
  const termsSha256 = await computeSha256Hex(TERMS_TEXT);
  const consent = await getLatestConsent(env.DB, auth.email, TERMS_VERSION);
  const consentValid = Boolean(consent && consent.terms_sha256 === termsSha256);
  const { profile } = await getUserProfile(env.DB, auth.email);

  return jsonResponse(
    {
      authenticated: true,
      email: auth.email,
      customerMode: true,
      appVersion: LINQ_APP_VERSION,
      requestId,
      termsVersion: TERMS_VERSION,
      termsSha256,
      termsText: TERMS_TEXT,
      consentRequired: !consentValid,
      consentedVersion: consentValid ? consent.terms_version : null,
      consentedAt: consentValid ? consent.accepted_at : null,
      quota,
      modes: ALLOWED_MODES,
      profile,
    },
    200,
    requestId
  );
}

async function handleGetProfile(request, env, fetchImpl) {
  const auth = await authenticateRequest(request, env, fetchImpl);
  if (!auth.ok) return jsonResponse({ error: auth.error }, auth.status);
  if (!env.DB) return jsonResponse({ error: "DB_NOT_CONFIGURED" }, 503);

  const { profile, updatedAt } = await getUserProfile(env.DB, auth.email);
  return jsonResponse({ ok: true, profile, updatedAt });
}

async function handlePutProfile(request, env, fetchImpl) {
  const auth = await authenticateRequest(request, env, fetchImpl);
  if (!auth.ok) return jsonResponse({ error: auth.error }, auth.status);
  if (!env.DB) return jsonResponse({ error: "DB_NOT_CONFIGURED" }, 503);

  const consentCheck = await requireValidTermsConsent(env.DB, auth.email);
  if (!consentCheck.ok) return consentCheck.response;

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "INVALID_JSON" }, 400);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return jsonResponse({ error: "INVALID_JSON" }, 400);
  }

  const profile = sanitizeUserProfile(body);
  const nowIso = new Date().toISOString();
  await runWithSchemaFallback(env.DB, async () => {
    await env.DB.prepare(
      `INSERT INTO user_profiles (
        email, industry, users_and_approver, device_os, existing_tools, ai_env, constraints_memo, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(email) DO UPDATE SET
        industry = excluded.industry,
        users_and_approver = excluded.users_and_approver,
        device_os = excluded.device_os,
        existing_tools = excluded.existing_tools,
        ai_env = excluded.ai_env,
        constraints_memo = excluded.constraints_memo,
        updated_at = excluded.updated_at`
    )
      .bind(
        auth.email,
        profile.industry,
        profile.users_and_approver,
        profile.device_os,
        profile.existing_tools,
        profile.ai_env,
        profile.constraints_memo,
        nowIso
      )
      .run();
  });

  return jsonResponse({ ok: true, profile, updatedAt: nowIso });
}

async function handlePostConsent(request, env, fetchImpl) {
  const auth = await authenticateRequest(request, env, fetchImpl);
  if (!auth.ok) return jsonResponse({ error: auth.error }, auth.status);
  if (!env.DB) return jsonResponse({ error: "DB_NOT_CONFIGURED" }, 503);

  let payload;
  try {
    payload = await request.json();
  } catch {
    return jsonResponse({ error: "INVALID_JSON" }, 400);
  }

  const expectedSha256 = await computeSha256Hex(TERMS_TEXT);
  if (
    payload?.termsVersion !== TERMS_VERSION ||
    payload?.termsSha256 !== expectedSha256 ||
    payload?.scrolledToBottom !== true ||
    payload?.checkboxChecked !== true
  ) {
    return jsonResponse({ error: "CONSENT_VALIDATION_FAILED" }, 400);
  }

  const acceptedAt = new Date().toISOString();
  const ip = String(request.headers.get("CF-Connecting-IP") || request.headers.get("X-Forwarded-For") || "").slice(0, 128);
  const ua = String(request.headers.get("User-Agent") || "").slice(0, 256);

  await env.DB.prepare(
    "INSERT INTO consent_logs (email, terms_version, terms_sha256, accepted_at, ip_address, user_agent) VALUES (?, ?, ?, ?, ?, ?)"
  )
    .bind(auth.email, TERMS_VERSION, expectedSha256, acceptedAt, ip, ua)
    .run();

  return jsonResponse({
    ok: true,
    termsVersion: TERMS_VERSION,
    termsSha256: expectedSha256,
    acceptedAt,
  });
}

async function handleAiProxy(request, env, endpointName, fetchImpl, requestId = "") {
  const startedAt = Date.now();
  const rid = requestId || crypto.randomUUID();
  const auth = await authenticateRequest(request, env, fetchImpl);
  if (!auth.ok) return jsonResponse({ error: auth.error, requestId: rid }, auth.status, rid);
  if (!env.DB) return jsonResponse({ error: "DB_NOT_CONFIGURED", requestId: rid }, 503, rid);
  if (!env.GEMINI_API_KEY) return jsonResponse({ error: "AI_SERVICE_UNAVAILABLE", requestId: rid }, 503, rid);

  const consentCheck = await requireValidTermsConsent(env.DB, auth.email);
  if (!consentCheck.ok) return consentCheck.response;

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "INVALID_JSON", requestId: rid }, 400, rid);
  }

  const month = getCurrentJstMonth();
  const { quota: quotaBeforeView } = await getSyncedQuotaState(env.DB, auth.email, month, env);

  const userText = String(body?.text || body?.userPrompt || "");
  if (!userText.trim()) {
    return jsonResponse({ error: "EMPTY_INPUT", requestId: rid }, 400, rid);
  }

  const MAX_RAW_HISTORY_CHARS = 75_000;
  const systemPrompt = String(body?.systemPrompt || "").slice(0, 20_000);
  const rawHistoryChars = Array.isArray(body?.history)
    ? body.history.reduce((acc, h) => acc + String((h && (h.text ?? h.content)) || "").length, 0)
    : 0;
  const allAttachments = Array.isArray(body?.attachments) ? body.attachments : [];
  const rawAttChars = allAttachments.reduce(
    (acc, a) =>
      acc +
      (a && typeof a.text === "string" ? a.text.length : 0) +
      (a && typeof a.base64 === "string" ? a.base64.length : 0),
    0
  );
  const attachments = allAttachments.slice(0, 6);
  const normalizedHistory = normalizeHistoryForGemini(body?.history);
  const historyChars = normalizedHistory.reduce((acc, h) => acc + h.text.length, 0);
  const totalInputChars = systemPrompt.length + userText.length + rawAttChars + historyChars;

  if (totalInputChars > MAX_INPUT_CHARS || rawHistoryChars > MAX_RAW_HISTORY_CHARS) {
    await recordDiagnosticLog(env.DB, {
      requestId: rid,
      email: auth.email,
      sessionId: body?.sessionId,
      endpoint: endpointName,
      mode: body?.mode || "normal",
      stage: endpointName === "review" ? "review" : body?.stage || "hearing",
      httpStatus: 413,
      errorCode: "INPUT_TOO_LARGE",
      errorDetail: `chars=${totalInputChars},rawHistory=${rawHistoryChars}`,
      elapsedMs: Date.now() - startedAt,
    });
    return jsonResponse(
      {
        error: "INPUT_TOO_LARGE",
        requestId: rid,
        message: "入力または添付資料が大きすぎます。内容を短く分けて送信してください。",
      },
      413,
      rid
    );
  }

  // 第1段：ユーザー要求・添付テキスト・個人設定の制約メモ（constraints_memo）に対象外機能が含まれていれば API 呼び出し前（クレジット消費0）で正式名称ブロック
  if (endpointName === "chat") {
    const { profile: userProfile } = await getUserProfile(env.DB, auth.email);
    const profileConstraint =
      typeof userProfile?.constraints_memo === "string" ? userProfile.constraints_memo.trim() : "";
    const scopeSegments = [
      userText,
      ...attachments
        .map((a) => (a && typeof a.text === "string" ? a.text.slice(0, 15_000) : ""))
        .filter((v) => v.trim().length > 0),
      ...(profileConstraint ? [profileConstraint] : []),
    ];
    const violationMap = new Map();
    for (const seg of scopeSegments) {
      for (const rule of detectOutOfScopeInRequest(seg)) {
        if (!violationMap.has(rule.id)) violationMap.set(rule.id, rule);
      }
    }
    const reqViolations = [...violationMap.values()];
    if (reqViolations.length > 0) {
      const notice = formatOutOfScopeNotice(reqViolations);
      const blockedReply = notice;
      const reqStage = String(body?.stage || "hearing").toLowerCase().slice(0, 32);
      const reqMode = ALLOWED_MODES.includes(String(body?.mode || "").toLowerCase())
        ? String(body.mode).toLowerCase()
        : "normal";
      await recordChatLog(env.DB, {
        email: auth.email,
        sessionId: body?.sessionId,
        endpoint: endpointName,
        mode: reqMode,
        stage: reqStage,
        userText,
        aiText: blockedReply,
        attachments,
        blockedOutOfScope: true,
      });
      return jsonResponse({
        text: blockedReply,
        quota: quotaBeforeView,
        blockedOutOfScope: reqViolations.map((r) => r.officialName),
      });
    }
  }

  const stage = endpointName === "review" ? "review" : String(body?.stage || "hearing");
  const route = resolveModelRoute(body?.mode, stage, env);
  const stageMaxOutputTokens = resolveMaxOutputTokens(stage);
  const stageThinkingLevel = resolveThinkingLevel(stage);
  const usdToJpy = Number(env.USD_TO_JPY || DEFAULT_USD_TO_JPY);
  const dynamicReserveJpy = estimateDynamicReserveJpy(route.tier, totalInputChars, stageMaxOutputTokens, usdToJpy);

  // 原子的クレジット仮予約（有効期限付き quota_reservations へ記録し、user_quotas.used_jpy には実費のみ加算する）
  const reservationId = crypto.randomUUID();
  const nowDate = new Date();
  const nowIso = nowDate.toISOString();
  const expiresIso = new Date(nowDate.getTime() + RESERVATION_TTL_MS).toISOString();
  await env.DB.prepare("DELETE FROM quota_reservations WHERE email = ? AND month = ? AND expires_at <= ?")
    .bind(auth.email, month, nowIso)
    .run();

  const reserveRes = await env.DB.prepare(
    `INSERT INTO quota_reservations (id, email, month, reserved_jpy, expires_at, created_at)
     SELECT ?, q.email, q.month, ?, ?, ?
     FROM user_quotas q
     WHERE q.email = ? AND q.month = ?
       AND (
         q.used_jpy
         + COALESCE((SELECT SUM(r.reserved_jpy) FROM quota_reservations r WHERE r.email = q.email AND r.month = q.month AND r.expires_at > ?), 0.0)
         + ?
       ) <= (q.base_limit_jpy + q.bonus_jpy)`
  )
    .bind(reservationId, dynamicReserveJpy, expiresIso, nowIso, auth.email, month, nowIso, dynamicReserveJpy)
    .run();

  const changed = Number(reserveRes?.meta?.changes ?? reserveRes?.changes ?? 0);
  if (changed !== 1) {
    const latest = await getSyncedQuotaState(env.DB, auth.email, month, env);
    await recordDiagnosticLog(env.DB, {
      requestId: rid,
      email: auth.email,
      sessionId: body?.sessionId,
      endpoint: endpointName,
      mode: route.mode,
      stage: route.stage,
      httpStatus: 402,
      errorCode: "QUOTA_EXHAUSTED",
      errorDetail: `reserve=${dynamicReserveJpy}`,
      elapsedMs: Date.now() - startedAt,
    });
    return jsonResponse(
      {
        error: "QUOTA_EXHAUSTED",
        requestId: rid,
        message: "今月の利用枠に達しました。来月のリセット後、または追加クレジットの付与後に再開できます。",
        quota: latest.quota,
      },
      402,
      rid
    );
  }

  let reservationReleased = false;
  try {
    const contents =
      endpointName === "review"
        ? [{ role: "user", parts: [{ text: userText }] }]
        : buildGeminiContents(normalizedHistory, userText, attachments);

    const upstream = await callGeminiUpstream(
      route.modelId,
      systemPrompt,
      contents,
      env.GEMINI_API_KEY,
      fetchImpl,
      stageMaxOutputTokens,
      stageThinkingLevel
    );
    const actualRawJpy = calculateCostJpy(
      route.tier,
      upstream.inputTokens,
      upstream.outputTokens,
      usdToJpy,
      totalInputChars,
      String(upstream.text || "").length
    );
    // 構造保証：実費精算は予約額（dynamicReserveJpy）以下へキャップし、月間上限の突破を物理的に防ぐ
    const settledJpy = Math.min(dynamicReserveJpy, actualRawJpy);

    // 第2段：AI 生成コード（[FILE:...]）に対象外機能が含まれていれば決定的に出力ブロック
    let finalText = upstream.text;
    let blockedNames = [];
    if (endpointName === "chat") {
      const codeViolations = scanAiFileBlocksForOutOfScope(finalText);
      if (codeViolations.length > 0) {
        const blockedPaths = codeViolations.map((v) => v.filePath);
        blockedNames = [...new Set(codeViolations.flatMap((v) => v.rules.map((r) => r.officialName)))];
        finalText = `${stripBlockedFiles(finalText, blockedPaths)}\n\n${formatOutOfScopeNotice(blockedNames)}`;
      }
    }

    const settledAt = new Date().toISOString();
    await runAtomicStatements(env.DB, [
      env.DB.prepare(
        "INSERT INTO usage_events (email, month, endpoint, mode, stage, model_tier, input_tokens, output_tokens, cost_jpy, blocked_out_of_scope, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
      ).bind(
        auth.email,
        month,
        endpointName,
        route.mode,
        route.stage,
        route.tier,
        upstream.inputTokens,
        upstream.outputTokens,
        settledJpy,
        blockedNames.length > 0 ? 1 : 0,
        settledAt
      ),
      env.DB.prepare(
        "UPDATE user_quotas SET used_jpy = used_jpy + ?, updated_at = ? WHERE email = ? AND month = ?"
      ).bind(settledJpy, settledAt, auth.email, month),
      env.DB.prepare("DELETE FROM quota_reservations WHERE id = ?").bind(reservationId),
    ]);
    reservationReleased = true;

    await recordChatLog(env.DB, {
      email: auth.email,
      sessionId: body?.sessionId,
      endpoint: endpointName,
      mode: route.mode,
      stage: route.stage,
      userText,
      aiText: finalText,
      attachments,
      blockedOutOfScope: blockedNames.length > 0,
    });

    await recordDiagnosticLog(env.DB, {
      requestId: rid,
      email: auth.email,
      sessionId: body?.sessionId,
      endpoint: endpointName,
      mode: route.mode,
      stage: route.stage,
      httpStatus: 200,
      upstreamStatus: 200,
      finishReason: upstream.finishReason,
      errorCode: blockedNames.length > 0 ? "OUT_OF_SCOPE_CODE_BLOCKED" : "",
      errorDetail: blockedNames.length > 0 ? `blocked=${blockedNames.length}` : "",
      inputTokens: upstream.inputTokens,
      candidatesTokens: upstream.candidatesTokens,
      thoughtsTokens: upstream.thoughtsTokens,
      elapsedMs: Date.now() - startedAt,
    });

    const updated = await getSyncedQuotaState(env.DB, auth.email, month, env);
    return jsonResponse(
      {
        text: finalText,
        quota: updated.quota,
        blockedOutOfScope: blockedNames,
        truncated: Boolean(upstream.truncated),
        finishReason: upstream.finishReason,
        requestId: rid,
      },
      200,
      rid
    );
  } catch (err) {
    if (!reservationReleased) {
      await env.DB.prepare("DELETE FROM quota_reservations WHERE id = ?").bind(reservationId).run().catch(() => {});
    }
    const upstreamStatus = Number(err?.upstreamStatus || 0);
    const errorCode =
      err?.errorCode === "AI_RATE_LIMITED" || err?.errorCode === "AI_UPSTREAM_TIMEOUT"
        ? err.errorCode
        : "AI_UPSTREAM_FAILED";
    const httpStatus = errorCode === "AI_RATE_LIMITED" ? 503 : 502;
    const customerMessage =
      errorCode === "AI_RATE_LIMITED"
        ? "現在アクセスが集中しているため一時的に応答できませんでした。少し待ってからもう一度お試しください。"
        : errorCode === "AI_UPSTREAM_TIMEOUT"
          ? "AI サービスの応答に時間がかかり一時中断しました。少し待ってから続きを再開してください。"
          : "AI サービスとの通信で一時的なエラーが発生しました。少し待ってからもう一度お試しください。";

    await recordDiagnosticLog(env.DB, {
      requestId: rid,
      email: auth.email,
      sessionId: body?.sessionId,
      endpoint: endpointName,
      mode: route.mode,
      stage: route.stage,
      httpStatus,
      upstreamStatus,
      errorCode,
      errorDetail: err?.upstreamDetail || err?.message || "UNKNOWN_ERROR",
      elapsedMs: Date.now() - startedAt,
    });

    const latest = await getSyncedQuotaState(env.DB, auth.email, month, env).catch(() => null);
    return jsonResponse(
      {
        error: errorCode,
        requestId: rid,
        message: customerMessage,
        quota: latest ? latest.quota : null,
      },
      httpStatus,
      rid
    );
  }
}

async function handleAdminAddCredits(request, env) {
  if (!env.DB) return jsonResponse({ error: "DB_NOT_CONFIGURED" }, 503);
  const adminToken = String(env.ADMIN_API_TOKEN || "").trim();
  if (!adminToken) return jsonResponse({ error: "ADMIN_NOT_CONFIGURED" }, 503);

  const authHeader = String(request.headers.get("Authorization") || "");
  const provided = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!(await constantTimeEqualAsync(provided, adminToken))) {
    return jsonResponse({ error: "FORBIDDEN" }, 403);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "INVALID_JSON" }, 400);
  }

  const email = String(body?.email || "").trim().toLowerCase();
  const addCredits = typeof body?.addCredits === "number" ? body.addCredits : NaN;
  const idempotencyKey = String(body?.idempotencyKey || "").trim();
  const month = String(body?.month || getCurrentJstMonth()).trim();
  const note = String(body?.note || "").slice(0, 200);

  if (
    !email.includes("@") ||
    !Number.isSafeInteger(addCredits) ||
    addCredits <= 0 ||
    addCredits > 1_000_000 ||
    !idempotencyKey ||
    idempotencyKey.length > 128 ||
    !/^\d{4}-\d{2}$/.test(month)
  ) {
    return jsonResponse({ error: "INVALID_GRANT_PARAMS" }, 400);
  }

  const addedJpy = jpyFromCredits(addCredits);
  const nowIso = new Date().toISOString();
  await ensureQuotaRow(env.DB, email, month, env);

  // 原子的冪等挿入（並列リクエストでも UNIQUE 例外にならず changes === 1 の1回のみ加算する）
  const insRes = await env.DB.prepare(
    "INSERT OR IGNORE INTO credit_grants (idempotency_key, email, month, added_credits, added_jpy, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
  )
    .bind(idempotencyKey, email, month, addCredits, addedJpy, note, nowIso)
    .run();

  const inserted = Number(insRes?.meta?.changes ?? insRes?.changes ?? 0);
  if (inserted !== 1) {
    const synced = await getSyncedQuotaState(env.DB, email, month, env);
    return jsonResponse({ ok: true, idempotentReplay: true, quota: synced.quota });
  }

  await env.DB.prepare("UPDATE user_quotas SET bonus_jpy = bonus_jpy + ?, updated_at = ? WHERE email = ? AND month = ?")
    .bind(addedJpy, nowIso, email, month)
    .run();

  const updated = await getSyncedQuotaState(env.DB, email, month, env);
  return jsonResponse({
    ok: true,
    idempotentReplay: false,
    addedCredits: addCredits,
    quota: updated.quota,
  });
}

async function handleAdminGetChats(request, env, url) {
  if (!env.DB) return jsonResponse({ error: "DB_NOT_CONFIGURED" }, 503);
  const adminToken = String(env.ADMIN_API_TOKEN || "").trim();
  if (!adminToken) return jsonResponse({ error: "ADMIN_NOT_CONFIGURED" }, 503);

  const authHeader = String(request.headers.get("Authorization") || "");
  const provided = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!(await constantTimeEqualAsync(provided, adminToken))) {
    return jsonResponse({ error: "FORBIDDEN" }, 403);
  }

  return runWithSchemaFallback(env.DB, async () => {
    await purgeExpiredChatLogs(env.DB);

    const emailFilter = String(url.searchParams.get("email") || "").trim().toLowerCase().slice(0, 256);
    const rawLimit = url.searchParams.get("limit");
    const parsedLimit = rawLimit === null || rawLimit === "" ? 50 : Number.parseInt(rawLimit, 10);
    const limit = Number.isFinite(parsedLimit) ? Math.min(200, Math.max(1, parsedLimit)) : 50;

    const rawOffset = url.searchParams.get("offset");
    const parsedOffset = rawOffset === null || rawOffset === "" ? 0 : Number.parseInt(rawOffset, 10);
    const offset = Number.isFinite(parsedOffset) ? Math.min(10000, Math.max(0, parsedOffset)) : 0;

    let countRow;
    let logsRes;
    if (emailFilter) {
      const pattern = `%${escapeLikePattern(emailFilter)}%`;
      countRow = await env.DB.prepare("SELECT COUNT(*) AS cnt FROM chat_logs WHERE email LIKE ? ESCAPE '\\'")
        .bind(pattern)
        .first();
      logsRes = await env.DB.prepare(
        "SELECT id, email, session_id, endpoint, mode, stage, user_text, ai_text, attachment_names, blocked_out_of_scope, created_at FROM chat_logs WHERE email LIKE ? ESCAPE '\\' ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?"
      )
        .bind(pattern, limit, offset)
        .all();
    } else {
      countRow = await env.DB.prepare("SELECT COUNT(*) AS cnt FROM chat_logs").first();
      logsRes = await env.DB.prepare(
        "SELECT id, email, session_id, endpoint, mode, stage, user_text, ai_text, attachment_names, blocked_out_of_scope, created_at FROM chat_logs ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?"
      )
        .bind(limit, offset)
        .all();
    }

    const usersRes = await env.DB.prepare(
      "SELECT email, COUNT(*) AS count, MAX(created_at) AS lastAt FROM chat_logs GROUP BY email ORDER BY lastAt DESC LIMIT 200"
    ).all();

    const logs = (logsRes?.results || []).map((row) => ({
      id: row.id,
      email: row.email,
      sessionId: row.session_id,
      endpoint: row.endpoint,
      mode: row.mode,
      stage: row.stage,
      userText: row.user_text,
      aiText: row.ai_text,
      attachmentNames: row.attachment_names,
      blockedOutOfScope: Boolean(row.blocked_out_of_scope),
      createdAt: row.created_at,
    }));

    const users = (usersRes?.results || []).map((u) => ({
      email: u.email,
      count: Number(u.count || 0),
      lastAt: u.lastAt || "",
    }));

    return jsonResponse({
      ok: true,
      total: Number(countRow?.cnt || 0),
      limit,
      offset,
      logs,
      users,
    });
  });
}

async function handleAdminGetDiagnostics(request, env, url) {
  if (!env.DB) return jsonResponse({ error: "DB_NOT_CONFIGURED" }, 503);
  const adminToken = String(env.ADMIN_API_TOKEN || "").trim();
  if (!adminToken) return jsonResponse({ error: "ADMIN_NOT_CONFIGURED" }, 503);

  const authHeader = String(request.headers.get("Authorization") || "");
  const provided = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!(await constantTimeEqualAsync(provided, adminToken))) {
    return jsonResponse({ error: "FORBIDDEN" }, 403);
  }

  return runWithSchemaFallback(env.DB, async () => {
    await purgeExpiredDiagnosticLogs(env.DB);

    const emailFilter = String(url.searchParams.get("email") || "").trim().toLowerCase().slice(0, 256);
    const requestIdFilter = String(url.searchParams.get("requestId") || "").trim().slice(0, 64);
    const errorsOnly = url.searchParams.get("errorsOnly") === "1" || url.searchParams.get("errorsOnly") === "true";

    const rawLimit = url.searchParams.get("limit");
    const parsedLimit = rawLimit === null || rawLimit === "" ? 50 : Number.parseInt(rawLimit, 10);
    const limit = Number.isFinite(parsedLimit) ? Math.min(200, Math.max(1, parsedLimit)) : 50;

    const rawOffset = url.searchParams.get("offset");
    const parsedOffset = rawOffset === null || rawOffset === "" ? 0 : Number.parseInt(rawOffset, 10);
    const offset = Number.isFinite(parsedOffset) ? Math.min(10000, Math.max(0, parsedOffset)) : 0;

    const clauses = [];
    const binds = [];
    if (emailFilter) {
      clauses.push("email LIKE ? ESCAPE '\\'");
      binds.push(`%${escapeLikePattern(emailFilter)}%`);
    }
    if (requestIdFilter) {
      clauses.push("request_id LIKE ? ESCAPE '\\'");
      binds.push(`%${escapeLikePattern(requestIdFilter)}%`);
    }
    if (errorsOnly) {
      clauses.push("(http_status >= 400 OR (finish_reason != '' AND UPPER(finish_reason) != 'STOP') OR error_code != '')");
    }
    const whereSql = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";

    const countRow = await env.DB.prepare(`SELECT COUNT(*) AS cnt FROM diagnostic_logs ${whereSql}`)
      .bind(...binds)
      .first();
    const logsRes = await env.DB.prepare(
      `SELECT id, request_id, email, session_id, endpoint, mode, stage, http_status, upstream_status, finish_reason, error_code, error_detail, input_tokens, candidates_tokens, thoughts_tokens, elapsed_ms, created_at FROM diagnostic_logs ${whereSql} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`
    )
      .bind(...binds, limit, offset)
      .all();

    const logs = (logsRes?.results || []).map((row) => ({
      id: row.id,
      requestId: row.request_id,
      email: row.email,
      sessionId: row.session_id,
      endpoint: row.endpoint,
      mode: row.mode,
      stage: row.stage,
      httpStatus: Number(row.http_status || 0),
      upstreamStatus: Number(row.upstream_status || 0),
      finishReason: row.finish_reason || "",
      errorCode: row.error_code || "",
      errorDetail: row.error_detail || "",
      inputTokens: Number(row.input_tokens || 0),
      candidatesTokens: Number(row.candidates_tokens || 0),
      thoughtsTokens: Number(row.thoughts_tokens || 0),
      elapsedMs: Number(row.elapsed_ms || 0),
      createdAt: row.created_at,
    }));

    return jsonResponse({
      ok: true,
      total: Number(countRow?.cnt || 0),
      limit,
      offset,
      logs,
    });
  });
}

export async function handleWorkerRequest(request, env, ctx, fetchImpl = fetch) {
  const url = new URL(request.url);
  const path = url.pathname;

  if (path.startsWith("/api/")) {
    const requestId = crypto.randomUUID();
    const startedAt = Date.now();
    try {
      if (path === "/api/me" && request.method === "GET") {
        return await handleGetMe(request, env, fetchImpl, requestId);
      }
      if (path === "/api/profile" && request.method === "GET") {
        return await handleGetProfile(request, env, fetchImpl);
      }
      if (path === "/api/profile" && request.method === "PUT") {
        return await handlePutProfile(request, env, fetchImpl);
      }
      if (path === "/api/consent" && request.method === "POST") {
        return await handlePostConsent(request, env, fetchImpl);
      }
      if (path === "/api/chat" && request.method === "POST") {
        return await handleAiProxy(request, env, "chat", fetchImpl, requestId);
      }
      if (path === "/api/review" && request.method === "POST") {
        return await handleAiProxy(request, env, "review", fetchImpl, requestId);
      }
      if (path === "/api/admin/credits" && request.method === "POST") {
        return await handleAdminAddCredits(request, env);
      }
      if (path === "/api/admin/chats" && request.method === "GET") {
        return await handleAdminGetChats(request, env, url);
      }
      if (path === "/api/admin/diagnostics" && request.method === "GET") {
        return await handleAdminGetDiagnostics(request, env, url);
      }
      return jsonResponse({ error: "NOT_FOUND", requestId }, 404, requestId);
    } catch (err) {
      await recordDiagnosticLog(env?.DB, {
        requestId,
        endpoint: path.slice(0, 32),
        httpStatus: 500,
        errorCode: "INTERNAL_ERROR",
        errorDetail: err?.message || "UNHANDLED_EXCEPTION",
        elapsedMs: Date.now() - startedAt,
      });
      return jsonResponse(
        {
          error: "INTERNAL_ERROR",
          requestId,
          message: "サーバー内部で一時的なエラーが発生しました。少し待ってから再度お試しください。",
        },
        500,
        requestId
      );
    }
  }

  if (env.ASSETS && typeof env.ASSETS.fetch === "function") {
    return env.ASSETS.fetch(request);
  }
  return new Response("Not Found", { status: 404 });
}

export default {
  async fetch(request, env, ctx) {
    return handleWorkerRequest(request, env, ctx, fetch);
  },
};
