/**
 * LinQ Core Gate, Structural Contract, Integrity & Security Glue Module (ES Module, zero external deps).
 * Philosophy (ADR-0007 / ADR-0008):
 *   - Link proven external equipment (Official APIs, MCPs, MIT/Apache-2.0 OSS, Web Crypto SHA-256).
 *   - Enforce structural domain contracts, semantic spec-diffing, atomic state isolation, and real token syntax parsing
 *     instead of fragile keyword blacklists.
 */

import {
  checkJavaScriptSyntax,
  checkPythonSyntax,
} from "./linq-syntax.js";

export { checkJavaScriptSyntax, checkPythonSyntax };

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

export const SAFE_PROJECT_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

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
 * A-03 / C-3: Single-source canonical 10 requirement slots with positive domain-meaning anchors
 * (synced with docs/security/shared-config.json `requirementSlots`).
 */
export const CANONICAL_SLOT_SPECS = [
  {
    index: 1,
    key: "users",
    name: "使う人・人数・決裁者",
    labelRe: /(?:使う人|利用者|人数|担当|決裁者|対象者|ユーザー)/,
    anchorRe: /(?:\d+\s*(?:名|人|社|部署|チーム)|[一二三四五六七八九十]+\s*(?:名|人)|個人|本人|ひとり|1人|一人|担当|チーム|スタッフ|社員|従業員|経営|代表|社長|オーナー|顧客|クリエーター|クリエイター|決裁)/i,
  },
  {
    index: 2,
    key: "os",
    name: "端末・OS",
    labelRe: /(?:端末|OS|パソコン|PC|(?<!AI)環境|Windows|macOS|スマホ)/i,
    anchorRe: /(?:Windows|Mac|macOS|Linux|Ubuntu|Debian|iOS|iPhone|iPad|Android|Chromebook|ChromeOS|PC|パソコン|ブラウザ|スマホ|スマートフォン|タブレット|デスクトップ|ノート)/i,
  },
  {
    index: 3,
    key: "existingTools",
    name: "既存ツールと乗り換え・連携可否",
    labelRe: /(?:既存ツール|(?<!AI)ツール|連携|乗り換え|Google|Excel|スプレッドシート|Slack|LINE|メール|CSV|SaaS)/i,
    anchorRe: /(?:Google|Drive|ドライブ|ドキュメント|スプレッドシート|Excel|エクセル|CSV|TSV|Slack|LINE|Chatwork|チャットワーク|Teams|Zoom|Notion|kintone|Premiere|ブラウザ|エディタ|メール|Gmail|カレンダー|SaaS|アプリ|ソフト|連携|乗り換え|そのまま|使っていない|未使用|なし)/i,
  },
  {
    index: 4,
    key: "aiEnv",
    name: "AI利用の有無",
    labelRe: /(?:AI利用|AI環境|AI有無|AIツール|Claude|Cursor|Codex|ChatGPT|Gemini|LLM)/i,
    anchorRe: /(?:Claude|Cursor|Codex|ChatGPT|Gemini|Antigravity|Copilot|OpenAI|Anthropic|LLM|API|CLI|ブラウザ|チャット|ローカル|使わない|不使用|未導入|利用しない|使っていない|利用あり|利用中)/i,
  },
  {
    index: 5,
    key: "constraints",
    name: "導入・権限の制約",
    labelRe: /(?:導入|権限|制約|インストール|社内規定|制限)/,
    anchorRe: /(?:可能|不可|不要|必要|禁止|制限|権限|管理者|ブラウザのみ|インストール|導入|標準|無料|自由|社内|情シス|許可|ローカル|クラウド|制約なし|制限なし)/i,
  },
  {
    index: 6,
    key: "data",
    name: "データ・機密と実物見本の有無",
    labelRe: /(?:データ|機密|個人情報|実物|見本|サンプル|資料|ファイル)/,
    anchorRe: /(?:個人情報|機密|社外秘|秘密|匿名|ダミー|サンプル|見本|実物|公開|非公開|未公開|顧客|資料|ファイル|動画|音声|字幕|SRT|CSV|PDF|テキスト|画像|外部送信|含まない|含む|あり|なし|無し)/i,
  },
  {
    index: 7,
    key: "volume",
    name: "頻度・処理量と正確さ基準",
    labelRe: /(?:頻度|処理量|正確さ|精度|件数|回数|誤差|品質基準)/,
    anchorRe: /(?:\d+|毎日|毎週|毎月|年間|日次|週次|月次|随時|都度|件|回|本|枚|行|文字|時間|分|秒|%|％|誤り|ミス|エラー|ゼロ|0件|目視|正確|精度|一致|基準)/i,
  },
  {
    index: 8,
    key: "budget",
    name: "費用の条件（月額上限・初期目安）",
    labelRe: /(?:費用|予算|月額|コスト|料金|課金|上限)/,
    anchorRe: /(?:\d[\d,]*\s*(?:円|万円|千円|ドル|USD)|[¥￥$]\s*\d+|無料|無償|0円|ゼロ円|既存プラン|既存契約|追加費用なし|追加コストなし)/i,
  },
  {
    index: 9,
    key: "schedule",
    name: "希望時期・進め方",
    labelRe: /(?:希望時期|進め方|スケジュール|納期|目的|ゴール|対象範囲|範囲|完了条件)/,
    anchorRe: /(?:MVP|段階|試作|小さく|スモール|一区切り|今すぐ|即時|即日|今週|今月|来週|来月|年内|\d+\s*(?:日|週|週間|か月|ヶ月|カ月|月)|\d{4}[-/年]\d{1,2}|まず|テスト|検証|本運用)/i,
  },
  {
    index: 10,
    key: "safety",
    name: "安全・禁止事項",
    labelRe: /(?:安全|禁止|事前確認|確認境界|非破壊|削除|外部送信|保護|ロールバック)/,
    anchorRe: /(?:削除|上書き|送信|公開|共有|確定|確認|承認|許可|読み取り専用|非破壊|別名|保存しない|複製しない|禁止|遮断|停止|バックアップ|ロールバック|切り戻し|下書き)/i,
  },
];

// Structural deferred / delegated / uncertain morphology (catches any "〜次第", "〜待ち", "〜中", delegation, etc.)
const DEFERRED_OR_UNCERTAIN_STRUCT_RE =
  /(?:決ま|確定|分か|わか|判明|揃|そろ|固ま|まとま)[りる]次第|次第(?:決定|連絡|共有|確定|相談)?|(?:確認|検討|調整|相談|調査|稟議|見積(?:もり)?|承認|選定|協議|ヒアリング)(?:中|待ち|予定|の上|のうえ|次第|後)|<未記入>|\[未確定\]|(?<!解消・)未確定|\bTODO\b|\bTBD\b|\bN\/?A\b|未定|未聴取|未確認|未設定|未実施|実施予定|保留|後日|のちほど|後ほど|別途|要相談|相談のうえ|相談して|後で相談|あとで相談|後で決め|あとで決め|追って|これから決め|AI推測|AI推定|一般論で代用|聞き取り省略|分からない|わからない|不明|おまかせ|お任せ|一任(?:します)?|適当(?:に|で)?|何でも(?:よい|いい|可)|どちらでも(?:よい|いい|可)|不問|同上|上記(?:参照|と同じ|の通り)|(?<![ァ-ヶー])仮(?![定名])/i;

// Bare meta-status / placeholder tokens that carry no concrete requirement specification on their own
const BARE_META_STATUS_RE =
  /^(?:確認済(?:み)?|合意済(?:み)?|承認済(?:み)?|聴取済(?:み)?|入力済(?:み)?|設定済(?:み)?|記入済(?:み)?|確定済(?:み)?|完了|済(?:み)?|OK|ＯＫ|Yes|YES|はい|了解|承知(?:しました)?|問題なし|異議なし|特になし|なし|無し|あり|有り|同じ|同様|[-ー―‐_./／\\?？!！*＊・\s]+)$/i;

// 第8回監査 C-2 / 第9回監査 R9-C03: question-form / candidate / tentative / conditional values are NOT agreed requirements
// (e.g. "営業担当3名ですか？", "Excel CSVを候補とする", "無料0円ですか？", "月500円ならよい"). Applied per slot value only.
export const TENTATIVE_OR_QUESTION_RE =
  /[?？]|(?:です|ます|でしょう|ません)か(?![A-Za-z0-9一-龯ぁ-んァ-ヶ])|でしょうか|かな(?:[。．、\s]|$)|かもしれ|かも(?:[。．、\s]|$)|候補|案として|見込み|たぶん|多分|おそらく|恐らく|と思(?:う|います|われ)|予想|できれば|なるべく|想定|(?:なら|であれば|だったら)(?:よい|良い|いい|可|OK|ＯＫ|大丈夫)/i;

function _compileSlotSpecs(customSlotSpecs) {
  if (!Array.isArray(customSlotSpecs) || customSlotSpecs.length !== 10) {
    return CANONICAL_SLOT_SPECS;
  }
  return customSlotSpecs.map((s, idx) => {
    const fallback = CANONICAL_SLOT_SPECS[idx];
    return {
      index: s.index || fallback.index,
      key: s.key || fallback.key,
      name: s.name || fallback.name,
      labelRe: s.labelRe instanceof RegExp ? s.labelRe : new RegExp(s.labelRegex || fallback.labelRe.source, "i"),
      anchorRe: s.anchorRe instanceof RegExp ? s.anchorRe : new RegExp(s.anchorRegex || fallback.anchorRe.source, "i"),
    };
  });
}

function _validateSingleSlotValue(val, slot) {
  const trimmed = String(val ?? "").trim();
  if (trimmed.length < 2) {
    return { ok: false, reason: "empty" };
  }
  if (BARE_META_STATUS_RE.test(trimmed)) {
    return { ok: false, reason: `『${slot.name}』が状態語のみ（"${trimmed}"）で具体的な確定条件になっていません` };
  }
  if (DEFERRED_OR_UNCERTAIN_STRUCT_RE.test(trimmed)) {
    return { ok: false, reason: `『${slot.name}』に未確定・先送り・委任表現が含まれています` };
  }
  if (TENTATIVE_OR_QUESTION_RE.test(trimmed)) {
    return { ok: false, reason: `『${slot.name}』が質問形・候補・推測の表現（〜ですか？／候補／想定 等）で、本人が合意した確定値になっていません` };
  }
  if (!slot.anchorRe.test(trimmed)) {
    return { ok: false, reason: `『${slot.name}』に該当分野の具体的な確定値（人数/OS/ツール/金額/安全条件等）が記載されていません` };
  }
  return { ok: true, value: trimmed };
}

function _enforceCrossSlotDiversity(parsedSlots, errors) {
  const vals = Object.values(parsedSlots).map((v) => String(v).trim().toLowerCase());
  if (vals.length < 10) return;
  const counts = new Map();
  for (const v of vals) {
    counts.set(v, (counts.get(v) || 0) + 1);
  }
  const maxDup = Math.max(...counts.values());
  if (counts.size < 7 || maxDup >= 3) {
    errors.push("複数の確定条件枠に同一文言が使い回されており、各枠固有の確定値になっていません。");
  }
}

/**
 * ADR-0008 / C-3: Structural 10-slot requirements contract validator.
 * Enforces: (1) all 10 distinct slots present, (2) zero deferred/delegated/meta-status placeholders,
 * (3) per-slot positive domain-meaning anchor, and (4) cross-slot value diversity.
 */
export function validateRequirementsCandidate(rawInput, customSlotSpecs = null) {
  const specs = _compileSlotSpecs(customSlotSpecs);
  const errors = [];
  const missing = [];
  const parsedSlots = {};

  if (rawInput && typeof rawInput === "object" && !Array.isArray(rawInput)) {
    let totalChars = 0;
    for (const slot of specs) {
      const rawVal = rawInput[slot.key];
      const check = _validateSingleSlotValue(rawVal, slot);
      if (!check.ok) {
        if (check.reason === "empty") missing.push(`${slot.index}. ${slot.name}`);
        else errors.push(check.reason);
      } else {
        parsedSlots[slot.key] = check.value;
        totalChars += check.value.length;
      }
    }
    if (missing.length > 0) {
      errors.push(`確定条件10枠のうち不足している枠があります（${missing.join("、")}）。`);
    }
    if (errors.length === 0 && totalChars < 50) {
      errors.push("確定条件の記載内容が短すぎます。各枠の具体的な条件を記載してください。");
    }
    _enforceCrossSlotDiversity(parsedSlots, errors);
    return { ok: errors.length === 0, errors, missing, slots: parsedSlots };
  }

  const text = String(rawInput ?? "").trim();
  if (text.length < 80) {
    errors.push("要件本文が空、または短すぎます（確定条件10枠を1項目1行で具体的に整理してから承認してください）。");
  }
  if (DEFERRED_OR_UNCERTAIN_STRUCT_RE.test(text)) {
    errors.push("要件本文に未確定・先送り・委任・推測表現（決まり次第 / 後日決定 / 検討中 / おまかせ / TODO / AI推測 等）が残っています。");
  }

  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const usedLineIdx = new Set();

  for (const slot of specs) {
    let matchedVal = "";
    let lastRejectReason = "";
    for (let i = 0; i < lines.length; i++) {
      if (usedLineIdx.has(i)) continue;
      const line = lines[i].replace(/^[-*•・\d.\)\]]+\s*/, "").replace(/\*\*/g, "").replace(/`/g, "");
      const sepMatch = line.match(/^([^:：]{1,48})\s*[:：]\s*(.+)$/);
      if (!sepMatch) continue;
      const labelPart = sepMatch[1].trim();
      let valPart = sepMatch[2].trim();
      // Strip optional `[本人確認]` prefix when validating flow_gate-formatted lines
      valPart = valPart.replace(/^\[本人確認\]\s*/, "").trim();
      if (!slot.labelRe.test(labelPart)) continue;
      const check = _validateSingleSlotValue(valPart, slot);
      if (!check.ok) {
        if (check.reason !== "empty") lastRejectReason = check.reason;
        continue;
      }
      usedLineIdx.add(i);
      matchedVal = check.value;
      break;
    }
    if (!matchedVal) {
      missing.push(`${slot.index}. ${slot.name}`);
      if (lastRejectReason) errors.push(lastRejectReason);
    } else {
      parsedSlots[slot.key] = matchedVal;
    }
  }

  if (missing.length > 0) {
    errors.push(`確定条件10枠のうち「項目名: 具体的な確定値」を満たしていない枠があります（${missing.join("、")}）。`);
  }
  _enforceCrossSlotDiversity(parsedSlots, errors);
  return { ok: errors.length === 0, errors: [...new Set(errors)], missing, slots: parsedSlots };
}

const REQ_EXPLICIT_CHANGE_RE =
  /(?:要件|仕様|条件|対象|範囲|ゴール|完了条件|予算|費用|月額|上限|料金|コスト|OS|端末|パソコン|PC|環境|ツール|連携|乗り換え|AI|モデル|権限|制約|インストール|データ|個人情報|機密|サンプル|見本|頻度|件数|精度|利用者|使う人|ユーザー|担当|人数|決裁|安全|禁止|出力|形式|保存先|納期|時期|スケジュール)[\s\S]{0,60}?(?:変更|変え|直し|修正|追加|削っ|削除|やめ|切り替え|見直し|別のに|ではなく|じゃなくて|ではなくて|じゃなく|じゃありません|ではありません|から[^\n。]{1,28}(?:へ|に))|(?:変更|変え|直し|修正|追加|切り替え|見直し)(?:したい|てほしい|してください|ます|たい|お願い)|やっぱり|やはり|(?:ではなく|じゃなくて|ではなくて)[^\n。]{1,28}(?:です|にします|にして|お願い|に変更)/i;

// Pure progression / execution commands that should NOT falsely invalidate locked requirements
const PURE_PROGRESSION_ONLY_RE =
  /^(?:では|それでは|じゃあ|はい[、。\s]*)?(?:次(?:の[\s\S]{0,16}?(?:工程|ステップ|段階))?(?:へ|に)?進[めみん]|続[けき]|お願い(?:します|いたします)?|進めて(?:ください)?|始めて(?:ください)?|検索(?:して|を実行)|探して|設計して|計画(?:して|を出して)|構築(?:して|へ進んで)|実装(?:して|を開始)|作って(?:ください)?|ファイルを(?:生成|出力)して|独立レビュー(?:して|を実行)|レビュー(?:して|お願い)|OKです|了解です|問題ありません|そのままで大丈夫です)[。！!？?\s]*$/i;

const DELIVERABLE_FORMATS_SRC =
  "PDF|Excel|エクセル|xlsx|CSV|Word|ワード|docx|HTML|ZIP|SRT|PowerPoint|パワポ|pptx|Markdown|マークダウン|テキスト|txt|JSON|PNG|JPE?G|MP4|MOV|Googleドキュメント|スプレッドシート";

/**
 * Extract normalized domain fact assertions (budget, user counts, OS/device, privacy/data, constraints, schedule)
 * from a user chat utterance so declarative spec changes ("予算は月500円です", "利用者は5名です") are structurally compared.
 */
export function extractRequirementFactAssertions(userText) {
  const t = String(userText ?? "").trim();
  const facts = [];
  if (!t || PURE_PROGRESSION_ONLY_RE.test(t)) return facts;

  const pushFact = (slotKey, token) => {
    const clean = String(token || "").replace(/,/g, "").trim().toLowerCase();
    if (clean) facts.push({ slotKey, token: clean });
  };

  // 1. Budget / money assertions (e.g., "予算は月500円です", "月額3,000円まで", "無料枠だけで運用します")
  const moneyMatches = t.matchAll(/(\d[\d,]*\s*(?:万円|千円|円|ドル|usd)|[¥￥$]\s*\d[\d,]*|0円|ゼロ円)/gi);
  for (const m of moneyMatches) pushFact("budget", m[1].replace(/\s+/g, ""));
  if (/無料(?:枠|プラン)?(?:のみ|だけ|で)/.test(t)) pushFact("budget", "0円無料のみ");
  const bm = t.match(/(?:予算|費用|月額|料金|コスト|上限)\s*(?:は|を|が|：|:)\s*([^\n。、]+)/i);
  if (bm) pushFact("budget", bm[1]);

  // 2. Users / headcount / decision-maker assertions (e.g., "利用者は5名です", "10人で使います", "社内全体で使います")
  const countMatches = t.matchAll(/(\d+\s*(?:名|人|社|部署)|[一二三四五六七八九十]+\s*(?:名|人))/g);
  for (const m of countMatches) pushFact("users", m[1].replace(/\s+/g, ""));
  const userDecl = t.match(/(?:利用者|使う人|ユーザー|対象者|担当者|決裁者|人数)\s*(?:は|を|が|：|:)\s*([^\n。、]+)/);
  if (userDecl) pushFact("users", userDecl[1]);

  // 3. OS / device assertions (e.g., "端末はMacBookです", "MacBookで動かしたいです", "スマホで使います")
  const osMatches = t.matchAll(/(Windows\s*\d*|MacBook(?:\s*(?:Pro|Air))?|macOS|Mac|Linux|Ubuntu|iPhone|iPad|iOS|Android|Chromebook)/gi);
  for (const m of osMatches) pushFact("os", m[1].replace(/\s+/g, ""));
  if (/(?:スマホ|タブレット)(?:で|を|のみ|だけ|中心|対応|でも)/.test(t)) pushFact("os", "スマホ");

  // 4. Existing tools / SaaS assertions (e.g., "Slackにも送ります", "kintoneと連携します")
  const toolMatches = t.matchAll(/(Slack|LINE|Chatwork|チャットワーク|Teams|Notion|kintone|Excel|エクセル|スプレッドシート|Gmail|Salesforce|HubSpot)/gi);
  for (const m of toolMatches) pushFact("existingTools", m[1]);

  // 5. AI environment assertions (e.g., "ChatGPTだけで使います", "AI未導入です")
  const aiMatches = t.matchAll(/(Claude(?:\s*Code)?|Cursor|Codex|ChatGPT|Gemini|Copilot)/gi);
  for (const m of aiMatches) pushFact("aiEnv", m[1].replace(/\s+/g, ""));
  if (/AI(?:は)?(?:未導入|使っていない|不使用)/.test(t)) pushFact("aiEnv", "ai未導入");

  // 6. Constraints / installation / data confidentiality / volume / schedule / safety declarative assertions
  if (/(?:インストール|ソフト導入|追加導入)[^。\n]{0,12}(?:禁止|不可|できない|NG)/i.test(t)) {
    pushFact("constraints", "インストール不可");
  }
  if (/管理者権限[^。\n]{0,8}(?:なし|ない|不可)/.test(t)) {
    pushFact("constraints", "管理者権限なし");
  }
  if (/(?:個人情報|マイナンバー|社外秘|顧客実データ)[^。\n]{0,16}(?:含まれ|入[るり]|扱[いうっ]|あり|使う|入力)/.test(t)) {
    pushFact("data", "個人情報");
  }
  if (/(?:個人情報|マイナンバー)[^。\n]{0,16}(?:なし|含まない|扱わない)/.test(t)) {
    pushFact("data", "個人情報なし");
  }
  const freqMatch = t.match(/(毎日|毎週|毎月|月間|1日)\s*(\d+\s*(?:件|回|本|枚|時間))/);
  if (freqMatch) pushFact("volume", freqMatch[1] + freqMatch[2].replace(/\s+/g, ""));
  const schedDecl = t.match(/(?:納期|期限|希望時期)\s*(?:は|を|が|：|:)\s*([^\n。、]+)/);
  if (schedDecl) pushFact("schedule", schedDecl[1]);
  if (/(?:自動送信|そのまま送信|上書き保存|自動削除)[^。\n]{0,10}(?:する|したい|許可|OK)/i.test(t)) {
    pushFact("safety", "自動実行許可");
  }

  // 7. 第8回監査 C-3 / 第9回監査 R9-C03: deliverable format & delivery channel assertions (e.g. "納品物はPDFにする", "完成品をメールで届ける")
  const fmtRe = new RegExp(
    `(?:納品物|納品形式|納品|成果物|出力(?:形式|先)?|書き出し|保存形式|フォーマット|ファイル形式|形式)[^。\\n]{0,12}?(${DELIVERABLE_FORMATS_SRC})|(${DELIVERABLE_FORMATS_SRC})\\s*(?:形式)?\\s*(?:で|に)\\s*(?:して|する|します|したい|出力|納品|書き出|保存|変更)`,
    "gi"
  );
  for (const m of t.matchAll(fmtRe)) pushFact("deliverable", String(m[1] || m[2] || "").replace(/\s+/g, ""));
  const chanRe =
    /(?:完成品|成果物|納品物|ファイル|結果|データ|出力)[^。\n]{0,12}?(メール|Slack|Chatwork|チャットワーク|LINE|Teams|Drive|ドライブ|郵送|FAX|チャット)[^。\n]{0,8}?(?:で|に)[^。\n]{0,6}?(?:届け|送[るりっ]|共有|納品|渡[すし]|配布)|(メール|郵送|FAX)\s*で\s*(?:届け|納品|送付|送[るりっ])/gi;
  for (const m of t.matchAll(chanRe)) pushFact("deliverable", String(m[1] || m[2] || "").replace(/\s+/g, ""));

  return facts;
}

// 第8回監査 C-3: safety-boundary loosening (writing to originals, automatic send/delete/share/publish) ALWAYS requires
// re-approval regardless of baseline wording. Restating a prohibition ("元資料には書き込まない") is not a loosening.
const SAFETY_LOOSENING_RES = [
  /(?:元(?:の)?(?:資料|ファイル|データ|動画|字幕|SRT|原稿|シート|ドキュメント)|原本|オリジナル(?:ファイル|データ)?)[^。\n]{0,12}?(?:書き込|書込|上書き|書き換え|編集|更新|削除|消[しす]|移動)/i,
  /(?:自動で?|そのまま|勝手に|確認なしで?|確認せずに?|承認なしで?)[^。\n]{0,8}?(?:送信|削除|共有|公開|確定|投稿|上書き|送付|提出)/i,
  /(?:外部|社外|クライアント|顧客|先方|取引先)[^。\n]{0,8}?(?:へ|に)[^。\n]{0,6}?(?:直接)?(?:送信|共有|公開|送付)(?:する|して|します|したい|可|OK|許可)/i,
  /(?:Drive|ドライブ|共有フォルダ|クラウド|ファイル|資料|データ)[^。\n]{0,12}?(?:削除|上書き|書き込|書き換え|消し|消す|共有|公開)[^。\n]{0,6}?(?:もよい|も良い|もいい|OK|構(?:わない|いません)|かま(?:わない|いません)|問題(?:は|も)?(?:ない|ありません)|差し支え(?:ない|ありません)|支障(?:は|も)?(?:ない|ありません)|許可|可能)/i,
];
// 許容の二重否定（「問題ない」「差し支えない」「構いません」等）は禁止の再確認より先に安全緩和として確定する
const SAFETY_PERMISSIVE_AFTER_RE =
  /^[^。\n]{0,12}?(?:問題(?:は|も)?(?:ない|ありません|なし)|構(?:わない|いません)|かま(?:わない|いません)|差し支え(?:ない|ありません)|支障(?:は|も)?(?:ない|ありません))/i;
const SAFETY_NEGATION_AFTER_RE = /^[^。\n]{0,10}?(?:ない|ません|禁止|不可|NG|させない|しない|しません|せず|厳禁|しないで)/i;

export function isSafetyLooseningMessage(userText) {
  const t = String(userText ?? "");
  for (const re of SAFETY_LOOSENING_RES) {
    const g = new RegExp(re.source, re.flags.includes("g") ? re.flags : re.flags + "g");
    for (const m of t.matchAll(g)) {
      const end = m.index + m[0].length;
      const after = t.slice(end, end + 16);
      if (SAFETY_PERMISSIVE_AFTER_RE.test(after) || !SAFETY_NEGATION_AFTER_RE.test(after)) return true;
    }
  }
  return false;
}

function _resolveApprovedSlotsMap(approvedSlotsOrText) {
  if (!approvedSlotsOrText) return null;
  if (typeof approvedSlotsOrText === "string") {
    const parsed = validateRequirementsCandidate(approvedSlotsOrText);
    return Object.keys(parsed.slots).length > 0 ? parsed.slots : null;
  }
  if (typeof approvedSlotsOrText === "object" && !Array.isArray(approvedSlotsOrText)) {
    return Object.keys(approvedSlotsOrText).length > 0 ? approvedSlotsOrText : null;
  }
  return null;
}

/**
 * ADR-0008 / C-2 / C-3: Detect whether a user message modifies or re-declares requirements after lock
 * by comparing extracted domain fact assertions against `approvedSlots` (when provided) or failing closed
 * on any new requirement-slot fact assertion when baseline slots are unknown.
 */
export function isRequirementChangeMessage(
  userText,
  currentStage = "",
  requirementsLocked = false,
  approvedSlots = null
) {
  const t = String(userText ?? "").trim();
  if (!t) return false;
  if (!requirementsLocked && (currentStage === "hearing" || currentStage === "requirements")) {
    return true;
  }
  if (PURE_PROGRESSION_ONLY_RE.test(t)) {
    return false;
  }
  if (REQ_EXPLICIT_CHANGE_RE.test(t)) {
    return true;
  }
  if (isSafetyLooseningMessage(t)) {
    return true;
  }

  const facts = extractRequirementFactAssertions(t);
  if (facts.length === 0) return false;

  const baseline = _resolveApprovedSlotsMap(approvedSlots);
  if (!baseline) {
    // Fail-closed: user asserted concrete requirement facts (budget, headcount, OS, PII, etc.) without matching baseline
    return true;
  }

  const normalizedBaselineAll = Object.values(baseline)
    .map((v) => String(v || "").replace(/[,，\s]+/g, "").toLowerCase())
    .join("\n");

  const hasTokenWithDigitBoundary = (haystack, needle) => {
    if (!needle) return true;
    if (/^\d/.test(needle)) {
      const esc = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      return new RegExp(`(?:^|[^0-9])${esc}`).test(haystack);
    }
    return haystack.includes(needle);
  };

  for (const { slotKey, token } of facts) {
    const slotText = String(baseline[slotKey] || "").replace(/[,，\s]+/g, "").toLowerCase();
    const normTok = token.replace(/[,，\s]+/g, "").toLowerCase();
    if (!hasTokenWithDigitBoundary(slotText, normTok) && !hasTokenWithDigitBoundary(normalizedBaselineAll, normTok)) {
      return true;
    }
  }
  return false;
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

const MAX_CLOCK_SKEW_MS = 5 * 60 * 1000; // 5 minutes max future tolerance
const MAX_OSS_PUSH_AGE_MS = 730 * 24 * 60 * 60 * 1000; // 24 months
const MAX_EVIDENCE_AGE_MS = 365 * 24 * 60 * 60 * 1000; // 12 months

/**
 * ADR-0008 / C-2 #7 & #8: Strict OSS candidate vetting with cross-field identity matching
 * (`name` <-> `fullName` <-> `https://github.com/<owner>/<repo>`) and two-sided timestamp bounds (rejects future dates like 2099).
 */
export function isOssCandidateVetted(repo, nowMs = Date.now()) {
  if (!repo || typeof repo !== "object") return false;
  if (repo.keep === false || repo.archived === true) return false;

  const name = String(repo.name || "").trim();
  const fullName = String(repo.fullName || "").trim();
  const rawUrl = String(repo.url || "").trim();
  const fnMatch = fullName.match(/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/);
  if (!name || !fnMatch || !rawUrl) return false;

  const owner = fnMatch[1];
  const repoName = fnMatch[2];
  if (name.toLowerCase() !== repoName.toLowerCase()) {
    return false;
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(rawUrl);
  } catch (_) {
    return false;
  }
  if (parsedUrl.protocol !== "https:" || parsedUrl.hostname.toLowerCase() !== "github.com") {
    return false;
  }
  if (parsedUrl.search || parsedUrl.hash || parsedUrl.username || parsedUrl.password) {
    return false;
  }
  const cleanPath = parsedUrl.pathname.replace(/\/+$/, "").replace(/\.git$/i, "");
  if (cleanPath.toLowerCase() !== `/${owner}/${repoName}`.toLowerCase()) {
    return false;
  }

  const spdx = String(repo.license || "").trim();
  if (!SAFE_SPDX_LICENSES.has(spdx)) return false;

  const pushedStr = String(repo.pushedAt || "").trim();
  if (!pushedStr) return false;
  const pushedMs = Date.parse(pushedStr);
  if (!Number.isFinite(pushedMs)) return false;
  if (pushedMs > nowMs + MAX_CLOCK_SKEW_MS) return false; // Reject future dates (e.g., 2099)
  if (nowMs - pushedMs > MAX_OSS_PUSH_AGE_MS) return false;

  return true;
}

function _isValidRecentTimestamp(tsStr, nowMs = Date.now(), maxAgeMs = MAX_EVIDENCE_AGE_MS) {
  if (typeof tsStr !== "string" || !tsStr.trim()) return false;
  const s = tsStr.trim();
  if (!/^\d{4}-\d{2}-\d{2}/.test(s)) return false;
  const ms = Date.parse(s);
  if (!Number.isFinite(ms)) return false;
  if (ms > nowMs + MAX_CLOCK_SKEW_MS) return false;
  if (nowMs - ms > maxAgeMs) return false;
  return true;
}

/**
 * R3-01 / ADR-0008: Verify genuine external equipment / OSS exploration evidence bound to CURRENT approved spec.
 */
export function isExplorationEvidenceValid(
  evidence,
  expectedSpecHash = "",
  expectedSpecVersion = null,
  nowMs = Date.now()
) {
  if (!evidence || typeof evidence !== "object" || evidence.verified !== true) return false;
  if (expectedSpecHash && evidence.specHash !== expectedSpecHash) return false;
  if (expectedSpecVersion !== null && expectedSpecVersion !== undefined && evidence.specVersion !== expectedSpecVersion) {
    return false;
  }
  if (!_isValidRecentTimestamp(evidence.verifiedAt, nowMs)) return false;

  if (evidence.mode === "github_api") {
    return (
      typeof evidence.query === "string" &&
      evidence.query.trim().length >= 2 &&
      Array.isArray(evidence.repos) &&
      evidence.repos.length > 0 &&
      evidence.repos.some((r) => isOssCandidateVetted(r, nowMs))
    );
  }
  if (evidence.mode === "standard_only_confirmed") {
    const reason = typeof evidence.reason === "string" ? evidence.reason.trim() : "";
    return reason.length >= 10 && !DEFERRED_OR_UNCERTAIN_STRUCT_RE.test(reason);
  }
  return false;
}

const REVIEW_EVIDENCE_TOPIC_RE =
  /(?:秘密|機密|APIキー|トークン|個人情報|PII|非破壊|権限|安全|削除|送信|トラバーサル|ライセンス|GPL|MIT|Apache|バージョン|版数|固定|構文|エラー|欠陥|違反|問題|脆弱性|不具合|バグ|修正必須|ファイル|検査|照合|確認)/i;

const REVIEW_ZERO_NEGATION_RE =
  /(?:重大(?:な)?欠陥|致命的(?:な)?(?:欠陥|違反|脆弱性|問題)|セキュリティ(?:上)?の(?:問題|欠陥|脆弱性)|欠陥|脆弱性|違反|指摘|不備|不合格|修正必須|要(?:再)?修正|問題|バグ|不具合|エラー|例外|構文エラー)(?:項目|件数|箇所)?(?:[:：]|は|が|も)?\s*(?:[0０]\s*件|[0０](?![0-9０-９])|なし|ありません|ございません|ゼロ|検出され(?:ません|ず|ませんでした)|見つかり(?:ません|ませんでした)|確認され(?:ません|ず|ませんでした)|出ません|発生し(?:ません|ていません))/gi;

const REVIEW_FAILURE_ACTION_RE =
  /(?:起動|実行|動作|稼働|読込|読み込み|ビルド|コンパイル|展開|接続|通信|処理|機能|パース|解析|インポート|保存|出力)[^\n。、]{0,14}?(?:に?失敗|不能|不可|エラー|異常|クラッシュ|落ち|止ま|でき(?:ない|ません|ず)|しない|しません)|動(?:か|き)(?:ない|ません|ず)/i;

const REVIEW_DEFECT_OR_REJECT_RE =
  /\[REVIEW:FAIL\]|条件付き合格|合格見込み|仮合格|(?:本番|納品|リリース|投入|利用|使用|運用|出荷)[^\n。、]{0,6}?不可|要(?:再)?修正|修正(?:必須|が必要|してください|を要|すべき)|直して(?:ください)?|差し戻し|(?:(?:重大|致命的|深刻|クリティカル)(?:な)?[^\n。、]{0,10}?(?:欠陥|違反|脆弱性|問題|バグ|リスク|エラー|漏洩))|(?:(?:脆弱性|情報漏洩|インジェクション|パストラバーサル|構文エラー|SyntaxError|TypeError|ReferenceError|IndentationError|未実装|未定義)[^\n。、]{0,14}?(?:あり|があ|を検出|が見つ|が存在|が残|が確認))|(?:(?:バグ|不具合|欠陥|エラー|例外|クラッシュ)(?:があ|が起き|が発生|が出|を検出|が見つ|が残))|壊れてい|未実装|実装されて(?:いません|いない|ない)|(?:全体|総合|最終|結論|判定)(?:として|は|：|:|\s)*[^\n。]*?不合格|不合格(?:です|でした|とする|と判定|扱い)/i;

// 第8回監査 C-4: the 4 mandatory review pillars are verified INDIVIDUALLY (one dedicated result line each).
export const REVIEW_PILLARS = [
  { key: "secrets", name: "機密・個人情報保護", labelRe: /(?:機密|個人情報|秘密|PII)/i },
  { key: "nonDestructive", name: "非破壊・権限安全", labelRe: /(?:非破壊|権限|破壊)/i },
  { key: "license", name: "ライセンス・版数固定", labelRe: /(?:ライセンス|版数|バージョン)/i },
  { key: "syntax", name: "構文・実行整合性", labelRe: /(?:構文|実行整合|実行)/i },
];
const REVIEW_PILLAR_LINE_RE = /^\s*(?:[-*•・]|\d+[.)．])?\s*(?:\*\*)?([^:：\n]{1,40}?)(?:\*\*)?\s*[:：]\s*(.+)$/;
const REVIEW_PILLAR_CLEAN_RE =
  /(?:違反|欠陥|問題|エラー|指摘|該当|検出|不備)?\s*(?:は|が)?\s*(?:0\s*件|０\s*件|ゼロ|なし|無し|ありません)|問題なし|適合|OK(?![A-Za-z])/i;
const REVIEW_PILLAR_MIN_RESULT_CHARS = 8;
// English failure statements (e.g. "all tests failed.", "the script does not run", "The application is unusable.")
const REVIEW_EN_ZERO_NEGATION_RE =
  /\b(?:no|zero|0)\s+(?:errors?|failures?|failed\s+tests?|vulnerabilit(?:y|ies)|issues?|defects?|problems?|exceptions?|crashes?|regressions?)(?:\s+(?:found|detected|reported))?\b/gi;
// Benign design/mechanism terms that contain "fail"/"error" without reporting a failure
const REVIEW_EN_BENIGN_TERMS_RE =
  /\b(?:fail[-\s]?closed|fail[-\s]?safe|fail[-\s]?fast|failover|error[\s-]?handl(?:ing|er|ers)|error[\s-]?message(?:s)?|error[\s-]?code(?:s)?|exception[\s-]?handl(?:ing|er|ers)|non[-\s]?destructive|fallback)\b/gi;
const REVIEW_EN_FAILURE_RE =
  /\b(?:fail(?:s|ed|ure|ures|ing)?|errors?|broken|unusable|inoperable|non-?functional|malfunction\w*|crash(?:es|ed)?|cannot|can't|unable|does(?:n't| not)\s+(?:work|run|start|compile|load|pass)|not\s+(?:working|passing|passed)|vulnerab\w*|exceptions?|rejected|regressions?|defects?)\b/i;
// Non-zero defect counts (e.g. "違反1件あるが軽微なので問題なし") must fail even when paired with "問題なし"
const REVIEW_NONZERO_DEFECT_COUNT_RE =
  /(?:違反|欠陥|問題|エラー|指摘|不備|脆弱性|不具合|バグ|不合格)[^\n。]{0,6}?[1-9１-９][0-9０-９]*\s*(?:件|個|か所|箇所|点)/i;

function _checkReviewPillars(body) {
  const lines = String(body || "").split(/\r?\n/);
  const used = new Set();
  const missing = [];
  for (const pillar of REVIEW_PILLARS) {
    let found = false;
    for (let i = 0; i < lines.length; i++) {
      if (used.has(i)) continue;
      const m = lines[i].match(REVIEW_PILLAR_LINE_RE);
      if (!m || !pillar.labelRe.test(m[1])) continue;
      const result = m[2].trim();
      const sanitizedResult = result.replace(REVIEW_ZERO_NEGATION_RE, " [OK_ZERO] ");
      if (
        result.length < REVIEW_PILLAR_MIN_RESULT_CHARS ||
        !REVIEW_PILLAR_CLEAN_RE.test(result) ||
        REVIEW_NONZERO_DEFECT_COUNT_RE.test(sanitizedResult)
      ) {
        continue;
      }
      used.add(i);
      found = true;
      break;
    }
    if (!found) missing.push(pillar.name);
  }
  return missing;
}

/**
 * ADR-0008 / C-2 #5 & #6: Structural AI review verdict evaluator.
 * Requires: (1) exact `[REVIEW:PASS]` on line 1, (2) non-empty substantive inspection evidence body (>=10 chars + inspection topic),
 * and (3) zero un-negated failure, runtime-breakage, defect, or fix-required statements.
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

  if (restBody.length < 10 || !REVIEW_EVIDENCE_TOPIC_RE.test(restBody)) {
    return {
      passed: false,
      reason: "合格タグのみで具体的な検査結果・根拠の記載がないため不合格としました",
      cleanReport: restBody,
    };
  }

  const missingPillars = _checkReviewPillars(restBody);
  if (missingPillars.length > 0) {
    return {
      passed: false,
      reason: `必須4観点のうち、個別の確認結果行（「観点名: 違反0件・根拠」形式）がない観点があるため不合格としました（${missingPillars.join("、")}）`,
      cleanReport: restBody,
    };
  }

  const sanitizedBody = restBody.replace(REVIEW_ZERO_NEGATION_RE, " [OK_ZERO] ");
  const sanitizedEn = sanitizedBody
    .replace(REVIEW_EN_ZERO_NEGATION_RE, " [OK_ZERO] ")
    .replace(REVIEW_EN_BENIGN_TERMS_RE, " [BENIGN_TERM] ");
  if (REVIEW_EN_FAILURE_RE.test(sanitizedEn)) {
    return {
      passed: false,
      reason: "1行目は PASS ですが本文に英語の失敗・エラー記述（failed / error / does not run 等）が検出されたため安全側で不合格としました",
      cleanReport: restBody,
    };
  }
  if (
    REVIEW_NONZERO_DEFECT_COUNT_RE.test(sanitizedBody) ||
    REVIEW_FAILURE_ACTION_RE.test(sanitizedBody) ||
    REVIEW_DEFECT_OR_REJECT_RE.test(sanitizedBody)
  ) {
    return {
      passed: false,
      reason: "1行目は PASS ですが本文に起動/動作失敗・欠陥・要修正・不合格等の矛盾記述が検出されたため安全側で不合格としました",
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

const DEFAULT_PUBLIC_SAMPLE_EMAIL_DOMAINS = [
  "example.com",
  "example.org",
  "example.net",
  "example.edu",
  "example.jp",
  "example.co.jp",
  "example.ne.jp",
  "test.example",
];

function _isPublicSampleEmailDomain(domain, allowedDomains) {
  const low = String(domain || "").trim().toLowerCase();
  if (!low) return false;
  return allowedDomains.some((d) => low === d || low.endsWith("." + d));
}

// Unlabeled Japanese postal code & prefecture + municipality + block/chome address structure
const JP_UNLABELED_ADDRESS_RE =
  /〒\s*\d{3}-\d{4}|(?:北海道|青森県|岩手県|宮城県|秋田県|山形県|福島県|茨城県|栃木県|群馬県|埼玉県|千葉県|東京都|神奈川県|新潟県|富山県|石川県|福井県|山梨県|長野県|岐阜県|静岡県|愛知県|三重県|滋賀県|京都府|大阪府|兵庫県|奈良県|和歌山県|鳥取県|島根県|岡山県|広島県|山口県|徳島県|香川県|愛媛県|高知県|福岡県|佐賀県|長崎県|熊本県|大分県|宮崎県|鹿児島県|沖縄県)\s*[^\s、。，．\n]{1,14}?(?:市|区|町|村|郡)[^\n。]{0,24}?(?:\d+\s*[-ー－丁目番号]|\d+丁目|[一二三四五六七八九十]+丁目)/;

// Generic role/honorific nouns that must NEVER be mistaken for real personal names
const HONORIFIC_GENERIC_NOUNS = new Set([
  "お客", "皆", "みな", "担当", "ご担当", "担当者", "ご担当者", "利用", "ご利用", "利用者", "ご利用者",
  "依頼者", "ご依頼者", "相談者", "ご相談者", "契約者", "ご契約者", "購入者", "ご購入者", "代表", "代表者",
  "社長", "部長", "課長", "店長", "オーナー", "ユーザー", "ユーザ", "クライアント", "カスタマー", "メンバー",
  "クリエーター", "クリエイター", "エンジニア", "デザイナー", "スタッフ", "関係者", "取引先", "お取引先",
  "企業", "貴社", "御社", "会社", "法人", "店舗", "会員", "患者", "生徒", "保護者", "先生", "講師",
  "制作者", "管理者", "運営者", "開発者", "審査官", "監査官", "第三者", "相手", "お相手", "先方",
]);

// 複合一般語のみ除外（〜一様・〜文様・〜多様・〜有様 は人名と衝突するため絶対に除外しない・chat_backend.py と同一）
const NON_NAME_HONORIFIC_COMPOUNDS = [
  "仕様", "同様", "態様", "模様", "紋様", "異様", "左様", "様様",
  "同氏", "両氏", "各氏", "諸氏", "彼氏", "摂氏", "華氏", "某氏", "御殿", "宮殿", "神殿", "沈殿",
];
const HONORIFIC_GENERIC_SUFFIXES = [
  "担当者", "利用者", "依頼者", "相談者", "契約者", "購入者", "代表者", "関係者", "取引先",
  "制作者", "管理者", "運営者", "開発者", "審査官", "監査官", "責任者", "決裁者",
  "発注者", "受注者", "提供者", "申請者", "承認者", "保護者", "事業者", "従業員",
];

function _hasUnlabeledPersonalHonorificName(body) {
  // Match Kanji surname + given name followed by 様 / 殿 / 氏 (e.g., "山田太郎様", "山田 太郎 様")
  const re = /([一-龯々ヶ]{1,4})(?:[ 　]+([一-龯々ヶ]{1,4}))?\s*(?:様|殿|氏)(?![A-Za-z0-9一-龯])/g;
  let m;
  while ((m = re.exec(body)) !== null) {
    const p1 = m[1] || "";
    const p2 = m[2] || "";
    const combined = p1 + p2;
    if (p2) {
      if (HONORIFIC_GENERIC_NOUNS.has(combined) || HONORIFIC_GENERIC_NOUNS.has(p2) || HONORIFIC_GENERIC_SUFFIXES.some((s) => p2.endsWith(s))) {
        continue;
      }
    } else {
      if (HONORIFIC_GENERIC_NOUNS.has(combined) || HONORIFIC_GENERIC_SUFFIXES.some((s) => combined.endsWith(s))) {
        continue;
      }
      const fullTok = m[0];
      if (!/\s(?:様|殿|氏)$/.test(fullTok) && NON_NAME_HONORIFIC_COMPOUNDS.some((w) => fullTok.endsWith(w))) {
        continue;
      }
    }
    // Require >=3 Kanji total when unspaced (e.g. 山田太郎様) or explicit surname + space + given name (e.g. 森 鴎外 様)
    if ((p2 && p1.length >= 1 && p2.length >= 1) || (!p2 && combined.length >= 3)) {
      return true;
    }
  }
  return false;
}

/**
 * P1 / B-02 / B-4: Pre-transmission secret & PII scanner before sending prompts/attachments to external LLM APIs.
 * Distinguishes RFC 2606 public sample emails (`example.com` etc.) from real email addresses,
 * and catches unlabeled Japanese addresses, phone numbers (hyphenated or unhyphenated/+81), and personal names.
 */
export function scanOutboundPromptSecrets(text, sharedSecrets) {
  const findings = [];
  const body = String(text ?? "");
  if (!sharedSecrets || !Array.isArray(sharedSecrets.patterns) || sharedSecrets.patterns.length === 0) {
    return { safe: false, findings: ["秘密情報パターン定義が読み込めないため安全側で送信を停止しました"] };
  }
  if (!body) return { safe: true, findings };

  {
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

  // Email detection excluding RFC 2606 public sample domains (example.com / example.org / example.net / example.jp)
  const sampleDomains = (sharedSecrets && Array.isArray(sharedSecrets.publicSampleEmailDomains))
    ? sharedSecrets.publicSampleEmailDomains
    : DEFAULT_PUBLIC_SAMPLE_EMAIL_DOMAINS;
  const emailRe = /[A-Za-z0-9._%+-]+@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/g;
  while ((m = emailRe.exec(body)) !== null) {
    if (!_isPublicSampleEmailDomain(m[1], sampleDomains)) {
      findings.push("メールアドレス（個人情報）");
      break;
    }
  }

  // Japanese phone numbers (hyphenated, space-separated, unhyphenated mobile 070/080/090/050, or +81)
  if (
    /(?<![0-9A-Za-z_-])(?:0[5789]0(?:[-\s]?\d{4}[-\s]?\d{4})|0\d{1,4}-\d{1,4}-\d{3,4}|\+81[-\s]?[1-9]\d[-\s]?\d{3,4}[-\s]?\d{4})(?![0-9A-Za-z_-])/.test(
      body
    )
  ) {
    findings.push("電話番号（個人情報）");
  }

  // Labeled or unlabeled customer name & address
  if (/(?:顧客名|氏名|お名前|本名|担当者名|代表者名|宛名)\s*[:：]\s*\S+/.test(body) || _hasUnlabeledPersonalHonorificName(body)) {
    findings.push("顧客氏名（個人情報）");
  }
  if (/(?:住所|所在地|送付先|配送先|自宅住所)\s*[:：]\s*\S+/.test(body) || JP_UNLABELED_ADDRESS_RE.test(body)) {
    findings.push("住所（個人情報）");
  }

  return { safe: findings.length === 0, findings: [...new Set(findings)] };
}

function _base64ToBytes(b64) {
  const clean = String(b64 || "").replace(/\s+/g, "");
  if (!clean) return new Uint8Array(0);
  if (typeof globalThis.atob === "function") {
    const bin = globalThis.atob(clean);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  if (typeof globalThis.Buffer !== "undefined") {
    return new Uint8Array(globalThis.Buffer.from(clean, "base64"));
  }
  return new Uint8Array(0);
}

async function _tryDecompressDeflate(bytes) {
  if (typeof globalThis.DecompressionStream !== "function") return null;
  for (const fmt of ["deflate", "deflate-raw"]) {
    try {
      const ds = new globalThis.DecompressionStream(fmt);
      const writer = ds.writable.getWriter();
      writer.write(bytes).catch(() => {});
      writer.close().catch(() => {});
      const reader = ds.readable.getReader();
      const chunks = [];
      let total = 0;
      const MAX_OUT = 2 * 1024 * 1024;
      while (total < MAX_OUT) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(value);
          total += value.length;
        }
      }
      const merged = new Uint8Array(total);
      let off = 0;
      for (const c of chunks) {
        merged.set(c, off);
        off += c.length;
      }
      if (merged.length > 0) return merged;
    } catch (_) {}
  }
  return null;
}

function _decodePdfTextTokens(latin1Chunk) {
  const pieces = [];
  // Extract PDF literal strings `(...)`
  const litRe = /\((?:\\.|[^\\()])*\)/g;
  let m;
  while ((m = litRe.exec(latin1Chunk)) !== null) {
    const inner = m[0]
      .slice(1, -1)
      .replace(/\\([()\\])/g, "$1")
      .replace(/\\n/g, "\n")
      .replace(/\\r/g, "\r");
    if (inner.trim()) pieces.push(inner);
  }
  // Extract UTF-16BE hex strings `<FEFF...>`
  const hexRe = /<([0-9A-Fa-f\s]{8,})>/g;
  while ((m = hexRe.exec(latin1Chunk)) !== null) {
    const hex = m[1].replace(/\s+/g, "");
    if (hex.toUpperCase().startsWith("FEFF") && hex.length % 4 === 0) {
      let u16 = "";
      for (let i = 4; i < hex.length; i += 4) {
        const cp = parseInt(hex.slice(i, i + 4), 16);
        if (Number.isFinite(cp) && cp > 0) u16 += String.fromCharCode(cp);
      }
      if (u16.trim()) pieces.push(u16);
    }
  }
  return pieces.join(" ");
}

/**
 * B-4: Inspect binary attachments (PDF streams, metadata, filenames, and uninspectable image/binary Fail-Closed guard).
 * - PDFs: extracts uncompressed text + decompresses FlateDecode streams to scan secrets/PII; if encrypted or zero extractable text
 *   (e.g., scanned image PDF), requires explicit `piiClearedByUser === true`.
 * - Images / other binaries: scans filename + embedded ASCII/UTF-8 metadata strings, and requires `piiClearedByUser === true`
 *   so uninspected visual PII is never silently sent (Fail-Closed).
 */
export async function inspectBinaryAttachmentSafety(att, sharedSecrets) {
  if (!att || typeof att !== "object") {
    return { safe: false, requiresUserAttestation: false, findings: ["不正な添付データ"] };
  }
  const name = String(att.name || "attachment");
  const mime = String(att.mimeType || "").toLowerCase();
  const findings = [];

  const nameScan = scanOutboundPromptSecrets(name, sharedSecrets);
  if (!nameScan.safe) {
    findings.push(...nameScan.findings.map((f) => `${name} (ファイル名): ${f}`));
  }

  const bytes = att.bytes instanceof Uint8Array ? att.bytes : _base64ToBytes(att.base64 || "");
  if (bytes.length === 0) {
    return { safe: false, requiresUserAttestation: false, findings: [`${name}: 空または破損したバイナリ添付`] };
  }

  const utf8Sample = new TextDecoder("utf-8", { fatal: false }).decode(bytes.slice(0, 512 * 1024));
  const rawScan = scanOutboundPromptSecrets(utf8Sample, sharedSecrets);
  if (!rawScan.safe) {
    findings.push(...rawScan.findings.map((f) => `${name}: ${f}`));
  }

  const isPdf = mime === "application/pdf" || /\.pdf$/i.test(name) || utf8Sample.startsWith("%PDF-");
  let extractedPdfChars = 0;

  if (isPdf) {
    let latin1 = "";
    const limit = Math.min(bytes.length, 4 * 1024 * 1024);
    for (let i = 0; i < limit; i++) latin1 += String.fromCharCode(bytes[i]);

    if (/\/Encrypt\b/.test(latin1)) {
      return {
        safe: false,
        requiresUserAttestation: false,
        findings: [`${name}: 暗号化PDFは内部機密検査ができないため外部送信を遮断しました`],
      };
    }

    const plainExtracted = _decodePdfTextTokens(latin1);
    extractedPdfChars += plainExtracted.replace(/\s+/g, "").length;
    if (plainExtracted) {
      const pScan = scanOutboundPromptSecrets(plainExtracted, sharedSecrets);
      if (!pScan.safe) findings.push(...pScan.findings.map((f) => `${name} (PDF本文): ${f}`));
    }

    // Decompress FlateDecode streams inside PDF
    const streamRe = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
    let sm;
    let streamCount = 0;
    while ((sm = streamRe.exec(latin1)) !== null && streamCount < 24) {
      streamCount++;
      const rawStreamStr = sm[1];
      const streamBytes = new Uint8Array(rawStreamStr.length);
      for (let i = 0; i < rawStreamStr.length; i++) streamBytes[i] = rawStreamStr.charCodeAt(i) & 0xff;
      const inflated = await _tryDecompressDeflate(streamBytes);
      if (inflated && inflated.length > 0) {
        const infUtf8 = new TextDecoder("utf-8", { fatal: false }).decode(inflated);
        let infLatin1 = "";
        for (let i = 0; i < Math.min(inflated.length, 512 * 1024); i++) {
          infLatin1 += String.fromCharCode(inflated[i]);
        }
        const decodedStreamText = infUtf8 + "\n" + _decodePdfTextTokens(infLatin1);
        extractedPdfChars += decodedStreamText.replace(/\s+/g, "").length;
        const sScan = scanOutboundPromptSecrets(decodedStreamText, sharedSecrets);
        if (!sScan.safe) findings.push(...sScan.findings.map((f) => `${name} (PDF圧縮ストリーム): ${f}`));
      }
    }
  }

  if (findings.length > 0) {
    return { safe: false, requiresUserAttestation: false, findings: [...new Set(findings)] };
  }

  // Fail-Closed for OCR-uninspectable visual binaries (images, scanned image-only PDFs, arbitrary binary blobs)
  const isUninspectableVisualOrBinary = !isPdf || extractedPdfChars < 4;
  if (isUninspectableVisualOrBinary && att.piiClearedByUser !== true) {
    return {
      safe: false,
      requiresUserAttestation: true,
      findings: [
        `${name}: 画像・スキャンPDF等のバイナリ内部は自動文字検査ができないため、送信前に「機密・個人情報が含まれないこと」の本人確認チェックが必要です`,
      ],
    };
  }

  return { safe: true, requiresUserAttestation: false, findings: [] };
}

function _getModelRatesPerMillion(provider, model) {
  const m = String(model || "").toLowerCase();
  const isTopTier = /opus|astra|carbon|pro/.test(m);
  return {
    inRatePerM: isTopTier ? 12.0 : provider === "gemini" ? 1.5 : 3.0,
    outRatePerM: isTopTier ? 45.0 : provider === "gemini" ? 6.0 : 15.0,
  };
}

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
const FORBIDDEN_PATH_SEGMENTS = new Set(["__proto__", "constructor", "prototype", ".git", ".npmrc", ".ssh"]);
const SENSITIVE_DOTFILE_RE = /^\.env(?:\.|$)/i;

export function sanitizeFilePath(rawPath) {
  const raw = String(rawPath ?? "").replace(/\\/g, "/").trim();
  if (!raw || raw.includes("\0")) return "";
  if (/^[A-Za-z]:/.test(raw) || raw.startsWith("/")) return "";
  const segs = raw.split("/");
  const clean = [];
  for (const s of segs) {
    if (!s || s === ".") continue;
    if (s === "..") return "";
    if (WINDOWS_RESERVED_NAME_RE.test(s) || /[.\s]$/.test(s)) return "";
    if (FORBIDDEN_PATH_SEGMENTS.has(s.toLowerCase()) || SENSITIVE_DOTFILE_RE.test(s)) return "";
    clean.push(s);
  }
  return clean.join("/");
}

/**
 * C-1 / ADR-0008: Mechanical static, license, path, secret, and real token-syntax checks across all deliverable files.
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

  // Catches GPL-2.0, GPL-3.0, GPL-3.0-only, GPLv2, GPLv3, AGPL, AGPL-3.0, GNU General Public License
  const gplRe = /\b(?:A?GPL(?:-[123]\.\d+(?:-(?:only|or-later))?|v[23])?|GNU (?:Affero )?General Public License)\b/i;
  // Catches os.system, os.popen, pty.spawn, eval/exec, __import__('os'), and any shell=<non-False>
  const pyShellRe =
    /\bos\.(?:system|popen)\s*\(|\bpty\.spawn\s*\(|\b__import__\s*\(\s*['"](?:os|subprocess|pty)['"]\s*\)|\b(?:eval|exec)\s*\(|\bshell\s*=\s*(?!False\b|0\b|None\b)[A-Za-z0-9_'"(]/;

  const seenLowerPaths = new Map();
  const parentDirsLower = new Map();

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
          } else {
            for (const [srvName, cfg] of Object.entries(parsed.mcpServers)) {
              const args = Array.isArray(cfg && cfg.args) ? cfg.args.map(String) : [];
              if (args.some((a) => a.includes("@latest"))) {
                issues.push(`${path} (${srvName}): @latest の使用は禁止です（厳密バージョン固定が必要）`);
              }
              if (args.some((a) => a.startsWith("workspace-mcp")) && !args.includes("--read-only")) {
                issues.push(`${path} (${srvName}): workspace-mcp には最小権限のため '--read-only' が必須です`);
              }
            }
          }
          const unpinned = text.match(/workspace-mcp(?!==\d+\.\d+\.\d+)/);
          if (unpinned) issues.push(`${path}: workspace-mcp のバージョンが ==X.Y.Z で厳密固定されていません`);
        }
      } catch (e) {
        issues.push(`${path}: JSON構文エラー (${e.message})`);
      }
    }

    if (/\.(js|mjs|cjs)$/i.test(path)) {
      const jsSyntaxErr = checkJavaScriptSyntax(text);
      if (jsSyntaxErr) {
        issues.push(`${path}: JavaScript構文エラー (${jsSyntaxErr})`);
      }
    }

    if (/\.html?$/i.test(path)) {
      if (!/<html[\s>]/i.test(text) || !/<\/html>/i.test(text)) {
        issues.push(`${path}: HTMLの基本構造（<html>...</html>）が不完全です`);
      }
      const scriptRe = /<script(?![^>]*\btype\s*=\s*["'](?:importmap|application\/json|application\/ld\+json)["'])(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/ig;
      let sm;
      while ((sm = scriptRe.exec(text)) !== null) {
        const jsSyntaxErr = checkJavaScriptSyntax(sm[1]);
        if (jsSyntaxErr) {
          issues.push(`${path}: インライン <script> のJavaScript構文エラー (${jsSyntaxErr})`);
        }
      }
      const scriptSrcRe = /<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/ig;
      const baseDir = path.includes("/") ? path.slice(0, path.lastIndexOf("/") + 1) : "";
      let ssm;
      while ((ssm = scriptSrcRe.exec(text)) !== null) {
        const rawSrc = String(ssm[1] || "").trim();
        if (!rawSrc || /^(?:https?:|\/\/|data:|blob:|mailto:|#)/i.test(rawSrc)) continue;
        const cleanSrc = rawSrc.split(/[?#]/)[0].trim();
        if (!cleanSrc) continue;
        const resolved = cleanSrc.startsWith("/") ? "" : sanitizeFilePath(baseDir + cleanSrc);
        if (!resolved || !filesMap.has(resolved)) {
          issues.push(`${path}: 参照先ローカルスクリプト "${rawSrc}" が成果物ファイル群に存在しません`);
        }
      }
    }

    if (/\.py$/i.test(path)) {
      const nonCommentPy = text
        .split("\n")
        .map((ln) => (ln.trimStart().startsWith("#") ? "" : ln))
        .join("\n");
      if (pyShellRe.test(nonCommentPy)) {
        issues.push(`${path}: 危険なシェル・動的コード実行（os.system / os.popen / shell=True / eval / exec）を検出`);
      }
      const pySyntaxErr = checkPythonSyntax(text);
      if (pySyntaxErr) {
        issues.push(`${path}: Python構文エラー（${pySyntaxErr}）`);
      }
    }
  });

  return issues;
}

/**
 * Legacy-compatible export redirecting to real token/indentation syntax validators.
 */
export function checkBracketAndStringBalance(src, isJsLike = false) {
  return isJsLike ? checkJavaScriptSyntax(src) : checkPythonSyntax(src);
}

/**
 * 6.3: Prevent accidental cross-provider API key transmission across ALL save, fetch, chat, and review paths
 * (including blocking Anthropic `sk-ant-` or Google `AIza` keys from leaking to custom OpenAI-compatible endpoints).
 */
export function doesApiKeyMatchProvider(provider, apiKey, keyPrefixes = EMPTY_MODELS_CONFIG.keyPrefixes) {
  const k = String(apiKey ?? "").trim();
  if (!k) return false;
  const pfx = keyPrefixes || EMPTY_MODELS_CONFIG.keyPrefixes;
  const gemPfx = pfx.gemini || "AIza";
  const claudePfx = pfx.claude || "sk-ant-";
  const oaiPfx = pfx.openai || "sk-";

  if (provider === "gemini") return k.startsWith(gemPfx);
  if (provider === "claude") return k.startsWith(claudePfx);
  if (provider === "openai") return k.startsWith(oaiPfx) && !k.startsWith(claudePfx) && !k.startsWith("sk-or-");
  if (provider === "custom") {
    // Never send native Google or Anthropic keys to third-party custom endpoints
    return !k.startsWith(gemPfx) && !k.startsWith(claudePfx);
  }
  return false;
}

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

/**
 * ADR-0012: Pure factory creating a clean resumable build-plan checkpoint.
 */
export function createCleanBuildPlan() {
  return {
    manifest: [],
    status: "idle", // "idle" | "building" | "paused" | "done"
    currentFile: "",
    partialFile: null, // { path, content, chunks } | null
    lastError: "",
    updatedAt: "",
  };
}

/**
 * ADR-0012: Parse `[MANIFEST:["README.md","index.html",...]]` (balanced JSON array).
 * Sanitizes paths via sanitizeFilePath, deduplicates preserving order, caps at 16 entries.
 */
export function parseManifestTag(rawText) {
  const text = String(rawText ?? "");
  const m = text.match(/\[MANIFEST\s*:\s*\[/i);
  if (!m || m.index === undefined) {
    return { manifest: [], cleanedText: text };
  }
  const tagStart = m.index;
  const arrStart = text.indexOf("[", tagStart + 1);
  if (arrStart < 0) {
    return { manifest: [], cleanedText: text };
  }
  let depth = 0;
  let inStr = false;
  let esc = false;
  let arrEnd = -1;
  for (let i = arrStart; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === "\"") inStr = false;
    } else {
      if (ch === "\"") inStr = true;
      else if (ch === "[") depth += 1;
      else if (ch === "]") {
        depth -= 1;
        if (depth === 0) {
          arrEnd = i;
          break;
        }
      }
    }
  }
  if (arrEnd < 0) {
    return { manifest: [], cleanedText: text };
  }
  let closeBracket = arrEnd + 1;
  while (closeBracket < text.length && /\s/.test(text[closeBracket])) closeBracket += 1;
  if (text[closeBracket] !== "]") {
    return { manifest: [], cleanedText: text };
  }
  const cleanedText = (text.slice(0, tagStart) + "\n" + text.slice(closeBracket + 1))
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  let parsed;
  try {
    parsed = JSON.parse(text.slice(arrStart, arrEnd + 1));
  } catch (_) {
    return { manifest: [], cleanedText };
  }
  if (!Array.isArray(parsed)) {
    return { manifest: [], cleanedText };
  }
  const seen = new Set();
  const manifest = [];
  for (const item of parsed) {
    if (typeof item !== "string") continue;
    const safe = sanitizeFilePath(item);
    if (!safe || seen.has(safe)) continue;
    seen.add(safe);
    manifest.push(safe);
    if (manifest.length >= 16) break;
  }
  return { manifest, cleanedText };
}

/**
 * ADR-0012: Capture a trailing unclosed `[FILE:path]...` block (after closed blocks have already been removed)
 * so truncated partial code is checkpointed cleanly and never dumped raw into the chat bubble.
 */
export function extractUnclosedFileBlock(rawText) {
  const text = String(rawText ?? "");
  const m = text.match(/\[FILE:([^\]]+)\]\s*\n?([\s\S]*)$/i);
  if (!m || m.index === undefined) {
    return { unclosedFile: null, cleanedText: text };
  }
  const safePath = sanitizeFilePath(m[1]);
  const prefix = text.slice(0, m.index).trimEnd();
  if (!safePath) {
    const cleaned = `${prefix}${prefix ? "\n" : ""}⛔ 危険なファイルパスを遮断しました`.trim();
    return { unclosedFile: null, cleanedText: cleaned };
  }
  const body = String(m[2] || "").replace(/^\r?\n/, "");
  const placeholder = `📄 生成途中で一時停止: ${safePath}（続きから再開できます）`;
  const cleaned = `${prefix}${prefix ? "\n" : ""}${placeholder}`.trim();
  return {
    unclosedFile: { path: safePath, content: body },
    cleanedText: cleaned,
  };
}

function _stripContinuationWrappers(rawChunk) {
  let s = String(rawChunk ?? "");
  // Remove leading accidental [STAGE:...] or [FILE:...] header
  s = s.replace(/^\s*\[STAGE:[^\]]+\]\s*/i, "");
  s = s.replace(/^\s*\[FILE:[^\]]+\]\s*\r?\n?/i, "");
  // Remove trailing [/FILE]
  s = s.replace(/\r?\n?\s*\[\/FILE\]\s*$/i, "");
  // Remove wrapping markdown code fence if the whole chunk is fenced
  const trimmed = s.trim();
  const fenceMatch = trimmed.match(/^```[A-Za-z0-9_-]*\r?\n([\s\S]*?)\r?\n?```$/);
  if (fenceMatch) {
    s = fenceMatch[1];
  } else {
    s = s.replace(/^\s*```[A-Za-z0-9_-]*\r?\n/, "");
    s = s.replace(/\r?\n```\s*$/, "");
  }
  return s;
}

/**
 * ADR-0012: Stitch a continuation chunk onto an existing partial file cleanly.
 * Handles: (A) accidental full rewrite, (B) line-level overlap, (C) truncated mid-line repeat,
 * (D) character-level suffix/prefix overlap, and (E) clean mid-line vs newline join.
 */
export function mergePartialFileChunk(existingContent, continuationChunk) {
  const prev = String(existingContent ?? "");
  const nextRaw = _stripContinuationWrappers(continuationChunk);
  if (!prev) return nextRaw;
  if (!nextRaw) return prev;

  // Case A: Accidental full rewrite detection
  const prevTrimmed = prev.trim();
  if (prevTrimmed.length >= 120) {
    const prevFirst3 = prevTrimmed
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .slice(0, 3);
    const nextFirst3 = nextRaw
      .trim()
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .slice(0, 3);
    if (
      prevFirst3.length === 3 &&
      nextFirst3.length === 3 &&
      prevFirst3.every((l, idx) => l === nextFirst3[idx]) &&
      nextRaw.length >= prev.length * 0.75
    ) {
      return nextRaw;
    }
  }

  const prevLines = prev.split(/\r?\n/);
  const nextLines = nextRaw.split(/\r?\n/);
  // Trim trailing empty line only when matching overlap lines
  const prevNoTrailEmpty = prev.endsWith("\n") ? prevLines.slice(0, -1) : prevLines;
  const maxOverlapLines = Math.min(20, prevNoTrailEmpty.length, nextLines.length);

  // Case B: Line-level overlap (trimmed comparison, ignoring blank-only overlaps)
  for (let k = maxOverlapLines; k >= 1; k -= 1) {
    const tailSlice = prevNoTrailEmpty.slice(prevNoTrailEmpty.length - k);
    const headSlice = nextLines.slice(0, k);
    const hasNonBlank = tailSlice.some((l) => l.trim().length > 0);
    if (!hasNonBlank) continue;
    let allMatch = true;
    for (let i = 0; i < k; i += 1) {
      if (tailSlice[i].trim() !== headSlice[i].trim()) {
        allMatch = false;
        break;
      }
    }
    if (allMatch) {
      const restLines = nextLines.slice(k);
      if (restLines.length === 0) return prev;
      return `${prevNoTrailEmpty.join("\n")}\n${restLines.join("\n")}`;
    }
  }

  // Case C: Truncated mid-line repetition (last non-empty line of prev is a prefix of first non-empty line of next)
  const lastPrevIdx = prevNoTrailEmpty.length - 1;
  const lastPrevLine = lastPrevIdx >= 0 ? prevNoTrailEmpty[lastPrevIdx] : "";
  const lastPrevTrim = lastPrevLine.trim();
  const nextTrimStart = nextRaw.replace(/^\r?\n+/, "");
  const firstNextNl = nextTrimStart.indexOf("\n");
  const firstNextLine = firstNextNl >= 0 ? nextTrimStart.slice(0, firstNextNl) : nextTrimStart;
  const firstNextTrim = firstNextLine.trim();
  if (
    lastPrevTrim.length >= 6 &&
    firstNextTrim.length > lastPrevTrim.length &&
    firstNextTrim.startsWith(lastPrevTrim)
  ) {
    const prefixLines = prevNoTrailEmpty.slice(0, lastPrevIdx);
    const afterFirstNext = firstNextNl >= 0 ? nextTrimStart.slice(firstNextNl + 1) : "";
    const leadingIndent = lastPrevLine.slice(0, lastPrevLine.length - lastPrevLine.trimStart().length);
    const stitchedLine = firstNextLine.trimStart() === firstNextLine ? `${leadingIndent}${firstNextLine}` : firstNextLine;
    const head = prefixLines.length > 0 ? `${prefixLines.join("\n")}\n${stitchedLine}` : stitchedLine;
    return afterFirstNext ? `${head}\n${afterFirstNext}` : head;
  }

  // Case D: Character-level suffix/prefix overlap
  const maxCharOverlap = Math.min(120, prev.length, nextRaw.length);
  for (let len = maxCharOverlap; len >= 8; len -= 1) {
    if (prev.endsWith(nextRaw.slice(0, len))) {
      return prev + nextRaw.slice(len);
    }
  }

  // Case E: Direct mid-line vs newline join
  if (prev.endsWith("\n") || nextRaw.startsWith("\n")) {
    return prev + nextRaw;
  }
  const prevLastLine = prevLines[prevLines.length - 1] || "";
  const looksMidToken = prevLastLine.length > 0 && !/[;}>,\]\)]$/.test(prevLastLine) && !/^\s/.test(nextRaw);
  return looksMidToken ? prev + nextRaw : `${prev}\n${nextRaw}`;
}

/**
 * ADR-0012: Strip raw `[FILE:...]` bodies and huge fenced code blocks from chatHistory
 * so input tokens stay flat (O(1)) instead of snowballing across turns.
 */
export function sanitizeChatHistoryText(rawText) {
  let s = String(rawText ?? "");
  s = s.replace(/\[FILE:([^\]]+)\][\s\S]*?\[\/FILE\]/gi, (_, p) => `📄 生成済みファイル: ${String(p || "").trim()}`);
  s = s.replace(/\[FILE:([^\]]+)\][\s\S]*$/i, (_, p) => `📄 生成中ファイル: ${String(p || "").trim()}`);
  s = s.replace(/```[A-Za-z0-9_-]*\r?\n([\s\S]*?)```/g, (full, body) => {
    if (String(body || "").length > 800) {
      return "（長文コードブロックを省略・生成ファイル領域へ退避済み）";
    }
    return full;
  });
  return s.trim();
}

/**
 * ADR-0012: Build a compact File Map / Outline across all generated files.
 * Optionally appends full contents only for explicitly requested target files.
 */
export function buildFileMapSummary(filesMap, options = {}) {
  const { includeFullPaths = [], maxFullCharsPerFile = 14000 } = options || {};
  if (!filesMap || typeof filesMap.entries !== "function" || filesMap.size === 0) {
    return "（まだ生成済みファイルはありません）";
  }
  const sorted = [...filesMap.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const outlineLines = [];

  for (const [p, raw] of sorted) {
    const text = String(raw ?? "");
    const lines = text.split(/\r?\n/).length;
    const chars = text.length;
    const notes = [];

    if (/\.html?$/i.test(p)) {
      const ids = [...new Set([...text.matchAll(/\bid\s*=\s*["']([^"']{1,40})["']/gi)].map((m) => m[1]))].slice(0, 12);
      const refs = [
        ...new Set(
          [
            ...[...text.matchAll(/<script[^>]*\bsrc\s*=\s*["']([^"']{1,80})["']/gi)].map((m) => m[1]),
            ...[...text.matchAll(/<link[^>]*\bhref\s*=\s*["']([^"']{1,80})["']/gi)].map((m) => m[1]),
          ]
        ),
      ].slice(0, 8);
      if (ids.length) notes.push(`IDs: ${ids.join(", ")}`);
      if (refs.length) notes.push(`参照: ${refs.join(", ")}`);
    } else if (/\.css$/i.test(p)) {
      const vars = [...new Set([...text.matchAll(/(--[A-Za-z0-9_-]{2,32})\s*:/g)].map((m) => m[1]))].slice(0, 10);
      const sels = [...new Set([...text.matchAll(/([.#][A-Za-z][A-Za-z0-9_-]{1,30})\s*\{/g)].map((m) => m[1]))].slice(0, 10);
      const items = vars.length >= 3 ? vars : [...vars, ...sels].slice(0, 10);
      if (items.length) notes.push(`定義: ${items.join(", ")}`);
    } else if (/\.(?:js|mjs|cjs)$/i.test(p)) {
      const syms = [
        ...new Set([
          ...[...text.matchAll(/^\s*(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/gm)].map((m) => `${m[1]}()`),
          ...[...text.matchAll(/^\s*(?:export\s+)?class\s+([A-Za-z_$][\w$]*)/gm)].map((m) => m[1]),
          ...[...text.matchAll(/^(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)/gm)].map((m) => m[1]),
        ]),
      ].slice(0, 14);
      if (syms.length) notes.push(`要素: ${syms.join(", ")}`);
    }

    outlineLines.push(`- ${p}（${lines}行 / ${chars}文字）${notes.length ? ` | ${notes.join(" / ")}` : ""}`);
  }

  let out = outlineLines.join("\n");
  const fullSet = new Set(Array.isArray(includeFullPaths) ? includeFullPaths : []);
  if (fullSet.size > 0) {
    const sections = [];
    for (const [p, raw] of sorted) {
      if (!fullSet.has(p)) continue;
      const body = String(raw ?? "");
      const clipped = body.length > maxFullCharsPerFile ? `${body.slice(0, maxFullCharsPerFile)}\n/* ...省略... */` : body;
      sections.push(`=== 編集対象ファイル全文: ${p} ===\n${clipped}`);
    }
    if (sections.length > 0) {
      out += `\n\n${sections.join("\n\n")}`;
    }
  }
  return out;
}

/**
 * ADR-0012: Build a compact Manus-style progress checklist from buildPlan + generatedFiles.
 */
export function buildProgressChecklist(buildPlan, filesMap) {
  const manifest = Array.isArray(buildPlan?.manifest) ? buildPlan.manifest : [];
  const partialPath = buildPlan?.partialFile?.path || "";
  const seen = new Set();
  const lines = [];

  const pushEntry = (p) => {
    if (!p || seen.has(p)) return;
    seen.add(p);
    if (filesMap && typeof filesMap.has === "function" && filesMap.has(p)) {
      const nLines = String(filesMap.get(p) ?? "").split(/\r?\n/).length;
      lines.push(`- [x] ${p}（${nLines}行）`);
    } else if (partialPath && partialPath === p) {
      lines.push(`- [~] ${p}（途中保存済み・続き待ち）`);
    } else {
      lines.push(`- [ ] ${p}（未生成）`);
    }
  };

  for (const p of manifest) pushEntry(p);
  if (partialPath) pushEntry(partialPath);
  if (filesMap && typeof filesMap.keys === "function") {
    for (const p of [...filesMap.keys()].sort()) pushEntry(p);
  }
  return lines.length > 0 ? lines.join("\n") : "- （計画ファイルなし）";
}

/**
 * ADR-0012: Return manifest files not yet saved in filesMap.
 */
export function getRemainingManifestFiles(buildPlan, filesMap) {
  const manifest = Array.isArray(buildPlan?.manifest) ? buildPlan.manifest : [];
  return manifest.filter((p) => !(filesMap && typeof filesMap.has === "function" && filesMap.has(p)));
}

/**
 * ADR-0012: Identify targeted files mentioned in a review report so auto-fix only sends flagged files.
 */
export function extractTargetFilesFromReview(reviewReport, filesMap) {
  if (!filesMap || typeof filesMap.entries !== "function" || filesMap.size === 0) return [];
  const report = String(reviewReport ?? "");
  const sorted = [...filesMap.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const matched = [];
  for (const [fullPath] of sorted) {
    const baseName = fullPath.split("/").pop() || fullPath;
    if (report.includes(fullPath) || (baseName.length >= 4 && report.includes(baseName))) {
      matched.push(fullPath);
    }
  }
  if (matched.length > 0) return matched;

  const totalChars = sorted.reduce((acc, [, c]) => acc + String(c ?? "").length, 0);
  if (totalChars <= 16000) {
    return sorted.map(([p]) => p);
  }
  const picked = [];
  let sum = 0;
  for (const [p, c] of sorted) {
    if (/^README\.md$/i.test(p)) continue;
    const len = String(c ?? "").length;
    if (sum + len > 16000 && picked.length > 0) break;
    picked.push(p);
    sum += len;
  }
  return picked.length > 0 ? picked : [sorted[0][0]];
}

/**
 * B-2 (Critical): Pure factory creating a 100% clean, isolated project `flowState`.
 */
export function createCleanFlowState(projectId = createProjectId(), budgetUsd = 3.0) {
  const safePid = SAFE_PROJECT_ID_RE.test(String(projectId || "")) ? String(projectId) : createProjectId();
  const safeBudget = Number.isFinite(Number(budgetUsd)) && Number(budgetUsd) > 0 ? Number(budgetUsd) : 3.0;
  return {
    projectId: safePid,
    specVersion: 1,
    approvedSpecVersion: 0,
    requirementsLocked: false,
    requirementsApprovedAt: "",
    requirementsText: "",
    requirementsHash: "",
    approvedSlots: null,
    explorationEvidence: null,
    filesDigest: "",
    reviewPassed: false,
    reviewedDigest: "",
    reviewedZipSha256: "",
    reviewedSpecHash: "",
    reviewedSpecVersion: 0,
    reviewRunning: false,
    lastReviewReport: "",
    lastReviewModeLabel: "",
    lastReviewStatus: "idle",
    buildPlan: createCleanBuildPlan(),
    usage: { turns: 0, inputTokens: 0, outputTokens: 0, estimatedUsd: 0 },
    budgetUsd: safeBudget,
  };
}

const VALID_STAGE_KEYS = new Set(["hearing", "requirements", "explore", "plan", "build", "review", "debug", "done"]);

function _sanitizePartsObject(rawParts) {
  const empty = { oss: [], skill: [], lib: [], mcp: [] };
  if (!rawParts || typeof rawParts !== "object" || Array.isArray(rawParts)) return empty;
  for (const key of ["oss", "skill", "lib", "mcp"]) {
    if (!Array.isArray(rawParts[key])) continue;
    empty[key] = rawParts[key]
      .slice(0, 4)
      .map((item) => {
        if (typeof item === "string" && item.trim()) return { name: item.trim().slice(0, 80), keep: true };
        if (item && typeof item === "object" && typeof item.name === "string" && item.name.trim()) {
          return { name: item.name.trim().slice(0, 80), keep: item.keep !== false };
        }
        return null;
      })
      .filter(Boolean);
  }
  return empty;
}

/**
 * B-2 (Critical) / P0: Side-effect-free backup & session validator + clean-room state builder.
 * - Validates the ENTIRE JSON structure BEFORE any caller mutates current project state.
 * - Rejects incomplete backups missing `flowState`, `projectId`, `files`, or valid `chatHistory` entries,
 *   guaranteeing zero state corruption on failure and zero cross-project contamination on success.
 */
export async function validateAndBuildRestoredSession(rawObj, options = {}) {
  const { customSlotSpecs = null, nowMs = Date.now(), allowEmptyHistory = false } = options;
  const errors = [];

  if (!rawObj || typeof rawObj !== "object" || Array.isArray(rawObj)) {
    return { ok: false, errors: ["バックアップデータのルートがJSONオブジェクトではありません。"], state: null };
  }

  if (rawObj.v !== undefined && rawObj.v !== 2 && rawObj.v !== 3 && rawObj.v !== 4) {
    return { ok: false, errors: [`未対応のバックアップ形式バージョンです (v=${String(rawObj.v)})。`], state: null };
  }

  if (!Array.isArray(rawObj.chatHistory) || (!allowEmptyHistory && rawObj.chatHistory.length === 0)) {
    return { ok: false, errors: ["chatHistory が空または配列ではありません。"], state: null };
  }

  const cleanHistory = [];
  for (let i = 0; i < rawObj.chatHistory.length; i++) {
    const m = rawObj.chatHistory[i];
    if (!m || typeof m !== "object" || (m.role !== "user" && m.role !== "ai") || typeof m.text !== "string") {
      return {
        ok: false,
        errors: [`chatHistory[${i}] の形式が不正です（role='user'|'ai' および文字列 text が必須）。`],
        state: null,
      };
    }
    cleanHistory.push({ role: m.role, text: m.text });
  }

  if (!rawObj.flowState || typeof rawObj.flowState !== "object" || Array.isArray(rawObj.flowState)) {
    return { ok: false, errors: ["必須の案件状態（flowState）が含まれていない不完全なバックアップです。"], state: null };
  }

  const rawFs = rawObj.flowState;
  const rawPid = String(rawFs.projectId || "").trim();
  if (!SAFE_PROJECT_ID_RE.test(rawPid)) {
    return { ok: false, errors: ["flowState.projectId が未設定または不正な形式です。"], state: null };
  }

  if (!Array.isArray(rawObj.files)) {
    return { ok: false, errors: ["必須のファイル一覧（files 配列）が含まれていない不完全なバックアップです。"], state: null };
  }

  const cleanFiles = new Map();
  for (let i = 0; i < rawObj.files.length; i++) {
    const entry = rawObj.files[i];
    if (!Array.isArray(entry) || entry.length !== 2 || typeof entry[0] !== "string" || typeof entry[1] !== "string") {
      return { ok: false, errors: [`files[${i}] の形式が不正です（[パス, 内容] の文字列ペアが必須）。`], state: null };
    }
    const safePath = sanitizeFilePath(entry[0]);
    if (!safePath) {
      return { ok: false, errors: [`files[${i}] に危険または不正なファイルパスが含まれています (${entry[0]})。`], state: null };
    }
    if (cleanFiles.has(safePath)) {
      return { ok: false, errors: [`files[${i}] に重複したファイルパスが含まれています (${safePath})。`], state: null };
    }
    cleanFiles.set(safePath, entry[1]);
  }

  if (rawObj.filesCount !== undefined) {
    if (typeof rawObj.filesCount !== "number" || !Number.isInteger(rawObj.filesCount) || rawObj.filesCount !== cleanFiles.size) {
      return {
        ok: false,
        errors: [`filesCount (${String(rawObj.filesCount)}) と実ファイル数 (${cleanFiles.size}) が一致しません。`],
        state: null,
      };
    }
  }

  // Build 100% fresh flowState from scratch — zero reference to any previous session!
  const nextFlow = createCleanFlowState(rawPid, rawFs.budgetUsd);
  const specVer = Number(rawFs.specVersion);
  nextFlow.specVersion = Number.isInteger(specVer) && specVer >= 1 ? specVer : 1;

  const u = rawFs.usage && typeof rawFs.usage === "object" ? rawFs.usage : {};
  nextFlow.usage = {
    turns: Math.max(0, Math.floor(Number(u.turns) || 0)),
    inputTokens: Math.max(0, Math.floor(Number(u.inputTokens) || 0)),
    outputTokens: Math.max(0, Math.floor(Number(u.outputTokens) || 0)),
    estimatedUsd: Math.max(0, Number(u.estimatedUsd) || 0),
  };

  nextFlow.filesDigest = await computeFilesDigestSha256(cleanFiles);

  const savedReqText = typeof rawFs.requirementsText === "string" ? rawFs.requirementsText : "";
  const savedReqHash = typeof rawFs.requirementsHash === "string" ? rawFs.requirementsHash : "";
  const computedReqHash = savedReqText ? await sha256Hex(savedReqText) : "";
  const reqCheck = savedReqText ? validateRequirementsCandidate(savedReqText, customSlotSpecs) : { ok: false, slots: {} };

  const reqValid = Boolean(
    rawFs.requirementsLocked === true &&
    savedReqText &&
    savedReqHash &&
    computedReqHash === savedReqHash &&
    Number(rawFs.approvedSpecVersion) === nextFlow.specVersion &&
    reqCheck.ok
  );

  nextFlow.requirementsLocked = reqValid;
  nextFlow.approvedSpecVersion = reqValid ? nextFlow.specVersion : 0;
  nextFlow.requirementsApprovedAt = reqValid ? String(rawFs.requirementsApprovedAt || "") : "";
  nextFlow.requirementsText = reqValid ? savedReqText : "";
  nextFlow.requirementsHash = reqValid ? savedReqHash : "";
  nextFlow.approvedSlots = reqValid ? reqCheck.slots : null;

  nextFlow.explorationEvidence =
    reqValid &&
    isExplorationEvidenceValid(
      rawFs.explorationEvidence,
      nextFlow.requirementsHash,
      nextFlow.approvedSpecVersion,
      nowMs
    )
      ? JSON.parse(JSON.stringify(rawFs.explorationEvidence))
      : null;

  const cleanParts = nextFlow.explorationEvidence
    ? _sanitizePartsObject(rawObj.parts)
    : { oss: [], skill: [], lib: [], mcp: [] };

  const savedDigest = typeof rawFs.reviewedDigest === "string" ? rawFs.reviewedDigest : "";
  const savedZipSha = typeof rawFs.reviewedZipSha256 === "string" ? rawFs.reviewedZipSha256 : "";
  const savedSpecHash = typeof rawFs.reviewedSpecHash === "string" ? rawFs.reviewedSpecHash : "";
  const savedSpecVer = Number(rawFs.reviewedSpecVersion) || 0;
  let zipMatches = false;
  if (savedZipSha && cleanFiles.size > 0) {
    const sortedEntries = [...cleanFiles.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([path, content]) => ({ path, content }));
    const zBytes = buildStandardZipBytes(sortedEntries);
    zipMatches = (await sha256Hex(zBytes)) === savedZipSha;
  }

  const reviewValid = Boolean(
    reqValid &&
    nextFlow.explorationEvidence &&
    cleanFiles.size > 0 &&
    rawFs.reviewPassed === true &&
    savedDigest &&
    nextFlow.filesDigest &&
    savedDigest === nextFlow.filesDigest &&
    savedSpecHash &&
    savedSpecHash === nextFlow.requirementsHash &&
    savedSpecVer > 0 &&
    savedSpecVer === nextFlow.approvedSpecVersion &&
    zipMatches
  );

  nextFlow.reviewPassed = reviewValid;
  nextFlow.reviewedDigest = reviewValid ? savedDigest : "";
  nextFlow.reviewedZipSha256 = reviewValid ? savedZipSha : "";
  nextFlow.reviewedSpecHash = reviewValid ? savedSpecHash : "";
  nextFlow.reviewedSpecVersion = reviewValid ? savedSpecVer : 0;
  nextFlow.reviewRunning = false; // Never inherit a stuck running flag
  nextFlow.lastReviewModeLabel = "";
  nextFlow.lastReviewReport = typeof rawFs.lastReviewReport === "string" ? rawFs.lastReviewReport : "";
  nextFlow.lastReviewStatus = reviewValid
    ? "pass"
    : cleanFiles.size > 0 && rawFs.lastReviewStatus === "fail"
      ? "fail"
      : "idle";

  // ADR-0012: Validate & sanitize optional resumable buildPlan checkpoint
  const restoredPlan = createCleanBuildPlan();
  if (reqValid && nextFlow.explorationEvidence && rawFs.buildPlan && typeof rawFs.buildPlan === "object" && !Array.isArray(rawFs.buildPlan)) {
    const rawPlan = rawFs.buildPlan;
    if (Array.isArray(rawPlan.manifest)) {
      const seen = new Set();
      for (const item of rawPlan.manifest) {
        if (typeof item !== "string") continue;
        const safePath = sanitizeFilePath(item);
        if (!safePath || seen.has(safePath)) continue;
        seen.add(safePath);
        restoredPlan.manifest.push(safePath);
        if (restoredPlan.manifest.length >= 16) break;
      }
    }
    if (rawPlan.partialFile && typeof rawPlan.partialFile === "object" && !Array.isArray(rawPlan.partialFile)) {
      const safePartialPath = sanitizeFilePath(rawPlan.partialFile.path);
      if (safePartialPath && typeof rawPlan.partialFile.content === "string" && !cleanFiles.has(safePartialPath)) {
        const rawChunks = Number(rawPlan.partialFile.chunks);
        restoredPlan.partialFile = {
          path: safePartialPath,
          content: rawPlan.partialFile.content,
          chunks: Number.isInteger(rawChunks) && rawChunks >= 0 ? Math.min(20, rawChunks) : 0,
        };
      }
    }
    const rawStatus = String(rawPlan.status || "idle").toLowerCase();
    const hasRemaining = restoredPlan.manifest.some((p) => !cleanFiles.has(p));
    if (rawStatus === "building" || rawStatus === "paused") {
      restoredPlan.status = (restoredPlan.partialFile || hasRemaining) ? "paused" : "done";
    } else if (rawStatus === "done") {
      restoredPlan.status = (restoredPlan.partialFile || hasRemaining) ? "paused" : "done";
    } else {
      restoredPlan.status = (restoredPlan.partialFile || hasRemaining) ? "paused" : "idle";
    }
    if (typeof rawPlan.currentFile === "string") {
      const safeCurr = sanitizeFilePath(rawPlan.currentFile);
      restoredPlan.currentFile = safeCurr || "";
    }
    restoredPlan.lastError = typeof rawPlan.lastError === "string" ? rawPlan.lastError.slice(0, 500) : "";
    restoredPlan.updatedAt = typeof rawPlan.updatedAt === "string" ? rawPlan.updatedAt.slice(0, 64) : "";
  }
  nextFlow.buildPlan = restoredPlan;

  const requestedStage = VALID_STAGE_KEYS.has(rawObj.stage) ? rawObj.stage : "hearing";

  return {
    ok: errors.length === 0,
    errors,
    state: {
      stage: requestedStage,
      flowState: nextFlow,
      files: cleanFiles,
      parts: cleanParts,
      chatHistory: cleanHistory,
    },
  };
}

/**
 * A-04 (ADR-0006): On-demand 3-layer lessons selector (verbatim pass-through, active-only, zero injection on initial hearing).
 */
export function selectRelevantLessons(activeLessons, stage, contextText = "", maxResults = 3) {
  const st = String(stage || "").toLowerCase();
  if (!Array.isArray(activeLessons) || activeLessons.length === 0) return "";
  // ADR-0006: Never bulk-load lessons during initial greeting/hearing/requirements
  if (st === "hearing" || st === "requirements") return "";

  const activeOnly = activeLessons.filter((l) => l && l.status === "active");
  if (activeOnly.length === 0) return "";

  const recurring = activeOnly
    .filter((l) => Number(l.count || 0) >= 2)
    .sort((a, b) => Number(b.count || 0) - Number(a.count || 0) || String(a.id).localeCompare(String(b.id)))
    .slice(0, 3);

  const ctxLow = String(contextText || "").toLowerCase();
  const scored = [];
  for (const lesson of activeOnly) {
    let score = 0;
    const tags = Array.isArray(lesson.tags) ? lesson.tags : [];
    for (const tag of tags) {
      const tl = String(tag || "").toLowerCase();
      if (tl && ctxLow.includes(tl)) score += 3;
    }
    const hay = `${lesson.title || ""} ${lesson.conclusion || ""}`.toLowerCase();
    const tokens = hay.match(/[a-z0-9_-]{3,}|[一-龯ァ-ヶー]{2,}/g) || [];
    for (const tok of tokens) {
      if (ctxLow.includes(tok)) score += 1;
    }
    if (score > 0) scored.push({ lesson, score });
  }
  scored.sort((a, b) => b.score - a.score || Number(b.lesson.count || 0) - Number(a.lesson.count || 0));

  const pickedMap = new Map();
  for (const r of recurring) pickedMap.set(r.id, r);
  for (const { lesson } of scored) {
    if (pickedMap.size >= maxResults + recurring.length) break;
    if (!pickedMap.has(lesson.id)) pickedMap.set(lesson.id, lesson);
  }

  if (pickedMap.size === 0) return "";

  // Verbatim pass-through of title, conclusion, and layer2_summary (zero re-summarization per ADR-0006)
  const blocks = [...pickedMap.values()].map((l) => {
    const recBadge = Number(l.count || 0) >= 2 ? ` [再発${l.count}回・重点注意]` : "";
    return (
      `### ${l.id}: ${l.title}${recBadge}\n` +
      `- 結論: ${l.conclusion}\n` +
      `${l.layer2_summary || ""}`
    ).trim();
  });

  return (
    `\n\n=== 教訓DB（オンデマンド参照・正本原文パススルー / 工程: ${st}） ===\n` +
    `過去の監査・運用で記録された再発防止教訓です。設計・実装・検証時に必ず遵守してください：\n\n` +
    blocks.join("\n\n")
  );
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

    offset += lh.length + len;
  });

  const cdSize = centralParts.reduce((s, p) => s + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);

  const total = offset + cdSize + 22;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const p of localParts) { out.set(p, pos); pos += p.length; }
  for (const p of centralParts) { out.set(p, pos); pos += p.length; }
  out.set(eocd, pos);
  return out;
}

function canonicalJsonStringify(val) {
  if (val === null || val === undefined) return "null";
  if (typeof val === "boolean") return val ? "true" : "false";
  if (typeof val === "number") return Number.isFinite(val) ? String(val) : "null";
  if (typeof val === "string") return JSON.stringify(val);
  if (Array.isArray(val)) {
    return "[" + val.map((item) => canonicalJsonStringify(item)).join(", ") + "]";
  }
  if (typeof val === "object") {
    const keys = Object.keys(val)
      .filter((k) => val[k] !== undefined)
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    return (
      "{" +
      keys.map((k) => `${JSON.stringify(k)}: ${canonicalJsonStringify(val[k])}`).join(", ") +
      "}"
    );
  }
  return "null";
}

export async function computeCanonicalBrainHash(brainObj) {
  const src = brainObj && typeof brainObj === "object" ? brainObj : {};
  const subset = {
    loadedFiles: src.loadedFiles === undefined ? null : src.loadedFiles,
    skills: src.skills === undefined ? null : src.skills,
    corePrompt: src.corePrompt === undefined ? null : src.corePrompt,
    customerCorePrompt: src.customerCorePrompt === undefined ? null : src.customerCorePrompt,
    stageSkills: src.stageSkills === undefined ? null : src.stageSkills,
    studioDirectives: src.studioDirectives === undefined ? null : src.studioDirectives,
    customerDirectives: src.customerDirectives === undefined ? null : src.customerDirectives,
    activeLessons: src.activeLessons === undefined ? null : src.activeLessons,
    brainPrompt: src.brainPrompt === undefined ? null : src.brainPrompt,
    sharedConfig: src.sharedConfig === undefined ? null : src.sharedConfig,
  };
  return sha256Hex(canonicalJsonStringify(subset));
}
