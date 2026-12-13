-- Cloudflare D1 Schema for LinQ Customer Self-Serve Edition (ADR-0010)
-- 顧客の相談本文や個人情報は一切保存せず、同意証跡・月間クレジット残高・最小利用メタデータのみ保持する。

CREATE TABLE IF NOT EXISTS user_quotas (
  email TEXT NOT NULL,
  month TEXT NOT NULL,
  base_limit_jpy REAL NOT NULL DEFAULT 1000.0,
  bonus_jpy REAL NOT NULL DEFAULT 0.0,
  used_jpy REAL NOT NULL DEFAULT 0.0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (email, month)
);

CREATE TABLE IF NOT EXISTS consent_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL,
  terms_version TEXT NOT NULL,
  terms_sha256 TEXT NOT NULL,
  accepted_at TEXT NOT NULL,
  ip_address TEXT NOT NULL DEFAULT '',
  user_agent TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_consent_logs_email_version
  ON consent_logs (email, terms_version, accepted_at DESC);

CREATE TABLE IF NOT EXISTS credit_grants (
  idempotency_key TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  month TEXT NOT NULL,
  added_credits INTEGER NOT NULL,
  added_jpy REAL NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS usage_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL,
  month TEXT NOT NULL,
  endpoint TEXT NOT NULL,
  mode TEXT NOT NULL,
  stage TEXT NOT NULL,
  model_tier TEXT NOT NULL,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cost_jpy REAL NOT NULL DEFAULT 0.0,
  blocked_out_of_scope INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_usage_events_email_month
  ON usage_events (email, month, created_at DESC);
