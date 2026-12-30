/**
 * LinQ 顧客セルフ利用版 共有ポリシー・ルーティング・クレジット換算・対象外検査モジュール
 *
 * ゼロ外部依存の純粋 ES Module（Cloudflare Workers / ブラウザ / Node 22 テスト共通）。
 * 内部原価（円）やモデル ID（Hydrogen / Neon / Carbon）は顧客向けレスポンスへ一切返さない。
 */

export const LINQ_APP_VERSION = "2026-12-30.p1";
export const TERMS_VERSION = "2026-12-16.v2";

/**
 * 民法548条の2〜4（定型約款）・消費者契約法第8条（2023年改正サルベージ条項規制含む）準拠。
 * 固定販売額・内部原価上限は記載せず、プラン段階展開に耐える標準条項とする。
 */
export const TERMS_TEXT = `LinQ 利用規約・重要確認事項（版数: ${TERMS_VERSION}）

第1条（本サービスの提供範囲）
1. LinQ（以下「本サービス」）は、対話を通じて PC 向けブラウザツール、静的 Web サイト、かんたんな PWA（Progressive Web App・無料公開手順案内付き）、および専用 AI エージェント一式の設計・ファイル生成を支援する招待制 Web アプリケーションです。
2. 以下の機能は外部サービスの契約・API 設定・サーバー構築など利用者様側の操作が必要であり、本サービスのみでは完結しないため対応対象外とします。
   - オンライン決済機能（Stripe / PayPal / Square 等の決済 API 連携・PCI DSS 対応）
   - 認証基盤・会員登録・ログイン機能（OAuth 2.0 / OpenID Connect / パスワード認証・セッション管理）
   - バックエンドデータベースによる複数人データ共有・リアルタイム同期（PostgreSQL / MySQL / Supabase / Firebase 等）
   - ネイティブモバイルアプリの審査・配布（Apple App Store / Google Play 向け iOS / Android アプリ）
   - 常時稼働バックエンドサーバー構築および独自ドメインの DNS 設定

第2条（利用上限および一時停止）
1. 本サービスには、ご契約プランおよび追加購入クレジットに応じて当社が別途定める月間利用上限（フェアユース上限）が設定されています。
2. 当月の利用残高が上限に達した場合、本サービスの AI 生成機能は当月末まで自動的に一時停止されます。追加クレジットをご購入いただいた場合、または翌月のリセット後に再開されます。

第3条（入力データ・外部 AI 送信および個人情報・機密情報の禁止）
1. 本サービスに入力されたテキストおよび添付資料は、回答および成果物生成のため、Google Gemini API（外部 AI 基盤モデル）へ送信されます。
2. 利用者は、第三者の個人情報（実名・住所・電話番号・メールアドレス・マイナンバー等）、秘密保持契約（NDA）で外部送信が禁じられた機密情報、API キー・パスワード等の認証情報を入力してはなりません。
3. 本サービスは、サポート対応・品質確認・不具合調査のため、会話履歴（本文および添付ファイル名のみ。添付ファイルの中身は保存せず、最大90日保存後に自動削除します）および利用者が登録した個人設定を当社管理サーバーへ保存します。生成ファイル本体は利用者端末のブラウザ内に保存されるため、重要な成果物は速やかに利用者自身で ZIP ダウンロードし、手元へバックアップすることを推奨します。

第4条（禁止事項および利用制限）
1. プロンプトインジェクション（本サービスの安全制御を迂回・無効化しようとする入力）、不正アクセス、利用上限の回避行為、法令または公序良俗に反する利用を禁止します。
2. 違反が確認された場合、または基盤モデル提供事業者の規約・制限により継続が困難な場合、当社は事前の通知なく利用を一時停止またはアカウントを停止できるものとします。

第5条（AI 出力の非保証および確認責任）
1. 本サービスが生成するコード・文書・手順書等の正確性、完全性、特定目的への適合性、不具合の不存在、および第三者の知的財産権等の非侵害について、当社は保証しません。
2. 生成物の動作確認、公開可否の判断、および業務利用に伴う最終責任は、すべて利用者自身にあるものとします。

第6条（損害賠償責任の制限）
1. 当社は、本サービスの利用に関して利用者に生じた損害について、当社の故意または重大な過失による場合を除き、責任を負いません。
2. 前項の定めにかかわらず、本規約に基づく契約が消費者契約法に定める消費者契約に該当する場合、当社の過失（重大な過失を除きます）による債務不履行または不法行為により利用者に生じた損害の賠償額は、損害が発生した日の直前1か月間に利用者が当社へ実際に支払った利用料金の総額（当該期間に支払いが無い場合は、直前に支払った1回分の利用料金）を上限とします。

第7条（規約の変更）
当社は、民法第548条の4に基づき、必要に応じて本規約を変更できるものとします。重要な変更を行う場合は、本サービス上で変更内容および効力発生時期を周知し、次回利用時に再度同意を取得します。

以上`;

/**
 * クレジット換算レート（裏側のみで使用。顧客画面にはクレジット数とパーセントのみ表示する）
 * - 初期月間原価上限: 1,000円 -> 5,000 クレジット
 * - 追加購入 1,000円（API原価 200円分）-> +1,000 クレジット
 */
export const JPY_PER_CREDIT = 0.2;
export const DEFAULT_BASE_LIMIT_JPY = 1000.0;
export const DEFAULT_USD_TO_JPY = 150.0;

export const ALLOWED_MODES = Object.freeze(["normal", "high", "ultra"]);
export const MAX_INPUT_CHARS = 60_000;
export const MAX_OUTPUT_TOKENS = 4096;
export const MAX_OUTPUT_TOKENS_BUILD = 16384;
export const BUILD_OUTPUT_STAGES = new Set(["plan", "build", "debug", "review"]);

export function resolveMaxOutputTokens(stageRaw) {
  const stage = String(stageRaw || "hearing").toLowerCase();
  return BUILD_OUTPUT_STAGES.has(stage) ? MAX_OUTPUT_TOKENS_BUILD : MAX_OUTPUT_TOKENS;
}

export const THINKING_LEVEL_BY_STAGE = Object.freeze({
  hearing: "low",
  requirements: "low",
  explore: "low",
  plan: "medium",
  build: "medium",
  debug: "medium",
  review: "medium",
  done: "low",
});

export function resolveThinkingLevel(stageRaw) {
  const stage = String(stageRaw || "hearing").toLowerCase();
  return Object.hasOwn(THINKING_LEVEL_BY_STAGE, stage) ? THINKING_LEVEL_BY_STAGE[stage] : "low";
}

/** 難しい工程（設計・実装・独立レビュー・デバッグ） */
export const HARD_STAGES = new Set(["plan", "build", "review", "debug"]);

/**
 * モデル階層ごとの推定単価（USD per 1M tokens）
 * 実課金が過小見積りにならないよう保守的に設定する。
 */
export const MODEL_TIER_RATES_USD = Object.freeze({
  hydrogen: { inputPerM: 0.35, outputPerM: 1.40 },
  neon: { inputPerM: 3.00, outputPerM: 15.00 },
  carbon: { inputPerM: 12.00, outputPerM: 48.00 },
});

/**
 * モード（normal / high / ultra）と工程から内部モデル階層・モデル ID を決定する。
 * モデル ID は環境変数で即時差し替え可能。
 */
export function resolveModelRoute(modeRaw, stageRaw, env = {}) {
  const mode = ALLOWED_MODES.includes(String(modeRaw || "").toLowerCase())
    ? String(modeRaw).toLowerCase()
    : "normal";
  const stage = String(stageRaw || "hearing").toLowerCase();
  const isHard = HARD_STAGES.has(stage);

  let tier = "hydrogen";
  if (mode === "ultra") {
    tier = isHard ? "carbon" : "neon";
  } else if (mode === "high") {
    tier = "neon";
  } else {
    tier = isHard ? "neon" : "hydrogen";
  }

  const envMap = {
    hydrogen: String(env.MODEL_HYDROGEN || "gemini-4-hydrogen").trim(),
    neon: String(env.MODEL_NEON || "gemini-4-neon").trim(),
    carbon: String(env.MODEL_CARBON || "gemini-4-carbon").trim(),
  };

  return {
    mode,
    stage,
    tier,
    modelId: envMap[tier],
  };
}

/**
 * 入力文字数と最大出力トークン数から、実費が絶対に超えない保守的予約額（円）を動的算出する。
 * 日本語 UTF-8 トークン化でも過小にならないよう 1.2 文字 = 1 トークン（上限）で計算する。
 */
export function estimateDynamicReserveJpy(
  tier,
  totalInputChars,
  maxOutputTokens = MAX_OUTPUT_TOKENS,
  usdToJpy = DEFAULT_USD_TO_JPY
) {
  const rate = MODEL_TIER_RATES_USD[tier] || MODEL_TIER_RATES_USD.neon;
  const worstInTok = Math.max(500, Math.ceil(Math.max(0, Number(totalInputChars) || 0) / 1.2));
  const worstOutTok = Math.max(256, Math.min(MAX_OUTPUT_TOKENS_BUILD, Number(maxOutputTokens) || MAX_OUTPUT_TOKENS));
  const usd = (worstInTok / 1_000_000) * rate.inputPerM + (worstOutTok / 1_000_000) * rate.outputPerM;
  const jpy = Math.max(0.2, usd * usdToJpy);
  return Math.ceil(jpy * 100) / 100;
}

export function calculateCostJpy(
  tier,
  inputTokens,
  outputTokens,
  usdToJpy = DEFAULT_USD_TO_JPY,
  fallbackInputChars = 0,
  fallbackOutputChars = 0
) {
  const rate = MODEL_TIER_RATES_USD[tier] || MODEL_TIER_RATES_USD.neon;
  const rawIn = Number(inputTokens) || 0;
  const rawOut = Number(outputTokens) || 0;
  // usageMetadata 欠落時は文字数ベースの保守的フォールバックを使用（0.05円への過小計上を防止）
  const inTok = rawIn > 0 ? rawIn : Math.ceil(Math.max(0, Number(fallbackInputChars) || 0) / 1.5);
  const outTok = rawOut > 0 ? rawOut : Math.ceil(Math.max(0, Number(fallbackOutputChars) || 0) / 1.5);
  const usd = (inTok / 1_000_000) * rate.inputPerM + (outTok / 1_000_000) * rate.outputPerM;
  const jpy = Math.max(0.2, usd * usdToJpy);
  return Math.round(jpy * 10000) / 10000;
}

/**
 * 顧客向けクレジット表示オブジェクトを生成する。
 * 内部原価（円）は絶対に返さない。
 */
export function toCustomerQuotaView(row, month, activeReservedJpy = 0) {
  const baseJpy = Math.max(0, Number(row?.base_limit_jpy ?? DEFAULT_BASE_LIMIT_JPY));
  const bonusJpy = Math.max(0, Number(row?.bonus_jpy ?? 0));
  const usedJpy = Math.max(0, Number(row?.used_jpy ?? 0));
  const reservedJpy = Math.max(0, Number(activeReservedJpy) || 0);
  const totalJpy = baseJpy + bonusJpy;
  const effectiveUsedJpy = usedJpy + reservedJpy;
  const remainingJpy = Math.max(0, totalJpy - effectiveUsedJpy);

  const totalCredits = Math.max(0, Math.round(totalJpy / JPY_PER_CREDIT));
  const reservedCredits = Math.max(0, Math.ceil(reservedJpy / JPY_PER_CREDIT));
  const remainingCredits = Math.max(0, Math.floor(remainingJpy / JPY_PER_CREDIT));
  const usedCredits = Math.max(0, totalCredits - remainingCredits);
  const usedPercent = totalCredits > 0 ? Math.min(100, Math.round((usedCredits / totalCredits) * 100)) : 100;
  const remainingPercent = Math.max(0, 100 - usedPercent);

  return {
    month: String(month || row?.month || ""),
    totalCredits,
    usedCredits,
    reservedCredits,
    remainingCredits,
    usedPercent,
    remainingPercent,
    exhausted: remainingCredits <= 0 || remainingJpy < 0.2,
  };
}

export function jpyFromCredits(credits) {
  const c = Number(credits);
  if (!Number.isFinite(c) || c <= 0) return 0;
  return Math.round(c * JPY_PER_CREDIT * 10000) / 10000;
}

export async function computeSha256Hex(text) {
  const bytes = new TextEncoder().encode(String(text || ""));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * 対象外機能（正式名称で明確に伝える）の2段ブロック定義。
 * - codePatterns: 生成コード（[FILE:...]）内にこれらが出現したら決定的に出力ブロックする。
 * - requestPatterns: ユーザーの要望文検査用（否定表現は除外）。
 */
export const OUT_OF_SCOPE_RULES = Object.freeze([
  {
    id: "payment",
    officialName: "オンライン決済機能（Stripe / PayPal / Square 等の決済 API 連携・PCI DSS 対応）",
    codePatterns: [
      /(?:from\s+["']|require\s*\(\s*["']|import\s+["'])(?:stripe|@stripe\/stripe-js|@paypal\/[^"']*|paypal-checkout|square|payjp)["']/i,
      /["'](?:@stripe\/stripe-js|paypal-checkout|@paypal\/[a-z0-9-]+|square-web-payments)["']/i,
      /https?:\/\/(?:js\.stripe\.com|api\.stripe\.com|checkout\.stripe\.com|api-m\.paypal\.com|www\.paypal\.com\/sdk\/js|connect\.squareup\.com|js\.pay\.jp)/i,
      /\b(?:createCheckoutSession|confirmCardPayment|loadStripe\s*\(|new\s+Stripe\s*\(|Stripe\s*\(|Payjp\s*\(|paypal\.Buttons\s*\()/i,
    ],
    requestPatterns: [
      /\b(?:stripe|paypal|square|payjp|sbpayment|pci\s*dss)\b/i,
      /(?:クレジットカード決済|オンライン決済|決済機能|課金機能|サブスク課金)/,
    ],
  },
  {
    id: "auth",
    officialName: "認証基盤・会員登録・ログイン機能（OAuth 2.0 / OpenID Connect / パスワード認証・セッション管理）",
    codePatterns: [
      /\b(?:supabase\.auth|firebase\/auth|signInWithEmailAndPassword|passport\.authenticate)\b|\bgetAuth\s*\(/i,
      /(?:from\s+["']|require\s*\(\s*["']|import\s+["'])(?:next-auth|@auth0\/[^"']*|@clerk\/[^"']*|clerk-js|passport)["']/i,
      /["'](?:next-auth|@auth0\/[a-z0-9-]+|@clerk\/[a-z0-9-]+|clerk-js)["']/i,
      /https?:\/\/[^\s"'`]+\/oauth2?\/(?:authorize|token)\b/i,
      /(?:action|href|fetch)\s*[=(]\s*["'][^"']*\/oauth2?\/(?:authorize|token)\b/i,
    ],
    requestPatterns: [
      /\b(?:oauth\s*2\.?0?|openid\s*connect|oidc|auth0|cognito|keycloak)\b/i,
      /(?:会員登録|ユーザー登録|会員ログイン|ログイン機能|ログイン画面|ログイン認証|サインイン機能|パスワード認証)/,
    ],
  },
  {
    id: "backend_db",
    officialName: "バックエンドデータベースによる複数人データ共有・リアルタイム同期（PostgreSQL / MySQL / Supabase / Firebase 等）",
    codePatterns: [
      /\b(?:firebase\/firestore|firebase\/database|pg\.Pool)\b|\b(?:initializeApp|getFirestore)\s*\(/i,
      /(?:from\s+["']|require\s*\(\s*["']|import\s+["'])(?:pg|mysql2|mongoose|mongodb|@supabase\/supabase-js|firebase\/firestore|firebase\/database|@prisma\/client)["']/i,
      /["'](?:@supabase\/supabase-js|@prisma\/client|mysql2|mongoose|mongodb)["']/i,
      /https?:\/\/[a-z0-9-]+\.supabase\.co\b/i,
    ],
    requestPatterns: [
      /\b(?:supabase|firebase|firestore|postgresql|postgres|mysql|mongodb|prisma|dynamodb)\b/i,
      /(?:複数人で.*共有|リアルタイム同期|共有データベース|予約管理データベース)/,
    ],
  },
  {
    id: "native_store",
    officialName: "ネイティブモバイルアプリの審査・配布（Apple App Store / Google Play 向け iOS / Android アプリ）",
    codePatterns: [
      /(?:from\s+["']|require\s*\(\s*["']|import\s+["'])(?:react-native|@capacitor\/core)["']/i,
      /["'](?:react-native|@capacitor\/core)["']/i,
      /\bimport\s+(?:['"]package:flutter\/material\.dart['"]|UIKit|SwiftUI|android\.app\.Activity)\b/,
      /\b(?:extends\s+Activity|class\s+\w+\s*:\s*(?:UIViewController|View)\b)/,
    ],
    requestPatterns: [
      /(?:App\s*Store|Google\s*Play|iOSアプリ|Androidアプリ|ネイティブアプリ|ストア公開|ストア審査)/i,
    ],
  },
  {
    id: "infra_dns",
    officialName: "常時稼働バックエンドサーバー構築および独自ドメインの DNS 設定",
    codePatterns: [
      /\b(?:uvicorn\.run|django\.core|flask\.Flask)\b|\b(?:express|fastify)\s*\(\s*\)/,
      /(?:from\s+["']|require\s*\(\s*["']|import\s+["'])(?:express|fastify)["']/i,
      /\b(?:from\s+flask\s+import\s+Flask|gunicorn\s+[a-z0-9_.:-]+)\b/i,
    ],
    requestPatterns: [
      /(?:独自ドメイン.*DNS|DNSレコード設定|常時稼働.*バックエンドサーバー|VPS構築|AWS\s*EC2)/i,
    ],
  },
]);

const NON_EXECUTABLE_DOC_EXT_RE = /\.(?:md|markdown|txt|csv|tsv)$/i;
const NEGATION_TAIL_RE = /(?:は|を)?(?:不要|なし|無し|いらない|使わない|入れない|やめる|対応外|含まない|除外)/;

export function detectOutOfScopeInRequest(text) {
  const src = String(text || "").normalize("NFKC");
  if (!src.trim()) return [];
  const hits = [];
  for (const rule of OUT_OF_SCOPE_RULES) {
    let matched = false;
    for (const re of rule.requestPatterns) {
      const flags = re.flags.includes("g") ? re.flags : `${re.flags}g`;
      const globalRe = new RegExp(re.source, flags);
      for (const m of src.matchAll(globalRe)) {
        const idx = m.index ?? 0;
        const after = src.slice(idx + m[0].length, idx + m[0].length + 18).split(/[\r\n。！？!?]/)[0];
        if (NEGATION_TAIL_RE.test(after)) continue;
        matched = true;
        break;
      }
      if (matched) break;
    }
    if (matched) hits.push(rule);
  }
  return hits;
}

export function detectOutOfScopeInCode(codeText) {
  const src = String(codeText || "");
  if (!src.trim()) return [];
  const hits = [];
  for (const rule of OUT_OF_SCOPE_RULES) {
    if (rule.codePatterns.some((re) => re.test(src))) {
      hits.push(rule);
    }
  }
  return hits;
}

/**
 * AI 応答内の [FILE:path]...[/FILE] ブロック（および途中切れの未閉じ [FILE:path]... 末尾）を検査し、
 * 対象外コードがあれば決定的に検出する（非実行ドキュメントファイルは除外）。
 */
export function scanAiFileBlocksForOutOfScope(aiText) {
  const src = String(aiText || "");
  const fileRe = /\[FILE:([^\]]+)\]([\s\S]*?)\[\/FILE\]/gi;
  const violations = [];
  let lastClosedEnd = 0;
  let m;
  while ((m = fileRe.exec(src)) !== null) {
    lastClosedEnd = m.index + m[0].length;
    const filePath = String(m[1] || "").trim();
    if (NON_EXECUTABLE_DOC_EXT_RE.test(filePath)) continue;
    const body = String(m[2] || "");
    const hits = detectOutOfScopeInCode(body);
    if (hits.length > 0) {
      violations.push({
        filePath,
        rules: hits.map((h) => ({ id: h.id, officialName: h.officialName })),
      });
    }
  }
  const tail = src.slice(lastClosedEnd);
  const unclosedMatch = tail.match(/\[FILE:([^\]]+)\]([\s\S]*)$/i);
  if (unclosedMatch) {
    const filePath = String(unclosedMatch[1] || "").trim();
    if (!NON_EXECUTABLE_DOC_EXT_RE.test(filePath)) {
      const body = String(unclosedMatch[2] || "");
      const hits = detectOutOfScopeInCode(body);
      if (hits.length > 0) {
        violations.push({
          filePath,
          rules: hits.map((h) => ({ id: h.id, officialName: h.officialName })),
          unclosed: true,
        });
      }
    }
  }
  return violations;
}

export function formatOutOfScopeNotice(rules) {
  const uniqueNames = [...new Set((rules || []).map((r) => (typeof r === "string" ? r : r.officialName)).filter(Boolean))];
  if (!uniqueNames.length) return "";
  const lines = uniqueNames.map((n) => `・${n}`).join("\n");
  return (
    "以下の機能は、外部サービスの契約・API 設定・サーバー構築などユーザー様側の操作が必要であり、" +
    "LinQ のみでは完結しないため対応していません。\n\n" +
    lines +
    "\n\nLinQ では、PC 向けブラウザツール・静的 Web サイト・かんたんな PWA（無料公開手順ナビ付き）・専用 AI エージェント一式を作成できます。" +
    "対象外機能を外した構成で進めるか、個別開発として窓口へご相談ください。"
  );
}

/**
 * 利用者個人設定（user_profiles）の許可フィールドと最大文字数定義。
 */
export const PROFILE_FIELDS = Object.freeze({
  industry: 300,
  users_and_approver: 300,
  device_os: 300,
  existing_tools: 300,
  ai_env: 300,
  constraints_memo: 1000,
});

/**
 * 利用者個人設定の入力を正規化する（制御文字除去・前後空白除去・最大文字数制限）。
 * constraints_memo のみ改行（\n）を保持し、それ以外の制御文字は除去する。
 */
export function sanitizeUserProfile(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const out = {};
  for (const [key, maxLen] of Object.entries(PROFILE_FIELDS)) {
    let val = typeof src[key] === "string" ? src[key] : "";
    if (key === "constraints_memo") {
      val = val
        .replace(/\r\n?/g, "\n")
        .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");
    } else {
      val = val.replace(/[\u0000-\u001F\u007F]/g, "");
    }
    out[key] = val.trim().slice(0, maxLen);
  }
  return out;
}
