-- Cloudflare D1 Schema for LinQ Customer Self-Serve Edition (ADR-0010)
-- 同意証跡・月間クレジット残高・最小利用メタデータ・個人設定・サポート用チャット履歴（最大90日）を保持する。

CREATE TABLE IF NOT EXISTS user_quotas (
  email TEXT NOT NULL,
  month TEXT NOT NULL,
  base_limit_jpy REAL NOT NULL DEFAULT 1000.0,
  bonus_jpy REAL NOT NULL DEFAULT 0.0,
  used_jpy REAL NOT NULL DEFAULT 0.0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (email, month)
);

CREATE TABLE IF NOT EXISTS quota_reservations (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  month TEXT NOT NULL,
  reserved_jpy REAL NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_quota_reservations_email_month
  ON quota_reservations (email, month, expires_at);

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

CREATE TABLE IF NOT EXISTS user_profiles (
  email TEXT PRIMARY KEY,
  industry TEXT NOT NULL DEFAULT '',
  users_and_approver TEXT NOT NULL DEFAULT '',
  device_os TEXT NOT NULL DEFAULT '',
  existing_tools TEXT NOT NULL DEFAULT '',
  ai_env TEXT NOT NULL DEFAULT '',
  constraints_memo TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS chat_logs (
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
);

CREATE INDEX IF NOT EXISTS idx_chat_logs_email_created
  ON chat_logs (email, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_chat_logs_created
  ON chat_logs (created_at DESC);

CREATE TABLE IF NOT EXISTS diagnostic_logs (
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
);

CREATE INDEX IF NOT EXISTS idx_diagnostic_logs_created
  ON diagnostic_logs (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_diagnostic_logs_request_id
  ON diagnostic_logs (request_id);

CREATE INDEX IF NOT EXISTS idx_diagnostic_logs_email_created
  ON diagnostic_logs (email, created_at DESC);

