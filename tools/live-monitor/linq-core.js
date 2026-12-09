/**
 * LinQ Core Gate, Integrity & Security Glue Module (ES Module, zero external deps).
 * Philosophy: Link proven external equipment (Official APIs, MCPs, MIT/Apache-2.0 OSS, Web Crypto SHA-256);
 * keep code strictly as thin, deterministic glue, cushion, and safety hardening.
 * Model IDs and secret patterns live exclusively in docs/security/shared-config.json (compiled into agente-brain.json).
 */

export const EMPTY_MODELS_CONFIG = {
  defaults: {},
  reviewerDefaults: {},
  keyPrefixes: {
    gemini: "AIza",
    claude: "sk-ant-",
    openai: "sk-",
  },
  groups: [],
};

export function createProjectId() {
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  return "proj-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);
}

/**
 * Standard cryptographic SHA-256 via platform Web Crypto API (crypto.subtle).
 */
export async function sha256Hex(input) {
  const bytes = input instanceof Uint8Array ? input : new TextEncoder().encode(String(input ?? ""));
  const subtle = globalThis.crypto && globalThis.crypto.subtle;
  if (!subtle) {
    throw new Error("Web Crypto API (SHA-256) がこの環境で利用できません（HTTPS または localhost で開いてください）。");
  }
  const digest = await subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Deterministic SHA-256 tree digest across all deliverable files (sorted path + byte length + content).
 */
export async function computeFilesDigestSha256(filesMap) {
  if (!filesMap || filesMap.size === 0) return "";
  const enc = new TextEncoder();
  const sorted = [...filesMap.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const parts = [];
  for (const [path, content] of sorted) {
    const str = String(content ?? "");
    const byteLen = enc.encode(str).length;
    parts.push(`${path}\0${byteLen}\0${str}`);
  }
  const hex = await sha256Hex(parts.join("\0\0"));
  return `sha256:${filesMap.size}:${hex}`;
}

const SLOT_SPECS = [
  { key: "users", name: "1. 使う人・人数・決裁者", labelRe: /(?:使う人|利用者|人数|担当|決裁者|対象者|ユーザー)/ },
  { key: "os", name: "2. 端末・OS", labelRe: /(?:端末|OS|パソコン|PC|(?<!AI)環境|Windows|macOS|スマホ)/i },
  { key: "existingTools", name: "3. 既存ツール・連携可否", labelRe: /(?:既存ツール|(?<!AI)ツール|連携|乗り換え|Google|Excel|スプレッドシート|Slack|LINE|メール|CSV|SaaS)/i },
  { key: "aiEnv", name: "4. AI利用の有無", labelRe: /(?:AI利用|AI環境|AI有無|AIツール|Claude|Cursor|Codex|ChatGPT|Gemini|LLM)/i },
  { key: "constraints", name: "5. 導入・権限の制約", labelRe: /(?:導入|権限|制約|インストール|社内規定|制限)/ },
  { key: "data", name: "6. データ・機密・実物見本", labelRe: /(?:データ|機密|個人情報|実物|見本|サンプル|資料|ファイル)/ },
  { key: "volume", name: "7. 頻度・処理量・正確さ基準", labelRe: /(?:頻度|処理量|正確さ|精度|件数|回数|誤差|品質基準)/ },
  { key: "budget", name: "8. 費用上限・予算条件", labelRe: /(?:費用|予算|月額|コスト|料金|課金|上限)/ },
  { key: "schedule", name: "9. 希望時期・進め方（目的・範囲・完了条件）", labelRe: /(?:希望時期|進め方|スケジュール|納期|目的|ゴール|対象範囲|範囲|完了条件|成果物|出力形式)/ },
  { key: "safety", name: "10. 安全・禁止・確認境界", labelRe: /(?:安全|禁止|事前確認|確認境界|非破壊|削除|外部送信|保護|ロールバック)/ },
];

const UNCERTAIN_VALUE_RE =
  /<未記入>|\[未確定\]|(?<!解消・)未確定|\bTODO\b|\bTBD\b|未定|未聴取|未確認|未設定|確認待ち|確認中|確認予定|検討中|調整中|保留|後日|のちほど|後ほど|別途|要相談|相談のうえ|相談して|後で相談|あとで相談|後で決め|あとで決め|追って|これから決め|AI推測|AI推定|分からない|わからない|不明|(?<![ァ-ヶー])仮(?![定名])/;

/**
 * R3-03 / R4-A02 / A-04: Structured 10-slot requirements validator (accepts structured object OR per-line "項目: 確定値" text).
 * Each line can satisfy AT MOST ONE slot and its value must be concrete (>=2 chars) with zero deferred/uncertain wording.
 */
export function validateRequirementsCandidate(rawInput) {
  const errors = [];
  const parsedSlots = {};

  if (rawInput && typeof rawInput === "object" && !Array.isArray(rawInput)) {
    const missing = [];
    for (const slot of SLOT_SPECS) {
      const rawVal = rawInput[slot.key] ?? (slot.key === "schedule" ? rawInput.goal : undefined);
      const val = String(rawVal ?? "").trim();
      if (val.length < 2) {
        missing.push(slot.name);
      } else if (UNCERTAIN_VALUE_RE.test(val)) {
        errors.push(`確定条件『${slot.name}』に未確定・先送り表現が含まれています。`);
      } else {
        parsedSlots[slot.key] = val;
      }
    }
    if (missing.length > 0) {
      errors.push(`確定条件10枠のうち不足している枠があります（${missing.join("、")}）。`);
    }
    return { ok: errors.length === 0, errors, missing, slots: parsedSlots };
  }

  const text = String(rawInput ?? "").trim();
  if (text.length < 80) {
    errors.push("要件本文が空、または短すぎます（確定条件10枠を1項目1行で整理してから承認してください）。");
  }
  if (UNCERTAIN_VALUE_RE.test(text)) {
    errors.push("要件本文に未確定・先送り・推測表現（未定 / 後日決定 / 後で相談 / TODO / AI推測 等）が残っています。");
  }

  // Parse structured lines: "- 項目名: 確定値" or "項目名：確定値" (1 line can satisfy at most 1 slot)
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const usedLineIdx = new Set();
  const missing = [];

  for (const slot of SLOT_SPECS) {
    let matchedVal = "";
    for (let i = 0; i < lines.length; i++) {
      if (usedLineIdx.has(i)) continue;
      const line = lines[i].replace(/^[-*•・\d.\)\]]+\s*/, "").replace(/\*\*/g, "");
      const sepMatch = line.match(/^([^:：]{1,40})\s*[:：]\s*(.+)$/);
      if (!sepMatch) continue;
      const labelPart = sepMatch[1].trim();
      const valPart = sepMatch[2].trim();
      if (!slot.labelRe.test(labelPart)) continue;
      if (valPart.length < 2 || UNCERTAIN_VALUE_RE.test(valPart)) continue;
      usedLineIdx.add(i);
      matchedVal = valPart;
      break;
    }
    if (!matchedVal) {
      missing.push(slot.name);
    } else {
      parsedSlots[slot.key] = matchedVal;
    }
  }

  if (missing.length > 0) {
    errors.push(`確定条件10枠のうち「項目名: 確定値」形式で確定できていない枠があります（${missing.join("、")}）。`);
  }
  return { ok: errors.length === 0, errors, missing, slots: parsedSlots };
}

const REQ_MODIFICATION_INTENT_RE =
  /(?:要件|仕様|条件|対象|範囲|ゴール|完了条件|予算|費用|月額|上限|OS|端末|環境|ツール|機能|人数|決裁|安全|禁止|出力|形式|連携|保存先|納期|時期)[\s\S]{0,28}(?:変更|変え|直し|修正|追加|削っ|やめ|切り替え|見直し|別のに|ではなく|じゃなくて|ではなくて|じゃなく|じゃありません|ではありません|から[^\n。]{1,20}(?:へ|に))|(?:変更|変え|直し|修正|追加|切り替え|見直し)(?:したい|てほしい|してください|ます|たい|お願い)|やっぱり|(?:ではなく|じゃなくて|ではなくて)[^\n。]{1,24}(?:です|にします|にして|お願い|に変更)|(?:Windows|Mac|Linux|スマホ|iPhone|Android|無料|0円|ブラウザ|ローカル)[^。\n]{0,16}(?:向け|用|のみ|だけ)?(?:にし|へ変|に変)/i;

/**
 * R3-04 / C-01: Detect whether a user chat message modifies or corrects requirements after lock
 * without falsely firing on normal "次へ進めてください" progression right after approval.
 */
export function isRequirementChangeMessage(userText, currentStage = "", requirementsLocked = false) {
  const t = String(userText ?? "").trim();
  if (!t) return false;
  if (!requirementsLocked && (currentStage === "hearing" || currentStage === "requirements")) {
    return true;
  }
  return REQ_MODIFICATION_INTENT_RE.test(t);
}

export const SAFE_SPDX_LICENSES = new Set([
  "MIT",
  "Apache-2.0",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "ISC",
  "MPL-2.0",
  "0BSD",
  "Unlicense",
]);

/**
 * R4-A05 / C-2: Check whether an OSS repository candidate has valid repository identity, safe license, active maintenance, and is non-archived.
 */
export function isOssCandidateVetted(repo, nowMs = Date.now()) {
  if (!repo || typeof repo !== "object") return false;
  if (repo.keep === false || repo.archived === true) return false;
  const name = String(repo.name || "").trim();
  const fullName = String(repo.fullName || "").trim();
  const url = String(repo.url || "").trim();
  if (!name || !/^[^/\s]+\/[^/\s]+$/.test(fullName) || !/^https:\/\/github\.com\/[^/\s]+\/[^/\s]+/i.test(url)) {
    return false;
  }
  const spdx = String(repo.license || "").trim();
  if (!SAFE_SPDX_LICENSES.has(spdx)) return false;
  const pushedStr = String(repo.pushedAt || "").trim();
  if (!pushedStr) return false;
  const pushedMs = Date.parse(pushedStr);
  const maxAgeMs = 730 * 24 * 60 * 60 * 1000; // 24 months
  if (!Number.isFinite(pushedMs) || nowMs - pushedMs > maxAgeMs) return false;
  return true;
}

/**
 * R3-01 / R4-04 / R4-A05: Verify genuine external equipment / OSS exploration evidence bound to the CURRENT approved spec
 * and containing at least one vetted (identifiable, safe license, non-archived, maintained) candidate.
 */
export function isExplorationEvidenceValid(evidence, expectedSpecHash = "", expectedSpecVersion = null) {
  if (!evidence || typeof evidence !== "object" || !evidence.verified) return false;
  if (expectedSpecHash && evidence.specHash !== expectedSpecHash) return false;
  if (expectedSpecVersion !== null && expectedSpecVersion !== undefined && evidence.specVersion !== expectedSpecVersion) {
    return false;
  }
  if (evidence.mode === "github_api") {
    return (
      typeof evidence.query === "string" &&
      evidence.query.trim().length > 0 &&
      typeof evidence.verifiedAt === "string" &&
      evidence.verifiedAt.length > 0 &&
      Array.isArray(evidence.repos) &&
      evidence.repos.length > 0 &&
      evidence.repos.some((r) => isOssCandidateVetted(r))
    );
  }
  if (evidence.mode === "standard_only_confirmed") {
    return (
      typeof evidence.verifiedAt === "string" &&
      evidence.verifiedAt.length > 0 &&
      typeof evidence.reason === "string" &&
      evidence.reason.trim().length > 0
    );
  }
  return false;
}

const REVIEW_ZERO_NEGATION_RE =
  /(?:重大(?:な)?欠陥|致命的(?:な)?(?:欠陥|違反)|違反|不合格|修正必須|問題|バグ|不具合|エラー)(?:[:：]|は|が)?\s*(?:0\s*件|0(?![0-9])|なし|ありません|ゼロ|検出されません|見つかりません|出ません|発生しません)/g;
const REVIEW_CONTRADICTION_RE =
  /\[REVIEW:FAIL\]|条件付き合格|合格見込み|仮合格|本番投入不可|重大(?:な)?欠陥|致命的(?:な)?(?:欠陥|違反)|修正必須|要再修正|動作しません|動きません|実行できません|機能しません|起動しません|エラーが出|エラーが発生|クラッシュ|壊れてい|未実装|実装されて(?:いません|いない|ない)|バグがあ|不具合があ|欠陥があ|(?:全体|総合|最終|結論|判定)(?:として|は|：|:|\s)*[^\n。]*?不合格|不合格(?:です|でした|とする|と判定)/i;

/**
 * R4-05 / C-2: Strict AI review verdict evaluation — first line must be exact `[REVIEW:PASS]` with zero caveats or contradicting failure prose.
 */
export function evaluateReviewVerdict(reply) {
  const raw = String(reply ?? "").trim();
  if (!raw) return { passed: false, reason: "レビュー応答が空です", cleanReport: "" };
  const lines = raw.split(/\r?\n/);
  const firstLine = lines[0].trim();
  const restBody = lines.slice(1).join("\n").trim();

  if (!/^\[REVIEW:PASS\]$/i.test(firstLine)) {
    const clean = raw.replace(/^\[REVIEW:(?:PASS|FAIL)\][^\n]*\n?/i, "").trim();
    return {
      passed: false,
      reason: "1行目が単独の `[REVIEW:PASS]` ではありません（括弧打ち消しまたは FAIL 判定）",
      cleanReport: clean || raw,
    };
  }
  const sanitizedBody = restBody.replace(REVIEW_ZERO_NEGATION_RE, "");
  if (REVIEW_CONTRADICTION_RE.test(sanitizedBody)) {
    return {
      passed: false,
      reason: "1行目は PASS ですが本文に重大欠陥・動作不能・不合格・修正必須等の矛盾記述が検出されたため安全側で不合格としました",
      cleanReport: restBody,
    };
  }
  return { passed: true, reason: "", cleanReport: restBody };
}

function _isValidLuhn(digits) {
  let sum = 0;
  let alt = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = digits.charCodeAt(i) - 48;
    if (alt) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    alt = !alt;
  }
  return sum % 10 === 0;
}

/**
 * P1 / B-02: Pre-transmission secret & PII scanner before sending prompts/attachments to external LLM APIs.
 */
export function scanOutboundPromptSecrets(text, sharedSecrets) {
  const findings = [];
  const body = String(text ?? "");
  if (!body) return { safe: true, findings };

  if (sharedSecrets && Array.isArray(sharedSecrets.patterns)) {
    for (const item of sharedSecrets.patterns) {
      try {
        const re = new RegExp(item.regex);
        if (re.test(body)) findings.push(item.label || "秘密情報パターン");
      } catch (_) {}
    }
  }

  const assignRe = (sharedSecrets && sharedSecrets.assignRegex)
    ? new RegExp(sharedSecrets.assignRegex, "ig")
    : /\b[A-Z0-9_]*(?:API_KEY|SECRET_KEY|ACCESS_TOKEN|CLIENT_SECRET|REFRESH_TOKEN|PRIVATE_KEY|PASSWORD)\b\s*[:=]\s*["']?([A-Za-z0-9/+_.-]{16,})["']?/ig;
  const hints = (sharedSecrets && Array.isArray(sharedSecrets.placeholderHints))
    ? sharedSecrets.placeholderHints
    : ["example", "sample", "dummy", "placeholder", "your_", "change_me", "xxxx", "test_"];
  let m;
  while ((m = assignRe.exec(body)) !== null) {
    const val = String(m[1] || "");
    const low = val.toLowerCase();
    if (hints.some((h) => low.includes(h)) || new Set(val.split("")).size <= 2) continue;
    findings.push("秘密情報らしい生値の代入");
    break;
  }

  // Credit card number detection (13-19 digits with Luhn checksum)
  const ccRe = /(?<![0-9])(?:\d[ -]?){13,19}(?![0-9])/g;
  while ((m = ccRe.exec(body)) !== null) {
    const digits = m[0].replace(/[^0-9]/g, "");
    if (digits.length >= 13 && digits.length <= 19 && !/^0+$/.test(digits) && _isValidLuhn(digits)) {
      findings.push("クレジットカード番号形式");
      break;
    }
  }

  // Japanese My Number (12 digits with context keyword)
  if (/(?:マイナンバー|個人番号)[^\n]{0,16}(?<![0-9])\d{4}[-\s]?\d{4}[-\s]?\d{4}(?![0-9])/.test(body)) {
    findings.push("マイナンバー（個人番号）形式");
  }

  // B-02: Personal information (email, Japanese phone number, labeled customer name/address)
  if (/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(body)) {
    findings.push("メールアドレス（個人情報）");
  }
  if (/(?<![0-9])(?:0[789]0[-\s]?\d{4}[-\s]?\d{4}|0\d{1,4}-\d{1,4}-\d{3,4})(?![0-9])/.test(body)) {
    findings.push("電話番号（個人情報）");
  }
  if (/(?:顧客名|氏名|お名前|本名|住所|所在地)\s*[:：]\s*\S+/.test(body)) {
    findings.push("顧客氏名・住所ラベル付き個人情報");
  }

  return { safe: findings.length === 0, findings: [...new Set(findings)] };
}

function _getModelRatesPerMillion(provider, model) {
  const m = String(model || "").toLowerCase();
  const isTopTier = /opus|astra|carbon|pro/.test(m);
  return {
    inRatePerM: isTopTier ? 12.0 : provider === "gemini" ? 1.5 : 3.0,
    outRatePerM: isTopTier ? 45.0 : provider === "gemini" ? 6.0 : 15.0,
  };
}

/**
 * P2 / R4-A06: Estimate per-turn cost (including binary/image attachments) and compute exact cost from API usage metadata when available.
 */
export function estimateTurnCostUsd(provider, model, inputChars, outputChars, binaryAttachmentCount = 0) {
  const inTokens = Math.max(0, Math.ceil(Number(inputChars || 0) / 3)) + Math.max(0, Number(binaryAttachmentCount || 0)) * 1600;
  const outTokens = Math.max(0, Math.ceil(Number(outputChars || 0) / 3));
  const { inRatePerM, outRatePerM } = _getModelRatesPerMillion(provider, model);
  const costUsd = (inTokens / 1_000_000) * inRatePerM + (outTokens / 1_000_000) * outRatePerM;
  return { inTokens, outTokens, costUsd };
}

export function calculateActualCostUsd(provider, model, apiUsage, fallbackInChars, fallbackOutChars, binaryAttachmentCount = 0) {
  if (apiUsage && typeof apiUsage === "object") {
    const inTok = Number(apiUsage.input_tokens ?? apiUsage.prompt_tokens ?? apiUsage.promptTokenCount ?? NaN);
    const outTok = Number(apiUsage.output_tokens ?? apiUsage.completion_tokens ?? apiUsage.candidatesTokenCount ?? NaN);
    if (Number.isFinite(inTok) && Number.isFinite(outTok) && inTok >= 0 && outTok >= 0) {
      const { inRatePerM, outRatePerM } = _getModelRatesPerMillion(provider, model);
      const costUsd = (inTok / 1_000_000) * inRatePerM + (outTok / 1_000_000) * outRatePerM;
      return { inTokens: inTok, outTokens: outTok, costUsd, exact: true };
    }
  }
  return { ...estimateTurnCostUsd(provider, model, fallbackInChars, fallbackOutChars, binaryAttachmentCount), exact: false };
}

/**
 * R4-A06: Enforce hard pre-call budget cap by checking spent + projectedTurnUsd <= budgetUsd BEFORE executing the request.
 */
export function checkProjectBudget(usageState, budgetUsd = 3.0, projectedTurnUsd = 0) {
  const cap = Number(budgetUsd);
  const spent = Number((usageState && usageState.estimatedUsd) || 0);
  const proj = Math.max(0, Number(projectedTurnUsd) || 0);
  if (!Number.isFinite(cap) || cap <= 0) {
    return { allowed: true, spentUsd: spent, projectedTotalUsd: spent + proj, budgetUsd: 0, ratio: 0 };
  }
  const projectedTotal = spent + proj;
  return {
    allowed: spent < cap && projectedTotal <= cap,
    spentUsd: spent,
    projectedTotalUsd: projectedTotal,
    budgetUsd: cap,
    ratio: projectedTotal / cap,
  };
}

/**
 * R3-05: Finalize exact deliverable file map BEFORE review so inspected files == packaged ZIP 100%.
 */
export function ensureDeliverableReadme(filesMap) {
  if (!filesMap || filesMap.size === 0) return filesMap;
  const hasReadme = [...filesMap.keys()].some((k) => String(k).toLowerCase() === "readme.md");
  if (!hasReadme) {
    const list = [...filesMap.keys()].sort().map((p) => `- \`${p}\``).join("\n");
    filesMap.set(
      "README.md",
      `# LinQ Deliverable Package\n\n## 同梱ファイル一覧\n${list}\n`
    );
  }
  return filesMap;
}

const WINDOWS_RESERVED_NAME_RE = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i;

/**
 * R4-09: Cross-OS safe relative path sanitizer (blocks traversal, drive letters, UNC, NUL, Windows reserved names, trailing dot/space).
 */
export function sanitizeFilePath(rawPath) {
  const raw = String(rawPath ?? "").replace(/\\/g, "/").trim();
  if (!raw || raw.includes("\0")) return "";
  if (/^[A-Za-z]:/.test(raw) || raw.startsWith("//")) return "";
  const segs = raw.replace(/^\/+/, "").split("/");
  const clean = [];
  for (const s of segs) {
    if (!s || s === ".") continue;
    if (s === "..") return "";
    if (WINDOWS_RESERVED_NAME_RE.test(s) || /[.\s]$/.test(s)) return "";
    clean.push(s);
  }
  return clean.join("/");
}

/**
 * Mechanical static & structural cushion checks using shared secret patterns + cross-OS path checks + file/dir collision checks + CSP-safe lexical checks.
 */
export function runMechanicalStaticChecks(filesMap, sharedSecrets) {
  const issues = [];
  if (!filesMap || filesMap.size === 0) {
    issues.push("検査対象ファイルが0件です。");
    return issues;
  }
  if (!sharedSecrets || !Array.isArray(sharedSecrets.patterns) || sharedSecrets.patterns.length === 0) {
    issues.push("共通セキュリティ定義（shared-config.json）が未読込のため、機械静的検査を安全停止しました。");
    return issues;
  }

  const compiledSecrets = [];
  for (const item of sharedSecrets.patterns) {
    try {
      compiledSecrets.push([new RegExp(item.regex), item.label]);
    } catch (_) {}
  }

  const assignRe = sharedSecrets.assignRegex
    ? new RegExp(sharedSecrets.assignRegex, "ig")
    : /\b[A-Z0-9_]*(?:API_KEY|SECRET_KEY|ACCESS_TOKEN|CLIENT_SECRET|REFRESH_TOKEN|PRIVATE_KEY|PASSWORD)\b\s*[:=]\s*["']?([A-Za-z0-9/+_.-]{16,})["']?/ig;
  const hints = Array.isArray(sharedSecrets.placeholderHints)
    ? sharedSecrets.placeholderHints
    : ["example", "sample", "dummy", "placeholder", "your_", "change_me", "xxxx", "test_"];

  const gplRe = /\b(?:AGPL|GPLv[23]|GNU General Public License)\b/i;
  const pyShellRe = /\bos\.(?:system|popen)\s*\(|\bshell\s*=\s*True\b/;
  const seenLowerPaths = new Map();
  const parentDirsLower = new Map();

  // C-03: Pre-collect all parent directory prefixes so file vs directory collisions (e.g. "a" and "a/b.txt") are caught
  filesMap.forEach((_content, path) => {
    const norm = String(path ?? "").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
    const parts = norm.split("/").filter(Boolean);
    for (let i = 1; i < parts.length; i++) {
      const pref = parts.slice(0, i).join("/");
      const lowPref = pref.toLowerCase();
      if (!parentDirsLower.has(lowPref)) parentDirsLower.set(lowPref, norm);
    }
  });

  filesMap.forEach((content, path) => {
    const rawPath = String(path ?? "");
    const norm = rawPath.replace(/\\/g, "/");
    if (
      !rawPath ||
      rawPath.includes("\0") ||
      rawPath.includes("\\") ||
      norm.startsWith("/") ||
      /^[A-Za-z]:/.test(norm) ||
      norm.split("/").includes("..")
    ) {
      issues.push(`${rawPath || "(空パス)"}: 危険なファイルパス（絶対パス・ドライブ指定・パストラバーサル）を検出`);
    } else {
      for (const seg of norm.split("/").filter(Boolean)) {
        if (WINDOWS_RESERVED_NAME_RE.test(seg) || /[.\s]$/.test(seg)) {
          issues.push(`${rawPath}: Windows 非互換パス（予約名または末尾ドット/空白）を検出`);
          break;
        }
      }
      const low = norm.toLowerCase();
      if (seenLowerPaths.has(low) && seenLowerPaths.get(low) !== norm) {
        issues.push(`${rawPath}: 大文字・小文字を区別しないOSで衝突するパスを検出 (${seenLowerPaths.get(low)})`);
      } else {
        seenLowerPaths.set(low, norm);
      }
      if (parentDirsLower.has(low)) {
        issues.push(`${rawPath}: ファイル名とディレクトリ名が衝突する展開不能パスを検出 (${parentDirsLower.get(low)})`);
      }
    }

    const text = String(content ?? "");
    if (!text.trim()) {
      issues.push(`${path}: ファイル内容が空です`);
      return;
    }
    for (const [re, label] of compiledSecrets) {
      if (re.test(text)) issues.push(`${path}: ${label} の直書きを検出`);
    }
    assignRe.lastIndex = 0;
    let m;
    while ((m = assignRe.exec(text)) !== null) {
      const val = String(m[1] || "");
      const low = val.toLowerCase();
      if (hints.some((h) => low.includes(h))) continue;
      if (new Set(val.split("")).size <= 2) continue;
      issues.push(`${path}: 秘密情報らしい生値の代入を検出`);
      break;
    }

    // Do not falsely flag Markdown/plain-text architecture notes documenting "rejected due to AGPL/GPL";
    // still enforce strictly on LICENSE/COPYING files, manifests, and all source/HTML files.
    const baseName = path.split("/").pop() || "";
    const isDocProse = /\.(md|txt)$/i.test(baseName) && !/^(?:LICENSE|COPYING)/i.test(baseName);
    if (!isDocProse && gplRe.test(text)) {
      issues.push(`${path}: GPL/AGPL ライセンス表記を検出（同梱基準違反）`);
    }

    if (/\.json$/i.test(path)) {
      try {
        const parsed = JSON.parse(text);
        if (/(?:^|\/)mcp-config\.json$/i.test(path)) {
          if (!parsed || typeof parsed.mcpServers !== "object" || !Object.keys(parsed.mcpServers).length) {
            issues.push(`${path}: mcpServers 定義が空または不正です`);
          }
          const unpinned = text.match(/workspace-mcp(?!==\d+\.\d+\.\d+)/);
          if (unpinned) issues.push(`${path}: workspace-mcp のバージョンが ==X.Y.Z で厳密固定されていません`);
        }
      } catch (e) {
        issues.push(`${path}: JSON構文エラー (${e.message})`);
      }
    }

    if (/\.(js|mjs|cjs)$/i.test(path)) {
      const balanceErr = checkBracketAndStringBalance(text, true);
      if (balanceErr) {
        issues.push(`${path}: JS括弧・引用符の不整合 (${balanceErr})`);
      }
    }

    if (/\.html?$/i.test(path)) {
      if (!/<html[\s>]/i.test(text) || !/<\/html>/i.test(text)) {
        issues.push(`${path}: HTMLの基本構造（<html>...</html>）が不完全です`);
      }
      const scriptRe = /<script(?![^>]*\btype\s*=\s*["'](?:importmap|application\/json|application\/ld\+json)["'])(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/ig;
      let sm;
      while ((sm = scriptRe.exec(text)) !== null) {
        const balanceErr = checkBracketAndStringBalance(sm[1], true);
        if (balanceErr) {
          issues.push(`${path}: インライン <script> のJS括弧・引用符の不整合 (${balanceErr})`);
        }
      }
    }

    if (/\.py$/i.test(path)) {
      const nonCommentPy = text
        .split("\n")
        .map((ln) => (ln.trimStart().startsWith("#") ? "" : ln))
        .join("\n");
      if (pyShellRe.test(nonCommentPy)) {
        issues.push(`${path}: 危険なシェル実行（os.system / os.popen / shell=True）を検出`);
      }
      const balanceErr = checkBracketAndStringBalance(text, false);
      if (balanceErr) issues.push(`${path}: Python括弧・引用符の不整合（${balanceErr}）`);
    }
  });

  return issues;
}

const JS_REGEX_PREFIX_WORDS = new Set([
  "return", "case", "throw", "typeof", "void", "delete", "in", "of", "instanceof", "new", "yield", "await", "else", "do",
]);
const JS_REGEX_PREFIX_CHARS = new Set(["(", "[", "{", ",", ";", ":", "=", "!", "&", "|", "?", "+", "-", "*", "%", "^", "~", "<", ">"]);

/**
 * CSP-safe lexical bracket, quote, comment, and JS regex literal balance checker (works identically in Node and strict-CSP browsers).
 */
export function checkBracketAndStringBalance(src, isJsLike = false) {
  const stack = [];
  const pairs = { "(": ")", "[": "]", "{": "}" };
  const closers = new Set([")", "]", "}"]);
  let lastSigChar = "";
  let lastWord = "";
  let i = 0;
  const n = src.length;

  while (i < n) {
    const c = src[i];

    if (/\s/.test(c)) {
      i++;
      continue;
    }

    if (!isJsLike && c === "#") {
      while (i < n && src[i] !== "\n") i++;
      continue;
    }

    if (isJsLike && c === "/" && src[i + 1] === "/") {
      i += 2;
      while (i < n && src[i] !== "\n") i++;
      continue;
    }

    if (isJsLike && c === "/" && src[i + 1] === "*") {
      const end = src.indexOf("*/", i + 2);
      if (end < 0) return "閉じられていないブロックコメント (/*) があります";
      i = end + 2;
      continue;
    }

    // JS regular expression literal /pattern/flags
    if (
      isJsLike &&
      c === "/" &&
      src[i + 1] !== "/" &&
      src[i + 1] !== "*" &&
      (lastSigChar === "" || JS_REGEX_PREFIX_CHARS.has(lastSigChar) || JS_REGEX_PREFIX_WORDS.has(lastWord))
    ) {
      i++;
      let inCharClass = false;
      let closedRegex = false;
      while (i < n) {
        const rc = src[i];
        if (rc === "\n" || rc === "\r") break;
        if (rc === "\\") {
          i += 2;
          continue;
        }
        if (rc === "[") inCharClass = true;
        else if (rc === "]" && inCharClass) inCharClass = false;
        else if (rc === "/" && !inCharClass) {
          i++;
          while (i < n && /[a-z]/i.test(src[i])) i++;
          closedRegex = true;
          break;
        }
        i++;
      }
      if (!closedRegex) return "閉じられていない正規表現リテラル (/) があります";
      lastSigChar = "/";
      lastWord = "";
      continue;
    }

    if (c === "'" || c === '"' || (isJsLike && c === "`")) {
      const triple = !isJsLike && src.slice(i, i + 3) === c + c + c;
      const q = triple ? c + c + c : c;
      const allowMultiline = triple || (isJsLike && c === "`");
      i += q.length;
      let closed = false;
      while (i < n) {
        if (src[i] === "\\") {
          i += 2;
          continue;
        }
        if (!allowMultiline && (src[i] === "\n" || src[i] === "\r")) break;
        if (src.slice(i, i + q.length) === q) {
          i += q.length;
          closed = true;
          break;
        }
        i++;
      }
      if (!closed) return "閉じられていない文字列リテラルがあります";
      lastSigChar = '"';
      lastWord = "";
      continue;
    }

    if (/[A-Za-z_$]/.test(c)) {
      const start = i;
      i++;
      while (i < n && /[A-Za-z0-9_$]/.test(src[i])) i++;
      lastWord = src.slice(start, i);
      lastSigChar = lastWord[lastWord.length - 1];
      continue;
    }

    if (pairs[c]) {
      stack.push(pairs[c]);
    } else if (closers.has(c)) {
      const expected = stack.pop();
      if (expected !== c) return `括弧の対応不一致 ('${c}')`;
    }

    lastSigChar = c;
    lastWord = "";
    i++;
  }

  if (stack.length > 0) return `閉じられていない括弧があります ('${stack[stack.length - 1]}')`;
  return "";
}

/**
 * 6.3: Prevent accidental cross-provider API key transmission across ALL save, fetch, chat, and review paths.
 */
export function doesApiKeyMatchProvider(provider, apiKey, keyPrefixes = EMPTY_MODELS_CONFIG.keyPrefixes) {
  const k = String(apiKey ?? "").trim();
  if (!k) return false;
  const pfx = keyPrefixes || EMPTY_MODELS_CONFIG.keyPrefixes;
  if (provider === "gemini") return k.startsWith(pfx.gemini || "AIza");
  if (provider === "claude") return k.startsWith(pfx.claude || "sk-ant-");
  if (provider === "openai") return k.startsWith(pfx.openai || "sk-") && !k.startsWith(pfx.claude || "sk-ant-");
  return true;
}

/**
 * M3: Resolve independent reviewer provider, model, and API key cleanly separated from builder (never downgrading top models).
 */
export function resolveReviewerConfig(saved, sharedModels = EMPTY_MODELS_CONFIG) {
  const revDefaults = (sharedModels && sharedModels.reviewerDefaults) || {};
  const defaults = (sharedModels && sharedModels.defaults) || {};

  const builderProvider = saved.provider || "gemini";
  const builderModel = saved.model || defaults[builderProvider] || "";

  const useSeparateProvider = Boolean(saved.reviewProvider && saved.reviewProvider !== "same");
  const provider = useSeparateProvider ? saved.reviewProvider : builderProvider;
  const key = useSeparateProvider ? (saved.reviewKey || "") : (saved.key || "");
  const baseUrl = useSeparateProvider ? (saved.reviewBaseUrl || saved.baseUrl || "") : (saved.baseUrl || "");

  const model = (saved.reviewModel || "").trim() || revDefaults[provider] || defaults[provider] || builderModel;

  const isSeparateProvider = provider !== builderProvider;
  const isDistinctModel = Boolean(isSeparateProvider || (model && builderModel && model !== builderModel));
  const modeLabel = isSeparateProvider
    ? `別プロバイダ独立検証（${provider} / ${model || "未設定"}）`
    : isDistinctModel
      ? `別モデル分離検証（${model}）`
      : `同一モデル別文脈検証（${model || "未設定"} ※別プロバイダ設定を推奨）`;

  return {
    provider,
    model,
    key,
    baseUrl,
    isSeparateProvider,
    isDistinctModel,
    modeLabel,
  };
}

// Zero-Dependency Standard ZIP Builder (STORE method + IEEE CRC-32 + UTF-8 flag)
const CRC32_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[i] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function buildStandardZipBytes(entries) {
  const enc = new TextEncoder();
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  entries.forEach(({ path, content }) => {
    const nameBytes = enc.encode(path);
    const dataBytes = content instanceof Uint8Array ? content : enc.encode(String(content ?? ""));
    const crc = crc32(dataBytes);
    const len = dataBytes.length;

    const lh = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(lh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, 0, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, len, true);
    lv.setUint32(22, len, true);
    lv.setUint16(26, nameBytes.length, true);
    lh.set(nameBytes, 30);
    localParts.push(lh, dataBytes);

    const ch = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(ch.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, len, true);
    cv.setUint32(24, len, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    ch.set(nameBytes, 46);
    centralParts.push(ch);

    offset += lh.length + dataBytes.length;
  });

  const centralSize = centralParts.reduce((s, p) => s + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);

  const totalLen = offset + centralSize + eocd.length;
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const part of [...localParts, ...centralParts, eocd]) {
    out.set(part, pos);
    pos += part.length;
  }
  return out;
}
