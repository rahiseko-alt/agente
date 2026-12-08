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

/**
 * R3-03: Validate requirements text BEFORE allowing human approval button to lock requirements.
 */
export function validateRequirementsCandidate(rawText) {
  const text = String(rawText ?? "").trim();
  const errors = [];
  if (text.length < 60) {
    errors.push("要件本文が空、または短すぎます（確定条件を整理してから承認してください）。");
  }
  const unresolvedRe = /<未記入>|\[未確定\]|(?<!解消・)未確定事項あり|\bTODO\b|\bTBD\b|未聴取|確認待ち/;
  if (unresolvedRe.test(text)) {
    errors.push("要件本文に未確定・未記入の項目（<未記入> / [未確定] / TODO 等）が残っています。");
  }
  const dimensions = [
    { name: "使う人・対象", re: /使う人|利用者|人数|担当|先生|社員|顧客|対象|決裁/ },
    { name: "環境・OS・AI有無", re: /Windows|Mac|スマホ|ブラウザ|PC|端末|OS|Claude|Cursor|Codex|ChatGPT|Gemini|AI|GAS|HTML|SaaS/i },
    { name: "範囲・ゴール・完了条件", re: /目的|ゴール|範囲|完了|機能|できること|出力|手順|導入/ },
    { name: "費用・予算条件", re: /費用|円|無料|予算|月額|コスト|プラン|課金/ },
    { name: "安全・禁止・確認境界", re: /安全|禁止|確認|削除|送信|機密|個人情報|読み取り専用|保護|上書き/ },
  ];
  const missing = dimensions.filter((d) => !d.re.test(text)).map((d) => d.name);
  if (missing.length > 1) {
    errors.push(`確定条件の必須観点（${missing.join("・")}）が本文に不足しています。`);
  }
  return { ok: errors.length === 0, errors };
}

const REQ_MODIFICATION_INTENT_RE =
  /(?:要件|仕様|条件|対象|範囲|ゴール|完了条件|予算|費用|月額|OS|端末|環境|ツール|機能|人数|決裁|安全|禁止|出力|形式|連携|保存先)[\s\S]{0,24}(?:変更|変え|直し|修正|追加|削っ|やめ|切り替え|見直し|別のに)|(?:変更|変え|直し|修正|追加|切り替え|見直し)(?:したい|てほしい|してください|ます|たい|お願い)|やっぱり|(?:Windows|Mac|Linux|スマホ|iPhone|Android|無料|0円|ブラウザ|ローカル)[^。\n]{0,16}(?:向け|用|のみ|だけ)?(?:にし|へ変|に変)/i;

/**
 * R3-04: Detect whether a user chat message modifies requirements after lock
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

/**
 * R3-01: Verify genuine external equipment / OSS exploration evidence (AI [PARTS:] alone NEVER passes).
 */
export function isExplorationEvidenceValid(evidence) {
  if (!evidence || typeof evidence !== "object" || !evidence.verified) return false;
  if (evidence.mode === "github_api") {
    return (
      typeof evidence.query === "string" &&
      evidence.query.trim().length > 0 &&
      typeof evidence.verifiedAt === "string" &&
      evidence.verifiedAt.length > 0 &&
      Array.isArray(evidence.repos) &&
      evidence.repos.length > 0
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

/**
 * R3-05: Finalize exact deliverable file map BEFORE review so inspected files == packaged ZIP 100%.
 */
export function ensureDeliverableReadme(filesMap) {
  if (!filesMap || filesMap.size === 0) return filesMap;
  if (!filesMap.has("README.md")) {
    const list = [...filesMap.keys()].sort().map((p) => `- \`${p}\``).join("\n");
    filesMap.set(
      "README.md",
      `# LinQ Deliverable Package\n\n## 同梱ファイル一覧\n${list}\n`
    );
  }
  return filesMap;
}

export function sanitizeFilePath(rawPath) {
  const raw = String(rawPath ?? "").replace(/\\/g, "/").trim();
  if (!raw || raw.includes("\0")) return "";
  const segs = raw.replace(/^\/+/, "").split("/");
  if (segs.some((s) => s === "..")) return "";
  return segs.filter((s) => s && s !== ".").join("/");
}

/**
 * Mechanical static & structural cushion checks using shared secret patterns + CSP-safe syntax validators.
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

  filesMap.forEach((content, path) => {
    if (!path || path.includes("..") || path.startsWith("/") || path.includes("\\")) {
      issues.push(`${path || "(空パス)"}: 危険なファイルパス（パストラバーサル）を検出`);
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
        issues.push(`${path}: JS構文エラー (${balanceErr})`);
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
          issues.push(`${path}: インライン <script> のJS構文エラー (${balanceErr})`);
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
      if (balanceErr) issues.push(`${path}: Python構文エラー（${balanceErr}）`);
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
